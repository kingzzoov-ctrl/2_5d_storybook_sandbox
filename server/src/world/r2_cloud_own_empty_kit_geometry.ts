/** Actual fixed native geometry for the new one-owner Cloud local practice.
 * No transport, public/fixed progress, new fixture or terrain mutation after
 * fresh install. The ordinary World/Room bootstrap does not import this leaf. */
import { BaseFluid, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import {
  readOriginalCloudOwnEmptyKitFile, readOriginalCloudOwnEmptyKitWorldRoot,
  type OriginalCloudOwnEmptyKitFile,
} from '../db/r2_original_cloud_empty_kit_private_file.ts';
import {
  pinOriginalCloudOwnEmptyKitActor, type OriginalCloudOwnEmptyKitHandle,
} from '../net/r2_original_cloud_empty_kit_private_actor.ts';
import type { RoomRuntime } from '../net/room.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { CHUNK_W, Chunk, encodeRoofRle } from './chunk.ts';
import { FluidField, packFluidAmounts } from './fluid.ts';
import { WorldGrid } from './grid.ts';
import {
  CLOUD_OWN_EMPTY_KIT_CHAPTER, CLOUD_OWN_EMPTY_KIT_LANDING, CLOUD_OWN_EMPTY_KIT_SITES,
  CLOUD_OWN_WORLD_FALLBACK_BIOME, CLOUD_OWN_WORLD_LOCAL_BIOME, CLOUD_OWN_WORLD_PAGE_AXIS,
  CLOUD_OWN_WORLD_PAGES, CLOUD_OWN_WORLD_SEED, CLOUD_OWN_WORLD_SIDE, CLOUD_OWN_WORLD_HEIGHT,
  isOriginalCloudOwnEmptyKitRoomId, isOriginalCloudOwnEmptyKitSite,
  originalCloudOwnEmptyKitLayout, originalCloudOwnEmptyKitLogicalCell, originalCloudOwnEmptyKitWithinStation,
  type CloudOwnEmptyKitFoot, type CloudOwnEmptyKitSite, type CloudOwnEmptyKitSiteMarker,
} from './r2_cloud_own_empty_kit_layout.ts';
import { cloudOwnEmptyKitDryFoot, originalCloudOwnEmptyKitNativeWord } from './r2_cloud_own_empty_kit_footing.ts';

const SIDE = CLOUD_OWN_WORLD_SIDE, AXIS = CLOUD_OWN_WORLD_PAGE_AXIS, PAGES = CLOUD_OWN_WORLD_PAGES;
const CELLS = CHUNK_W * CHUNK_W, FULL = SIDE * SIDE;
const u32 = (n: number) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff && !Object.is(n, -0);
const worlds = new WeakMap<WorldSim, string>();

export function createOriginalCloudOwnEmptyKitWorld(roomId: string): WorldSim {
  if (!isOriginalCloudOwnEmptyKitRoomId(roomId) || CHUNK_W !== 16)
    throw Error('Invalid selected original Cloud geometry carrier');
  // The old isolated exercise creates no transport/cargo/wiring/weather and
  // never advances fluid. This file still uses a true native movement clock.
  originalCloudOwnEmptyKitLayout();
  const world = new WorldSim({
    roomId, sizeCells: SIDE, seed: CLOUD_OWN_WORLD_SEED, biome: CLOUD_OWN_WORLD_FALLBACK_BIOME,
    collision: true, mobs: false, wiring: false, camps: [], altars: [], archiveSink: null,
    regionAt: (x, y) => originalCloudOwnEmptyKitLogicalCell(x, y) ? CLOUD_OWN_EMPTY_KIT_CHAPTER : null,
    biomeAt: (x, y) => originalCloudOwnEmptyKitLogicalCell(x, y) ? CLOUD_OWN_WORLD_LOCAL_BIOME : null,
    allowFluidAdvance: () => false,
  });
  worlds.set(world, roomId);
  return world;
}

export function isOriginalCloudOwnEmptyKitWorld(world: WorldSim): boolean {
  if (!world || !worlds.has(world) || Object.getPrototypeOf(world) !== WorldSim.prototype ||
      worlds.get(world) !== world.roomId || world.worldSeed !== CLOUD_OWN_WORLD_SEED ||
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
    world.biomeOfCell(6, 14) === CLOUD_OWN_WORLD_LOCAL_BIOME &&
    world.biomeOfCell(6, CLOUD_OWN_WORLD_HEIGHT) === CLOUD_OWN_WORLD_FALLBACK_BIOME;
}

type Phase = 'idle' | 'active';
type WorldSetup = 'install' | 'resume';
type PagePin = Readonly<{ cx: number; cy: number; version: number; chunk: Chunk;
  cells: Uint32Array; roofs: Uint16Array }>;
type Source = Readonly<{ grid: WorldGrid; fluid: FluidField; physics: PhysicsWorld; pages: readonly PagePin[];
  fixtures: Readonly<Record<CloudOwnEmptyKitSite, () => boolean>> }>;
export type CloudOwnEmptyKitPageImage = Readonly<{
  cx: number; cy: number; version: number; blob: Uint8Array; roofs: Uint8Array;
}>;
export type CloudOwnEmptyKitTerrainImage = Readonly<{
  frame: number;
  current(): boolean;
  readBytes(): Readonly<{ pages: readonly CloudOwnEmptyKitPageImage[]; fluid: Uint8Array }> | null;
}>;
const siteBrand: unique symbol = Symbol('actual same Cloud actor and original route-side fixture');
export type CloudOwnEmptyKitSiteProof = Readonly<{
  [siteBrand]: true;
  site: CloudOwnEmptyKitSite;
  actorId: string;
  frame: number;
  roomTick: number;
  foot: CloudOwnEmptyKitFoot;
  marker: CloudOwnEmptyKitSiteMarker;
  current(): boolean;
}>;

const bindings = new WeakMap<OriginalCloudOwnEmptyKitFile, Readonly<{
  room: RoomRuntime; world: WorldSim; geometry: OriginalCloudOwnEmptyKitGeometry;
}>>();
export type OriginalCloudOwnEmptyKitGeometry = ReturnType<typeof makeGeometry>;

export function readOriginalCloudOwnEmptyKitGeometry(file: OriginalCloudOwnEmptyKitFile, room: RoomRuntime,
    world: WorldSim): OriginalCloudOwnEmptyKitGeometry | null {
  const found = bindings.get(file);
  return found && found.room === room && found.world === world ? found.geometry : null;
}
export function bindOriginalCloudOwnEmptyKitGeometry(file: OriginalCloudOwnEmptyKitFile, room: RoomRuntime,
    world: WorldSim): OriginalCloudOwnEmptyKitGeometry {
  const found = readOriginalCloudOwnEmptyKitGeometry(file, room, world);
  if (found) return found;
  const f = readOriginalCloudOwnEmptyKitFile(file);
  if (!f || bindings.has(file) || !f.ownsRoom(room, world) || room.worldSaveHost !== world ||
      room.id !== f.roomId || room.ownerId !== f.ownerId || room.db !== f.db ||
      !isOriginalCloudOwnEmptyKitWorld(world)) throw Error('Wrong native Cloud geometry carrier');
  const geometry = makeGeometry(file, room, world);
  bindings.set(file, Object.freeze({ room, world, geometry }));
  return geometry;
}

function makeGeometry(file: OriginalCloudOwnEmptyKitFile, room: RoomRuntime, world: WorldSim) {
  const layout = originalCloudOwnEmptyKitLayout();
  let source: Source | null = null, installing = false;
  const sites = new WeakMap<CloudOwnEmptyKitSiteProof,
    Readonly<{ handle: OriginalCloudOwnEmptyKitHandle; phase: Phase }>>();

  function physical(phase: Phase) {
    const f = readOriginalCloudOwnEmptyKitFile(file);
    return !!f && f.ownsRoom(room, world) && isOriginalCloudOwnEmptyKitWorld(world) &&
      room.worldSaveHost === world && room.id === f.roomId && room.ownerId === f.ownerId && room.db === f.db &&
      (f.current(phase) || f.installingRoomCurrent(room, world, phase) || f.coldCurrent(phase));
  }

  function rootOf(root: object, use: WorldSetup) {
    const f = readOriginalCloudOwnEmptyKitFile(file);
    const r = f && physical('active') ? readOriginalCloudOwnEmptyKitWorldRoot(root, use, world, f.raw) : null;
    return r && r.file === file && r.room === room && r.world === world ? r : null;
  }

  function chunkAt(cx: number, cy: number): Chunk | null {
    const c = world.grid.getChunk(cx, cy);
    return c && Object.getPrototypeOf(c) === Chunk.prototype && c.cx === cx && c.cy === cy &&
      c.get === Chunk.prototype.get && c.watchObject === Chunk.prototype.watchObject &&
      c.serialize === Chunk.prototype.serialize && c.cells instanceof Uint32Array && c.roofs instanceof Uint16Array &&
      c.cells.length === CELLS && c.roofs.length === CELLS && u32(c.version) ? c : null;
  }

  function held(p: Source): boolean {
    return world.grid === p.grid && world.fluid === p.fluid && world.physics === p.physics &&
      p.grid.chunks.size === PAGES && p.pages.every(({ cx, cy, chunk, cells, roofs, version }) => {
        const c = chunkAt(cx, cy);
        return !!c && c === chunk && c.cells === cells && c.roofs === roofs && c.version === version;
      }) && p.fixtures.windDock() && p.fixtures.leeDock() && p.fixtures.returnBay();
  }

  function allOriginal(p: Source): boolean {
    return held(p) && p.pages.every(page => {
      const left = page.cx * CHUNK_W, top = page.cy * CHUNK_W;
      for (let j = 0; j < CELLS; j += 1) {
        const x = left + j % CHUNK_W, y = top + Math.floor(j / CHUNK_W);
        const word = originalCloudOwnEmptyKitNativeWord(world, x, y);
        if (word === null || page.cells[j] !== word || page.roofs[j] !== 0) return false;
      }
      return true;
    }) && held(p);
  }

  // One warm physical birth per genuine selected World. Its original three
  // watcher identities and native page generations remain fixed until close.
  // Fresh and cold pages need not have the same in-memory version number.
  function lockSource(): Source | null {
    if (source || world.grid.chunks.size !== PAGES) return null;
    const pages: PagePin[] = [];
    for (let cy = 0; cy < AXIS; cy += 1) {
      for (let cx = 0; cx < AXIS; cx += 1) {
        const chunk = chunkAt(cx, cy);
        if (!chunk) return null;
        pages.push(Object.freeze({ cx, cy, version: chunk.version, chunk, cells: chunk.cells, roofs: chunk.roofs }));
      }
    }
    function watch(site: CloudOwnEmptyKitSite) {
      const { at: [x, y], obj } = CLOUD_OWN_EMPTY_KIT_SITES[site];
      const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W), chunk = chunkAt(cx, cy);
      const word = originalCloudOwnEmptyKitNativeWord(world, x, y);
      return chunk && word !== null && unpackTile(word).obj === obj
        ? chunk.watchObject(x - cx * CHUNK_W, y - cy * CHUNK_W, obj) : null;
    }
    const windDock = watch('windDock'), leeDock = watch('leeDock'), returnBay = watch('returnBay');
    if (!windDock || !leeDock || !returnBay) return null;
    const p = Object.freeze({ grid: world.grid, fluid: world.fluid, physics: world.physics,
      pages: Object.freeze(pages), fixtures: Object.freeze({ windDock, leeDock, returnBay }) });
    if (!allOriginal(p)) return null;
    source = p;
    return p;
  }

  function captureTerrain(phase: Phase): CloudOwnEmptyKitTerrainImage | null {
    try {
      const p = source, frame = world.frame;
      const current = () => {
        try { return !!p && source === p && world.frame === frame && physical(phase) && allOriginal(p); }
        catch { return false; }
      };
      if (!p || !current()) return null;
      return Object.freeze({
        frame, current,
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
    if (!r || installing || source || r.frame !== 0 || r.tick !== 0 || world.frame !== 0 || !emptySeat() ||
        world.grid.chunks.size !== 0 || world.fluid.base.some(v => v !== BaseFluid.VOID) ||
        world.fluid.amount.some(v => v !== 0) || world.fluid.elev.some(v => v !== 0) ||
        world.fluid.solid.some(v => v !== 0)) return false;
    installing = true;
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        const word = layout.packedAt(x, y);
        if (word === null) throw Error('Original Cloud full engine image is incomplete');
        WorldSim.prototype.setCell.call(world, x, y, unpackTile(word));
      }
    }
    // Do not assign the packed GRASS/ROCK base to the independent old FLV
    // field. WorldSim.setCell has projected precisely the old elev and solid.
    if (!lockSource() || !emptySeat() || !dryAt(...landingPoint()) ||
        rootOf(root, 'install') !== r || !captureTerrain('active')) throw Error('Original Cloud fresh terrain is uncertain');
    return true;
  }

  function landingPoint(): CloudOwnEmptyKitFoot {
    const { x, y, z } = CLOUD_OWN_EMPTY_KIT_LANDING;
    return [x, y, z];
  }

  /** Accept physical identity once the genuine original cold restore has
   * materialized. Terrain alone supplies the sealed before/after V5 checks;
   * this method neither restores nor publishes the file or any body. */
  function acceptRestoredInOwnerRoot(root: object): boolean {
    const r = rootOf(root, 'resume');
    if (!r || installing || source || r.frame !== world.frame || r.tick !== r.frame || !emptySeat()) return false;
    if (!lockSource() || !emptySeat() || rootOf(root, 'resume') !== r ||
        !captureTerrain('active') || !dryAt(...landingPoint()))
      throw Error('Original Cloud restored geometry identity is uncertain');
    return true;
  }

  function dryAt(x: number, y: number, z: number, radius: number = RADIUS_PLAYER): boolean {
    try {
      const p = source;
      return !!p && isOriginalCloudOwnEmptyKitWorld(world) && held(p) &&
        cloudOwnEmptyKitDryFoot(world, x, y, z, radius) && source === p && held(p);
    } catch { return false; }
  }

  function pinSite(handle: OriginalCloudOwnEmptyKitHandle, site: CloudOwnEmptyKitSite,
      phase: Phase): CloudOwnEmptyKitSiteProof | null {
    try {
      const p = source, f = readOriginalCloudOwnEmptyKitFile(file);
      if (!p || !f || !isOriginalCloudOwnEmptyKitSite(site) || !physical(phase) || !held(p)) return null;
      const owner = pinOriginalCloudOwnEmptyKitActor(handle, file, room, world);
      if (!owner || owner.ownerId !== f.ownerId || owner.frame !== world.frame ||
          owner.roomTick !== owner.frame || owner.roomTick !== room.state.meta.tick) return null;
      const { ownerId: actorId, frame, roomTick, body } = owner;
      const { x, y, z, radius } = body, { at: [mx, my], obj } = CLOUD_OWN_EMPTY_KIT_SITES[site];
      if (z !== 0 || radius !== RADIUS_PLAYER) return null;
      const markerWord = originalCloudOwnEmptyKitNativeWord(world, mx, my);
      if (markerWord === null || unpackTile(markerWord).obj !== obj) return null;
      const marker: CloudOwnEmptyKitSiteMarker = Object.freeze([mx, my, markerWord, 0] as const);
      const foot: CloudOwnEmptyKitFoot = Object.freeze([x, y, 0] as const);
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
          if (!pos || pos.x !== x || pos.y !== y || pos.z !== 0 || !vitals || vitals.downed ||
              !Number.isFinite(vitals.hp) || vitals.hp <= 0) return false;
          return p.fixtures[site]() && originalCloudOwnEmptyKitNativeWord(world, mx, my) === markerWord &&
            originalCloudOwnEmptyKitWithinStation(site, x, y, (cx, cy) => originalCloudOwnEmptyKitNativeWord(world, cx, cy)) &&
            source === p && held(p) && owner.current(phase);
        } catch { return false; }
      };
      if (!current()) return null;
      const proof: CloudOwnEmptyKitSiteProof = Object.freeze({
        [siteBrand]: true as const, site, actorId, frame, roomTick, foot, marker, current,
      });
      sites.set(proof, Object.freeze({ handle, phase }));
      return proof;
    } catch { return null; }
  }

  function isCurrentSiteProof(handle: OriginalCloudOwnEmptyKitHandle,
      proof: CloudOwnEmptyKitSiteProof, phase: Phase): boolean {
    const stored = sites.get(proof);
    return !!stored && stored.handle === handle && stored.phase === phase && proof.current();
  }

  return Object.freeze({ captureTerrain, installFreshInOwnerRoot, acceptRestoredInOwnerRoot, dryAt, pinSite, isCurrentSiteProof });
}
