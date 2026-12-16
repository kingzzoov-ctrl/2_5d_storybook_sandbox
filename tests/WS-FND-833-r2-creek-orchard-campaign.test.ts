/** Headless engineering proof only: actual local bodies and own native history. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { createR2CreekOrchardCampaign } from '../server/src/sim/r2_creek_orchard_campaign.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:'creek-bay-graybox@2',
  worldSaveId:'creek-orchard-833',saveEpoch:'fresh'} as const;
const roster=['birch','alder'] as const;
type Campaign=ReturnType<typeof createR2CreekOrchardCampaign>;
type Member=Campaign['seats'][number];
type Visit=ReturnType<Member['current']>;
type Dawn=Extract<Visit,{area:'dawn-town'}>;
type Creek=Extract<Visit,{area:'creek-bay'}>;
type Orchard=Extract<Visit,{area:'orchard-valley'}>;
type Operators=Parameters<Parameters<typeof createR2CreekOrchardCampaign>[3]>[0];
type Cell=readonly[number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const noOperator=deny('operator-campaign-inactive');
const nPad=[88,0] as const;
function open(path:string):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const m=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(p:string)=>Native};
  return nodeSqliteConnection(new m.DatabaseSync(path));
}
function fixture(run:(g:Campaign,operators:Operators,archive:SqlConnection,closeArchive:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'creek-orchard-833-')),path=join(dir,'chapter.sqlite');
  const memory=open(':memory:'),archive=open(path);
  let opened=true;
  const closeArchive=()=>{if(opened){opened=false;archive.close();}};
  try {
    createR2CreekBayStore(memory,{mode:'create-fresh',storage:{kind:'memory'},scope:{...scope,chapter:'creek-bay'},actors:roster,
      readyClaims:[{actorId:'alder',claimId:'only-alder',revision:4},{actorId:'birch',claimId:'only-birch',revision:8}]});
    const capture:{operators?:Operators}={};
    const game=createR2CreekOrchardCampaign({mode:'in-process-r2-creek-orchard-campaign@1',journal:{
      mode:'in-process-dawn-creek-journal-passage@1',exactDisposablePath:path,waterPublishers:['alder'],passage:{
        mode:'in-process-dawn-creek@1',backend:'memory',contentKey:scope.contentKey,
        townVersion:'dawn-town-first-shift@1',creekVersion:scope.mapVersion,worldSaveId:scope.worldSaveId,
        saveEpoch:scope.saveEpoch,authorizedActors:roster,hydraulicOperators:['alder'],
      },
    }},memory,archive,operators=>{capture.operators=operators;});
    if(!capture.operators)throw Error('Missing own trusted assembly callback');
    run(game,capture.operators,archive,closeArchive);
  }finally{closeArchive();memory.close();unlinkSync(path);rmdirSync(dir);}
}
function home(m:Member):Dawn {
  const p=m.current();if(p.area!=='dawn-town')throw Error('No actual Dawn visit');return p;
}
function creek(m:Member):Creek {
  const p=m.current();if(p.area!=='creek-bay')throw Error('No actual Creek visit');return p;
}
function orchard(m:Member):Orchard {
  const p=m.current();if(p.area!=='orchard-valley')throw Error('No actual Orchard visit');return p;
}
function feet(v:Visit) {
  const r=v.view();
  if(r.status!=='view'||!('position' in r)||!r.position)throw Error('Missing owner position');
  return r.position;
}
function walk(v:Visit,...cells:Cell[]) {
  for(const [bx,by] of cells){
    const xx=bx+.5,yy=by+.5;
    for(let left=420;;){
      const {x,y}=feet(v);
      if(x===xx&&y===yy)break;
      if(left--<=0)throw Error('Safe road ended before '+xx+','+yy);
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x)),dy=dx===0?Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y)):0;
      const m=v.move(dx,dy);
      if(m.status!=='moved')throw Error('Actual movement blocked at '+x+','+y+' toward '+xx+','+yy);
    }
  }
}
function ticket(r:ReturnType<Visit['prepare']>) {
  if(r.status!=='ready')throw Error('Expected physical gate: '+r.reason);
  return r;
}
function cross(v:Visit,to:Visit['area']) {
  const t=ticket(v.prepare());eq(t.cross(),{status:'crossed',destination:to});return t;
}
function enter(m:Member) {
  const v=home(m);
  walk(v,[10,12],[9,11]);eq(v.readBucket().status,'observed-empty-fountain');
  walk(v,[10,12]);eq(v.chooseShift('postal').status,'chosen');
  walk(v,[10,5],[25,5]);eq(v.takeShift().status,'checked-out');
  walk(v,[25,16],[16,16]);eq(v.finishShift().status,'first-shift-complete');
  walk(v,[25,16]);eq(v.verifyLamp().status,'observed-return-lamp');
  walk(v,[10,16],[10,12],[4,12]);eq(v.sign().status,'personal-bookmark');
  eq(v.reportCourierReturn(),deny('physical-return-required'));
  walk(v,[2,12]);cross(v,'creek-bay');
  return creek(m);
}
function deliver(v:Creek) {
  walk(v,[6,34],[24,34],[24,20],[28,20],[28,16]);eq(v.acceptCourier().status,'saved');
  walk(v,[32,16],[32,39],[38,39],[38,49]);eq(v.collect().status,'saved');
  walk(v,[38,45]);eq(v.check().status,'checked');
  walk(v,[48,45],[48,34],[55,34],[55,27],[56,27],[56,21],[57,21]);
  eq(v.receive().status,'committed');eq(v.recordWork().status,'saved');
}
function openWater(ports:Operators) {
  const p=ports[0]!.port;
  eq(p.begin(),{status:'started'});
  for(let i=0;i<4;i++)eq(p.step(),{status:'trial'});
  eq(p.openTail(),{status:'trial'});
  for(let i=0;i<96;i++)eq(p.step(),{status:'trial'});
  eq(p.installMinimum(),{status:'commissioned',publicRev:1,observedFrames:[68,84,100]});
}
function northFromWork(v:Creek){walk(v,[56,21],[56,12],[88,12],nPad);}
function northFromWest(v:Creek) {
  walk(v,[6,34],[24,34],[24,20],[28,20],[28,16],[42,16],[42,21],[56,21],[56,12],[88,12],nPad);
}
function returnFromNorth(v:Creek,m:Member) {
  walk(v,[88,12],[56,12],[56,21],[42,21],[42,16],[28,16],[28,20],[24,20],[24,34],[6,34],[0,34]);
  cross(v,'dawn-town');
  const d=home(m);
  eq(d.reportCourierReturn(),deny('return-board-out-of-reach'));
  walk(d,[4,12]);
  return d;
}
function reenter(d:Dawn,m:Member) {
  walk(d,[2,12]);cross(d,'creek-bay');
  const v=creek(m);
  eq(feet(v),{x:.5,y:34.5,z:0});
  return v;
}
function boardCount(archive:SqlConnection,actor:string) {
  return archive.get('SELECT count(*) AS n FROM main.r2_creek_story_step WHERE actor_id=?',[actor])?.n;
}

test('FND833-1 real north dike gate requires the prior physical home report, then owns one visit and native Orchard custody',()=>
  fixture((g,ops,archive,closeArchive)=>{
    const [b,a]=g.seats;
    const water=ops[0]!.port;
    eq(ops.map(x=>x.actorId),['alder']);
    eq(Object.keys(g),['seats']);eq(water.begin(),noOperator);
    const first=enter(a);deliver(first);openWater(ops);
    eq(first.witness().status,'saved');
    northFromWork(first);
    eq(first.prepareOrchard(),deny('own-return-required')); // witnessed in Creek isn't the Dawn report
    const d=returnFromNorth(first,a);
    eq(d.reportCourierReturn(),{status:'return-confirmed'});
    const creek2=reenter(d,a);
    eq(first.prepareOrchard(),deny('stale-visit'));
    eq(creek2.prepareOrchard(),deny('north-gate-unavailable'));
    northFromWest(creek2);
    eq(feet(creek2),{x:88.5,y:.5,z:0});
    eq(Reflect.apply(creek2.prepareOrchard,null,[{actorId:'birch'}]),deny('unexpected-campaign-input'));
    const pending=ticket(creek2.prepareOrchard());
    eq(creek2.view(),deny('passage-pending'));eq(water.step(),noOperator);
    eq(pending.cancel(),{status:'cancelled'});eq(pending.cross(),deny('cancelled'));
    const forward=ticket(creek2.prepareOrchard());
    eq(forward.cross(),{status:'crossed',destination:'orchard-valley'});
    const field=orchard(a);
    const p=feet(field);
    ok(4.5<=p.x&&p.x<=4.75&&p.y===16.5&&p.z===0);
    eq(creek2.move(0,.25),deny('stale-visit'));
    for(const fn of [water.begin,water.step,water.openTail,water.installMinimum])eq(fn(),noOperator);
    eq(Object.keys(field).sort(),['area','deposit','mill','move','observeTerrace','prepare','returnBatch','takeBatch','view']);
    eq(field.takeBatch('west').status,'denied');

    walk(field,[10,16]);eq(field.observeTerrace('dry-deck'),{status:'observed',observation:'dry-deck'});
    walk(field,[20,16],[20,18]);eq(field.observeTerrace('closed-low-terrace').status,'observed');
    walk(field,[20,16],[18,16],[18,10]);eq(field.takeBatch('west').status,'checked-out');
    walk(field,[18,16],[10,16],[4,16]);
    eq(field.prepare(),deny('orchard-local-custody-active'));
    walk(field,[18,16],[18,10]);eq(field.returnBatch().status,'returned-sealed');
    walk(field,[18,16],[10,16],[4,16]);
    const keep=home(b);eq(feet(keep),{x:4.5,y:12.5,z:0});
    eq(boardCount(archive,'alder'),4);eq(boardCount(archive,'birch'),0);
    closeArchive(); // a failed native journal still must not strand this actual return
    cross(field,'creek-bay');
    const newCreek=creek(a);eq(feet(newCreek),{x:88.5,y:.5,z:0});
    eq(forward.cross(),{status:'crossed',destination:'orchard-valley'});eq(a.current(),newCreek);
    eq(field.view(),deny('stale-visit'));
    eq(newCreek.prepareOrchard(),deny('own-witness-unavailable')); // fresh crossing isn't an old reply
    eq(feet(keep),{x:4.5,y:12.5,z:0});
    eq(a.close(),{status:'closed'});eq(newCreek.view(),deny('closed'));eq(forward.cross(),deny('closed'));
    eq(water.installMinimum(),noOperator);
  }));

test('FND833-2 a late seat does not inherit A’s board or water witness and can earn its own native journey',()=>
  fixture((g,ops,archive)=>{
    const [b,a]=g.seats;
    const one=enter(a);deliver(one);openWater(ops);eq(one.witness().status,'saved');
    northFromWork(one);
    const ah=returnFromNorth(one,a);eq(ah.reportCourierReturn(),{status:'return-confirmed'});
    const alive=feet(ah);

    const first=enter(b);northFromWest(first);
    eq(first.prepareOrchard(),deny('own-return-required'));
    const d=returnFromNorth(first,b);eq(d.reportCourierReturn(),deny('own-witness-required'));
    eq(boardCount(archive,'birch'),0);
    const c=reenter(d,b);deliver(c);eq(c.witness().status,'saved');
    northFromWork(c);
    const own=returnFromNorth(c,b);eq(own.reportCourierReturn(),{status:'return-confirmed'});
    const next=reenter(own,b);northFromWest(next);
    const ticketed=ticket(next.prepareOrchard());
    eq(ticketed.cross(),{status:'crossed',destination:'orchard-valley'});
    const o=orchard(b);
    eq(feet(o),{x:4.5,y:16.5,z:0});
    eq(o.takeBatch('east').status,'denied');
    eq(feet(ah),alive);eq(boardCount(archive,'alder'),4);eq(boardCount(archive,'birch'),4);
    eq(b.close(),{status:'closed'});eq(o.view(),deny('closed'));
    eq(ah.reportCourierReturn(),{status:'return-confirmed'});
  }));

test('FND833-3 an in-flight north ticket rechecks owned evidence; a closed archive never activates Orchard',()=>
  fixture((g,ops,_archive,closeArchive)=>{
    const a=g.seats[1]!,c=enter(a);
    deliver(c);openWater(ops);eq(c.witness().status,'saved');
    northFromWork(c);
    const town=returnFromNorth(c,a);eq(town.reportCourierReturn(),{status:'return-confirmed'});
    const back=reenter(town,a);northFromWest(back);
    const candidate=ticket(back.prepareOrchard());
    closeArchive();
    eq(candidate.cross(),deny('own-witness-unavailable'));
    eq(a.current(),back);eq(back.view(),deny('passage-pending'));
    eq(candidate.cancel(),{status:'cancelled'});
    eq(feet(back),{x:88.5,y:.5,z:0});
    eq(back.prepareOrchard(),deny('own-witness-unavailable'));
  }));

report('WS-FND-833');
