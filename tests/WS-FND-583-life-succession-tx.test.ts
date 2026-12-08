/**
 * WS-FND-583 · LIFE-B:席位更替事务与回滚。
 *
 * 更替 = 到寿的席位换在位者:席位行(id、名字、阶段、库存、关系、`state.brain`)永不归档,换的是 `state.life` 与继任者带来的等级 / 性格 / 双亲 / 基因。
 * 继任者:先亲子的成年孩子,再任一成年孩子(出生早的先、npcId 字典序破平),都没有就由哈希生成学徒。
 *
 * 判据:
 *   1 ★ 完整交接:席位原样部分不动、换的部分按规则换;孩子的库存转给席位、孩子归档(epitaph 写「接过了 X 的位置」)、史册一行;
 *     `state.breed` 里**只**多一个 `genes`,绝不带 `bornAtMs`、`bed`(设计稿 57.3 的陷阱),席位不进孩子名册、旧内核也不会把席位当孩子退隐
 *   2 继任顺序:亲子优先于非亲子 / 出生早的先 / npcId 破平 / CHILD 与别的席位不接位
 *   3 学徒兜底:没有候选时由哈希生成 1~2 个词条与一组基因;同输入同结果、换席位会变;没有双亲
 *   4 ★ 托管卡住:候选名下有未结托管 ⇒ 整体回滚(库存不被转走)、换下一位;全卡住 ⇒ 学徒
 *   5 ★ 故障注入:事务里任一写入点抛错 ⇒ 整体回滚(行、库存、归档、史册都原样),随后重试与对照运行逐字节相同(内存库与 sqlite 库)
 *   6 一拍一位:多位同时到寿每次只换一位,到点最早的先、同刻按 npcId;恰好到寿算到,差 1 毫秒不算
 *   7 非席位 / 没有 life 的席位不更替(带出生记录的成年孩子、CHILD、RETIRED、缺 life 的席位),`lifeBeat` 先补初值
 *   8 继任等级 = 前任 × 0.7 向下取整,且不低于继任孩子、不低于 1
 *   9 连续多代:代数递增、每代寿数按代数重算、史册每代一行;丢过 `life` 重数代数也不撞史册事件 id
 *
 * 运行:`/opt/node24/bin/node tests/WS-FND-583-life-succession-tx.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { nodeSqliteConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import { listBredChildren } from '../server/src/npc/breed_driver.ts';
import type { LivingWorldStore, NpcRow } from '../server/src/npc/livingworld_types.ts';
import {
  BREED_TRAIT_POOL, GAME_DAY_MS, readBreedState, retireDue, withBreedState,
  type BedRef, type BreedWorldPort,
} from '../server/src/npc/npc_breed.ts';

/* 动态引入并兜底「模块不存在」:改前代码没有这个文件,要红在具名断言上,而不是整进程崩(照 WS-FND-311)。 */
const lifeMod = await import('../server/src/npc/npc_life.ts').then((m) => m, () => null);
function life(): NonNullable<typeof lifeMod> {
  if (lifeMod === null) throw new Error('npc_life.ts 不存在(改前代码没有这个文件)');
  return lifeMod;
}

const ROOM = 'room_583';
const NOW = 3000 * GAME_DAY_MS;
const BERRY = 121;
const OTHER = 122;
const BRAIN = { v: 1, x: 10.5, y: 20.5, homeX: 10.5, homeY: 20.5, hp: 1, hunger: 0.2, energy: 0.9, social: 0.1, behavior: 'PATROL' };

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};
const STORES: ReadonlyArray<readonly [string, () => LivingWorldStore]> = [
  ['memory', () => createMemoryLivingWorldStore()],
  ['sqlite', () => createSqliteLivingWorldStore(nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:')))],
];

/** 旧内核只问这几件事;床位与互动都不相干。 */
const oldPort: BreedWorldPort = {
  findFreeBed: (): BedRef | null => null,
  reserveBed: (): boolean => false,
  releaseBed: (): void => {},
  isHealthy: (): boolean => true,
  isInCombat: (): boolean => false,
  lastPlayerInteractionMs: (): number | null => null,
};

function mkRow(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId, roomId: ROOM, name: `名_${npcId}`, stage: 'ADULT', level: 7, xp: 3,
    classes: { BLACKSMITH: 300 }, traits: [], parents: [], homeRoomId: null, state: {}, ...over,
  };
}

/** 恰好到寿的席位(第 0 任);自带快脑与繁衍冷却,用来看「原样」。 */
function seatRow(npcId: string, over: Partial<NpcRow> = {}): NpcRow {
  const span = life().lifeSpanMs(ROOM, npcId, 0);
  return mkRow(npcId, {
    state: {
      brain: { ...BRAIN },
      breed: { lastBredAtMs: 7 * GAME_DAY_MS, children: ['npc_kid_old'] },
      life: { generation: 0, bornAtMs: NOW - span, spanMs: span },
    },
    ...over,
  });
}

/** 繁衍出的成年孩子:带出生时刻、床位、基因与子女缓存(这些都不许被带到席位行上)。 */
function kid(npcId: string, bornAtMs: number, parents: string[], over: Partial<NpcRow> = {}): NpcRow {
  return mkRow(npcId, {
    level: 3, xp: 1, classes: { RANGER: 20 }, traits: ['好奇', '乐天'], parents,
    state: withBreedState({}, {
      bornAtMs, bed: { homeRoomId: 'room@4,4', bedKey: 'bed@6,6#0' }, genes: { skin: 11, hair: 22, outfit: 33 },
      children: ['npc_grandkid'], lastBredAtMs: 5,
    }),
    ...over,
  });
}

function build(mk: () => LivingWorldStore, kids: readonly NpcRow[] = [], seat: NpcRow = seatRow('npc_s')): LivingWorldStore {
  const store = mk();
  store.upsertNpc(seat);
  store.adjustNpcItem(seat.npcId, BERRY, 5);
  for (const k of kids) store.upsertNpc(k);
  return store;
}

/** 全库快照:行、库存、归档、史册;故障回滚与对照运行都拿它比。 */
function snap(store: LivingWorldStore): string {
  return JSON.stringify({
    rows: store.listNpcs(ROOM).map((r) => ({ r, items: store.npcItems(r.npcId) })),
    gen: store.listGenealogy(ROOM, 100),
    chron: store.listChronicle(ROOM, 100),
  });
}

/**
 * 倒序枚举的库:`listNpcs` 返回的顺序反过来,其余原样转发(库实现的方法都是闭包,不依赖 this)。
 * 内存库与 sqlite 库恰好都按 npcId 升序枚举,继任候选排序里「npcId 破平」这一支在它们上面是冗余的;
 * 倒序枚举下它才有牙,结果才不依赖库的枚举顺序。
 */
function reversedEnum(store: LivingWorldStore): LivingWorldStore {
  return { ...store, listNpcs: (roomId: string, stage?: NpcRow['stage']) => [...store.listNpcs(roomId, stage)].reverse() };
}

function thrown(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/* ───────── 1 完整交接 ───────── */

test('FND583-1 完整交接:席位原样部分不动、换的部分按规则换;孩子库存转给席位并归档、史册一行;breed 里只多 genes,不带 bornAtMs / bed', () => {
  const L = life();
  for (const [label, mk] of STORES) {
    const kidA = kid('npc_kid_a', NOW - 200 * GAME_DAY_MS, ['npc_s', 'npc_o']);
    const kidZ = kid('npc_kid_z', NOW - 100 * GAME_DAY_MS, ['npc_x', 'npc_y']);
    const store = build(mk, [kidA, kidZ]);
    store.adjustNpcItem('npc_kid_a', BERRY, 3);
    store.adjustNpcItem('npc_kid_a', OTHER, 2);
    const bystander = seatRow('npc_bystander', {
      state: { brain: { ...BRAIN }, life: { generation: 0, bornAtMs: NOW - 10, spanMs: L.lifeSpanMs(ROOM, 'npc_bystander', 0) } },
    });
    store.upsertNpc(bystander);
    const before = store.getNpc('npc_s')!;
    const bystanderBefore = snap(store);

    const rec = L.succeedOneSeat(store, ROOM, NOW);
    eq(rec, { seatId: 'npc_s', generation: 1, heirId: 'npc_kid_a' }, `${label}:更替记录(亲子优先于非亲子)`);

    const after = store.getNpc('npc_s')!;
    eq(after.npcId, before.npcId, `${label}:行 id 不动`);
    eq(after.name, before.name, `${label}:名字不动`);
    eq(after.stage, 'ADULT', `${label}:阶段不动`);
    eq(after.homeRoomId, before.homeRoomId, `${label}:homeRoomId 不动`);
    eq(after.classes, before.classes, `${label}:职业原样(传艺)`);
    eq(after.level, 4, `${label}:等级 = max(孩子 3, 前任 7 × 0.7 向下取整 4)`);
    eq(after.xp, 0, `${label}:经验归零`);
    eq(after.traits, ['好奇', '乐天'], `${label}:性格取继任孩子`);
    eq(after.parents, ['npc_o'], `${label}:双亲取继任孩子的并去掉本席位`);
    eq(after.state.brain, before.state.brain, `${label}:state.brain 原样(居民不瞬移)`);
    eq(after.state.breed, { lastBredAtMs: 7 * GAME_DAY_MS, children: ['npc_kid_old'], genes: { skin: 11, hair: 22, outfit: 33 } },
      `${label}:state.breed 保留自己的键,只多一个 genes`);
    eq(readBreedState(after.state).bornAtMs, undefined, `${label}:★ 没有 bornAtMs(否则会被当孩子)`);
    eq(readBreedState(after.state).bed, undefined, `${label}:★ 没有 bed(否则会被塞进孩子名册)`);
    eq(L.readLifeState(after.state), { generation: 1, bornAtMs: NOW, spanMs: L.lifeSpanMs(ROOM, 'npc_s', 1) }, `${label}:life 换成第 1 任`);
    eq(Object.keys(after.state).sort(), ['brain', 'breed', 'life'], `${label}:state 里只有这三个键`);

    eq(store.npcItems('npc_s'), [{ itemId: BERRY, count: 8 }, { itemId: OTHER, count: 2 }], `${label}:孩子库存全部转给席位`);
    eq(store.getNpc('npc_kid_a'), null, `${label}:孩子行归档`);
    eq(store.npcItems('npc_kid_a'), [], `${label}:孩子名下没有库存`);
    const g = store.getGenealogy('npc_kid_a');
    eq(g?.epitaph, '接过了名_npc_s的位置', `${label}:epitaph`);
    eq(g?.archivedAt, NOW, `${label}:归档时刻`);
    eq(g?.bequest, [{ itemId: BERRY, count: 3 }, { itemId: OTHER, count: 2 }], `${label}:遗赠清单 = 孩子的库存`);
    eq(g?.parents, ['npc_s', 'npc_o'], `${label}:归档行保留孩子的双亲`);
    eq(g?.children, ['npc_grandkid'], `${label}:归档行保留孩子的子女缓存`);

    const chron = store.listChronicle(ROOM, 10);
    eq(chron.length, 1, `${label}:史册一行`);
    ok(/^life_[0-9a-f]{16}$/.test(chron[0]!.eventId), `${label}:事件 id 是哈希,实得 ${chron[0]!.eventId}`);
    eq(chron[0]!.era, L.LIFE_CHRONICLE_ERA, `${label}:era`);
    eq(chron[0]!.actors, ['npc_s', 'npc_kid_a'], `${label}:actors = [席位, 孩子]`);
    eq(chron[0]!.createdAt, NOW, `${label}:史册时刻`);
    ok(chron[0]!.summary.includes('名_npc_s') && chron[0]!.summary.includes('名_npc_kid_a') && chron[0]!.summary.includes('第1任'), `${label}:一句话史册含席位名、孩子名、代数`);

    eq(store.getNpc('npc_kid_z'), kidZ, `${label}:没被选中的孩子原样`);
    eq(JSON.parse(bystanderBefore).rows.find((x: { r: NpcRow }) => x.r.npcId === 'npc_bystander').r, store.getNpc('npc_bystander'), `${label}:没到寿的席位原样`);
    eq(listBredChildren(store, ROOM).map((c) => c.npcId), ['npc_kid_z'], `${label}:★ 孩子名册里没有席位(只剩没被选中的孩子)`);
    const r = retireDue(store, oldPort, ROOM, NOW + 10_000 * GAME_DAY_MS, mulberry32(1));
    eq(r.retired.map((x) => x.npcId), ['npc_kid_z'], `${label}:★ 极晚的时刻旧内核也只退孩子,不退席位`);
    ok(store.getNpc('npc_s') !== null && store.getNpc('npc_bystander') !== null, `${label}:席位行都在`);
  }
});

/* ───────── 2 继任顺序 ───────── */

test('FND583-2 继任顺序:亲子优先 / 出生早的先 / npcId 破平;CHILD 与别的席位不接位', () => {
  const L = life();
  const T = NOW - 1000 * GAME_DAY_MS;
  const heirOf = (mk: () => LivingWorldStore, kids: readonly NpcRow[], extra: readonly NpcRow[] = []): string | null => {
    const store = build(mk, kids);
    for (const e of extra) store.upsertNpc(e);
    return L.succeedOneSeat(store, ROOM, NOW)?.heirId ?? 'NONE';
  };
  /* 每种库再各跑一遍倒序枚举:结果必须与枚举顺序无关(出生同刻按 npcId 字典序,而不是按库吐出来的先后)。 */
  const variants: ReadonlyArray<readonly [string, () => LivingWorldStore]> = STORES.flatMap(([label, mk]) => [
    [label, mk] as const,
    [`${label}(倒序枚举)`, () => reversedEnum(mk())] as const,
  ]);
  for (const [label, mk] of variants) {
    eq(heirOf(mk, [kid('npc_kid_1', T, ['p', 'q']), kid('npc_kid_2', T + 500 * GAME_DAY_MS, ['npc_s', 'q'])]), 'npc_kid_2',
      `${label}:亲子优先于非亲子(即使更晚出生)`);
    eq(heirOf(mk, [kid('npc_kid_1', T + 200, ['npc_s', 'q']), kid('npc_kid_2', T + 100, ['npc_s', 'q'])]), 'npc_kid_2', `${label}:同档出生早的先`);
    eq(heirOf(mk, [kid('npc_kid_b', T, ['npc_s', 'q']), kid('npc_kid_a', T, ['npc_s', 'q'])]), 'npc_kid_a', `${label}:出生同刻按 npcId 字典序`);
    eq(heirOf(mk, [kid('npc_kid_1', T + 300, ['p', 'q']), kid('npc_kid_2', T + 100, ['p', 'q'])]), 'npc_kid_2', `${label}:都不是亲子:出生早的先`);
    eq(heirOf(mk, [kid('npc_kid_c', T, ['npc_s', 'q'], { stage: 'CHILD' })]), 'NONE', `${label}:CHILD 不接位 ⇒ 学徒`);
    eq(heirOf(mk, [], [seatRow('npc_other_seat', { state: { brain: { ...BRAIN }, life: { generation: 0, bornAtMs: NOW - 5, spanMs: 10 * GAME_DAY_MS } } })]), 'NONE',
      `${label}:别的席位(没有出生记录)不是继任者 ⇒ 学徒`);
    eq(heirOf(mk, [kid('npc_kid_r', T, ['npc_s', 'q'], { stage: 'RETIRED' })]), 'NONE', `${label}:RETIRED 不接位`);
  }
});

/* ───────── 3 学徒兜底 ───────── */

test('FND583-3 学徒兜底:没有候选 ⇒ 哈希生成 1~2 个词条与基因、没有双亲;同输入同结果,换席位会变', () => {
  const L = life();
  const apprenticeOf = (mk: () => LivingWorldStore, id: string): NpcRow => {
    const store = build(mk, [], seatRow(id));
    eq(L.succeedOneSeat(store, ROOM, NOW)?.heirId, null, `${id}:学徒接位(heirId 为 null)`);
    return store.getNpc(id)!;
  };
  const seen = new Set<string>();
  const sizes = new Set<number>();
  const ids = ['npc_mayor', 'npc_smith', 'npc_cook', 'npc_farmer', 'npc_hermit', 'npc_miko', 'npc_baker', 'npc_miner'];
  for (const [label, mk] of STORES) {
    for (const id of ids) {
      const a = apprenticeOf(mk, id);
      const b = apprenticeOf(mk, id);
      eq(a, b, `${label}:${id} 同输入同结果`);
      ok(a.traits.length >= 1 && a.traits.length <= 2, `${label}:${id} 词条 1~2 个,实得 ${a.traits.length}`);
      ok(a.traits.every((t) => BREED_TRAIT_POOL.includes(t)), `${label}:${id} 词条都来自词条池`);
      eq(new Set(a.traits).size, a.traits.length, `${label}:${id} 词条不重复`);
      eq(a.parents, [], `${label}:${id} 学徒没有双亲`);
      const genes = readBreedState(a.state).genes;
      ok(genes !== undefined && [genes.skin, genes.hair, genes.outfit].every((v) => Number.isInteger(v) && v >= 0 && v <= 255), `${label}:${id} 基因是 0..255 的整数`);
      eq(readBreedState(a.state).bornAtMs, undefined, `${label}:${id} 没有 bornAtMs`);
      eq(readBreedState(a.state).bed, undefined, `${label}:${id} 没有 bed`);
      seen.add(JSON.stringify([a.traits, genes]));
      sizes.add(a.traits.length);
    }
  }
  eq([...sizes].sort(), [1, 2], `学徒的词条数 1 个与 2 个两种都出现过(不是恒为 1 个或恒为 2 个)`);
  ok(seen.size >= 5, `换席位学徒会变:${ids.length} 位里至少 5 种不同组合,实得 ${seen.size}`);
  const store = build(STORES[0]![1]);
  L.succeedOneSeat(store, ROOM, NOW);
  const chron = store.listChronicle(ROOM, 5);
  eq(chron[0]!.actors, ['npc_s'], '学徒接位的史册 actors 只有席位');
  ok(chron[0]!.summary.includes('学徒'), '学徒接位的史册写明是学徒');
});

/* ───────── 4 托管卡住 ───────── */

test('FND583-4 托管卡住:候选名下有未结托管 ⇒ 整体回滚、换下一位;全卡住 ⇒ 学徒;被卡的孩子库存与托管原样', () => {
  const L = life();
  const stuck = (store: LivingWorldStore, id: string): void => {
    store.adjustNpcItem(id, BERRY, 4);
    store.putEscrow({ escrowId: `esc_${id}`, questId: `q_${id}`, npcId: id, items: [], gold: 0, lockedAt: 1 });
  };
  for (const [label, mk] of STORES) {
    const A = kid('npc_kid_a', NOW - 300 * GAME_DAY_MS, ['npc_s', 'npc_o']);
    const B = kid('npc_kid_b', NOW - 100 * GAME_DAY_MS, ['npc_s', 'npc_o']);
    const store = build(mk, [A, B]);
    stuck(store, 'npc_kid_a');
    const rec = L.succeedOneSeat(store, ROOM, NOW);
    eq(rec, { seatId: 'npc_s', generation: 1, heirId: 'npc_kid_b' }, `${label}:A 被卡 ⇒ B 接位`);
    eq(store.getNpc('npc_kid_a'), A, `${label}:A 行原样`);
    eq(store.npcItems('npc_kid_a'), [{ itemId: BERRY, count: 4 }], `${label}:A 的库存没被转走(事务回滚)`);
    eq(store.getEscrowByQuest('q_npc_kid_a')?.npcId, 'npc_kid_a', `${label}:A 的托管还在`);
    eq(store.getGenealogy('npc_kid_a'), null, `${label}:A 没被归档`);
    eq(store.npcItems('npc_s'), [{ itemId: BERRY, count: 5 }], `${label}:席位库存没被 A 的库存污染`);
    eq(store.listChronicle(ROOM, 10).map((c) => c.actors), [['npc_s', 'npc_kid_b']], `${label}:史册只记 B`);

    const store2 = build(mk, [A]);
    stuck(store2, 'npc_kid_a');
    const rec2 = L.succeedOneSeat(store2, ROOM, NOW);
    eq(rec2, { seatId: 'npc_s', generation: 1, heirId: null }, `${label}:候选全卡住 ⇒ 学徒接位`);
    eq(store2.getNpc('npc_kid_a'), A, `${label}:全卡住时 A 行原样`);
    eq(store2.npcItems('npc_kid_a'), [{ itemId: BERRY, count: 4 }], `${label}:全卡住时 A 的库存原样`);
    eq(store2.npcItems('npc_s'), [{ itemId: BERRY, count: 5 }], `${label}:全卡住时席位库存原样`);
    eq(L.readLifeState(store2.getNpc('npc_s')!.state)?.generation, 1, `${label}:席位仍然完成了更替`);
  }
});

/* ───────── 5 故障注入 ───────── */

type FaultPoint = 'adjustNpcItem' | 'archiveNpc' | 'upsertNpc' | 'appendChronicle';

/** 第 `nth` 次调用 `method` 时抛错;其余原样转发(库实现的方法都是闭包,不依赖 this)。 */
function failing(store: LivingWorldStore, method: FaultPoint, nth: number): LivingWorldStore {
  let n = 0;
  const orig = store[method] as (...a: unknown[]) => unknown;
  return {
    ...store,
    [method]: (...a: unknown[]): unknown => {
      n += 1;
      if (n === nth) throw new Error('注入的故障');
      return orig(...a);
    },
  } as unknown as LivingWorldStore;
}

test('FND583-5 故障注入:事务里任一写入点抛错 ⇒ 整体回滚(行 / 库存 / 归档 / 史册都原样);随后重试与对照运行逐字节相同', () => {
  const L = life();
  const points: ReadonlyArray<readonly [FaultPoint, number]> = [
    ['adjustNpcItem', 1], ['adjustNpcItem', 2], ['adjustNpcItem', 3], ['adjustNpcItem', 4],
    ['archiveNpc', 1], ['upsertNpc', 1], ['appendChronicle', 1],
  ];
  const fixture = (mk: () => LivingWorldStore): LivingWorldStore => {
    const store = build(mk, [kid('npc_kid_a', NOW - 200 * GAME_DAY_MS, ['npc_s', 'npc_o'])]);
    store.adjustNpcItem('npc_kid_a', BERRY, 3);
    store.adjustNpcItem('npc_kid_a', OTHER, 2);
    return store;
  };
  for (const [label, mk] of STORES) {
    const control = fixture(mk);
    const rec = L.succeedOneSeat(control, ROOM, NOW);
    eq(rec?.heirId, 'npc_kid_a', `${label}:对照运行由孩子接位`);
    const want = snap(control);
    for (const [method, nth] of points) {
      const where = `${label}:${method} 第 ${nth} 次`;
      const store = fixture(mk);
      const s0 = snap(store);
      eq(thrown(() => L.succeedOneSeat(failing(store, method, nth), ROOM, NOW)), '注入的故障', `${where}:故障原样外抛(不被当成托管卡住吞掉)`);
      eq(snap(store), s0, `${where}:★ 整体回滚,全库逐字节原样`);
      const retry = L.succeedOneSeat(store, ROOM, NOW);
      eq(retry, rec, `${where}:重试得到同一条更替记录`);
      eq(snap(store), want, `${where}:★ 重试后的全库与对照运行逐字节相同`);
    }
  }
});

/* ───────── 6 一拍一位 ───────── */

test('FND583-6 一拍一位:多位同时到寿每次只换一位,到点最早的先、同刻按 npcId;恰好到寿算到,差 1 毫秒不算', () => {
  const L = life();
  const lifeAt = (bornAtMs: number) => ({ generation: 0, bornAtMs, spanMs: 1000 });
  const row = (id: string, bornAtMs: number): NpcRow => seatRow(id, { state: { brain: { ...BRAIN }, life: lifeAt(bornAtMs) } });
  for (const [label, mk] of STORES) {
    const store = mk();
    for (const r of [row('npc_f', NOW - 1000), row('npc_c', NOW - 2000), row('npc_b', NOW - 2000), row('npc_a', NOW - 5000), row('npc_e', NOW - 999), row('npc_d', NOW - 10)]) {
      store.upsertNpc(r);
    }
    const untouched = [store.getNpc('npc_d'), store.getNpc('npc_e')];
    const order: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const gen = (): number => store.listNpcs(ROOM).filter((r) => L.readLifeState(r.state)?.generation === 1).length;
      const was = gen();
      const rec = L.succeedOneSeat(store, ROOM, NOW);
      if (rec === null) break;
      order.push(rec.seatId);
      eq(gen(), was + 1, `${label}:第 ${i + 1} 次调用只换了一位`);
    }
    eq(order, ['npc_a', 'npc_b', 'npc_c', 'npc_f'], `${label}:到点早的先;同刻按 npcId;恰好到寿(f)算到`);
    eq(L.succeedOneSeat(store, ROOM, NOW), null, `${label}:都换完后没有人到寿`);
    eq([store.getNpc('npc_d'), store.getNpc('npc_e')], untouched, `${label}:差 1 毫秒的与远未到寿的原样`);
  }
});

/* ───────── 7 非席位不更替 ───────── */

test('FND583-7 非席位 / 缺 life 的席位不更替:带出生记录的成年孩子、CHILD、RETIRED 即使有到寿的 life 也不动;缺 life 的席位由 lifeBeat 先补初值', () => {
  const L = life();
  const dueLife = { generation: 0, bornAtMs: 0, spanMs: 1000 };
  const ancient = NOW * 100;
  for (const [label, mk] of STORES) {
    const store = mk();
    store.upsertNpc(kid('npc_kid_old', NOW - GAME_DAY_MS, ['p', 'q'], { state: withBreedState({ life: dueLife }, { bornAtMs: NOW - GAME_DAY_MS }) }));
    store.upsertNpc(mkRow('npc_ret', { stage: 'RETIRED', state: { life: dueLife } }));
    store.upsertNpc(mkRow('npc_child_seat', { stage: 'CHILD', state: { life: dueLife } }));
    store.upsertNpc(mkRow('npc_nolife', { state: { brain: { ...BRAIN } } }));
    const keep = ['npc_kid_old', 'npc_ret', 'npc_child_seat'].map((id) => JSON.stringify(store.getNpc(id)));
    eq(L.seatRows(store, ROOM).map((r) => r.npcId), ['npc_nolife'], `${label}:席位 = ADULT 且没有出生记录`);
    eq(L.succeedOneSeat(store, ROOM, ancient), null, `${label}:缺 life 的席位不更替(没有寿数可比)`);
    const beat = L.lifeBeat(store, ROOM, ancient);
    eq(beat, { backfilled: ['npc_nolife'], succession: null }, `${label}:lifeBeat 先补初值,补完当刻没人到寿`);
    eq(['npc_kid_old', 'npc_ret', 'npc_child_seat'].map((id) => JSON.stringify(store.getNpc(id))), keep, `${label}:非席位行逐字节原样`);
    eq(L.heirPoolSize(store, ROOM), 1, `${label}:候补孩子池只数带出生记录的在世行(npc_kid_old)`);
  }
});

/* ───────── 8 继任等级 ───────── */

test('FND583-8 继任等级 = 前任 × 0.7 向下取整,且不低于继任孩子、不低于 1', () => {
  const L = life();
  eq(L.LIFE_HEIR_LEVEL_KEEP, 0.7, '系数常量');
  const cases: ReadonlyArray<readonly [number, number | null, number]> = [
    [7, null, 4], [30, null, 21], [2, null, 1], [1, null, 1],
    [7, 20, 20], [7, 4, 4], [7, 2, 4], [1, 9, 9],
  ];
  for (const [label, mk] of STORES) {
    for (const [seatLevel, heirLevel, want] of cases) {
      const kids = heirLevel === null ? [] : [kid('npc_kid_l', NOW - 100 * GAME_DAY_MS, ['npc_s', 'q'], { level: heirLevel })];
      const store = build(mk, kids, seatRow('npc_s', { level: seatLevel }));
      L.succeedOneSeat(store, ROOM, NOW);
      eq(store.getNpc('npc_s')!.level, want, `${label}:前任 ${seatLevel} / 孩子 ${heirLevel === null ? '无' : heirLevel} ⇒ ${want}`);
    }
  }
});

/* ───────── 9 连续多代 ───────── */

test('FND583-9 连续多代:代数递增、每代寿数按代数重算、史册每代一行;丢过 life 重数代数也不撞史册事件 id', () => {
  const L = life();
  for (const [label, mk] of STORES) {
    const store = build(mk, [], seatRow('npc_s'));
    let t = NOW;
    for (let g = 1; g <= 5; g += 1) {
      const cur = L.readLifeState(store.getNpc('npc_s')!.state)!;
      t = cur.bornAtMs + cur.spanMs;
      const rec = L.succeedOneSeat(store, ROOM, t);
      eq(rec, { seatId: 'npc_s', generation: g, heirId: null }, `${label}:第 ${g} 次更替`);
      eq(L.readLifeState(store.getNpc('npc_s')!.state), { generation: g, bornAtMs: t, spanMs: L.lifeSpanMs(ROOM, 'npc_s', g) }, `${label}:第 ${g} 任的 life`);
    }
    const chron = store.listChronicle(ROOM, 20);
    eq(chron.length, 5, `${label}:史册 5 行`);
    eq(new Set(chron.map((c) => c.eventId)).size, 5, `${label}:事件 id 各不相同`);
    eq(store.getNpc('npc_s')!.stage, 'ADULT', `${label}:席位行始终在、始终 ADULT`);
    eq(store.listGenealogy(ROOM, 10), [], `${label}:学徒接位不产生归档`);

    /* 丢过 life、从第 0 任重数:事件 id 含上一任的出生时刻,所以不会撞上旧行抛 CHRONICLE_EXISTS。 */
    const s2 = build(mk, [], seatRow('npc_s'));
    L.succeedOneSeat(s2, ROOM, NOW);
    const first = s2.listChronicle(ROOM, 5)[0]!.eventId;
    const row = s2.getNpc('npc_s')!;
    s2.upsertNpc({ ...row, state: { ...row.state, life: { generation: 0, bornAtMs: NOW + 5, spanMs: 100 } } });
    eq(L.succeedOneSeat(s2, ROOM, NOW + 105)?.generation, 1, `${label}:重数代数得到同一个代数 1`);
    const ids = s2.listChronicle(ROOM, 5).map((c) => c.eventId);
    eq(ids.length, 2, `${label}:两条史册`);
    ok(ids.includes(first) && new Set(ids).size === 2, `${label}:同代数不同上任时刻 ⇒ 事件 id 不同`);
  }
});

const failed = report('WS-FND-583-life-succession-tx');
process.exit(failed > 0 ? 1 : 0);
