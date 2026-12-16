/**
 * WS-FND-723 · R2 溪湾首章的静态工程合同。
 * 只运行离线数据/图判据，零 DB、服务器、用户体验或生成器接线。
 * 运行：node tests/WS-FND-723-r2-creek-bay-graybox.test.ts
 */
import { eq, includes, ok, report, test } from '../shared/testing/harness.ts';
import {
  CREEK_BAY_COURIER_PATHS, CREEK_BAY_GRAYBOX, creekBayDistances, validateCreekBayGraybox, type CreekBayManifest,
} from '../server/src/world/chapters/creek_bay_graybox.ts';

const map = CREEK_BAY_GRAYBOX;
const entry = map.entry;
const base = map.nodes.filter((node) => node.domain === 'public');
const closable = map.edges.filter((edge) => edge.closable).map((edge) => edge.id);
const withEdges = (edges: CreekBayManifest['edges']): CreekBayManifest => ({ ...map, edges });

test('FND723-1 首章身份与图层：研发键、96×72 局部边界、13 基础节点与 2 竞技节点', () => {
  eq(map.contentKey, 'storybook-r2-preview@1', '不与历史地图形态混用');
  eq(map.chapter, 'creek-bay');
  eq(map.size, [96, 72]);
  eq(base.length, 13);
  eq(map.nodes.length - base.length, 2);
  eq(map.edges.filter((edge) => edge.kind === 'road').length, 15);
  eq(map.edges.filter((edge) => edge.kind !== 'road').length, 5);
  eq(map.roleEdges, { 'safe-return': 'R01', 'upper-track': 'R06' });
  eq(validateCreekBayGraybox(map), [], '逐点边界、正交中心线、段长和图校验');
});

test('FND723-2 不靠任何捷径或竞技，西入口到 13 个公共点的步长与纸图一致', () => {
  const d = creekBayDistances(map, entry);
  eq(Object.fromEntries(d), {
    'west-entry': 0, 'west-boundary': 6, 'fork-bay': 20, workshop: 40, 'post-fork': 47,
    'post-office': 51, 'upper-gate': 73, 'nest-lookout': 80, 'dam-lookout': 99, 'post-ferry': 106,
    'north-dike': 114, 'east-boundary': 114, 'north-boundary': 126,
  });
});

test('FND723-3 9 个获准单封的场景里，所有公共节点仍双向抵达西入口', () => {
  eq(closable, ['R02', 'R03', 'R04', 'R05', 'R06', 'R07', 'R10', 'R11', 'R12']);
  for (const closedRoad of closable) {
    const forward = creekBayDistances(map, entry, { closedRoad });
    for (const node of base) {
      ok(forward.has(node.id), closedRoad + ' 封：进 ' + node.id);
      ok(creekBayDistances(map, node.id, { closedRoad }).has(entry), closedRoad + ' 封：返 ' + node.id);
    }
  }
});

test('FND723-4 受保护的路与场景门不是单封候选', () => {
  for (const closedRoad of ['R00', 'R01', 'R08', 'R09', 'R13', 'R14', 'S1', 'B1', 'bogus']) {
    let refused = false;
    try { creekBayDistances(map, entry, { closedRoad }); }
    catch (e) { refused = e instanceof Error && e.message.includes('不是获准关闭'); }
    ok(refused, '不准临封 ' + closedRoad);
  }
});

test('FND723-5 运备件三种路线与经过点、基本路程逐项相符', () => {
  eq(CREEK_BAY_COURIER_PATHS.map((p) => p.steps), [46, 76, 86]);
  for (const p of CREEK_BAY_COURIER_PATHS) {
    let sum = 0;
    for (let i = 1; i < p.stops.length; i += 1) {
      const a = p.stops[i - 1]!;
      const b = p.stops[i]!;
      const edge = map.edges.find((edge) => edge.kind === 'road' && edge.id !== p.blocked
        && ((edge.from === a && edge.to === b) || (edge.from === b && edge.to === a)));
      ok(edge, '货运从 ' + a + ' 到 ' + b + ' 有合法基础段');
      sum += edge!.steps;
    }
    eq(sum, p.steps, '运送需经过有效检查点');
    const d = creekBayDistances(map, 'post-office', p.blocked === null ? {} : { closedRoad: p.blocked });
    eq(d.get('upper-gate'), p.steps, '条件故障下的最短中心线');
  }
});

test('FND723-6 两服务各开自己的捷径，不依赖先恢复的另一支', () => {
  const toGate = (services: readonly ('home-wheel' | 'post-ferry')[]) =>
    creekBayDistances(map, 'fork-bay', { services }).get('upper-gate');
  const toFerry = (services: readonly ('home-wheel' | 'post-ferry')[]) =>
    creekBayDistances(map, 'upper-gate', { services }).get('post-ferry');
  eq([toGate([]), toFerry([])], [53, 83]);
  eq([toGate(['home-wheel']), toFerry(['home-wheel'])], [43, 83]);
  eq([toGate(['post-ferry']), toFerry(['post-ferry'])], [53, 65]);
  eq([toGate(['home-wheel', 'post-ferry']), toFerry(['home-wheel', 'post-ferry'])], [43, 65]);
});

test('FND723-7 竞技入口主动授权，B 与 O 的回路始终可退出', () => {
  const b = 'optional-arena-gate';
  const o = 'optional-arena-retreat';
  for (const id of [b, o]) {
    ok(!creekBayDistances(map, entry).has(id), '非参战者不走竞技捷径');
    ok(creekBayDistances(map, id).has(entry), '未开或结束时仍可退出');
    ok(creekBayDistances(map, entry, { arenaActive: true }).has(id), '主动入场路径存在');
  }
  eq(creekBayDistances(map, b).get('dam-lookout'), 8);
  eq(creekBayDistances(map, o).get('post-ferry'), 15);
});

test('FND723-8 三条地面解法各走自己的水道，恰合到同一最低供水', () => {
  eq(map.water.routes.map((r) => [r.id, ...r.flowPath]), [
    ['repair', 'inlet', 'control-canal', 'split'],
    ['courier', 'inlet', 'sluice', 'split'],
    ['ecology', 'inlet', 'old-spill', 'split'],
  ]);
  eq(map.water.convergence, 'minimum-supply');
  eq(map.water.recipients.map((r) => r.id), ['homes', 'nursery', 'nest-pool']);
  for (const route of map.water.routes) {
    for (const closedRoad of closable) {
      ok(creekBayDistances(map, entry, { closedRoad }).has(route.start), route.id + ' 还能出发');
      ok(creekBayDistances(map, route.start, { closedRoad }).has(route.operatingNode), route.id + ' 可到实际操作台');
    }
    eq(route.completion, 'verified-flow');
    ok(!route.requiresBossVictory && !route.requiresExternalModel, route.id + ' 没有胜利或外部模型闸');
  }
});

test('FND723-9 反例：越界、重复键、错站名、对角捷径和错段长都判违规', () => {
  const wrong = (edit: (edge: CreekBayManifest['edges'][number]) => CreekBayManifest['edges'][number]) =>
    validateCreekBayGraybox(withEdges(map.edges.map((edge) => edge.id === 'R01' ? edit(edge) : edge)));
  includes(wrong((edge) => ({ ...edge, via: [[96, 34], [24, 34]] })), 'edge-bounds:R01');
  includes(wrong((edge) => ({ ...edge, to: 'serves-nowhere' })), 'edge-endpoint:R01');
  includes(wrong((edge) => ({ ...edge, via: [[23, 33]] })), 'edge-orthogonal:R01');
  includes(wrong((edge) => ({ ...edge, steps: 19 })), 'edge-length:R01');
  includes(validateCreekBayGraybox({ ...map, nodes: [...map.nodes, map.nodes[0]!] }), 'duplicate-node:west-boundary');
  includes(validateCreekBayGraybox(withEdges([...map.edges, map.edges[0]!])), 'duplicate-edge:R00');
});

test('FND723-10 反例：坝台丢备用分支后再临封 R06，应识别回程断开', () => {
  const noSpare = withEdges(map.edges.filter((edge) => edge.id !== 'R12'));
  ok(creekBayDistances(noSpare, entry).has('dam-lookout'), '不封时仍能到，负例不是直接删坝台');
  includes(validateCreekBayGraybox(noSpare), 'safe-return:R06:dam-lookout');
});

test('FND723-11 反例：竞技出口删掉、公共桥加入临封、两服务共用同一解锁', () => {
  includes(validateCreekBayGraybox(withEdges(map.edges.filter((edge) => edge.id !== 'B3'))),
    'arena-no-exit:open:optional-arena-retreat');
  includes(validateCreekBayGraybox(withEdges(map.edges.map(
    (edge) => edge.id === 'R01' ? { ...edge, closable: true } : edge,
  ))), 'protected-road:R01');
  includes(validateCreekBayGraybox(withEdges(map.edges.map(
    (edge) => edge.id === 'S1' ? { ...edge, service: 'post-ferry' } : edge,
  ))), 'missing-service:home-wheel');
});

test('FND723-12 反例：错版本、路由漏一支、非真实水路、强制模型/胜利、操作点太远', () => {
  const water = map.water;
  const issues = (edit: (r: typeof water.routes[number]) => typeof water.routes[number]) =>
    validateCreekBayGraybox({ ...map, water: {
      ...water, routes: water.routes.map((r) => r.id === 'courier' ? edit(r) : r),
    } });
  includes(validateCreekBayGraybox({ ...map, contentKey: 'v2' }), 'identity');
  includes(validateCreekBayGraybox({ ...map, water: { ...water, routes: water.routes.slice(0, 2) } }), 'missing-route:ecology');
  includes(issues((r) => ({ ...r, flowPath: ['inlet', 'old-spill', 'split'] })), 'water-channel:courier');
  includes(issues((r) => ({ ...r, requiresExternalModel: true })), 'water-gate:courier');
  includes(issues((r) => ({ ...r, requiresBossVictory: true })), 'water-gate:courier');
  includes(issues((r) => ({ ...r, device: [1, 1] })), 'water-access:courier');
});

test('FND723-13 查距、选捷径和构造负例不会改动被引用的蓝图', () => {
  const before = JSON.stringify(map);
  creekBayDistances(map, entry, { services: ['home-wheel'], arenaActive: true });
  validateCreekBayGraybox(withEdges(map.edges.filter((edge) => edge.id !== 'R06')));
  eq(JSON.stringify(map), before);
});

process.exitCode = report('WS-FND-723  R2 溪湾首章静态蓝图');
