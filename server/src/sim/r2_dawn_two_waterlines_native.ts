/** Local native water and V5 terrain carrier for one selected Dawn edition.
 * Nothing here binds an ordinary Room, opens a file, starts a World, mints an
 * actor, writes the quest journal, or changes any existing edition. */
import { BaseFluid, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER, type DynamicBody } from '../../../shared/types/physics.ts';
import { blockedAt, isFluidBase, isSolidObj } from '../../../shared/world/passable.ts';
import { SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive,
  type SqlConnection } from '../db/driver.sqlite.ts';
import {
  checksumOf, readSchemaSql, readWorldPersistenceSql, MIGRATION_BASELINE_NAME, MIGRATION_BASELINE_VERSION,
  WORLD_PERSISTENCE_MIGRATION_NAME, WORLD_PERSISTENCE_MIGRATION_VERSION,
  saveChunkBatch, saveWorldState, unpackChunkBlob, type WorldStateRecord,
} from '../db/repo.ts';
import { readDawnTwoWaterlinesRoot, DAWN_TWO_WATERLINES_BOOKMARK_FORMAT, type DawnTwoWaterlinesRoot,
  type DawnTwoWaterlinesFile } from '../db/r2_original_dawn_two_waterlines_private_file.ts';
import { DAWN_WEST_ROUNDTRIP_FORMAT } from '../db/r2_dawn_west_roundtrip_journal.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { DAWN_TOWN_NODES, DAWN_TOWN_SITES } from '../world/chapters/dawn_town_scene.ts';
import {
  buildDawnTownTwoWaterlinesScene, DAWN_TOWN_TWO_WATERLINES, DAWN_TOWN_TWO_WATERLINES_OFFICE,
  DAWN_TOWN_TWO_WATERLINES_VERSION,
  type DawnTownWaterline,
} from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import { CHUNK_W, Chunk, encodeRoofRle } from '../world/chunk.ts';
import { CAP, FluidField, FluidKind, packFluidAmounts, readFluidAmounts } from '../world/fluid.ts';
import { WorldGrid } from '../world/grid.ts';
import { losBlocked } from '../world/vision.ts';
import { WorldSim } from './world_sim.ts';

export const DAWN_TWO_WATERLINES_SEED = 740;
export const DAWN_TWO_WATERLINES_BIOME = 'MEADOW';
const SIDE = 32, HEIGHT = 24, AXIS = 2, PAGES = 4, CELLS = 256, FULL = SIDE * SIDE;
const ROOF = encodeRoofRle(new Uint16Array(CELLS));
const SECTION = 'dawn-town-two-waterlines-native-terrain@1';
const scene = buildDawnTownTwoWaterlinesScene();
const words = Object.freeze(scene.tiles.map(packTile));
const lines = ['A', 'B'] as const;
const isLine = (v: unknown): v is DawnTownWaterline => v === 'A' || v === 'B';
const whole = (n: unknown): n is number =>
  typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && !Object.is(n, -0);
const u32 = (n: unknown): n is number => whole(n) && n <= 0xffffffff;
const inRect = (x: number, y: number, height: number) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < SIDE && y < height;
const idx = (x: number, y: number) => y * SIDE + x;
const sourceIdx = (line: DawnTownWaterline) => {
  const [x, y] = DAWN_TOWN_TWO_WATERLINES[line].cell;
  return idx(x, y);
};
const basinWord = packTile({ elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, floor: 0, obj: 0, wire: 0, meta: 0 });
function editionIntact() {
  return scene.mapVersion === DAWN_TOWN_TWO_WATERLINES_VERSION && scene.width === SIDE &&
    scene.height === HEIGHT && scene.engineSize === SIDE && words.length === FULL && CHUNK_W === 16 && CAP === 1000 &&
    sourceIdx('A') === 327 && sourceIdx('B') === 461 && words[327] === basinWord && words[461] === basinWord &&
    DAWN_TOWN_TWO_WATERLINES.A.initialWater === 250 && DAWN_TOWN_TWO_WATERLINES.A.threshold === 200 &&
    DAWN_TOWN_TWO_WATERLINES.B.initialWater === 350 && DAWN_TOWN_TWO_WATERLINES.B.threshold === 600 &&
    idx(...DAWN_TOWN_TWO_WATERLINES.A.foot) === 359 && idx(...DAWN_TOWN_TWO_WATERLINES.B.foot) === 460;
}

type Use = 'install' | 'turn' | 'capture' | 'resume' | 'mount';
type Phase = 'active' | 'idle';
type RootView = NonNullable<ReturnType<typeof readDawnTwoWaterlinesRoot>>;
function rootOf(root: DawnTwoWaterlinesRoot, use: Use, world: WorldSim, raw: SqlConnection,
    phase: Phase = 'active'): RootView | null {
  // Only read-only selected turn/mount source qualification can request idle.
  // Every physical sample or write keeps the active default; mount is idle only.
  if ((phase !== 'active' && phase !== 'idle') ||
      (phase === 'idle' && use !== 'turn' && use !== 'mount') ||
      (use === 'mount' && phase !== 'idle')) return null;
  const active = phase === 'active';
  const r = readDawnTwoWaterlinesRoot(root, use, world, raw, phase);
  return r && r.phase === phase && r.world === world && r.raw === raw && r.room.worldSaveHost === world &&
    (r.format === DAWN_WEST_ROUNDTRIP_FORMAT ? typeof r.westCreekRoomId === 'string' &&
      r.westCreekRoomId.length > 0 && r.westCreekRoomId !== r.roomId : r.westCreekRoomId === undefined) &&
    r.room.db === r.db && r.room.id === r.roomId && r.room.ownerId === r.ownerId && r.visit === 0 &&
    r.roomId === world.roomId && r.mapVersion === DAWN_TOWN_TWO_WATERLINES_VERSION &&
    Object.getPrototypeOf(r.db) === SqliteDb.prototype && SqliteDb.prototype.connection.call(r.db) === raw &&
    hasOriginalNodeSqliteAdapter(raw) && readOriginalNodeSqliteNativeTransactionActive(raw) === active &&
    raw.nativeTransactionStatusSupported === true && raw.isTransactionActive?.() === active &&
    u32(r.frame) && r.tick === r.frame && whole(r.nowMs) && editionIntact() && nativeWorld(world) ? r : null;
}

function nativeWorld(w: WorldSim) {
  if (Object.getPrototypeOf(w) !== WorldSim.prototype || w.worldSeed !== DAWN_TWO_WATERLINES_SEED ||
      w.sizeCells !== SIDE || w.terrainCollision !== true || w.biomeOfCell !== WorldSim.prototype.biomeOfCell ||
      w.biomeOfCell(7, 10) !== DAWN_TWO_WATERLINES_BIOME || w.biomeOfCell(13, 14) !== DAWN_TWO_WATERLINES_BIOME ||
      w.setCell !== WorldSim.prototype.setCell || w.restoreWorldFromDb !== WorldSim.prototype.restoreWorldFromDb ||
      w.playerPosition !== WorldSim.prototype.playerPosition || w.vitalsOf !== WorldSim.prototype.vitalsOf ||
      w.bodyStateOf !== WorldSim.prototype.bodyStateOf || !u32(w.frame)) return false;
  const { grid, fluid, physics } = w;
  return Object.getPrototypeOf(grid) === WorldGrid.prototype && grid.getChunk === WorldGrid.prototype.getChunk &&
    grid.cellAt === WorldGrid.prototype.cellAt && grid.roofAt === WorldGrid.prototype.roofAt &&
    grid.objIdAt === WorldGrid.prototype.objIdAt && grid.elevAt === WorldGrid.prototype.elevAt &&
    grid.isSolidAt === WorldGrid.prototype.isSolidAt &&
    Object.getPrototypeOf(physics) === PhysicsWorld.prototype && physics.groundZAt === PhysicsWorld.prototype.groundZAt &&
    physics.isSolidCell === PhysicsWorld.prototype.isSolidCell && physics.isBlockedAt === PhysicsWorld.prototype.isBlockedAt &&
    Object.getPrototypeOf(fluid) === FluidField.prototype && fluid.inBounds === FluidField.prototype.inBounds &&
    fluid.index === FluidField.prototype.index && fluid.setCell === FluidField.prototype.setCell &&
    fluid.amountAt === FluidField.prototype.amountAt && fluid.kindAt === FluidField.prototype.kindAt &&
    fluid.width === SIDE && fluid.height === SIDE && fluid.amount instanceof Int32Array && fluid.amount.length === FULL &&
    [fluid.base, fluid.elev, fluid.solid].every(a => a instanceof Uint8Array && a.length === FULL);
}
function freshWorld(r: RootView) {
  const w = r.world, f = w.fluid;
  return w.frame === 0 && r.room.members.size === 0 && w.playerCount === 0 && w.physics.bodies.size === 0 &&
    w.grid.chunks.size === 0 && f.base.every(v => v === BaseFluid.VOID) && f.amount.every(v => v === 0) &&
    f.elev.every(v => v === 0) && f.solid.every(v => v === 0);
}

type Page = Readonly<{ cx: number; cy: number; chunk: Chunk; cells: Uint32Array; roofs: Uint16Array; version: number }>;
type Physical = Readonly<{
  file: DawnTwoWaterlinesFile; raw: SqlConnection; room: RootView['room'];
  fileScope: RootView['fileScope']; terrainEpochRef: RootView['terrainEpochRef'];
  grid: WorldGrid; fluid: FluidField; physics: PhysicsWorld; bodies: PhysicsWorld['bodies']; pages: readonly Page[];
  amount: Int32Array; base: Uint8Array; elev: Uint8Array; solid: Uint8Array;
}>;
type StoredPage = Readonly<{ cx: number; cy: number; tiles: Uint8Array; roofs: Uint8Array }>;
type NativeCut = Readonly<{
  state: Readonly<WorldStateRecord & { fluid_blob: Uint8Array }>; pages: readonly StoredPage[];
  roots: readonly number[]; bornAt: number; amounts: readonly [number, number];
}>;
const physicalSources = new WeakMap<WorldSim, Readonly<{ source: Physical; born: NativeCut }>>();
function pageAt(grid: WorldGrid, cx: number, cy: number): Chunk | null {
  const c = grid.getChunk(cx, cy);
  return c && Object.getPrototypeOf(c) === Chunk.prototype && c.cx === cx && c.cy === cy &&
    c.serialize === Chunk.prototype.serialize && u32(c.version) && c.cells instanceof Uint32Array &&
    c.cells.length === CELLS && c.roofs instanceof Uint16Array && c.roofs.length === CELLS ? c : null;
}
function pinPhysical(r: RootView): Physical | null {
  const { grid, fluid, physics } = r.world;
  if (grid.chunks.size !== PAGES) return null;
  const pages: Page[] = [];
  for (let cy = 0; cy < AXIS; cy += 1) for (let cx = 0; cx < AXIS; cx += 1) {
    const c = pageAt(grid, cx, cy);
    if (!c) return null;
    pages.push(Object.freeze({ cx, cy, chunk: c, cells: c.cells, roofs: c.roofs, version: c.version }));
  }
  return Object.freeze({ file: r.file, room: r.room, raw: r.raw, fileScope: r.fileScope, terrainEpochRef: r.terrainEpochRef,
    grid, fluid, physics, bodies: physics.bodies,
    pages: Object.freeze(pages), amount: fluid.amount, base: fluid.base, elev: fluid.elev, solid: fluid.solid });
}
function held(r: RootView, p: Physical): boolean {
  const w = r.world, f = w.fluid;
  return r.file === p.file && r.room === p.room && r.raw === p.raw &&
    r.fileScope === p.fileScope && r.terrainEpochRef === p.terrainEpochRef && w.grid === p.grid &&
    f === p.fluid && w.physics === p.physics && p.physics.bodies === p.bodies && p.grid.chunks.size === PAGES &&
    f.amount === p.amount && f.base === p.base && f.elev === p.elev && f.solid === p.solid &&
    p.pages.every(q => {
      const c = pageAt(p.grid, q.cx, q.cy);
      return c === q.chunk && c.version === q.version && c.cells === q.cells && c.roofs === q.roofs;
    });
}
function readTile(p: Physical, x: number, y: number, height = HEIGHT) {
  if (!inRect(x, y, height)) return null;
  const i = idx(x, y), cx = x >> 4, cy = y >> 4, q = p.pages[cy * AXIS + cx];
  if (!q || p.grid.getChunk(cx, cy) !== q.chunk || p.fluid.index(x, y) !== i) return null;
  const j = (y - cy * CHUNK_W) * CHUNK_W + x - cx * CHUNK_W;
  const word = q.cells[j];
  if (word === undefined || word !== words[i] || p.grid.cellAt(x, y) !== word ||
      q.roofs[j] !== 0 || p.grid.roofAt(x, y) !== 0) return null;
  const cell = unpackTile(word);
  // Native FLV solid uses WorldGrid's wall projection, not movement's wider table.
  if (p.grid.objIdAt(x, y) !== cell.obj || p.grid.elevAt(x, y) !== cell.elev ||
      p.elev[i] !== cell.elev || p.solid[i] !== Number(p.grid.isSolidAt(x, y))) return null;
  return { cell, i };
}
function nativeBasin(p: Physical, line: DawnTownWaterline) {
  const [x, y] = DAWN_TOWN_TWO_WATERLINES[line].cell;
  const at = readTile(p, x, y);
  return at && at.cell.elev === Elevation.DEEP && at.cell.obj === 0 && at.cell.floor === 0 &&
    at.cell.base === BaseFluid.SHALLOW_WATER && p.solid[at.i] === 0 && p.fluid.inBounds(x, y) &&
    p.base[at.i] === BaseFluid.SHALLOW_WATER && p.fluid.kindAt(x, y) === FluidKind.WATER ? at : null;
}
function readAmount(p: Physical, line: DawnTownWaterline): number | null {
  const [x, y] = DAWN_TOWN_TWO_WATERLINES[line].cell;
  const at = nativeBasin(p, line);
  if (!at) return null;
  const amount = p.amount[at.i];
  return whole(amount) && amount > 0 && amount <= CAP && p.fluid.amountAt(x, y) === amount ? amount : null;
}
/** Identifies today's places, not today's wet/dry values. Historical
 * receipts remain separate and must be recovered from the same file journal.
 * Read-only warm/cold journal binding needs this before and after a native
 * write, and must agree with the actual native phase on both reads. */
export function hasCurrentDawnTwoWaterlineSources(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection, expected?: Phase): boolean {
  try {
    const native = readOriginalNodeSqliteNativeTransactionActive(raw);
    const phase = expected ?? (native === true ? 'active' : native === false ? 'idle' : null);
    if (phase === null) return false;
    // The true idle mount is allowed after verified fresh/cold geometry and
    // before any actor exists. It conveys no sample or quest write permission.
    const turn = rootOf(root, 'turn', world, raw, phase);
    const use = turn ? 'turn' : phase === 'idle' ? 'mount' : null;
    if (use === null) return false;
    const r = turn ?? rootOf(root, use, world, raw, phase), binding = physicalSources.get(world);
    return !!r && !!binding && world.frame === r.frame && r.room.state.meta.tick === r.frame &&
      held(r, binding.source) && lines.every(line => nativeBasin(binding.source, line) !== null) &&
      rootOf(root, use, world, raw, phase) === r;
  } catch { return false; }
}
/** Only proves the original physical board on the current selected cut.
 * It is never accepted as an NPC/person, authority to sign, or a quest step. */
export function hasCurrentDawnTwoWaterlinesOffice(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection): boolean {
  try {
    const r = rootOf(root, 'turn', world, raw), binding = physicalSources.get(world);
    const { at: [x, y], obj } = DAWN_TOWN_TWO_WATERLINES_OFFICE.notice;
    return !!r && !!binding && x === 12 && y === 11 && obj === 516 && world.frame === r.frame &&
      r.room.state.meta.tick === r.frame && held(r, binding.source) &&
      readTile(binding.source, x, y)?.cell.obj === obj && rootOf(root, 'turn', world, raw) === r;
  } catch { return false; }
}
function fullPhysical(r: RootView, p: Physical) {
  if (!held(r, p)) return false;
  const slotA = sourceIdx('A'), slotB = sourceIdx('B');
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const at = readTile(p, x, y, SIDE);
    if (!at) return false;
    if (at.i !== slotA && at.i !== slotB && (p.amount[at.i] !== 0 || p.base[at.i] !== BaseFluid.VOID)) return false;
  }
  return lines.every(line => readAmount(p, line) !== null) && held(r, p);
}
function dryFoot(p: Physical, x: number, y: number, z: number, fx: number, fy: number): boolean {
  if (![x, y, z].every(Number.isFinite) || Math.floor(x) !== fx || Math.floor(y) !== fy ||
      z !== 0 || p.physics.groundZAt(x, y) !== z || p.physics.isBlockedAt(x, y, RADIUS_PLAYER)) return false;
  const center = readTile(p, fx, fy);
  if (!center || center.cell.obj !== 0) return false;
  for (let cy = Math.floor(y - RADIUS_PLAYER); cy <= Math.floor(y + RADIUS_PLAYER); cy += 1) {
    for (let cx = Math.floor(x - RADIUS_PLAYER); cx <= Math.floor(x + RADIUS_PLAYER); cx += 1) {
      const nx = Math.min(Math.max(x, cx), cx + 1), ny = Math.min(Math.max(y, cy), cy + 1);
      if (Math.hypot(x - nx, y - ny) >= RADIUS_PLAYER) continue;
      const at = readTile(p, cx, cy);
      if (!at || at.cell.elev !== Elevation.GROUND || isFluidBase(at.cell.base) || isSolidObj(at.cell.obj) ||
          p.base[at.i] !== BaseFluid.VOID || p.amount[at.i] !== 0 || p.fluid.amountAt(cx, cy) !== 0 ||
          p.fluid.kindAt(cx, cy) !== FluidKind.NONE) return false;
    }
  }
  return !blockedAt(x, y, RADIUS_PLAYER, z, null, (cx, cy) => readTile(p, cx, cy)?.cell ?? null);
}
function withinSight(p: Physical, line: DawnTownWaterline, x: number, y: number) {
  const [tx, ty] = DAWN_TOWN_TWO_WATERLINES[line].cell;
  return !losBlocked(x, y, tx + 0.5, ty + 0.5, (cx, cy) => {
    const at = readTile(p, cx, cy);
    if (!at) return true;
    // The authentic lower water surface is the exact visible endpoint,
    // not a movement landing and not an exemption for any other cell.
    if (cx === tx && cy === ty) return readAmount(p, line) === null;
    return p.physics.isSolidCell(cx, cy);
  });
}

/** The same authored board/foot shapes are observable in the live postal
 * format, but neither an OBJ nor this physical observation owns a postal slot. */
export type DawnPostalPhysicalSite = 'office' | 'dispatch' | 'relay';
const postalSites = Object.freeze({
  office: Object.freeze({ at: DAWN_TOWN_TWO_WATERLINES_OFFICE.notice.at,
    obj: DAWN_TOWN_TWO_WATERLINES_OFFICE.notice.obj, foot: DAWN_TOWN_TWO_WATERLINES_OFFICE.playerFoot }),
  dispatch: Object.freeze({ at: DAWN_TOWN_SITES.dispatch.at, obj: DAWN_TOWN_SITES.dispatch.obj, foot: DAWN_TOWN_NODES.post }),
  relay: Object.freeze({ at: DAWN_TOWN_SITES.relay.at, obj: DAWN_TOWN_SITES.relay.obj, foot: DAWN_TOWN_NODES.outer }),
});
const postalNames: readonly DawnPostalPhysicalSite[] = Object.freeze(['office', 'dispatch', 'relay']);
function dryPostalCell(p: Physical, x: number, y: number, obj: number): boolean {
  const at = readTile(p, x, y);
  return !!at && at.cell.obj === obj && at.cell.elev === Elevation.GROUND &&
    at.cell.base === BaseFluid.GRASS && at.cell.floor === 2 && at.cell.wire === 0 && at.cell.meta === 0 &&
    p.base[at.i] === BaseFluid.VOID && p.amount[at.i] === 0 && p.fluid.amountAt(x, y) === 0 &&
    p.fluid.kindAt(x, y) === FluidKind.NONE && p.physics.isSolidCell(x, y) === (obj === 516);
}
function exactPostalSite(p: Physical, name: DawnPostalPhysicalSite): boolean {
  const { at: [tx, ty], foot: [fx, fy], obj } = postalSites[name];
  const own = name === 'office' ? tx === 12 && ty === 11 && fx === 11 && fy === 10 :
    name === 'dispatch' ? tx === 26 && ty === 4 && fx === 25 && fy === 5 :
      tx === 16 && ty === 15 && fx === 16 && fy === 16;
  return own && obj === 516 && dryPostalCell(p, tx, ty, obj) && dryPostalCell(p, fx, fy, 0) &&
    // The two diagonal approaches must also retain the original clear
    // corner shoulders, not exploit the DDA's exact-corner shortcut.
    (tx === fx || ty === fy || dryPostalCell(p, tx, fy, 0) && dryPostalCell(p, fx, ty, 0));
}
export function pinCurrentDawnPostalPhysicalSites(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection, phase: Phase) {
  try {
    const r = rootOf(root, 'turn', world, raw, phase), binding = physicalSources.get(world);
    if (!r || !binding) return null;
    const p = binding.source, frame = r.frame;
    const current = () => {
      try {
        return physicalSources.get(world) === binding &&
          held(r, p) && world.frame === frame && r.room.state.meta.tick === frame &&
          postalNames.every(name => exactPostalSite(p, name)) && held(r, p) &&
          rootOf(root, 'turn', world, raw, phase) === r;
      } catch { return false; }
    };
    if (!current()) return null;
    const pinOwner = (name: DawnPostalPhysicalSite) => {
      try {
        if (name !== 'office' && name !== 'dispatch' && name !== 'relay') return null;
        const active = r.actor;
        const idle = !active && phase === 'idle' ? r.pinCurrentOwnerMember() : null;
        const member = active ?? idle;
        if (!member) return null;
        const { body, bodyRef } = member, { x, y, z } = body;
        const { at: [tx, ty], foot: [fx, fy] } = postalSites[name];
        const standing = (): boolean => {
          try {
            if (r.room.members.size !== 1 || !r.room.members.has(r.ownerId) ||
                world.playerCount !== 1 || p.bodies.get(r.ownerId) !== body || body.id !== r.ownerId ||
                (active ? r.actor !== active : idle?.current() !== true) ||
                body.x !== x || body.y !== y || body.z !== z || body.vz !== 0 ||
                body.radius !== RADIUS_PLAYER || body.state !== BodyState.NORMAL ||
                body.carrying !== null || body.carriedBy !== null || world.bodyStateOf(r.ownerId) !== BodyState.NORMAL ||
                x < fx + RADIUS_PLAYER || x > fx + 1 - RADIUS_PLAYER ||
                y < fy + RADIUS_PLAYER || y > fy + 1 - RADIUS_PLAYER ||
                !dryFoot(p, x, y, z, fx, fy)) return false;
            const pos = world.playerPosition(r.ownerId), life = world.vitalsOf(r.ownerId);
            return !!pos && pos.x === x && pos.y === y && pos.z === z && !!life && life.downed === false &&
              Number.isFinite(life.hp) && life.hp > 0 &&
              // Exempt only the already positively proved original solid
              // #516 endpoint from LOS. A missing or solid middle cell blocks.
              !losBlocked(x, y, tx + 0.5, ty + 0.5, (cx, cy) =>
                !(cx === tx && cy === ty) && (!readTile(p, cx, cy) || p.physics.isSolidCell(cx, cy))) &&
              (active ? r.actor === active : idle?.current() === true) && current();
          } catch { return false; }
        };
        return standing() ? Object.freeze({ frame, bodyRef, current: standing }) : null;
      } catch { return null; }
    };
    return Object.freeze({ frame, current, pinOwner });
  } catch { return null; }
}

/** Native qualification of the two original return landmarks. Only the
 * explicit new selected format may use this proof. It does not observe
 * illumination, act for a resident, move the player, or write a journal. */
export type DawnBookmarkPhysicalSite = 'lamp' | 'west';
const bookmarkSites = Object.freeze({
  lamp: Object.freeze({ fixture: DAWN_TOWN_SITES.lamp, foot: DAWN_TOWN_NODES.lamp }),
  west: Object.freeze({ fixture: DAWN_TOWN_SITES.returnBoard, foot: DAWN_TOWN_NODES.gate }),
});
function exactBookmarkDryCell(p: Physical, x: number, y: number, obj: number, solid: boolean): boolean {
  const at = readTile(p, x, y);
  return !!at && at.cell.obj === obj && at.cell.elev === Elevation.GROUND &&
    at.cell.base === BaseFluid.GRASS && at.cell.floor === 2 && at.cell.wire === 0 && at.cell.meta === 0 &&
    p.fluid.inBounds(x, y) && p.base[at.i] === BaseFluid.VOID && p.amount[at.i] === 0 &&
    p.fluid.amountAt(x, y) === 0 && p.fluid.kindAt(x, y) === FluidKind.NONE &&
    isSolidObj(at.cell.obj) === solid && p.physics.isSolidCell(x, y) === solid;
}
function exactBookmarkSite(p: Physical, site: DawnBookmarkPhysicalSite): boolean {
  const { fixture: { at: [tx, ty], obj, anchor }, foot: [fx, fy] } = bookmarkSites[site];
  const west = site === 'west';
  const original = west ? anchor === 'gate' && obj === 516 && tx === 3 && ty === 11 && fx === 4 && fy === 12 :
    anchor === 'lamp' && obj === 522 && tx === 26 && ty === 17 && fx === 25 && fy === 16;
  // Both approaches are diagonal. Prove both original corner shoulders
  // separately even if a true LOS ray ties on the grid corner.
  return original && exactBookmarkDryCell(p, tx, ty, obj, west) && exactBookmarkDryCell(p, fx, fy, 0, false) &&
    exactBookmarkDryCell(p, tx, fy, 0, false) && exactBookmarkDryCell(p, fx, ty, 0, false);
}

export function pinCurrentDawnBookmarkPhysicalSites(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection, phase: Phase) {
  try {
    const r = rootOf(root, 'turn', world, raw, phase), binding = physicalSources.get(world);
    if (!r || (r.format !== DAWN_TWO_WATERLINES_BOOKMARK_FORMAT && r.format !== DAWN_WEST_ROUNDTRIP_FORMAT) || !binding) return null;
    const p = binding.source, frame = r.frame;
    const onCut = (): boolean => physicalSources.get(world) === binding &&
      world.frame === frame && r.room.state.meta.tick === frame && held(r, p) &&
      exactBookmarkSite(p, 'lamp') && exactBookmarkSite(p, 'west');
    const current = (): boolean => {
      try { return onCut() && rootOf(root, 'turn', world, raw, phase) === r; }
      catch { return false; }
    };
    if (!onCut()) return null;
    const pinOwner = (site: DawnBookmarkPhysicalSite) => {
      try {
        if (site !== 'lamp' && site !== 'west') return null;
        const acceptAction = site === 'lamp' ? 'read-lamp' : 'keep-bookmark';
        const active = r.actor;
        if (active ? active.action !== acceptAction : phase !== 'idle') return null;
        const idle = !active ? r.pinCurrentOwnerMember() : null;
        const member = active ?? idle;
        if (!member) return null;
        const { body, bodyRef } = member, { x, y, z } = body;
        const owner = r.ownerId;
        const { fixture: { at: [tx, ty], obj }, foot: [fx, fy] } = bookmarkSites[site];
        const sameMember = () => active ? r.actor === active : idle?.current() === true;
        const standing = (): boolean => {
          try {
            if (!onCut() || r.room.members.size !== 1 || !r.room.members.has(owner) ||
                world.playerCount !== 1 || p.bodies.get(owner) !== body || body.id !== owner ||
                body.x !== x || body.y !== y || body.z !== z || body.vz !== 0 ||
                body.radius !== RADIUS_PLAYER || body.state !== BodyState.NORMAL ||
                body.carrying !== null || body.carriedBy !== null || world.bodyStateOf(owner) !== BodyState.NORMAL ||
                x < fx + RADIUS_PLAYER || x > fx + 1 - RADIUS_PLAYER ||
                y < fy + RADIUS_PLAYER || y > fy + 1 - RADIUS_PLAYER ||
                !dryFoot(p, x, y, z, fx, fy)) return false;
            const pos = world.playerPosition(owner), life = world.vitalsOf(owner);
            if (!pos || pos.x !== x || pos.y !== y || pos.z !== z ||
                !life || life.downed !== false || !Number.isFinite(life.hp) || life.hp <= 0) return false;
            let exactRay = true;
            const blocked = losBlocked(x, y, tx + 0.5, ty + 0.5, (cx, cy) => {
              // The generic LOS ignores solid endpoints; explicitly retain
              // unknown/mismatched endpoints as refusal too. Only the genuine
              // original west #516 is admitted as a known solid endpoint.
              const exact = cx === tx && cy === ty ? exactBookmarkDryCell(p, cx, cy, obj, site === 'west') :
                exactBookmarkDryCell(p, cx, cy, 0, false);
              exactRay &&= exact;
              return !exact;
            });
            return exactRay && !blocked && sameMember() && current();
          } catch { return false; }
        };
        return standing() ? Object.freeze({ frame, bodyRef, current: standing }) : null;
      } catch { return null; }
    };
    return Object.freeze({ terrainEpochRef: r.terrainEpochRef, frame, current, pinOwner });
  } catch { return null; }
}

const sampleBrand: unique symbol = Symbol('actual selected Dawn native waterline');
export type DawnTwoWaterlineSample = Readonly<{
  [sampleBrand]: true;
  line: DawnTownWaterline;
  cell: readonly [number, number];
  amount: number;
  threshold: number;
  wet: boolean;
  frame: number;
  mapVersion: typeof DAWN_TOWN_TWO_WATERLINES_VERSION;
  current(): boolean;
}>;
const samples = new WeakMap<DawnTwoWaterlineSample, Readonly<{
  world: WorldSim; body: DynamicBody; current(): boolean;
}>>();
export function isCurrentDawnTwoWaterlineSample(sample: unknown): sample is DawnTwoWaterlineSample {
  return typeof sample === 'object' && sample !== null && samples.get(sample as DawnTwoWaterlineSample)?.current() === true;
}
export function samplesDawnTwoWaterlineBody(sample: unknown, body: unknown, world: WorldSim): sample is DawnTwoWaterlineSample {
  if (typeof sample !== 'object' || sample === null) return false;
  const proof = samples.get(sample as DawnTwoWaterlineSample);
  return !!proof && proof.body === body && proof.world === world && proof.current();
}
export function sampleDawnTwoWaterline(root: DawnTwoWaterlinesRoot, world: WorldSim, raw: SqlConnection,
    line: DawnTownWaterline, body: DynamicBody): DawnTwoWaterlineSample | null {
  try {
    const r = rootOf(root, 'turn', world, raw), binding = physicalSources.get(world);
    if (!r || !binding || !isLine(line) || !body || r.actor?.body !== body || !held(r, binding.source)) return null;
    const p = binding.source, { x, y, z } = body, actor = r.ownerId, frame = r.frame;
    const amount = readAmount(p, line);
    if (amount === null) return null;
    const { cell, foot: [fx, fy], threshold } = DAWN_TOWN_TWO_WATERLINES[line];
    const current = (): boolean => {
      try {
        if (rootOf(root, 'turn', world, raw) !== r || r.actor?.body !== body || physicalSources.get(world) !== binding ||
            !held(r, p) || world.frame !== frame || r.room.state.meta.tick !== frame || r.room.members.size !== 1 ||
            world.playerCount !== 1 || p.bodies.get(actor) !== body || body.id !== actor ||
            body.x !== x || body.y !== y || body.z !== z || body.vz !== 0 || body.radius !== RADIUS_PLAYER ||
            body.state !== BodyState.NORMAL || body.carrying !== null || body.carriedBy !== null ||
            world.bodyStateOf(actor) !== BodyState.NORMAL) return false;
        const pos = world.playerPosition(actor), life = world.vitalsOf(actor);
        return !!pos && pos.x === x && pos.y === y && pos.z === z && !!life && !life.downed &&
          Number.isFinite(life.hp) && life.hp > 0 && dryFoot(p, x, y, z, fx, fy) && withinSight(p, line, x, y) &&
          readAmount(p, line) === amount && held(r, p) && rootOf(root, 'turn', world, raw) === r;
      } catch { return false; }
    };
    if (!current()) return null;
    const proof: DawnTwoWaterlineSample = Object.freeze({
      [sampleBrand]: true as const, line, cell, amount, threshold, wet: amount >= threshold, frame,
      mapVersion: DAWN_TOWN_TWO_WATERLINES_VERSION, current,
    });
    samples.set(proof, Object.freeze({ world, body, current }));
    return proof;
  } catch { return null; }
}

const names = [
  { name: 'schema_migrations', book: 'base', columns: 4, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_schema_migrations_1', origin: 'u', present: true, keys: [['name', 0]] }] },
  { name: 'room_chunks', book: 'base', columns: 6, wr: 1,
    indexes: [
      { name: 'sqlite_autoindex_room_chunks_1', origin: 'pk', present: false,
        keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] },
      { name: 'idx_room_chunks_updated', origin: 'c', present: true, keys: [['room_id', 0], ['updated_at', 1]] },
    ] },
  { name: 'room_chunk_roofs', book: 'world', columns: 5, wr: 1,
    indexes: [{ name: 'sqlite_autoindex_room_chunk_roofs_1', origin: 'pk', present: false,
      keys: [['room_id', 0], ['chunk_x', 0], ['chunk_y', 0]] }] },
  { name: 'room_world_state', book: 'world', columns: 7, wr: 0,
    indexes: [{ name: 'sqlite_autoindex_room_world_state_1', origin: 'pk', present: true, keys: [['room_id', 0]] }] },
] as const;
const rootCount = 7;
function equal(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}
const compact = (sql: string) => sql.trim()
  .replace(/^CREATE (TABLE|INDEX) IF NOT EXISTS (?=\w)/, 'CREATE $1 ').replace(/;$/, '').replace(/\s+/g, ' ');
function declaration(book: string, kind: 'TABLE' | 'INDEX', name: string) {
  // All names are exact literals listed above. This is comparison, not DDL.
  const start = new RegExp('^CREATE ' + kind + ' IF NOT EXISTS ' + name + '(?=[\\s(])', 'm').exec(book);
  const end = start ? book.indexOf(';', start.index) : -1;
  return start && end > start.index ? compact(book.slice(start.index, end)) : null;
}

let books: Readonly<{ base: string; world: string }> | undefined;
function schema(raw: SqlConnection): readonly number[] | null {
  const databases = raw.all('PRAGMA database_list', []);
  // Repo's existing canonical small-map writers use unqualified names.
  // Actual selected authority allows only main and an empty intrinsic temp.
  if (databases.length < 1 || databases.length > 2 || databases[0]?.seq !== 0 ||
      databases[0]?.name !== 'main' || typeof databases[0]?.file !== 'string' || !databases[0].file ||
      (databases.length === 2 && (databases[1]?.seq !== 1 || databases[1]?.name !== 'temp' ||
        databases[1]?.file !== '' || raw.get('SELECT 1 FROM temp.sqlite_schema LIMIT 1', []) !== undefined))) return null;
  books ??= Object.freeze({ base: readSchemaSql(), world: readWorldPersistenceSql() });
  const versions = [
    [MIGRATION_BASELINE_VERSION, MIGRATION_BASELINE_NAME, books.base],
    [WORLD_PERSISTENCE_MIGRATION_VERSION, WORLD_PERSISTENCE_MIGRATION_NAME, books.world],
  ] as const;
  const migrations = raw.all('SELECT version,name,checksum FROM main.schema_migrations WHERE version IN (?,?) ' +
    'OR name COLLATE NOCASE IN (?,?) ORDER BY version', [...versions.map(v => v[0]), ...versions.map(v => v[1])]);
  if (migrations.length !== versions.length || !versions.every(([v, n, sql], i) =>
      migrations[i]?.version === v && migrations[i]?.name === n && migrations[i]?.checksum === checksumOf(sql))) return null;
  const tables = names.map(t => t.name);
  const rows = raw.all('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ' +
    'WHERE name COLLATE NOCASE IN (?,?,?,?) OR tbl_name COLLATE NOCASE IN (?,?,?,?) ORDER BY name COLLATE BINARY',
    [...tables, ...tables]);
  if (rows.length !== rootCount) return null;
  const roots: number[] = [];
  for (const spec of names) {
    const expected = declaration(books[spec.book], 'TABLE', spec.name);
    const actual = rows.find(t => t.name === spec.name);
    const shapes = raw.all("PRAGMA main.table_list('" + spec.name + "')", []);
    const main = shapes[0];
    if (!expected || actual?.type !== 'table' || actual.tbl_name !== spec.name ||
        typeof actual.sql !== 'string' || compact(actual.sql) !== expected ||
        !whole(actual.rootpage) || actual.rootpage < 2 || shapes.length !== 1 ||
        main?.schema !== 'main' || main.name !== spec.name || main.type !== 'table' ||
        main.ncol !== spec.columns || main.wr !== spec.wr || main.strict !== 0) return null;
    roots.push(actual.rootpage);
    const indices = raw.all("PRAGMA main.index_list('" + spec.name + "')", []);
    if (indices.length !== spec.indexes.length) return null;
    for (const index of spec.indexes) {
      const row = indices.find(r => r.name === index.name);
      if (!row || row.origin !== index.origin || row.unique !== (index.origin === 'c' ? 0 : 1) || row.partial !== 0)
        return null;
      const keys = raw.all("PRAGMA main.index_xinfo('" + index.name + "')", []).filter(k => k.key === 1);
      if (keys.length !== index.keys.length || !index.keys.every(([name, desc], i) =>
          keys[i]?.seqno === i && keys[i]?.name === name && keys[i]?.desc === desc && keys[i]?.coll === 'BINARY')) return null;
      const btree = rows.find(r => r.name === index.name);
      if (!index.present) {
        if (btree) return null;
        continue;
      }
      if (btree?.type !== 'index' || btree.tbl_name !== spec.name || !whole(btree.rootpage) || btree.rootpage < 2) return null;
      if (index.origin === 'c') {
        const sql = declaration(books[spec.book], 'INDEX', index.name);
        if (!sql || typeof btree.sql !== 'string' || compact(btree.sql) !== sql) return null;
      } else if (btree.sql !== null) return null;
      roots.push(btree.rootpage);
    }
  }
  return roots.length === rootCount && new Set(roots).size === rootCount ? Object.freeze(roots) : null;
}

function readNative(r: RootView): NativeCut | 'fresh' | null {
  const { raw, roomId } = r, roots = schema(raw);
  // Only a genuine explicit WEST root can name its exact Creek sibling.
  // The previous three formats still reject every other room's terrain.
  const west = r.format === DAWN_WEST_ROUNDTRIP_FORMAT;
  const sibling = r.westCreekRoomId;
  if (!roots || (west ? typeof sibling !== 'string' || !sibling || sibling === roomId : sibling !== undefined)) return null;
  const where = west ? 'room_id IS NOT ? AND room_id IS NOT ?' : 'room_id IS NOT ?';
  const args = west && sibling !== undefined ? [roomId,sibling] : [roomId];
  if (raw.get('SELECT 1 AS mixed FROM main.room_chunks WHERE ' + where +
      ' UNION ALL SELECT 1 FROM main.room_chunk_roofs WHERE ' + where +
      ' UNION ALL SELECT 1 FROM main.room_world_state WHERE ' + where + ' LIMIT 1', [...args,...args,...args])) return null;
  const row = raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at ' +
    'FROM main.room_world_state WHERE room_id=?', [roomId]);
  const tiles = raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at ' +
    'FROM main.room_chunks WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 5', [roomId]);
  const roofs = raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at ' +
    'FROM main.room_chunk_roofs WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 5', [roomId]);
  if (row === undefined && tiles.length === 0 && roofs.length === 0) return 'fresh';
  if (!row || row.room_id !== roomId || row.seed !== DAWN_TWO_WATERLINES_SEED || row.size_cells !== SIDE ||
      row.biome !== DAWN_TWO_WATERLINES_BIOME || !u32(row.frame) || !whole(row.updated_at) ||
      !(row.fluid_blob instanceof Uint8Array) || row.fluid_blob.byteLength !== 12 + FULL * 4 ||
      tiles.length !== PAGES || roofs.length !== PAGES) return null;
  const levels = readFluidAmounts(row.fluid_blob);
  if (!levels || levels.width !== SIDE || levels.height !== SIDE) return null;
  const ia = sourceIdx('A'), ib = sourceIdx('B'), a = levels.amount[ia], b = levels.amount[ib];
  if (!whole(a) || !whole(b) || a <= 0 || b <= 0 || a > CAP || b > CAP ||
      !levels.amount.every((n, i) => i === ia || i === ib || n === 0)) return null;
  const bornAt = tiles[0]?.updated_at;
  if (!whole(bornAt) || row.updated_at < bornAt || (row.frame === 0 && row.updated_at !== bornAt)) return null;
  const pages: StoredPage[] = [];
  for (let i = 0; i < PAGES; i += 1) {
    const cx = i % AXIS, cy = Math.floor(i / AXIS), t = tiles[i], roof = roofs[i];
    if (!t || !roof || t.chunk_x !== cx || t.chunk_y !== cy || roof.chunk_x !== cx || roof.chunk_y !== cy ||
        t.version !== 1 || t.updated_at !== bornAt || roof.updated_at !== bornAt ||
        !(t.tiles_blob instanceof Uint8Array) || t.tiles_blob.byteLength !== CELLS * 4 ||
        !(roof.roofs_blob instanceof Uint8Array) || !equal(roof.roofs_blob, ROOF)) return null;
    const cells = unpackChunkBlob(t.tiles_blob);
    for (let j = 0; j < CELLS; j += 1) {
      const x = cx * CHUNK_W + j % CHUNK_W, y = cy * CHUNK_W + Math.floor(j / CHUNK_W);
      if (cells[j] !== words[idx(x, y)]) return null;
    }
    pages.push(Object.freeze({ cx, cy, tiles: Uint8Array.from(t.tiles_blob), roofs: Uint8Array.from(roof.roofs_blob) }));
  }
  return Object.freeze({ roots, bornAt, pages: Object.freeze(pages), amounts: Object.freeze([a, b] as const),
    state: Object.freeze({ room_id: roomId, seed: DAWN_TWO_WATERLINES_SEED, size_cells: SIDE,
      biome: DAWN_TWO_WATERLINES_BIOME, frame: row.frame, updated_at: row.updated_at,
      fluid_blob: Uint8Array.from(row.fluid_blob) }) });
}
function sameTerrain(a: NativeCut, b: NativeCut) {
  return a.state.room_id === b.state.room_id && a.state.seed === b.state.seed && a.state.biome === b.state.biome &&
    a.state.size_cells === b.state.size_cells && equal(a.roots, b.roots) && a.bornAt === b.bornAt &&
    a.pages.length === b.pages.length && a.pages.every((p, i) => {
      const q = b.pages[i];
      return q !== undefined && q.cx === p.cx && q.cy === p.cy && equal(p.tiles, q.tiles) && equal(p.roofs, q.roofs);
    });
}
function sameCut(a: NativeCut, b: NativeCut) {
  return sameTerrain(a, b) && a.state.frame === b.state.frame && a.state.updated_at === b.state.updated_at &&
    equal(a.state.fluid_blob, b.state.fluid_blob);
}
function section(r: RootView, cut: NativeCut) {
  // All other persisted bytes are fixed by exact schema/pages/zero-level checks.
  // Keep both actual amounts, not authored initial quantities, in this native cut.
  return JSON.stringify([SECTION, r.mapVersion, r.fileScope, r.roomId, r.ownerId, r.worldSaveId, r.saveEpoch,
    r.terrainEpochRef, r.visit, cut.state.seed, cut.state.biome, cut.state.frame, cut.state.updated_at,
    cut.bornAt, cut.roots, cut.amounts]);
}
function image(r: RootView, p: Physical) {
  if (!fullPhysical(r, p) || r.world.frame !== r.frame) return null;
  return Object.freeze({ frame: r.frame, fluid: packFluidAmounts(p.fluid),
    pages: Object.freeze(p.pages.map(q => Object.freeze({
      cx: q.cx, cy: q.cy, blob: q.chunk.serialize(), roofs: encodeRoofRle(q.roofs),
    }))) });
}
type Image = NonNullable<ReturnType<typeof image>>;
function agrees(cut: NativeCut, hot: Image) {
  return cut.state.frame === hot.frame && equal(cut.state.fluid_blob, hot.fluid) &&
    cut.pages.length === hot.pages.length && cut.pages.every((q, i) => {
      const p = hot.pages[i];
      return p !== undefined && p.cx === q.cx && p.cy === q.cy && equal(p.blob, q.tiles) && equal(p.roofs, q.roofs);
    });
}
function saved(r: RootView, hot: Image, before?: NativeCut) {
  saveWorldState(r.db, { roomId: r.roomId, seed: DAWN_TWO_WATERLINES_SEED, sizeCells: SIDE,
    biome: DAWN_TWO_WATERLINES_BIOME, nowMs: r.nowMs, frame: r.frame,
    ...(before && equal(before.state.fluid_blob, hot.fluid) ? { preserveFluidFrom: before.state } : { fluid: hot.fluid }),
  });
}

const attemptedSetup = new WeakSet<WorldSim>();
/** Runs only inside the successfully selected host's fresh native world
 * transaction. A failure after mutation must abort and discard this World. */
export function installDawnTwoWaterlinesTerrain(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection): string | null {
  const r = rootOf(root, 'install', world, raw);
  if (!r || attemptedSetup.has(world) || r.frame !== 0 || r.room.state.meta.tick !== 0 ||
      !freshWorld(r) || readNative(r) !== 'fresh' || rootOf(root, 'install', world, raw) !== r) return null;
  attemptedSetup.add(world);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const word = words[idx(x, y)];
    if (word === undefined) throw Error('Dawn waterline edition is missing a native tile');
    WorldSim.prototype.setCell.call(world, x, y, unpackTile(word));
  }
  const physical = pinPhysical(r);
  if (!physical || physical.amount.some(n => n !== 0) || physical.base.some(n => n !== BaseFluid.VOID))
    throw Error('Dawn waterline field is not genuinely fresh');
  for (const line of lines) {
    const { cell: [x, y], initialWater } = DAWN_TOWN_TWO_WATERLINES[line];
    const at = readTile(physical, x, y);
    if (!at || physical.solid[at.i] !== 0 || at.cell.elev !== Elevation.DEEP || at.cell.base !== BaseFluid.SHALLOW_WATER)
      throw Error('Dawn waterline installation requires the authored native basin');
    // Setting only the TileFields does not initialize the independent FLV field.
    FluidField.prototype.setCell.call(physical.fluid, x, y,
      { elev: Elevation.DEEP, solid: false, base: BaseFluid.SHALLOW_WATER, amount: initialWater });
  }
  const hot = image(r, physical);
  if (!hot || lines.some(line => {
    const { foot: [x, y], initialWater } = DAWN_TOWN_TWO_WATERLINES[line];
    return readAmount(physical, line) !== initialWater ||
      !dryFoot(physical, x + 0.5, y + 0.5, 0, x, y) || !withinSight(physical, line, x + 0.5, y + 0.5);
  }) || rootOf(root, 'install', world, raw) !== r || readNative(r) !== 'fresh')
    throw Error('The Dawn waterline terrain did not materialize in its original root');
  if (saveChunkBatch(r.db, r.roomId, hot.pages, r.nowMs) !== PAGES)
    throw Error('The Dawn waterline terrain pages were not written exactly once');
  saved(r, hot);
  const after = readNative(r);
  if (!after || after === 'fresh' || after.state.updated_at !== r.nowMs || after.bornAt !== r.nowMs ||
      !agrees(after, hot) || !held(r, physical) || rootOf(root, 'install', world, raw) !== r)
    throw Error('The Dawn waterline native V5 readback failed');
  physicalSources.set(world, Object.freeze({ source: physical, born: after }));
  return section(r, after);
}

/** Terminal capture writes only the real native frame and FLV1 values. The
 * host persists this section with the exact same native player/quest cut. */
export function captureDawnTwoWaterlinesWater(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection): string | null {
  const r = rootOf(root, 'capture', world, raw), found = physicalSources.get(world);
  if (!r || !found || r.room.state.meta.tick !== r.frame) return null;
  const before = readNative(r), hot = image(r, found.source);
  if (!before || before === 'fresh' || !sameCut(before, found.born) || !hot ||
      r.frame < before.state.frame || r.nowMs < before.state.updated_at ||
      rootOf(root, 'capture', world, raw) !== r) return null;
  const advanced = before.state.frame !== r.frame;
  if (!advanced && !agrees(before, hot)) return null;
  if (advanced) saved(r, hot, before);
  const after = readNative(r), again = image(r, found.source);
  if (!after || after === 'fresh' || !again || !sameTerrain(before, after) ||
      after.state.updated_at !== (advanced ? r.nowMs : before.state.updated_at) ||
      !agrees(after, hot) || !agrees(after, again) || rootOf(root, 'capture', world, raw) !== r)
    throw Error('The Dawn selected native terrain cut did not read back');
  return section(r, after);
}

/** Cold state is read from this genuine selected file's exact V5/FLV1 and
 * sealed terrain section. No reseeding, unknown-zero fallback, repair or
 * native write during restore. The host alone revives seats after all cuts. */
export function resumeDawnTwoWaterlinesTerrain(root: DawnTwoWaterlinesRoot, world: WorldSim,
    raw: SqlConnection): boolean {
  const r = rootOf(root, 'resume', world, raw);
  if (!r || attemptedSetup.has(world) || !freshWorld(r) ||
      typeof r.sections?.terrain !== 'string' || r.sections.terrain.length > 4096) return false;
  const before = readNative(r);
  if (!before || before === 'fresh' || before.state.frame !== r.frame ||
      section(r, before) !== r.sections.terrain || rootOf(root, 'resume', world, raw) !== r) return false;
  const changeCounts = () => [
    raw.get('SELECT total_changes() AS n', [])?.n,
    raw.get('PRAGMA main.schema_version', [])?.schema_version,
    raw.get('PRAGMA main.data_version', [])?.data_version,
  ];
  const counts = changeCounts();
  if (!counts.every(whole) || rootOf(root, 'resume', world, raw) !== r) return false;
  attemptedSetup.add(world);
  const restored = WorldSim.prototype.restoreWorldFromDb.call(world, r.db, r.roomId);
  if (!restored.applied || restored.seedAdopted || restored.seed !== DAWN_TWO_WATERLINES_SEED ||
      restored.storedSeed !== DAWN_TWO_WATERLINES_SEED || restored.frame !== r.frame ||
      restored.chunksLoaded !== PAGES || restored.chunksMissing !== 0 ||
      restored.roofsLoaded !== PAGES || restored.roofsMissing !== 0 ||
      restored.fluidCells !== 2 || restored.fluidSkippedSolid !== 0 || restored.fluidUnreadable !== 0 ||
      rootOf(root, 'resume', world, raw) !== r)
    throw Error('The Dawn cold terrain was not completely restored from the native file');
  const physical = pinPhysical(r), after = readNative(r), hot = physical && image(r, physical);
  if (!physical || !after || after === 'fresh' || !hot || !sameCut(before, after) || !agrees(after, hot) ||
      !changeCounts().every((n, i) => n === counts[i]) || r.room.members.size !== 0 || world.playerCount !== 0 ||
      world.physics.bodies.size !== 0 || lines.some(line => {
        const [x, y] = DAWN_TOWN_TWO_WATERLINES[line].foot;
        return !dryFoot(physical, x + 0.5, y + 0.5, 0, x, y) || !withinSight(physical, line, x + 0.5, y + 0.5);
      }) || rootOf(root, 'resume', world, raw) !== r)
    throw Error('The Dawn cold terrain or its native file changed during readback');
  physicalSources.set(world, Object.freeze({ source: physical, born: after }));
  return true;
}
