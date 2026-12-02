/**
 * WS-FND-279 · 悬赏新手保底(G19-⑪,`quests/bounty_proposer.ts`)。
 *
 * 要守的事:Lv.1 新手打开悬赏板,板上有单就必须至少有一张自己接得了的(「新手单」= 门槛 ≤ 玩家等级段表最低一段的起始等级)。
 * 改动前实测:板满 3 张时新手一张都接不了的占 21.3%(口径 A,2142/2723 有新手单)。保底的做法:这次发布若会占掉最后一个空位、
 * 而板上又没有一张现在接得了的新手单,就只发新手单。这是**硬保证**,不是概率改善,所以判据逐 seed 断言,不写比例阈值。
 *
 *  1 硬保证:空板连发 3 张,600 个 seed × 两种库存,逐个断言板满且至少 1 张新手单;并断言保底真的被触发过(前两张里没有新手单的 seed 够多);
 *  2 板上已有新手单时不受限:前两张与第 3 张的结果与改动前逐位相同(摘要钉死),且非新手单照样会发;
 *  3 最后一个空位且板上没有新手单:要么发新手单,要么不发(绝不发非新手单);只配得出高阶单的居民 ⇒ NO_CANDIDATE 且存储分毫未动;
 *  4 新手条件取自估值表(`PLAYER_LEVEL_BANDS`),提案器代码里没有字面量门槛;
 *  5 既有约束不放松:自留量、每人 1 张、报酬 ≤ 难度 / 玩家单次上限 / 阶位上限、目标件数上限、托管守恒;
 *  6 确定性:同 seed 同库存逐项相同,且与存储返回顺序无关;
 *  7 新手单被接走 / 到期(含恰在到期时刻)/ 结案之后,下一次提案会再补新手单;没到期的新手单仍算数。
 *
 * 不联网、不起服务;存储用内存实现,每个 seed 一个全新 store。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-279-bounty-newbie.test.ts
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ITEM_LIST, itemValue } from '../shared/constants/items.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { ItemStack, LivingWorldStore, NpcRow, QuestRow, QuestStatus } from '../server/src/npc/livingworld_types.ts';
import {
  BOUNTY_TTL_MS, KEEP_PER_ITEM, MAX_OPEN_PER_ROOM, MIN_POST_GAP_MS, proposeOne, type ProposeOutcome,
} from '../server/src/quests/bounty_proposer.ts';
import { acceptQuest, expireDue } from '../server/src/quests/dynamic_quest.ts';
import {
  isPricedItem, minPlayerLevelForDifficulty, npcTierCap, PLAYER_LEVEL_BANDS, playerRewardCap, playerTierCap, tierOfValue,
} from '../server/src/quests/valuation.ts';

const ROOM = 'r1';
const NOW = 1_000_000;
const FLUTE = 211; // 150,T3:单件就过了新手线,只能配出高阶单
const SEEDS = 600;
/** 每张单最多往后试几个时间槽(随机路径偶发 NO_CANDIDATE 时下一个槽换一条随机流再试)。 */
const MAX_SLOTS = 12;
/** 判据侧的新手线:取自估值表最低一段的起始等级,与提案器同源(提案器那一侧由判据 4 钉源码)。 */
const NEWBIE_LEVEL = PLAYER_LEVEL_BANDS[0].fromLevel;
const HIGH_LEVEL = PLAYER_LEVEL_BANDS[1].fromLevel;
const ADULTS = ['npc_a', 'npc_b', 'npc_c', 'npc_d', 'npc_e', 'npc_f'];

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });
const isNewbie = (q: QuestRow): boolean => q.minPlayerLevel <= NEWBIE_LEVEL;
/** 第 `slot` 个时间槽的毫秒:槽与槽之间恰好隔 `MIN_POST_GAP_MS`。 */
const at = (slot: number): number => NOW + slot * MIN_POST_GAP_MS;
const tag = (o: ProposeOutcome): string => (o.posted ? 'POSTED' : o.skipped);

/** 一张单的「内容签名」:不含时间与单号,用来比较两次提案是不是同一张。 */
function sig(out: ProposeOutcome): string {
  if (!out.posted) return `SKIP:${out.skipped}`;
  const q = out.quest;
  return `${q.issuerNpcId}|${JSON.stringify(q.rewards.items)}|${JSON.stringify(q.objectives)}|${q.minPlayerLevel}`;
}

function npcRow(npcId: string, level: number): NpcRow {
  return {
    npcId, roomId: ROOM, name: npcId, stage: 'ADULT', level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

/** 6 位 Lv.20 成年居民,第 i 位的库存由 `stock(i)` 给。 */
function roster(stock: (i: number) => ItemStack[]): LivingWorldStore {
  const store = createMemoryLivingWorldStore();
  ADULTS.forEach((id, i) => {
    store.upsertNpc(npcRow(id, 20));
    for (const st of stock(i)) store.adjustNpcItem(id, st.itemId, st.count);
  });
  return store;
}

/** 取证夹具(测量员口径 A):每人 108 / 112 / 101 各 8 件;随机路径一次就能抽中新手单的概率约四成。 */
const forensic = (): LivingWorldStore => roster(() => [s(108, 8), s(112, 8), s(101, 8)]);

/**
 * 挑剔夹具:报酬只有 101(5 件,富余 2);102..130 里除 {110,114,115,117,118,130} 外每种恰好持有自留量(既不能当报酬、也不会被当目标),
 * 于是目标池只剩这 6 件,其中能配出新手单的只有 118 与(一半的)110。随机路径 6 次都抽不中新手单的概率约 18%,
 * 保底的枚举路径因此会被真实走到(判据靠它咬住枚举里的自留量 / 到期 / 状态逻辑)。
 */
const PICKY_OPEN = [110, 114, 115, 117, 118, 130];
const picky = (): LivingWorldStore => roster(() => [
  s(101, KEEP_PER_ITEM + 2),
  ...ITEM_LIST
    .filter((it) => it.id >= 102 && it.id <= 130 && isPricedItem(it.id) && !PICKY_OPEN.includes(it.id))
    .map((it) => s(it.id, KEEP_PER_ITEM)),
]);

const FIXTURES: ReadonlyArray<readonly [string, () => LivingWorldStore]> = [['取证夹具', forensic], ['挑剔夹具', picky]];

/** 某人库存里某物品的件数(不含托管)。 */
function held(store: LivingWorldStore, npcId: string, itemId: number): number {
  let n = 0;
  for (const st of store.npcItems(npcId)) if (st.itemId === itemId) n += st.count;
  return n;
}

/** 全体居民「库存 + 托管」的逐物品总量快照:守恒就是发布前后这份快照逐项相等。 */
function ledger(store: LivingWorldStore): string {
  const sum = new Map<string, number>();
  const add = (npcId: string, itemId: number, n: number): void => {
    const k = `${npcId}:${itemId}`;
    sum.set(k, (sum.get(k) ?? 0) + n);
  };
  for (const npc of store.listNpcs(ROOM)) for (const st of store.npcItems(npc.npcId)) add(npc.npcId, st.itemId, st.count);
  for (const q of store.listQuests(ROOM)) {
    const e = store.getEscrowByQuest(q.questId);
    if (e) for (const st of e.items) add(e.npcId, st.itemId, st.count);
  }
  return JSON.stringify([...sum.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
}

/** 提案器造出来的单只有一个 DELIVER_ITEM 目标:取出它,不是就抛。 */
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

/** 手造一行任务(只填判据关心的字段),与 264 同形。 */
function questRow(
  questId: string, status: QuestStatus, issuer: string, minPlayerLevel: number, expiresAt: number | null,
): QuestRow {
  return {
    questId, roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER', issuerNpcId: issuer, issuerLevel: 20,
    minPlayerLevel, difficultyValue: 0, rewardValue: 0, maxRewardTier: 1, status, objectives: [],
    rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] }, acceptedBy: null, progress: {}, expiresAt,
  };
}

/** 从第 `from` 个时间槽起逐槽尝试,发出一张就返回(含所在槽);`MAX_SLOTS` 个槽都发不出返回 null。 */
function postNext(w: LivingWorldStore, seed: number, from: number): { quest: QuestRow; slot: number } | null {
  for (let slot = from; slot < from + MAX_SLOTS; slot += 1) {
    const out = proposeOne(w, ROOM, seed, at(slot));
    if (out.posted) return { quest: out.quest, slot };
  }
  return null;
}

/** 空板上按真实流程连发,直到板满或发不出;`lastSlot` 是最后一张所在的槽。 */
function fillBoard(w: LivingWorldStore, seed: number): { posts: QuestRow[]; lastSlot: number } {
  const posts: QuestRow[] = [];
  let next = 0;
  for (let i = 0; i < MAX_OPEN_PER_ROOM; i += 1) {
    const p = postNext(w, seed, next);
    if (p === null) break;
    posts.push(p.quest);
    next = p.slot + 1;
  }
  return { posts, lastSlot: next - 1 };
}

/** 空板上发满前两张(此时还剩 2 个空位,保底不介入);`slot` 是第 3 次提案该用的槽。 */
function twoPosted(seed: number): { w: LivingWorldStore; posts: QuestRow[]; slot: number } | null {
  const w = forensic();
  const a = postNext(w, seed, 0);
  if (a === null) return null;
  const b = postNext(w, seed, a.slot + 1);
  if (b === null) return null;
  return { w, posts: [a.quest, b.quest], slot: b.slot + 1 };
}

test('FND279-1 硬保证:空板连发 3 张,逐 seed 断言板满且至少 1 张新手单(600 seed × 两种库存,不是比例)', () => {
  for (const [label, mk] of FIXTURES) {
    let engaged = 0;
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      const { posts } = fillBoard(mk(), seed);
      eq(posts.length, MAX_OPEN_PER_ROOM, `${label} 种子 ${seed}:板上只有 ${posts.length} 张(新手单一定配得出,保底不该把板子卡在 2 张)`);
      ok(posts.some(isNewbie), `${label} 种子 ${seed}:板满 3 张却没有一张新手单(门槛 ${posts.map((q) => q.minPlayerLevel).join('/')})`);
      for (const q of posts.filter(isNewbie)) {
        eq(minPlayerLevelForDifficulty(tierOfValue(q.difficultyValue)), q.minPlayerLevel, `${label} 种子 ${seed}:门槛与难度品阶对不上`);
      }
      if (!posts.slice(0, MAX_OPEN_PER_ROOM - 1).some(isNewbie)) engaged += 1;
    }
    ok(engaged >= 100, `${label}:${SEEDS} 个种子里前两张都不是新手单的只有 ${engaged} 个,保底没被触发够,判据没有覆盖力`);
  }
});

/** 判据 2 的摘要常量:取自改动前提交 c75c8cf 上跑同一判据的实得值(改动前副本里 FND279-2 报的「实得」)。 */
const BASELINE_DIGEST = '3d888873bcedfcb47d354441f324a2d399ecde7f';

test('FND279-2 板上已有新手单时不受限:前两张与第 3 张都与改动前逐位相同,非新手单照样会发', () => {
  const lines: string[] = [];
  let earlyHigh = 0;
  let thirdHigh = 0;
  let thirdChecked = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const w = forensic();
    const a = postNext(w, seed, 0);
    const b = a === null ? null : postNext(w, seed, a.slot + 1);
    if (a === null || b === null) {
      lines.push(`${seed}:STUCK`);
      continue;
    }
    earlyHigh += [a.quest, b.quest].filter((q) => !isNewbie(q)).length;
    let third = '-';
    if (isNewbie(a.quest) || isNewbie(b.quest)) {
      const out = proposeOne(w, ROOM, seed, at(b.slot + 1));
      third = sig(out);
      thirdChecked += 1;
      if (out.posted && !isNewbie(out.quest)) thirdHigh += 1;
    }
    lines.push(`${seed}:${a.slot}${sig({ posted: true, quest: a.quest })}|${b.slot}${sig({ posted: true, quest: b.quest })}|${third}`);
  }
  ok(earlyHigh >= 100, `前两张里只出现了 ${earlyHigh} 张非新手单:保底把还有多个空位的发布也限制了`);
  ok(thirdChecked >= 60 && thirdHigh >= 20, `板上有新手单的第 3 张里只有 ${thirdHigh}/${thirdChecked} 张非新手单:保底在板上已有新手单时仍在限制`);
  eq(createHash('sha1').update(lines.join('\n')).digest('hex'), BASELINE_DIGEST, '与改动前逐位一致的摘要');
});

test('FND279-3 最后一个空位且板上没有新手单:要么发新手单,要么不发,绝不发非新手单', () => {
  /* 2 张在册的高阶单(发布者 npc_a / npc_b),剩 1 个空位;其余 4 位居民有富余、配得出新手单。 */
  const highBoard = (w: LivingWorldStore): void => {
    w.upsertQuest(questRow('dyn_r1_00000001', 'POSTED', 'npc_a', HIGH_LEVEL, NOW + 1_000_000));
    w.upsertQuest(questRow('dyn_r1_00000002', 'POSTED', 'npc_b', HIGH_LEVEL, NOW + 1_000_000));
  };
  let posted = 0;
  for (const [label, mk] of FIXTURES) {
    for (let seed = 1; seed <= 300; seed += 1) {
      const w = mk();
      highBoard(w);
      const out = proposeOne(w, ROOM, seed, NOW);
      if (out.posted) {
        posted += 1;
        ok(isNewbie(out.quest), `${label} 种子 ${seed}:最后一个空位发了非新手单(门槛 ${out.quest.minPlayerLevel})`);
      } else {
        ok(out.skipped === 'NO_CANDIDATE', `${label} 种子 ${seed}:不发布的原因应是 NO_CANDIDATE,实得 ${out.skipped}`);
      }
    }
  }
  eq(posted, 2 * 300, '两种夹具里居民都配得出新手单,保底的枚举路径不该放弃');

  /* 剩下的居民只配得出高阶单:最后一个空位宁可空着,存储分毫不动;同样的库存在还有多个空位时照常发布。 */
  const flutes = (): LivingWorldStore => roster(() => [s(FLUTE, 6)]);
  let stuck = 0;
  let freePosts = 0;
  for (let seed = 1; seed <= 100; seed += 1) {
    const w = flutes();
    const first = postNext(w, seed, 0);
    const second = first === null ? null : postNext(w, seed, first.slot + 1);
    if (first === null || second === null) continue;
    freePosts += 2;
    ok(!isNewbie(first.quest) && !isNewbie(second.quest), `种子 ${seed}:FLUTE 库存配出了新手单,夹具前提不成立`);
    const before = ledger(w);
    const rows = JSON.stringify(w.listQuests(ROOM));
    const out = proposeOne(w, ROOM, seed, at(second.slot + 1));
    eq(tag(out), 'NO_CANDIDATE', `种子 ${seed}:只配得出高阶单时,最后一个空位应空着`);
    if (!out.posted) eq(Object.keys(out.rejected).length, 0, `种子 ${seed}:被丢掉的高阶单不该走到 postQuest`);
    eq(ledger(w), before, `种子 ${seed}:没发布时库存与托管分毫不动`);
    eq(JSON.stringify(w.listQuests(ROOM)), rows, `种子 ${seed}:没发布时任务表分毫不动`);
    stuck += 1;
  }
  ok(freePosts >= 160 && stuck >= 80, `FLUTE 夹具只走通了 ${stuck} 个种子(前两张共 ${freePosts} 张),没有覆盖力`);
});

test('FND279-4 新手条件取自估值表常量,不写字面量:提案器源码里没有 60 / 门槛等于数字的比较', () => {
  eq(NEWBIE_LEVEL, minPlayerLevelForDifficulty(tierOfValue(0)), '最低一段的起始等级 = 最低品阶任务的最低接取等级');
  const src = readFileSync(new URL('../server/src/quests/bounty_proposer.ts', import.meta.url), 'utf8');
  const code = src
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '')
    .replace(/^import[^;]*;/gm, '');
  ok(/\bPLAYER_LEVEL_BANDS\b/.test(code), '提案器正文(不含 import)里必须真的用 PLAYER_LEVEL_BANDS 推出新手线');
  ok(!/\b60\b/.test(code), '提案器代码里出现字面量 60(新手线应来自估值表)');
  ok(!/minPlayerLevel\s*(?:===?|!==?|<=?|>=?)\s*\d/.test(code), '提案器代码里出现「minPlayerLevel 与数字字面量比较」');
  ok(!/\bNEWBIE_MIN_LEVEL\s*=\s*\d/.test(code), '新手线被写成了数字字面量');
});

test('FND279-5 既有约束不放松:自留量、每人 1 张、报酬 ≤ 难度 / 玩家单次上限 / 阶位上限、目标件数上限、托管守恒', () => {
  for (const [label, mk] of FIXTURES) {
    for (let seed = 1; seed <= 400; seed += 1) {
      const w = mk();
      const before = ledger(w);
      const { posts } = fillBoard(w, seed);
      eq(posts.length, MAX_OPEN_PER_ROOM, `${label} 种子 ${seed}:板应满`);
      eq(ledger(w), before, `${label} 种子 ${seed}:发布前后「库存 + 托管」逐物品总量必须相等`);
      eq(new Set(posts.map((q) => q.issuerNpcId)).size, posts.length, `${label} 种子 ${seed}:每人最多 1 张在册单`);
      for (const q of posts) {
        eq(q.rewards.items.length, 1, `${label} 种子 ${seed}:报酬只有一叠物品`);
        const reward = q.rewards.items[0];
        const rewardValue = itemValue(reward.itemId) * reward.count;
        const issuer = q.issuerNpcId;
        if (issuer === null) throw new Error(`${label} 种子 ${seed}:${q.questId} 没有发布者(提案器发的单必有发布者)`);
        ok(held(w, issuer, reward.itemId) >= KEEP_PER_ITEM, `${label} 种子 ${seed}:${issuer} 的 ${reward.itemId} 跌破自留量 ${KEEP_PER_ITEM}`);
        const escrow = w.getEscrowByQuest(q.questId);
        ok(escrow !== null, `${label} 种子 ${seed}:${q.questId} 应有托管`);
        if (escrow !== null) eq(JSON.stringify(escrow.items), JSON.stringify([reward]), `${label} 种子 ${seed}:托管 = 报酬`);
        ok(rewardValue <= q.difficultyValue, `${label} 种子 ${seed}:报酬估值 ${rewardValue} 超过难度 ${q.difficultyValue}`);
        ok(rewardValue <= playerRewardCap(q.minPlayerLevel), `${label} 种子 ${seed}:报酬估值 ${rewardValue} 超过玩家单次上限`);
        const tier = tierOfValue(itemValue(reward.itemId));
        ok(tier <= playerTierCap(q.minPlayerLevel), `${label} 种子 ${seed}:报酬阶位 ${tier} 超过玩家阶位上限`);
        ok(tier <= npcTierCap(20), `${label} 种子 ${seed}:报酬阶位 ${tier} 超过发布者阶位上限`);
        const want = wantOf(q);
        ok(want.itemId >= 101 && want.itemId <= 130, `${label} 种子 ${seed}:目标物品 ${want.itemId} 不在采集类物品池`);
        ok(want.count >= 1 && want.count <= 4, `${label} 种子 ${seed}:目标件数 ${want.count} 超过 4 件(配平后不合算的组合应被丢掉)`);
        eq(q.status, 'POSTED', `${label} 种子 ${seed}:新发的单应是 POSTED`);
        eq((q.expiresAt! - BOUNTY_TTL_MS - NOW) % MIN_POST_GAP_MS, 0, `${label} 种子 ${seed}:有效期应是「发布时刻 + BOUNTY_TTL_MS」,发布时刻落在时间槽上`);
      }
    }
  }
});

test('FND279-6 确定性:同 seed 同库存逐项相同,且与存储返回顺序无关(含保底的枚举路径)', () => {
  for (const [label, mk] of FIXTURES) {
    for (let seed = 1; seed <= 150; seed += 1) {
      const run = (w: LivingWorldStore): string => fillBoard(w, seed).posts
        .map((q) => sig({ posted: true, quest: q })).join(' ## ');
      const plain = run(mk());
      eq(run(mk()), plain, `${label} 种子 ${seed}:同 seed 同库存两次结果不同`);
      eq(run(flipped(mk())), plain, `${label} 种子 ${seed}:倒序存储得到另一块板`);
    }
  }
  const src = readFileSync(new URL('../server/src/quests/bounty_proposer.ts', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  for (const banned of [/Date\.now/, /Math\.random/, /new Date\(/, /performance\.now/]) {
    ok(!banned.test(code), `bounty_proposer.ts 的代码里出现 ${banned}`);
  }
});

test('FND279-7 新手单被接走 / 到期 / 结案之后,下一次提案会再补新手单;没到期的新手单仍算数', () => {
  let accepted = 0;
  let dueNow = 0;
  let alive = 0;
  let aliveHigh = 0;
  let lifecycle = 0;
  let expired = 0;
  const need = (out: ProposeOutcome, where: string): void => {
    ok(out.posted, `${where}:应补发一张新手单,实得 ${tag(out)}`);
    if (out.posted) ok(isNewbie(out.quest), `${where}:补发的不是新手单(门槛 ${out.quest.minPlayerLevel})`);
  };
  for (let seed = 1; seed <= 300; seed += 1) {
    const probe = twoPosted(seed);
    if (probe === null || probe.posts.filter(isNewbie).length !== 1) continue;
    const newbieId = probe.posts.filter(isNewbie)[0].questId;
    const fresh = (): { w: LivingWorldStore; n: QuestRow; now: number } => {
      const t = twoPosted(seed);
      if (t === null) throw new Error('前置:同一 seed 第二次必须得到同样的两张单');
      return { w: t.w, n: t.posts.filter(isNewbie)[0], now: at(t.slot) };
    };
    eq(fresh().n.questId, newbieId, `种子 ${seed}:前置:两次造板结果应一致`);

    /* (a) 被接走:ACCEPTED 的新手单仍占名额,但别的新手看不到它,不算「板上有新手单」。 */
    {
      const { w, n, now } = fresh();
      const acc = acceptQuest(w, { questId: n.questId, playerId: 'p1', playerLevel: NEWBIE_LEVEL, nowMs: now - 1 });
      if (!acc.ok) throw new Error(`前置:接取应成功,实得 ${JSON.stringify(acc)}`);
      need(proposeOne(w, ROOM, seed, now), `种子 ${seed} 新手单被接走后`);
      accepted += 1;
    }
    /* (b) 恰在到期时刻(`nowMs >= expiresAt` 即到期,与内核 `isDue` 同口径):还没被 `expireDue` 清走,但已经接不了。 */
    {
      const { w, n, now } = fresh();
      w.upsertQuest({ ...n, expiresAt: now });
      need(proposeOne(w, ROOM, seed, now), `种子 ${seed} 新手单恰在到期时刻`);
      dueNow += 1;
    }
    /* (c) 差 1 毫秒到期:仍可接,仍算板上有新手单 ⇒ 不受限,非新手单照样会发。 */
    {
      const { w, n, now } = fresh();
      w.upsertQuest({ ...n, expiresAt: now + 1 });
      const out = proposeOne(w, ROOM, seed, now);
      if (out.posted && !isNewbie(out.quest)) aliveHigh += 1;
      alive += 1;
    }
  }
  /* (d)(e) 板满的完整生命周期:接走 → 结案腾出名额 → 补新手单;真走 `expireDue` 退托管 → 补新手单。 */
  for (let seed = 1; seed <= 300; seed += 1) {
    const w = forensic();
    const { posts, lastSlot } = fillBoard(w, seed);
    if (posts.length !== MAX_OPEN_PER_ROOM || posts.filter(isNewbie).length !== 1) continue;
    const n = posts.filter(isNewbie)[0];
    const acc = acceptQuest(w, { questId: n.questId, playerId: 'p1', playerLevel: NEWBIE_LEVEL, nowMs: at(lastSlot) + 1 });
    if (!acc.ok) throw new Error(`前置:接取应成功,实得 ${JSON.stringify(acc)}`);
    eq(tag(proposeOne(w, ROOM, seed, at(lastSlot + 1))), 'ROOM_FULL', `种子 ${seed}:被接走的单仍占名额,板仍是满的`);
    w.upsertQuest({ ...acc.quest, status: 'SETTLED' });
    need(proposeOne(w, ROOM, seed, at(lastSlot + 1)), `种子 ${seed} 新手单结案腾出名额后`);
    lifecycle += 1;

    const w2 = forensic();
    const b2 = fillBoard(w2, seed);
    const n2 = b2.posts.filter(isNewbie)[0];
    const nowX = at(b2.lastSlot + 2);
    w2.upsertQuest({ ...n2, expiresAt: nowX });
    eq(expireDue(w2, ROOM, nowX).refunded.length, 1, `种子 ${seed}:只有那张新手单到期`);
    need(proposeOne(w2, ROOM, seed, nowX), `种子 ${seed} 新手单到期退托管后`);
    expired += 1;
  }
  ok(accepted >= 60 && dueNow >= 60 && alive >= 60, `只有 ${accepted}/${dueNow}/${alive} 个种子走通了接走 / 到期 / 未到期三种情形,没有覆盖力`);
  ok(aliveHigh >= 10, `没到期的新手单仍算数时,第 3 张里只有 ${aliveHigh} 张非新手单:保底把仍可接的新手单当成了没有`);
  ok(lifecycle >= 60 && expired >= 60, `完整生命周期只走通了 ${lifecycle}/${expired} 个种子,没有覆盖力`);
});

test('FND279-8 手造板面:哪些在册行算「板上有新手单」(状态 / 到期 / 无截止 / 空位数的边界)', () => {
  const SEEDS_8 = 150;
  const FAR = NOW + 1_000_000;
  const R = (n: number): string => `dyn_r1_${String(n).padStart(8, '0')}`;
  /** 每个场景:手造的在册 / 已结案行,以及「这次发布是否应受保底限制(只许发新手单)」。 */
  const scenes: ReadonlyArray<readonly [string, QuestRow[], boolean]> = [
    ['两张高阶:POSTED + ACCEPTED', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'ACCEPTED', 'npc_b', HIGH_LEVEL, FAR)], true],
    ['新手单已被接走(ACCEPTED)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'ACCEPTED', 'npc_b', NEWBIE_LEVEL, FAR)], true],
    ['新手单已接走待交付(READY_TO_TURN_IN)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'READY_TO_TURN_IN', 'npc_b', NEWBIE_LEVEL, FAR)], true],
    ['新手单恰在到期时刻(nowMs >= expiresAt 即到期)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', NEWBIE_LEVEL, NOW)], true],
    ['新手单已过期很久但还挂着(没被 expireDue 清走)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', NEWBIE_LEVEL, NOW - 500_000)], true],
    ['一张新手单已结案(SETTLED),不在册、不占名额也不算数', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', HIGH_LEVEL, FAR), questRow(R(3), 'SETTLED', 'npc_c', NEWBIE_LEVEL, NOW - 5_000_000)], true],
    ['一张新手单已过期结案(EXPIRED)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', HIGH_LEVEL, FAR), questRow(R(3), 'EXPIRED', 'npc_c', NEWBIE_LEVEL, NOW - 5_000_000)], true],
    ['一张新手单已撤销(CANCELLED)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', HIGH_LEVEL, FAR), questRow(R(3), 'CANCELLED', 'npc_c', NEWBIE_LEVEL, NOW - 5_000_000)], true],
    ['板上有一张还能接的新手单(POSTED,未到期)', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', NEWBIE_LEVEL, FAR)], false],
    ['新手单差 1 毫秒到期:仍可接', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', NEWBIE_LEVEL, NOW + 1)], false],
    ['新手单没有截止(expiresAt = null):永不到期,仍可接', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR), questRow(R(2), 'POSTED', 'npc_b', NEWBIE_LEVEL, null)], false],
    ['只在册 1 张高阶:还剩 2 个空位,这次不占最后一个', [questRow(R(1), 'POSTED', 'npc_a', HIGH_LEVEL, FAR)], false],
    ['空板:还剩 3 个空位', [], false],
  ];
  for (const [label, mk] of FIXTURES) {
    for (const [scene, rows, restricted] of scenes) {
      let posted = 0;
      let high = 0;
      for (let seed = 1; seed <= SEEDS_8; seed += 1) {
        const w = mk();
        for (const r of rows) w.upsertQuest(r);
        const out = proposeOne(w, ROOM, seed, NOW);
        if (!out.posted) {
          if (restricted) ok(out.skipped === 'NO_CANDIDATE', `${label}「${scene}」种子 ${seed}:不发布的原因应是 NO_CANDIDATE,实得 ${out.skipped}`);
          continue;
        }
        posted += 1;
        if (!isNewbie(out.quest)) {
          high += 1;
          ok(!restricted, `${label}「${scene}」种子 ${seed}:板上没有可接的新手单、只剩最后一个空位,却发了非新手单(门槛 ${out.quest.minPlayerLevel})`);
        }
      }
      if (restricted) {
        eq(posted, SEEDS_8, `${label}「${scene}」:居民配得出新手单,保底的枚举路径每个种子都该发出一张(实发 ${posted})`);
      } else {
        ok(high >= SEEDS_8 / 5, `${label}「${scene}」:不受限的发布里非新手单只有 ${high}/${SEEDS_8} 张,保底在不该限制时限制了`);
      }
    }
  }
});

/**
 * 事务内看不到任何库存的存储(与 264 同形):提案阶段(事务外)读得到库存、`postQuest`(事务内)读不到 ⇒ 内核必以 NOT_OWNED 拒绝。
 * 用来造「提案器配出了单、内核全拒」的路径,并数 `postQuest` 被调了几次。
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

/** 「板上两张高阶单、剩最后一个空位」:保底必然生效的板面。发布者 npc_a / npc_b,门槛取估值表第二段。 */
function twoHighRows(w: LivingWorldStore): LivingWorldStore {
  w.upsertQuest(questRow('dyn_r1_00000001', 'POSTED', 'npc_a', HIGH_LEVEL, NOW + 1_000_000));
  w.upsertQuest(questRow('dyn_r1_00000002', 'POSTED', 'npc_b', HIGH_LEVEL, NOW + 1_000_000));
  return w;
}

/** 提案器一次 `proposeOne` 最多试几个候选(设计数值,264-17 钉着;保底的两条路径各自受它约束)。 */
const TRIES = 6;

test('FND279-9 保底的两条路径都经 postQuest,内核全拒时总尝试次数有界:随机路径 ≤ 6 次 + 枚举路径恰 6 次', () => {
  let min = Number.POSITIVE_INFINITY;
  let max = 0;
  for (let seed = 1; seed <= 200; seed += 1) {
    const calls = { atomic: 0 };
    const w = blindInAtomic(twoHighRows(forensic()), calls);
    const out = proposeOne(w, ROOM, seed, NOW);
    eq(tag(out), 'ALL_REJECTED', `种子 ${seed}:配出了新手单但内核全拒,应是 ALL_REJECTED`);
    if (!out.posted) {
      const counted = Object.values(out.rejected).reduce((a, b) => a + b, 0);
      eq(counted, calls.atomic, `种子 ${seed}:rejected 的计数应等于 postQuest 被调的次数`);
    }
    min = Math.min(min, calls.atomic);
    max = Math.max(max, calls.atomic);
  }
  ok(min >= TRIES, `最少只调了 ${min} 次 postQuest:枚举路径没有走满 ${TRIES} 次(库存里新手单候选远多于 ${TRIES} 个)`);
  ok(max <= 2 * TRIES, `最多调了 ${max} 次 postQuest:超过两条路径各 ${TRIES} 次的上界`);
});

/**
 * 薄夹具:报酬只有 108(5 件,富余 2),目标池只剩 118。配平后能留下的只有「报酬 1 件、目标 4 件」(难度 32,新手单);
 * 报酬 1 件多要 1 件(5 件)、报酬 2 件(7 / 8 件)都超过目标件数上限 4,必须被丢掉 —— 枚举路径若漏掉这条筛选,会发出 5 / 7 件的新手单。
 */
const THIN_WANT = 118;
const thin = (): LivingWorldStore => roster(() => [
  s(108, KEEP_PER_ITEM + 2),
  ...ITEM_LIST
    .filter((it) => it.id >= 101 && it.id <= 130 && isPricedItem(it.id) && it.id !== 108 && it.id !== THIN_WANT)
    .map((it) => s(it.id, KEEP_PER_ITEM)),
]);

test('FND279-10 枚举路径的筛选没放松:目标件数上限在两条路径上相同(薄夹具里唯一合规的新手单是 1 件报酬换 4 件目标)', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const w = twoHighRows(thin());
    const before = ledger(w);
    const out = proposeOne(w, ROOM, seed, NOW);
    ok(out.posted, `种子 ${seed}:薄夹具里配得出新手单,应发布,实得 ${tag(out)}`);
    if (!out.posted) continue;
    ok(isNewbie(out.quest), `种子 ${seed}:发了非新手单(门槛 ${out.quest.minPlayerLevel})`);
    const want = wantOf(out.quest);
    eq(want.itemId, THIN_WANT, `种子 ${seed}:目标物品`);
    eq(want.count, 4, `种子 ${seed}:目标件数应恰为 4(5 件 / 7 件的组合超过上限 4,必须被丢掉),实得 ${want.count}`);
    eq(JSON.stringify(out.quest.rewards.items), JSON.stringify([{ itemId: 108, count: 1 }]), `种子 ${seed}:报酬`);
    eq(ledger(w), before, `种子 ${seed}:托管守恒`);
  }
});

/** 判据 11 的对照表:改动前提交 c75c8cf 上、「板上两张高阶、剩最后一个空位」的板面里,改动前本来就会发新手单的种子(1..120 里取前 40 个)。 */
const PARITY_SEEDS = [
  1, 4, 6, 7, 8, 9, 14, 15, 17, 18, 21, 26, 31, 33, 36, 38, 39, 46, 48, 49, 50, 56, 67, 70, 71, 75, 76, 77, 78, 80, 81, 85, 89, 91, 93, 94,
  96, 98, 99, 100,
];
/** 这 40 个种子在改动前发出的单的「内容签名」逐行拼接后的 sha1(改动前副本里实得,不是改动后抄来的)。 */
const PARITY_DIGEST = '022ba2fc2dcfdbcf8aa8e233c6f43324e6b7ab2b';

test('FND279-11 保底生效的板面里,改动前本来就会发新手单的种子:发出的单与改动前逐位相同(保底不改随机流)', () => {
  const lines: string[] = [];
  for (const seed of PARITY_SEEDS) {
    const out = proposeOne(twoHighRows(forensic()), ROOM, seed, NOW);
    ok(out.posted && isNewbie(out.quest), `种子 ${seed}:改动前发的是新手单,现在也应发新手单,实得 ${tag(out)}`);
    lines.push(`${seed}:${sig(out)}`);
  }
  eq(createHash('sha1').update(lines.join('\n')).digest('hex'), PARITY_DIGEST, '与改动前逐位一致的摘要');
});

report('WS-FND-279');
