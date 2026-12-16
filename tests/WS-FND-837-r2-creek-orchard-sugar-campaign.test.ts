/** Headless engineering proof only: actual local bodies and own native history. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { createR2CreekOrchardSugarCampaign } from '../server/src/sim/r2_creek_orchard_campaign.ts';
import { ORCHARD_NODES as o, ORCHARD_ROADS as orchardRoad } from '../server/src/world/chapters/orchard_valley_scene.ts';
import { SHOAL_NODES as b, SHOAL_ROADS as bayRoad } from '../server/src/world/chapters/sugar_tide_shoal_scene.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:'creek-bay-graybox@2',
  worldSaveId:'orchard-sugar-837',saveEpoch:'fresh'} as const;
const roster=['birch','alder'] as const;
type Campaign=ReturnType<typeof createR2CreekOrchardSugarCampaign>;
type Member=Campaign['seats'][number];
type Visit=ReturnType<Member['current']>;
type Dawn=Extract<Visit,{area:'dawn-town'}>;
type Creek=Extract<Visit,{area:'creek-bay'}>;
type Orchard=Extract<Visit,{area:'orchard-valley'}>;
type Sugar=Extract<Visit,{area:'sugar-tide-shoal'}>;
type Operators=Parameters<Parameters<typeof createR2CreekOrchardSugarCampaign>[3]>[0];
type Cell=readonly[number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const noOperator=deny('operator-campaign-inactive');
const nPad=[88,0] as const;
const reverse=(r:readonly Cell[])=>[...r].reverse();
function open(path:string):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const m=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(p:string)=>Native};
  return nodeSqliteConnection(new m.DatabaseSync(path));
}
function fixture(run:(g:Campaign,operators:Operators,archive:SqlConnection,closeArchive:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'orchard-sugar-837-')),path=join(dir,'chapter.sqlite');
  const memory=open(':memory:'),archive=open(path);
  let opened=true;
  const closeArchive=()=>{if(opened){opened=false;archive.close();}};
  try {
    createR2CreekBayStore(memory,{mode:'create-fresh',storage:{kind:'memory'},scope:{...scope,chapter:'creek-bay'},actors:roster,
      readyClaims:[{actorId:'alder',claimId:'only-alder',revision:4},{actorId:'birch',claimId:'only-birch',revision:8}]});
    const capture:{operators?:Operators}={};
    const game=createR2CreekOrchardSugarCampaign({mode:'in-process-r2-creek-orchard-sugar-campaign@1',journal:{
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
function sugar(m:Member):Sugar {
  const p=m.current();if(p.area!=='sugar-tide-shoal')throw Error('No actual Sugar visit');return p;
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


function orchardFromWork(c:Creek,m:Member) {
  northFromWork(c);
  const town=returnFromNorth(c,m);eq(town.reportCourierReturn(),{status:'return-confirmed'});
  const next=reenter(town,m);northFromWest(next);
  eq(ticket(next.prepareOrchard()).cross(),{status:'crossed',destination:'orchard-valley'});
  return orchard(m);
}
function farm(v:Orchard,fromFerry=false) {
  if(fromFerry)walk(v,o.farm,[18,16],o.drying);
  else walk(v,o.drying);
  eq(v.observeTerrace('dry-deck').status,'observed');
  walk(v,[20,16],o.floodedEdge);eq(v.observeTerrace('closed-low-terrace').status,'observed');
  walk(v,[20,16],[18,16],o.farm);
}
function mill(v:Orchard,side:'east'|'west',n:number) {
  const lot=v.takeBatch(side);
  if(lot.status!=='checked-out')throw Error('No own sealed grain');
  eq([lot.trial.grain,lot.trial.flour],[2,0]);
  if(side==='east')walk(v,[26,10],o.east);
  else walk(v,[18,16],o.drying,o.west);
  eq(v.mill(side,'load').status,'trial-operation');
  eq(v.mill(side,'turn').status,'trial-operation');
  const weighed=v.mill(side,'weigh');
  if(weighed.status!=='trial-operation')throw Error('No own physical milled lot');
  eq([weighed.trial.grain,weighed.trial.flour],[0,1]);
  if(side==='east')walk(v,[26,10],o.ferry);
  else walk(v,o.drying,[18,16],o.farm,o.ferry);
  eq(v.deposit(),{status:'transfer-lot-deposited'});
  const held=v.custody();
  if(held.status!=='custody')throw Error('Expected own native escrow');
  eq([held.depositedLots,held.flourInEscrow],[n,n]);
}
function sail(v:Orchard,m:Member) {
  const t=ticket(v.prepareSugar());
  eq(t.cross(),{status:'crossed',destination:'sugar-tide-shoal'});
  const away=sugar(m);
  const landing=feet(away);
  ok(landing.x>=10.5&&landing.x<=10.75&&landing.y===18.5&&landing.z===0);
  return {away,t};
}
function inspect(v:Sugar,route:'shade'|'backup'){
  walk(v,...bayRoad.orchardQuay);
  eq(v.carryNotice().status,'posted-carry-case');
  eq(v.chooseCarryRoute(route),deny('read-own-shore-first'));
  walk(v,...bayRoad.approach,...bayRoad.gauge.slice(1));
  const gauge=v.readShore();
  if(gauge.status!=='checked-training-gauge')throw Error('Missing actual own gauge position');
  eq(gauge.standingWater,260);
  walk(v,...reverse(bayRoad.gauge).slice(1),...reverse(bayRoad.approach).slice(1));
  eq(v.chooseCarryRoute(route).status,'own-carry-route-chosen');
}
function bake(v:Sugar) {
  const borrowed=v.takeBatch();
  if(borrowed.status!=='borrowed-practice-lot')throw Error('Expected two own genuine escrow lots');
  eq([borrowed.batch.flour,borrowed.batch.toast],[2,0]);
  walk(v,...bayRoad.approach,...bayRoad.oven.slice(1));
  const cooked=v.bake();
  if(cooked.status!=='recipe-resealed')throw Error('Oven did not really change local provisions');
  eq([cooked.batch.flour,cooked.batch.toast],[0,1]);
}
function fromReceipt(v:Sugar,route:'shade'|'backup') {
  walk(v,...reverse(route==='shade'?bayRoad.shadeDelivery:bayRoad.backupDelivery),
    ...reverse(bayRoad[route]).slice(1),...reverse(bayRoad.oven).slice(1),
    ...reverse(bayRoad.approach).slice(1),...reverse(bayRoad.orchardQuay).slice(1));
}

test('FND837-1 one own walked expedition to Sugar, ferry without cargo is safe, only two own native lots produce a real returned note',()=>
  fixture((g,ops,archive)=>{
    const [b0,a]=g.seats,c=enter(a),water=ops[0]!.port;
    deliver(c);openWater(ops);eq(c.witness().status,'saved');
    const orchard1=orchardFromWork(c,a);
    eq(orchard1.prepareSugar(),deny('gate-unavailable'));
    farm(orchard1);mill(orchard1,'east',1);
    eq(orchard1.fileSugarReturn(),deny('missing-own-return-letter'));
    const abort=ticket(orchard1.prepareSugar());
    eq(orchard1.view(),deny('passage-pending'));eq(abort.cancel(),{status:'cancelled'});eq(abort.cross(),deny('cancelled'));
    const one=sail(orchard1,a).away;
    eq(orchard1.fileSugarReturn(),deny('stale-visit'));
    inspect(one,'shade');
    eq(one.takeBatch(),deny('awaiting-complete-pair'));
    walk(one,...reverse(bayRoad.orchardQuay));cross(one,'orchard-valley');
    const orchard2=orchard(a);
    eq(orchard2.fileSugarReturn(),deny('missing-own-return-letter'));
    walk(orchard2,o.farm);mill(orchard2,'west',2);
    const {away,t}=sail(orchard2,a);
    eq(water.begin(),noOperator);
    walk(away,...bayRoad.orchardQuay);
    bake(away);eq(away.receive(),deny('need-oven-and-checkpoint'));
    walk(away,...bayRoad.backup);eq(away.checkSeal('backup'),deny('wrong-own-carry-route'));
    walk(away,...reverse(bayRoad.backup),...bayRoad.shade.slice(1));
    const valid=away.checkSeal('shade');
    if(valid.status!=='checked-dry-seal')throw Error('No own actual dry seal');
    walk(away,...bayRoad.shadeDelivery);eq(away.receive(),{status:'private-transfer-rehearsal'});
    fromReceipt(away,'shade');cross(away,'orchard-valley');
    const tied=orchard(a);
    eq(t.cross(),{status:'crossed',destination:'sugar-tide-shoal'});eq(a.current(),tied);
    const f=tied.fileSugarReturn();
    if(f.status!=='own-sugar-carry-note')throw Error('Expected the native own return note');
    eq(f.note.route,'shade');eq(f.note.standingWater,260);eq(f.note.marker,valid.marker);
    eq(f.note.source,'two-own-milled-escrow-lots');eq(f.note.acceptedLocalToast,1);
    ok(Object.isFrozen(f.note)&&!Object.hasOwn(f.note,'receipt')&&!Object.hasOwn(f.note,'reward'));
    eq(away.readTransfer(),deny('stale-visit'));

    const late=enter(b0);deliver(late);eq(late.witness().status,'saved');
    const valley=orchardFromWork(late,b0);
    walk(valley,...orchardRoad.highOutbound);
    const bay=sail(valley,b0).away;inspect(bay,'backup');
    const stock=bay.custody();
    if(stock.status!=='custody')throw Error('Expected late own escrow');
    eq([stock.depositedLots,stock.flourInEscrow,stock.disposition],[0,0,'depositing']);
    eq(Reflect.apply(bay.takeBatch,null,[{actorId:'alder',note:f.note}]),deny('unexpected-campaign-input'));
    eq(bay.takeBatch(),deny('awaiting-complete-pair'));eq(bay.receive(),deny('no-own-lot'));
    walk(bay,...reverse(bayRoad.orchardQuay));cross(bay,'orchard-valley');
    eq(orchard(b0).fileSugarReturn(),deny('missing-own-return-letter'));
    eq(tied.fileSugarReturn(),f);
    eq(boardCount(archive,'alder'),4);eq(boardCount(archive,'birch'),4);
  }));

test('FND837-2 native held-cargo crossing is refused and a wet discard does not restore flour or produce a letter',()=>
  fixture((g,ops)=>{
    const a=g.seats[1]!,c=enter(a);
    deliver(c);openWater(ops);eq(c.witness().status,'saved');
    const v=orchardFromWork(c,a);farm(v);mill(v,'east',1);
    walk(v,o.farm);mill(v,'west',2);
    const {away}=sail(v,a);
    inspect(away,'backup');
    eq(away.takeBatch().status,'borrowed-practice-lot');
    walk(away,...reverse(bayRoad.orchardQuay));
    eq(away.prepare(),deny('local-custody-active'));
    walk(away,...bayRoad.orchardQuay);
    eq(away.returnBatch().status,'returned-practice-lot');
    const safe=away.custody();
    if(safe.status!=='custody')throw Error('Missing native dry return');
    eq([safe.depositedLots,safe.flourInEscrow],[2,2]);
    bake(away);
    walk(away,...bayRoad.backup);eq(away.checkSeal('backup').status,'checked-dry-seal');
    walk(away,...reverse(bayRoad.backup),...bayRoad.wetTest.slice(1));
    eq(away.receive(),deny('wet-seal'));eq(away.readTransfer(),deny('no-own-transfer'));
    walk(away,...reverse(bayRoad.wetTest).slice(1),...reverse(bayRoad.oven).slice(1),...reverse(bayRoad.approach).slice(1));
    eq(away.returnBatch().status,'returned-practice-lot');
    const disposed=away.custody();
    if(disposed.status!=='custody')throw Error('Missing actual disposition');
    eq([disposed.depositedLots,disposed.flourInEscrow,disposed.disposition],[2,0,'discarded']);
    ok(disposed.discarded?.count===1);
    walk(away,...reverse(bayRoad.orchardQuay));cross(away,'orchard-valley');
    const home=orchard(a);
    eq(home.fileSugarReturn(),deny('missing-own-return-letter'));
    eq(a.close(),{status:'closed'});eq(home.prepareSugar(),deny('closed'));
  }));

report('WS-FND-837');
