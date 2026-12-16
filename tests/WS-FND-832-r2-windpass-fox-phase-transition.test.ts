import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  createWindpassFoxCounterTrial, createWindpassFoxPhaseTraining, type FoxCounterAttempt, type FoxCounterSeat,
} from '../server/src/sim/r2_windpass_fox_counter_trial.ts';
import { WINDPASS_ROADS } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import { FOX_COURT_NODES as n, FOX_COURT_VERSION } from '../server/src/world/chapters/windpass_fox_court_scene.ts';

const opts={mode:'in-process-windpass-fox-phase-training@2',backend:'memory',contentKey:'storybook-r2-preview@1',
  mapVersion:FOX_COURT_VERSION,authorizedActors:['moss','quill']} as const;
type Court=ReturnType<typeof createWindpassFoxPhaseTraining>;
type Cell=readonly [number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
function phase(c:Court,s:FoxCounterSeat) {
  const p=c.viewPhases(s);
  if(p.status!=='phase-training-view'||!p.frame.position||!p.frame.vitals)throw Error('Expected own native training frame');
  return {...p,foot:p.frame.position,hp:p.frame.vitals.hp};
}
function beat(c:Court,s:FoxCounterSeat,a:FoxCounterAttempt,dx=0,dy=0) {
  const r=c.step(s,a,dx,dy);if(r.status==='denied')throw Error(r.reason);return r;
}
function walk(c:Court,s:FoxCounterSeat,x:number,y:number,a?:FoxCounterAttempt) {
  for(let i=0;i<280;i++){
    const p=phase(c,s).foot;
    if(p.x===x&&p.y===y)return;
    const dx=Math.sign(x-p.x)*Math.min(.5,Math.abs(x-p.x));
    const dy=dx?0:Math.sign(y-p.y)*Math.min(.5,Math.abs(y-p.y));
    const r=a?beat(c,s,a,dx,dy):c.walk(s,dx,dy);
    if(r.status!=='moved')throw Error('Blocked physical test approach at '+JSON.stringify(p));
  }
  throw Error('Did not reach the authored mark');
}
function at(c:Court,s:FoxCounterSeat,[x,y]:Cell,a?:FoxCounterAttempt) {walk(c,s,x+.5,y+.5,a);}
function enter(c:Court,s:FoxCounterSeat) {
  for(const cell of [...WINDPASS_ROADS.creek,...WINDPASS_ROADS.lower,n.threshold,n.practice])at(c,s,cell);
  const r=c.begin(s);
  if(r.status!=='started-p1-trial')throw Error(r.reason);
  eq(r.frame.boss,{hp:160,maxHp:160,phase:0});
  return r.attempt;
}
function fan(c:Court,s:FoxCounterSeat,a:FoxCounterAttempt) {
  for(let i=0;i<60;i++){if(phase(c,s).frame.warning)return;beat(c,s,a);}
  throw Error('No real P1 cast');
}
function rings(c:Court,s:FoxCounterSeat,a:FoxCounterAttempt) {
  for(let i=0;i<76;i++){const r=phase(c,s).rings;if(r)return r;beat(c,s,a);}
  throw Error('No real P2 cast');
}
function rise(c:Court,s:FoxCounterSeat,a:FoxCounterAttempt) {
  let total=0;
  for(let i=0;i<9;i++){
    const starting=phase(c,s);
    eq(starting.phase,0);
    fan(c,s,a);
    walk(c,s,n.practice[0]+.5,n.practice[1]-2.5,a);
    for(let j=0;j<10&&phase(c,s).frame.warning;j++)beat(c,s,a);
    ok((phase(c,s).frame.counter?.remainingFrames??0)>0,'genuine dodged P1 cue opens one window');
    walk(c,s,n.focus[0],n.focus[1]+.5,a);
    const hit=c.counter(s,a);
    if(hit.status!=='counter-landed')throw Error(hit.reason);
    ok(hit.bossHpLost>0);
    total+=hit.bossHpLost;
    eq(hit.frame.boss?.hp,160-total,'all boss damage came from actual counter calls');
    if((hit.frame.boss?.hp??0)<=96){
      ok((hit.frame.boss?.hp??0)>0&&total>=64);
      eq(phase(c,s).phase,0,'HP alone does not claim phase two before a native frame');
      eq(c.counter(s,a),deny('phase-two-dodge-only'),'old counter cannot be spent again');
      eq(phase(c,s).rings,null);
      for(let j=0;j<8&&phase(c,s).phase===0;j++)beat(c,s,a);
      const p=phase(c,s);
      eq(p.phase,1);eq(p.frame.boss,{hp:160-total,maxHp:160,phase:1});
      eq(p.frame.warning,null);eq(p.rings,null);
      return;
    }
    eq(c.counter(s,a),deny('no-counter-window'));
    at(c,s,n.practice,a);
  }
  throw Error('Authentic attacks did not cross trainer HP threshold');
}

test('FND832 separate profile requires actual entry; unchanged legacy has no phase control or scaled HP',()=>{
  let rejected=0;
  for(const wrong of [{...opts,trainingHp:1},{...opts,mode:'in-process-windpass-fox-counter-trial@1'}]){
    try{createWindpassFoxPhaseTraining(wrong as typeof opts);}catch{rejected++;}
  }
  eq(rejected,2);
  const c=createWindpassFoxPhaseTraining(opts),a=c.seats[0]!.seat,b=c.seats[1]!.seat;
  eq(c.begin(a),deny('not-at-practice-mark'));
  const key=enter(c,a);
  eq(c.step(b,key,0,0),deny('wrong-or-retired-attempt'));
  eq(phase(c,b).phase,null);eq(phase(c,b).rings,null);
  const legacy=createWindpassFoxCounterTrial({...opts,mode:'in-process-windpass-fox-counter-trial@1'});
  const old=legacy.seats[0]!.seat;
  for(const [cx,cy] of [...WINDPASS_ROADS.creek,...WINDPASS_ROADS.lower,n.threshold,n.practice]){
    for(let i=0;i<280;i++){
      const q=legacy.view(old);
      if(q.status!=='view'||!q.position)throw Error('Missing legacy pose');
      const dx=Math.sign(cx+.5-q.position.x)*Math.min(.5,Math.abs(cx+.5-q.position.x));
      const dy=dx?0:Math.sign(cy+.5-q.position.y)*Math.min(.5,Math.abs(cy+.5-q.position.y));
      if(dx===0&&dy===0)break;
      if(legacy.walk(old,dx,dy).status!=='moved')throw Error('Blocked legacy authored route');
    }
  }
  const begun=legacy.begin(old);
  if(begun.status!=='started-p1-trial')throw Error(begun.reason);
  eq(begun.frame.boss,{hp:7500,maxHp:7500,phase:0});
  eq(Object.hasOwn(legacy,'viewPhases'),false);
});

test('FND832 real HP cut creates four native rings; physically getting out is not a hit or an automatic clear',()=>{
  const c=createWindpassFoxPhaseTraining(opts),s=c.seats[0]!.seat,b=c.seats[1]!.seat,a=enter(c,s);
  const peer=phase(c,b);rise(c,s,a);
  walk(c,s,63.5,42.5,a);
  const w=rings(c,s,a),before=phase(c,s).hp;
  eq(w.circles,[{x:75.5,y:42.5,radius:2},{x:69.5,y:48.5,radius:2},
    {x:63.5,y:42.5,radius:2},{x:69.5,y:36.5,radius:2}]);
  eq(w.round,1);ok(w.remainingFrames>24);
  eq(Object.keys(w.circles[0]!).sort(),['radius','x','y']);
  eq(Reflect.set(w.circles[0]!,'x',1),false);
  walk(c,s,63.5,39.5,a);
  eq(phase(c,s).rings?.circles,w.circles);
  for(let i=0;i<11&&phase(c,s).rings;i++)beat(c,s,a);
  const after=phase(c,s);
  eq(after.lastRing,{round:1,outcome:'dodged',hpLost:0});eq(after.hp,before);
  eq(after.frame.personal,{clearCount:0,bestUnhurtCounters:0});
  eq(c.counter(s,a),deny('phase-two-dodge-only'));
  eq(phase(c,b),peer);
});

test('FND832 stay inside an actual ring until it hits; next cast cannot hit after taking the real west exit',()=>{
  const c=createWindpassFoxPhaseTraining({...opts,authorizedActors:['moss']}),s=c.seats[0]!.seat,a=enter(c,s);
  rise(c,s,a);walk(c,s,63.5,42.5,a);
  const w=rings(c,s,a),before=phase(c,s).hp;
  for(let i=0;i<9&&(phase(c,s).rings?.remainingFrames??0)>4;i++){
    beat(c,s,a);
    eq(phase(c,s).hp,before,'not before this visible cast is due');
  }
  beat(c,s,a);
  const cut=phase(c,s);
  ok(cut.hp<before);
  eq(cut.lastRing,{round:w.round,outcome:'hit',hpLost:before-cut.hp});

  rings(c,s,a);walk(c,s,62,42.5,a);
  for(let i=0;i<9&&(phase(c,s).rings?.remainingFrames??0)>4;i++)beat(c,s,a);
  ok(phase(c,s).rings,'west ring still pending on the last doorway step');
  const hp=phase(c,s).hp;
  const withdrew=beat(c,s,a,-.5,0);
  eq(withdrew.frame.position,{x:61.5,y:42.5,z:0});
  eq(withdrew.frame.last?.outcome,'withdrew');
  ok((withdrew.frame.vitals?.hp??0)>=hp);
  eq(phase(c,s).lastRing,cut.lastRing,'withdrawal does not invent another strike or dodge');
  eq(c.step(s,a,0,0),deny('wrong-or-retired-attempt'));
  eq(c.reset(s).status,'ready-for-rematch');
  eq(phase(c,s).phase,null);eq(phase(c,s).lastRing,null);
  at(c,s,n.practice);
  const retry=c.begin(s);
  if(retry.status!=='started-p1-trial')throw Error(retry.reason);
  ok(retry.attempt!==a);eq(retry.frame.boss,{hp:160,maxHp:160,phase:0});
});
report('WS-FND-832');
