/**
 * Salt Tide T4: finite manually transferred WATER, not simulated tides.
 * No active outlet on the existing T3 basin. This new local preparation
 * does not create a RoomRuntime, player, network action, gate or cold writer.
 */
import { packTile } from '../../shared/types/tile.ts';
import { BodyState,RADIUS_PLAYER } from '../../shared/types/physics.ts';
import { FluidKind } from '../../server/src/world/fluid.ts';
import { WorldSim } from '../../server/src/sim/world_sim.ts';
import { RoomRuntime, MemberPresence, type MemberSession } from '../../server/src/net/room.ts';
import { RoomStatus, RoomRole } from '../../server/src/db/repo.ts';
import { SALT_TIDE_CHAPTER } from '../../server/src/world/chapters/salt_tide_strait_scene.ts';
import { SALT_STORY_WATER } from '../../server/src/world/chapters/salt_tide_beacon_story_scene.ts';
import {
  SALT_T4_ANNEX_BIOME, SALT_T4_CAMPS, SALT_T4_REFUGE, SALT_T4_WATER, saltAnnexDry,
} from './layout.ts';
import { SALT_T3_T4_MAP, SALT_T3_T4_MODE, SALT_T3_T4_SEED, buildSaltT3T4NativeScene } from './t3-t4-layout.ts';

const jointRoom = /^r2:salt-t3-t4:[a-zA-Z0-9._-]{1,72}$/;
type SaltT4NativeMode = typeof SALT_T3_T4_MODE;
export type SaltT4NativePrepare = Readonly<{
  roomId:string;mode:SaltT4NativeMode;mapVersion:typeof SALT_T3_T4_MAP;
}>;
export type SaltT4NativeScene = ReturnType<typeof buildSaltT3T4NativeScene>;
const opaque: unique symbol = Symbol('prepared Salt Tide T4 annex');
export type PreparedSaltT4Annex = Readonly<{[opaque]: true}>;
const prepared = new WeakMap<PreparedSaltT4Annex, Readonly<{
  world: WorldSim; scene: SaltT4NativeScene; mode:SaltT4NativeMode; seed:number;
  grid: WorldSim['grid']; field: WorldSim['fluid'];
}>>();
export function prepareSaltT4NativeAnnex(o:SaltT4NativePrepare) {
  if(o.mode!==SALT_T3_T4_MODE||o.mapVersion!==SALT_T3_T4_MAP||!jointRoom.test(o.roomId))
    throw Error('Explicit private joint Salt Tide edition and room required');
  const scene=buildSaltT3T4NativeScene(),seed=SALT_T3_T4_SEED;
  if(scene.mapVersion!==o.mapVersion||scene.width!==104||scene.height!==72||scene.engineSize!==104||
     scene.camps!==SALT_T4_CAMPS||scene.cells.length!==104*104||scene.initialAmounts.length!==scene.cells.length||
     !Object.isFrozen(scene)||!Object.isFrozen(scene.cells)||!Object.isFrozen(scene.initialAmounts))
    throw Error('Invalid exact Salt Tide surface for this private edition');
  const entry = Object.freeze({ x: scene.entry[0] + .5, y: scene.entry[1] + .5 });
  // The original T1 refuge stays safe. Using T4 as town center would suppress
  // both native camps through the unmodified 24-cell spawner rule.
  const refuge = { x: SALT_T4_REFUGE[0] + .5, y: SALT_T4_REFUGE[1] + .5 };
  const inside = (x: number, y: number) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 &&
    x < scene.width && y < scene.height;
  const world = new WorldSim({
    roomId: o.roomId, sizeCells: scene.engineSize, seed, biome: SALT_T4_ANNEX_BIOME,
    collision: true, mobs: true, camps: scene.camps, wiring: false, altars: [], archiveSink: null,
    privateSaltT3T4CombatEdition: SALT_T3_T4_MAP,
    townCenter: refuge, respawnPoint: refuge, soloRespawnSec: 5, allowFluidAdvance: () => false,
    regionAt: (x,y) => inside(x,y) ? SALT_TIDE_CHAPTER : null,
    biomeAt: (x,y) => inside(x,y) ? SALT_T4_ANNEX_BIOME : null,
  });
  const { grid, fluid: field } = world;
  for (let i = 0; i < scene.cells.length; i++) {
    const x = i % scene.engineSize, y = Math.floor(i / scene.engineSize), t = scene.cells[i]!, n = scene.initialAmounts[i]!;
    world.setCell(x,y,t);
    field.setCell(x,y,{base:t.base,amount:n});
    if (packTile(grid.fieldsAt(x,y)) !== packTile(t) || field.elev[i] !== t.elev || field.base[i] !== t.base ||
        field.amountAt(x,y) !== n || (field.solid[i] !== 0) !== grid.isSolidAt(x,y)) throw Error('Salt T4 private native projection changed');
  }
  const handle = Object.freeze({[opaque]:true as const});
  prepared.set(handle,Object.freeze({world,scene,grid,field,mode:o.mode,seed}));
  return Object.freeze({handle,world,scene,entry,mode:o.mode,seed,mapVersion:scene.mapVersion,publicEntry:false as const});
}

type Body = NonNullable<ReturnType<WorldSim['physics']['bodies']['get']>>;

/** A native hit is resolved after physics and may leave z=0 while vz is
 * already positive. A dry station action needs the actual settled body
 * and its whole ground footprint, not just a centered tile or its wire UI.
 * The one original non-solid T4 lever is still a legitimate adjacent floor. */
export function originalSaltT4GroundedBody(world:WorldSim,b:Body):boolean{
  try{
    const {grid,fluid,physics}=world,{x,y,z}=b,p=world.playerPosition(b.id);
    if(!p||p.x!==x||p.y!==y||p.z!==z||physics.bodies.get(b.id)!==b||world.sizeCells!==104||
        !world.terrainCollision||![x,y,z].every(Number.isFinite)||z!==0||b.vz!==0||b.radius!==RADIUS_PLAYER||
        b.state!==BodyState.NORMAL||world.bodyStateOf(b.id)!==BodyState.NORMAL||b.carriedBy!==null||b.carrying!==null||
        physics.groundZAt(x,y)!==0||physics.isBlockedAt(x,y,RADIUS_PLAYER))return false;
    const cx=Math.floor(x),cy=Math.floor(y),[px,py]=SALT_T4_WATER.prompt;
    for(let gy=cy-1;gy<=cy+1;gy++)for(let gx=cx-1;gx<=cx+1;gx++){
      const nx=Math.min(Math.max(x,gx),gx+1),ny=Math.min(Math.max(y,gy),gy+1);
      if(Math.hypot(x-nx,y-ny)>=RADIUS_PLAYER)continue;
      if(gx<0||gy<0||gx>=104||gy>=72)return false;
      const t=grid.fieldsAt(gx,gy),i=fluid.index(gx,gy);
      const originalPrompt=gx===px&&gy===py&&t.obj===SALT_T4_WATER.obj;
      if(!(originalPrompt?saltAnnexDry({...t,obj:0}):saltAnnexDry(t))||grid.isSolidAt(gx,gy)||
          fluid.elev[i]!==t.elev||fluid.base[i]!==t.base||fluid.solid[i]!==0||fluid.amountAt(gx,gy)!==0)return false;
    }
    return world.grid===grid&&world.fluid===fluid&&world.physics===physics&&physics.bodies.get(b.id)===b&&
      b.x===x&&b.y===y&&b.z===z&&b.vz===0&&b.state===BodyState.NORMAL;
  }catch{return false;}
}
export type SaltT4NativeSubject = Readonly<{ roomId: string; actorId: string; frame: number; visit: number; body: Body; member: MemberSession }>;
export type SaltT4CatchAuthority<S extends object> = Readonly<{
  current(seat:S): SaltT4NativeSubject | null;
  mayTransfer(seat:S): boolean;
  mayConsume(seat:S): boolean;
  retainUnknown(seat:S): void;
}>;
export type SaltT4Pulse = Readonly<{
  request: string; sequence: number; frame: number;
  sourceBefore:number; sourceAfter:number; receiverBefore:number; receiverAfter:number;
  kind: typeof FluidKind.WATER; moved: number;
}>;
const denied = <R extends string>(reason:R) => Object.freeze({status:'denied' as const,reason});
const req = (s:unknown): s is string => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(s);

/** Internal consumer of the original prepared field. The trusted future
 * private assembler owns native visit provenance and independently authorizes
 * this action; this method cannot authenticate a naked user label. */
export function bindSaltT4NativeCatch<S extends object>(
  handle: PreparedSaltT4Annex, room: RoomRuntime, seat: S, owner: SaltT4CatchAuthority<S>,
) {
  const p = prepared.get(handle);
  if (!p || Object.getPrototypeOf(room) !== RoomRuntime.prototype || room.worldSaveHost !== p.world ||
      p.world.roomId !== room.id || !jointRoom.test(room.id) || p.world.worldSeed!==p.seed) return null;
  const { world, grid, field, scene } = p;
  const { physics, vitals } = world;
  const station = SALT_T4_WATER;
  const own = (s:S): SaltT4NativeSubject | null => {
    if (s !== seat) return null;
    try {return owner.current(s);} catch {return null;}
  };
  const entered = own(seat);
  if (entered === null || entered.roomId !== room.id || !Number.isSafeInteger(entered.visit) ||
      entered.visit < 1 || entered.frame !== world.frame) return null;
  const { actorId, body, member, visit } = entered, state = room.state;
  const row = state.players.length === 1 && state.players[0]?.id === actorId ? state.players[0] : undefined;
  const activeHealth = vitals.get(actorId);
  if (!row || activeHealth === null) return null;
  const health = activeHealth;
  const source = field.index(...station.source), destination = field.index(...station.receiver);
  let held = false, closed = false, busy = false;
  const receipts = new Map<string,SaltT4Pulse>(), consumed = new WeakSet<SaltT4Pulse>();
  const fieldSkinFixed = () =>
    [station.source,station.receiver,...station.rim,station.foot,station.prompt,SALT_STORY_WATER.at].every(q=>{
      const i=q[1]*scene.engineSize+q[0];
      return packTile(grid.fieldsAt(...q))===packTile(scene.cells[i]!)&&field.elev[i]===scene.cells[i]!.elev&&
        field.base[i]===scene.cells[i]!.base&&(field.solid[i]!==0)===grid.isSolidAt(...q);
    }) && field.kindAt(...station.source)===FluidKind.WATER && field.kindAt(...station.receiver)===FluidKind.WATER &&
    field.amountAt(...SALT_STORY_WATER.at)===SALT_STORY_WATER.amount &&
    grid.objIdAt(...station.prompt)===station.obj && station.rim.every(q=>grid.isSolidAt(...q)&&field.amountAt(...q)===0);
  function current(s:S): Body | null {
    if (closed || held || room.status !== RoomStatus.OPEN || room.worldSaveHost !== world ||
        room.state !== state || state.roomId !== room.id || world.grid !== grid || world.fluid !== field ||
        world.physics !== physics || world.vitals !== vitals || world.roomId !== room.id) return null;
    const n=own(s), pose=world.playerPosition(actorId);
    return n!==null&&n.actorId===actorId&&n.visit===visit&&n.roomId===room.id&&n.frame===world.frame&&
      n.body===body&&n.member===member&&member.connected&&member.userId===actorId&&member.role===RoomRole.OWNER&&
      !world.isPlayerAfk(actorId)&&
      room.memberPresence(member)===MemberPresence.ACTIVE&&room.members.size===1&&room.members.get(actorId)===member&&
      state.players.length===1&&state.players[0]===row&&physics.bodies.get(actorId)===body&&body.id===actorId&&
      vitals.get(actorId)===health&&Number.isFinite(health.hp)&&health.hp>0&&!health.downed&&
      pose!==null&&pose.x===body.x&&pose.y===body.y&&pose.z===body.z&&[pose.x,pose.y,pose.z].every(Number.isFinite)
      ? body:null;
  }
  const atFoot = (b:Body) => Math.abs(b.x-station.foot[0]-.5)<=.25 &&
    Math.abs(b.y-station.foot[1]-.5)<=.25 && saltAnnexDry(grid.fieldsAt(...station.foot)) &&
    field.amountAt(...station.foot)===0 && originalSaltT4GroundedBody(world,b);
  const allowed = (s:S, which:'transfer'|'consume') => {
    try { return s===seat && (which==='transfer' ? owner.mayTransfer(s) : owner.mayConsume(s))===true; }
    catch {return false;}
  };
  const unknown = (s:S) => {
    held=true;
    try {owner.retainUnknown(s);} catch { /* Local hold remains sticky. */ }
    return denied('salt-t4-native-stroke-unconfirmed');
  };
  const expected = () => {
    const target=receipts.size*station.stroke;
    return field.amount[source]===station.charged-target&&field.amount[destination]===target;
  };
  if (current(seat) === null || !fieldSkinFixed() || !expected()) return null;
  prepared.delete(handle); // one finite charge/root; not renewed by detaching or reading

  function transfer(s:S, request:unknown) {
    const b=current(s);
    if (!b || busy || !req(request) || !allowed(s,'transfer')) return denied('no-original-current-sluice-owner');
    const old=receipts.get(request);
    if (old) return Object.freeze({status:'own-salt-t4-pulse' as const,receipt:old});
    if (!atFoot(b) || receipts.size>=station.maxStrokes || !fieldSkinFixed() || !expected())
      return denied('no-original-salt-t4-stroke');
    busy=true;
    let writeStarted=false;
    try {
      const before=field.amount.slice(), sourceBefore=before[source]!, receiverBefore=before[destination]!;
      if (!allowed(s,'transfer') || current(s)!==b || !atFoot(b) || !fieldSkinFixed() || !expected() ||
          field.amount[source]!==sourceBefore || field.amount[destination]!==receiverBefore)
        return denied('salt-t4-native-preimage-changed');
      const sourceAfter=sourceBefore-station.stroke, receiverAfter=receiverBefore+station.stroke;
      // No global step or trial copy: hand transfer a finite measure on the
      // real water field. The old T3 basin is not a writer or a source.
      held=true;
      writeStarted=true;
      field.setCell(...station.source,{amount:sourceAfter});
      field.setCell(...station.receiver,{amount:receiverAfter});
      // Keep the hold unless every readback is exact; never retry a partial transfer.
      const rootValid=room.status===RoomStatus.OPEN&&room.worldSaveHost===world&&world.grid===grid&&world.fluid===field&&
        fieldSkinFixed()&&field.amount[source]===sourceAfter&&field.amount[destination]===receiverAfter&&
        field.amount.every((n,i)=>i===source||i===destination||n===before[i]);
      if (!rootValid) return unknown(s);
      held=false;
      if (!allowed(s,'transfer') || current(s)!==b || !atFoot(b)) return unknown(s);
      const receipt=Object.freeze({request,sequence:receipts.size+1,frame:world.frame,kind:FluidKind.WATER,
        sourceBefore,sourceAfter,receiverBefore,receiverAfter,moved:station.stroke});
      receipts.set(request,receipt);
      return Object.freeze({status:'own-salt-t4-pulse' as const,receipt});
    } catch {return writeStarted ? unknown(s) : denied('salt-t4-native-stroke-unavailable');}
    finally {busy=false;}
  }
  return Object.freeze({
    transfer,
    /** One current physical pulse for one downstream ally/boss mechanic,
     * never inferred from water visible in a frame or from replay. */
    consumeOwnPulse(s:S, receipt:SaltT4Pulse): boolean {
      if (!receipt || busy || !allowed(s,'consume'))return false;
      const body=current(s);
      if (body===null||!atFoot(body)||receipts.get(receipt.request)!==receipt||consumed.has(receipt)||
          receipt.sequence!==receipts.size||receipt.frame!==world.frame||!fieldSkinFixed()||
          !expected()||receipt.sourceAfter!==field.amount[source]||receipt.receiverAfter!==field.amount[destination])
        return false;
      consumed.add(receipt);
      return true;
    },
    inspect(s:S) {
      return current(s)!==null&&!busy&&fieldSkinFixed()&&expected() ?
        Object.freeze({source:field.amount[source],receiver:field.amount[destination],remaining:station.maxStrokes-receipts.size}) : null;
    },
    close() {closed=true;},
  });
}
