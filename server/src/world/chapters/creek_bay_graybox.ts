/**
 * R2 CH01 静态灰盒合同 —— 只给独立工程判据消费，不接生产装配。
 * 数据源：docs/DESIGN-R2-CH01-GRAYBOX.md §1/4/6、配套资源账和状态合同。
 * 坐标为局部安全站位，边只证明图的连通和长度；不生成地形、碰撞、水、物品或存档。
 * `storybook-r2-preview@1` 是清单键，不是房间 ID，也不是旧生成器的 WorldForm。
 */

export type GrayboxCell = readonly [x: number, y: number];
export type CreekBayService = 'home-wheel' | 'post-ferry';
export type CreekBayRoute = 'repair' | 'courier' | 'ecology';
type EdgeKind = 'road' | 'shortcut' | 'arena-entry' | 'arena-local' | 'arena-exit';

export interface CreekBayNode {
  readonly id: string;
  readonly at: GrayboxCell;
  readonly domain: 'public' | 'arena';
}

export interface CreekBayEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly via: readonly GrayboxCell[];
  readonly steps: number;
  readonly kind: EdgeKind;
  /** 仅常态主图中的标明可关闭段才允许被单段失效夹具移除。 */
  readonly closable: boolean;
  readonly service?: CreekBayService;
}

export interface CreekBayRoutePlan {
  readonly id: CreekBayRoute;
  readonly start: string;
  readonly operatingNode: string;
  readonly device: GrayboxCell;
  readonly flowPath: readonly [inlet: 'inlet', channel: string, split: 'split'];
  /** 已批准的三条路线都需要实际开通水道，不因战斗或文字完成直接汇合。 */
  readonly completion: 'verified-flow';
  readonly requiresExternalModel: boolean;
  readonly requiresBossVictory: boolean;
}

export interface CreekBayManifest {
  readonly contentKey: string;
  readonly chapter: string;
  readonly size: GrayboxCell;
  readonly entry: string;
  readonly nodes: readonly CreekBayNode[];
  readonly edges: readonly CreekBayEdge[];
  readonly roleEdges: { readonly 'safe-return': string; readonly 'upper-track': string };
  readonly water: {
    readonly inlet: { readonly at: GrayboxCell };
    readonly split: { readonly at: GrayboxCell };
    readonly recipients: readonly { readonly id: string; readonly at: GrayboxCell }[];
    readonly routes: readonly CreekBayRoutePlan[];
    readonly convergence: 'minimum-supply';
  };
}

const publicNode = (id: string, at: GrayboxCell): CreekBayNode => ({ id, at, domain: 'public' });
const arenaNode = (id: string, at: GrayboxCell): CreekBayNode => ({ id, at, domain: 'arena' });
const road = (
  id: string, from: string, to: string, via: readonly GrayboxCell[], steps: number, closable: boolean,
): CreekBayEdge => ({ id, from, to, via, steps, kind: 'road', closable });
const gated = (
  id: string, from: string, to: string, via: readonly GrayboxCell[], steps: number,
  kind: Exclude<EdgeKind, 'road'>, service?: CreekBayService,
): CreekBayEdge => ({ id, from, to, via, steps, kind, closable: false, ...(service ? { service } : {}) });

export const CREEK_BAY_GRAYBOX: CreekBayManifest = {
  contentKey: 'storybook-r2-preview@1',
  chapter: 'creek-bay',
  size: [96, 72],
  entry: 'west-entry',
  nodes: [
    publicNode('west-boundary', [0, 34]),
    publicNode('west-entry', [6, 34]),
    publicNode('fork-bay', [24, 32]),
    publicNode('workshop', [28, 16]),
    publicNode('post-fork', [38, 45]),
    publicNode('post-office', [38, 49]),
    publicNode('upper-gate', [56, 21]),
    publicNode('dam-lookout', [74, 29]),
    publicNode('nest-lookout', [65, 51]),
    publicNode('post-ferry', [87, 55]),
    publicNode('north-dike', [88, 12]),
    publicNode('east-boundary', [95, 55]),
    publicNode('north-boundary', [88, 0]),
    arenaNode('optional-arena-gate', [80, 31]),
    arenaNode('optional-arena-retreat', [88, 41]),
  ],
  edges: [
    road('R00', 'west-boundary', 'west-entry', [], 6, false),
    road('R01', 'west-entry', 'fork-bay', [[24, 34]], 20, false),
    road('R02', 'fork-bay', 'workshop', [[24, 20], [28, 20]], 20, true),
    road('R03', 'fork-bay', 'post-fork', [[24, 45]], 27, true),
    road('R04', 'post-fork', 'post-office', [], 4, true),
    road('R05', 'workshop', 'upper-gate', [[42, 16], [42, 21]], 33, true),
    road('R06', 'upper-gate', 'dam-lookout', [[62, 21], [62, 25], [74, 25]], 26, true),
    road('R07', 'post-office', 'nest-lookout', [[58, 49], [58, 51]], 29, true),
    road('R08', 'nest-lookout', 'post-ferry', [[80, 51], [80, 55]], 26, false),
    road('R09', 'upper-gate', 'north-dike', [[56, 12]], 41, false),
    road('R10', 'workshop', 'post-fork', [[32, 16], [32, 39], [38, 39]], 39, true),
    road('R11', 'post-fork', 'upper-gate', [[48, 45], [48, 34], [55, 34], [55, 27], [56, 27]], 42, true),
    road('R12', 'dam-lookout', 'nest-lookout', [[69, 29], [69, 42], [65, 42]], 31, true),
    road('R13', 'post-ferry', 'east-boundary', [], 8, false),
    road('R14', 'north-dike', 'north-boundary', [], 12, false),
    gated('S1', 'fork-bay', 'upper-gate', [[52, 32], [52, 26], [56, 26]], 43, 'shortcut', 'home-wheel'),
    gated('S2', 'upper-gate', 'post-ferry', [[76, 21], [76, 43], [87, 43]], 65, 'shortcut', 'post-ferry'),
    gated('B1', 'dam-lookout', 'optional-arena-gate', [[80, 29]], 8, 'arena-entry'),
    gated('B2', 'optional-arena-gate', 'optional-arena-retreat', [[80, 35], [88, 35]], 18, 'arena-local'),
    gated('B3', 'optional-arena-retreat', 'post-ferry', [[88, 49], [87, 49]], 15, 'arena-exit'),
  ],
  roleEdges: { 'safe-return': 'R01', 'upper-track': 'R06' },
  water: {
    inlet: { at: [54, 10] },
    split: { at: [57, 40] },
    recipients: [
      { id: 'homes', at: [48, 43] },
      { id: 'nursery', at: [61, 48] },
      { id: 'nest-pool', at: [70, 56] },
    ],
    routes: [
      {
        id: 'repair', start: 'workshop', operatingNode: 'upper-gate', device: [54, 22],
        flowPath: ['inlet', 'control-canal', 'split'], completion: 'verified-flow', requiresExternalModel: false, requiresBossVictory: false,
      },
      {
        id: 'courier', start: 'post-office', operatingNode: 'upper-gate', device: [57, 21],
        flowPath: ['inlet', 'sluice', 'split'], completion: 'verified-flow', requiresExternalModel: false, requiresBossVictory: false,
      },
      {
        id: 'ecology', start: 'nest-lookout', operatingNode: 'dam-lookout', device: [73, 29],
        flowPath: ['inlet', 'old-spill', 'split'], completion: 'verified-flow', requiresExternalModel: false, requiresBossVictory: false,
      },
    ],
    convergence: 'minimum-supply',
  },
};

/** 备件按走到的安全检点签收；这些是设计线路，不是客户端可声称的过路回执。 */
export const CREEK_BAY_COURIER_PATHS = [
  { blocked: null, stops: ['post-office', 'post-fork', 'upper-gate'], steps: 46 },
  { blocked: 'R11', stops: ['post-office', 'post-fork', 'workshop', 'upper-gate'], steps: 76 },
  { blocked: 'R04', stops: ['post-office', 'nest-lookout', 'dam-lookout', 'upper-gate'], steps: 86 },
] as const;

export interface CreekBayWalkOptions {
  /** 一次仅模拟一条获准关闭的基础边，不修改蓝图。 */
  readonly closedRoad?: string;
  readonly services?: readonly CreekBayService[];
  readonly arenaActive?: boolean;
}

function canTraverse(edge: CreekBayEdge, forward: boolean, options: CreekBayWalkOptions): boolean {
  switch (edge.kind) {
    case 'road': return edge.id !== options.closedRoad;
    case 'shortcut': return edge.service !== undefined && options.services?.includes(edge.service) === true;
    case 'arena-entry': return !forward || options.arenaActive === true;
    case 'arena-local': return options.arenaActive === true;
    case 'arena-exit': return forward;
  }
}

/** 蓝图图距：不把交叉的线段自动接成新边，也不猜实际物理可达。 */
export function creekBayDistances(
  manifest: CreekBayManifest, start: string, options: CreekBayWalkOptions = {},
): ReadonlyMap<string, number> {
  if (options.closedRoad !== undefined && !manifest.edges.some(
    (edge) => edge.id === options.closedRoad && edge.kind === 'road' && edge.closable,
  )) throw new Error('不是获准关闭的基础边: ' + options.closedRoad);

  const unsettled = new Set(manifest.nodes.map((n) => n.id));
  if (!unsettled.has(start)) return new Map();
  const distance = new Map([[start, 0]]);
  while (unsettled.size) {
    let here: string | undefined;
    let best = Infinity;
    for (const id of unsettled) {
      const n = distance.get(id) ?? Infinity;
      if (n < best) { here = id; best = n; }
    }
    if (here === undefined) break;
    unsettled.delete(here);
    for (const edge of manifest.edges) {
      const forward = edge.from === here;
      if (!forward && edge.to !== here) continue;
      const there = forward ? edge.to : edge.from;
      if (!unsettled.has(there) || !canTraverse(edge, forward, options)) continue;
      const next = best + edge.steps;
      if (next < (distance.get(there) ?? Infinity)) distance.set(there, next);
    }
  }
  return distance;
}

function inBounds([x, y]: GrayboxCell, [width, height]: GrayboxCell): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < width && y < height;
}

const PROTECTED_ROADS = ['R00', 'R01', 'R08', 'R09', 'R13', 'R14'] as const;
const DECLARED_CHANNELS: Readonly<Record<CreekBayRoute, string>> = {
  repair: 'control-canal', courier: 'sluice', ecology: 'old-spill',
};
const DECLARED_RECIPIENTS = ['homes', 'nursery', 'nest-pool'] as const;

/** 返回可复盘的违例。纯函数；几何事实、结构安全和水路关系分开，未声明真实模拟通过。 */
export function validateCreekBayGraybox(manifest: CreekBayManifest): readonly string[] {
  const errors: string[] = [];
  if (manifest.contentKey !== 'storybook-r2-preview@1' || manifest.chapter !== 'creek-bay') errors.push('identity');
  if (manifest.size[0] !== 96 || manifest.size[1] !== 72) errors.push('local-bounds');
  const nodes = new Map<string, CreekBayNode>();
  const cells = new Set<string>();
  for (const node of manifest.nodes) {
    if (nodes.has(node.id)) errors.push('duplicate-node:' + node.id);
    if (!inBounds(node.at, manifest.size)) errors.push('node-bounds:' + node.id);
    const cell = node.at.join(',');
    if (cells.has(cell)) errors.push('duplicate-cell:' + node.id);
    cells.add(cell);
    nodes.set(node.id, node);
  }
  if (nodes.get(manifest.entry)?.domain !== 'public') errors.push('entry');
  const edges = new Map<string, CreekBayEdge>();
  const services = new Set<CreekBayService>();
  for (const edge of manifest.edges) {
    if (edges.has(edge.id)) errors.push('duplicate-edge:' + edge.id);
    edges.set(edge.id, edge);
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    if (!from || !to || from === to) { errors.push('edge-endpoint:' + edge.id); continue; }

    if (edge.kind === 'road' || edge.kind === 'shortcut') {
      if (from.domain !== 'public' || to.domain !== 'public') errors.push('edge-public:' + edge.id);
    } else if ((edge.kind === 'arena-entry' && (from.domain !== 'public' || to.domain !== 'arena'))
      || (edge.kind === 'arena-local' && (from.domain !== 'arena' || to.domain !== 'arena'))
      || (edge.kind === 'arena-exit' && (from.domain !== 'arena' || to.domain !== 'public'))) {
      errors.push('edge-arena:' + edge.id);
    }
    if (edge.kind === 'shortcut' && (edge.service === 'home-wheel' || edge.service === 'post-ferry')) {
      if (services.has(edge.service)) errors.push('duplicate-service:' + edge.service);
      services.add(edge.service);
    } else if (edge.kind === 'shortcut' || edge.service !== undefined) errors.push('edge-service:' + edge.id);
    if (edge.closable && edge.kind !== 'road') errors.push('edge-closure:' + edge.id);

    let last = from.at;
    let length = 0;
    for (const cell of [...edge.via, to.at]) {
      if (!inBounds(cell, manifest.size)) errors.push('edge-bounds:' + edge.id);
      const dx = Math.abs(last[0] - cell[0]);
      const dy = Math.abs(last[1] - cell[1]);
      if ((dx === 0) === (dy === 0)) errors.push('edge-orthogonal:' + edge.id);
      length += dx + dy;
      last = cell;
    }
    if (!Number.isInteger(edge.steps) || edge.steps <= 0 || length !== edge.steps) errors.push('edge-length:' + edge.id);
  }
  if (manifest.roleEdges['safe-return'] !== 'R01' || manifest.roleEdges['upper-track'] !== 'R06') errors.push('road-roles');
  for (const id of PROTECTED_ROADS) {
    const edge = edges.get(id);
    if (edge?.kind !== 'road' || edge.closable) errors.push('protected-road:' + id);
  }
  for (const service of ['home-wheel', 'post-ferry'] as const) {
    if (!services.has(service)) errors.push('missing-service:' + service);
  }

  const water = manifest.water;
  if (water.convergence !== 'minimum-supply') errors.push('convergence');
  if (!inBounds(water.inlet.at, manifest.size) || !inBounds(water.split.at, manifest.size)
    || water.inlet.at.join(',') === water.split.at.join(',')) errors.push('water-anchors');
  const recipients = new Set<string>();
  for (const recipient of water.recipients) {
    if (recipients.has(recipient.id) || !inBounds(recipient.at, manifest.size)) errors.push('water-recipient:' + recipient.id);
    recipients.add(recipient.id);
  }
  for (const id of DECLARED_RECIPIENTS) if (!recipients.has(id)) errors.push('missing-recipient:' + id);
  const routes = new Set<string>();
  for (const route of water.routes) {
    if (routes.has(route.id) || route.flowPath[0] !== 'inlet' || route.flowPath[2] !== 'split'
      || DECLARED_CHANNELS[route.id] !== route.flowPath[1]) errors.push('water-channel:' + route.id);
    routes.add(route.id);
    const operatingNode = nodes.get(route.operatingNode);
    if (nodes.get(route.start)?.domain !== 'public' || operatingNode?.domain !== 'public'
      || !inBounds(route.device, manifest.size)
      || Math.hypot(operatingNode.at[0] - route.device[0], operatingNode.at[1] - route.device[1]) > 2.5) {
      errors.push('water-access:' + route.id);
    }
    if (route.completion !== 'verified-flow' || route.requiresExternalModel || route.requiresBossVictory) {
      errors.push('water-gate:' + route.id);
    }
  }
  for (const id of Object.keys(DECLARED_CHANNELS)) if (!routes.has(id)) errors.push('missing-route:' + id);

  // 无效长度、节点或域不再参与图推导；真正通行不变量在结构合法后核对。
  if (errors.length > 0) return errors;
  const publicNodes = manifest.nodes.filter((node) => node.domain === 'public');
  for (const closedRoad of [undefined, ...manifest.edges.filter((edge) => edge.closable).map((edge) => edge.id)]) {
    const options: CreekBayWalkOptions = closedRoad === undefined ? {} : { closedRoad };
    const reachable = creekBayDistances(manifest, manifest.entry, options);
    for (const node of publicNodes) {
      if (!reachable.has(node.id)) errors.push('safe-return:' + (closedRoad ?? 'open') + ':' + node.id);
    }
    for (const node of manifest.nodes.filter((node) => node.domain === 'arena')) {
      if (reachable.has(node.id)) errors.push('arena-leak:' + (closedRoad ?? 'open') + ':' + node.id);
      if (!creekBayDistances(manifest, node.id, options).has(manifest.entry)) {
        errors.push('arena-no-exit:' + (closedRoad ?? 'open') + ':' + node.id);
      }
    }
  }
  return errors;
}
