import { MOB_BY_ID } from '../../../shared/constants/mobs.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { MobHost, MOB_AI_DT_SEC } from '../mobs/host.ts';
import { insideWarn3D, type WarnGeom } from '../mobs/geometry.ts';
import { buildOrchardValleyScene, ORCHARD_CHAPTER, ORCHARD_CONTENT, ORCHARD_MAP } from '../world/chapters/orchard_valley_scene.ts';
import { WorldSim } from './world_sim.ts';

export interface OrchardBankEncounterOptions {
  readonly mode:'in-process-orchard-bank-encounter@1';
  readonly backend:'memory';
  readonly contentKey:typeof ORCHARD_CONTENT;
  readonly mapVersion:typeof ORCHARD_MAP;
}
/** Authored dry dike side apron. The untouched path x>33 and y>=23
 * remains outside the creature territory; no actual area or prize is gated. */
export const ORCHARD_CRAB_TRIAL = Object.freeze({
  lookout: Object.freeze([31,21] as const),
  shelter: Object.freeze([31,23] as const),
  home: Object.freeze([30,21] as const),
});
const ACTOR='orchard-bank-practice-body', CRAB='mob_crab_river#1';
const deny = <R extends string>(reason:R)=>({status:'denied' as const,reason});
type Body = Readonly<{x:number;y:number;z:number}>;
type Outcome = 'cleared-circle' | 'inside-circle' | 'not-demonstrated' | 'unavailable';
type Trial = { readonly host:MobHost; ticks:number; warning: {readonly circle:WarnGeom; readonly due:number; readonly beganInside:boolean} | null };
const maxBeforeWarning=16;
const unitStep=0.5;
const inApron=(x:number,y:number)=>x>=29 && x<34 && y>=21 && y<23;
const nearby=(p:Body | null,[x,y]:readonly [number,number])=>p!==null && p.z===0 &&
  Math.abs(p.x-x-0.5)<=0.25 && Math.abs(p.y-y-0.5)<=0.25;

/** Isolated optional evasion lesson. Actual existing crab AI supplies the
 * circle; evaluating the lesson never resolves health, kills, rewards, or AI
 * mutations on the map. Ticks are bounded authored rehearsal steps, not time. */
export function createOrchardBankEncounter(o:OrchardBankEncounterOptions) {
  const keys=['mode','backend','contentKey','mapVersion'];
  if (!o || typeof o!=='object' || Reflect.ownKeys(o).length!==keys.length || !keys.every(k=>Object.hasOwn(o,k)) ||
      o.mode!=='in-process-orchard-bank-encounter@1' || o.backend!=='memory' ||
      o.contentKey!==ORCHARD_CONTENT || o.mapVersion!==ORCHARD_MAP) throw new Error('Explicit Orchard bank rehearsal only');
  const map=buildOrchardValleyScene();
  const dry=(x:number,y:number)=>{
    const ix=Math.floor(x), iy=Math.floor(y);
    if (ix<0 || iy<0 || ix>=map.width || iy>=map.height) return false;
    const t=map.tiles[iy*map.engineSize+ix]!;
    return t.elev===Elevation.GROUND && t.base===BaseFluid.GRASS && t.floor===2 && t.obj===0;
  };
  for (const [x,y] of Object.values(ORCHARD_CRAB_TRIAL)) if (!dry(x,y)) throw new Error('Orchard crab apron moved outside dry land');
  const world=new WorldSim({sizeCells:map.engineSize,roomId:'orchard-crab-private-practice',seed:778,collision:true,
    mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,regionAt:()=>ORCHARD_CHAPTER,biomeAt:()=> 'VALLEY'});
  for(let y=0;y<map.engineSize;y++) for(let x=0;x<map.engineSize;x++) world.setCell(x,y,map.tiles[y*map.engineSize+x]!);
  world.addPlayer(ACTOR,map.entry[0]+0.5,map.entry[1]+0.5);
  const body=()=>world.playerPosition(ACTOR);
  let trial:Trial|null=null;
  let outcome:Outcome|null=null;
  const forbidden=()=>{throw new Error('Encounter lesson cannot mutate terrain or loot');};
  function finish(result:Outcome) {
    trial=null;
    outcome=result;
  }
  function advance(active:Trial) {
    active.ticks++;
    if (active.warning!==null) {
      if (active.ticks>=active.warning.due) {
        const p=body();
        const w=active.warning;
        finish(p===null || !w.beganInside ? 'not-demonstrated'
          : insideWarn3D(w.circle,p.x,p.y,p.z) ? 'inside-circle' : 'cleared-circle');
      }
      return; // exactly one emitted circle per closed rehearsal
    }
    const before=active.host.runtimeOf(CRAB)?.mem.pinchCount ?? 0;
    const result=active.host.tickMobs([CRAB],MOB_AI_DT_SEC)[0];
    const enemy=active.host.runtimeOf(CRAB);
    if (!result || result.error!==null || !enemy || !inApron(enemy.x,enemy.y)) return finish('unavailable');
    if ((enemy.mem.pinchCount ?? 0)>before) {
      // A generic Host FSM warning is not the crab-specific pinch.
      const actual=result.warns.find(v=>v.kind==='CIRCLE' && v.radius===1 && v.warnSec===0.6);
      if (!actual) return finish('unavailable');
      const p=body();
      active.warning={circle:Object.freeze({...actual}),due:active.ticks+Math.ceil(actual.warnSec/MOB_AI_DT_SEC),
        beganInside:p!==null && insideWarn3D(actual,p.x,p.y,p.z)};
    } else if (active.ticks>=maxBeforeWarning) finish('not-demonstrated');
  }
  function view() {
    const active=trial;
    const w=active?.warning;
    const enemy=active?.host.runtimeOf(CRAB);
    return {
      position:body(), outcome,
      crab:enemy ? {x:enemy.x,y:enemy.y} : null,
      warning:w && active ? { x:w.circle.cx, y:w.circle.cy, radius:w.circle.radius,
        ticksRemaining:w.due-active.ticks, label:'铁钳圈 · 侧步避开' as const } : null,
    };
  }
  return Object.freeze({
    view,
    begin() {
      if (trial!==null) return deny('already-active');
      if (outcome!==null) return deny('return-to-refuge-first');
      if (!nearby(body(),ORCHARD_CRAB_TRIAL.lookout)) return deny('not-at-lookout');
      const def=MOB_BY_ID.get('mob_crab_river');
      if (!def) return deny('unavailable');
      const host=new MobHost({
        probe:(x,y)=>!inApron(x,y) || !dry(x,y),
        inSafeZone:(x,y)=>!inApron(x,y),
        players:()=>{
          const p=body();
          return p && inApron(p.x,p.y) ? [{id:ACTOR,...p,facingDeg:0,afk:false,heldItem:0,wearing:[],playingInstrument:false}] : [];
        },
        groundItems:()=>[],consumeGroundItem:()=>0,setFloor:forbidden,placeObj:forbidden,spawnItem:forbidden,
        frame:()=>trial?.ticks??0,
      },{maxWarnsPerMob:2});
      const [x,y]=ORCHARD_CRAB_TRIAL.home;
      host.addMob(CRAB,def,x+0.5,y+0.5,{anchorX:x+0.5,anchorY:y+0.5,leash:2});
      trial={host,ticks:0,warning:null};
      return {status:'begun' as const};
    },
    step(dx:number,dy:number) {
      if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx,dy)>unitStep) return deny('invalid-step');
      const p=body();
      if (!p) return deny('unavailable');
      const moved=(dx!==0 || dy!==0) && world.applyPlayerMove(ACTOR,p.x+dx,p.y+dy);
      if (trial!==null) advance(trial); // blocked movement and waiting also use one turn
      return {status:moved ? 'moved' as const : dx===0 && dy===0 ? 'waited' as const : 'blocked' as const, frame:view()};
    },
    resetAtRefuge() {
      if (outcome===null || trial!==null) return deny('no-completed-lesson');
      if (!nearby(body(),ORCHARD_CRAB_TRIAL.shelter)) return deny('not-at-refuge');
      outcome=null;
      return {status:'reset' as const};
    },
  });
}
