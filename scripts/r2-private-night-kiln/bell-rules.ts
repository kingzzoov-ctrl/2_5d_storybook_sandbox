/**
 * Boss rules for the new joint Night Kiln host only. The installer supplies
 * its own actual RoomRuntime subject capability. This module never creates,
 * opens, registers, advances, or replaces a room / world / actor.
 */
import { BodyState, RADIUS_PLAYER, TICK_HZ } from '../../shared/types/physics.ts';
import { createR2LocalCastClock, type LocalCastWarning } from './cast.ts';
import { foodCombatInput } from '../../server/src/combat/cooking.ts';
import { applyDamage, computeDamage, mobCombatProfile } from '../../server/src/combat/damage.ts';
import { MOB_HIT_RADIUS_SLACK, warnHitsPlayer } from '../../server/src/combat/vitals.ts';
import { combatantStats } from '../../server/src/combat/weapons.ts';
import { RoomRole, RoomStatus } from '../../server/src/db/repo.ts';
import { angleToDeg, circleWarn, DEG, rectWarn, ringWarn } from '../../server/src/mobs/geometry.ts';
import { MemberPresence, RoomRuntime, type MemberSession } from '../../server/src/net/room.ts';
import { losBlocked } from '../../server/src/world/vision.ts';
import {
  inNightKilnBellArena, nightKilnDryFloor, NIGHT_KILN_BELL_ANCHOR, NIGHT_KILN_BELL_CROSSING,
  NIGHT_KILN_BELL_GUARD, NIGHT_KILN_ENCOUNTER_BIOME, NIGHT_KILN_PRIVATE_JOINT_MAP, NIGHT_KILN_PRIVATE_JOINT_SEED,
} from './encounter-scene.ts';
import { mulberry32, WorldSim } from '../../server/src/sim/world_sim.ts';

type NativeBody = NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;
export type NightKilnBellSeatView = Readonly<{
  actorId: string; roomId: string; visit: number; frame: number;
  member: MemberSession; body: NativeBody;
}>;
export type NightKilnBellBinding<S extends object> = Readonly<{
  mapVersion: typeof NIGHT_KILN_PRIVATE_JOINT_MAP; room: RoomRuntime; world: WorldSim; seat: S;
  scopedNativeOwner: Readonly<{ current(seat: S): NightKilnBellSeatView | null }>;
}>;

type Position = Readonly<{ x: number; y: number; z: number }>;
type Stage = 'waiting' | 'telling' | 'exposed' | 'retreated' | 'downed' | 'lost' | 'won';
type ImpactReason = 'off-mark' | 'blocked' | 'invulnerable' | 'took-hp' | 'notice-unconfirmed';
type Impact = Readonly<{ sequence: number; frame: number; reason: ImpactReason; hpLoss: number }>;
type Run = {
  id: string; hp: number; stage: Stage; nextAt: number; exposedUntil: number;
  secondPattern: number; latest: Impact | null; warning: LocalCastWarning | null;
};

// Optional source proof for one existing local bell encounter. All combat
// state and old public action results remain separate and unchanged.
type BellExposureFact=Readonly<{sequence:number;impactFrame:number;until:number}>;
type BellDefeatTrace={
  challengeFrame:number;lastHp:number;lastHitFrame:number;positiveHits:number;
  exposure:BellExposureFact|null;usedExposures:Set<number>;
};
type BellDefeatRead=Readonly<{id:string;visit:number;challengeFrame:number;defeatFrame:number;
  initialHp:number;finalHp:0;positiveHits:number;deliveredExposureCount:number;
  scope:'confirmed-original-local-bell-defeat';durable:false;fixedChapter:false;rewardGranted:false;
  transportProved:false;publicEntry:false}>;
const boundWorlds = new WeakSet<WorldSim>();
const center = ([x, y]: readonly [number, number]) => Object.freeze({ x: x + .5, y: y + .5, z: 0 });
const bell = center(NIGHT_KILN_BELL_ANCHOR), station = center(NIGHT_KILN_BELL_CROSSING);
const frames = (seconds: number) => Math.ceil(seconds * TICK_HZ);
const roundGap = frames(.55), attackGap = frames(.45);
const fail = <R extends string>(reason: R) => ({ ok: false as const, reason });
const phase = (hp: number): 1 | 2 =>
  hp <= NIGHT_KILN_BELL_GUARD.maxHp * NIGHT_KILN_BELL_GUARD.secondPhaseAt ? 2 : 1;
const inFlight = (run: Run) => run.stage === 'waiting' || run.stage === 'telling' || run.stage === 'exposed';

/** Called by the trusted joint assembler only after the original native join.
 * The opaque seat may not be derived from a packet or a player label. A
 * consumer never gets the owner advance/delivery ports from a client. */
export function bindR2NightKilnBellRules<S extends object>(input: NightKilnBellBinding<S>) {
  const { room, world, seat: nativeSeat, scopedNativeOwner } = input;
  const state = room.state, members = room.members, { grid, fluid, physics, vitals } = world;
  const readOwner = (s: S) => {
    try { return s === nativeSeat ? scopedNativeOwner.current(s) : null; }
    catch { return null; }
  };
  const currentRoom = () =>
    room.status === RoomStatus.OPEN && room.worldSaveHost === world && room.state === state &&
    room.members === members && state.roomId === room.id && world.roomId === room.id &&
    world.grid === grid && world.fluid === fluid && world.physics === physics && world.vitals === vitals;
  if (input.mapVersion !== NIGHT_KILN_PRIVATE_JOINT_MAP || Object.getPrototypeOf(room) !== RoomRuntime.prototype ||
      Object.getPrototypeOf(world) !== WorldSim.prototype || !/^r2:kiln-joint:[a-zA-Z0-9._-]{1,88}$/.test(room.id) ||
      world.sizeCells !== 96 || world.worldSeed !== NIGHT_KILN_PRIVATE_JOINT_SEED ||
      world.biomeName !== NIGHT_KILN_ENCOUNTER_BIOME || !world.terrainCollision || boundWorlds.has(world) ||
      !currentRoom() || !Number.isSafeInteger(world.frame) || world.frame < 0) return null;
  const first = readOwner(nativeSeat);
  if (first === null || first.roomId !== room.id || first.frame !== world.frame || first.member.userId !== first.actorId ||
      !Number.isSafeInteger(first.visit) || first.visit < 0) return null;
  const { actorId, visit, member, body } = first;
  const projected = state.players.length === 1 && state.players[0]?.id === actorId ? state.players[0] : undefined;
  const firstHealth = vitals.get(actorId);
  if (projected === undefined || firstHealth === null || body.id !== actorId ||
      physics.bodies.get(actorId) !== body || members.size !== 1 || members.get(actorId) !== member ||
      !member.connected || member.role === RoomRole.GUEST || room.memberPresence(member) !== MemberPresence.ACTIVE) return null;
  const health = firstHealth, roomFrameAtBind = world.frame, clock = createR2LocalCastClock();
  const random = mulberry32(NIGHT_KILN_PRIVATE_JOINT_SEED ^ 0x77657374);
  let closed = false, seenFrame = roomFrameAtBind, nextAttack = 0, serial = 0;
  let active: Run | null = null;
  const defeatTraces=new WeakMap<Run,BellDefeatTrace>(),defeatReads=new WeakMap<Run,BellDefeatRead>();
  const isInside = (x: number, y: number) => x >= 0 && y >= 0 && x < 96 && y < 64;
  const dry = (x: number, y: number) =>
    isInside(Math.floor(x), Math.floor(y)) && nightKilnDryFloor(grid.fieldsAt(Math.floor(x), Math.floor(y))) &&
    fluid.amountAt(Math.floor(x), Math.floor(y)) === 0;
  const inArena = (p: Position) => p.z === 0 && inNightKilnBellArena(p.x, p.y) && dry(p.x, p.y);
  // The original MOVE can write a positive jump vz before the next
  // physical step changes z. A native knockback can do the same. This
  // proves a bell action foot only; it never changes movement or a hit.
  const bellFoot = (p: Position) => {
    if (!inArena(p) || !currentRoom() || physics.bodies.get(actorId) !== body ||
        body.x !== p.x || body.y !== p.y || body.z !== p.z || body.vz !== 0 ||
        body.radius !== RADIUS_PLAYER || body.state !== BodyState.NORMAL ||
        world.bodyStateOf(actorId) !== BodyState.NORMAL || body.carriedBy !== null || body.carrying !== null ||
        physics.groundZAt(p.x, p.y) !== 0 || physics.isBlockedAt(p.x, p.y, RADIUS_PLAYER)) return false;
    for (let y = Math.floor(p.y - RADIUS_PLAYER); y <= Math.floor(p.y + RADIUS_PLAYER); y++) {
      for (let x = Math.floor(p.x - RADIUS_PLAYER); x <= Math.floor(p.x + RADIUS_PLAYER); x++) {
        const dx = Math.max(x - p.x, 0, p.x - x - 1), dy = Math.max(y - p.y, 0, p.y - y - 1);
        if (dx * dx + dy * dy >= RADIUS_PLAYER * RADIUS_PLAYER) continue;
        if (!isInside(x, y)) return false;
        const tile = grid.fieldsAt(x, y), i = y * world.sizeCells + x;
        if (!nightKilnDryFloor(tile) || grid.isSolidAt(x, y) || fluid.elev[i] !== tile.elev ||
            fluid.base[i] !== tile.base || fluid.solid[i] !== 0 || fluid.amountAt(x, y) !== 0 ||
            physics.groundZAt(x + .5, y + .5) !== 0) return false;
      }
    }
    return true;
  };
  const clear = (p: Position, q: Position) =>
    !losBlocked(p.x, p.y, q.x, q.y, (x, y) => !isInside(x, y) || grid.isSolidAt(x, y));

  function position(s: S): Position | null {
    if (!currentRoom() || closed || s !== nativeSeat) return null;
    const own = readOwner(s);
    if (own === null || own.actorId !== actorId || own.roomId !== room.id || own.visit !== visit ||
        own.frame !== world.frame || own.member !== member || own.body !== body || !currentRoom() ||
        members.size !== 1 || members.get(actorId) !== member || member.userId !== actorId ||
        !member.connected || member.role === RoomRole.GUEST || room.memberPresence(member) !== MemberPresence.ACTIVE ||
        state.players.length !== 1 || state.players[0] !== projected || physics.bodies.get(actorId) !== body ||
        vitals.get(actorId) !== health || world.isPlayerAfk(actorId)) return null;
    const p = world.playerPosition(actorId);
    return p !== null && p.x === body.x && p.y === body.y && p.z === body.z &&
      [p.x, p.y, p.z].every(Number.isFinite) && isInside(Math.floor(p.x), Math.floor(p.y)) ? p : null;
  }
  function live() { return !health.downed && Number.isFinite(health.hp) && health.hp > 0; }

  /** In-process historical read of what the existing original guardian
   * actually did. Lost auxiliary evidence must never change a combat turn. */
  function observeOwnChallenge(s:S,run:Run,p:Position){
    try{
      const now=position(s),frame=world.frame;
      if(!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!bellFoot(now)||!live()||
         run!==active||frame!==seenFrame||!Number.isSafeInteger(frame)||frame<0||
         run.stage!=='waiting'||run.hp!==NIGHT_KILN_BELL_GUARD.maxHp)return;
      defeatTraces.set(run,{challengeFrame:frame,lastHp:run.hp,lastHitFrame:frame,
        positiveHits:0,exposure:null,usedExposures:new Set<number>()});
    }catch{/* The old challenge remains the old challenge. */}
  }
  function observeDeliveredExposure(run:Run,warning:LocalCastWarning,frame:number){
    const proof=defeatTraces.get(run);
    if(!proof)return;
    try{
      if(run!==active||run.stage!=='exposed'||frame!==world.frame||frame!==seenFrame||
         frame!==warning.impactFrame||warning.issuedFrame<proof.challengeFrame||
         !Number.isSafeInteger(warning.sequence)||warning.sequence<=0||
         !Number.isSafeInteger(run.exposedUntil)||run.exposedUntil<=frame||
         (proof.exposure!==null&&warning.sequence<=proof.exposure.sequence)){
        defeatTraces.delete(run);return;
      }
      // Called only from the original clock's delivered strike branch.
      // An undelivered warning never creates this exposure fact.
      proof.exposure=Object.freeze({sequence:warning.sequence,impactFrame:frame,until:run.exposedUntil});
    }catch{defeatTraces.delete(run);}
  }
  function observeOwnAcceptedHit(s:S,run:Run,p:Position,before:number,defeated:boolean){
    const proof=defeatTraces.get(run);
    if(!proof)return;
    try{
      const exposure=proof.exposure,frame=world.frame,now=position(s),after=run.hp;
      if(run!==active||!now||now.x!==p.x||now.y!==p.y||now.z!==p.z||!bellFoot(now)||!live()||
         frame!==seenFrame||!Number.isSafeInteger(frame)||!exposure||
         frame<exposure.impactFrame||frame>=exposure.until||run.exposedUntil!==exposure.until||
         !Number.isFinite(before)||!Number.isFinite(after)||before!==proof.lastHp||
         before<=0||after<0||after>before||defeated!==(after===0)||
         run.stage!==(defeated?'won':'exposed')){
        defeatTraces.delete(run);return;
      }
      if(after===before)return; // A valid whiff is not positive combat evidence.
      if(frame<=proof.lastHitFrame||!Number.isSafeInteger(proof.positiveHits+1)||proof.positiveHits>=4096){
        defeatTraces.delete(run);return;
      }
      proof.lastHitFrame=frame;
      proof.lastHp=after;
      proof.positiveHits++;
      proof.usedExposures.add(exposure.sequence);
      if(!defeated)return;
      if(proof.positiveHits<=0||proof.usedExposures.size<=0||after!==0)return;
      defeatReads.set(run,Object.freeze({id:run.id,visit,challengeFrame:proof.challengeFrame,
        defeatFrame:frame,initialHp:NIGHT_KILN_BELL_GUARD.maxHp,finalHp:0,positiveHits:proof.positiveHits,
        deliveredExposureCount:proof.usedExposures.size,scope:'confirmed-original-local-bell-defeat',
        durable:false,fixedChapter:false,rewardGranted:false,transportProved:false,publicEntry:false}));
    }catch{defeatTraces.delete(run);}
  }
  function readOwnDefeat(s:S,run:Run):BellDefeatRead|null{
    try{
      const result=defeatReads.get(run),proof=defeatTraces.get(run),p=position(s);
      return result&&proof&&p&&run===active&&run.stage==='won'&&run.hp===0&&proof.lastHp===0&&
        result.id===run.id&&result.visit===visit&&result.defeatFrame===proof.lastHitFrame&&
        result.challengeFrame===proof.challengeFrame&&result.positiveHits===proof.positiveHits&&
        result.deliveredExposureCount===proof.usedExposures.size&&world.frame>=result.defeatFrame?result:null;
    }catch{return null;}
  }
  function finish(run: Run, cause: 'retreated' | 'downed' | 'lost' | 'won') {
    clock.cancel();
    run.warning = null;
    run.stage = cause;
  }
  function clearInFlight(cause: 'retreated' | 'downed' | 'lost') {
    if (active !== null && inFlight(active)) finish(active, cause);
  }
  if (position(nativeSeat) === null || !dry(bell.x, bell.y) || !dry(station.x, station.y)) return null;
  boundWorlds.add(world);
  clock.advance(world.frame, null);

  function strike(run: Run, warn: LocalCastWarning, p: Position) {
    const here = world.frame;
    const save = (reason: ImpactReason, hpLoss = 0) => {
      run.latest = Object.freeze({ sequence: warn.sequence, frame: here, reason, hpLoss });
    };
    if (!warn.zones.some(g => warnHitsPlayer(g, p.x, p.y, p.z))) return save('off-mark');
    if (!clear(bell, p)) return save('blocked');
    const before = health.hp;
    const result = vitals.applyHit(run.id, actorId, NIGHT_KILN_BELL_GUARD.level, world.mobDamageMulFor(actorId),
      Math.hypot(bell.x - p.x, bell.y - p.y));
    const hpLoss = before - health.hp;
    if (hpLoss > 0) save('took-hp', hpLoss);
    else save(result.blockedByIframe ? 'invulnerable' : 'blocked');
  }
  function observe(frame: number, p: Position | null) {
    const run = active;
    if (run !== null && inFlight(run)) {
      if (p === null || !dry(bell.x, bell.y)) finish(run, 'lost');
      else if (!live()) finish(run, health.downed ? 'downed' : 'lost');
      else if (!inArena(p)) finish(run, 'retreated');
    }
    const present = run !== null && p !== null && inFlight(run);
    const impact = clock.advance(frame, present ? nativeSeat : null);
    if (!present || p === null || run === null) return;
    if (impact !== null) {
      if (run.warning !== impact.warning) { finish(run, 'lost'); return; }
      run.warning = null;
      if (impact.kind === 'cancelled') {
        run.latest = Object.freeze({ sequence: impact.warning.sequence, frame, reason: 'notice-unconfirmed', hpLoss: 0 });
        run.stage = 'waiting';
        run.nextAt = frame + roundGap;
        return;
      }
      strike(run, impact.warning, p);
      if (!live()) { finish(run, health.downed ? 'downed' : 'lost'); return; }
      run.stage = 'exposed';
      run.exposedUntil = frame + frames(phase(run.hp) === 1 ? 2.5 : 2);
      run.nextAt = run.exposedUntil + roundGap;
      observeDeliveredExposure(run,impact.warning,frame);
      return;
    }
    if (run.stage === 'exposed' && frame >= run.exposedUntil) run.stage = 'waiting';
    if (run.stage !== 'waiting' || frame < run.nextAt || !clear(bell, p)) return;
    const stage = phase(run.hp), ring = run.secondPattern % 2 === 0;
    const heading = angleToDeg(bell.x, bell.y, p.x, p.y), headingRad = heading * DEG;
    const zones = stage === 1
      ? [rectWarn(bell.x + 3 * Math.cos(headingRad), bell.y + 3 * Math.sin(headingRad), 3, .65, heading)]
      : [ring ? ringWarn(bell.x, bell.y, 2.3, 4.65) : circleWarn(bell.x, bell.y, 2.7)];
    const warn = clock.issue(frame, nativeSeat, stage === 1 ? '窑口鸣道' : ring ? '回铃压圈' : '炉心回响',
      frames(stage === 1 ? 1.4 : 1.2), zones);
    if (warn === null) { finish(run, 'lost'); return; }
    if (stage === 2) run.secondPattern++;
    run.warning = warn;
    run.stage = 'telling';
  }

  return Object.freeze({
    read(s: S) {
      const p = position(s);
      if (p === null || world.frame !== seenFrame) return null;
      const run = active;
      const warning = run?.stage === 'telling' && live() && inArena(p) ? clock.read(world.frame, nativeSeat) : null;
      return Object.freeze({
        frame: world.frame, position: p, hp: health.hp, maxHp: health.maxHp, downed: health.downed,
        bell: run === null ? null : Object.freeze({ id: run.id, title: NIGHT_KILN_BELL_GUARD.name, position: bell,
          hp: run.hp, maxHp: NIGHT_KILN_BELL_GUARD.maxHp, phase: phase(run.hp), stage: run.stage,
          warning, hitSlack: MOB_HIT_RADIUS_SLACK, lastImpact: run.latest,
          ...(run.stage==='won'?{ownDefeatProof:readOwnDefeat(s,run)}:{}) }),
        challengeFoot: inArena(p) ? station : null, hint: NIGHT_KILN_BELL_GUARD.hint,
      });
    },
    challenge(s: S) {
      const p = position(s);
      if (p === null || world.frame !== seenFrame || !live() || world.bodyStateOf(actorId) !== 'NORMAL')
        return fail('current-life-required');
      if (!bellFoot(p) || !dry(station.x, station.y) || Math.hypot(p.x - station.x, p.y - station.y) > .65 ||
          !dry(bell.x, bell.y) || !clear(p, bell)) return fail('stand-at-west-bell-foot');
      if (active !== null && (inFlight(active) || active.stage === 'won')) return fail('encounter-already-recorded');
      if (!Number.isSafeInteger(serial + 1)) return fail('encounter-limit');
      clock.cancel();
      active = { id: 'r2-night-kiln-bell:' + ++serial, hp: NIGHT_KILN_BELL_GUARD.maxHp,
        stage: 'waiting', nextAt: world.frame + roundGap, exposedUntil: 0, secondPattern: 0,
        latest: null, warning: null };
      observeOwnChallenge(s,active,p);
      return { ok: true as const, id: active.id };
    },
    attackBell(s: S, targetId: string) {
      const p = position(s);
      if (p === null || world.frame !== seenFrame || !live() || world.bodyStateOf(actorId) !== 'NORMAL')
        return fail('current-life-required');
      if (active === null || active.id !== targetId) return fail('no-local-target');
      const run = active;
      if (world.frame < nextAttack) return fail('attack-recovering');
      if (!bellFoot(p) || run.stage !== 'exposed' || world.frame >= run.exposedUntil ||
          !dry(bell.x, bell.y) || !clear(p, bell)) return fail('bell-not-exposed');
      // No profile equipment is promoted to this new mechanic; ordinary attacks remain on the original action port.
      if (world.profileOf(actorId).wearing.length !== 0) return fail('bell-requires-empty-equipment');
      nextAttack = world.frame + attackGap;
      const target = mobCombatProfile({ id: run.id, name: NIGHT_KILN_BELL_GUARD.name,
        level: NIGHT_KILN_BELL_GUARD.level, hp: run.hp }, { maxHp: NIGHT_KILN_BELL_GUARD.maxHp, isBoss: true });
      const distance = Math.hypot(p.x - bell.x, p.y - bell.y);
      const result = computeDamage({
        attacker: combatantStats(world.levelOf(actorId), [], foodCombatInput(world.buffsOf(actorId))),
        target, critRoll: random(), dodgeRoll: random(), weapon: null, skill: null,
        distance: vitals.blindOf(actorId) > 0 ? Number.POSITIVE_INFINITY : distance,
      });
      if (!Number.isFinite(result.finalDamage) || result.finalDamage < 0) return fail('damage-unknown');
      const before = run.hp;
      run.hp = applyDamage(target, result).target.hp;
      const defeated = run.hp === 0 && before > 0;
      if (defeated) finish(run, 'won');
      observeOwnAcceptedHit(s,run,p,before,defeated);
      return { ok: true as const, kind: 'bell' as const, outOfReach: result.outOfReach, hpLoss: before - run.hp, defeated };
    },
    // Only the trusted local publisher may call after an actual delivery of the exact immutable object.
    deliveredWarning(s: S, warning: LocalCastWarning) {
      const p = position(s);
      return p !== null && world.frame === seenFrame && live() && inArena(p) && active?.warning === warning &&
        clock.delivered(world.frame, nativeSeat, warning);
    },
    // The normal room owns advance(1). These facts are passed only after its actual successful step.
    afterActualFrame(s: S, previousNativeFrame: number) {
      if (s !== nativeSeat || closed || world.frame === seenFrame) return false;
      const frame = world.frame;
      if (previousNativeFrame !== seenFrame || frame !== previousNativeFrame + 1 || !Number.isSafeInteger(frame)) {
        closed = true;
        clearInFlight('lost');
        return false;
      }
      seenFrame = frame;
      const p = position(s);
      observe(frame, p);
      return p !== null;
    },
    close() {
      closed = true;
      clearInFlight('lost');
    },
  });
}
