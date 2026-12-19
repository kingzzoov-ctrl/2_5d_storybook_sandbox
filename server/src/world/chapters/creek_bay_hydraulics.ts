import { BaseFluid, Elevation, type TileFields } from '../../../../shared/types/tile.ts';
import { CAP, FLUID_CELL_BUDGET, FluidField, FluidKind } from '../fluid.ts';
import { WorldGrid } from '../grid.ts';
import { CREEK_BAY_GRAYBOX, type CreekBayRoute, type GrayboxCell } from './creek_bay_graybox.ts';
import { buildCreekBayPreviewTerrain } from './creek_bay_terrain.ts';

/**
 * Opt-in engineering candidate from DESIGN-R2-CH01-HYDRAULICS.md. This does
 * not register a map, connect to the old preview, or attest to a quest.
 */
export const CREEK_BAY_HYDRAULIC_MAP_VERSION = 'creek-bay-graybox@2';
const ROUTES = ['repair', 'courier', 'ecology'] as const;
const STONE = 351;
const BRIDGE = 381;
const ROCK = Object.freeze({ elev: Elevation.GROUND, base: BaseFluid.ROCK, obj: STONE, floor: 0, wire: 0, meta: 0 });
const BED = Object.freeze({ ...ROCK, elev: Elevation.DEEP, base: BaseFluid.SHALLOW_WATER, obj: 0 });
const PLUG = Object.freeze({ ...ROCK, elev: Elevation.DEEP });
const BRIDGE_EAST = Object.freeze({ ...BED, obj: BRIDGE, meta: 1 << 2 });
const BRIDGE_NORTH = Object.freeze({ ...BED, obj: BRIDGE });
const SOURCE_STEPS = 64;
const TAIL_STEPS = 448;
const SAMPLE_EVERY = 16;
const SAMPLE_COUNT = 3;
const MAX_LEVEL_CHANGE = 20;
const INITIAL_MASS = 117_595;
const HEAD_AMOUNT = 860;
const ROUTE_AMOUNT = 560;
const DOWNSTREAM_AMOUNT = 315;
const NEST_AMOUNT = 300;

/** Minimum downstream service readings in milli-cells, above standing base water. */
export const CREEK_BAY_MINIMUM_SUPPLY_MILLI = Object.freeze({ split: 340, homes: 330, nursery: 330 });

const BEDS = {
  repair: [[51, 10], [51, 13], [50, 13], [50, 36], [53, 36], [53, 40], [57, 40]],
  courier: [[54, 10], [54, 15], [59, 15], [59, 37], [57, 37], [57, 40]],
  ecology: [[54, 8], [78, 8], [78, 32], [72, 32], [72, 36], [63, 36], [63, 40], [57, 40]],
} as const satisfies Record<CreekBayRoute, readonly GrayboxCell[]>;
const VALVES = {
  repair: [[51, 11], [56, 40]],
  courier: [[54, 11], [57, 39]],
  ecology: [[55, 8], [58, 40]],
} as const satisfies Record<CreekBayRoute, readonly [GrayboxCell, GrayboxCell]>;
const HEAD_GAUGE = [54, 10] as const;
const SPLIT = [57, 40] as const;
const HOMES = [48, 43] as const;
const NURSERY = [61, 48] as const;
const NEST_CHECK_VALVE = [71, 56] as const;
const MINIMUM_RUNS = [
  [SPLIT, [57, 44]], [[57, 43], HOMES], [[61, 44], NURSERY],
] as const;
const DISTRIBUTION_EAST = [[57, 44], [72, 44], [72, 56], NEST_CHECK_VALVE, [70, 56]] as const;
const BRIDGE_EAST_RUNS = [
  [[50, 20], [50, 22]], [[50, 33], [50, 35]], [[59, 20], [59, 22]], [[78, 11], [78, 13]],
  [[72, 50], [72, 52]],
] as const;
const BRIDGE_NORTH_RUNS = [
  [[55, 15], [57, 15]], [[68, 36], [70, 36]], [[48, 43], [49, 43]], [[64, 44], [66, 44]],
] as const;

export interface CreekBayHydraulicTerrain {
  readonly width: number;
  readonly height: number;
  readonly engineSize: number;
  readonly mapVersion: typeof CREEK_BAY_HYDRAULIC_MAP_VERSION;
  readonly entry: GrayboxCell;
  /** Same row-major engine order for both tables, including blocked padding. */
  readonly cells: readonly Readonly<TileFields>[];
  readonly initialAmounts: readonly number[];
}

function buildLayout() {
  const variant = buildCreekBayPreviewTerrain();
  const { width, height, engineSize, entry } = variant;
  const size = engineSize * engineSize;
  const index = ([x, y]: GrayboxCell): number => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height) {
      throw new Error('Creek Bay hydraulic cell out of bounds: ' + x + ',' + y);
    }
    return y * engineSize + x;
  };
  const line = (points: readonly GrayboxCell[]): number[] => {
    let [x, y] = points[0]!;
    const path = [index([x, y])];
    for (const [tx, ty] of points.slice(1)) {
      if ((tx === x) === (ty === y)) throw new Error('Invalid hydraulic segment');
      while (tx !== x || ty !== y) {
        x += Math.sign(tx - x);
        y += Math.sign(ty - y);
        path.push(index([x, y]));
      }
    }
    if (new Set(path).size !== path.length) throw new Error('Self-overlapping hydraulic segment');
    return path;
  };
  const rect = (left: number, top: number, right: number, bottom: number) => {
    const out: number[] = [];
    for (let y = top; y <= bottom; y += 1) {
      for (let x = left; x <= right; x += 1) out.push(index([x, y]));
    }
    return out;
  };
  const head = rect(51, 5, 54, 10);
  const nest = rect(68, 55, 70, 57);
  const nestValve = index(NEST_CHECK_VALVE);
  const route = (r: CreekBayRoute) => {
    const [source, tail] = VALVES[r].map(index) as [number, number];
    const full = line(BEDS[r]);
    if (!head.includes(full[0]!) || full[1] !== source ||
        full.at(-1) !== index(SPLIT) || full.at(-2) !== tail) throw new Error('Invalid route valves: ' + r);
    return { source, tail, body: full.slice(2, -2), active: full.slice(1, -1) };
  };
  const routes = { repair: route('repair'), courier: route('courier'), ecology: route('ecology') };
  const minimumRuns = [...new Set(MINIMUM_RUNS.flatMap(line))];
  const downstream = [...new Set([...minimumRuns, ...line(DISTRIBUTION_EAST).slice(0, -2)])];
  const bridges = new Map<number, Readonly<TileFields>>([
    ...BRIDGE_EAST_RUNS.flatMap(line).map(i => [i, BRIDGE_EAST] as const),
    ...BRIDGE_NORTH_RUNS.flatMap(line).map(i => [i, BRIDGE_NORTH] as const),
  ]);
  const gates = new Set([nestValve, ...ROUTES.flatMap(r => [routes[r].source, routes[r].tail])]);
  const amounts = new Array<number>(size).fill(0);
  const wet = new Set<number>();
  function assign(cells: readonly number[], amount: number) {
    for (const i of cells) {
      if (wet.has(i)) throw new Error('Overlapping hydraulic regions at ' + i);
      wet.add(i);
      amounts[i] = amount;
    }
  }
  assign(head, HEAD_AMOUNT);
  for (const r of ROUTES) assign(routes[r].body, ROUTE_AMOUNT);
  assign(downstream, DOWNSTREAM_AMOUNT);
  assign(nest, NEST_AMOUNT);
  assign([...gates], 0);
  if (wet.size !== 228 || bridges.size !== 26 || gates.size !== 7 ||
      amounts.reduce((a, b) => a + b, 0) !== INITIAL_MASS) throw new Error('Hydraulic geometry or capacity drift');

  const neighbors = (i: number) => [i - 1, i + 1, i - engineSize, i + engineSize];
  const halo = new Set([...wet].flatMap(i => [i, ...neighbors(i)]));
  // All authored water is interior, so the index math above cannot wrap.
  if ([...wet].some(i => i % engineSize === 0 || i % engineSize >= width - 1 ||
      i < engineSize || i >= (height - 1) * engineSize) || halo.size !== 612 ||
      [...gates].some(i => neighbors(i).filter(n => wet.has(n)).length !== 2)) {
    throw new Error('Invalid hydraulic border or gate neighbors');
  }
  const headGauge = index(HEAD_GAUGE);
  const reachable = (open: ReadonlySet<number>): Set<number> => {
    const visited = new Set<number>([headGauge]);
    const queue = [headGauge];
    while (queue.length) {
      for (const i of neighbors(queue.pop()!)) {
        if (!wet.has(i) || visited.has(i) || (gates.has(i) && !open.has(i))) continue;
        visited.add(i);
        queue.push(i);
      }
    }
    return visited;
  };
  for (const r of ROUTES) {
    const { source, tail, active } = routes[r];
    if (reachable(new Set()).size !== head.length ||
        reachable(new Set([source])).size !== head.length + active.length - 1 ||
        reachable(new Set([tail])).size !== head.length) throw new Error('Hydraulic isolation drift: ' + r);
    const expected = [...head, ...active, ...downstream];
    const both = reachable(new Set([source, tail]));
    if (both.size !== expected.length || expected.some(i => !both.has(i))) throw new Error('Hydraulic convergence drift: ' + r);
  }

  const cells = variant.cells.map((old, i) => {
    const bridge = bridges.get(i);
    if (wet.has(i)) {
      // All old roads have their real floor slot. Never silently widen a road
      // or introduce a raised path beside a gate; covers must be enumerated.
      if (Boolean(bridge) !== (old.floor !== 0) || old.obj === 516 || (gates.has(i) && bridge)) {
        throw new Error('Unapproved hydraulic road overlap at ' + i);
      }
      return bridge ?? (gates.has(i) ? PLUG : BED);
    }
    if (bridge) throw new Error('Bridge without authored water at ' + i);
    return old.elev === Elevation.DEEP && old.base === BaseFluid.SHALLOW_WATER ? ROCK : old;
  });
  const terrain: CreekBayHydraulicTerrain = Object.freeze({
    width, height, engineSize, mapVersion: CREEK_BAY_HYDRAULIC_MAP_VERSION, entry: Object.freeze(entry),
    cells: Object.freeze(cells), initialAmounts: Object.freeze(amounts),
  });
  return { terrain, routes, wet, gates, head, nest, minimumRuns, downstream,
    gauges: [headGauge, index(SPLIT), index(HOMES), index(NURSERY)] as const };
}

export function buildCreekBayHydraulicTerrain(): CreekBayHydraulicTerrain {
  return buildLayout().terrain;
}

export interface CreekBayHydraulicDiagnosticOptions {
  readonly mode: 'in-process-hydraulics';
  readonly backend: 'memory';
  readonly contentKey: string;
  readonly mapVersion: string;
  readonly worldSaveId: string;
  readonly saveEpoch: string;
  readonly route: CreekBayRoute;
}
const optionKeys = ['mode', 'backend', 'contentKey', 'mapVersion', 'worldSaveId', 'saveEpoch', 'route'] as const;
const validKey = (s: unknown): s is string =>
  typeof s === 'string' && s.length >= 1 && s.length <= 128 && !/[^a-zA-Z0-9._-]/.test(s);

function diagnosticScope(options: CreekBayHydraulicDiagnosticOptions) {
  if (options === null || typeof options !== 'object' ||
      !optionKeys.every(k => Object.hasOwn(options, k)) || Object.keys(options).length !== optionKeys.length ||
      options.mode !== 'in-process-hydraulics' || options.backend !== 'memory' ||
      options.contentKey !== CREEK_BAY_GRAYBOX.contentKey || options.mapVersion !== CREEK_BAY_HYDRAULIC_MAP_VERSION ||
      !validKey(options.worldSaveId) || !validKey(options.saveEpoch) || !ROUTES.includes(options.route)) return null;
  return Object.freeze({ contentKey: options.contentKey, mapVersion: options.mapVersion,
    worldSaveId: options.worldSaveId, saveEpoch: options.saveEpoch, route: options.route });
}

export interface HydraulicLevelSample {
  readonly frame: number;
  readonly inlet: number;
  readonly split: number;
  readonly homes: number;
  readonly nursery: number;
  readonly nest: readonly number[];
}

/** Downstream T3 readings only. Callers separately verify water kind and ownership. */
export function creekBayDownstreamInRange(
  { split, homes, nursery }: Pick<HydraulicLevelSample, 'split' | 'homes' | 'nursery'>,
): boolean {
  const min = CREEK_BAY_MINIMUM_SUPPLY_MILLI;
  return split >= min.split && split <= 650 && homes >= min.homes && homes <= 650 &&
    nursery >= min.nursery && nursery <= 650;
}

interface SourceTransfer {
  readonly frame: number;
  readonly headLoss: number;
  readonly routeGain: number;
  readonly routeBedGain: number;
}
interface DownstreamTransfer {
  readonly frame: number;
  readonly upstreamLoss: number;
  readonly downstreamGain: number;
}
type DiagnosticFault = 'safety' | 'source-timeout' | 'tail-timeout';
type DiagnosticScope = NonNullable<ReturnType<typeof diagnosticScope>>;
type TrialPhase = 'ready' | 'source-flow' | 'source-ready' | 'tail-flow' | 'observed' | 'inconclusive';

export function readCreekBayHydraulicGauges(field: FluidField) {
  return {
    inlet: field.amountAt(...HEAD_GAUGE), split: field.amountAt(...SPLIT),
    homes: field.amountAt(...HOMES), nursery: field.amountAt(...NURSERY), nest: field.amountAt(70, 56),
  };
}

/** Trusted in-process assembler boundary. The caller's installed field is
 * only checked and cloned, never stepped, opened, written, or returned. */
export function createCreekBayHydraulicTrial(options: CreekBayHydraulicDiagnosticOptions, installedField: FluidField) {
  const scope = diagnosticScope(options);
  if (scope === null || !(installedField instanceof FluidField)) return null;
  return buildTrial(scope, installedField);
}

/** Formal repair uses the same exact solver. One approved dry workbench
 * can occupy a dry off-canal cell; no other terrain/fluid drift is ignored. */
export function createCreekBayRepairHydraulicTrial(options:CreekBayHydraulicDiagnosticOptions,
    installedField:FluidField, workbench:GrayboxCell) {
  const scope=diagnosticScope(options);
  return scope?.route==='repair'?createPreparedHydraulicTrial(scope,installedField,workbench):null;
}
/** The registered postal route uses the same conserved solver as its old
 * isolated diagnostic, plus the one approved dry formal workshop overlay. */
export function createCreekBayCourierHydraulicTrial(options:CreekBayHydraulicDiagnosticOptions,
    installedField:FluidField,workbench:GrayboxCell){
  const scope=diagnosticScope(options);
  return scope?.route==='courier'?createPreparedHydraulicTrial(scope,installedField,workbench):null;
}

/** Approved ecology adapter uses the identical physical solver with only the
 * old-spill source and tail, never a public world/material write. */
export function createCreekBayEcologyHydraulicTrial(options:CreekBayHydraulicDiagnosticOptions,
    installedField:FluidField, workbench:GrayboxCell) {
  const scope=diagnosticScope(options);
  return scope?.route==='ecology'?createPreparedHydraulicTrial(scope,installedField,workbench):null;
}
function createPreparedHydraulicTrial(scope:DiagnosticScope,installedField:FluidField,workbench:GrayboxCell) {
  if(!(installedField instanceof FluidField))return null;
  const {terrain,wet,gates}=buildLayout();
  const [x,y]=workbench, i=y*terrain.engineSize+x;
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||x>=terrain.width||y<0||y>=terrain.height||
    Math.hypot(x-28,y-16)>2.5||terrain.cells[i]?.obj!==0||terrain.cells[i]?.elev!==Elevation.GROUND||
    terrain.initialAmounts[i]!==0||wet.has(i)||gates.has(i))return null;
  return buildTrial(scope,installedField,workbench);
}

/**
 * One captive fresh trial, not authentication or a public transition. No
 * injection of field state, sample values or elapsed time by the caller.
 */
export function inspectCreekBayHydraulics(options: CreekBayHydraulicDiagnosticOptions) {
  const scope = diagnosticScope(options);
  if (scope === null) return { status: 'denied', reason: 'incompatible-scope' } as const;
  const trial = buildTrial(scope);
  trial.openSource();
  while (trial.phase() === 'source-flow') trial.step();
  trial.openTail();
  while (trial.phase() === 'tail-flow') trial.step();
  return trial.diagnostic();
}

function buildTrial(scope: DiagnosticScope, installedField?: FluidField, workbench?:GrayboxCell) {
  const { terrain, routes, wet, gates, head, nest, minimumRuns, downstream, gauges } = buildLayout();
  const { engineSize, initialAmounts } = terrain;
  const route = routes[scope.route];
  const grid = new WorldGrid();
  const field = installedField?.clone() ?? new FluidField(engineSize, engineSize);
  const xOf = (i: number) => i % engineSize;
  const yOf = (i: number) => Math.floor(i / engineSize);
  const amount = (i: number) => field.amountAt(xOf(i), yOf(i));
  const kind = (i: number) => field.kindAt(xOf(i), yOf(i));
  const sum = (region: readonly number[]) => region.reduce((n, i) => n + amount(i), 0);
  const unchanged = (region: readonly number[]) => region.every(i => amount(i) === initialAmounts[i]);
  const still = ROUTES.filter(r => r !== scope.route).flatMap(r => routes[r].active).concat(nest);
  const fits = field.width === engineSize && field.height === engineSize;
  for (let i = 0; i < terrain.cells.length; i += 1) {
    const x = xOf(i), y = yOf(i), tile = terrain.cells[i]!;
    grid.setCell(x, y, workbench?.[0]===x&&workbench[1]===y?{...tile,obj:502}:tile);
    if (installedField === undefined) {
      // Dry cells remain zero without queuing thousands of active cells.
      field.setCell(x, y, { elev: grid.elevAt(x, y), base: tile.base, solid: grid.isSolidAt(x, y),
        amount: initialAmounts[i] === 0 ? undefined : initialAmounts[i] });
    }
  }

  let phase: TrialPhase = 'ready';
  let fault: DiagnosticFault | null = null;
  let frame = 0;
  let tailOpenedAt: number | null = null;
  let sourceTransfer: SourceTransfer | null = null;
  let downstreamTransfer: DownstreamTransfer | null = null;
  let samples: HydraulicLevelSample[] = [];
  let headBefore = 0, routeBefore = 0, bodyBefore = 0, upstreamBefore = 0, downstreamBefore = 0;
  const open = new Set<number>();
  const isWithin = (v: number, low: number, high: number) => v >= low && v <= high;
  function fail(reason: DiagnosticFault): false {
    phase = 'inconclusive';
    fault = reason;
    return false;
  }
  function openGate(i: number) {
    const x = xOf(i), y = yOf(i);
    if (!gates.has(i) || open.has(i) || amount(i) !== 0 || !grid.isSolidAt(x, y)) return fail('safety');
    grid.setCell(x, y, BED);
    field.setCell(x, y, { elev: grid.elevAt(x, y), base: BED.base, solid: grid.isSolidAt(x, y) });
    open.add(i);
    return true;
  }
  function hardSafe() {
    if (!nest.every(i => isWithin(amount(i), 280, 650)) || !unchanged(still) ||
        field.totalConsumedByPhase !== 0 || field.totalConsumedLava !== 0) return false;
    let mass = 0;
    for (let i = 0; i < terrain.cells.length; i += 1) {
      const water = amount(i);
      if (!isWithin(water, 0, CAP)) return false;
      mass += water;
      if (water > 0 && (!wet.has(i) || (gates.has(i) && !open.has(i)) ||
          grid.isSolidAt(xOf(i), yOf(i)) || kind(i) !== FluidKind.WATER)) return false;
    }
    return mass === INITIAL_MASS;
  }
  function read(): HydraulicLevelSample {
    const [inlet, split, homes, nursery] = gauges.map(amount) as [number, number, number, number];
    return { frame, inlet, split, homes, nursery, nest: nest.map(amount) };
  }
  const sampleLevels = ({ inlet, split, homes, nursery, nest }: HydraulicLevelSample) =>
    [inlet, split, homes, nursery, ...nest];
  function inSupplyRange(sample: HydraulicLevelSample) {
    return isWithin(sample.inlet, 300, 900) && creekBayDownstreamInRange(sample) &&
      sample.nest.every(n => isWithin(n, 280, 650)) &&
      [...route.active, ...minimumRuns].every(i => amount(i) >= 200 && kind(i) === FluidKind.WATER);
  }
  const tailFrames = () => tailOpenedAt === null ? 0 : frame - tailOpenedAt;
  function trace() {
    return {
      fault, frame, tailFrames: tailFrames(),
      sourceTransfer: sourceTransfer === null ? null : { ...sourceTransfer },
      downstreamTransfer: downstreamTransfer === null ? null : { ...downstreamTransfer },
      stableSamples: samples.map(sample => ({ ...sample, nest: [...sample.nest] })),
      lastReading: read(), totalMilli: field.total(),
    };
  }

  function observedImage() {
    if (phase !== 'observed' || sourceTransfer === null ||
        downstreamTransfer === null || samples.length !== SAMPLE_COUNT || open.size !== 2 ||
        !open.has(route.source) || !open.has(route.tail) || !hardSafe() || field.pendingObj.length !== 0 ||
        !inSupplyRange(read())) return null;
    return {
      scope,
      field: field.clone(),
      gates: [route.source, route.tail].map(i => ({
        at: [xOf(i), yOf(i)] as const, before: terrain.cells[i]!, after: grid.fieldsAt(xOf(i), yOf(i)),
      })),
    };
  }
  return {
    phase: () => phase,
    diagnostic() {
      return { status: phase === 'observed' ? 'observed' as const : 'inconclusive' as const, scope, ...trace() };
    },
    // Keep the old in-process D2 commissioner courier-only.
    cloneObservedCandidate:()=>scope.route==='courier'?observedImage():null,
    cloneObservedRepair:()=>scope.route==='repair'&&workbench?observedImage():null,
    cloneObservedEcology:()=>scope.route==='ecology'&&workbench?observedImage():null,
    read() {
      const gate = (i: number) => ({ at: [xOf(i), yOf(i)] as const, object: grid.objIdAt(xOf(i), yOf(i)), amount: amount(i) });
      return { phase, sourceGate: gate(route.source), tailGate: gate(route.tail), ...trace() };
    },
    openSource() {
      if (phase !== 'ready') return false;
      const unmodified = fits && initialAmounts.every((value, i) => {
        const tile = grid.fieldsAt(xOf(i),yOf(i));
        return amount(i) === value && field.elev[i] === tile.elev && field.base[i] === tile.base &&
          field.solid[i] === (grid.isSolidAt(xOf(i), yOf(i)) ? 1 : 0);
      });
      if (!unmodified || !hardSafe() || field.pendingObj.length !== 0) return fail('safety');
      headBefore = sum(head);
      routeBefore = sum(route.active);
      bodyBefore = sum(route.body);
      if (!openGate(route.source)) return false;
      phase = 'source-flow';
      return true;
    },
    openTail() {
      if (phase !== 'source-ready') return false;
      upstreamBefore = sum(head) + sum(route.active);
      downstreamBefore = sum(downstream);
      if (!openGate(route.tail)) return false;
      tailOpenedAt = frame;
      phase = 'tail-flow';
      return true;
    },
    step() {
      if (phase !== 'source-flow' && phase !== 'tail-flow') return false;
      frame += 1;
      const report = field.step(FLUID_CELL_BUDGET);
      if (report.deferredCells > 0) samples = [];
      if (report.phaseChanges !== 0 || !hardSafe()) return fail('safety');
      const current = report.deferredCells === 0;
      if (phase === 'source-flow') {
        if (!unchanged(downstream)) return fail('safety');
        const headLoss = headBefore - sum(head), routeGain = sum(route.active) - routeBefore;
        const routeBedGain = sum(route.body) - bodyBefore;
        if (current && headLoss >= 128 && headLoss === routeGain && routeBedGain >= 64) {
          sourceTransfer = { frame, headLoss, routeGain, routeBedGain };
          phase = 'source-ready';
        } else if (frame >= SOURCE_STEPS) return fail('source-timeout');
        return true;
      }
      const upstreamLoss = upstreamBefore - sum(head) - sum(route.active);
      const downstreamGain = sum(downstream) - downstreamBefore;
      if (current && downstreamGain >= 192 && downstreamGain === upstreamLoss) {
        downstreamTransfer = { frame, upstreamLoss, downstreamGain };
      } else {
        downstreamTransfer = null;
        samples = [];
      }
      if (tailFrames() % SAMPLE_EVERY === 0 && current) {
        const sample = read();
        if (downstreamTransfer === null || !inSupplyRange(sample)) {
          samples = [];
        } else {
          const previous = samples.at(-1);
          if (previous !== undefined && (frame - previous.frame !== SAMPLE_EVERY ||
              sampleLevels(previous).some((v, i) => Math.abs(v - sampleLevels(sample)[i]!) > MAX_LEVEL_CHANGE))) {
            samples = [];
          }
          samples.push(sample);
          if (samples.length === SAMPLE_COUNT) {
            phase = 'observed';
            return true;
          }
        }
      }
      return tailFrames() >= TAIL_STEPS ? fail('tail-timeout') : true;
    },
  };
}
