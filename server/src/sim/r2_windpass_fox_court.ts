import { createBossState, skillWarnGeoms, tickBoss, type BossState } from '../bosses/phases.ts';
import { insideWarn3D, type WarnGeom } from '../mobs/geometry.ts';
import { BOSS_AI_DT_SEC } from '../mobs/host.ts';
import { WINDPASS_CONTENT } from '../world/chapters/crimson_windpass_scene.ts';
import { buildWindpassFoxCourtScene, FOX_COURT_NODES as n, FOX_COURT_VERSION, type FoxCourtCell } from '../world/chapters/windpass_fox_court_scene.ts';
import { WorldSim } from './world_sim.ts';

export interface WindpassFoxCourtOptions {
  readonly mode:'in-process-windpass-fox-court@1';
  readonly backend:'memory';
  readonly contentKey:typeof WINDPASS_CONTENT;
  readonly mapVersion:typeof FOX_COURT_VERSION;
  readonly authorizedActors:readonly string[];
}
const seatTag=Symbol('windpass-fox-court-seat');
export interface WindpassFoxCourtSeat { readonly [seatTag]: true }
const id=(x:unknown):x is string=>typeof x==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(x);
const deny=<R extends string>(reason:R)=>({status:'denied' as const,reason});
type Foot=Readonly<{x:number;y:number;z:number}>;
type Outcome='cleared-fans'|'inside-fans'|'not-demonstrated'|'withdrew'|'unavailable';
type Warning={ shape:readonly WarnGeom[]; remaining:number; readonly beganInside:boolean };
interface Trial { readonly boss:BossState; ticks:number; warning:Warning|null }
const on=(p:Foot|null,[x,y]:FoxCourtCell)=>p!==null && p.z===0 &&
  Math.abs(p.x-x-0.5)<=0.25 && Math.abs(p.y-y-0.5)<=0.25;
const directions=['东','东南','南','西南','西','西北','北','东北'] as const;
function wedgeDirection(angle:number) {
  return directions[((Math.round(angle/45)%8)+8)%8]!;
}

/** Opt-in P1 counterplay fixture, not a raid, settlement, unlock or damage
 * feature. Separate in-process bodies and native boss states per seat. */
export function createWindpassFoxCourt(o:WindpassFoxCourtOptions) {
  const keys=['mode','backend','contentKey','mapVersion','authorizedActors'];
  if(!o || typeof o!=='object' || Reflect.ownKeys(o).length!==keys.length || !keys.every(k=>Object.hasOwn(o,k)) ||
      o.mode!=='in-process-windpass-fox-court@1' || o.backend!=='memory' || o.contentKey!==WINDPASS_CONTENT ||
      o.mapVersion!==FOX_COURT_VERSION || !Array.isArray(o.authorizedActors) || o.authorizedActors.length<1 ||
      o.authorizedActors.length>2 || !Array.from(o.authorizedActors).every(id) ||
      new Set(o.authorizedActors).size!==o.authorizedActors.length) throw new Error('Explicit private Fox court rehearsal required');
  const map=buildWindpassFoxCourtScene();
  const members=new Map<WindpassFoxCourtSeat,ReturnType<typeof makeMember>>();
  function makeMember(actor:string) {
    const world=new WorldSim({ sizeCells:map.engineSize,roomId:JSON.stringify([o.mode,actor]),seed:780,
      collision:true,mobs:false,wiring:false,camps:[],altars:[],archiveSink:null,
      regionAt:()=> 'crimson-windpass', biomeAt:()=> 'SAKURA' });
    for(let y=0;y<map.engineSize;y++) for(let x=0;x<map.engineSize;x++) world.setCell(x,y,map.tiles[y*map.engineSize+x]!);
    world.addPlayer(actor,map.entry[0]+0.5,map.entry[1]+0.5);
    const position=()=>world.playerPosition(actor);
    let trial:Trial|null=null, outcome:Outcome|null=null;
    const finish=(value:Outcome)=>{trial=null;outcome=value;};
    const inside=(g:readonly WarnGeom[],p:Foot)=>g.some(w=>insideWarn3D(w,p.x,p.y,p.z));
    function advance(t:Trial) {
      const p=position();
      if(!p || p.z!==0) return finish('unavailable');
      if(p.x<n.threshold[0]+1) return finish('withdrew');
      if(t.warning) {
        if(--t.warning.remaining===0) finish(!t.warning.beganInside ? 'not-demonstrated'
          : inside(t.warning.shape,p) ? 'inside-fans' : 'cleared-fans');
        return;
      }
      const previous=t.boss.casts;
      t.ticks++;
      tickBoss(t.boss,BOSS_AI_DT_SEC,{ target:p,t:t.ticks*BOSS_AI_DT_SEC });
      if(t.boss.phaseIndex!==0) return finish('unavailable');
      if(t.boss.casts===previous) {
        if(t.ticks>=48) finish('unavailable');
        return;
      }
      const fans=skillWarnGeoms(t.boss,p,t.ticks*BOSS_AI_DT_SEC);
      if(fans.length!==3 || fans.some(w=>w.kind!=='SECTOR'||w.halfDeg!==15||w.radius!==8||w.warnSec!==0.9)) {
        return finish('unavailable');
      }
      const shape=Object.freeze(fans.map(w=>Object.freeze({...w})));
      t.warning={shape,remaining:Math.ceil(fans[0]!.warnSec/BOSS_AI_DT_SEC),beganInside:inside(shape,p)};
    }
    function view() {
      const w=trial?.warning;
      return { status:'view' as const, position:position(), active:trial!==null, outcome,
        warning:w ? {remaining:w.remaining, label:'三道纸扇；从扇缘侧步' as const,
          fans:w.shape.map(g=>({kind:'sector' as const,x:g.cx,y:g.cy,radius:g.radius,
            degrees:g.centerDeg,arcDegrees:g.halfDeg*2,direction:wedgeDirection(g.centerDeg)}))}:null };
    }
    return {
      view,
      begin() {
        if(trial) return deny('already-active');
        if(outcome!==null) return deny('reset-at-gate-or-refuge');
        if(!on(position(),n.practice)) return deny('not-at-practice-mark');
        const boss=createBossState('boss_fox_kitsune',1);
        boss.x=n.focus[0]+0.5; boss.y=n.focus[1]+0.5;
        // Avoid any HP provisioning or phase changes; this is the native P1.
        trial={boss,ticks:0,warning:null};
        return {status:'started-p1-practice' as const};
      },
      step(dx:number,dy:number) {
        if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)>0.5) return deny('invalid-step');
        const p=position();
        if(!p) return deny('unavailable');
        const moved=(dx!==0||dy!==0)&&world.applyPlayerMove(actor,p.x+dx,p.y+dy);
        if(trial) advance(trial);
        return {status:moved ? 'moved' as const:dx===0&&dy===0 ? 'waited' as const:'blocked' as const,frame:view()};
      },
      reset() {
        if(trial || outcome===null) return deny('no-completed-practice');
        const p=position();
        if(![n.threshold,n.northRefuge,n.southRefuge].some(a=>on(p,a))) return deny('not-at-gate-or-refuge');
        outcome=null;
        return {status:'reset' as const};
      },
    };
  }
  const seats=Object.freeze(Array.from(o.authorizedActors,actor=>{
    const seat:WindpassFoxCourtSeat=Object.freeze({[seatTag]:true as const});
    members.set(seat,makeMember(actor));
    return Object.freeze({actor,seat});
  }));
  return Object.freeze({
    seats,
    view:(seat:WindpassFoxCourtSeat)=>members.get(seat)?.view()??deny('foreign-seat'),
    step:(seat:WindpassFoxCourtSeat,dx:number,dy:number)=>members.get(seat)?.step(dx,dy)??deny('foreign-seat'),
    begin:(seat:WindpassFoxCourtSeat)=>members.get(seat)?.begin()??deny('foreign-seat'),
    reset:(seat:WindpassFoxCourtSeat)=>members.get(seat)?.reset()??deny('foreign-seat'),
  });
}
