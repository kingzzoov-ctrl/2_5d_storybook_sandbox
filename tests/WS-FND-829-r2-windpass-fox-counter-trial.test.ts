import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createWindpassFoxCourt } from '../server/src/sim/r2_windpass_fox_court.ts';
import { createWindpassFoxCounterTrial, type FoxCounterAttempt, type FoxCounterSeat } from '../server/src/sim/r2_windpass_fox_counter_trial.ts';
import { WINDPASS_ROADS } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import { FOX_COURT_NODES as n, FOX_COURT_VERSION } from '../server/src/world/chapters/windpass_fox_court_scene.ts';

const o={mode:'in-process-windpass-fox-counter-trial@1',backend:'memory',contentKey:'storybook-r2-preview@1',
  mapVersion:FOX_COURT_VERSION,authorizedActors:['moss','quill']} as const;
type Court=ReturnType<typeof createWindpassFoxCounterTrial>;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
function state(c:Court,s:FoxCounterSeat) {
  const f=c.view(s);
  if(f.status!=='view'||!f.position||!f.vitals)throw new Error('Expected the actor’s real frame');
  return {...f,position:f.position,vitals:f.vitals};
}
function step(c:Court,s:FoxCounterSeat,k:FoxCounterAttempt,dx=0,dy=0) {
  const out=c.step(s,k,dx,dy);
  if(out.status==='denied')throw new Error(out.reason);
  return out;
}
function walk(c:Court,s:FoxCounterSeat,x:number,y:number,k?:FoxCounterAttempt) {
  for(let j=0;j<320;j++){
    const a=state(c,s);
    if(a.position.x===x&&a.position.y===y)return a;
    const dx=Math.sign(x-a.position.x)*Math.min(.5,Math.abs(x-a.position.x));
    const dy=dx===0?Math.sign(y-a.position.y)*Math.min(.5,Math.abs(y-a.position.y)):0;
    const r=k&&a.stage==='active'?step(c,s,k,dx,dy):c.walk(s,dx,dy);
    if(r.status!=='moved')throw new Error('Own foot did not move at '+JSON.stringify({from:a.position,x,y,result:r}));
  }
  throw new Error('Real movement did not reach '+x+','+y);
}
function on(c:Court,s:FoxCounterSeat,[x,y]:readonly [number,number],k?:FoxCounterAttempt) {
  return walk(c,s,x+.5,y+.5,k);
}
function begin(c:Court,s:FoxCounterSeat) {
  const p=state(c,s).position,creek=WINDPASS_ROADS.creek[0]!;
  if(p.x===creek[0]+.5&&p.y===creek[1]+.5)for(const mark of [...WINDPASS_ROADS.creek,...WINDPASS_ROADS.lower])on(c,s,mark);
  if(state(c,s).position.x<=n.threshold[0]+.5)on(c,s,n.threshold);
  on(c,s,n.practice);
  const r=c.begin(s);
  if(r.status!=='started-p1-trial')throw new Error(r.reason);
  return r.attempt;
}
function tell(c:Court,s:FoxCounterSeat,k:FoxCounterAttempt) {
  for(let i=0;i<60;i++){
    const v=state(c,s);
    if(v.warning)return v;
    step(c,s,k);
  }
  throw new Error('No native P1 warning');
}
function dodgeFromPractice(c:Court,s:FoxCounterSeat,k:FoxCounterAttempt) {
  const v=tell(c,s,k), startHP=v.vitals.hp;
  ok(v.warning&&v.warning.fans.length===3&&v.warning.remainingFrames>0);
  // Start at the real practice mark in the centre sector, then take the north
  // shoulder past the fixed sectors, not a fake always-outside start.
  const shoulder=walk(c,s,n.practice[0]+.5,n.practice[1]-2.5,k);
  ok((shoulder.warning?.remainingFrames??0)>0,'move out before the scene resolves');
  eq(shoulder.warning?.fans,v.warning?.fans,'aim remains the cast snapshot while feet move');
  for(let i=0;i<10&&state(c,s).warning;i++)step(c,s,k);
  const dodged=state(c,s);
  ok(dodged.counter&&dodged.counter.remainingFrames>0);
  eq(dodged.vitals.hp,startHP);
  return dodged;
}

test('FND829 authored optional entrance is walked, invalid advance is inert and old rehearsal stays damage-free',()=>{
  const c=createWindpassFoxCounterTrial(o),s=c.seats[0]!.seat;
  eq(c.begin(s),deny('not-at-practice-mark'));
  eq(c.counter(s,{} as FoxCounterAttempt),deny('wrong-or-retired-attempt'));
  const start=state(c,s);
  eq(c.walk(s,NaN,0),deny('invalid-step'));
  eq(state(c,s),start);
  const old=createWindpassFoxCourt({...o,mode:'in-process-windpass-fox-court@1'});
  const oldView=old.view(old.seats[0]!.seat);
  if(oldView.status!=='view')throw new Error('Missing old isolated map');
  eq(oldView.position,start.position);
  eq(Object.hasOwn(oldView,'vitals'),false);
  const k=begin(c,s);
  eq(c.begin(s),deny('already-active'));
  eq(c.walk(s,0,.25),deny('use-current-attempt'));
  eq(c.counter(s,k),deny('no-counter-window'));
  const warned=tell(c,s,k);
  eq(c.step(s,k,1,0),deny('invalid-step'));
  eq(state(c,s),warned);
  eq(Reflect.set(warned.warning!.fans[0]!,'degrees',-1),false);
  ok(warned.warning?.fans.every(a=>a.arcDegrees===30&&a.radius===8));
});

test('FND829 stay inside: after visible warning there is real lost HP and KO; recovery opens a fresh body and retires the old token',()=>{
  const c=createWindpassFoxCounterTrial(o),s=c.seats[0]!.seat,b=c.seats[1]!.seat,k=begin(c,s);
  const beforePeer=state(c,b);
  const v=tell(c,s,k);
  for(let i=0;i<7;i++) {
    const waited=step(c,s,k);
    eq(waited.frame.vitals?.hp,v.vitals.hp,'no premature hit');
    ok(waited.frame.warning);
  }
  const harmed=step(c,s,k).frame;
  ok(harmed.vitals!==null&&harmed.vitals.hp<v.vitals.hp);
  eq(c.counter(s,k),deny('no-counter-window'));
  for(let i=0;i<130&&state(c,s).stage==='active';i++)step(c,s,k);
  const down=state(c,s);
  eq(down.last?.outcome,'knocked-out');eq(down.vitals.hp,0);
  ok((down.last?.tookDamage??0)>0);
  eq(down.personal,{clearCount:0,bestUnhurtCounters:0});
  ok(down.guide.includes('下钟'));
  eq(c.walk(s,-.25,0),deny('recover-at-entrance'));
  eq(c.reset(s).status,'recovered-at-entrance');
  eq(state(c,s).position,{x:n.lowerClock[0]+.5,y:n.lowerClock[1]+.5,z:0});
  eq(state(c,s).vitals.hp,state(c,s).vitals.maxHp);
  eq(c.step(s,k,0,0),deny('wrong-or-retired-attempt'));
  eq(state(c,b),beforePeer);
  ok(begin(c,s)!==k);
});

test('FND829 three independent sidesteps only count when actual game attack takes Fox HP; a second player never borrows clear or current attempt',()=>{
  const c=createWindpassFoxCounterTrial(o),s=c.seats[0]!.seat,b=c.seats[1]!.seat,k=begin(c,s);
  const bBefore=state(c,b),start=state(c,s);
  eq(c.step(b,k,0,0),deny('wrong-or-retired-attempt'));
  eq(c.counter(b,k),deny('wrong-or-retired-attempt'));
  const foreign=createWindpassFoxCounterTrial({...o,authorizedActors:['moss']}).seats[0]!.seat;
  eq(c.view(foreign),deny('foreign-seat'));
  for(let hit=1;hit<=3;hit++){
    const dodge=dodgeFromPractice(c,s,k);
    eq(dodge.counter?.earned,hit-1);
    eq(c.counter(s,k),deny('counter-did-not-land'),'far attempt does not become a hit');
    walk(c,s,n.focus[0],n.focus[1]+.5,k);
    const prior=state(c,s),attacked=c.counter(s,k);
    if(attacked.status!=='counter-landed')throw new Error(attacked.reason);
    ok(attacked.bossHpLost>0);
    eq(c.counter(s,k),deny(hit===3?'wrong-or-retired-attempt':'no-counter-window'));
    if(hit<3) {
      eq(attacked.frame.boss?.hp,(prior.boss?.hp??0)-attacked.bossHpLost);
      on(c,s,n.practice,k);
    }
  }
  const passed=state(c,s);
  eq(passed.last?.outcome,'cleared-p1-trial');
  eq(passed.last?.tookDamage,0);
  const record=passed.last;
  ok(record&&start.boss&&record.landedDamage>0&&record.remainingBossHp===start.boss.hp-record.landedDamage&&record.remainingBossHp>0);
  eq(passed.personal,{clearCount:1,bestUnhurtCounters:3});
  eq(state(c,b),bBefore);
  const kb=begin(c,b);
  ok(kb!==k);eq(state(c,b).personal,{clearCount:0,bestUnhurtCounters:0});
  eq(c.reset(s),deny('return-to-marked-rest'));
  on(c,s,n.northRefuge);eq(c.reset(s).status,'ready-for-rematch');
  eq(state(c,s).personal,passed.personal);
  const freshHarness=createWindpassFoxCounterTrial({...o,authorizedActors:['moss']});
  eq(state(freshHarness,freshHarness.seats[0]!.seat).personal,{clearCount:0,bestUnhurtCounters:0});
});

test('FND829 actual outside start unlocks no counter, and a marked gate retreat remains possible during the next cast',()=>{
  const c=createWindpassFoxCounterTrial({...o,authorizedActors:['moss']}),s=c.seats[0]!.seat,k=begin(c,s);
  const told=tell(c,s,k);
  const w=told.warning;
  if(!w)throw Error('Expected cast');
  // Leave on foot toward the authentic wide doorway at x=62.
  const leaving=on(c,s,n.threshold,k);
  eq(leaving.last?.outcome,'withdrew');
  eq(c.counter(s,k),deny('wrong-or-retired-attempt'));
  eq(leaving.personal.clearCount,0);
  eq(c.reset(s).status,'ready-for-rematch');
  // A new attempt from the practice centre returns with no pre-earned window.
  const fresh=begin(c,s);
  ok(fresh!==k);
  for(let j=0;j<7;j++)step(c,s,fresh,0,-.5);
  walk(c,s,76.5,38.5,fresh);
  const outside=tell(c,s,fresh);
  // Native radius is 8; this station is beyond it. Simple waiting there is not mastery.
  const far=walk(c,s,76.5,35.5,fresh);
  ok(far.position.x===76.5&&outside.warning);
  for(let i=0;i<10&&state(c,s).warning;i++)step(c,s,fresh);
  eq(c.counter(s,fresh),deny('no-counter-window'));
  eq(state(c,s).counter?.earned,0);
});
report('WS-FND-829');
