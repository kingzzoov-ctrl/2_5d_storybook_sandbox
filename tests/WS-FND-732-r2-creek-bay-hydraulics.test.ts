/**
 * WS-FND-732: explicit in-process hydraulics, not a venue, a network
 * authority, live game start, authored quest, or phone experience check.
 * Run: node tests/WS-FND-732-r2-creek-bay-hydraulics.test.ts
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { BaseFluid, Elevation, unpackTile } from '../shared/types/tile.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';
import { CREEK_BAY_GRAYBOX, type CreekBayRoute, type GrayboxCell } from '../server/src/world/chapters/creek_bay_graybox.ts';
import { buildCreekBayPreviewTerrain } from '../server/src/world/chapters/creek_bay_terrain.ts';
import {
  buildCreekBayHydraulicTerrain, CREEK_BAY_HYDRAULIC_MAP_VERSION, inspectCreekBayHydraulics,
  type CreekBayHydraulicDiagnosticOptions,
} from '../server/src/world/chapters/creek_bay_hydraulics.ts';
import { FluidKind } from '../server/src/world/fluid.ts';

const scope: Omit<CreekBayHydraulicDiagnosticOptions, 'route'> = {
  mode: 'in-process-hydraulics', backend: 'memory', contentKey: 'storybook-r2-preview@1',
  mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION, worldSaveId: 'creek-hydraulics', saveEpoch: 'test-1',
};
const routes = ['repair', 'courier', 'ecology'] as const;
const HEAD = [54, 10] as const;
const SPLIT = [57, 40] as const;
const HOMES = [48, 43] as const;
const NURSERY = [61, 48] as const;
const CENTER_NEST = [70, 56] as const;
const ALL_VALVES = [[51, 11], [56, 40], [54, 11], [57, 39], [55, 8], [58, 40], [71, 56]] as const;

function actual(route: CreekBayRoute) {
  const result = inspectCreekBayHydraulics({ ...scope, route });
  if (result.status !== 'observed') {
    throw new Error('Real hydraulic measures did not converge: ' + JSON.stringify(result));
  }
  if (result.sourceTransfer === null || result.downstreamTransfer === null) {
    throw new Error('Observation without both measured transfers');
  }
  return { ...result, sourceTransfer: result.sourceTransfer, downstreamTransfer: result.downstreamTransfer };
}
function engineFixture() {
  const terrain = buildCreekBayHydraulicTerrain();
  const world = new WorldSim({
    sizeCells: terrain.engineSize, roomId: 'isolated-fnd732-fixture', seed: 732, collision: true, mobs: false,
    wiring: false, camps: [], altars: [], archiveSink: null,
  });
  for (let y = 0; y < terrain.engineSize; y += 1) {
    for (let x = 0; x < terrain.engineSize; x += 1) {
      const i = y * terrain.engineSize + x;
      const tile = terrain.cells[i]!;
      world.setCell(x, y, tile);
      world.fluid.setCell(x, y, {
        base: tile.base, amount: terrain.initialAmounts[i] === 0 ? undefined : terrain.initialAmounts[i],
      });
    }
  }
  return world;
}
function walk(world: WorldSim, actor: string, from: GrayboxCell, ...towards: GrayboxCell[]): void {
  let [x, y] = [from[0] + 0.5, from[1] + 0.5];
  world.addPlayer(actor, x, y);
  for (const [gx, gy] of towards) {
    const [tx, ty] = [gx + 0.5, gy + 0.5];
    while (x !== tx || y !== ty) {
      x += Math.sign(tx - x) * 0.25;
      y += Math.sign(ty - y) * 0.25;
      ok(world.applyPlayerMove(actor, x, y), 'Implausible bridge or road step: ' + actor + ' at ' + x + ',' + y);
    }
  }
  eq(world.playerPosition(actor), { x, y, z: 0 });
}
function wallOpening(world: WorldSim, p: GrayboxCell): void {
  const [x, y] = p;
  world.setCell(x, y, { elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 0 });
  world.fluid.setCell(x, y, { base: BaseFluid.SHALLOW_WATER });
}

test('FND732-1 only explicit current in-memory scope is accepted; no input can fill a bed or authorize progress', () => {
  const invalidInputs: readonly object[] = [
    { backend: 'sqlite' }, { dbPath: './legacy.db' }, { mode: 'in-process-preview' },
    { contentKey: 'overworld' }, { mapVersion: 'creek-bay-graybox@1' }, { saveEpoch: '' },
    { worldSaveId: '' }, { route: 'boss-defeated' }, { proof: true }, { addWater: [HOMES, 1000] },
  ];
  for (const input of invalidInputs) {
    eq(inspectCreekBayHydraulics({ ...scope, route: 'repair', ...input }),
      { status: 'denied', reason: 'incompatible-scope' });
  }
  const d = actual('repair');
  for (const key of ['verified', 'authorized', 'reward', 'publicRev', 'minimumSupply', 'players', 'field']) {
    ok(!Object.hasOwn(d, key), 'Engineering observation cannot expose authority or a live handle: ' + key);
  }
});

test('FND732-2 authored @2 is separate from unchanged @1, with 26 bridges, 7 dry gates and blocked surroundings', () => {
  const original = buildCreekBayPreviewTerrain(), model = buildCreekBayHydraulicTerrain();
  const at = (p: GrayboxCell) => p[0] + p[1] * model.engineSize;
  eq([model.width, model.height, model.engineSize, model.entry], [96, 72, 96, [6, 34]]);
  eq([model.cells.filter(c => c.obj === 381).length, model.initialAmounts.filter(n => n > 0).length], [26, 221]);
  eq(model.initialAmounts.reduce((a, b) => a + b, 0), 117595);
  eq([HEAD, SPLIT, HOMES, NURSERY, CENTER_NEST].map(p => model.initialAmounts[at(p)]), [860, 315, 315, 315, 300]);
  for (const p of ALL_VALVES) {
    eq([model.cells[at(p)]!.obj, model.initialAmounts[at(p)]], [351, 0]);
  }
  for (const p of [[0, 34], [6, 34], [24, 32], [26, 15], [56, 21], [74, 29], [87, 55]] as const) {
    eq(model.cells[at(p)], original.cells[at(p)], 'Operation anchors/board must remain dry and unchanged');
    eq(model.initialAmounts[at(p)], 0);
  }
  for (const p of [[80, 31], [44, 32], [50, 72], [95, 95]] as const) {
    eq([model.cells[at(p)]!.obj, model.initialAmounts[at(p)]], [351, 0]);
  }
  eq([original.cells[at(HOMES)]!.obj, model.cells[at(HOMES)]!.obj], [0, 381]);
  ok(Object.isFrozen(model.cells) && Object.isFrozen(model.initialAmounts));
});

test('FND732-3 all three real impulse/receiver histories conserve water and read three distinct stable frames', () => {
  for (const route of routes) {
    const evidence = actual(route);
    const { sourceTransfer, downstreamTransfer, stableSamples } = evidence;
    ok(sourceTransfer.frame >= 1 && sourceTransfer.frame <= 64);
    ok(sourceTransfer.headLoss >= 128 && sourceTransfer.routeBedGain >= 64);
    eq(sourceTransfer.headLoss, sourceTransfer.routeGain);
    ok(downstreamTransfer.frame > sourceTransfer.frame && evidence.tailFrames <= 448);
    ok(downstreamTransfer.downstreamGain >= 192);
    eq(downstreamTransfer.upstreamLoss, downstreamTransfer.downstreamGain);
    eq(evidence.totalMilli, 117595);
    const frames = stableSamples.map(s => s.frame);
    eq(frames.length, 3);
    eq([frames[1]! - frames[0]!, frames[2]! - frames[1]!], [16, 16]);
    eq(frames.map(f => (f - sourceTransfer.frame) % 16), [0, 0, 0]);
    eq(evidence.lastReading, stableSamples[2]);
    for (const sample of stableSamples) {
      ok(sample.inlet >= 300 && sample.inlet <= 900 && sample.split >= 340 && sample.split <= 650);
      ok(sample.homes >= 330 && sample.homes <= 650 && sample.nursery >= 330 && sample.nursery <= 650);
      eq(sample.nest, new Array(9).fill(300));
    }
    const levels = stableSamples.map(s => [s.inlet, s.split, s.homes, s.nursery, ...s.nest]);
    for (let i = 1; i < levels.length; i += 1) {
      ok(levels[i]!.every((n, j) => Math.abs(n - levels[i - 1]![j]!) <= 20));
    }
    console.log('FND732 observed ' + JSON.stringify({
      route, source: sourceTransfer, downstream: downstreamTransfer, sampleFrames: frames, tailFrames: evidence.tailFrames,
      homes: evidence.lastReading.homes, nursery: evidence.lastReading.nursery, totalMilli: evidence.totalMilli,
    }));
  }
});

test('FND732-4 actual WorldSim both ways on all 15 roads and every authored crossing; no walk through an unbridged bed', () => {
  const world = engineFixture();
  const nodes = new Map(CREEK_BAY_GRAYBOX.nodes.map(n => [n.id, n.at]));
  for (const edge of CREEK_BAY_GRAYBOX.edges.filter(e => e.kind === 'road')) {
    const from = nodes.get(edge.from)!, to = nodes.get(edge.to)!;
    walk(world, edge.id + ':forward', from, ...edge.via, to);
    walk(world, edge.id + ':return', to, ...[...edge.via].reverse(), from);
  }
  const bridgeCells: GrayboxCell[] = [];
  for (const { cx, cy, tiles } of world.terrainChunks()) {
    for (let i = 0; i < tiles.length; i += 1) {
      const tile = unpackTile(tiles[i]!);
      if (tile.obj !== 381) continue;
      const x = cx * 16 + i % 16, y = cy * 16 + Math.floor(i / 16);
      bridgeCells.push([x, y]);
      eq([world.fluid.solid[world.fluid.index(x, y)], world.fluid.kindAt(x, y), tile.floor],
        [0, FluidKind.WATER, 0], 'A real crossing is not a fluid wall or hidden floor hack');
      const [dx, dy] = tile.meta === 4 ? [1, 0] : [0, 1];
      walk(world, 'bridge:' + x + ',' + y, [x - dx!, y - dy!], [x + dx!, y + dy!], [x - dx!, y - dy!]);
    }
  }
  eq(bridgeCells.length, 26);
  for (const [x, y] of [HOMES, [50, 21]] as const) {
    const [dx, dy] = x === 50 ? [1, 0] : [0, 1];
    world.setCell(x, y, { obj: 0 });
    const id = 'removed-bridge:' + x + ',' + y;
    world.addPlayer(id, x - dx! + 0.5, y - dy! + 0.5);
    eq(world.applyPlayerMove(id, x + 0.5, y + 0.5), false);
  }
  world.addPlayer('channel-edge', 50.5, 33.5);
  eq(world.applyPlayerMove('channel-edge', 50.5, 32.5), false, 'Under-bridge water does not open S1');
});

test('FND732-5 engine mass alone is not a water certificate with both shut or one of two gates open', () => {
  const bothShut = engineFixture();
  const sourceOnly = engineFixture();
  const tailOnly = engineFixture();
  wallOpening(sourceOnly, ALL_VALVES[0]);
  wallOpening(tailOnly, ALL_VALVES[1]);
  for (let i = 0; i < 96; i += 1) {
    for (const world of [bothShut, sourceOnly, tailOnly]) world.fluid.step();
  }
  eq([SPLIT, HOMES, NURSERY].map(([x, y]) => bothShut.fluid.amountAt(x, y)), [315, 315, 315]);
  eq([SPLIT, HOMES, NURSERY].map(([x, y]) => sourceOnly.fluid.amountAt(x, y)), [315, 315, 315]);
  ok(sourceOnly.fluid.amountAt(...HEAD) < 860, 'The live field really sent water into the isolated channel');
  ok(tailOnly.fluid.amountAt(...SPLIT) > 315, 'Residual water can move at the split without an actual live upstream connection');
  eq(tailOnly.fluid.amountAt(...HEAD), 860, 'A wet split is not an inlet transfer');
  for (const world of [bothShut, sourceOnly, tailOnly]) {
    eq(world.fluid.total(), 117595);
    eq(world.fluid.amountAt(...CENTER_NEST), 300);
    eq(world.fluid.amountAt(6, 34), 0);
  }
});

test('FND732-6 deterministic trial output, with independent scope and no writes to a loaded engine', () => {
  const incumbent = engineFixture();
  const before = [...incumbent.fluid.amount];
  const first = actual('courier');
  eq(actual('courier'), first);
  const second = inspectCreekBayHydraulics({ ...scope, saveEpoch: 'test-2', route: 'courier' });
  if (second.status !== 'observed') throw new Error('Second in-memory scope should have its own trial');
  eq(second.scope.saveEpoch, 'test-2');
  eq(second.stableSamples, first.stableSamples, 'Same physical data, no state from another trial');
  eq([...incumbent.fluid.amount], before);
  eq(incumbent.blockAt(...ALL_VALVES[2]), 351);
  eq(incumbent.blockAt(...ALL_VALVES[3]), 351);
});

report('WS-FND-732');
