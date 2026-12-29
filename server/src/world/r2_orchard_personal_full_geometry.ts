/** Original Orchard geography for the independently selected private local
 * carrier. This leaf does not select a save, allocate a room, grant movement
 * or authorize a journal, inventory action or transport. */
import { WorldSim } from '../sim/world_sim.ts';
import { pinOrchardFoot } from '../net/r2_orchard_foot.ts';
import { PhysicsWorld } from '../physics/world.ts';
import { RADIUS_PLAYER } from '../../../shared/types/physics.ts';
import { BaseFluid, Elevation, packTile, unpackTile } from '../../../shared/types/tile.ts';
import { Chunk, CHUNK_W } from './chunk.ts';
import { CAP, FluidField } from './fluid.ts';
import { WorldGrid } from './grid.ts';
import {
  buildOrchardMillRaces, FIRST_WHEAT, ORCHARD_MAP, ORCHARD_NODES, ORCHARD_PLOTS, ORCHARD_SITES,
  type OrchardCell,
} from './chapters/orchard_valley_scene.ts';
import { captureOriginalOrchardHighBankAxes } from './r2_original_orchard_high_bank_axes.ts';

const SIDE = 48, HEIGHT = 30, PAGES = 9, SEED = 743;
const originalRoom = /^r2:orchard:[A-Za-z0-9._-]{1,88}$/;
const [seedX, seedY] = FIRST_WHEAT.soil;
const plotRoad = Object.freeze([
  ...Array.from({length: 15}, (_, i) => Object.freeze([4 + i, 16] as const)),
  ...Array.from({length: 6}, (_, i) => Object.freeze([18, 15 - i] as const)),
]);
const sites = ORCHARD_SITES, nodes = ORCHARD_NODES;
const stations = Object.freeze({
  G: { foot: nodes.gate, markers: [] },
  H: { foot: nodes.drying, markers: [sites.drySign.at] },
  F: { foot: nodes.floodedEdge, markers: [sites.wetSign.at] },
  J: { foot: nodes.farm, markers: [sites.farmLedger.at] },
  M: { foot: nodes.west, markers: [sites.westMill.at, sites.westScale.at] },
  N: { foot: nodes.east, markers: [sites.eastMill.at, sites.eastScale.at] },
  K: { foot: nodes.ferry, markers: [sites.ferryLedger.at] },
} as const);
export type OriginalOrchardStation = keyof typeof stations;

type Expected = Readonly<{ packed: number; amount: number; base: number; elev: number; solid: number }>;
type Layout = Readonly<{
  side: typeof SIDE; height: typeof HEIGHT; pages: typeof PAGES; seed: typeof SEED;
  map: typeof ORCHARD_MAP;
  at(x: number, y: number, originalWheat: boolean): Expected | null;
}>;
const square = (v: number) => v * v;
const isFrame = (v: number) => Number.isSafeInteger(v) && v >= 0;
const inBounds = (x: number, y: number, height = SIDE) =>
  Number.isInteger(x) && x >= 0 && x < SIDE && Number.isInteger(y) && y >= 0 && y < height;
let cached: Layout | undefined;

export function originalOrchardPersonalFullLayout(): Layout {
  if (cached) return cached;
  const scene = buildOrchardMillRaces();
  if (scene.width !== SIDE || scene.height !== HEIGHT || scene.engineSize !== SIDE ||
      scene.tiles.length !== SIDE * SIDE || CHUNK_W !== 16 || ORCHARD_PLOTS.length !== 5)
    throw Error('Changed original Orchard geometry');
  const source = scene.tiles.map(tile => Object.freeze({
    packed: packTile(tile), amount: tile.elev === Elevation.DEEP ? CAP : 0,
    base: tile.base, elev: tile.elev, solid: tile.obj === 351 ? 1 : 0,
  }));
  const seed = scene.tiles[seedY * SIDE + seedX]!;
  if (seed.obj !== 0 || ORCHARD_PLOTS[2] !== FIRST_WHEAT) throw Error('Changed original first wheat cell');
  const seedTile = Object.freeze({ ...source[seedY * SIDE + seedX], packed: packTile({ ...seed, obj: 123 }) });
  return cached = Object.freeze({
    side: SIDE, height: HEIGHT, pages: PAGES, seed: SEED, map: ORCHARD_MAP,
    at(x: number, y: number, originalWheat: boolean) {
      if (!inBounds(x, y)) return null;
      // The original room writes the authored barrier-filled padding too.
      // Only actual interactions limit y to the visible 48 by 30 area.
      if (originalWheat && x === seedX && y === seedY) return seedTile;
      return source[y * SIDE + x] ?? null;
    },
  });
}

export function isOriginalOrchardPersonalFullWorld(world: WorldSim): boolean {
  return Object.getPrototypeOf(world) === WorldSim.prototype &&
    originalRoom.test(world.roomId) && world.sizeCells === SIDE && world.worldSeed === SEED &&
    world.terrainCollision && isFrame(world.frame) &&
    world.biomeOfCell === WorldSim.prototype.biomeOfCell &&
    world.playerPosition === WorldSim.prototype.playerPosition &&
    world.vitalsOf === WorldSim.prototype.vitalsOf &&
    world.bodyStateOf === WorldSim.prototype.bodyStateOf &&
    Object.getPrototypeOf(world.grid) === WorldGrid.prototype &&
    world.grid.getChunk === WorldGrid.prototype.getChunk && world.grid.cellAt === WorldGrid.prototype.cellAt &&
    world.grid.isSolidAt === WorldGrid.prototype.isSolidAt && world.grid.floorIdAt === WorldGrid.prototype.floorIdAt &&
    Object.getPrototypeOf(world.physics) === PhysicsWorld.prototype &&
    world.physics.isBlockedAt === PhysicsWorld.prototype.isBlockedAt && world.physics.groundZAt === PhysicsWorld.prototype.groundZAt &&
    Object.getPrototypeOf(world.fluid) === FluidField.prototype && world.fluid.index === FluidField.prototype.index &&
    world.fluid.amountAt === FluidField.prototype.amountAt &&
    world.fluid.width === SIDE && world.fluid.height === SIDE &&
    world.fluid.amount.length === SIDE * SIDE && world.fluid.base.length === SIDE * SIDE &&
    world.fluid.elev.length === SIDE * SIDE && world.fluid.solid.length === SIDE * SIDE;
}

export function bindOriginalOrchardPersonalFullGeometry(world: WorldSim) {
  const layout = originalOrchardPersonalFullLayout();

  function pinCells(cells: readonly OrchardCell[]) {
    try {
      if (!isOriginalOrchardPersonalFullWorld(world)) return null;
      const { grid, fluid, physics, frame } = world, room = world.roomId;
      if (grid.chunks.size !== PAGES) return null;
      function one([x, y]: OrchardCell) {
        if (!inBounds(x, y, HEIGHT) || world.biomeOfCell(x, y) !== 'VALLEY') return null;
        const cx = Math.floor(x / CHUNK_W), cy = Math.floor(y / CHUNK_W);
        const chunk = grid.getChunk(cx, cy);
        if (!chunk || Object.getPrototypeOf(chunk) !== Chunk.prototype || chunk.cx !== cx || chunk.cy !== cy ||
            chunk.cells.length !== CHUNK_W * CHUNK_W || chunk.roofs.length !== chunk.cells.length) return null;
        const i = (y - cy * CHUNK_W) * CHUNK_W + x - cx * CHUNK_W, j = fluid.index(x, y);
        const packed = grid.cellAt(x, y), fields = unpackTile(packed), version = chunk.version;
        const natural = x === seedX && y === seedY && fields.obj === 123;
        const exact = layout.at(x, y, natural);
        if (!exact || !isFrame(version) || version > 0xffffffff || packed !== chunk.cells[i] || chunk.roofs[i] !== 0 ||
            packed !== exact.packed || fluid.amount[j] !== exact.amount || fluid.base[j] !== exact.base ||
            fluid.elev[j] !== exact.elev || fluid.solid[j] !== exact.solid ||
            Number(grid.isSolidAt(x, y)) !== exact.solid) return null;
        return { chunk, packed, version };
      }
      const read = cells.map(one);
      if (read.some(cell => cell === null)) return null;
      const current = () => {
        try {
          return isOriginalOrchardPersonalFullWorld(world) && world.roomId === room && world.frame === frame &&
            world.grid === grid && world.fluid === fluid && world.physics === physics && grid.chunks.size === PAGES &&
            cells.every((cell, i) => {
              const a = read[i], b = one(cell);
              return a !== null && b !== null && b.chunk === a.chunk && b.version === a.version && b.packed === a.packed;
            });
        } catch { return false; }
      };
      return current() ? Object.freeze({ frame, current }) : null;
    } catch { return null; }
  }

  function pinPlot(plot: number) {
    if (!Number.isSafeInteger(plot) || plot < 1 || plot > ORCHARD_PLOTS.length) return null;
    const { soil, foot } = ORCHARD_PLOTS[plot - 1]!;
    const pin = pinCells([...plotRoad, foot, soil]);
    if (!pin || world.grid.floorIdAt(...foot) !== 302 || world.grid.floorIdAt(...soil) !== 301) return null;
    return Object.freeze({ number: plot, soil, foot, ...pin });
  }

  function ownFoot(actor: string, foot: OrchardCell, source: { frame: number; current(): boolean },
      pads: readonly OrchardCell[] = [foot]) {
    try {
      const { physics, frame } = world, body = physics.bodies.get(actor);
      const grounded = pinOrchardFoot(world, actor, foot);
      if (!body || !grounded || world.playerCount !== 1) return null;
      const { x, y, z, radius } = body;
      if (radius !== RADIUS_PLAYER || source.frame !== frame) return null;
      const cells: OrchardCell[] = [];
      for (let cy = Math.floor(y - radius); cy <= Math.floor(y + radius); cy++) {
        for (let cx = Math.floor(x - radius); cx <= Math.floor(x + radius); cx++) {
          const px = Math.max(cx, Math.min(cx + 1, x)), py = Math.max(cy, Math.min(cy + 1, y));
          if (square(x - px) + square(y - py) < square(radius)) cells.push([cx, cy]);
        }
      }
      const footprint = pinCells(cells);
      if (!footprint) return null;
      const current = () => {
        try {
          if (!source.current() || !footprint.current() || !grounded() || world.playerCount !== 1 ||
              body.x !== x || body.y !== y || body.z !== z ||
              physics.bodies.get(actor) !== body ||
              pads.some(([cx, cy]) => physics.isBlockedAt(cx + .5, cy + .5, radius)) ||
              cells.some(([cx, cy]) => {
                const f = world.grid.fieldsAt(cx, cy);
                return f.elev !== Elevation.GROUND || f.base !== BaseFluid.GRASS ||
                  world.fluid.amountAt(cx, cy) !== 0;
              })) return false;
          for (const other of physics.bodies.values()) {
            if (other === body) continue;
            if (![other.x, other.y, other.z, other.radius].every(Number.isFinite) || other.radius <= 0 ||
                (Math.floor(other.x) === foot[0] && Math.floor(other.y) === foot[1]) ||
                (Math.abs(other.z - z) <= Math.max(radius, other.radius) &&
                  Math.hypot(other.x - x, other.y - y) < radius + other.radius) ||
                pads.some(([cx, cy]) =>
                  (Math.floor(other.x) === cx && Math.floor(other.y) === cy) ||
                  (Math.abs(other.z) <= Math.max(radius, other.radius) &&
                    Math.hypot(other.x - cx - .5, other.y - cy - .5) < radius + other.radius))) return false;
          }
          return source.current() && footprint.current() && grounded();
        } catch { return false; }
      };
      return current() ? Object.freeze({ actor, foot, frame, current }) : null;
    } catch { return null; }
  }

  function pinOwnPlotFoot(actor: string, plot: number) {
    const source = pinPlot(plot);
    if (!source) return null;
    const foot = ownFoot(actor, source.foot, source, [source.foot, source.soil]);
    return foot ? Object.freeze({ ...foot, number: source.number, soil: source.soil }) : null;
  }

  function pinOwnStationFoot(actor: string, station: OriginalOrchardStation) {
    if (!Object.hasOwn(stations, station)) return null;
    const def = stations[station];
    const source = pinCells([def.foot, ...def.markers]);
    if (!source || world.grid.floorIdAt(...def.foot) !== 302) return null;
    // H/F only read the actual settled circle; the old observation never
    // reserves a prospective landing circle at the centre of the pad.
    const foot = ownFoot(actor, def.foot, source, station === 'H' || station === 'F' ? [] : [def.foot]);
    return foot ? Object.freeze({ ...foot, station }) : null;
  }

  function captureTerrain() {
    try {
      if (!isOriginalOrchardPersonalFullWorld(world)) return null;
      const currentTile = world.grid.objIdAt(seedX, seedY);
      if (currentTile !== 0 && currentTile !== 123) return null;
      const originalWheat = currentTile === 123;
      const seen = captureOriginalOrchardHighBankAxes(world);
      if (!seen || seen.width !== SIDE || seen.height !== HEIGHT || seen.side !== SIDE || seen.pages.length !== PAGES) return null;
      for (const page of seen.pages) {
        for (let i = 0; i < CHUNK_W * CHUNK_W; i++) {
          const x = page.cx * CHUNK_W + i % CHUNK_W, y = page.cy * CHUNK_W + Math.floor(i / CHUNK_W);
          const expect = layout.at(x, y, originalWheat);
          if (!expect || page.tiles[i] !== expect.packed || page.roofs[i] !== 0 ||
              page.amounts[i] !== expect.amount || page.fluidBases[i] !== expect.base ||
              page.fluidElevations[i] !== expect.elev || page.fluidSolids[i] !== expect.solid) return null;
        }
      }
      // The packed #123 is only a physical observation; the native source,
      // ownership, action receipts and eligibility are proved elsewhere.
      return seen.current() ? Object.freeze({ ...seen, originalWheat }) : null;
    } catch { return null; }
  }
  return Object.freeze({ pinPlot, pinOwnPlotFoot, pinOwnStationFoot, captureTerrain });
}
