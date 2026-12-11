/**
 * WS-FND-676:预设合成配方的依赖图形状(recfix 车道,判据 b)。
 *
 * 为什么有这条判据:配方图是「产物 → 输入」的有向图。并入死端原料只该给图**加叶子边**
 * (原料本身没有配方,深度恒为 0),不该制造环,也不该把最长链拉长 ——
 * 链越长,玩家越要先做一串中间件才能碰到成品,而用户要的是「合理」且「路线丰富」,不是「更绕」。
 *
 * 钉三件事(期望值全部是本文件里的字面量,不从被测实现取):
 *   1 图无环;
 *   2 最长链 4 层(基线实测 4,不许变长);被改的五件各自的链深逐个钉死;
 *   3 依赖边总数 = 基线 493 + 本轮新增的 5 条 = 498(多一条少一条都要有人解释)。
 *
 * 层数口径:没有 `recipe` 的物品是 0 层;有配方的 = 1 + 输入里最深的那一层。
 */

import { test, ok, eq, report } from '../shared/testing/harness.ts';
import { ITEM_BY_ID, ITEM_LIST } from '../shared/constants/items.ts';

/** 基线(起点 ff5d684)的依赖边总数。 */
const BASE_EDGES = 493;
/** 本轮并入的原料条数:733+752、730+752、717+753、619+746、613+747。 */
const ADDED_EDGES = 5;
/** 基线最长链层数。 */
const MAX_DEPTH_BASE = 4;

/** 被改五件各自的链深(并入的原料是 0 层叶子,所以与基线相同)。 */
const DEPTH_EXPECT: Readonly<Record<number, number>> = { 613: 2, 619: 2, 717: 1, 730: 2, 733: 1 };

/** 求深度;`stack` 里已有该点 ⇒ 成环,返回 `-1`。 */
function depthOf(id: number, memo: Map<number, number>, stack: Set<number>): number {
  const hit = memo.get(id);
  if (hit !== undefined) return hit;
  const def = ITEM_BY_ID.get(id);
  if (def === undefined || def.recipe === undefined) { memo.set(id, 0); return 0; }
  if (stack.has(id)) return -1;
  stack.add(id);
  let deepest = 0;
  for (const k of Object.keys(def.recipe)) {
    const d = depthOf(Number(k), memo, stack);
    if (d < 0) { stack.delete(id); return -1; }
    deepest = Math.max(deepest, d);
  }
  stack.delete(id);
  memo.set(id, deepest + 1);
  return deepest + 1;
}

const MEMO = new Map<number, number>();
const DEPTHS = ITEM_LIST.map((d) => depthOf(d.id, MEMO, new Set<number>()));

test('FND676-1 配方图无环', () => {
  const cyclic = ITEM_LIST.filter((_, i) => DEPTHS[i] < 0).map((d) => d.id);
  eq(cyclic, [], '这些物品处在环上');
});

test('FND676-2 最长链不超过基线的 4 层,且仍是 4 层', () => {
  const max = Math.max(...DEPTHS);
  ok(max <= MAX_DEPTH_BASE, `最长链 ${max} 层,超过基线 ${MAX_DEPTH_BASE}`);
  eq(max, MAX_DEPTH_BASE, '最长链层数变了:并入叶子原料不该缩短它');
});

test('FND676-3 被改的五件各自的链深逐个钉死', () => {
  for (const [id, want] of Object.entries(DEPTH_EXPECT)) {
    eq(MEMO.get(Number(id)), want, `${id} 链深`);
  }
  for (const id of [746, 747, 752, 753]) eq(MEMO.get(id), 0, `${id} 是叶子原料(0 层)`);
});

test('FND676-4 依赖边总数 = 基线 493 + 新增 5', () => {
  let edges = 0;
  for (const d of ITEM_LIST) edges += Object.keys(d.recipe ?? {}).length;
  eq(edges, BASE_EDGES + ADDED_EDGES, '依赖边总数');
});

test('FND676-5 配方里的每个输入 id 都存在于内容表,件数是正整数', () => {
  for (const d of ITEM_LIST) {
    for (const [k, n] of Object.entries(d.recipe ?? {})) {
      ok(ITEM_BY_ID.has(Number(k)), `${d.id} 的输入 #${k} 不在内容表里`);
      /* 523 的 `163: 0` 是基线登记项(craft.ts 对 0 件项有特判),不在本车道范围:单独放行并钉死 */
      if (d.id === 523 && Number(k) === 163) { eq(n, 0, '523 的 163 是 0 件登记项'); continue; }
      ok(Number.isInteger(n) && n > 0, `${d.id} 的输入 #${k} 件数 ${n} 不是正整数`);
    }
  }
});

report('WS-FND-676');
