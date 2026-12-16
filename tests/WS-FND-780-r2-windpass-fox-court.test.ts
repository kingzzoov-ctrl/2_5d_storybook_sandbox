import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createWindpassFoxCourt, type WindpassFoxCourtSeat, type WindpassFoxCourtOptions } from '../server/src/sim/r2_windpass_fox_court.ts';
import { buildCrimsonWindpassScene, WINDPASS_CONTENT, WINDPASS_NODES, WINDPASS_ROADS } from '../server/src/world/chapters/crimson_windpass_scene.ts';
import { buildWindpassFoxCourtScene, FOX_COURT_NODES as n, FOX_COURT_ROAD, FOX_COURT_VERSION,
  FOX_COURT_SIGNS, type FoxCourtCell } from '../server/src/world/chapters/windpass_fox_court_scene.ts';

const options:WindpassFoxCourtOptions={mode:'in-process-windpass-fox-court@1',backend:'memory',
  contentKey:WINDPASS_CONTENT,mapVersion:FOX_COURT_VERSION,authorizedActors:['lead','late']};
type Stage=ReturnType<typeof createWindpassFoxCourt>;
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
const back=(v:readonly FoxCourtCell[])=>[...v].reverse();
function view(p:Stage,s:WindpassFoxCourtSeat) {
  const r=p.view(s);
  if(r.status!=='view'||!r.position) throw Error('No actual authored court body');
  return {...r,position:r.position};
}
function walk(p:Stage,s:WindpassFoxCourtSeat,...points:FoxCourtCell[]) {
  for(const [cx,cy] of points) {
    const tx=cx+0.5,ty=cy+0.5;
    let budget=220;
    while(budget-- > 0) {
      const {x,y}=view(p,s).position;
      if(x===tx&&y===ty)break;
      const dx=Math.sign(tx-x)*Math.min(0.5,Math.abs(tx-x));
      const dy=dx ? 0 : Math.sign(ty-y)*Math.min(0.5,Math.abs(ty-y));
      if(p.step(s,dx,dy).status!=='moved') throw Error('Real refuge approach blocked at '+x+','+y);
    }
    eq(view(p,s).position,{x:tx,y:ty,z:0});
  }
}
function arrive(p:Stage,s:WindpassFoxCourtSeat) {
  walk(p,s,...WINDPASS_ROADS.creek,...WINDPASS_ROADS.lower,...FOX_COURT_ROAD);
}
function telegraph(p:Stage,s:WindpassFoxCourtSeat) {
  eq(p.begin(s),{status:'started-p1-practice'});
  eq(p.begin(s),deny('already-active'));
  eq(view(p,s).warning,null);
  for(let i=0;i<31;i++) {
    eq(p.step(s,0,0).status,'waited');
    eq(view(p,s).warning,null);
  }
  eq(p.step(s,0,0).status,'waited');
  const w=view(p,s).warning;
  if(!w) throw Error('Native first P1 cast did not yield three fans');
  return w;
}

test('FND780-1 copied Windpass keeps public exterior dry and W6/W8 closed; only optional W9 has an authored teaching court',()=>{
  const base=buildCrimsonWindpassScene(), court=buildWindpassFoxCourtScene();
  eq([court.width,court.height,court.engineSize],[80,64,80]);
  const at=(x:FoxCourtCell)=>x[1]*court.engineSize+x[0];
  eq([base.tiles[at(n.focus)]?.obj,court.tiles[at(n.focus)]?.obj],[351,0]);
  for(const a of [WINDPASS_NODES.closedBridge,WINDPASS_NODES.closedCloud]) ok(base.tiles[at(a)]===court.tiles[at(a)]);
  for(const s of FOX_COURT_SIGNS) eq(court.tiles[at(s)]?.obj,516);
  const p=createWindpassFoxCourt(options), feet=p.seats[0]!.seat;
  eq(p.begin(feet),deny('not-at-practice-mark'));
  walk(p,feet,...WINDPASS_ROADS.creek,...WINDPASS_ROADS.bath,...WINDPASS_ROADS.exterior,
    ...back(WINDPASS_ROADS.exterior),...back(WINDPASS_ROADS.bath),...back(WINDPASS_ROADS.creek));
  eq(view(p,feet).outcome,null);
  eq(view(p,feet).warning,null);
  ok(!view(p,feet).active);
});

test('FND780-2 locked native three fans, actual side movement clears by expiry, foreign/idle actors unaffected',()=>{
  const p=createWindpassFoxCourt(options), s=p.seats[0]!.seat, other=p.seats[1]!.seat;
  const idle=view(p,other);
  arrive(p,s);
  eq(p.step({...s},0,0),deny('foreign-seat'));
  const w=telegraph(p,s);
  eq([w.remaining,w.fans.length],[8,3]);
  eq(w.fans.map(f=>[f.kind,f.x,f.y,f.radius,f.arcDegrees,f.degrees,f.direction]),[
    ['sector',69.5,42.5,8,30,155,'西南'],
    ['sector',69.5,42.5,8,30,180,'西'],
    ['sector',69.5,42.5,8,30,205,'西北'],
  ]);
  // Detached projection and invalid step cannot change the locked aim or deadline.
  Reflect.set(w.fans[0]!,'degrees',0);
  eq(p.step(s,0,.51),deny('invalid-step'));
  eq(view(p,s).warning?.fans[0]?.degrees,155);
  eq(view(p,s).warning?.remaining,8);
  walk(p,s,n.northRefuge);
  eq(view(p,s).warning?.fans[1]?.degrees,180);
  eq(view(p,s).warning?.remaining,2);
  eq(view(p,s).outcome,null);
  for(let i=0;i<2;i++) p.step(s,0,0);
  eq(view(p,s).outcome,'cleared-fans');
  eq(view(p,s).warning,null);
  eq(p.reset(s),{status:'reset'});
  eq(view(p,other),idle);
  for(const key of ['award','raid','reward','loot','damage','scene','unlock','phaseTwo','inventory']) ok(!Object.hasOwn(p,key));
});

test('FND780-3 late sidestep stays inside, and physical withdrawal/reentry works without completion',()=>{
  const p=createWindpassFoxCourt(options), s=p.seats[0]!.seat;
  arrive(p,s);
  telegraph(p,s);
  for(let i=0;i<7;i++) p.step(s,0,0);
  eq(p.step(s,0,.5).status,'moved');
  eq(view(p,s).outcome,'inside-fans');
  eq(p.reset(s),deny('not-at-gate-or-refuge'));
  walk(p,s,n.practice,n.threshold);
  eq(p.reset(s),{status:'reset'});
  walk(p,s,n.practice);
  eq(p.begin(s).status,'started-p1-practice');
  walk(p,s,n.threshold);
  eq(view(p,s).outcome,'withdrew');
  eq(view(p,s).warning,null);
  eq(p.reset(s),{status:'reset'});
  walk(p,s,n.lowerClock,...back(WINDPASS_ROADS.lower),...back(WINDPASS_ROADS.creek));
  eq(view(p,s).outcome,null);
  eq(view(p,s).position,{x:18.5,y:55.5,z:0});
});

report('WS-FND-780');
