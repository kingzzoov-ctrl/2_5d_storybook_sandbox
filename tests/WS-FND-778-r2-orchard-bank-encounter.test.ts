import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createOrchardBankEncounter, ORCHARD_CRAB_TRIAL, type OrchardBankEncounterOptions } from '../server/src/sim/r2_orchard_bank_encounter.ts';
import { ORCHARD_CONTENT, ORCHARD_MAP, ORCHARD_ROADS } from '../server/src/world/chapters/orchard_valley_scene.ts';

const options:OrchardBankEncounterOptions={mode:'in-process-orchard-bank-encounter@1',backend:'memory',
  contentKey:ORCHARD_CONTENT,mapVersion:ORCHARD_MAP};
type Trial=ReturnType<typeof createOrchardBankEncounter>;
type Cell=readonly [number,number];
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
function walk(p:Trial,...cells:Cell[]) {
  for (const [cx,cy] of cells) {
    const tx=cx+0.5,ty=cy+0.5;
    let budget=200;
    for (;;) {
      const body=p.view().position;
      if (!body || budget--<=0) throw Error('Orchard protected bank walk failed');
      const {x,y}=body;
      if (x===tx&&y===ty) break;
      const dx=Math.sign(tx-x)*Math.min(.5,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(.5,Math.abs(ty-y));
      if(p.step(dx,dy).status!=='moved') throw Error('Physical bank route blocked at '+x+','+y);
    }
  }
}
function begin(p:Trial) {
  walk(p,[4,22],[31,22],ORCHARD_CRAB_TRIAL.lookout);
  eq(p.begin(),{status:'begun'});
  eq(p.begin(),deny('already-active'));
  eq(p.view().warning,null);
  const start=p.step(0,0);
  if(start.status==='denied' || !start.frame.warning) throw Error('No actual Ironclaw telegraph');
  return start.frame.warning;
}
test('FND778-1 real AI pinch circle, physical sidestep at deadline, public safe landing and lawful independent retry',()=>{
  const p=createOrchardBankEncounter(options);
  eq(p.begin(),deny('not-at-lookout'));
  const w=begin(p);
  eq([w.x,w.y,w.radius,w.ticksRemaining],[31.5,21.5,1,5]);
  eq(w.label,'铁钳圈 · 侧步避开');
  // A projection cannot mutate the authoritative geometry or buy more turns.
  Reflect.set(w,'radius',999);
  eq(p.step(0,0.51),deny('invalid-step'));
  eq(p.view().warning?.ticksRemaining,5);
  eq(p.view().warning?.radius,1);
  for(let i=0;i<4;i++) eq(p.step(0,.5).status,'moved');
  eq(p.view().position,{x:31.5,y:23.5,z:0});
  eq(p.view().outcome,null);
  eq(p.step(0,0).status,'waited');
  eq(p.view().outcome,'cleared-circle');
  eq(p.view().warning,null);
  eq(p.view().crab,null);
  eq(p.begin(),deny('return-to-refuge-first'));
  eq(p.resetAtRefuge(),{status:'reset'});
  eq(p.view().outcome,null);
  walk(p,ORCHARD_CRAB_TRIAL.lookout);
  eq(p.begin().status,'begun');
  p.step(0,0);
  eq(p.view().warning?.ticksRemaining,5);
  for(const key of ['damage','loot','inventory','reward','receipt','unlock','terrain']) ok(!Object.hasOwn(p,key));
});

test('FND778-2 circle edge counts inside, not a success; refuge has a real wall and reset is position-bound',()=>{
  const p=createOrchardBankEncounter(options);
  begin(p);
  eq(p.step(0,.5).status,'moved');
  eq(p.step(0,.5).status,'moved');
  for(let i=0;i<3;i++) p.step(0,0);
  eq(p.view().position,{x:31.5,y:22.5,z:0});
  eq(p.view().outcome,'inside-circle');
  eq(p.resetAtRefuge(),deny('not-at-refuge'));
  walk(p,ORCHARD_CRAB_TRIAL.shelter);
  eq(p.step(0,.5).status,'blocked'); // scene wall, not an arbitrary action rule
  eq(p.resetAtRefuge(),{status:'reset'});
});

test('FND778-3 existing high-bank path remains a noncombat bypass with no automatic activation or rewards',()=>{
  const p=createOrchardBankEncounter(options);
  walk(p,...ORCHARD_ROADS.highOutbound,...ORCHARD_ROADS.highReturn);
  eq(p.view(),{position:{x:4.5,y:16.5,z:0},crab:null,warning:null,outcome:null});
  eq(p.resetAtRefuge(),deny('no-completed-lesson'));
  let refused=false;
  try {createOrchardBankEncounter({...options,mapVersion:'legacy' as typeof ORCHARD_MAP});}
  catch {refused=true;}
  ok(refused);
});

report('WS-FND-778');
