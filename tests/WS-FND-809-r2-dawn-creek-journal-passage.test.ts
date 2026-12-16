/** Closed native journey fixture, nothing opens a room or network. */
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createR2CreekBayStore } from '../server/src/db/r2_creek_bay_store.ts';
import { createDawnCreekJournalPassage, type DawnCreekJournalPassageOptions } from '../server/src/sim/r2_dawn_creek_passage.ts';
import { reopenR2CreekStoryJournal } from '../server/src/sim/r2_creek_bay_story_journal.ts';

const scope={contentKey:'storybook-r2-preview@1',mapVersion:'creek-bay-graybox@2',worldSaveId:'walked-creek-809',saveEpoch:'first'} as const;
const roster=['birch','alder'] as const; // reversed from both dedicated account queries
const opts=(path:string):DawnCreekJournalPassageOptions=>({
  mode:'in-process-dawn-creek-journal-passage@1',exactDisposablePath:path,waterPublishers:['alder'],
  passage:{mode:'in-process-dawn-creek@1',backend:'memory',contentKey:scope.contentKey,
    townVersion:'dawn-town-first-shift@1',creekVersion:scope.mapVersion,worldSaveId:scope.worldSaveId,saveEpoch:scope.saveEpoch,
    authorizedActors:roster,hydraulicOperators:['alder']},
});
const readOptions=(path:string)=>({mode:'read-creek-story-journal@1' as const,exactDisposablePath:path,scope,authorizedActors:roster});
type Chapter=ReturnType<typeof createDawnCreekJournalPassage>;
type Operators=Parameters<Parameters<typeof createDawnCreekJournalPassage>[3]>[0];
type Member=Chapter['seats'][number];
type Visit=ReturnType<Member['current']>;
type Home=Extract<Visit,{area:'dawn-town'}>;
type Creek=Extract<Visit,{area:'creek-bay'}>;
type Cell=readonly[number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const stale=deny('stale-visit'), pending=deny('passage-pending');
function open(path:string,readOnly=false):SqlConnection {
  type Native=Parameters<typeof nodeSqliteConnection>[0];
  const m=process.getBuiltinModule('node:sqlite') as unknown as {DatabaseSync:new(p:string,o:{readOnly:boolean})=>Native};
  return nodeSqliteConnection(new m.DatabaseSync(path,{readOnly}));
}
function fixture(f:(memory:SqlConnection,archive:SqlConnection,path:string,closeArchive:()=>void)=>void) {
  const dir=mkdtempSync(join(tmpdir(),'r2-walked-creek-809-')), path=join(dir,'actual-journal.sqlite');
  const archive=open(path), memory=open(':memory:');
  let closed=false;
  const closeArchive=()=>{if(!closed){closed=true;archive.close();}};
  try {
    createR2CreekBayStore(memory,{mode:'create-fresh',storage:{kind:'memory'},scope:{...scope,chapter:'creek-bay'},actors:roster,
      readyClaims:[{actorId:'alder',claimId:'original-alder',revision:4},{actorId:'birch',claimId:'late-birch',revision:8}]});
    f(memory,archive,path,closeArchive);
  } finally {closeArchive();memory.close();unlinkSync(path);rmdirSync(dir);}
}
function rejects(f:()=>unknown,fragment:string) {
  let found=false;
  try{f();}catch(e){found=e instanceof Error&&e.message.includes(fragment);}
  ok(found,'Expected '+fragment);
}
function home(m:Member):Home{const p=m.current();if(p.area!=='dawn-town')throw Error('No actual Dawn seat');return p;}
function creek(m:Member):Creek{const p=m.current();if(p.area!=='creek-bay')throw Error('No actual Creek seat');return p;}
function view(p:Visit){
  const r=p.view();
  if(r.status!=='view'||!r.position)throw Error('No current positioned actor');
  return r;
}
function walk(p:Visit,...points:Cell[]) {
  let {x,y}=view(p).position!;
  for(const [cx,cy] of points){
    const xx=cx+.5,yy=cy+.5;
    for(let n=490;x!==xx||y!==yy;){
      if(n--<=0)throw Error('Actual safe road did not reach '+xx+','+yy);
      const dx=Math.sign(xx-x)*Math.min(.25,Math.abs(xx-x));
      const dy=dx===0?Math.sign(yy-y)*Math.min(.25,Math.abs(yy-y)):0;
      const r=p.move(dx,dy);
      if(r.status!=='moved'||!r.position)throw Error('WorldSim blocked at '+x+','+y+' to '+xx+','+yy);
      ({x,y}=r.position);
    }
  }
}
function ready(p:Visit){
  const t=p.prepare();
  if(t.status!=='ready')throw Error('No real crossing: '+t.reason);
  return t;
}
function startShift(t:Home) {
  walk(t,[10,12],[9,11]);eq(t.readBucket().status,'observed-empty-fountain');
  walk(t,[10,12]);eq(t.chooseShift('postal').status,'chosen');
  walk(t,[10,5],[25,5]);eq(t.takeShift().status,'checked-out');
  walk(t,[25,16],[16,16]);eq(t.finishShift().status,'first-shift-complete');
  walk(t,[25,16]);eq(t.verifyLamp().status,'observed-return-lamp');
  walk(t,[10,16],[10,12],[4,12]);eq(t.sign().status,'personal-bookmark');
  eq(t.prepare(),deny('gate-unavailable'));
  walk(t,[2,12]);
}
function enter(m:Member) {
  const t=home(m);
  startShift(t);
  const entry=ready(t);
  eq(t.move(.25,0),pending);
  eq(entry.cross(),{status:'crossed',destination:'creek-bay'});
  eq(t.view(),stale);
  return creek(m);
}
function board(p:Creek) {walk(p,[6,34],[24,34],[24,20],[28,20],[28,16]);}
const post=(p:Creek)=>walk(p,[32,16],[32,39],[38,39],[38,49]);
function delivery(p:Creek) {
  post(p);
  eq(p.collect(),{status:'saved',stage:'prepared-checkpoint',workMode:null});
  eq(p.receive(),deny('D2_WITNESS_OUT_OF_REACH'));
  walk(p,[38,45]);eq(p.check().status,'checked');
  walk(p,[48,45],[48,34],[55,34],[55,27],[56,27],[56,21],[57,21]);
  eq(p.receive(),{status:'committed',kind:'own-delivery'});
}
function finished(mode:'original'|'equivalent') {
  return (['accepted','prepared-checkpoint','work','witnessed'] as const).map((stage,i)=>({stage,route:'courier' as const,workMode:i<2?null:mode}));
}
function fileRows(p:Creek) {
  const r=p.readOwnMilestones();
  if(r.status!=='own-milestones')throw Error('Missing own committed milestones while in Creek');
  return r.milestones;
}
const rowCount=(db:SqlConnection)=>db.get('SELECT count(*) AS n FROM main.r2_creek_story_step',[])?.n;
const unexpected=deny('unexpected-journal-passage-input');
function install(path:string,memory:SqlConnection,archive:SqlConnection) {
  const captured:{ops?:Operators}={};
  const game=createDawnCreekJournalPassage(opts(path),memory,archive,ops=>{captured.ops=ops;});
  if(!captured.ops)throw Error('No explicit trusted host control registration');
  return {game,operators:captured.ops};
}
const retreat=(p:Creek)=>walk(p,[42,21],[42,16],[28,16],[28,20],[24,20],[24,34],[6,34],[0,34]);

test('FND809-1 actual first departure, two private D2 facts, real authorized water and late equivalent own witness, return and native read-only close',()=>
  fixture((memory,archive,path,closeArchive)=>{
    const {game,operators:[manager]}=install(path,memory,archive), [late,a]=game.seats;
    eq([late.actorId,a.actorId,manager.actorId],['birch','alder','alder']);
    eq(Object.keys(game),['seats']);
    const malformed=Reflect.apply(manager.port.begin, null, ['birch']);
    eq(malformed,unexpected);
    ok(Object.isFrozen(malformed));
    eq(Reflect.set(malformed,'reason','changed'),false);
    const originalTown=home(a), otherTown=home(late);
    eq(manager.port.begin(),deny('operator-not-in-creek'));
    eq(originalTown.prepare(),deny('bookmark-required'));
    const first=enter(a);
    eq(view(first).position,{x:.5,y:34.5,z:0});
    eq(Object.keys(view(first)).sort(),['minimumSupply','position','publicRev','status']);
    eq(first.acceptCourier(),deny('FIXED_BOARD_OUT_OF_REACH'));
    for(const action of [first.acceptCourier,first.collect,first.check,first.receive,first.recordWork,first.witness,
      first.readOwnMilestones,first.view,first.prepare])
      eq(Reflect.apply(action,null,[{op:'installMinimum'}]),unexpected);
    const malformedMove=Reflect.apply(first.move,null,[.25,0,{op:'begin'}]);
    eq(malformedMove,unexpected);
    eq(Reflect.set(malformedMove,'status','changed'),false);
    eq(Reflect.apply(manager.port.begin,null,['birch']),unexpected);
    for(const name of ['operators','begin','step','openTail','installMinimum']) {
      ok(!Object.hasOwn(game,name)&&!Object.hasOwn(a,name)&&!Object.hasOwn(first,name));
    }
    eq(fileRows(first),[]);
    board(first);
    eq(first.acceptCourier(),{status:'saved',stage:'accepted',workMode:null});
    eq(manager.port.begin(),deny('VALVE_OUT_OF_REACH'));
    delivery(first);
    eq(first.recordWork(),{status:'saved',stage:'work',workMode:'original'});
    eq(first.witness(),deny('D2_WITNESS_WATER_UNAVAILABLE'));
    eq(manager.port.begin(),{status:'started'});
    eq(manager.port.installMinimum().status,'denied');
    for(let i=0;i<4;i++)eq(manager.port.step(),{status:'trial'});
    eq(manager.port.openTail(),{status:'trial'});
    for(let i=0;i<96;i++)eq(manager.port.step(),{status:'trial'});
    eq(manager.port.installMinimum(),{status:'commissioned',publicRev:1,observedFrames:[68,84,100]});
    eq(first.witness(),{status:'saved',stage:'witnessed',workMode:'original'});
    eq(first.witness(),{status:'replayed',stage:'witnessed',workMode:'original'});
    eq(fileRows(first),finished('original'));
    eq(rowCount(archive),4);
    for(const k of ['preview','seat','commissioner','world','grant','connection','rawValve','receipts','reward'])
      ok(!Object.hasOwn(first,k)&&!Object.hasOwn(originalTown,k));
    eq(Object.keys(fileRows(first)[0]!).sort(),['route','stage','workMode']);

    const second=enter(late);
    eq(otherTown.view(),stale);
    eq(fileRows(second),[]);
    eq(second.witness(),deny('STORY_ORDER_REQUIRED'));
    board(second);
    eq(second.acceptCourier(),{status:'saved',stage:'accepted',workMode:null});
    eq(second.witness(),deny('STORY_ORDER_REQUIRED'));
    delivery(second);
    eq(second.witness(),deny('STORY_ORDER_REQUIRED'));
    eq(second.recordWork(),{status:'saved',stage:'work',workMode:'equivalent'});
    eq(second.witness(),{status:'saved',stage:'witnessed',workMode:'equivalent'});
    eq(fileRows(first),finished('original'));eq(fileRows(second),finished('equivalent'));
    eq(rowCount(archive),8);
    eq(memory.get('SELECT count(*) AS n FROM r2_creek_work_receipt',[])?.n,2);

    retreat(first);
    const toHome=ready(first);
    eq(first.readOwnMilestones(),pending);eq(manager.port.begin(),pending);
    eq(toHome.cancel(),{status:'cancelled'});
    eq(fileRows(first),finished('original'));
    eq(ready(first).cross(),{status:'crossed',destination:'dawn-town'});
    eq(first.readOwnMilestones(),stale);eq(first.witness(),stale);
    eq(manager.port.begin(),stale);
    eq(ready(home(a)).cross(),{status:'crossed',destination:'creek-bay'});
    const next=creek(a);
    ok(next!==first);
    eq(view(next).position,{x:.5,y:34.5,z:0});
    eq(first.recordWork(),stale);
    eq(fileRows(next),finished('original'));eq(fileRows(second),finished('equivalent'));
    closeArchive();
    const ro=open(path,true);
    try{
      const accounts=reopenR2CreekStoryJournal(ro,readOptions(path));
      eq(accounts.map(p=>p.actorId),['alder','birch']);
      for(const [i,mode] of (['original','equivalent'] as const).entries()){
        const r=accounts[i]!.readOwn();
        if(r.status!=='owned-milestones')throw Error('Expected truly stored own stages');
        eq(r.milestones.map(({stage,route,workMode})=>({stage,route,workMode})),finished(mode));
        ok(!Object.hasOwn(accounts[i]!,'position')&&!Object.hasOwn(accounts[i]!,'move'));
      }
    }finally{ro.close();}
  }));

test('FND809-2 no fabricated selector, stale archive scope or second world; caller-owned target rejected before journal writes',()=>
  fixture((memory,archive,path)=>{
    const o=opts(path), host=()=>{};
    rejects(()=>createDawnCreekJournalPassage({...o,mode:'in-process-dawn-creek@1'} as never,memory,archive,host),'Explicit');
    rejects(()=>createDawnCreekJournalPassage(o,memory,archive,null as never),'Explicit');
    rejects(()=>createDawnCreekJournalPassage({...o,exactDisposablePath:path+'-wrong'},memory,archive,host),'Unapproved');
    rejects(()=>createDawnCreekJournalPassage({...o,passage:{...o.passage,saveEpoch:'other'}},memory,archive,host),'Foreign');
    rejects(()=>createDawnCreekJournalPassage({...o,waterPublishers:['birch']},memory,archive,host),'authorized');
    eq(archive.all('SELECT name FROM sqlite_schema',[]),[]);
    const {game}=install(path,memory,archive),[late,a]=game.seats;
    const first=enter(a);board(first);eq(first.acceptCourier().status,'saved');
    const b=home(late), fake=Reflect.apply(b.prepare,first,['alder',fileRows(first),{x:2.5,y:12.5}]);
    eq(fake,deny('bookmark-required'));
    eq(view(b).position,{x:4.5,y:12.5,z:0});
    eq(rowCount(archive),1);
    rejects(()=>createDawnCreekJournalPassage(o,memory,archive,host),'nonempty');
  }));

test('FND809-3 a native checkpoint rollback and retry use the same current actual Creek seat, not an imported receipt',()=>
  fixture((memory,archive,path)=>{
    let fail=false;
    const guarded:SqlConnection={...archive,run(sql,args){
      const r=archive.run(sql,args);
      if(fail&&sql.includes('INSERT INTO main.r2_creek_story_step')&&args[1]===2){
        fail=false;throw Error('Fixture fault after real private checkpoint row');
      }
      return r;
    }};
    const {game:{seats}}=install(path,memory,guarded),p=enter(seats[1]!);
    board(p);eq(p.acceptCourier().status,'saved');post(p);
    const feet=view(p).position;
    fail=true;
    eq(p.collect(),deny('STORY_JOURNAL_UNAVAILABLE'));eq(p.check(),deny('NO_ACTIVE_STORY_TRIP'));
    eq(fileRows(p),[{stage:'accepted',route:'courier',workMode:null}]);eq(view(p).position,feet);
    eq(memory.get('SELECT stage FROM r2_creek_custody WHERE actor_id=?',['alder']),{stage:'ready'});
    eq(p.collect(),{status:'saved',stage:'prepared-checkpoint',workMode:null});
    eq(rowCount(archive),2);
  }));

test('FND809-4 a partial own valve trial before retreat cannot escape its visit or strand the next real trial',()=>
  fixture((memory,archive,path)=>{
    const {game,operators:[manager]}=install(path,memory,archive),a=game.seats[1]!;
    const old=enter(a);
    board(old);eq(old.acceptCourier().status,'saved');delivery(old);
    eq(old.recordWork(),{status:'saved',stage:'work',workMode:'original'});
    eq(manager.port.begin(),{status:'started'});eq(manager.port.step(),{status:'trial'});
    retreat(old); // the actual #752 WorldSim invalidates trials when leaving the dry control apron
    const abort=ready(old);
    eq(manager.port.step(),pending);eq(abort.cancel(),{status:'cancelled'});
    eq(manager.port.step(),deny('STALE_VALVE_TRIAL'));
    eq(ready(old).cross(),{status:'crossed',destination:'dawn-town'});
    eq(manager.port.step(),stale);eq(old.witness(),stale);
    eq(ready(home(a)).cross(),{status:'crossed',destination:'creek-bay'});
    const now=creek(a);
    eq(manager.port.step(),deny('missing-own-valve-trial'));
    eq(now.witness(),deny('D2_WITNESS_OUT_OF_REACH'));
    board(now);
    walk(now,[42,16],[42,21],[57,21]);
    eq(manager.port.begin(),{status:'started'});
    for(let i=0;i<4;i++)eq(manager.port.step(),{status:'trial'});
    eq(manager.port.openTail(),{status:'trial'});
    for(let i=0;i<96;i++)eq(manager.port.step(),{status:'trial'});
    eq(manager.port.installMinimum(),{status:'commissioned',publicRev:1,observedFrames:[68,84,100]});
    eq(now.witness(),{status:'saved',stage:'witnessed',workMode:'original'});
    eq(fileRows(now),finished('original'));eq(rowCount(archive),4);
    eq(memory.get('SELECT count(*) AS n FROM r2_creek_work_receipt',[])?.n,1);
  }));
report('WS-FND-809');
