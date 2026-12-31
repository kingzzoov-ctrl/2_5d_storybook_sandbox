/** Selected original Night Kiln owner-local native geometry. Two physical
 * OBJ transitions only, never a chest or player-inventory operation. */
import { BaseFluid, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import type { NightOwnOperation as R2NightOldAction } from '../../../shared/types/r2_original_night_rack_shift_private_play.ts';
import {
  readOriginalNightOwnRackShiftFile, readOriginalNightOwnRackShiftWorldRoot,
  type OriginalNightOwnRackShiftFile,
} from '../db/r2_original_night_rack_shift_private_file.ts';
import {
  pinOriginalNightOwnRackShiftActor, type OriginalNightOwnRackShiftHandle,
} from '../net/r2_original_night_rack_shift_private_actor.ts';
import type { RoomRuntime } from '../net/room.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W, Chunk, encodeRoofRle } from './chunk.ts';
import { FluidField, packFluidAmounts } from './fluid.ts';
import { WorldGrid } from './grid.ts';
import { KILN_PROBE_MARKS, KILN_SITES, type KilnCell } from './chapters/night_kiln_scene.ts';
import { KILN_SHIFT_CRATE, KILN_SHIFT_CRATES } from './chapters/night_kiln_shift_story_scene.ts';
import {
  NIGHT_OWN_RACK_SHIFT_CHAPTER, NIGHT_OWN_RACK_SHIFT_LANDING, NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,
  NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME, NIGHT_OWN_RACK_SHIFT_PAGE_AXIS, NIGHT_OWN_RACK_SHIFT_PAGES,
  NIGHT_OWN_RACK_SHIFT_SEED, NIGHT_OWN_RACK_SHIFT_SIDE, NIGHT_OWN_RACK_SHIFT_HEIGHT,
  NIGHT_OWN_RACK_SHIFT_STOCK, NIGHT_OWN_RACK_SHIFT_RACK, isOriginalNightOwnRackShiftRoomId,
  isOriginalNightOwnRackShiftStep, originalNightOwnRackShiftCrateTransition, originalNightOwnRackShiftLayout,
  originalNightOwnRackShiftLogicalCell, originalNightOwnRackShiftMarkerPoints, originalNightOwnRackShiftWithinNotice,
  originalNightOwnRackShiftWithinStep, type NightOwnRackShiftFoot, type NightOwnRackShiftMarker,
  type NightOwnRackShiftStage,
} from './r2_night_own_rack_shift_layout.ts';
import {
  nightOwnRackShiftDryFoot, originalNightOwnRackShiftNativeStage, originalNightOwnRackShiftNativeWord,
} from './r2_night_own_rack_shift_footing.ts';

const SIDE = NIGHT_OWN_RACK_SHIFT_SIDE, AXIS = NIGHT_OWN_RACK_SHIFT_PAGE_AXIS, PAGES = NIGHT_OWN_RACK_SHIFT_PAGES;
const CELLS = CHUNK_W * CHUNK_W, FULL = SIDE * SIDE;
const u32 = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff && !Object.is(n, -0);
const worlds = new WeakMap<WorldSim, string>();

export function createOriginalNightOwnRackShiftWorld(roomId: string): WorldSim {
  if (!isOriginalNightOwnRackShiftRoomId(roomId) || CHUNK_W !== 16)
    throw Error('Invalid selected original Night Kiln rack geometry carrier');
  originalNightOwnRackShiftLayout();
  const world = new WorldSim({
    roomId, sizeCells: SIDE, seed: NIGHT_OWN_RACK_SHIFT_SEED, biome: NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME,
    collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => originalNightOwnRackShiftLogicalCell(x, y) ? NIGHT_OWN_RACK_SHIFT_CHAPTER : null,
    biomeAt: (x, y) => originalNightOwnRackShiftLogicalCell(x, y) ? NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME : null,
    // The old local exercise is dry and never advances fluid. Native frames
    // still advance under the selected actor's genuine movement rules.
    allowFluidAdvance: () => false,
  });
  worlds.set(world, roomId);
  return world;
}

export function isOriginalNightOwnRackShiftWorld(world: WorldSim): boolean {
  if (!world || !worlds.has(world) || Object.getPrototypeOf(world) !== WorldSim.prototype ||
      worlds.get(world) !== world.roomId || world.worldSeed !== NIGHT_OWN_RACK_SHIFT_SEED ||
      world.sizeCells !== SIDE || world.terrainCollision !== true || !u32(world.frame) ||
      world.setCell !== WorldSim.prototype.setCell || world.restoreWorldFromDb !== WorldSim.prototype.restoreWorldFromDb ||
      world.playerPosition !== WorldSim.prototype.playerPosition || world.vitalsOf !== WorldSim.prototype.vitalsOf ||
      world.bodyStateOf !== WorldSim.prototype.bodyStateOf || world.biomeOfCell !== WorldSim.prototype.biomeOfCell) return false;
  const { grid, fluid, physics } = world;
  return Object.getPrototypeOf(grid) === WorldGrid.prototype && grid.getChunk === WorldGrid.prototype.getChunk &&
    grid.cellAt === WorldGrid.prototype.cellAt && grid.roofAt === WorldGrid.prototype.roofAt &&
    grid.objIdAt === WorldGrid.prototype.objIdAt && grid.elevAt === WorldGrid.prototype.elevAt &&
    grid.isSolidAt === WorldGrid.prototype.isSolidAt && grid.poweredAt === WorldGrid.prototype.poweredAt &&
    Object.getPrototypeOf(fluid) === FluidField.prototype && fluid.index === FluidField.prototype.index &&
    fluid.amountAt === FluidField.prototype.amountAt && fluid.kindAt === FluidField.prototype.kindAt &&
    fluid.setCell === FluidField.prototype.setCell && fluid.width === SIDE && fluid.height === SIDE &&
    fluid.amount.length === FULL && fluid.base.length === FULL && fluid.elev.length === FULL && fluid.solid.length === FULL &&
    Object.getPrototypeOf(physics) === PhysicsWorld.prototype &&
    physics.isSolidCell === PhysicsWorld.prototype.isSolidCell && physics.isBlockedAt === PhysicsWorld.prototype.isBlockedAt &&
    physics.groundZAt === PhysicsWorld.prototype.groundZAt &&
    world.biomeOfCell(14, 11) === NIGHT_OWN_RACK_SHIFT_LOCAL_BIOME &&
    world.biomeOfCell(14, NIGHT_OWN_RACK_SHIFT_HEIGHT) === NIGHT_OWN_RACK_SHIFT_FALLBACK_BIOME;
}

type Phase = 'idle' | 'active';
type WorldSetup = 'install' | 'resume';
type PagePin = Readonly<{ cx: number; cy: number; version: number; chunk: Chunk;
  cells: Uint32Array; roofs: Uint16Array }>;
type Watch = () => boolean;
type Source = Readonly<{
  stage: NightOwnRackShiftStage; grid: WorldGrid; fluid: FluidField; physics: PhysicsWorld;
  pages: readonly PagePin[]; fixed: readonly Watch[]; crate: Watch | null;
}>;
export type NightOwnRackShiftPageImage = Readonly<{
  cx: number; cy: number; version: number; blob: Uint8Array; roofs: Uint8Array;
}>;
export type NightOwnRackShiftTerrainImage = Readonly<{
  stage: NightOwnRackShiftStage; frame: number;
  current(): boolean;
  readBytes(): Readonly<{ pages: readonly NightOwnRackShiftPageImage[]; fluid: Uint8Array }> | null;
}>;
type FootProof = Readonly<{
  actorId: string; frame: number; roomTick: number; foot: NightOwnRackShiftFoot;
  current(): boolean;
}>;
const stepBrand: unique symbol = Symbol('actual original own Night step at a genuine native frame');
export type NightOwnRackShiftStepProof = Readonly<FootProof & {
  [stepBrand]: true; step: R2NightOldAction; stage: NightOwnRackShiftStage;
  markers: readonly NightOwnRackShiftMarker[];
}>;
export type NightOwnRackShiftNoticeProof = Readonly<FootProof & { marker: NightOwnRackShiftMarker }>;

const bindings = new WeakMap<OriginalNightOwnRackShiftFile, Readonly<{
  room: RoomRuntime; world: WorldSim; geometry: OriginalNightOwnRackShiftGeometry;
}>>();
export type OriginalNightOwnRackShiftGeometry = ReturnType<typeof makeGeometry>;

export function readOriginalNightOwnRackShiftGeometry(file: OriginalNightOwnRackShiftFile, room: RoomRuntime,
    world: WorldSim): OriginalNightOwnRackShiftGeometry | null {
  const found = bindings.get(file);
  return found && found.room === room && found.world === world ? found.geometry : null;
}
export function bindOriginalNightOwnRackShiftGeometry(file: OriginalNightOwnRackShiftFile, room: RoomRuntime,
    world: WorldSim): OriginalNightOwnRackShiftGeometry {
  const found = readOriginalNightOwnRackShiftGeometry(file, room, world);
  if (found) return found;
  const f = readOriginalNightOwnRackShiftFile(file);
  if (!f || bindings.has(file) || !f.ownsRoom(room, world) || room.worldSaveHost !== world ||
      room.id !== f.roomId || room.ownerId !== f.ownerId || room.db !== f.db ||
      !isOriginalNightOwnRackShiftWorld(world)) throw Error('Wrong native Night Kiln rack geometry carrier');
  const geometry = makeGeometry(file, room, world);
  bindings.set(file, Object.freeze({ room, world, geometry }));
  return geometry;
}

function makeGeometry(file: OriginalNightOwnRackShiftFile, room: RoomRuntime, world: WorldSim) {
  const layout = originalNightOwnRackShiftLayout();
  let source: Source | null = null, attemptedSetup = false, poison = false;
  type Owner = NonNullable<ReturnType<typeof pinOriginalNightOwnRackShiftActor>>;
  const steps = new WeakMap<NightOwnRackShiftStepProof,
    Readonly<{ handle: OriginalNightOwnRackShiftHandle; phase: Phase; owner: Owner; source: Source }>>();
  const usedRoots = new WeakSet<object>();

  function physical(phase: Phase) {
    const f = readOriginalNightOwnRackShiftFile(file);
    return !poison && !!f && f.ownsRoom(room, world) && isOriginalNightOwnRackShiftWorld(world) &&
      room.worldSaveHost === world && room.id === f.roomId && room.ownerId === f.ownerId && room.db === f.db &&
      (f.current(phase) || f.installingRoomCurrent(room, world, phase) || f.coldCurrent(phase));
  }

  function rootOf(root: object, use: WorldSetup | 'turn') {
    const f = readOriginalNightOwnRackShiftFile(file);
    const r = f && physical('active') ? readOriginalNightOwnRackShiftWorldRoot(root, use, world, f.raw) : null;
    return r && r.file === file && r.room === room && r.world === world &&
      r.frame === r.tick && r.frame === world.frame && (use !== 'turn' || f?.current('active')) ? r : null;
  }

  function chunkAt(cx: number, cy: number): Chunk | null {
    const c = world.grid.getChunk(cx, cy);
    return c && Object.getPrototypeOf(c) === Chunk.prototype && c.cx === cx && c.cy === cy &&
      c.get === Chunk.prototype.get && c.set === Chunk.prototype.set && c.watchObject === Chunk.prototype.watchObject &&
      c.serialize === Chunk.prototype.serialize && c.cells instanceof Uint32Array && c.roofs instanceof Uint16Array &&
      c.cells.length === CELLS && c.roofs.length === CELLS && u32(c.version) ? c : null;
  }

  function held(p: Source): boolean {
    return !poison && world.grid === p.grid && world.fluid === p.fluid && world.physics === p.physics &&
      p.grid.chunks.size === PAGES && p.pages.every(({ cx, cy, chunk, cells, roofs, version }) => {
        const c = chunkAt(cx, cy);
        return !!c && c === chunk && c.cells === cells && c.roofs === roofs && c.version === version;
      }) && p.fixed.every(w => w()) && (p.stage === 'held' ? p.crate === null : p.crate?.() === true) &&
      originalNightOwnRackShiftNativeStage(world) === p.stage;
  }

  function allOriginal(p: Source): boolean {
    return held(p) && p.pages.every(page => {
      const left = page.cx * CHUNK_W, top = page.cy * CHUNK_W;
      for (let j = 0; j < CELLS; j += 1) {
        const x = left + j % CHUNK_W, y = top + Math.floor(j / CHUNK_W);
        const word = originalNightOwnRackShiftNativeWord(world, x, y, p.stage);
        if (word === null || page.cells[j] !== word || page.roofs[j] !== 0) return false;
      }
      return true;
    }) && held(p);
  }

  function watch([x, y]: KilnCell, id: number, stage: NightOwnRackShiftStage): Watch | null {
    const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W), chunk = chunkAt(cx, cy);
    const word = originalNightOwnRackShiftNativeWord(world, x, y, stage);
    return chunk && word !== null && unpackTile(word).obj === id
      ? chunk.watchObject(x - cx * CHUNK_W, y - cy * CHUNK_W, id) : null;
  }

  function lockSource(stage: NightOwnRackShiftStage): Source | null {
    if (source || poison || world.grid.chunks.size !== PAGES || originalNightOwnRackShiftNativeStage(world) !== stage) return null;
    const pages: PagePin[] = [];
    for (let cy = 0; cy < AXIS; cy += 1) {
      for (let cx = 0; cx < AXIS; cx += 1) {
        const chunk = chunkAt(cx, cy);
        if (!chunk) return null;
        pages.push(Object.freeze({ cx, cy, version: chunk.version, chunk, cells: chunk.cells, roofs: chunk.roofs }));
      }
    }
    const fixed: Watch[] = [];
    const marks: (readonly [KilnCell, number])[] = [
      ...Object.values(KILN_SITES).map(s => [s.at, s.obj] as const),
      [KILN_PROBE_MARKS.clear, 516], [KILN_PROBE_MARKS.blocked, 516],
      [KILN_SHIFT_CRATES.stock[1]!, KILN_SHIFT_CRATE], [KILN_SHIFT_CRATES.stock[2]!, KILN_SHIFT_CRATE],
    ];
    for (const [point, id] of marks) {
      const pin = watch(point, id, stage);
      if (!pin) return null;
      fixed.push(pin);
    }
    const crate = stage === 'held' ? null : watch(
      stage === 'stock' ? NIGHT_OWN_RACK_SHIFT_STOCK : NIGHT_OWN_RACK_SHIFT_RACK, KILN_SHIFT_CRATE, stage);
    if (stage !== 'held' && !crate) return null;
    const p: Source = Object.freeze({ stage, grid: world.grid, fluid: world.fluid, physics: world.physics,
      pages: Object.freeze(pages), fixed: Object.freeze(fixed), crate });
    if (!allOriginal(p)) return null;
    source = p;
    return p;
  }

  function captureTerrain(phase: Phase): NightOwnRackShiftTerrainImage | null {
    try {
      const p = source, frame = world.frame;
      const current = () => {
        try { return !!p && source === p && world.frame === frame && physical(phase) && allOriginal(p); }
        catch { return false; }
      };
      if (!p || !current()) return null;
      return Object.freeze({
        stage: p.stage, frame, current,
        readBytes() {
          if (!current()) return null;
          const pages = Object.freeze(p.pages.map(q => Object.freeze({
            cx: q.cx, cy: q.cy, version: q.version, blob: q.chunk.serialize(), roofs: encodeRoofRle(q.roofs),
          })));
          const fluid = packFluidAmounts(p.fluid);
          return current() ? Object.freeze({ pages, fluid }) : null;
        },
      });
    } catch { return null; }
  }

  function emptySeat() {
    return room.members.size === 0 && world.playerCount === 0 && world.physics.bodies.size === 0;
  }

  function installFreshInOwnerRoot(root: object): boolean {
    const r = rootOf(root, 'install');
    if (!r || attemptedSetup || source || r.frame !== 0 || !emptySeat() ||
        world.grid.chunks.size !== 0 || world.fluid.base.some(v => v !== BaseFluid.VOID) ||
        world.fluid.amount.some(v => v !== 0) || world.fluid.elev.some(v => v !== 0) ||
        world.fluid.solid.some(v => v !== 0)) return false;
    attemptedSetup = true;
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        const word = layout.packedAt(x, y, 'stock');
        if (word === null) throw Error('Original Night Kiln full engine image is incomplete');
        WorldSim.prototype.setCell.call(world, x, y, unpackTile(word));
      }
    }
    const { x, y, z } = NIGHT_OWN_RACK_SHIFT_LANDING;
    if (!lockSource('stock') || !emptySeat() || !dryAt(x, y, z) ||
        rootOf(root, 'install') !== r || !captureTerrain('active'))
      throw Error('Original Night Kiln fresh terrain is uncertain');
    return true;
  }

  /** Cold authentic V5 is checked before World hydration by Terrain. This
   * accepts only the corresponding actual restored source, never reconstructs. */
  function acceptRestoredInOwnerRoot(root: object, stage: NightOwnRackShiftStage): boolean {
    const r = rootOf(root, 'resume');
    if (!r || attemptedSetup || source || !emptySeat()) return false;
    attemptedSetup = true;
    const { x, y, z } = NIGHT_OWN_RACK_SHIFT_LANDING;
    if (!lockSource(stage) || !emptySeat() || rootOf(root, 'resume') !== r ||
        !captureTerrain('active') || !dryAt(x, y, z))
      throw Error('Original Night Kiln restored geometry identity is uncertain');
    return true;
  }

  function dryAt(x: number, y: number, z: number, radius: number = RADIUS_PLAYER): boolean {
    try {
      const p = source;
      return !!p && isOriginalNightOwnRackShiftWorld(world) && held(p) &&
        nightOwnRackShiftDryFoot(world, x, y, z, radius) && source === p && held(p);
    } catch { return false; }
  }

  function pinBody(handle: OriginalNightOwnRackShiftHandle, phase: Phase) {
    const p = source, f = readOriginalNightOwnRackShiftFile(file);
    if (!p || !f || !physical(phase) || !held(p)) return null;
    const owner = pinOriginalNightOwnRackShiftActor(handle, file, room, world);
    if (!owner || owner.ownerId !== f.ownerId || owner.frame !== world.frame ||
        owner.roomTick !== owner.frame || owner.roomTick !== room.state.meta.tick) return null;
    const { ownerId: actorId, frame, roomTick, body } = owner;
    const { x, y, z, radius } = body;
    if (z !== 0 || Object.is(z, -0) || radius !== RADIUS_PLAYER) return null;
    const foot: NightOwnRackShiftFoot = Object.freeze([x, y, 0] as const);
    const current = (): boolean => {
      try {
        if (source !== p || !physical(phase) || !owner.current(phase) || world.frame !== frame ||
            room.state.meta.tick !== roomTick || room.members.size !== 1 || world.playerCount !== 1 ||
            world.physics.bodies.size !== 1 || world.physics.bodies.get(actorId) !== body ||
            body.id !== actorId || body.x !== x || body.y !== y || body.z !== 0 || body.vz !== 0 ||
            body.radius !== RADIUS_PLAYER || body.state !== BodyState.NORMAL ||
            body.carrying !== null || body.carriedBy !== null || world.bodyStateOf(actorId) !== BodyState.NORMAL ||
            !dryAt(x, y, z, radius)) return false;
        const pos = world.playerPosition(actorId), vitals = world.vitalsOf(actorId);
        return !!pos && pos.x === x && pos.y === y && pos.z === 0 && !!vitals && !vitals.downed &&
          Number.isFinite(vitals.hp) && vitals.hp > 0 && source === p && held(p) && owner.current(phase);
      } catch { return false; }
    };
    return current() ? { p, owner, actorId, frame, roomTick, foot, current } : null;
  }

  function markerAt(p: Source, [mx, my]: KilnCell): NightOwnRackShiftMarker | null {
    const word = originalNightOwnRackShiftNativeWord(world, mx, my, p.stage);
    return word === null ? null : Object.freeze([mx, my, word, 0] as const);
  }

  function pinStep(handle: OriginalNightOwnRackShiftHandle, step: R2NightOldAction,
      phase: Phase): NightOwnRackShiftStepProof | null {
    try {
      if (!isOriginalNightOwnRackShiftStep(step)) return null;
      const b = pinBody(handle, phase);
      if (!b) return null;
      const { p, owner, actorId, frame, roomTick, foot } = b, [x, y] = foot;
      const points = originalNightOwnRackShiftMarkerPoints(step);
      const picked: NightOwnRackShiftMarker[] = [];
      for (const point of points) {
        const m = markerAt(p, point);
        if (!m) return null;
        picked.push(m);
      }
      const markers = Object.freeze(picked);
      const readWord = (cx: number, cy: number) => originalNightOwnRackShiftNativeWord(world, cx, cy, p.stage);
      const current = (): boolean => {
        try {
          return b.current() && markers.every(([mx, my, word]) => readWord(mx, my) === word) &&
            originalNightOwnRackShiftWithinStep(step, p.stage, x, y, readWord) && b.current();
        } catch { return false; }
      };
      if (!current()) return null;
      const proof: NightOwnRackShiftStepProof = Object.freeze({
        [stepBrand]: true as const, step, stage: p.stage, actorId, frame, roomTick, foot, markers, current,
      });
      steps.set(proof, Object.freeze({ handle, phase, owner, source: p }));
      return proof;
    } catch { return null; }
  }

  function pinNotice(handle: OriginalNightOwnRackShiftHandle, phase: Phase): NightOwnRackShiftNoticeProof | null {
    try {
      const b = pinBody(handle, phase);
      if (!b) return null;
      const { p, actorId, frame, roomTick, foot } = b, [x, y] = foot;
      const marker = markerAt(p, KILN_SITES.loanDesk.at);
      if (!marker) return null;
      const readWord = (cx: number, cy: number) => originalNightOwnRackShiftNativeWord(world, cx, cy, p.stage);
      const current = () => b.current() && readWord(marker[0], marker[1]) === marker[2] &&
        originalNightOwnRackShiftWithinNotice(x, y, readWord) && b.current();
      return current() ? Object.freeze({ actorId, frame, roomTick, foot, marker, current }) : null;
    } catch { return null; }
  }

  function isCurrentStepProof(handle: OriginalNightOwnRackShiftHandle, proof: NightOwnRackShiftStepProof, phase: Phase): boolean {
    const stored = steps.get(proof);
    return !!stored && stored.handle === handle && stored.phase === phase && proof.current();
  }

  /** Terrain calls this only after its concrete active V5 read and ECO's
   * original stage/receipt check. Failure after a real hot write is unknown;
   * this source cannot accept another operation or reinstall itself. */
  function applyCrateInOwnerTurn(root: object, proof: NightOwnRackShiftStepProof): NightOwnRackShiftTerrainImage | null {
    const r = rootOf(root, 'turn'), b = steps.get(proof), before = source;
    const move = originalNightOwnRackShiftCrateTransition(proof.step);
    if (!r?.actor || !r.turn || r.turn.command.op !== proof.step || !b || b.phase !== 'active' || b.handle !== r.turn.handle ||
        !before || b.source !== before || !move || proof.stage !== move.from || before.stage !== move.from ||
        usedRoots.has(root) || r.actor.ownerId !== proof.actorId || r.actor.frame !== proof.frame ||
        r.actor.roomTick !== proof.roomTick || r.actor.body !== b.owner.body ||
        r.actor.body.x !== proof.foot[0] || r.actor.body.y !== proof.foot[1] || r.actor.body.z !== proof.foot[2] ||
        !r.actor.current('active') || !proof.current() || !allOriginal(before)) return null;
    const [x, y] = move.at, cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W);
    const pc = before.pages[cy * AXIS + cx], old = originalNightOwnRackShiftNativeWord(world, x, y, move.from);
    if (!pc || pc.cx !== cx || pc.cy !== cy || old === null || unpackTile(old).obj !== move.beforeObj ||
        pc.version > 0xfffffffd || rootOf(root, 'turn') !== r || !proof.current()) return null;
    usedRoots.add(root);
    try {
      WorldSim.prototype.setCell.call(world, x, y, { obj: move.afterObj });
      // setCell changes the OBJ word (+1) and marks the same dirty index (+1).
      const changed = chunkAt(cx, cy);
      if (!changed || changed !== pc.chunk || changed.version !== pc.version + 2 || before.crate?.() === true)
        throw Error('Original Night Kiln hot crate page did not change exactly once');
      const pages = Object.freeze(before.pages.map((p, i) => i !== cy * AXIS + cx ? p :
        Object.freeze({ ...p, version: changed.version })));
      const crate = move.to === 'rack' ? watch(NIGHT_OWN_RACK_SHIFT_RACK, KILN_SHIFT_CRATE, move.to) : null;
      if (move.to === 'rack' && !crate) throw Error('Original Night Kiln placed rack crate is uncertain');
      const after = Object.freeze({ ...before, stage: move.to, pages, crate });
      source = after;
      if (!allOriginal(after) || !dryAt(...proof.foot) || rootOf(root, 'turn') !== r ||
          r.actor.body !== world.physics.bodies.get(proof.actorId) || !r.actor.current('active'))
        throw Error('Original Night Kiln crate write did not preserve the actor/scene');
      const hot = captureTerrain('active');
      if (!hot || hot.stage !== move.to || hot.frame !== proof.frame)
        throw Error('Original Night Kiln hot crate readback is uncertain');
      return hot;
    } catch (error) {
      poison = true;
      throw error;
    }
  }

  /** Synchronous post-COMMIT handoff has already read the native rows at
   * idle. This last materialized identity check does not touch SQLite. */
  function hotShapeCurrent(frame: number, stage: NightOwnRackShiftStage): boolean {
    try {
      const p = source;
      return !!p && p.stage === stage && world.frame === frame && isOriginalNightOwnRackShiftWorld(world) &&
        allOriginal(p) && source === p && world.frame === frame;
    } catch { return false; }
  }

  return Object.freeze({
    captureTerrain, installFreshInOwnerRoot, acceptRestoredInOwnerRoot, dryAt, pinStep, pinNotice,
    isCurrentStepProof, applyCrateInOwnerTurn, hotShapeCurrent,
  });
}
