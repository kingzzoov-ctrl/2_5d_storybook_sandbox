/**
 * Actual native gameplay for the new Salt Tide T4 annex only. A finite
 * hand-transferred charge opens the keeper's shell; elapsed time or a
 * water-looking wire tile alone never does. The old T3 installation is not
 * a source, cooldown, quest, or writer for this local fight.
 */
import { TICK_HZ,RADIUS_PLAYER } from '../../shared/types/physics.ts';
import { BaseFluid,Elevation,packTile } from '../../shared/types/tile.ts';
import { canEnter } from '../../shared/world/passable.ts';
import { FluidKind } from '../../server/src/world/fluid.ts';
import { SALT_TIDE_NODES } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';
import { foodCombatInput } from '../../server/src/combat/cooking.ts';
import { applyDamage, computeDamage, mobCombatProfile } from '../../server/src/combat/damage.ts';
import { warnHitsPlayer } from '../../server/src/combat/vitals.ts';
import { combatantStats } from '../../server/src/combat/weapons.ts';
import { RoomRole, RoomStatus } from '../../server/src/db/repo.ts';
import { rectWarn } from '../../server/src/mobs/geometry.ts';
import { MemberPresence, RoomRuntime } from '../../server/src/net/room.ts';
import { mulberry32, WorldSim } from '../../server/src/sim/world_sim.ts';
import { losBlocked } from '../../server/src/world/vision.ts';
import { bindSaltT4NativeCatch, prepareSaltT4NativeAnnex, originalSaltT4GroundedBody,
  type SaltT4NativeSubject, type SaltT4Pulse } from './catch.ts';
import { SALT_T3_T4_MAP, SALT_T3_T4_MODE, SALT_T3_T4_SEED } from './t3-t4-layout.ts';
import { createNativeLaneCue, type LocalLaneCue } from './lane-cue.ts';
import { SALT_T4_ANNEX_BIOME, SALT_T4_GUARD, SALT_T4_SPECIES, SALT_T4_WATER, SALT_T4_REFUGE,
  saltAnnexArena, saltAnnexDry } from './layout.ts';

const ticks=(n:number)=>Math.ceil(n*TICK_HZ);
const retryGap=ticks(1.1), waveLead=ticks(2.15), exposure=ticks(8.5), attackGap=ticks(.65);
const center=([x,y]:readonly [number,number])=>Object.freeze({x:x+.5,y:y+.5,z:0});
const guard=center(SALT_T4_GUARD.anchor), token=center(SALT_T4_GUARD.token);
const station=center(SALT_T4_WATER.foot), id='r2-salt-t4-catch-keeper';
const lanes=[
  Object.freeze({name:'浅岸线',x:59.5,y:30.5}),
  Object.freeze({name:'正闸线',x:59.5,y:32.5}),
  Object.freeze({name:'外盐线',x:59.5,y:33.5}),
] as const;
const requestId=(s:unknown):s is string=>typeof s==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(s);
const deny=<R extends string>(reason:R)=>Object.freeze({ok:false as const,reason});
type Cap='read'|'challenge'|'work'|'strike'|'scheduler'|'deliver'|'wildlife';
export type SaltT4EncounterAuthority<S extends object>=Readonly<{
  current(s:S):SaltT4NativeSubject|null;
  may(s:S,cap:Cap):boolean;
  /** Native owner must retain its own unknown and stop writing, not roll back two hot slots from a copy. */
  retainUnknown(s:S):void;
}>;
type Prepared=ReturnType<typeof prepareSaltT4NativeAnnex>;
type Position=Readonly<{x:number;y:number;z:number}>;
type Phase='waiting'|'shielded'|'warning'|'exposed'|'paused'|'downed'|'exhausted'|'defeated'|'held';
type WaveFact=Readonly<{
  frame:number; sequence:number; outcome:'off-lane'|'occluded'|'iframe'|'hit'|'undelivered'|'vented'; hpLoss:number;
}>;
// Private historical context from the actual old challenge/release, never
// a new challenge ID, proof of defeating the keeper, or movement authority.
type RetreatEncounter=Readonly<{challengeFrame:number;pulse:SaltT4Pulse|null}>;
type OriginalSaltRetreatFoot=Readonly<{
  context:RetreatEncounter;actorId:string;visit:number;body:SaltT4NativeSubject['body'];member:SaltT4NativeSubject['member'];
  frame:number;tick:number;x:number;y:number;z:number;inArena:boolean;
  destination:'high-bank'|'west-refuge'|null;
}>;
// Optional local source history: one existing keeper never replenishes HP
// when a person pauses or re-challenges. No combat state is driven by this.
type KeeperExposureFact=Readonly<{cueSequence:number;pulse:SaltT4Pulse;until:number}>;
type KeeperDefeatTrace={originChallengeFrame:number;latestChallengeFrame:number;challenges:number;
  lastHp:number;lastHitFrame:number;positiveHits:number;exposure:KeeperExposureFact|null;
  usedPulses:Map<SaltT4Pulse,number>};
type KeeperDefeatRead=Readonly<{id:string;visit:number;originChallengeFrame:number;latestChallengeFrame:number;
  challengeCount:number;defeatFrame:number;initialHp:number;finalHp:0;positiveHits:number;
  contributingPulses:readonly Readonly<{request:string;sequence:number;cueSequence:number;frame:number;moved:number}>[];
  scope:'confirmed-original-local-salt-keeper-defeat';durable:false;fixedChapter:false;rewardGranted:false;
  transportProved:false;publicEntry:false}>;
const bindOnce=new WeakSet<WorldSim>();

/** Week-one private assembler target. Do not construct a second WorldSim or
 * infer an owner from a packet. The final in-process room/writer launcher
 * intentionally lives elsewhere. */
export function bindSaltT4Encounter<S extends object>(
  source:Prepared,room:RoomRuntime,seat:S,owner:SaltT4EncounterAuthority<S>,
) {
  const {world,mode,mapVersion,seed,scene}=source,{grid,fluid,physics,vitals}=world,state=room.state,members=room.members;
  const edition=mode===SALT_T3_T4_MODE&&mapVersion===SALT_T3_T4_MAP&&seed===SALT_T3_T4_SEED;
  if (Object.getPrototypeOf(world)!==WorldSim.prototype||Object.getPrototypeOf(room)!==RoomRuntime.prototype||
      !edition||scene.mapVersion!==mapVersion||source.publicEntry!==false||world.roomId!==room.id||
      room.worldSaveHost!==world||world.sizeCells!==104||world.worldSeed!==seed||
      world.biomeName!==SALT_T4_ANNEX_BIOME||!world.terrainCollision||bindOnce.has(world)||
      !Number.isSafeInteger(world.frame)||world.frame<0) return null;
  const readOwner=(s:S):SaltT4NativeSubject|null=>{
    if(s!==seat)return null;
    try{return owner.current(s);}catch{return null;}
  };
  const first=readOwner(seat);
  if(!first||first.roomId!==room.id||first.frame!==world.frame||
     !Number.isSafeInteger(first.visit)||first.visit<1)return null;
  const {actorId,member,body,visit}=first;
  const row=state.players.length===1&&state.players[0]?.id===actorId?state.players[0]:undefined;
  const health=vitals.get(actorId);
  if(!row||health===null)return null;
  const v=health,clock=createNativeLaneCue(world.frame),random=mulberry32(seed^0x43415443);
  let phase:Phase='waiting', closed=false, busy=false, seenFrame=world.frame, waveIndex=0, nextWave=0,
    exposedUntil=0,nextStrike=0,hp:number=SALT_T4_GUARD.hp, lastWave:WaveFact|null=null,
    exposingPulse:SaltT4Pulse|null=null;
  const strokes=new Map<string,SaltT4Pulse>();
  // Ephemeral only. Native old challenge and true consumed pulse are the
  // sole sources. No timer, dry-route read or client value can set these.
  let retreatEncounter:RetreatEncounter|null=null;
  const issuedRetreatFeet=new WeakSet<OriginalSaltRetreatFoot>();
  let defeatTrace:KeeperDefeatTrace|null=null,defeatRead:KeeperDefeatRead|null=null;
  const exactRoom=()=>room.status===RoomStatus.OPEN&&room.state===state&&state.roomId===room.id&&room.members===members&&
    room.worldSaveHost===world&&world.roomId===room.id&&world.grid===grid&&world.fluid===fluid&&
    world.physics===physics&&world.vitals===vitals;
  function position(s:S):Position|null {
    if(closed||phase==='held'||!exactRoom())return null;
    const q=readOwner(s);
    if(!q||q.actorId!==actorId||q.visit!==visit||q.roomId!==room.id||q.frame!==world.frame||
       q.member!==member||q.body!==body||members.size!==1||members.get(actorId)!==member||member.userId!==actorId||
       !member.connected||member.role!==RoomRole.OWNER||room.memberPresence(member)!==MemberPresence.ACTIVE||
       state.players.length!==1||state.players[0]!==row||body.id!==actorId||physics.bodies.get(actorId)!==body||
       vitals.get(actorId)!==v||world.isPlayerAfk(actorId)||!exactRoom())return null;
    const p=world.playerPosition(actorId);
    return p&&p.x===body.x&&p.y===body.y&&p.z===body.z&&[p.x,p.y,p.z].every(Number.isFinite)&&
      p.x>=0&&p.y>=0&&p.x<104&&p.y<72?p:null;
  }
  const allow=(s:S,cap:Cap)=>{
    if(s!==seat)return false;
    try{return owner.may(s,cap)===true;}catch{return false;}
  };
  const atFrame=(s:S,cap:Cap)=>{
    if(busy||!allow(s,cap)||world.frame!==seenFrame)return null;
    return position(s);
  };
  const dry=(p:Position)=>saltAnnexDry(grid.fieldsAt(Math.floor(p.x),Math.floor(p.y)))&&
    fluid.amountAt(Math.floor(p.x),Math.floor(p.y))===0;
  const arena=(p:Position)=>{
    if(!saltAnnexArena(p.x,p.y))return false;
    const x=Math.floor(p.x),y=Math.floor(p.y),[sx,sy]=SALT_T4_WATER.prompt;
    if(x!==sx||y!==sy)return dry(p);
    const t=grid.fieldsAt(x,y);
    return t.obj===SALT_T4_WATER.obj&&saltAnnexDry({...t,obj:0})&&!grid.isSolidAt(x,y)&&fluid.amountAt(x,y)===0;
  };
  const clear=(a:Position,b:Position)=>!losBlocked(a.x,a.y,b.x,b.y,
    (x,y)=>x<0||x>=104||y<0||y>=72||grid.isSolidAt(x,y));
  const live=()=>Number.isFinite(v.hp)&&v.hp>0&&!v.downed;
  const exactGround=(p:Position)=>p.x===body.x&&p.y===body.y&&p.z===body.z&&arena(p)&&live()&&
    originalSaltT4GroundedBody(world,body);
  const stop=(next:Phase)=>{phase=next;clock.cancel();if(next!=='exposed')exposingPulse=null;};
  const hold=(s:S)=>{
    stop('held');
    try{owner.retainUnknown(s);}catch{/* Local hold is sticky even if the assembler also failed. */}
  };
  const engaged=()=>phase==='shielded'||phase==='warning'||phase==='exposed';

  /** Read-only-aligned facts from the existing original guardian. Any
   * uncertainty drops this prospective history, not old combat outcomes. */
  function observeOwnChallenge(s:S,p:Position){
    try{
      const now=position(s),frame=world.frame,old=defeatTrace;
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!exactGround(now)||
         !Number.isSafeInteger(frame)||frame!==seenFrame||phase!=='shielded'||
         !Number.isFinite(hp)||hp<=0||hp>SALT_T4_GUARD.hp||
         retreatEncounter?.challengeFrame!==frame||retreatEncounter.pulse!==null){
        defeatTrace=null;return;
      }
      if(old===null){
        // Never start a completion proof from an already injured guardian.
        if(hp!==SALT_T4_GUARD.hp)return;
        defeatTrace={originChallengeFrame:frame,latestChallengeFrame:frame,challenges:1,
          lastHp:hp,lastHitFrame:frame,positiveHits:0,exposure:null,usedPulses:new Map<SaltT4Pulse,number>()};
      }else{
        if(old.lastHp!==hp||frame<=old.latestChallengeFrame||!Number.isSafeInteger(old.challenges+1)){
          defeatTrace=null;return;
        }
        // Existing re-challenge keeps its actual old HP and spent water.
        old.latestChallengeFrame=frame;
        old.challenges++;
        old.exposure=null;
      }
    }catch{defeatTrace=null;}
  }
  function observeConsumedExposure(s:S,p:Position,cue:LocalLaneCue,pulse:SaltT4Pulse){
    const trace=defeatTrace;
    if(trace===null)return;
    try{
      const now=position(s),frame=world.frame;
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!exactGround(now)||
         frame!==seenFrame||!Number.isSafeInteger(frame)||phase!=='exposed'||
         exposingPulse!==pulse||strokes.get(pulse.request)!==pulse||retreatEncounter?.pulse!==pulse||
         retreatEncounter.challengeFrame!==trace.latestChallengeFrame||cue.issued<trace.latestChallengeFrame||
         !Number.isSafeInteger(cue.sequence)||cue.sequence<=0||cue.issued>frame||cue.expires<=frame||
         !Number.isSafeInteger(exposedUntil)||exposedUntil<=frame||pulse.frame!==frame||
         !requestId(pulse.request)||!Number.isSafeInteger(pulse.sequence)||pulse.sequence<=0||
         pulse.kind!==FluidKind.WATER||pulse.moved!==SALT_T4_WATER.stroke||
         pulse.sourceBefore-pulse.sourceAfter!==pulse.moved||pulse.receiverAfter-pulse.receiverBefore!==pulse.moved||
         trace.usedPulses.has(pulse)||trace.lastHp!==hp){
        defeatTrace=null;return;
      }
      // The only caller is the original successful consumed native pulse
      // branch, after its existing exact actionable delivered cue proof.
      trace.exposure=Object.freeze({cueSequence:cue.sequence,pulse,until:exposedUntil});
    }catch{defeatTrace=null;}
  }
  function observeOwnAcceptedStrike(s:S,p:Position,pulse:SaltT4Pulse,old:number){
    const trace=defeatTrace;
    if(trace===null)return;
    try{
      const basis=trace.exposure,frame=world.frame,now=position(s),after=hp,defeated=after===0;
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!exactGround(now)||
         frame!==seenFrame||!Number.isSafeInteger(frame)||!basis||basis.pulse!==pulse||
         strokes.get(pulse.request)!==pulse||frame<pulse.frame||frame>=basis.until||basis.until!==exposedUntil||
         !Number.isSafeInteger(basis.cueSequence)||basis.cueSequence<=0||
         phase!==(defeated?'defeated':'exposed')||!Number.isFinite(old)||!Number.isFinite(after)||
         old!==trace.lastHp||old<=0||after<0||after>old){
        defeatTrace=null;return;
      }
      const priorCue=trace.usedPulses.get(pulse);
      if(priorCue!==undefined&&priorCue!==basis.cueSequence){defeatTrace=null;return;}
      if(after===old)return; // The original accepted whiff is not damage evidence.
      if(frame<=trace.lastHitFrame||!Number.isSafeInteger(trace.positiveHits+1)||trace.positiveHits>=4096||
         !trace.usedPulses.has(pulse)&&trace.usedPulses.size>=SALT_T4_WATER.maxStrokes){
        defeatTrace=null;return;
      }
      trace.lastHitFrame=frame;
      trace.lastHp=after;
      trace.positiveHits++;
      trace.usedPulses.set(pulse,basis.cueSequence);
      if(!defeated)return;
      const proofs=[...trace.usedPulses],requests=new Set(proofs.map(([x])=>x.request));
      if(proofs.length===0||requests.size!==proofs.length||proofs.some(([x])=>strokes.get(x.request)!==x))return;
      defeatRead=Object.freeze({id,visit,originChallengeFrame:trace.originChallengeFrame,
        latestChallengeFrame:trace.latestChallengeFrame,challengeCount:trace.challenges,defeatFrame:frame,
        initialHp:SALT_T4_GUARD.hp,finalHp:0,positiveHits:trace.positiveHits,
        contributingPulses:Object.freeze(proofs.map(([x,cueSequence])=>Object.freeze({request:x.request,
          sequence:x.sequence,cueSequence,frame:x.frame,moved:x.moved}))),
        scope:'confirmed-original-local-salt-keeper-defeat',durable:false,fixedChapter:false,
        rewardGranted:false,transportProved:false,publicEntry:false});
    }catch{defeatTrace=null;}
  }
  function readOwnKeeperDefeat(s:S):KeeperDefeatRead|null{
    try{
      const result=defeatRead,trace=defeatTrace,p=position(s);
      return result&&trace&&p&&phase==='defeated'&&hp===0&&trace.lastHp===0&&result.id===id&&result.visit===visit&&
        result.originChallengeFrame===trace.originChallengeFrame&&result.latestChallengeFrame===trace.latestChallengeFrame&&
        result.challengeCount===trace.challenges&&result.defeatFrame===trace.lastHitFrame&&
        result.positiveHits===trace.positiveHits&&result.contributingPulses.length===trace.usedPulses.size&&
        result.contributingPulses.every(r=>{
          const pulse=strokes.get(r.request);
          return pulse!==undefined&&trace.usedPulses.get(pulse)===r.cueSequence&&pulse.sequence===r.sequence&&
            pulse.frame===r.frame&&pulse.moved===r.moved;
        })&&world.frame>=result.defeatFrame?result:null;
    }catch{return null;}
  }

  if(!position(seat)||!dry(guard)||!dry(token)||!dry(station)||!clear(token,guard))return null;
  const water=bindSaltT4NativeCatch(source.handle,room,seat,{
    current:readOwner,
    mayTransfer:s=>busy&&allow(s,'work'),
    mayConsume:s=>busy&&allow(s,'work'),
    retainUnknown:hold,
  });
  if(!water)return null;
  bindOnce.add(world);

  const afterActualFrame=(s:S, previousNativeFrame:number):boolean =>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    if(busy||!allow(s,'scheduler')||closed||phase==='held'||world.frame===seenFrame)return false;
    const frame=world.frame;
    if(previousNativeFrame!==seenFrame||frame!==seenFrame+1||!Number.isSafeInteger(frame)){
      hold(s);return false;
    }
    busy=true;
    try{
      const p=position(s);
      if(!p){hold(s);return false;}
      seenFrame=frame;
      if(engaged()){
        if(v.downed)stop('downed');
        else if(!live()||!dry(guard)){hold(s);return false;}
        else if(!arena(p))stop('paused');
        else if(!water.inspect(s)){hold(s);return false;}
      }
      const beat=clock.afterFrame(frame);
      if(beat.kind==='gap'){hold(s);return false;}
      if(beat.kind!=='waiting'){
        if(phase!=='warning'){hold(s);return false;}
        const cue=beat.cue;
        let outcome:WaveFact['outcome'],hpLoss=0;
        if(beat.kind==='not-delivered')outcome='undelivered';
        else if(!warnHitsPlayer(cue.geometry,p.x,p.y,p.z))outcome='off-lane';
        else if(!clear(guard,p))outcome='occluded';
        else {
          // Real authoritative health, ordinary native invulnerability and normal next slow-frame downed handling.
          const old=v.hp;
          const hit=vitals.applyHit(id,actorId,SALT_T4_GUARD.level,world.mobDamageMulFor(actorId),
            Math.hypot(guard.x-p.x,guard.y-p.y));
          hpLoss=old-v.hp;
          if(hpLoss===0&&!hit.blockedByIframe){hold(s);return false;}
          outcome=hpLoss>0?'hit':'iframe';
        }
        lastWave=Object.freeze({frame,sequence:cue.sequence,outcome,hpLoss});
        if(v.downed)stop('downed');
        else{stop('shielded');nextWave=frame+retryGap;}
      }
      if(phase==='exposed'&&frame>=exposedUntil){
        const state=water.inspect(s);
        if(!state){hold(s);return false;}
        stop(state.remaining===0?'exhausted':'shielded');
        nextWave=frame+retryGap;
      }
      if(phase==='shielded'&&frame>=nextWave&&clear(guard,p)){
        const state=water.inspect(s);
        if(!state){hold(s);return false;}
        if(state.remaining===0)stop('exhausted');
        else {
          const lane=lanes[(state.receiver/SALT_T4_WATER.stroke+waveIndex)%lanes.length]!;
          const geometry=rectWarn(lane.x,lane.y,3.4,.38,0,waveLead/TICK_HZ);
          if(!clock.issue(frame,lane.name,{...geometry,zTolerance:.65},waveLead)){hold(s);return false;}
          waveIndex=(waveIndex+1)%lanes.length;
          phase='warning';
        }
      }
      if(!position(s)){hold(s);return false;}
      return true;
    }catch{hold(s);return false;}
    finally{busy=false;}
  };

  const challenge=(s:S) =>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    const p=atFrame(s,'challenge');
    if(!p||!exactGround(p)||Math.hypot(p.x-token.x,p.y-token.y)>.55||
       !dry(token)||!dry(guard)||!clear(p,guard))return deny('stand-on-keeper-dry-token-foot');
    if(phase!=='waiting'&&phase!=='paused'&&phase!=='downed')return deny('keeper-cannot-be-challenged-now');
    const state=water.inspect(s);
    if(!state||state.remaining<=0)return deny('no-authoritative-sluice-charge');
    if(!exactGround(p))return deny('stand-on-keeper-dry-token-foot');
    // Never replenish the pressurized catch or the keeper by walking out and back.
    stop('shielded');
    nextWave=world.frame+retryGap;
    retreatEncounter=Object.freeze({challengeFrame:world.frame,pulse:null});
    observeOwnChallenge(s,p);
    return Object.freeze({ok:true as const,id,hp,remaining:state.remaining});
  };

  const crank=(s:S,request:unknown) =>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    const p=atFrame(s,'work');
    if(!p||!requestId(request))return deny('no-current-keeper-sluice-request');
    if(strokes.has(request))return deny('original-sluice-pulse-already-spent');
    const cue=clock.read(world.frame);
    if(!exactGround(p)||!dry(station)||Math.abs(p.x-station.x)>.25||Math.abs(p.y-station.y)>.25||
       phase!=='warning'||!cue||!clock.actionable(world.frame,cue))return deny('wait-for-delivered-pressure-warning-at-the-lever');
    busy=true;
    let attempted=false;
    try{
      const result=water.transfer(s,request);
      if(result.status!=='own-salt-t4-pulse')return deny(result.reason);
      attempted=true;
      const receipt=result.receipt;
      const now=position(s);
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!exactGround(now)||
         !clock.actionable(world.frame,cue)||!water.consumeOwnPulse(s,receipt)){
        hold(s);return deny('new-physical-release-unconfirmed');
      }
      strokes.set(request,receipt);
      stop('exposed');
      exposingPulse=receipt;
      exposedUntil=world.frame+exposure;
      lastWave=Object.freeze({frame:world.frame,sequence:cue.sequence,outcome:'vented',hpLoss:0});
      if(retreatEncounter!==null)
        retreatEncounter=Object.freeze({challengeFrame:retreatEncounter.challengeFrame,pulse:receipt});
      observeConsumedExposure(s,p,cue,receipt);
      return Object.freeze({ok:true as const,id,exposedUntil,pulse:receipt});
    }catch{if(attempted)hold(s);return deny('physical-release-unavailable');}
    finally{busy=false;}
  };

  const attack=(s:S,target:unknown)=>{ /* 不写成函数声明:声明会提升,上面的收窄带不进来 */
    const p=atFrame(s,'strike');
    if(!p||!exactGround(p)||target!==id||phase!=='exposed'||world.frame>=exposedUntil||
       !dry(guard)||!clear(p,guard))return deny('keeper-plate-not-released');
    const contents=water.inspect(s),pulse=exposingPulse;
    if(!pulse||!contents||contents.source!==pulse.sourceAfter||contents.receiver!==pulse.receiverAfter){
      hold(s);return deny('physical-release-source-lost');
    }
    if(!exactGround(p))return deny('keeper-plate-not-released');
    if(world.frame<nextStrike)return deny('own-keeper-strike-recovering');
    if(world.profileOf(actorId).wearing.length!==0)return deny('keeper-accepts-only-empty-hands');
    const profile=mobCombatProfile({id,name:SALT_T4_GUARD.title,level:SALT_T4_GUARD.level,hp},
      {maxHp:SALT_T4_GUARD.hp,isBoss:true});
    const result=computeDamage({attacker:combatantStats(world.levelOf(actorId),[],foodCombatInput(world.buffsOf(actorId))),
      target:profile,weapon:null,skill:null,critRoll:random(),dodgeRoll:random(),
      distance:vitals.blindOf(actorId)>0?Infinity:Math.hypot(guard.x-p.x,guard.y-p.y)});
    if(!Number.isFinite(result.finalDamage)||result.finalDamage<0)return deny('own-keeper-damage-unknown');
    const after=applyDamage(profile,result).target.hp, old=hp;
    if(!Number.isFinite(after)||after<0||after>old)return deny('own-keeper-damage-unconfirmed');
    nextStrike=world.frame+attackGap;
    hp=after;
    if(hp===0)stop('defeated');
    observeOwnAcceptedStrike(s,p,pulse,old);
    return Object.freeze({ok:true as const,id,hpLoss:old-hp,outOfReach:result.outOfReach,defeated:hp===0});
  };

  function attackWildlife(s:S,target:unknown) {
    const p=atFrame(s,'wildlife');
    if(!p||!live()||world.bodyStateOf(actorId)!=='NORMAL'||typeof target!=='string'||target.length>96||
       world.profileOf(actorId).wearing.length!==0)return deny('no-current-native-annex-wildlife-attack');
    const mob=world.listWildlife().find(w=>w.id===target&&SALT_T4_SPECIES.some(species=>species===w.mobId));
    if(!mob)return deny('not-an-actual-annex-wildlife-target');
    busy=true;
    try {
      // Native damage, cooldown and death; the exact joint world never settles rewards.
      // Keep the existing verdict, but read its original Room result only
      // from this one same owner/member/body native invocation.
      const basis=(()=>{
        try{
          const before=position(s),tick=state.meta.tick,frame=world.frame,prior=room.lastAttackReport;
          return room.applyAttack===RoomRuntime.prototype.applyAttack&&before!==null&&
            before.x===p.x&&before.y===p.y&&before.z===p.z&&frame===seenFrame&&
            Number.isSafeInteger(tick)&&tick>=0?{state,tick,frame,prior}:null;
        }catch{return null;}
      })();
      const verdict=room.applyAttack(actorId,0,mob.id,false),after=position(s);
      if(!after||world.frame!==seenFrame){hold(s);return deny('native-annex-wildlife-unconfirmed');}
      const ownOriginalAttackOutcome=(()=>{
        try {
          if(!basis||room.applyAttack!==RoomRuntime.prototype.applyAttack||
              room.state!==basis.state||room.state.meta.tick!==basis.tick)return null;
          const report=room.lastAttackReport,settled=room.lastAttackSettled,rejection=room.lastAttackRejection;
          if(typeof settled!=='boolean')return null;
          let read:Readonly<NonNullable<RoomRuntime['lastAttackReport']>>|null=null;
          if(report===null){
            // These two original native branches explicitly deny without a
            // report. Other absent/ambiguous results stay unknown.
            if(verdict.allowed!==false||settled!==false||
                !(rejection==='RATE'&&verdict.worldRejected!==true||
                  rejection==='WORLD_REJECTED'&&verdict.worldRejected===true))return null;
          }else{
            if(verdict.allowed!==true||report===basis.prior||report.tick!==basis.tick||
                report.playerId!==actorId||report.mobId!==mob.id||report.useSkill!==false||
                !(report.outcome==='OK'||report.outcome==='OUT_OF_AOI')||
                ![report.hpLoss,report.finalDamage].every(n=>Number.isFinite(n)&&n>=0)||
                typeof report.hit!=='boolean'||typeof report.outOfReach!=='boolean'||
                typeof report.dodged!=='boolean'||!(report.rejected===null||typeof report.rejected==='string')||
                settled!==(report.rejected===null&&report.hit&&!report.outOfReach)||
                rejection!==(settled?null:report.rejected??(!report.hit?'NO_TARGET_MOB':'OUT_OF_REACH')))return null;
            read=Object.freeze({tick:report.tick,playerId:report.playerId,mobId:report.mobId,outcome:report.outcome,
              hpLoss:report.hpLoss,finalDamage:report.finalDamage,hit:report.hit,outOfReach:report.outOfReach,
              dodged:report.dodged,useSkill:report.useSkill,rejected:report.rejected});
          }
          const current=position(s);
          if(!current||world.frame!==basis.frame||world.frame!==seenFrame||
              room.applyAttack!==RoomRuntime.prototype.applyAttack||
              room.state!==basis.state||room.state.meta.tick!==basis.tick||
              room.lastAttackReport!==report||room.lastAttackSettled!==settled||
              room.lastAttackRejection!==rejection)return null;
          return Object.freeze({scope:'original-native-room-attack-result' as const,frame:basis.frame,
            tick:basis.tick,settled,rejection,report:read,independentHpProof:false as const,defeatProof:false as const});
        }catch{return null;}
      })();
      return Object.freeze({ok:true as const,verdict,ownOriginalAttackOutcome});
    }catch{hold(s);return deny('native-annex-wildlife-unconfirmed');}
    finally{busy=false;}
  }

  /** Original actual native samples for the joint host's optional walk
   * history. This is not the BFS route read, an action, or a movement gate.
   * Keep the exact old walking mask for all possible centre cells; the one
   * original non-solid #403 is allowed only in the adjacent physical circle,
   * exactly as the original settled-body proof, never as a new centre cell. */
  function retreatSweep(p:Position,from:Position){
    const width=scene.engineSize,r=body.radius,minX=Math.min(p.x,from.x),maxX=Math.max(p.x,from.x),
      minY=Math.min(p.y,from.y),maxY=Math.max(p.y,from.y);
    if(!Object.isFrozen(scene.walking)||scene.walking.length!==width*width||r!==RADIUS_PLAYER)return false;
    for(let y=Math.floor(minY);y<=Math.floor(maxY);y++)
      for(let x=Math.floor(minX);x<=Math.floor(maxX);x++)
        if(x<0||y<0||x>=scene.width||y>=scene.height||scene.walking[y*width+x]!==true)return false;
    // The actual accepted slide is monotone on its axes; the rectangle
    // covers every possible disc centre on the native segment.
    for(let y=Math.floor(minY-r);y<=Math.floor(maxY+r);y++){
      for(let x=Math.floor(minX-r);x<=Math.floor(maxX+r);x++){
        const dx=Math.max(x-maxX,minX-x-1,0),dy=Math.max(y-maxY,minY-y-1,0);
        if(dx*dx+dy*dy>=r*r)continue;
        if(x<0||y<0||x>=scene.width||y>=scene.height)return false;
        const i=fluid.index(x,y),t=grid.fieldsAt(x,y),original=scene.cells[y*width+x],
          [px,py]=SALT_T4_WATER.prompt;
        const prompt=x===px&&y===py&&t.obj===SALT_T4_WATER.obj;
        if(!original||i!==y*width+x||packTile(t)!==packTile(original)||
           !(prompt?saltAnnexDry({...t,obj:0}):saltAnnexDry(t))||grid.isSolidAt(x,y)||
           fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||
           fluid.amountAt(x,y)!==0||physics.groundZAt(x+.5,y+.5)!==0)return false;
      }
    }
    // Keep the old #1072 conservative planar-body rule for swept evidence,
    // never a new permission or an assertion of protection from attacks.
    for(const [key,b] of physics.bodies){
      if(b===body&&key===actorId)continue;
      if(key!==b.id||![b.x,b.y,b.z,b.radius].every(Number.isFinite)||b.radius<=0)return false;
      const dx=Math.max(minX-b.x,b.x-maxX,0),dy=Math.max(minY-b.y,b.y-maxY,0);
      if(dx*dx+dy*dy<=(r+b.radius)**2)return false;
    }
    return true;
  }
  function originalRetreatFoot(s:S,from?:OriginalSaltRetreatFoot,startOnly=false):OriginalSaltRetreatFoot|null{
    if(busy||closed||phase==='held'||retreatEncounter===null||world.frame!==seenFrame)return null;
    try{
      const context=retreatEncounter,p=position(s),frame=world.frame,tick=state.meta.tick;
      if(!p||!live()||!Number.isSafeInteger(frame)||frame<context.challengeFrame||
         !Number.isSafeInteger(tick)||tick<0||!originalSaltT4GroundedBody(world,body))return null;
      const pulse=context.pulse;
      if(pulse!==null&&(strokes.get(pulse.request)!==pulse||pulse.frame<context.challengeFrame||pulse.frame>frame))return null;
      const inArena=arena(p);
      if(startOnly&&!inArena)return null;
      if(from!==undefined){
        if(!issuedRetreatFeet.has(from)||from.context!==context||from.actorId!==actorId||from.visit!==visit||
           from.body!==body||from.member!==member||from.frame>frame||frame-from.frame>1||
           tick-from.tick!==frame-from.frame)return null;
      }
      if(!retreatSweep(p,from??p))return null;
      const atCenter=([x,y]:readonly [number,number])=>Math.floor(p.x)===x&&Math.floor(p.y)===y&&
        Math.abs(p.x-x-.5)<=.25&&Math.abs(p.y-y-.5)<=.25;
      const destination:OriginalSaltRetreatFoot['destination']=atCenter(SALT_TIDE_NODES.highBank)?'high-bank':
        atCenter(SALT_T4_REFUGE)?'west-refuge':null;
      const now=position(s);
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||world.frame!==frame||seenFrame!==frame||
         state.meta.tick!==tick||retreatEncounter!==context||!live()||!originalSaltT4GroundedBody(world,body)||
         !retreatSweep(now,from??now)||!exactRoom())return null;
      const out=Object.freeze({context,actorId,visit,body,member,frame,tick,x:p.x,y:p.y,z:p.z,inArena,destination});
      issuedRetreatFeet.add(out);
      return out;
    }catch{return null;}
  }

  // Only the already-selected owner's existing T4 read. A route is a
  // current-frame centerline through the old movement mask, not an order,
  // new foot, guarantee against an attack, or future-frame permission.
  function readCurrentRetreat(s:S,p:Position,expectedFrame:number){
    try{
      const frame=world.frame,radius=body.radius,width=scene.engineSize;
      if(frame!==expectedFrame||frame!==seenFrame||!live()||radius!==RADIUS_PLAYER||radius>=.5||
          body.x!==p.x||body.y!==p.y||body.z!==p.z||
          !originalSaltT4GroundedBody(world,body)||!exactRoom()||
          !Object.isFrozen(scene.walking)||scene.walking.length!==width*width)return null;
      const sx=Math.floor(p.x),sy=Math.floor(p.y),start=sy*width+sx;
      const bodyStamps=[...physics.bodies].filter(([key])=>key!==actorId).map(([key,b])=>
        ({key,b,x:b.x,y:b.y,z:b.z,r:b.radius}));
      if(bodyStamps.some(q=>q.key!==q.b.id||![q.x,q.y,q.z,q.r].every(Number.isFinite)||q.r<=0))return null;
      const clearBodies=(ax:number,ay:number,bx:number,by:number)=>{
        const dx=bx-ax,dy=by-ay,n=dx*dx+dy*dy;
        // Treat even the other airborne physical bodies conservatively as
        // planar blockers. No assumption about their next movement or blows.
        return bodyStamps.every(q=>{
          const t=n===0?0:Math.max(0,Math.min(1,((q.x-ax)*dx+(q.y-ay)*dy)/n));
          return Math.hypot(q.x-ax-t*dx,q.y-ay-t*dy)>radius+q.r;
        });
      };
      const scanCell=(x:number,y:number):boolean|null=>{
        if(x<0||y<0||x>=scene.width||y>=scene.height||!scene.walking[y*width+x])return false;
        const t=grid.fieldsAt(x,y),i=fluid.index(x,y),wet=fluid.amountAt(x,y),solid=grid.isSolidAt(x,y);
        if(i!==y*width+x||!Number.isSafeInteger(wet)||wet<0||fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||
            (fluid.solid[i]!==0)!==solid)return null;
        return t.elev===Elevation.GROUND&&t.base===BaseFluid.GRASS&&t.floor===2&&t.obj===0&&
          wet===0&&!solid&&canEnter(null,t,0)&&physics.groundZAt(x+.5,y+.5)===0&&
          !physics.isBlockedAt(x+.5,y+.5,radius);
      };
      const inspected=new Map<number,boolean|null>();
      let unclear=false;
      const dryCell=(x:number,y:number)=>{
        if(x<0||y<0||x>=scene.width||y>=scene.height||!scene.walking[y*width+x])return false;
        const i=y*width+x;
        if(!inspected.has(i))inspected.set(i,scanCell(x,y));
        if(inspected.get(i)===null)unclear=true;
        return inspected.get(i)===true;
      };
      if(!dryCell(sx,sy))return null;
      // The actual starting circle is dry. Moving toward its own cell
      // center cannot increase its overlap with any adjoining cell.
      // Every following cardinal center-to-center segment with r<.5 is
      // supported entirely by its two checked same-level dry endpoint cells.
      const queue:number[]=[],prior=new Map<number,number|null>();
      if(clearBodies(p.x,p.y,sx+.5,sy+.5)){queue.push(start);prior.set(start,null);}
      const index=([x,y]:readonly [number,number])=>y*width+x;
      const bank=index(SALT_TIDE_NODES.highBank),refuge=index(SALT_T4_REFUGE);
      const steps=[[-1,0],[0,-1],[1,0],[0,1]] as const;
      for(let head=0;head<queue.length&&(!prior.has(bank)||!prior.has(refuge));head++){
        const u=queue[head]!,x=u%width,y=Math.floor(u/width);
        for(const [dx,dy] of steps){
          const nx=x+dx,ny=y+dy,v=ny*width+nx;
          if(prior.has(v)||!dryCell(nx,ny)||!clearBodies(x+.5,y+.5,nx+.5,ny+.5)||
              physics.groundZAt(x+.5+dx*.5,y+.5+dy*.5)!==0||
              physics.isBlockedAt(x+.5+dx*.5,y+.5+dy*.5,radius))continue;
          prior.set(v,u);queue.push(v);
        }
      }
      const route=(to:number)=>{
        if(!prior.has(to))return Object.freeze({status:unclear?'unknown' as const:'no-current-clear-center-route' as const,cells:null});
        const cells:(readonly [number,number])[]=[];
        for(let i:number|null=to;i!==null;i=prior.get(i)??null)
          cells.push(Object.freeze([i%width,Math.floor(i/width)] as const));
        return Object.freeze({status:'dry-center-route' as const,cells:Object.freeze(cells.reverse())});
      };
      const highBank=route(bank),westRefuge=route(refuge),now=position(s);
      if(!now||world.frame!==frame||now.x!==p.x||now.y!==p.y||now.z!==p.z||!live()||
          !exactRoom()||!originalSaltT4GroundedBody(world,body)||
          physics.bodies.size!==bodyStamps.length+1||bodyStamps.some(q=>physics.bodies.get(q.key)!==q.b||
            q.b.x!==q.x||q.b.y!==q.y||q.b.z!==q.z||q.b.radius!==q.r)||
          [...inspected].some(([i,was])=>scanCell(i%width,Math.floor(i/width))!==was))return null;
      return Object.freeze({frame,origin:Object.freeze({...p}),highBank,westRefuge,
        scope:'current-dry-centerline-and-planar-bodies-only' as const});
    }catch{return null;}
  }

  return Object.freeze({
    mapVersion,
    read(s:S){
      const p=atFrame(s,'read');
      if(!p)return null;
      // Preserve the original status snapshot evaluation before its water
      // callback. A later owner recheck must not attach a different frame.
      const status={frame:world.frame,position:Object.freeze({...p}),hp:v.hp,downed:v.downed,
        keeper:Object.freeze({id,title:SALT_T4_GUARD.title,hp,maxHp:SALT_T4_GUARD.hp,phase,position:guard,lastWave,
          warning:phase==='warning'&&arena(p)&&live()?clock.read(world.frame):null,
          exposedUntil:phase==='exposed'?exposedUntil:null,
          ...(phase==='defeated'?{ownDefeatProof:readOwnKeeperDefeat(s)}:{})}),
        token,station};
      const waterState=water.inspect(s),retreat=readCurrentRetreat(s,p,status.frame);
      return Object.freeze({...status,water:waterState,retreat,
        hint:'看清哪条线承压再拨闸；水量只够三拨。甲片抬起才近身。'+
          (retreat?.highBank.status==='dry-center-route'?'本帧已核到原高岸的干脚中心线；敌招另计。':
            retreat?.westRefuge.status==='dry-center-route'?'本帧未核通原高岸脚，但已核到原西侧避难脚的中心线；敌招另计。':
              '本帧未核到原高岸或西侧避难脚的通畅中心线；勿按旧牌假定退路畅通。')});
    },
    challenge,crankOwn:crank,attackKeeper:attack,attackWildlife,afterActualFrame,originalRetreatFoot,
    deliveredWarning(s:S,cue:LocalLaneCue):boolean{
      const p=atFrame(s,'deliver');
      return p!==null&&arena(p)&&live()&&phase==='warning'&&clock.delivered(world.frame,cue);
    },
    close(){closed=true;clock.cancel();water.close();},
  });
}

/** Actual private assembly port: all downstream methods share this one native
 * WorldSim. It does not admit anyone; the owner of a real original room and
 * visit supplies the scope when (and only when) the new edition is approved. */
export function prepareSaltT4PrivateEncounter(spec:Parameters<typeof prepareSaltT4NativeAnnex>[0]) {
  const source=prepareSaltT4NativeAnnex(spec);
  return Object.freeze({
    world:source.world,scene:source.scene,entry:source.entry,mode:source.mode,seed:source.seed,
    mapVersion:source.mapVersion,publicEntry:false as const,
    bind<S extends object>(room:RoomRuntime, seat:S, owner:SaltT4EncounterAuthority<S>){
      return bindSaltT4Encounter(source,room,seat,owner);
    },
  });
}
