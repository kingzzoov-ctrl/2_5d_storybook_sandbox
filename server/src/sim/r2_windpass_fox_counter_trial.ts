import { BOSS_BY_ID } from '../../../shared/constants/bosses.ts';
import { DT } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../../../shared/types/tile.ts';
import { phaseIndexFor, skillWarnGeoms, type BossState } from '../bosses/phases.ts';
import { insideWarn3D, type WarnGeom } from '../mobs/geometry.ts';
import { losBlocked } from '../world/vision.ts';
import { WINDPASS_CONTENT } from '../world/chapters/crimson_windpass_scene.ts';
import {
  buildWindpassFoxCourtScene, FOX_COURT_NODES as n, FOX_COURT_VERSION, type FoxCourtCell,
} from '../world/chapters/windpass_fox_court_scene.ts';
import { WorldSim } from './world_sim.ts';

const MODE='in-process-windpass-fox-counter-trial@1';
const PHASE_MODE='in-process-windpass-fox-phase-training@2';
const GATE_P1_MODE='in-process-windpass-fox-gate-p1@1';
export const FOX_GATE_W9_CELL=Object.freeze([55,42] as const);
const PHASE_TRAINING_HP=160;
const BOSS_ID='boss_fox_kitsune';
const successCount=3;
const counterFrames=Math.ceil(1.75/DT);
const framesPerBeat=4;
const maxFrames=Math.ceil(90/DT);
const loanBlade=711;
const seatTag=Symbol('fox-counter-seat'), attemptTag=Symbol('fox-counter-attempt');
export interface FoxCounterSeat { readonly [seatTag]:true }
export interface FoxCounterAttempt { readonly [attemptTag]:true }
export interface WindpassFoxCounterTrialOptions {
  readonly mode:typeof MODE;
  readonly backend:'memory';
  readonly contentKey:typeof WINDPASS_CONTENT;
  readonly mapVersion:typeof FOX_COURT_VERSION;
  readonly authorizedActors:readonly string[];
}
export type WindpassFoxPhaseTrainingOptions=Readonly<
  Omit<WindpassFoxCounterTrialOptions,'mode'>&{mode:typeof PHASE_MODE}
>;
export type WindpassFoxGateP1Options=Readonly<
  Omit<WindpassFoxCounterTrialOptions,'mode'>&{mode:typeof GATE_P1_MODE;worldSaveId:string;saveEpoch:string}
>;
type Foot={x:number;y:number;z:number};
type Result='cleared-p1-trial'|'knocked-out'|'withdrew'|'time-ended'|'unavailable';
type Warning={readonly shape:readonly WarnGeom[];readonly until:number;readonly beganInside:boolean;readonly phase:0|1};
type RingResult=Readonly<{round:number;outcome:'hit'|'dodged'|'clear-ground'|'inside-no-damage';hpLost:number}>;
type Attempt={ readonly key:FoxCounterAttempt;readonly boss:BossState;frames:number;casts:number;
  counters:number;landedDamage:number;tookDamage:number;warning:Warning|null;counterUntil:number;
  thresholdHit:boolean;phaseTwo:boolean;ringRound:number; };
const keys=['mode','backend','contentKey','mapVersion','authorizedActors'] as const;
const results:Readonly<Record<Result,string>>=Object.freeze({
  'cleared-p1-trial':'绯月收扇。三次反击已记；去门边或避让位可再练。',
  'knocked-out':'先回下钟歇一下。未记通关。',
  'withdrew':'已离开狐苑。可以在门边重新备场。',
  'time-ended':'这一轮已收场。从门边或避让位重新开始。',
  'unavailable':'本轮无法继续；沿来路退回门边。',
});
const allowed=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(v);
const deny=<R extends string>(reason:R)=>Object.freeze({status:'denied' as const,reason});
const at=(p:Foot|null,[x,y]:FoxCourtCell)=>p!==null&&p.z===0&&Math.abs(p.x-x-.5)<=.25&&Math.abs(p.y-y-.5)<=.25;
const affordableStep=(x:number,y:number)=>Number.isFinite(x)&&Number.isFinite(y)&&Math.hypot(x,y)<=.5;

/**
 * Optional P1 practice with actual health and successful counters, not a boss
 * raid or an inventory event. Installer-owned seats are never client tokens.
 * The native world does not generate ambient strikes in this mode: one native
 * cast supplies a frozen warning, then the owner's live body and native
 * Vitals decide the hit when those exact visible frames have elapsed.
 */
export function createWindpassFoxCounterTrial(o:WindpassFoxCounterTrialOptions) {
  return install(o,false).legacy;
}

/** Explicitly scaled practice, never a campaign boss or loot route. */
export function createWindpassFoxPhaseTraining(o:WindpassFoxPhaseTrainingOptions) {
  const built=install(o,true);
  return Object.freeze({...built.legacy,viewPhases:built.viewPhases});
}

/** Trusted passage receiver, not a second route out of this private W9. */
export function createWindpassFoxGateP1Trial(o:WindpassFoxGateP1Options) {
  const built=install(o,false,true);
  return Object.freeze({...built.legacy,checkGate:built.checkGate});
}

function install(o:WindpassFoxCounterTrialOptions|WindpassFoxPhaseTrainingOptions|WindpassFoxGateP1Options,
  training:boolean,gated=false) {
  const mode=gated?GATE_P1_MODE:training?PHASE_MODE:MODE;
  const expected=gated?[...keys,'worldSaveId','saveEpoch']:keys;
  if(!o||typeof o!=='object'||Reflect.ownKeys(o).length!==expected.length||!expected.every(k=>Object.hasOwn(o,k))||
    o.mode!==mode||o.backend!=='memory'||o.contentKey!==WINDPASS_CONTENT||o.mapVersion!==FOX_COURT_VERSION||
    !Array.isArray(o.authorizedActors)||o.authorizedActors.length<1||o.authorizedActors.length>2||
    !Array.from(o.authorizedActors).every(allowed)||new Set(o.authorizedActors).size!==o.authorizedActors.length) {
    throw new Error('Explicit isolated Windpass Fox counter trial required');
  }
  const def=BOSS_BY_ID.get(BOSS_ID);
  if(!def||def.biome!=='SAKURA')throw new Error('Reviewed Windpass Fox definition required');
  const gateScope=gated&&'worldSaveId' in o&&'saveEpoch' in o&&allowed(o.worldSaveId)&&allowed(o.saveEpoch)
    ?Object.freeze([o.worldSaveId,o.saveEpoch] as const):null;
  if(gated&&!gateScope)throw new Error('Explicit W9 passage scope required');
  const map=buildWindpassFoxCourtScene();
  const [gateX,gateY]=FOX_GATE_W9_CELL;
  if(gated){
    const cell=(x:number,y:number)=>map.tiles[y*map.engineSize+x];
    const dryMark=(x:number,y:number)=>{
      const t=cell(x,y);return t?.floor===2&&t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.obj===0;
    };
    if(!dryMark(gateX,gateY)||!dryMark(gateX-1,gateY)||!dryMark(...n.northRefuge)||
      cell(gateX,gateY-1)?.obj!==351||cell(gateX,gateY+1)?.obj!==351)throw new Error('Authored W9 aperture changed');
  }
  const altar=Object.freeze({id:'private-fox-court-practice-focus',x:n.focus[0]+.5,y:n.focus[1]+.5,biome:def.biome});
  const entryCell=gated?FOX_GATE_W9_CELL:map.entry;
  const entry=Object.freeze({x:entryCell[0]+.5,y:entryCell[1]+.5,z:0});
  const refuge=gated?n.northRefuge:n.lowerClock;
  const evacuation=Object.freeze({x:refuge[0]+.5,y:refuge[1]+.5,z:0});
  const members=new Map<FoxCounterSeat,ReturnType<typeof makeMember>>();
  function makeMember(actor:string) {
    let serial=0;
    const fresh=(p:Readonly<Foot>)=>{
      const sim=new WorldSim({sizeCells:map.engineSize,roomId:JSON.stringify([mode,...(gateScope??[]),actor,serial++]),seed:829,
        collision:true,mobs:false,wiring:false,camps:[],altars:[altar],archiveSink:null,
        townCenter:{x:1,y:1},regionAt:()=> 'crimson-windpass',biomeAt:()=> 'SAKURA'});
      for(let y=0;y<map.engineSize;y++)for(let x=0;x<map.engineSize;x++)sim.setCell(x,y,map.tiles[y*map.engineSize+x]!);
      // A real wall in this installed W9 copy alone. The adjacent original
      // Wind body is still parked on dry ground in its own scene.
      if(gated)sim.setCell(gateX-1,gateY,{elev:Elevation.GROUND,base:BaseFluid.ROCK,obj:351,floor:0,wire:0,meta:0});
      sim.addPlayer(actor,p.x,p.y);
      // Scene-owned temporary loadout, never put into a bag or a persisted profile.
      sim.setProfile(actor,{wearing:[loanBlade]});
      return sim;
    };
    let world=fresh(entry);
    let trial:Attempt|null=null;
    let prior:Readonly<{outcome:Result;counters:number;landedDamage:number;tookDamage:number;remainingBossHp:number}>|null=null;
    let clearCount=0,cleanBest=0;
    let lastRing:RingResult|null=null;
    const position=()=>world.playerPosition(actor);
    const vitals=()=>world.vitalsOf(actor);
    function footing(p:Foot|null) {
      if(!p||p.z!==0)return false;
      const x=Math.floor(p.x),y=Math.floor(p.y);
      if(x<0||y<0||x>=map.width||y>=map.height)return false;
      const f=world.grid.fieldsAt(x,y);
      return f.elev===Elevation.GROUND&&f.base===BaseFluid.GRASS&&f.floor===2&&!world.grid.isSolidAt(x,y)&&
        world.fluid.amountAt(x,y)===0;
    }
    // Only the installed body may prove a dry, quiet passage. Never use the
    // projected fight/result frame here: a reward adapter may decorate it.
    function checkGate() {
      const p=position();
      if(!gated||!at(p,FOX_GATE_W9_CELL)||!footing(p))return deny('no-own-w9-gate');
      if(trial)return deny('trial-still-active');
      const hp=vitals();
      if(!hp||!(hp.hp>0)||hp.downed)return deny('recover-at-entrance');
      return Object.freeze({status:'own-dry-w9-gate' as const});
    }
    const westOfCourt=(p:Foot)=>p.x<n.threshold[0]+1;
    const inside=(g:readonly WarnGeom[],p:Foot)=>g.some(w=>insideWarn3D(w,p.x,p.y,p.z));
    const hasSight=(x:number,y:number,p:Foot)=>!losBlocked(x,y,p.x,p.y,(cx,cy)=>world.grid.isSolidAt(cx,cy));
    const canSee=(b:BossState,p:Foot)=>hasSight(b.x,b.y,p);
    function finish(t:Attempt,outcome:Result) {
      prior=Object.freeze({outcome,counters:t.counters,landedDamage:t.landedDamage,tookDamage:t.tookDamage,
        remainingBossHp:t.boss.hp});
      if(outcome==='cleared-p1-trial') {
        clearCount++; if(t.tookDamage===0)cleanBest=Math.max(cleanBest,t.counters);
      }
      trial=null;
      world.bossRaid.despawn(BOSS_ID);
    }
    function advance(t:Attempt) {
      for(let i=0;i<framesPerBeat&&trial===t;i++){
        world.tick();t.frames++;
        const p=position(), hp=vitals();
        if(!p||!hp||!footing(p))return finish(t,'unavailable');
        if(hp.downed)return finish(t,'knocked-out');
        if(westOfCourt(p))return finish(t,'withdrew');
        if(t.frames>=maxFrames)return finish(t,'time-ended');
        if(t.boss.hp<=0)return finish(t,'unavailable');
        const phase=t.boss.phaseIndex;
        if(phase!==0&&(!training||phase!==1||!t.thresholdHit||t.boss.clones.length!==4))return finish(t,'unavailable');
        if(phase===1&&!t.phaseTwo){
          // A real counter crosses the HP threshold before a native tick
          // creates the clones. Neither old fan nor its counter survives.
          t.phaseTwo=true;t.warning=null;t.counterUntil=0;t.casts=t.boss.casts;
        }
        const w=t.warning;
        if(w&&t.frames>=w.until){
          t.warning=null;
          const standingInside=inside(w.shape,p);
          const ring=w.phase===1?w.shape.find(g=>insideWarn3D(g,p.x,p.y,p.z)&&hasSight(g.cx,g.cy,p)):undefined;
          const fan=w.phase===0&&standingInside&&canSee(t.boss,p);
          let lost=0,downed=false;
          if(fan||ring){
            const origin=ring?{x:ring.cx,y:ring.cy}:t.boss;
            world.vitals.applyHit(BOSS_ID,actor,t.boss.def.level,1,Math.hypot(origin.x-p.x,origin.y-p.y));
            const after=vitals();
            if(after){lost=Math.max(0,hp.hp-after.hp);t.tookDamage+=lost;downed=after.downed;}
          }
          if(w.phase===1){
            lastRing=Object.freeze({round:t.ringRound,hpLost:lost,
              outcome:lost>0?'hit':standingInside?'inside-no-damage':w.beganInside?'dodged':'clear-ground'});
          }else if(!fan&&w.beganInside&&!standingInside){
            t.counterUntil=t.frames+counterFrames;
          }
          if(downed)return finish(t,'knocked-out');
        }
        if(t.boss.casts!==t.casts){
          t.casts=t.boss.casts;
          if(t.warning)return finish(t,'unavailable');
          const geoms=skillWarnGeoms(t.boss,p,t.frames*DT);
          if(phase===1){
            if(geoms.length!==4||geoms.some((g,i)=>g.kind!=='CIRCLE'||g.radius!==2||g.warnSec!==1||
                g.cx!==t.boss.clones[i]!.x||g.cy!==t.boss.clones[i]!.y))return finish(t,'unavailable');
            t.ringRound++;
          }else if(geoms.length!==3||geoms.some(g=>g.kind!=='SECTOR'||g.halfDeg!==15||g.radius!==8||g.warnSec!==.9)) {
            return finish(t,'unavailable');
          }
          const shape=Object.freeze(geoms.map(g=>Object.freeze({...g})));
          t.counterUntil=0;
          t.warning={shape,phase:phase===1?1:0,until:t.frames+Math.ceil(geoms[0]!.warnSec/DT),
            beganInside:inside(shape,p)&&(phase===1||canSee(t.boss,p))};
        }
      }
    }
    function frame() {
      const t=trial,p=position(),v=vitals(),w=t?.warning?.phase===0?t.warning:null;
      return Object.freeze({status:'view' as const,position:p&&Object.freeze(p),vitals:v&&Object.freeze(v),
        stage:t?'active' as const:prior?'finished' as const:'approach' as const,
        boss:t&&Object.freeze({hp:t.boss.hp,maxHp:t.boss.maxHp,phase:t.boss.phaseIndex}),
        guide:prior?(gated&&prior.outcome==='withdrew'?
          '已退出战斗；沿西道走到狐苑门，再回绯樱。':results[prior.outcome]):
          w?'三扇已定，侧步避开再反击。':
          t&&t.counterUntil>t.frames?'扇声落了。靠近绯月，反击一次。':
          t?.phaseTwo?'分身只在圈内蓄力。读圈、侧退，门口始终可退。':
          t?'等绯月举扇。门口始终可退。':gated?'沿窄道到狐苑试演印；退出请亲到西侧接续点。':
          '从下钟沿山道到狐苑试演印，自选是否入场。',
        counter:t&&Object.freeze({earned:t.counters,target:successCount,remainingFrames:Math.max(0,t.counterUntil-t.frames)}),
        warning:w&&t?Object.freeze({cast:t.casts,remainingFrames:w.until-t.frames,
          cue:'raise-paper-fan' as const,label:'纸扇朝向已定，走出扇缘再反击' as const,
          fans:Object.freeze(w.shape.map(g=>Object.freeze({x:g.cx,y:g.cy,radius:g.radius,
            degrees:g.centerDeg,arcDegrees:g.halfDeg*2}))) }):null,
        last:prior,personal:Object.freeze({clearCount,bestUnhurtCounters:cleanBest}),
      });
    }
    function viewPhases() {
      const t=trial,w=t?.warning?.phase===1?t.warning:null;
      return Object.freeze({status:'phase-training-view' as const,frame:frame(),
        profile:'隔离双相校场：练习血量160，不计主线或掉落' as const,
        phase:t?.phaseTwo?1 as const:t?0 as const:null,
        rings:w&&t?Object.freeze({round:t.ringRound,remainingFrames:w.until-t.frames,
          circles:Object.freeze(w.shape.map(g=>Object.freeze({x:g.cx,y:g.cy,radius:g.radius}))) }):null,
        lastRing});
    }
    function moveFoot(dx:number,dy:number) {
      const before=position();
      if(!before||!affordableStep(dx,dy))return 'invalid-step' as const;
      if(dx===0&&dy===0)return 'waited' as const;
      if(!world.applyPlayerMove(actor,before.x+dx,before.y+dy))return 'blocked' as const;
      return 'moved' as const;
    }
    return {
      frame,viewPhases,checkGate,
      walk(dx:number,dy:number) {
        if(trial)return deny('use-current-attempt');
        if(vitals()?.downed)return deny('recover-at-entrance');
        const status=moveFoot(dx,dy);
        return status==='invalid-step'?deny(status):Object.freeze({status,frame:frame()});
      },
      begin() {
        if(trial)return deny('already-active');
        if(prior)return deny('return-or-recover-before-rematch');
        const p=position();
        if(!at(p,n.practice)||!footing(p))return deny('not-at-practice-mark');
        /* One scene-owned practice entry, not a claim about player inventory.
           The native use hook still checks the installed local altar and feet. */
        const entryUse=world.useItem(actor,{itemId:def!.summonItem});
        const boss=world.bossRaid.stateOf(BOSS_ID);
        if(!entryUse.applied||!entryUse.consume||!boss||boss.phaseIndex!==0||boss.hp!==boss.maxHp) {
          world.bossRaid.despawn(BOSS_ID);
          return deny('native-fox-unavailable');
        }
        // A private initial training profile, never a damage operation. The
        // frozen Fox phase thresholds and each later HP delta are native.
        if(training)boss.hp=boss.maxHp=PHASE_TRAINING_HP;
        const key=Object.freeze({[attemptTag]:true as const});
        trial={key,boss,frames:0,casts:boss.casts,warning:null,counterUntil:0,counters:0,landedDamage:0,tookDamage:0,
          thresholdHit:false,phaseTwo:false,ringRound:0};
        return Object.freeze({status:'started-p1-trial' as const,attempt:key,frame:frame()});
      },
      step(key:FoxCounterAttempt,dx:number,dy:number) {
        const t=trial;
        if(!t||t.key!==key)return deny('wrong-or-retired-attempt');
        const status=moveFoot(dx,dy);
        if(status==='invalid-step')return deny(status);
        // Resolve real westward egress before another Boss frame in either
        // phase. Native collision can slide even when the input was blocked;
        // the installed feet, not dx or the movement label, prove retreat.
        const p=position(),hp=vitals();
        if(p&&westOfCourt(p)&&footing(p)&&hp&&hp.hp>0&&!hp.downed)finish(t,'withdrew');
        else advance(t);
        return Object.freeze({status,frame:frame()});
      },
      counter(key:FoxCounterAttempt) {
        const t=trial;
        if(!t||t.key!==key)return deny('wrong-or-retired-attempt');
        if(t.thresholdHit||t.phaseTwo)return deny('phase-two-dodge-only');
        if(t.warning||t.counterUntil<=t.frames)return deny('no-counter-window');
        const p=position(),hp=vitals();
        if(!p||!hp||hp.downed||!footing(p)||!canSee(t.boss,p))return deny('no-own-clear-footing');
        const before=t.boss.hp;
        const strike=world.attackMobAuthorized(actor,BOSS_ID);
        const loss=Math.max(0,before-t.boss.hp);
        if(strike.outcome!=='OK'||!strike.hit||loss===0||strike.hit.hpLoss!==loss)return deny('counter-did-not-land');
        t.counters++;t.landedDamage+=loss;t.counterUntil=0;
        if(phaseIndexFor(t.boss.def,t.boss.hp/t.boss.maxHp)!==0) {
          if(training&&t.boss.hp>0)t.thresholdHit=true;
          else finish(t,'unavailable');
        }else if(!training&&t.counters===successCount)finish(t,'cleared-p1-trial');
        return Object.freeze({status:'counter-landed' as const,bossHpLost:loss,frame:frame()});
      },
      reset() {
        if(trial||!prior)return deny('no-completed-attempt');
        const p=position(),hp=vitals();
        const rescue=prior.outcome==='knocked-out'&&hp?.downed===true;
        if(!rescue&&(!p||!footing(p)||![n.threshold,n.northRefuge,n.southRefuge].some(mark=>at(p,mark))))return deny('return-to-marked-rest');
        world=fresh(rescue?evacuation:p!);prior=null;lastRing=null;
        return Object.freeze({status:rescue?'recovered-at-entrance' as const:'ready-for-rematch' as const,frame:frame()});
      },
    };
  }
  const seats=Object.freeze(Array.from(o.authorizedActors,actor=>{
    const seat=Object.freeze({[seatTag]:true as const});
    members.set(seat,makeMember(actor));return Object.freeze({actor,seat});
  }));
  const legacy=Object.freeze({seats,
    view:(s:FoxCounterSeat)=>members.get(s)?.frame()??deny('foreign-seat'),
    walk:(s:FoxCounterSeat,dx:number,dy:number)=>members.get(s)?.walk(dx,dy)??deny('foreign-seat'),
    begin:(s:FoxCounterSeat)=>members.get(s)?.begin()??deny('foreign-seat'),
    step:(s:FoxCounterSeat,k:FoxCounterAttempt,dx:number,dy:number)=>members.get(s)?.step(k,dx,dy)??deny('foreign-seat'),
    counter:(s:FoxCounterSeat,k:FoxCounterAttempt)=>members.get(s)?.counter(k)??deny('foreign-seat'),
    reset:(s:FoxCounterSeat)=>members.get(s)?.reset()??deny('foreign-seat'),
  });
  return {legacy,
    checkGate:(s:FoxCounterSeat)=>members.get(s)?.checkGate()??deny('foreign-seat'),
    viewPhases:(s:FoxCounterSeat)=>members.get(s)?.viewPhases()??deny('foreign-seat')};
}
