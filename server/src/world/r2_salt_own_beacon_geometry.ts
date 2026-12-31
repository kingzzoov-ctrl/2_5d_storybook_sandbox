/** One independently selected owner-local Salt two-tower world. The old
 * author rehearsal and the separate T3/T4 joint world are not carriers for
 * this edition. Geometry is physical evidence, not story or file authority. */
import { BaseFluid, Elevation, faceDir, unpackTile } from '../../../shared/types/tile.ts';
import { BodyState, RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { isSolidObj } from '../../../shared/world/passable.ts';
import { readOriginalSaltOwnBeaconFile, ownsOriginalSaltOwnBeaconWorldRoot, readOriginalSaltOwnBeaconWorldRoot,
  type OriginalSaltOwnBeaconFile } from '../db/r2_original_salt_beacon_private_file.ts';
import { pinOriginalSaltOwnBeaconActor, type OriginalSaltOwnBeaconHandle }
  from '../net/r2_original_salt_beacon_private_actor.ts';
import type { RoomRuntime } from '../net/room.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { WorldSim } from '../sim/world_sim.ts';
import { SALT_BEACON_STORY_SITES, SALT_STORY_DIAL, SALT_STORY_WATER }
  from './chapters/salt_tide_beacon_story_scene.ts';
import { SALT_TIDE_CHAPTER, SALT_TIDE_SITES, type SaltTideCell } from './chapters/salt_tide_strait_scene.ts';
import { Chunk, CHUNK_W, EMPTY_TILE, encodeRoofRle } from './chunk.ts';
import { FluidField, FluidKind, packFluidAmounts } from './fluid.ts';
import { WorldGrid } from './grid.ts';
import { losBlocked } from './vision.ts';
import {
  SALT_OWN_WORLD_SIDE, SALT_OWN_WORLD_SEED, SALT_OWN_WORLD_PAGE_AXIS, SALT_OWN_WORLD_PAGES,
  SALT_OWN_WORLD_FALLBACK_BIOME, SALT_OWN_PADDING_WORD, SALT_OWN_DIAL_CUTS, SALT_OWN_BEACON_DIALS,
  originalSaltOwnBeaconLayout, originalSaltOwnBeaconLogicalCell as logical, saltOwnBeaconPairIndex,
  type SaltOwnBeaconPair,
} from './r2_salt_own_beacon_layout.ts';
export {
  SALT_OWN_WORLD_SIDE, SALT_OWN_WORLD_HEIGHT, SALT_OWN_WORLD_SEED, SALT_OWN_WORLD_PAGE_AXIS, SALT_OWN_WORLD_PAGES,
  SALT_OWN_WORLD_FALLBACK_BIOME, SALT_OWN_DIAL_CUTS, SALT_OWN_BEACON_DIALS,
  originalSaltOwnBeaconLayout, saltOwnBeaconPairIndex, type SaltOwnBeaconPair,
} from './r2_salt_own_beacon_layout.ts';

const SIDE = SALT_OWN_WORLD_SIDE, AXIS = SALT_OWN_WORLD_PAGE_AXIS, PAGES = SALT_OWN_WORLD_PAGES;
const CELLS = CHUNK_W * CHUNK_W, FULL = SIDE * SIDE;
const roomIdPattern = /^r2:salt-beacon-own:[A-Za-z0-9._-]{1,88}$/;
const whole = (v: number) => Number.isSafeInteger(v) && v >= 0 && !Object.is(v, -0);
const limit = 0xffffffff;
const two = (a: number, b: number) => Object.freeze([a, b] as const);
const four = (a: number, b: number, c: number, d: number) => Object.freeze([a, b, c, d] as const);
const equalPair = (a: readonly [number, number], b: readonly [number, number]) => a[0] === b[0] && a[1] === b[1];
const onPoint = (x: number, y: number, p: SaltTideCell) => x === p[0] && y === p[1];
const { head, island, unused } = SALT_OWN_BEACON_DIALS;
const basinPoint = SALT_STORY_WATER.at;

const worlds = new WeakMap<WorldSim, string>();
/** Server-only birth for this new file selection. A world born here has no
 * room membership or ability to open an actual file by itself. */
export function createOriginalSaltOwnBeaconWorld(roomId: string): WorldSim {
  if (typeof roomId !== 'string' || roomIdPattern.exec(roomId)?.[0] !== roomId)
    throw Error('Invalid selected original Salt room');
  if (CHUNK_W !== 16 || EMPTY_TILE !== SALT_OWN_PADDING_WORD)
    throw Error('Changed native original Salt backing cell format');
  const world = new WorldSim({
    roomId, sizeCells: SIDE, seed: SALT_OWN_WORLD_SEED, collision: true, mobs: false, wiring: false,
    camps: [], altars: [], archiveSink: null, biome: SALT_OWN_WORLD_FALLBACK_BIOME,
    regionAt: (x, y) => logical(x, y) ? SALT_TIDE_CHAPTER : null,
    biomeAt: (x, y) => logical(x, y) ? 'OASIS' : null,
    // Original one closed standing basin, not a new tide simulation.
    allowFluidAdvance: () => false,
  });
  worlds.set(world, roomId);
  return world;
}
export function isOriginalSaltOwnBeaconWorld(world: WorldSim): boolean {
  if (!world || !worlds.has(world) || Object.getPrototypeOf(world) !== WorldSim.prototype ||
      worlds.get(world) !== world.roomId || world.worldSeed !== SALT_OWN_WORLD_SEED || world.sizeCells !== SIDE ||
      world.terrainCollision !== true || !whole(world.frame) ||
      world.setCell !== WorldSim.prototype.setCell || world.playerPosition !== WorldSim.prototype.playerPosition ||
      world.vitalsOf !== WorldSim.prototype.vitalsOf || world.bodyStateOf !== WorldSim.prototype.bodyStateOf ||
      world.biomeOfCell !== WorldSim.prototype.biomeOfCell) return false;
  const { grid, fluid, physics } = world;
  return Object.getPrototypeOf(grid) === WorldGrid.prototype && grid.getChunk === WorldGrid.prototype.getChunk &&
    grid.cellAt === WorldGrid.prototype.cellAt && grid.roofAt === WorldGrid.prototype.roofAt &&
    grid.isSolidAt === WorldGrid.prototype.isSolidAt && grid.poweredAt === WorldGrid.prototype.poweredAt &&
    Object.getPrototypeOf(fluid) === FluidField.prototype && fluid.index === FluidField.prototype.index &&
    fluid.amountAt === FluidField.prototype.amountAt && fluid.kindAt === FluidField.prototype.kindAt &&
    fluid.setCell === FluidField.prototype.setCell && fluid.width === SIDE && fluid.height === SIDE &&
    fluid.amount.length === FULL && fluid.base.length === FULL && fluid.elev.length === FULL &&
    fluid.solid.length === FULL &&
    Object.getPrototypeOf(physics) === PhysicsWorld.prototype && physics.isBlockedAt === PhysicsWorld.prototype.isBlockedAt &&
    physics.groundZAt === PhysicsWorld.prototype.groundZAt &&
    world.biomeOfCell(10, 35) === 'OASIS' && world.biomeOfCell(10, 73) === SALT_OWN_WORLD_FALLBACK_BIOME;
}

type Phase = 'idle' | 'active';
type Use = 'install' | 'capture' | 'resume' | 'turn';
type MarkerDef = Readonly<{ at: SaltTideCell; obj: number }>;
const fixture = (at: SaltTideCell, obj: number): MarkerDef => Object.freeze({ at, obj });
const stations = Object.freeze({
  post: Object.freeze({ markers: [SALT_TIDE_SITES.notice], reach: 2.35 }),
  'closed-basin': Object.freeze({ markers: [SALT_TIDE_SITES.gauge], reach: 2.35 }),
  'dry-high-bank': Object.freeze({ markers: [SALT_TIDE_SITES.highBank], reach: 2.35 }),
  'headland-work': Object.freeze({ markers: [SALT_TIDE_SITES.headland, fixture(head, SALT_STORY_DIAL)], reach: 2.35 }),
  'island-work': Object.freeze({ markers: [SALT_TIDE_SITES.island, fixture(island, SALT_STORY_DIAL)], reach: 2.35 }),
  'outbound-original': Object.freeze({ markers: [fixture(SALT_BEACON_STORY_SITES.outboundArchive, 516)], reach: 1.7 }),
  'island-original': Object.freeze({ markers: [fixture(SALT_BEACON_STORY_SITES.islandArchive, 516)], reach: 1.7 }),
} as const);
export type SaltOwnBeaconSite = keyof typeof stations;
export type SaltOwnBeaconSiteMarker = readonly [x: number, y: number, packedWord: number, roof: number];
const siteBrand: unique symbol = Symbol('genuine selected Salt original station observation');
export type SaltOwnBeaconSiteProof = Readonly<{
  [siteBrand]: true;
  site: SaltOwnBeaconSite;
  actorId: string;
  frame: number;
  roomTick: number;
  foot: readonly [x: number, y: number, z: number];
  markers: readonly SaltOwnBeaconSiteMarker[];
  basin: readonly [x: 41, y: 46, word: number, amount: 480] | null;
  current(): boolean;
}>;
const turns = Object.freeze({
  'send-ring': Object.freeze({ i: 0, target: head, site: 'headland-work', next: 1, wire: 'send-ring-out' }),
  'receive-ring': Object.freeze({ i: 1, target: island, site: 'island-work', next: 1, wire: 'receive-island-ring' }),
  'reply-triangle': Object.freeze({ i: 2, target: island, site: 'island-work', next: 2, wire: 'send-triangle-back' }),
  'check-reply': Object.freeze({ i: 3, target: head, site: 'headland-work', next: 3, wire: 'check-headland-reply' }),
} as const);
export type SaltOwnBeaconTurn = keyof typeof turns;
export type SaltOwnBeaconPageImage = Readonly<{
  cx: number; cy: number; version: number; blob: Uint8Array; roofs: Uint8Array;
}>;
type PagePin = Readonly<{ cx: number; cy: number; version: number; chunk: Chunk;
  cells: Uint32Array; roofs: Uint16Array }>;
export type SaltOwnBeaconTerrainImage = Readonly<{
  frame: number;
  pair: SaltOwnBeaconPair;
  words: readonly [number, number];
  other4: readonly [number, number, number, number];
  current(): boolean;
  // Copies only, never the world's writable native backing arrays.
  readBytes(): Readonly<{ pages: readonly SaltOwnBeaconPageImage[]; fluid: Uint8Array }> | null;
}>;
const bindings = new WeakMap<OriginalSaltOwnBeaconFile, Readonly<{
  room: RoomRuntime; world: WorldSim; geometry: OriginalSaltOwnBeaconGeometry;
}>>();
export type OriginalSaltOwnBeaconGeometry = ReturnType<typeof makeGeometry>;
export function readOriginalSaltOwnBeaconGeometry(file: OriginalSaltOwnBeaconFile, room: RoomRuntime,
    world: WorldSim): OriginalSaltOwnBeaconGeometry | null {
  const found = bindings.get(file);
  return found && found.room === room && found.world === world ? found.geometry : null;
}
export function bindOriginalSaltOwnBeaconGeometry(file: OriginalSaltOwnBeaconFile, room: RoomRuntime,
    world: WorldSim): OriginalSaltOwnBeaconGeometry {
  const existing = readOriginalSaltOwnBeaconGeometry(file, room, world);
  if (existing) return existing;
  const f = readOriginalSaltOwnBeaconFile(file);
  if (!f || bindings.has(file) || !f.ownsRoom(room, world) || room.worldSaveHost !== world ||
      room.id !== f.roomId || room.ownerId !== f.ownerId || room.db !== f.db ||
      !isOriginalSaltOwnBeaconWorld(world)) throw Error('Wrong native Salt geometry carrier');
  const geometry = makeGeometry(file, room, world);
  bindings.set(file, Object.freeze({ room, world, geometry }));
  return geometry;
}

function makeGeometry(file: OriginalSaltOwnBeaconFile, room: RoomRuntime, world: WorldSim) {
  const layout = originalSaltOwnBeaconLayout();
  type SitePin = Readonly<{ h: OriginalSaltOwnBeaconHandle; phase: Phase; epoch: string;
    body: NonNullable<ReturnType<typeof pinOriginalSaltOwnBeaconActor>>['body']; stable(): boolean }>;
  const sitePins = new WeakMap<SaltOwnBeaconSiteProof, SitePin>();
  let installingStarted = false;
  function physical(phase: Phase) {
    const f = readOriginalSaltOwnBeaconFile(file);
    return !!f && f.ownsRoom(room, world) && isOriginalSaltOwnBeaconWorld(world) && room.worldSaveHost === world &&
      room.id === f.roomId && room.ownerId === f.ownerId && room.db === f.db &&
      (f.current(phase) || f.installingRoomCurrent(room, world, phase) || f.coldCurrent(phase));
  }
  function rootCurrent(root: object, use: Use) {
    const f = readOriginalSaltOwnBeaconFile(file);
    return !!f && physical('active') && ownsOriginalSaltOwnBeaconWorldRoot(root, use, world, f.raw);
  }
  function chunkAt(cx: number, cy: number): Chunk | null {
    const c = world.grid.getChunk(cx, cy);
    return c && Object.getPrototypeOf(c) === Chunk.prototype && c.cx === cx && c.cy === cy &&
      c.get === Chunk.prototype.get && c.watchObject === Chunk.prototype.watchObject &&
      c.serialize === Chunk.prototype.serialize && c.cells instanceof Uint32Array &&
      c.roofs instanceof Uint16Array && c.cells.length === CELLS && c.roofs.length === CELLS &&
      whole(c.version) && c.version <= limit ? c : null;
  }
  function locate(x: number, y: number) {
    const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W), c = chunkAt(cx, cy);
    if (!c) return null;
    const lx = x - cx * CHUNK_W, ly = y - cy * CHUNK_W, i = ly * CHUNK_W + lx;
    const word = c.cells[i], roof = c.roofs[i];
    if (word === undefined || roof === undefined || world.grid.cellAt(x, y) !== word ||
        world.grid.roofAt(x, y) !== roof) return null;
    return { c, lx, ly, word, roof, version: c.version };
  }
  function dialWords() {
    const h = locate(...head), i = locate(...island);
    if (!h || !i) return null;
    const pair = two(faceDir(h.word), faceDir(i.word));
    if (saltOwnBeaconPairIndex(pair) < 0 ||
        h.word !== layout.packedAt(...head, pair) || i.word !== layout.packedAt(...island, pair)) return null;
    return { pair, words: two(h.word, i.word) };
  }
  function fluidExact(x: number, y: number, word: number) {
    const f = unpackTile(word), wet = onPoint(x, y, basinPoint);
    const { fluid, grid } = world;
    const i = fluid.index(x, y), solid = f.obj >= 351 && f.obj <= 371;
    // The old source only projects elev/solid on all authored cells. Only
    // the original known basin ever puts a non-VOID kind into FluidField.
    return fluid.base[i] === (wet ? BaseFluid.SHALLOW_WATER : BaseFluid.VOID) &&
      fluid.elev[i] === f.elev && fluid.solid[i] === Number(solid) && grid.isSolidAt(x, y) === solid &&
      fluid.amount[i] === (wet ? SALT_STORY_WATER.amount : 0) &&
      fluid.kindAt(x, y) === (wet ? FluidKind.WATER : FluidKind.NONE) && !grid.poweredAt(x, y);
  }
  function exact(x: number, y: number, pair: SaltOwnBeaconPair) {
    if (!logical(x, y)) return null;
    const actual = locate(x, y);
    if (!actual || actual.roof !== 0 || actual.word !== layout.packedAt(x, y, pair) ||
        !fluidExact(x, y, actual.word)) return null;
    return actual;
  }
  function dry(x: number, y: number, word: number) {
    const f = unpackTile(word);
    return f.elev === Elevation.GROUND && f.base === BaseFluid.GRASS && f.floor === 2 && world.fluid.amountAt(x, y) === 0;
  }

  function captureBundle(phase: Phase) {
    try {
      if (!physical(phase) || world.grid.chunks.size !== PAGES) return null;
      const { grid, fluid, physics, frame } = world;
      const dials = dialWords();
      if (!dials) return null;
      const { pair, words } = dials;
      const pages: PagePin[] = [];
      for (let cy = 0; cy < AXIS; cy += 1) {
        for (let cx = 0; cx < AXIS; cx += 1) {
          const chunk = chunkAt(cx, cy);
          if (!chunk) return null;
          pages.push({ cx, cy, version: chunk.version, chunk, cells: chunk.cells, roofs: chunk.roofs });
        }
      }
      function current() {
        try {
          if (!physical(phase) || world.grid !== grid || world.fluid !== fluid || world.physics !== physics ||
              world.frame !== frame || grid.chunks.size !== PAGES) return false;
          for (const p of pages) {
            const c = chunkAt(p.cx, p.cy);
            if (!c || c !== p.chunk || c.cells !== p.cells || c.roofs !== p.roofs || c.version !== p.version) return false;
            for (let j = 0; j < CELLS; j += 1) {
              const x = p.cx * CHUNK_W + j % CHUNK_W, y = p.cy * CHUNK_W + Math.floor(j / CHUNK_W);
              const word = c.cells[j]!;
              if (word !== layout.packedAt(x, y, pair) || c.roofs[j] !== 0 ||
                  (x < SIDE && y < SIDE && !fluidExact(x, y, word))) return false;
            }
          }
          return true;
        } catch { return false; }
      }
      if (!current()) return null;
      const other4 = four(grid.cellAt(...unused[0]), grid.cellAt(...unused[1]),
        grid.cellAt(...unused[2]), grid.cellAt(...unused[3]));
      const image: SaltOwnBeaconTerrainImage = Object.freeze({
        frame, pair, words, other4, current,
        readBytes() {
          if (!current()) return null;
          const copies = pages.map(p => Object.freeze({ cx: p.cx, cy: p.cy, version: p.version,
            blob: p.chunk.serialize(), roofs: encodeRoofRle(p.roofs) }));
          const fluidBytes = packFluidAmounts(fluid);
          return current() ? Object.freeze({ pages: Object.freeze(copies), fluid: fluidBytes }) : null;
        },
      });
      return { image, grid, fluid, physics, pages };
    } catch { return null; }
  }
  function captureTerrain(phase: Phase): SaltOwnBeaconTerrainImage | null {
    return captureBundle(phase)?.image ?? null;
  }
  function installFreshInOwnerRoot(root: object): boolean {
    if (installingStarted || !rootCurrent(root, 'install') || world.frame !== 0 ||
        room.members.size !== 0 || world.playerCount !== 0 || world.physics.bodies.size !== 0 || world.grid.chunks.size !== 0 ||
        world.fluid.base.some(n => n !== 0) || world.fluid.amount.some(n => n !== 0) ||
        world.fluid.elev.some(n => n !== 0) || world.fluid.solid.some(n => n !== 0)) return false;
    installingStarted = true;
    for (let y = 0; y < SIDE; y += 1) {
      for (let x = 0; x < SIDE; x += 1) {
        WorldSim.prototype.setCell.call(world, x, y, unpackTile(layout.baselineAt(x, y)!));
      }
    }
    world.fluid.setCell(...basinPoint, { base: BaseFluid.SHALLOW_WATER, amount: SALT_STORY_WATER.amount });
    const after = captureTerrain('active');
    if (!after || saltOwnBeaconPairIndex(after.pair) !== 0 || !rootCurrent(root, 'install'))
      throw Error('Original Salt fresh terrain was not established exactly');
    return true;
  }

  function pinSite(h: OriginalSaltOwnBeaconHandle, site: SaltOwnBeaconSite, phase: Phase): SaltOwnBeaconSiteProof | null {
    try {
      if (!Object.hasOwn(stations, site) || !physical(phase) || world.grid.chunks.size !== PAGES) return null;
      const f = readOriginalSaltOwnBeaconFile(file);
      const owner = pinOriginalSaltOwnBeaconActor(h, file, room, world);
      const dial = dialWords();
      if (!owner || !f || !dial || owner.ownerId !== f.ownerId || owner.frame !== world.frame) return null;
      const { ownerId: actorId, frame, roomTick, body } = owner;
      const { x, y, z, radius } = body, { grid, fluid, physics } = world;
      const definition = stations[site], { pair } = dial, px = Math.floor(x), py = Math.floor(y);
      if (![x, y, z, radius].every(Number.isFinite) || z !== 0 || radius !== RADIUS_PLAYER) return null;
      const source = definition.markers.map(m => {
        const [mx, my] = m.at, found = exact(mx, my, pair);
        if (!found || !dry(mx, my, found.word) || unpackTile(found.word).obj !== m.obj) return null;
        return { def: m, ...found, watch: found.c.watchObject(found.lx, found.ly, m.obj) };
      });
      if (source.some(m => m === null)) return null;
      const basin = site === 'closed-basin' ? exact(...basinPoint, pair) : null;
      if (site === 'closed-basin' && (!basin || fluid.kindAt(...basinPoint) !== FluidKind.WATER ||
          fluid.amountAt(...basinPoint) !== 480)) return null;
      const bodyStill = () => {
        if (!physical(phase) || !owner.current(phase) || world.grid !== grid || world.fluid !== fluid ||
            world.physics !== physics || world.frame !== frame || world.playerCount !== 1 ||
            physics.bodies.size !== 1 || physics.bodies.get(actorId) !== body ||
            body.x !== x || body.y !== y || body.z !== z || body.id !== actorId || body.radius !== radius ||
            body.vz !== 0 || body.state !== BodyState.NORMAL || body.carriedBy !== null || body.carrying !== null ||
            world.bodyStateOf(actorId) !== BodyState.NORMAL || physics.groundZAt(x, y) !== 0 ||
            physics.isBlockedAt(x, y, radius)) return false;
        const pos = world.playerPosition(actorId), vitals = world.vitalsOf(actorId);
        return !!pos && pos.x === x && pos.y === y && pos.z === z &&
          !!vitals && !vitals.downed && Number.isFinite(vitals.hp) && vitals.hp > 0;
      };
      const stable = () => bodyStill() && source.every(m =>
        m !== null && chunkAt(m.c.cx, m.c.cy) === m.c && m.watch());
      const current = () => {
        try {
          if (!stable() || world.grid.chunks.size !== PAGES) return false;
          const d = dialWords(), center = exact(px, py, pair);
          if (!d || !equalPair(d.pair, pair) || !center || !dry(px, py, center.word) ||
              unpackTile(center.word).obj !== 0) return false;
          for (let cy = Math.floor(y - radius); cy <= Math.floor(y + radius); cy += 1) {
            for (let cx = Math.floor(x - radius); cx <= Math.floor(x + radius); cx += 1) {
              const nx = Math.min(Math.max(x, cx), cx + 1), ny = Math.min(Math.max(y, cy), cy + 1);
              if (Math.hypot(x - nx, y - ny) >= radius) continue;
              const foot = exact(cx, cy, pair);
              if (!foot || !dry(cx, cy, foot.word) || isSolidObj(unpackTile(foot.word).obj)) return false;
            }
          }
          if (basin) {
            const again = exact(...basinPoint, pair);
            if (!again || again.c !== basin.c || again.version !== basin.version || again.word !== basin.word ||
                fluid.kindAt(...basinPoint) !== FluidKind.WATER || fluid.amountAt(...basinPoint) !== 480) return false;
          }
          return source.every(m => {
            if (m === null) return false;
            const [mx, my] = m.def.at, found = exact(mx, my, pair);
            return found !== null && found.c === m.c && found.version === m.version && found.word === m.word &&
              found.roof === m.roof && m.watch() && dry(mx, my, found.word) &&
              Math.hypot(x - mx - .5, y - my - .5) <= definition.reach &&
              !losBlocked(x, y, mx + .5, my + .5, (cx, cy) => {
                if (cx === mx && cy === my) return false; // original fixture endpoint exception
                const cell = exact(cx, cy, pair);
                return !cell || isSolidObj(unpackTile(cell.word).obj);
              });
          }) && stable();
        } catch { return false; }
      };
      if (!current()) return null;
      const proof: SaltOwnBeaconSiteProof = Object.freeze({
        [siteBrand]: true as const, site, actorId, frame, roomTick, foot: Object.freeze([x, y, z] as const),
        markers: Object.freeze(source.map(m => Object.freeze([m!.def.at[0], m!.def.at[1], m!.word, m!.roof] as const))),
        basin: basin === null ? null : Object.freeze([41, 46, basin.word, 480] as const), current,
      });
      sitePins.set(proof, Object.freeze({ h, phase, epoch: owner.epoch, body, stable }));
      return proof;
    } catch { return null; }
  }

  function isCurrentSiteProof(h: OriginalSaltOwnBeaconHandle, proof: SaltOwnBeaconSiteProof, phase: Phase): boolean {
    const source = sitePins.get(proof);
    return !!source && source.h === h && source.phase === phase && proof.current();
  }
  function turnInOwnerRoot(root: object, h: OriginalSaltOwnBeaconHandle, proof: SaltOwnBeaconSiteProof,
      op: SaltOwnBeaconTurn) {
    if (!Object.hasOwn(turns, op) || !rootCurrent(root, 'turn')) return null;
    const source = sitePins.get(proof), step = turns[op], f = readOriginalSaltOwnBeaconFile(file);
    const opRoot = f ? readOriginalSaltOwnBeaconWorldRoot(root, 'turn', world, f.raw) : null;
    if (!source || !opRoot || opRoot.file !== file || opRoot.room !== room || opRoot.world !== world ||
        !opRoot.turn || opRoot.turn.handle !== h || opRoot.turn.command.op !== step.wire ||
        opRoot.turn.requestEpoch !== source.epoch || opRoot.actor?.body !== source.body ||
        !isCurrentSiteProof(h, proof, 'active') || proof.site !== step.site ||
        opRoot.frame !== proof.frame || opRoot.tick !== proof.roomTick) return null;
    const before = captureBundle('active');
    if (!before || before.image.frame !== proof.frame || !equalPair(before.image.pair, SALT_OWN_DIAL_CUTS[step.i]!) ||
        !proof.current() || !before.image.current() || !rootCurrent(root, 'turn')) return null;
    const [x, y] = step.target, cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W);
    // SINGLE field. Supplying OBJ even unchanged would invalidate the old
    // native fixture watch. No circuit click, rebuild, fluid or roof write.
    WorldSim.prototype.setCell.call(world, x, y, { meta: step.next << 2 });
    // After any possible mutation, a failure is an uncertainty for the
    // owner writer. Do not compensate or re-run with a guessed old pair.
    const after = captureBundle('active'), end = pinSite(h, step.site, 'active');
    if (!after || !end || !source.stable() || !rootCurrent(root, 'turn') ||
        after.grid !== before.grid || after.fluid !== before.fluid || after.physics !== before.physics ||
        before.image.frame !== after.image.frame || !equalPair(after.image.pair, SALT_OWN_DIAL_CUTS[step.i + 1]!) ||
        end.actorId !== proof.actorId || end.frame !== proof.frame || end.roomTick !== proof.roomTick ||
        end.foot.some((v, i) => v !== proof.foot[i]) ||
        !before.pages.every((p, i) => {
          const q = after.pages[i];
          return q?.chunk === p.chunk && q.cells === p.cells && q.roofs === p.roofs &&
            q.version === (p.cx === cx && p.cy === cy ? ((p.version + 2) >>> 0) : p.version);
        }) || !after.image.other4.every((word, i) => word === before.image.other4[i]) ||
        !after.image.current() || !end.current()) throw Error('Original Salt dial after-image is uncertain');
    return Object.freeze({ before: before.image, after: after.image, evidence: proof, end, target: step.target, cx, cy });
  }
  return Object.freeze({ captureTerrain, installFreshInOwnerRoot, pinSite, isCurrentSiteProof, turnInOwnerRoot });
}
