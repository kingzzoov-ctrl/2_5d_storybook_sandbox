/**
 * WS-FND-264 · 悬赏提案器(`quests/bounty_proposer.ts`)。
 *
 * 守的是「居民自主发布」这件事的四条底线:
 *  1 发布即锁定:发布前后 NPC 库存 + 托管的总量不变(提案器不绕过 `postQuest`);
 *  2 防资产锁死:只托管超出自留量的部分;全房 ≤ 3 张、每人 ≤ 1 张、两次发布有间隔、有效期有限且远短于退隐判据;
 *  3 防越级:提案器自己按发布者阶位筛,被筛掉的不会走到 `postQuest` 被拒(`rejected` 为空);
 *  4 确定性:同输入同输出,代码里没有 `Date.now()` / `Math.random()`。
 *
 * 真实世界里居民出生库存恒为空(npc_live.ts 传 `() => []`),居民攒出超过自留量的物品之前提案器只会返回
 * NO_CANDIDATE;判据 264-3 / 264-12 守的正是「库存不足 ⇒ 什么都不动」。
 *
 * 不联网、不起服务;存储用内存实现。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-264-bounty-proposer.test.ts
 */
import { readFileSync } from 'node:fs';
import { ITEM_LIST, itemValue } from '../shared/constants/items.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { RETIRE_AGE_MS } from '../server/src/npc/npc_breed.ts';
import type {
  ItemStack, LivingWorldStore, NpcRow, NpcStage, QuestRow, QuestStatus,
} from '../server/src/npc/livingworld_types.ts';
import {
  BOUNTY_TTL_MS, KEEP_PER_ITEM, MAX_OPEN_PER_ROOM, MIN_POST_GAP_MS, proposeOne, type ProposeOutcome,
} from '../server/src/quests/bounty_proposer.ts';
import { acceptQuest, cancelQuest, expireDue } from '../server/src/quests/dynamic_quest.ts';
import {
  estimateDifficulty, isPricedItem, maxFairRewardValue, minPlayerLevelForDifficulty, npcTierCap, playerRewardCap,
  playerTierCap, tierOfValue,
} from '../server/src/quests/valuation.ts';

const ROOM = 'r1';
const NOW = 1_000_000;
const PLANK = 151; // 精刨松木板 16
const FLUTE = 211; // 150,T3
const KEYBOARD = 254; // 300,T4

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });

function npcRow(npcId: string, level: number, roomId: string, stage: NpcStage = 'ADULT'): NpcRow {
  return {
    npcId, roomId, name: npcId, stage, level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function world(
  npcs: ReadonlyArray<readonly [string, number, ItemStack[]]>,
  stage: NpcStage = 'ADULT',
): LivingWorldStore {
  const store = createMemoryLivingWorldStore();
  for (const [id, level, stock] of npcs) {
    store.upsertNpc(npcRow(id, level, ROOM, stage));
    for (const st of stock) store.adjustNpcItem(id, st.itemId, st.count);
  }
  return store;
}

/** 某人名下某物品的总量:库存 + 他发布的任务托管。守恒就是这个数不变。 */
function total(store: LivingWorldStore, npcId: string, itemId: number): number {
  let n = 0;
  for (const st of store.npcItems(npcId)) if (st.itemId === itemId) n += st.count;
  for (const q of store.listQuests(ROOM)) {
    const e = store.getEscrowByQuest(q.questId);
    if (e && e.npcId === npcId) for (const st of e.items) if (st.itemId === itemId) n += st.count;
  }
  return n;
}

/** 某人库存里某物品的件数(不含托管)。 */
function held(store: LivingWorldStore, npcId: string, itemId: number): number {
  let n = 0;
  for (const st of store.npcItems(npcId)) if (st.itemId === itemId) n += st.count;
  return n;
}

const four = (): LivingWorldStore =>
  world([['npc_a', 20, [s(PLANK, 10)]], ['npc_b', 20, [s(PLANK, 10)]], ['npc_c', 20, [s(PLANK, 10)]], ['npc_d', 20, [s(PLANK, 10)]]]);

test('FND264-1 有富余就发布:来源 / 状态 / 报酬形状 / 有效期', () => {
  const w = world([['npc_smith', 20, [s(PLANK, 10)]]]);
  const out = proposeOne(w, ROOM, 1, NOW);
  ok(out.posted, `应发布,实际:${JSON.stringify(out)}`);
  if (!out.posted) return;
  const q = out.quest;
  eq(q.sourceType, 'NPC_DYNAMIC');
  eq(q.status, 'POSTED');
  eq(q.category, 'GATHER_DELIVER');
  eq(q.issuerNpcId, 'npc_smith');
  eq(q.expiresAt, NOW + BOUNTY_TTL_MS, '有效期 = 发布时刻 + BOUNTY_TTL_MS');
  eq(q.rewards.items.length, 1);
  eq(q.rewards.items[0].itemId, PLANK);
  ok(q.rewards.items[0].count >= 1 && q.rewards.items[0].count <= 10 - KEEP_PER_ITEM, '报酬件数不得动到自留量');
  eq(q.rewards.gold + q.rewards.xp + q.rewards.affinity + q.rewards.grants.length, 0, '只给物品:没有钱包');
  ok(itemValue(PLANK) * q.rewards.items[0].count <= q.difficultyValue, '报酬估值不超过难度');
});

test('FND264-2 守恒:发布前后「库存 + 托管」总量不变,且托管真的存在', () => {
  const w = world([['npc_smith', 20, [s(PLANK, 10)]]]);
  eq(total(w, 'npc_smith', PLANK), 10);
  const out = proposeOne(w, ROOM, 1, NOW);
  ok(out.posted);
  eq(total(w, 'npc_smith', PLANK), 10, '总量不变');
  if (out.posted) ok(w.getEscrowByQuest(out.quest.questId), '任务必须有一份托管');
});

test('FND264-3 自留量:不超过 KEEP_PER_ITEM 件的物品一件都不托管', () => {
  const w = world([['npc_smith', 20, [s(PLANK, KEEP_PER_ITEM)]]]);
  const out = proposeOne(w, ROOM, 1, NOW);
  eq(out.posted, false);
  if (!out.posted) eq(out.skipped, 'NO_CANDIDATE');
  eq(w.listQuests(ROOM).length, 0, '没有任务行');
  eq(total(w, 'npc_smith', PLANK), KEEP_PER_ITEM, '库存分毫不动');
});

test('FND264-4 全房最多 MAX_OPEN_PER_ROOM 张,两次发布至少隔 MIN_POST_GAP_MS', () => {
  const w = four();
  ok(proposeOne(w, ROOM, 7, NOW).posted, '第 1 张');
  const tooSoon = proposeOne(w, ROOM, 7, NOW + MIN_POST_GAP_MS - 1);
  eq(tooSoon.posted ? 'POSTED' : tooSoon.skipped, 'GAP', '间隔差 1 毫秒 ⇒ GAP');
  for (let i = 1; i < MAX_OPEN_PER_ROOM; i += 1) {
    ok(proposeOne(w, ROOM, 7, NOW + i * MIN_POST_GAP_MS).posted, `第 ${i + 1} 张`);
  }
  const full = proposeOne(w, ROOM, 7, NOW + MAX_OPEN_PER_ROOM * MIN_POST_GAP_MS);
  eq(full.posted ? 'POSTED' : full.skipped, 'ROOM_FULL');
  const issuers = new Set(w.listQuests(ROOM).map((q) => q.issuerNpcId));
  eq(issuers.size, MAX_OPEN_PER_ROOM, '三张单来自三个不同的人(每人 ≤ 1 张)');
});

test('FND264-5 每人最多 1 张:唯一的发布者手里已有未结单 ⇒ NO_ISSUER', () => {
  const w = world([['npc_a', 20, [s(PLANK, 10)]]]);
  ok(proposeOne(w, ROOM, 3, NOW).posted);
  const again = proposeOne(w, ROOM, 3, NOW + MIN_POST_GAP_MS);
  eq(again.posted ? 'POSTED' : again.skipped, 'NO_ISSUER');
});

test('FND264-6 不越级:发布者阶位够不到的报酬由提案器自己筛掉,不靠 postQuest 兜底', () => {
  ok(tierOfValue(itemValue(KEYBOARD)) > npcTierCap(20), '夹具前提:Lv.20 发不了 KEYBOARD');
  ok(tierOfValue(itemValue(FLUTE)) > npcTierCap(3), '夹具前提:Lv.3 发不了 FLUTE');
  const w = world([['npc_smith', 20, [s(KEYBOARD, 6)]], ['npc_apprentice', 3, [s(FLUTE, 6)]]]);
  const out = proposeOne(w, ROOM, 1, NOW);
  eq(out.posted, false);
  if (!out.posted) {
    eq(out.skipped, 'NO_CANDIDATE');
    eq(Object.keys(out.rejected).length, 0, '被筛掉的候选根本没走到 postQuest');
  }
  eq(w.listQuests(ROOM).length, 0);
});

test('FND264-7 不碰居民的 state(它按键分属,悬赏侧不写)', () => {
  const w = four();
  const before = ['npc_a', 'npc_b', 'npc_c', 'npc_d'].map((id) => JSON.stringify(w.getNpc(id)));
  ok(proposeOne(w, ROOM, 5, NOW).posted);
  const after = ['npc_a', 'npc_b', 'npc_c', 'npc_d'].map((id) => JSON.stringify(w.getNpc(id)));
  eq(after, before);
});

test('FND264-8 确定性:同种子同结果,不同种子不全相同;代码里没有墙钟与随机', () => {
  const run = (seed: number): string => JSON.stringify(proposeOne(four(), ROOM, seed, NOW));
  eq(run(5), run(5), '同种子同结果');
  const seen = new Set<string>();
  for (let seed = 1; seed <= 20; seed += 1) seen.add(run(seed));
  ok(seen.size > 1, '20 个种子产出同一张单,说明种子没起作用');
  const src = readFileSync(new URL('../server/src/quests/bounty_proposer.ts', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  for (const banned of [/Date\.now/, /Math\.random/, /new Date\(/, /performance\.now/]) {
    ok(!banned.test(code), `bounty_proposer.ts 的代码里出现 ${banned}`);
  }
});

test('FND264-9 有效期必须远短于居民剩下的唯一退隐线(高龄 RETIRE_AGE_MS),否则有未结托管的居民会被无限期挡在退隐之外', () => {
  ok(BOUNTY_TTL_MS * 4 <= RETIRE_AGE_MS, `TTL ${BOUNTY_TTL_MS} 的 4 倍超过 RETIRE_AGE_MS ${RETIRE_AGE_MS}`);
});

test('FND264-10 多种子扫描:每一张发布出去的单都不动自留量、托管等于报酬、报酬估值不超过难度', () => {
  let posted = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const w = world([['npc_smith', 20, [s(PLANK, KEEP_PER_ITEM + 1 + (seed % 7))]]]);
    const stock = held(w, 'npc_smith', PLANK);
    const out = proposeOne(w, ROOM, seed, NOW);
    if (!out.posted) continue;
    posted += 1;
    const reward = out.quest.rewards.items[0];
    ok(held(w, 'npc_smith', PLANK) >= KEEP_PER_ITEM, `种子 ${seed}:库存跌破自留量 ${KEEP_PER_ITEM}`);
    eq(held(w, 'npc_smith', PLANK), stock - reward.count, `种子 ${seed}:库存减少量 = 报酬件数`);
    const e = w.getEscrowByQuest(out.quest.questId);
    ok(e !== null, `种子 ${seed}:应有托管`);
    eq(JSON.stringify(e!.items), JSON.stringify([reward]), `种子 ${seed}:托管 = 报酬`);
    ok(itemValue(reward.itemId) * reward.count <= out.quest.difficultyValue, `种子 ${seed}:报酬估值超过难度`);
  }
  ok(posted >= 10, `40 个种子只发布了 ${posted} 张,扫描没有覆盖力`);
});

test('FND264-11 只有手里有富余的成年居民才会发布:空手的、孩子、退隐者都不入选', () => {
  let posted = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    const w = world([['npc_a', 20, []], ['npc_b', 20, [s(PLANK, 10)]]]);
    const out = proposeOne(w, ROOM, seed, NOW);
    if (!out.posted) continue;
    posted += 1;
    eq(out.quest.issuerNpcId, 'npc_b', `种子 ${seed}:发布者必须是手里有货的 npc_b`);
    eq(held(w, 'npc_a', PLANK), 0);
  }
  ok(posted >= 10, `30 个种子只发布了 ${posted} 张`);
  for (const stage of ['CHILD', 'RETIRED'] as const) {
    const w = world([['npc_x', 20, [s(PLANK, 10)]]], stage);
    const out = proposeOne(w, ROOM, 1, NOW);
    eq(out.posted ? 'POSTED' : out.skipped, 'NO_ISSUER', `${stage} 不得发布`);
    eq(held(w, 'npc_x', PLANK), 10, `${stage} 的库存分毫不动`);
  }
});

test('FND264-12 库存不足 ⇒ NO_CANDIDATE 且库存分毫不动(开服初期居民库存恒空的真实路径)', () => {
  const cases: ReadonlyArray<readonly [string, Array<readonly [string, number, ItemStack[]]>]> = [
    ['全员空手', [['npc_a', 20, []], ['npc_b', 20, []]]],
    ['每种恰为自留量', [['npc_a', 20, [s(PLANK, KEEP_PER_ITEM), s(FLUTE, KEEP_PER_ITEM)]], ['npc_b', 20, [s(KEYBOARD, KEEP_PER_ITEM)]]]],
  ];
  for (const [label, npcs] of cases) {
    for (let seed = 1; seed <= 10; seed += 1) {
      const w = world(npcs);
      const before = npcs.map(([id]) => JSON.stringify(w.npcItems(id)));
      const out = proposeOne(w, ROOM, seed, NOW);
      eq(out.posted ? 'POSTED' : out.skipped, 'NO_CANDIDATE', `${label} / 种子 ${seed}`);
      eq(w.listQuests(ROOM).length, 0, `${label}:没有任务行`);
      eq(npcs.map(([id]) => JSON.stringify(w.npcItems(id))), before, `${label}:库存分毫不动`);
    }
  }
});

/* ══════════ 以下判据 13–21 由改坏验证(/root/review/.tools/mutate_bountyprop.py)追加:只追加,不改上面任何断言 ══════════ */

/** 一次提案的结局标签:发布成功写 POSTED,否则写不发布的原因。 */
const tag = (o: ProposeOutcome): string => (o.posted ? 'POSTED' : o.skipped);

/** 一张单的「内容签名」:不含时间与单号,用来比较两次提案是不是同一张。 */
function sig(out: ProposeOutcome): string {
  if (!out.posted) return `SKIP:${out.skipped}`;
  const q = out.quest;
  return `${q.issuerNpcId}|${JSON.stringify(q.rewards.items)}|${JSON.stringify(q.objectives)}|${q.minPlayerLevel}`;
}

/** 提案器造出来的单只有一个 DELIVER_ITEM 目标:取出它,不是就抛(判据读到的形状必须是已知形状)。 */
function wantOf(q: QuestRow): { itemId: number; count: number } {
  const o = q.objectives[0] as unknown as { type: string; itemId: number; count: number } | undefined;
  if (o === undefined || o.type !== 'DELIVER_ITEM') throw new Error(`任务 ${q.questId} 的第一个目标不是 DELIVER_ITEM`);
  return { itemId: o.itemId, count: o.count };
}

/** 把居民列表与库存列表的返回顺序全部倒过来:提案器的结果不许依赖存储返回的顺序。 */
function flipped(st: LivingWorldStore): LivingWorldStore {
  return {
    ...st,
    listNpcs: (roomId, stage) => st.listNpcs(roomId, stage).reverse(),
    npcItems: (npcId) => st.npcItems(npcId).reverse(),
  };
}

/**
 * 事务内看不到任何库存的存储:提案阶段(事务外)读得到库存、`postQuest`(事务内)读不到 ⇒
 * 内核必以 NOT_OWNED 拒绝。用来造「提案器配出了单、内核全拒」的路径,并数 `postQuest` 被调了几次。
 */
function blindInAtomic(st: LivingWorldStore, calls: { atomic: number }): LivingWorldStore {
  let inside = false;
  return {
    ...st,
    atomic: <T>(fn: () => T): T => {
      calls.atomic += 1;
      inside = true;
      try {
        return st.atomic(fn);
      } finally {
        inside = false;
      }
    },
    npcItems: (npcId) => (inside ? [] : st.npcItems(npcId)),
  };
}

/** 手造一行任务(主线行 / 已结案的动态行),只填判据关心的字段。 */
function questRow(
  questId: string, sourceType: QuestRow['sourceType'], status: QuestStatus, issuer: string | null, expiresAt: number | null,
): QuestRow {
  return {
    questId, roomId: ROOM, sourceType, category: 'GATHER_DELIVER', issuerNpcId: issuer, issuerLevel: 20,
    minPlayerLevel: 1, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status, objectives: [],
    rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {}, expiresAt,
  };
}

test('FND264-13 设计数值钉死(字面量):自留量 3、全房 3 张、间隔 120 秒、有效期 40 分钟;要改就得连判据一起改', () => {
  eq(KEEP_PER_ITEM, 3, 'KEEP_PER_ITEM');
  eq(MAX_OPEN_PER_ROOM, 3, 'MAX_OPEN_PER_ROOM');
  eq(MIN_POST_GAP_MS, 120_000, 'MIN_POST_GAP_MS');
  eq(BOUNTY_TTL_MS, 2_400_000, 'BOUNTY_TTL_MS');
});

test('FND264-14 字面量行为:间隔恰为 120000 毫秒(差 1 毫秒仍 GAP);全房第 4 张被拒', () => {
  const w = four();
  ok(proposeOne(w, ROOM, 7, NOW).posted, '第 1 张');
  eq(tag(proposeOne(w, ROOM, 7, NOW + 119_999)), 'GAP', '差 1 毫秒');
  ok(proposeOne(w, ROOM, 7, NOW + 120_000).posted, '恰满一个间隔就能发(第 2 张)');
  ok(proposeOne(w, ROOM, 7, NOW + 240_000).posted, '第 3 张');
  eq(tag(proposeOne(w, ROOM, 7, NOW + 360_000)), 'ROOM_FULL', '第 4 张');
  eq(w.listQuests(ROOM).length, 3);
});

test('FND264-15 托管上界:每张报酬 ≤ 3 件、目标 ≤ 4 件、有效期 ≤ 40 分钟、全房最多锁 9 件', () => {
  const rich = (): ItemStack[] => [s(PLANK, 50), s(FLUTE, 50)];
  let maxReward = 0;
  let maxWant = 0;
  let posted = 0;
  for (let seed = 1; seed <= 60; seed += 1) {
    const w = world([['npc_smith', 20, rich()]]);
    const out = proposeOne(w, ROOM, seed, NOW);
    if (!out.posted) continue;
    posted += 1;
    const q = out.quest;
    eq(q.rewards.items.length, 1, `种子 ${seed}:报酬只有一叠`);
    eq(q.objectives.length, 1, `种子 ${seed}:目标只有一个`);
    maxReward = Math.max(maxReward, q.rewards.items[0].count);
    maxWant = Math.max(maxWant, wantOf(q).count);
    ok(q.expiresAt !== null && q.expiresAt - NOW <= 2_400_000, `种子 ${seed}:有效期超过 40 分钟`);
  }
  ok(posted >= 20, `60 个种子只发布了 ${posted} 张,扫描没有覆盖力`);
  eq(maxReward, 3, '报酬一叠最多 3 件,且 3 件确实出现过(上界既不放开也不收窄)');
  ok(maxWant <= 4, `目标一叠最多 4 件,实际出现 ${maxWant}`);
  for (let seed = 1; seed <= 20; seed += 1) {
    const w = world([['npc_a', 20, rich()], ['npc_b', 20, rich()], ['npc_c', 20, rich()], ['npc_d', 20, rich()]]);
    for (let i = 0; i < 4; i += 1) proposeOne(w, ROOM, seed, NOW + i * 120_000);
    let locked = 0;
    for (const q of w.listQuests(ROOM)) {
      const e = w.getEscrowByQuest(q.questId);
      if (e !== null) for (const st of e.items) locked += st.count;
    }
    ok(locked <= 9, `种子 ${seed}:全房托管锁了 ${locked} 件,超过 3 张 × 3 件`);
  }
});

test('FND264-16 自筛边界:阶位恰等于发布者上限的报酬能发;最低接取等级与难度配套;目标不选居民自己有富余的', () => {
  const fixtures: ReadonlyArray<readonly [string, number, number]> = [
    ['Lv.20 发 T3(FLUTE)', 20, FLUTE],
    ['Lv.3 发 T2(157)', 3, 157],
  ];
  for (const [name, level, itemId] of fixtures) {
    eq(tierOfValue(itemValue(itemId)), npcTierCap(level), `夹具前提:${name} 的阶位恰等于发布者上限`);
    let posted = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const w = world([['npc_x', level, [s(itemId, 10)]]]);
      const out = proposeOne(w, ROOM, seed, NOW);
      if (!out.posted) {
        eq(out.skipped, 'NO_CANDIDATE', `${name} / 种子 ${seed}:自筛之后不该有内核拒绝`);
        eq(Object.keys(out.rejected).length, 0, `${name} / 种子 ${seed}:rejected 恒空`);
        continue;
      }
      posted += 1;
      const q = out.quest;
      eq(q.minPlayerLevel, minPlayerLevelForDifficulty(tierOfValue(q.difficultyValue)), `${name} / 种子 ${seed}:最低接取等级与难度阶位配套`);
      ok(q.minPlayerLevel > 1, `${name} / 种子 ${seed}:高阶报酬的单不能让 1 级玩家接`);
    }
    ok(posted >= 10, `${name}:40 个种子只发布了 ${posted} 张(阶位自筛把恰好够得着的也筛掉了?)`);
  }
  /* 居民手里有 101–110 各 10 件:目标不许再选这些(自己已有富余,不必悬赏去要),且目标只在 101–130 的采集池里。 */
  const heavy = (): ItemStack[] => {
    const a: ItemStack[] = [];
    for (let id = 101; id <= 110; id += 1) a.push(s(id, 10));
    return a;
  };
  let posted2 = 0;
  for (let seed = 1; seed <= 40; seed += 1) {
    const w = world([['npc_smith', 20, heavy()]]);
    const out = proposeOne(w, ROOM, seed, NOW);
    if (!out.posted) continue;
    posted2 += 1;
    const want = wantOf(out.quest).itemId;
    ok(want < 101 || want > 110, `种子 ${seed}:目标 ${want} 是居民自己手里有富余的物品`);
    ok(want >= 101 && want <= 130 && ITEM_LIST.some((it) => it.id === want), `种子 ${seed}:目标 ${want} 不在 101–130 的物品池内`);
  }
  ok(posted2 >= 10, `40 个种子只发布了 ${posted2} 张,扫描没有覆盖力`);
});

test('FND264-17 内核全拒 ⇒ ALL_REJECTED:按原因计数、至多试 6 次、存储分毫不动(故障隔离)', () => {
  let maxAttempts = 0;
  for (let seed = 1; seed <= 20; seed += 1) {
    const w = world([['npc_smith', 20, [s(PLANK, 10)]]]);
    const before = JSON.stringify(w.npcItems('npc_smith'));
    const calls = { atomic: 0 };
    const out = proposeOne(blindInAtomic(w, calls), ROOM, seed, NOW);
    if (out.posted) throw new Error(`种子 ${seed}:事务内看不到库存,不可能发布成功`);
    eq(out.skipped, 'ALL_REJECTED', `种子 ${seed}`);
    eq(Object.keys(out.rejected).join(','), 'REWARD_REJECTED', `种子 ${seed}:拒绝原因按内核给的原因计数`);
    const n = Object.values(out.rejected).reduce((a, b) => a + b, 0);
    eq(n, calls.atomic, `种子 ${seed}:每次被拒的尝试恰好对应一次 postQuest`);
    ok(n >= 1 && n <= 6, `种子 ${seed}:尝试了 ${n} 次,应在 1..6 之间`);
    maxAttempts = Math.max(maxAttempts, n);
    eq(w.listQuests(ROOM).length, 0, `种子 ${seed}:被拒之后没有任务行`);
    eq(JSON.stringify(w.npcItems('npc_smith')), before, `种子 ${seed}:被拒之后库存分毫不动`);
  }
  ok(maxAttempts >= 4, `20 个种子里最多只尝试了 ${maxAttempts} 次,「至多试 6 次」没有被走满`);
});

test('FND264-18 与存储返回顺序无关:居民列表与库存列表倒序,同种子结果不变', () => {
  const mk = (): LivingWorldStore => world([
    ['npc_a', 20, [s(PLANK, 10), s(157, 10)]],
    ['npc_b', 20, [s(PLANK, 10), s(157, 10)]],
    ['npc_c', 20, [s(PLANK, 10), s(157, 10)]],
  ]);
  let posted = 0;
  for (let seed = 1; seed <= 30; seed += 1) {
    const plain = proposeOne(mk(), ROOM, seed, NOW);
    if (plain.posted) posted += 1;
    eq(sig(proposeOne(flipped(mk()), ROOM, seed, NOW)), sig(plain), `种子 ${seed}:倒序存储得到另一张单`);
  }
  ok(posted >= 10, `30 个种子只发布了 ${posted} 张,扫描没有覆盖力`);
});

test('FND264-19 结案的单与非动态任务不占名额:到期退回 / 撤单后同一居民能再发,主线与已结案行不挤全房上限', () => {
  const w = world([['npc_a', 20, [s(PLANK, 10)]]]);
  ok(proposeOne(w, ROOM, 3, NOW).posted, '第 1 张');
  const later = NOW + BOUNTY_TTL_MS;
  eq(expireDue(w, ROOM, later).refunded.length, 1, '到期退回一单');
  eq(held(w, 'npc_a', PLANK), 10, '托管全额退回');
  eq(tag(proposeOne(w, ROOM, 3, later)), 'POSTED', '到期之后同一居民可以再发(结案的单不算在册)');

  const w2 = world([['npc_a', 20, [s(PLANK, 10)]]]);
  const p = proposeOne(w2, ROOM, 4, NOW);
  if (!p.posted) throw new Error('前置:第 1 张应发布成功');
  ok(cancelQuest(w2, { questId: p.quest.questId, issuerNpcId: 'npc_a' }).ok, '发布者撤单');
  eq(tag(proposeOne(w2, ROOM, 4, NOW + MIN_POST_GAP_MS)), 'POSTED', '撤单之后同一居民可以再发');

  const w3 = world([['npc_a', 20, [s(PLANK, 10)]]]);
  for (let i = 1; i <= MAX_OPEN_PER_ROOM; i += 1) w3.upsertQuest(questRow(`main_${i}`, 'SCRIPTED_STORY', 'POSTED', null, null));
  eq(tag(proposeOne(w3, ROOM, 5, NOW)), 'POSTED', '三条在册的主线任务不挤全房名额');

  const w4 = world([['npc_a', 20, [s(PLANK, 10)]]]);
  const closed: readonly QuestStatus[] = ['SETTLED', 'EXPIRED', 'CANCELLED'];
  closed.forEach((st, i) => w4.upsertQuest(questRow(`dyn_r1_${String(i + 1).padStart(8, '0')}`, 'NPC_DYNAMIC', st, 'npc_a', 500 + i)));
  eq(tag(proposeOne(w4, ROOM, 6, NOW)), 'POSTED', '三条已结案的动态任务既不挤全房名额,也不让它们的发布者算「已有在册单」');
});

test('FND264-20 随机流混入时间槽与历史:同种子在不同时刻、不同历史下不会永远挑中同一张', () => {
  const bySlot = new Set<string>();
  for (let k = 0; k < 30; k += 1) bySlot.add(sig(proposeOne(four(), ROOM, 5, NOW + k * MIN_POST_GAP_MS)));
  ok(bySlot.size > 1, '同一种子在 30 个时间槽里产出同一张单,说明随机流没混入时间槽');
  const byHistory = new Set<string>();
  for (let k = 0; k < 30; k += 1) {
    const w = four();
    for (let i = 1; i <= k; i += 1) w.upsertQuest(questRow(`dyn_r1_${String(i).padStart(8, '0')}`, 'NPC_DYNAMIC', 'SETTLED', null, 1_000 + i));
    byHistory.add(sig(proposeOne(w, ROOM, 5, NOW)));
  }
  ok(byHistory.size > 1, '同一种子在 30 种历史下产出同一张单,说明随机流没混入历史任务数');
});

test('FND264-21 被接取 / 待交付的单仍占名额:每人 1 张与全房 3 张都照算', () => {
  const w = world([['npc_a', 20, [s(PLANK, 10)]]]);
  const p = proposeOne(w, ROOM, 3, NOW);
  if (!p.posted) throw new Error('前置:第 1 张应发布成功');
  const acc = acceptQuest(w, { questId: p.quest.questId, playerId: 'p1', playerLevel: 30, nowMs: NOW + 1 });
  ok(acc.ok, `前置:接取应成功,实得 ${JSON.stringify(acc)}`);
  eq(tag(proposeOne(w, ROOM, 3, NOW + MIN_POST_GAP_MS)), 'NO_ISSUER', '被接取的单仍占着发布者(每人 ≤ 1 张)');

  const f = four();
  for (let i = 0; i < MAX_OPEN_PER_ROOM; i += 1) ok(proposeOne(f, ROOM, 7, NOW + i * MIN_POST_GAP_MS).posted, `第 ${i + 1} 张`);
  const qs = f.listQuests(ROOM);
  eq(qs.length, 3);
  ok(acceptQuest(f, { questId: qs[0].questId, playerId: 'p1', playerLevel: 30, nowMs: NOW + 1_000_000 }).ok, '接取第 1 张');
  ok(acceptQuest(f, { questId: qs[1].questId, playerId: 'p2', playerLevel: 30, nowMs: NOW + 1_000_000 }).ok, '接取第 2 张');
  f.upsertQuest({ ...qs[2], status: 'READY_TO_TURN_IN', acceptedBy: 'p3' });
  eq(tag(proposeOne(f, ROOM, 7, NOW + MAX_OPEN_PER_ROOM * MIN_POST_GAP_MS)), 'ROOM_FULL', 'ACCEPTED 与 READY_TO_TURN_IN 都算在册,全房已满');
});

test('FND264-22 自检可达性核对:当前物品表下,「报酬 ≤ 难度封顶 / ≤ 玩家单次上限 / 阶位 ≤ 玩家阶位上限」三道自检穷举不触发', () => {
  /* 这三道自检(bounty_proposer.ts 的 TIER_LINE 后半 / VAL_LINE)现在是纵深防御,不是活分支:
   * 把全部计价物品 × 报酬 1..3 件 × 目标池 101–130 × 多要 0/1 件(目标 ≤ 4 件)穷举一遍,没有一个组合会被它们筛掉。
   * 判据只读不改提案器;物品表或阶位表将来一变、让它们可达,本条会红,提示「这几行有了真实作用,要补带牙的判据」。 */
  const priced = ITEM_LIST.filter((it) => isPricedItem(it.id));
  const wants = priced.filter((it) => it.id >= 101 && it.id <= 130);
  let combos = 0;
  let overFair = 0;
  let overCap = 0;
  let overTier = 0;
  for (const r of priced) {
    for (let rc = 1; rc <= 3; rc += 1) {
      const rv = itemValue(r.id) * rc;
      for (const w of wants) {
        for (let extra = 0; extra <= 1; extra += 1) {
          const wc = Math.ceil(rv / itemValue(w.id)) + extra;
          if (wc > 4) continue;
          const d = estimateDifficulty([{ type: 'DELIVER_ITEM', itemId: w.id, count: wc }]);
          if (!d.ok) continue;
          const minLv = minPlayerLevelForDifficulty(d.tier);
          combos += 1;
          if (rv > maxFairRewardValue(d.difficultyValue)) overFair += 1;
          if (rv > playerRewardCap(minLv)) overCap += 1;
          if (tierOfValue(itemValue(r.id)) > playerTierCap(minLv)) overTier += 1;
        }
      }
    }
  }
  ok(combos >= 10_000, `穷举只覆盖了 ${combos} 个组合,没有覆盖力`);
  eq(overFair, 0, '报酬估值超过难度封顶的组合数');
  eq(overCap, 0, '报酬估值超过玩家单次上限的组合数');
  eq(overTier, 0, '报酬阶位超过玩家阶位上限的组合数');
});

report('WS-FND-264');
