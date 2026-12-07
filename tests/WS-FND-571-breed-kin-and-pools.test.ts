/**
 * WS-FND-571 · 繁衍的近亲判定边界与名字 / 词条池(b4 覆盖缺口 #2、#3)。
 *
 * 缺口:`npc_breed.ts` 的 `isCloseKin` 只经 `tryBreed` 被 WS-FND-212 间接碰到两条正例(父母—子女、同父同母),
 * 它的注释写明「祖孙、叔侄、半血缘均不拦」是设计决定,但没有任何判据钉住这些「不拦」的边;
 * 判成「拦」会让屏幕上的居民永远生不出孩子,判成「不拦」会让亲子 / 同胞生出孩子,两种错都没有报错。
 * 名字池 / 词条池与四个概率常量同样零提及:池里混进重复项会让孩子重名概率悄悄变高,概率越界会让「变异 / 双词条」永远发生或永远不发生。
 *
 * 判据:
 *   1 父母—子女(任一方向)是近亲
 *   2 同父同母的兄弟姐妹是近亲,与双亲在 `parents` 里的书写顺序无关
 *   3 ★ 不拦的边:半血缘、祖孙、叔侄、两位创始人(`parents` 为空)、只记了一位双亲的同胞、双亲数不是 2 的行
 *   4 对称性:交换两个参数结果不变
 *   5 ★ 纯函数:不改入参(`parents` 不被就地排序)
 *   6 名字池与词条池:非空、元素是非空字符串、无重复
 *   7 四个概率常量在 (0, 1) 内,基因突变幅度是正整数
 *
 * 测试回调全部同步(harness 的 `test()` 不等待 async)。
 *
 * 运行:`node tests/WS-FND-571-breed-kin-and-pools.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS)
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import {
  BREED_GENE_MUTATION_CHANCE,
  BREED_GENE_MUTATION_SPAN,
  BREED_NAME_POOL,
  BREED_TRAIT_MUTATION_CHANCE,
  BREED_TRAIT_POOL,
  BREED_TWO_TRAITS_CHANCE,
  isCloseKin,
} from '../server/src/npc/npc_breed.ts';
import type { NpcRow } from '../server/src/npc/livingworld_types.ts';

function row(npcId: string, parents: string[]): NpcRow {
  return {
    npcId, roomId: 'r_p571', name: npcId, stage: 'ADULT', level: 1, xp: 0,
    classes: {}, traits: [], parents, homeRoomId: null, state: {},
  };
}

test('FND571-1 父母—子女是近亲,两个方向都拦', () => {
  const mom = row('npc_m', []);
  const kid = row('npc_k', ['npc_d', 'npc_m']);
  eq(isCloseKin(mom, kid), true, '双亲在前');
  eq(isCloseKin(kid, mom), true, '子女在前');
});

test('FND571-2 同父同母的兄弟姐妹是近亲,与双亲书写顺序无关', () => {
  const a = row('npc_a', ['npc_m', 'npc_d']);
  const b = row('npc_b', ['npc_d', 'npc_m']);
  eq(isCloseKin(a, b), true, '书写顺序相反');
  eq(isCloseKin(b, a), true, '交换参数');
  const c = row('npc_c', ['npc_m', 'npc_d']);
  eq(isCloseKin(a, c), true, '书写顺序相同');
});

test('FND571-3 ★ 设计上不拦的边:半血缘 / 祖孙 / 叔侄 / 创始人 / 单亲记录 / 双亲数不是 2', () => {
  const full = row('npc_a', ['npc_d', 'npc_m']);
  eq(isCloseKin(full, row('npc_h', ['npc_d', 'npc_x'])), false, '半血缘(共一位双亲)不拦');
  eq(isCloseKin(row('npc_gp', []), row('npc_gc', ['npc_p1', 'npc_p2'])), false, '祖辈与孙辈(祖辈不在孙辈的 parents 里)不拦');
  eq(isCloseKin(row('npc_u', ['npc_gp1', 'npc_gp2']), row('npc_n', ['npc_a', 'npc_w'])), false, '叔侄(叔叔是侄子某位双亲的同胞,不在侄子的 parents 里,双亲集合也不同)不拦');
  eq(isCloseKin(row('npc_f1', []), row('npc_f2', [])), false, '两位创始人(parents 都空)不拦');
  eq(isCloseKin(row('npc_s1', ['npc_m']), row('npc_s2', ['npc_m'])), false, '各只记了同一位双亲:不是「恰有两位」⇒ 不拦');
  eq(isCloseKin(row('npc_t1', ['npc_m', 'npc_d', 'npc_e']), row('npc_t2', ['npc_m', 'npc_d', 'npc_e'])), false, '双亲数为 3 ⇒ 不拦');
  eq(isCloseKin(row('npc_o1', ['npc_m', 'npc_d']), row('npc_o2', ['npc_m'])), false, '一方两位、一方一位 ⇒ 不拦');
  /* 一方恰两位、另一方三位且排序后前两位相同:只有「两侧双亲数都校验」才不会误判成近亲(两个参数顺序都要验)。 */
  const two = row('npc_p1', ['npc_m', 'npc_d']);
  const three = row('npc_p2', ['npc_d', 'npc_m', 'npc_x']);
  eq(isCloseKin(two, three), false, '两位 vs 三位(前两位相同)⇒ 不拦');
  eq(isCloseKin(three, two), false, '三位 vs 两位(前两位相同)⇒ 不拦');
});

test('FND571-4 对称:交换两个参数结果不变', () => {
  const rows = [
    row('npc_m', []), row('npc_d', []),
    row('npc_a', ['npc_d', 'npc_m']), row('npc_b', ['npc_m', 'npc_d']),
    row('npc_h', ['npc_d', 'npc_x']), row('npc_s', ['npc_m']),
  ];
  for (const x of rows) for (const y of rows) {
    if (x === y) continue;
    eq(isCloseKin(x, y), isCloseKin(y, x), `${x.npcId} ↔ ${y.npcId} 对称`);
  }
});

test('FND571-5 ★ 纯函数:不改入参(parents 不被就地排序)', () => {
  const a = row('npc_a', ['npc_z', 'npc_a1']);
  const b = row('npc_b', ['npc_a1', 'npc_z']);
  isCloseKin(a, b);
  eq(a.parents, ['npc_z', 'npc_a1'], 'a 的 parents 原序不变');
  eq(b.parents, ['npc_a1', 'npc_z'], 'b 的 parents 原序不变');
});

test('FND571-6 名字池与词条池:非空、元素是非空字符串、无重复', () => {
  for (const [label, pool] of [['名字池', BREED_NAME_POOL], ['词条池', BREED_TRAIT_POOL]] as const) {
    ok(pool.length > 0, `${label}非空`);
    for (const s of pool) ok(typeof s === 'string' && s.trim().length > 0, `${label}元素是非空字符串(${JSON.stringify(s)})`);
    eq(new Set(pool).size, pool.length, `${label}无重复`);
  }
});

test('FND571-7 四个概率常量在 (0, 1) 内,基因突变幅度是正整数', () => {
  for (const [label, p] of [
    ['词条变异', BREED_TRAIT_MUTATION_CHANCE],
    ['双词条', BREED_TWO_TRAITS_CHANCE],
    ['基因变异', BREED_GENE_MUTATION_CHANCE],
  ] as const) ok(p > 0 && p < 1, `${label}概率 ${p} 在 (0, 1) 内`);
  ok(Number.isInteger(BREED_GENE_MUTATION_SPAN) && BREED_GENE_MUTATION_SPAN > 0, '基因突变幅度是正整数');
});

report('WS-FND-571');
