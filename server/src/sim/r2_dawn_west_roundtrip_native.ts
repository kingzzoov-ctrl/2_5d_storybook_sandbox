/** Native geometry for the first explicitly selected, same-file Dawn WEST
 * round trip. This module never selects a player, grants a visit, advances a
 * frame, opens a DB, or changes the original maps or legacy crossing. */
import { createHash } from 'node:crypto';
import { BaseFluid, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER, type DynamicBody } from '../../../shared/types/physics.ts';
import { DAWN_CREEK_THRESHOLDS } from '../../../shared/world/r2_dawn_creek_thresholds.ts';
import { canEnter } from '../../../shared/world/passable.ts';
import { SqliteDb, hasOriginalNodeSqliteAdapter, readOriginalNodeSqliteNativeTransactionActive,
  type SqlConnection } from '../db/driver.sqlite.ts';
import { saveChunkBatch, saveWorldState, unpackChunkBlob, type WorldStateRecord } from '../db/repo.ts';
import { readDawnWestRoundtripRoot, readDawnWestRoundtripRoomRoot, type DawnWestRoundtripRoot }
  from '../db/r2_original_dawn_west_roundtrip_private_file.ts';
import { RoomRuntime } from '../net/room.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { CHUNK_W, Chunk, encodeRoofRle } from '../world/chunk.ts';
import { CAP, FluidField, FluidKind, packFluidAmounts, readFluidAmounts } from '../world/fluid.ts';
import { WorldGrid } from '../world/grid.ts';
import { buildDawnTownTwoWaterlinesScene, DAWN_TOWN_TWO_WATERLINES_VERSION }
  from '../world/chapters/dawn_town_two_waterlines_scene.ts';
import { buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION }
  from '../world/chapters/creek_bay_hydraulics.ts';
import { WorldSim } from './world_sim.ts';

const CREEK_SEED = 0x7258, DAWN_SEED = 740, CREEK_SIDE = 96, CREEK_HEIGHT = 72, DAWN_SIDE = 32, DAWN_HEIGHT = 24;
const CELL_COUNT = CREEK_SIDE * CREEK_SIDE, CHUNK_CELLS = 256, AXIS = 6, PAGES = AXIS * AXIS;
const BIOME = 'MEADOW' as const;
const ROOFS = encodeRoofRle(new Uint16Array(CHUNK_CELLS));
const SECTION = 'dawn-west-creek-native-terrain@1';
const DRY_ROAD = packTile({ elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 2, obj: 0, wire: 0, meta: 0 });
const SITE = (x: number, y: number) => Object.freeze({ x: x + 0.5, y: y + 0.5, z: 0 as const });
export const DAWN_WEST_NATIVE_SITES = Object.freeze({
  dawn: Object.freeze({ region: 'dawn-town' as const, version: DAWN_TOWN_TWO_WATERLINES_VERSION,
    foot: DAWN_CREEK_THRESHOLDS.town.crossing, landing: SITE(2, 12), width: DAWN_SIDE, height: DAWN_HEIGHT }),
  creek: Object.freeze({ region: 'creek-bay' as const, version: CREEK_BAY_HYDRAULIC_MAP_VERSION,
    foot: DAWN_CREEK_THRESHOLDS.creek.crossing, landing: SITE(0, 34), width: CREEK_SIDE, height: CREEK_HEIGHT }),
});
type Side = keyof typeof DAWN_WEST_NATIVE_SITES;
const other = (side: Side): Side => side === 'dawn' ? 'creek' : 'dawn';
type Phase = 'idle' | 'active';
type Root = NonNullable<ReturnType<typeof readDawnWestRoundtripRoot>>;
type CreekRoot = NonNullable<ReturnType<typeof readDawnWestRoundtripRoomRoot>>;
const whole = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
const frameNo = (x: unknown): x is number => whole(x) && x <= 0xffffffff;
const hex = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.exec(x)?.[0] === x;
const equal = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
function inside(x: number, y: number, width: number, height: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}
const withinCreek = (x: number, y: number) => inside(x, y, CREEK_SIDE, CREEK_HEIGHT);

let authored: ReturnType<typeof readAuthored> | undefined;
function readAuthored() {
  const dawn = buildDawnTownTwoWaterlinesScene(), creek = buildCreekBayHydraulicTerrain();
  const dawnWords = Object.freeze(dawn.tiles.map(packTile)), creekWords = Object.freeze(creek.cells.map(packTile));
  const a = DAWN_WEST_NATIVE_SITES.dawn.foot, b = DAWN_WEST_NATIVE_SITES.creek.foot;
  if (CHUNK_W !== 16 || CAP !== 1000 ||
      a[0] !== 2 || a[1] !== 12 || b[0] !== 0 || b[1] !== 34 ||
      dawn.mapVersion !== DAWN_TOWN_TWO_WATERLINES_VERSION || dawn.engineSize !== DAWN_SIDE ||
      dawn.width !== DAWN_SIDE || dawn.height !== DAWN_HEIGHT || dawnWords.length !== DAWN_SIDE * DAWN_SIDE ||
      dawn.entry[0] !== 4 || dawn.entry[1] !== 12 ||
      creek.mapVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION || creek.engineSize !== CREEK_SIDE ||
      creek.width !== CREEK_SIDE || creek.height !== CREEK_HEIGHT || creekWords.length !== CELL_COUNT ||
      creek.initialAmounts.length !== CELL_COUNT || creek.entry[0] !== 6 || creek.entry[1] !== 34 ||
      dawnWords[12 * DAWN_SIDE + 2] !== DRY_ROAD || creekWords[34 * CREEK_SIDE] !== DRY_ROAD ||
      creek.initialAmounts[34 * CREEK_SIDE] !== 0 ||
      !creek.initialAmounts.every(n => whole(n) && n <= CAP)) throw Error('The selected native WEST pair no longer matches its authored maps');
  return Object.freeze({ dawnWords, creekWords, levels: creek.initialAmounts,
    positive: creek.initialAmounts.filter(n => n > 0).length });
}
const geometry = () => authored ??= readAuthored();

/** Creature-free original Creek engine. The exact original hydraulic field
 * is attached under the actual install/resume scope, not in this factory.
 * This WEST edition has no Creek water authority or fluid solver stepping. */
export function createDawnWestCreekWorld(roomId: string): WorldSim {
  geometry();
  return new WorldSim({ roomId, sizeCells: CREEK_SIDE, seed: CREEK_SEED, biome: BIOME,
    collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => withinCreek(x, y) ? 'creek-bay' : null,
    biomeAt: (x, y) => withinCreek(x, y) ? BIOME : null, allowFluidAdvance: () => false });
}

function genuineWorld(w: WorldSim, side: Side): boolean {
  const site = DAWN_WEST_NATIVE_SITES[side], { grid, fluid, physics } = w, span = site.width * site.width;
  return Object.getPrototypeOf(w) === WorldSim.prototype && w.worldSeed === (side === 'dawn' ? DAWN_SEED : CREEK_SEED) &&
    w.sizeCells === site.width && w.terrainCollision === true && frameNo(w.frame) &&
    w.setCell === WorldSim.prototype.setCell && w.restoreWorldFromDb === WorldSim.prototype.restoreWorldFromDb &&
    w.playerPosition === WorldSim.prototype.playerPosition && w.vitalsOf === WorldSim.prototype.vitalsOf &&
    w.bodyStateOf === WorldSim.prototype.bodyStateOf && w.isPlayerAfk === WorldSim.prototype.isPlayerAfk &&
    w.biomeOfCell === WorldSim.prototype.biomeOfCell && w.biomeOfCell(site.foot[0],site.foot[1]) === BIOME &&
    Object.getPrototypeOf(grid) === WorldGrid.prototype && grid.getChunk === WorldGrid.prototype.getChunk &&
    grid.cellAt === WorldGrid.prototype.cellAt && grid.roofAt === WorldGrid.prototype.roofAt &&
    grid.isSolidAt === WorldGrid.prototype.isSolidAt &&
    Object.getPrototypeOf(physics) === PhysicsWorld.prototype &&
    physics.isSolidCell === PhysicsWorld.prototype.isSolidCell &&
    physics.groundZAt === PhysicsWorld.prototype.groundZAt && physics.isBlockedAt === PhysicsWorld.prototype.isBlockedAt &&
    Object.getPrototypeOf(fluid) === FluidField.prototype && fluid.index === FluidField.prototype.index &&
    fluid.inBounds === FluidField.prototype.inBounds && fluid.setCell === FluidField.prototype.setCell &&
    fluid.amountAt === FluidField.prototype.amountAt && fluid.kindAt === FluidField.prototype.kindAt &&
    fluid.width === site.width && fluid.height === site.width &&
    fluid.amount instanceof Int32Array && fluid.amount.length === span &&
    [fluid.base, fluid.solid, fluid.elev].every(a => a instanceof Uint8Array && a.length === span);
}
type Page = Readonly<{cx:number;cy:number;version:number;chunk:Chunk;cells:Uint32Array;roofs:Uint16Array}>;
type Physical = Readonly<{world:WorldSim;side:Side;grid:WorldGrid;physics:PhysicsWorld;fluid:FluidField;
  bodies:PhysicsWorld['bodies'];base:Uint8Array;solid:Uint8Array;elev:Uint8Array;amount:Int32Array;
  pages:readonly Page[]}>;
function pinPhysical(world: WorldSim, side: Side): Physical|null {
  if (!genuineWorld(world, side)) return null;
  const { grid, fluid, physics } = world, width = DAWN_WEST_NATIVE_SITES[side].width, axis = width / CHUNK_W;
  if (grid.chunks.size !== axis * axis) return null;
  const pages: Page[] = [];
  for (let cy = 0; cy < axis; cy++) for (let cx = 0; cx < axis; cx++) {
    const chunk = grid.getChunk(cx, cy);
    if (!chunk || Object.getPrototypeOf(chunk) !== Chunk.prototype || chunk.cx !== cx || chunk.cy !== cy ||
        chunk.serialize !== Chunk.prototype.serialize || !frameNo(chunk.version) ||
        !(chunk.cells instanceof Uint32Array) || chunk.cells.length !== CHUNK_CELLS ||
        !(chunk.roofs instanceof Uint16Array) || chunk.roofs.length !== CHUNK_CELLS) return null;
    pages.push(Object.freeze({ cx, cy, chunk, version:chunk.version, cells:chunk.cells, roofs:chunk.roofs }));
  }
  return Object.freeze({ world, side, grid, physics, fluid, bodies:physics.bodies, base:fluid.base,
    elev:fluid.elev, solid:fluid.solid, amount:fluid.amount, pages:Object.freeze(pages) });
}
function held(p: Physical): boolean {
  const { world, side, grid, physics, fluid, pages } = p;
  return genuineWorld(world, side) && world.grid === grid && world.physics === physics && world.fluid === fluid &&
    physics.bodies === p.bodies && fluid.base === p.base && fluid.elev === p.elev &&
    fluid.solid === p.solid && fluid.amount === p.amount && grid.chunks.size === pages.length &&
    pages.every(q => grid.getChunk(q.cx,q.cy) === q.chunk && q.chunk.version === q.version &&
      q.chunk.cells === q.cells && q.chunk.roofs === q.roofs);
}
function readTile(p: Physical, x: number, y: number, height: number) {
  const {width} = DAWN_WEST_NATIVE_SITES[p.side];
  if (!inside(x,y,width,height)) return null;
  const cx = x >> 4, cy = y >> 4, i = y * width + x, q = p.pages[cy * (width / CHUNK_W) + cx];
  if (!q || p.grid.getChunk(cx,cy) !== q.chunk || !p.fluid.inBounds(x,y) || p.fluid.index(x,y) !== i) return null;
  const j = (y - cy * CHUNK_W) * CHUNK_W + x - cx * CHUNK_W, word = q.cells[j];
  const expected = p.side === 'dawn' ? geometry().dawnWords[i] : geometry().creekWords[i];
  if (word === undefined || word !== expected || p.grid.cellAt(x,y) !== word ||
      q.roofs[j] !== 0 || p.grid.roofAt(x,y) !== 0) return null;
  const cell = unpackTile(word);
  return p.elev[i] === cell.elev && p.solid[i] === Number(p.grid.isSolidAt(x,y)) ? { i, word, cell } : null;
}
function dryRoad(p: Physical, x: number, y: number): boolean {
  const v = readTile(p, x, y, DAWN_WEST_NATIVE_SITES[p.side].height);
  return !!v && v.word === DRY_ROAD && p.base[v.i] === (p.side === 'dawn' ? BaseFluid.VOID : BaseFluid.GRASS) &&
    p.solid[v.i] === 0 && p.amount[v.i] === 0 && p.fluid.amountAt(x,y) === 0 && p.fluid.kindAt(x,y) === FluidKind.NONE &&
    canEnter(null,v.cell,0) && !p.physics.isSolidCell(x,y);
}
function dryFoot(p: Physical, x: number, y: number, z: number): boolean {
  const [tx,ty] = DAWN_WEST_NATIVE_SITES[p.side].foot;
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.floor(x) !== tx || Math.floor(y) !== ty ||
      z !== 0 || p.physics.groundZAt(x,y) !== 0 || p.physics.isBlockedAt(x,y,RADIUS_PLAYER) ||
      !dryRoad(p,tx,ty)) return false;
  for (let cy = Math.floor(y-RADIUS_PLAYER); cy <= Math.floor(y+RADIUS_PLAYER); cy++) {
    for (let cx = Math.floor(x-RADIUS_PLAYER); cx <= Math.floor(x+RADIUS_PLAYER); cx++) {
      const dx = x - Math.max(cx, Math.min(cx+1,x)), dy = y - Math.max(cy, Math.min(cy+1,y));
      if (dx*dx+dy*dy < RADIUS_PLAYER*RADIUS_PLAYER && !dryRoad(p,cx,cy)) return false;
    }
  }
  return true;
}

const newCreekWorlds = new WeakSet<WorldSim>();
const installedCreek = new WeakMap<WorldSim, Physical>();

type Cut = Readonly<{ state: Readonly<WorldStateRecord & {fluid_blob:Uint8Array}>;
  pages: readonly Readonly<{cx:number;cy:number;tiles:Uint8Array;roofs:Uint8Array}>[]; bornAt:number }>;
function readCreekCut(raw: SqlConnection, roomId: string): Cut | 'empty' | null {
  const state = raw.get('SELECT room_id,seed,size_cells,biome,frame,fluid_blob,updated_at ' +
    'FROM main.room_world_state WHERE room_id=?', [roomId]);
  const rows = raw.all('SELECT chunk_x,chunk_y,version,tiles_blob,updated_at FROM main.room_chunks ' +
    'WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 37', [roomId]);
  const roofs = raw.all('SELECT chunk_x,chunk_y,roofs_blob,updated_at FROM main.room_chunk_roofs ' +
    'WHERE room_id=? ORDER BY chunk_y,chunk_x LIMIT 37', [roomId]);
  if (state === undefined && !rows.length && !roofs.length) return 'empty';
  if (!state || state.room_id !== roomId || state.seed !== CREEK_SEED || state.size_cells !== CREEK_SIDE ||
      state.biome !== BIOME || !frameNo(state.frame) || !whole(state.updated_at) ||
      !(state.fluid_blob instanceof Uint8Array) || state.fluid_blob.byteLength !== 12 + CELL_COUNT * 4 ||
      rows.length !== PAGES || roofs.length !== PAGES) return null;
  const before = rows[0]?.updated_at;
  if (!whole(before) || state.updated_at < before || (state.frame === 0 && state.updated_at !== before)) return null;
  const { creekWords, levels } = geometry(), fluid = readFluidAmounts(state.fluid_blob);
  if (!fluid || fluid.width !== CREEK_SIDE || fluid.height !== CREEK_SIDE || !equal(fluid.amount,levels)) return null;
  const pages: Cut['pages'][number][] = [];
  for (let i = 0; i < PAGES; i++) {
    const cx = i % AXIS, cy = Math.floor(i / AXIS), t = rows[i], r = roofs[i];
    if (!t || !r || t.chunk_x !== cx || t.chunk_y !== cy || r.chunk_x !== cx || r.chunk_y !== cy ||
        t.version !== 1 || t.updated_at !== before || r.updated_at !== before ||
        !(t.tiles_blob instanceof Uint8Array) || t.tiles_blob.byteLength !== CHUNK_CELLS*4 ||
        !(r.roofs_blob instanceof Uint8Array) || !equal(r.roofs_blob,ROOFS)) return null;
    const cells = unpackChunkBlob(t.tiles_blob);
    for (let j = 0; j < CHUNK_CELLS; j++) {
      const x = cx*CHUNK_W + j % CHUNK_W, y = cy*CHUNK_W + Math.floor(j/CHUNK_W);
      if (cells[j] !== creekWords[y*CREEK_SIDE+x]) return null;
    }
    pages.push(Object.freeze({cx,cy,tiles:Uint8Array.from(t.tiles_blob),roofs:Uint8Array.from(r.roofs_blob)}));
  }
  return Object.freeze({ bornAt:before,pages:Object.freeze(pages),
    state:Object.freeze({room_id:roomId,seed:CREEK_SEED,size_cells:CREEK_SIDE,biome:BIOME,
      frame:state.frame,updated_at:state.updated_at,fluid_blob:Uint8Array.from(state.fluid_blob)}) });
}
function cutSection(cut: Cut): string {
  const all = createHash('sha256');
  for (const p of cut.pages) { all.update(p.tiles); all.update(p.roofs); }
  const s = cut.state;
  return JSON.stringify([SECTION,CREEK_BAY_HYDRAULIC_MAP_VERSION,s.room_id,s.seed,s.size_cells,s.biome,
    s.frame,s.updated_at,cut.bornAt,all.digest('hex'),digest(s.fluid_blob)]);
}
/** Exact selected row evidence only. Genuine format, physical file and
 * authoritative cold seal are checked by the File caller, not this read. */
export function inspectDawnWestCreekTerrain(raw: SqlConnection, creekRoomId: string, frame: number): string|null {
  try {
    if (!hasOriginalNodeSqliteAdapter(raw) || !frameNo(frame)) return null;
    const cut = readCreekCut(raw,creekRoomId);
    return cut && cut !== 'empty' && cut.state.frame === frame ? cutSection(cut) : null;
  } catch { return null; }
}
function rootedCreek(root: DawnWestRoundtripRoot, raw: SqlConnection, op:'install'|'resume'|'capture'): CreekRoot|null {
  const pair = readDawnWestRoundtripRoot(root,raw,'active');
  if (!pair || !pair.current() || pair.dawnRoom === pair.creekRoom || pair.dawnWorld === pair.creekWorld ||
      pair.db !== pair.creekRoom.db || pair.creekRoom.worldSaveHost !== pair.creekWorld ||
      pair.creekRoom.id !== pair.creekWorld.roomId || pair.creekRoom.ownerId !== pair.ownerId ||
      !hasOriginalNodeSqliteAdapter(raw) || readOriginalNodeSqliteNativeTransactionActive(raw) !== true ||
      Object.getPrototypeOf(pair.db) !== SqliteDb.prototype || SqliteDb.prototype.connection.call(pair.db) !== raw ||
      !genuineWorld(pair.creekWorld,'creek')) return null;
  return readDawnWestRoundtripRoomRoot(root,op,pair.creekRoom,pair.creekWorld,raw,'active');
}
function fresh(v: CreekRoot) {
  const { creekWorld:w,creekRoom:r } = v;
  return w.frame === 0 && r.state.meta.tick === 0 && w.playerCount === 0 && r.members.size === 0 &&
    w.physics.bodies.size === 0 && w.grid.chunks.size === 0 && w.fluid.amount.every(n=>n===0) &&
    w.fluid.base.every(n=>n===BaseFluid.VOID) && w.fluid.elev.every(n=>n===0) && w.fluid.solid.every(n=>n===0);
}
function alignsCreek(p: Physical) {
  if (p.side !== 'creek' || !held(p)) return false;
  const {levels} = geometry();
  for (let y = 0; y < CREEK_SIDE; y++) for (let x = 0; x < CREEK_SIDE; x++) {
    const tile = readTile(p,x,y,CREEK_SIDE);
    if (!tile || p.base[tile.i] !== tile.cell.base || p.amount[tile.i] !== levels[tile.i]) return false;
  }
  if (!dryFoot(p,0.5,34.5,0)) return false;
  return held(p);
}
function agrees(cut: Cut, p: Physical) {
  return alignsCreek(p) && cut.state.frame === p.world.frame && equal(cut.state.fluid_blob,packFluidAmounts(p.fluid)) &&
    cut.pages.length === p.pages.length && cut.pages.every((q,i)=>{
      const page=p.pages[i];
      return !!page && page.cx === q.cx && page.cy === q.cy &&
        equal(page.chunk.serialize(),q.tiles) && equal(encodeRoofRle(page.roofs),q.roofs);
    }) && held(p);
}

export function installDawnWestCreekTerrain(root: DawnWestRoundtripRoot, raw: SqlConnection): string|null {
  const v = rootedCreek(root,raw,'install');
  if (!v || !v.current() || !whole(v.nowMs) || newCreekWorlds.has(v.creekWorld) || !fresh(v) ||
      readCreekCut(raw,v.creekRoom.id) !== 'empty') return null;
  const w = v.creekWorld, { creekWords, levels } = geometry();
  newCreekWorlds.add(w);
  for (let y=0; y<CREEK_SIDE; y++) for (let x=0; x<CREEK_SIDE; x++) {
    const i=y*CREEK_SIDE+x, cell=unpackTile(creekWords[i]);
    WorldSim.prototype.setCell.call(w,x,y,cell);
    FluidField.prototype.setCell.call(w.fluid,x,y,{elev:cell.elev,base:cell.base,
      solid:w.grid.isSolidAt(x,y),amount:levels[i]});
  }
  const hot=pinPhysical(w,'creek');
  if (!hot || !alignsCreek(hot) || w.frame !== 0 || !v.current() || rootedCreek(root,raw,'install') !== v ||
      readCreekCut(raw,v.creekRoom.id) !== 'empty') throw Error('Native Creek WEST initial geometry could not be confirmed');
  const pages=hot.pages.map(p=>({cx:p.cx,cy:p.cy,blob:p.chunk.serialize(),roofs:encodeRoofRle(p.roofs)}));
  if (saveChunkBatch(v.db,v.creekRoom.id,pages,v.nowMs)!==PAGES)
    throw Error('Native Creek WEST full page write did not complete');
  saveWorldState(v.db,{roomId:v.creekRoom.id,seed:CREEK_SEED,sizeCells:CREEK_SIDE,biome:BIOME,nowMs:v.nowMs,
    frame:0,fluid:packFluidAmounts(hot.fluid)});
  const after=readCreekCut(raw,v.creekRoom.id);
  if (!after || after==='empty' || after.bornAt!==v.nowMs || !agrees(after,hot) ||
      !v.current() || rootedCreek(root,raw,'install')!==v)
    throw Error('Native Creek WEST initial V5 readback does not match the authored field');
  installedCreek.set(w,hot);
  return cutSection(after);
}

export function captureDawnWestCreekTerrain(root: DawnWestRoundtripRoot, raw: SqlConnection): string|null {
  const v=rootedCreek(root,raw,'capture');
  if (!v || !v.current() || !whole(v.nowMs)) return null;
  const w=v.creekWorld, frame=w.frame, before=readCreekCut(raw,v.creekRoom.id), hot=installedCreek.get(w);
  if (!hot || !before || before==='empty' || !frameNo(frame) || v.creekRoom.state.meta.tick!==frame ||
      frame<before.state.frame || v.nowMs<before.state.updated_at || !alignsCreek(hot) ||
      rootedCreek(root,raw,'capture')!==v) return null;
  if (frame===before.state.frame) return agrees(before,hot)&&v.current()?cutSection(before):null;
  saveWorldState(v.db,{roomId:v.creekRoom.id,seed:CREEK_SEED,sizeCells:CREEK_SIDE,biome:BIOME,nowMs:v.nowMs,
    frame,preserveFluidFrom:before.state});
  const after=readCreekCut(raw,v.creekRoom.id);
  if (!after || after==='empty' || after.bornAt!==before.bornAt || after.state.updated_at!==v.nowMs ||
      !agrees(after,hot) || !v.current() || rootedCreek(root,raw,'capture')!==v)
    throw Error('Native Creek WEST terminal V5 readback is unconfirmed');
  return cutSection(after);
}

export function resumeDawnWestCreekTerrain(root: DawnWestRoundtripRoot, raw: SqlConnection, expected:string): boolean {
  const v=rootedCreek(root,raw,'resume');
  if (!v || newCreekWorlds.has(v.creekWorld) || !fresh(v) || typeof expected!=='string' ||
      expected.length>4096 || !v.current()) return false;
  const before=readCreekCut(raw,v.creekRoom.id);
  const changes=()=>[
    raw.get('SELECT total_changes() AS n',[])?.n,
    raw.get('PRAGMA main.schema_version',[])?.schema_version,
    raw.get('PRAGMA main.data_version',[])?.data_version,
  ];
  if (!before || before==='empty' || cutSection(before)!==expected || rootedCreek(root,raw,'resume')!==v) return false;
  const cut=changes(), w=v.creekWorld;
  if (!cut.every(whole) || !v.current()) return false;
  newCreekWorlds.add(w);
  const loaded=WorldSim.prototype.restoreWorldFromDb.call(w,v.db,v.creekRoom.id);
  if (!loaded.applied || loaded.seedAdopted || loaded.seed!==CREEK_SEED || loaded.storedSeed!==CREEK_SEED ||
      loaded.frame!==before.state.frame || loaded.chunksLoaded!==PAGES || loaded.chunksMissing!==0 ||
      loaded.roofsLoaded!==PAGES || loaded.roofsMissing!==0 || loaded.fluidCells!==geometry().positive ||
      loaded.fluidSkippedSolid!==0 || loaded.fluidUnreadable!==0)
    throw Error('Native Creek WEST cold field was not completely restored');
  // The original native reader restores V5 tiles and FLV1 levels, but does
  // not reconstruct dry base kinds. Project each base from the positively
  // known restored packed cell; no reseeding, resetting levels or DB write.
  const physical=pinPhysical(w,'creek');
  if (!physical) throw Error('Native Creek WEST restored physical page identity is unknown');
  for (let y=0; y<CREEK_SIDE; y++) for (let x=0; x<CREEK_SIDE; x++) {
    const tile=readTile(physical,x,y,CREEK_SIDE);
    if (!tile || physical.amount[tile.i]!==geometry().levels[tile.i])
      throw Error('Native Creek WEST packed cell and FLV1 disagree');
    FluidField.prototype.setCell.call(w.fluid,x,y,{base:tile.cell.base});
  }
  const after=readCreekCut(raw,v.creekRoom.id);
  if (!after || after==='empty' || cutSection(after)!==expected || !agrees(after,physical) ||
      !changes().every((n,i)=>n===cut[i]) || w.playerCount!==0 || w.physics.bodies.size!==0 ||
      v.creekRoom.members.size!==0 || !v.current() || rootedCreek(root,raw,'resume')!==v)
    throw Error('Native Creek WEST exact cold cut is unconfirmed');
  installedCreek.set(w,physical);
  return true;
}

const roomFor = (v: Root, side: Side) => side==='dawn' ? v.dawnRoom : v.creekRoom;
const worldFor = (v: Root, side: Side) => side==='dawn' ? v.dawnWorld : v.creekWorld;
function entryClear(p: Physical, except: DynamicBody|null): boolean {
  const {x,y,z}=DAWN_WEST_NATIVE_SITES[p.side].landing;
  if (!dryFoot(p,x,y,z)) return false;
  for (const b of p.bodies.values()) {
    if (b===except) continue;
    if (![b.x,b.y,b.z,b.radius].every(Number.isFinite) || b.radius<=0 ||
        Math.floor(b.x)===Math.floor(x)&&Math.floor(b.y)===Math.floor(y) ||
        Math.abs(b.z-z)<=Math.max(RADIUS_PLAYER,b.radius) && Math.hypot(b.x-x,b.y-y)<RADIUS_PLAYER+b.radius) return false;
  }
  return true;
}
function exactBody(p: Physical, owner: string, body: DynamicBody, x: number,y: number,z: number): boolean {
  const w=p.world, live=w.vitalsOf(owner), at=w.playerPosition(owner);
  return w.playerCount===1 && p.bodies.get(owner)===body && body.id===owner && body.x===x && body.y===y &&
    body.z===z && body.vz===0 && body.radius===RADIUS_PLAYER && body.state===BodyState.NORMAL &&
    body.carrying===null && body.carriedBy===null && !w.isPlayerAfk(owner) && w.bodyStateOf(owner)===BodyState.NORMAL &&
    !!at && at.x===x && at.y===y && at.z===z && !!live && live.downed===false && Number.isFinite(live.hp) && live.hp>0 &&
    dryFoot(p,x,y,z);
}

/** Read-only exact physical proof. An empty pad is not a join or authority.
 * After the real target staged member exists the separate staged witness
 * proves that exact body (and no overlap), retaining the real source until
 * the actor lane has independent positive commit and writer readback. */
export function pinDawnWestNativeCrossing(root: DawnWestRoundtripRoot, raw: SqlConnection, phase: Phase) {
  try {
    const v=readDawnWestRoundtripRoot(root,raw,phase);
    if (!v || (v.visit!==0 && v.visit!==1) || (phase!=='idle'&&phase!=='active') ||
        !v.current() || v.dawnRoom===v.creekRoom || v.dawnWorld===v.creekWorld ||
        v.dawnRoom.id===v.creekRoom.id || v.dawnRoom.ownerId!==v.ownerId || v.creekRoom.ownerId!==v.ownerId ||
        v.dawnRoom.worldSaveHost!==v.dawnWorld || v.creekRoom.worldSaveHost!==v.creekWorld ||
        v.dawnRoom.id!==v.dawnWorld.roomId || v.creekRoom.id!==v.creekWorld.roomId ||
        v.dawnRoom.db!==v.db || v.creekRoom.db!==v.db ||
        Object.getPrototypeOf(v.db)!==SqliteDb.prototype || SqliteDb.prototype.connection.call(v.db)!==raw ||
        !hasOriginalNodeSqliteAdapter(raw) || readOriginalNodeSqliteNativeTransactionActive(raw)!==(phase==='active')) return null;
    const from: Side=v.visit===0?'dawn':'creek', to=other(from),
      on=roomFor(v,from), off=roomFor(v,to), live=worldFor(v,from), target=worldFor(v,to);
    const sourceFrame=live.frame,targetFrame=target.frame, p=pinPhysical(live,from), q=pinPhysical(target,to),
      creek=installedCreek.get(v.creekWorld);
    if (!p || !q || !creek || !held(creek) || !frameNo(sourceFrame) || !frameNo(targetFrame) ||
        on.state.meta.tick!==sourceFrame || off.state.meta.tick!==targetFrame) return null;
    const pin=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(on,root,live);
    if (!pin?.current() || pin.frame!==sourceFrame || !hex(pin.bodyRef)) return null;
    const { body,bodyRef }=pin, { x,y,z }=body, landing=DAWN_WEST_NATIVE_SITES[to].landing;
    // This actual present body must be on the AUTHOR'S source tile, not merely
    // at a captured current position or on some other dry road. The rest of
    // the footprint may touch only complete positively read authored dry cells.
    const [sourceX,sourceY]=DAWN_WEST_NATIVE_SITES[from].foot;
    const sourcePad=():boolean=>Math.floor(body.x)===sourceX&&Math.floor(body.y)===sourceY&&
      dryRoad(p,sourceX,sourceY)&&dryFoot(p,body.x,body.y,body.z);
    if(!sourcePad())return null;
    const fixed=()=>v.current() && readDawnWestRoundtripRoot(root,raw,phase)===v &&
      live.frame===sourceFrame && target.frame===targetFrame &&
      on.state.meta.tick===sourceFrame && off.state.meta.tick===targetFrame &&
      on.members.size===1 && on.members.has(v.ownerId) && held(p) && held(q) &&
      pin.current() && sourcePad() && exactBody(p,v.ownerId,body,x,y,z);
    const current=():boolean=>{
      try{return fixed() && RoomRuntime.prototype.confirmsDawnWestRoundtripRoomAbsent.call(off,root,target) &&
        !q.bodies.has(v.ownerId) && entryClear(q,null) && fixed();}
      catch{return false;}
    };
    const staged=(targetBody:DynamicBody,targetBodyRef:string):boolean=>{
      try {
        if (!fixed() || !hex(targetBodyRef) || targetBody===body || targetBodyRef===bodyRef ||
            off.members.size!==1 || !off.members.has(v.ownerId)) return false;
        const landed=RoomRuntime.prototype.pinDawnWestRoundtripActor.call(off,root,target);
        return !!landed && landed.body===targetBody && landed.bodyRef===targetBodyRef &&
          landed.frame===targetFrame && landed.current() &&
          exactBody(q,v.ownerId,targetBody,landing.x,landing.y,landing.z) &&
          entryClear(q,targetBody) && landed.current() && fixed();
      } catch {return false;}
    };
    return current() ? Object.freeze({from,to,
      source:Object.freeze({roomId:on.id,frame:sourceFrame,bodyRef,body}),
      target:Object.freeze({roomId:off.id,frame:targetFrame,...landing}), current,staged}) : null;
  } catch {return null;}
}
