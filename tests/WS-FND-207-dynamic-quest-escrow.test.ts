/**
 * WS-FND-207 · 动态悬赏与 Escrow 托管(活态世界 Q 车道阶段二)。
 *
 * 守的是设计文档 §4.3 的三句话:发布即锁定、交付即原子划转、超时 / 撤单即原路退回。
 * 守不住的后果是经济崩坏:空头支票(发布了却没扣库存)、物品凭空出现(托管释放了又退一遍)、
 * 物品凭空消失(交付到一半抛错,玩家的东西被收走却没入账)、重复结算(同一单领两次奖)。
 *
 * 判据分四层:
 *  1. 场景判据:Lv.90 NPC 带飞不了 Lv.1;Lv.3 学徒面对 Lv.30 玩家只给得出 T1–T2;拔 5 棵草换不到传奇法杖;
 *     每道校验各配「差 1 点价值 / 差 1 级 / 差 1 件库存」的边界反例。
 *  2. 拒绝之后世界分毫不动:每条拒绝路径都对「NPC 库存 + 托管 + 任务行 + 好感 + 玩家背包」整体取快照比对。
 *  3. 故障注入:发布与交付的每一个会写状态的步骤之前 / 之后抛错,各方库存必须原样,重试必须得到同一个终态。
 *  4. 守恒性质:固定种子随机混合序列,每一步之后「NPC 库存 + 托管 + 玩家背包」每种物品总量 = 世界注入的账。
 *
 * 夹具全部是 `items.ts` 里真实存在的物品,FND207-0 逐个核对它们的价值与难度:
 * 物品表改价时红在那一条,而不是让后面十几条莫名其妙地红。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-207-dynamic-quest-escrow.test.ts`
 */
import { readFileSync } from 'node:fs';
import { itemValue } from '../shared/constants/items.ts';
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { MAX_LEVEL } from '../shared/types/entities.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type {
  ItemStack, LivingWorldStore, NpcRow, PlayerInventoryPort, QuestCategory, QuestObjective, QuestRewards, QuestRow,
  QuestStatus,
} from '../server/src/npc/livingworld_types.ts';
import {
  QUEST_CATEGORIES, acceptQuest, cancelQuest, escrowIdOf, expireDue, listBoard, nextQuestId, postQuest, recordProgress,
  turnIn, type QuestProposal,
} from '../server/src/quests/dynamic_quest.ts';
import {
  estimateDifficulty, evaluateItemValue, npcTierCap, playerRewardCap, playerTierCap, rewardEquivalenceCeiling,
} from '../server/src/quests/valuation.ts';

/* ═════════════════════ 夹具:物品、人物、时间 ═════════════════════ */

const ROOM = 'r1';
const ROOM2 = 'r2';
const SAGE = 'npc_sage'; // Lv.90 传奇
const SMITH = 'npc_smith'; // Lv.20
const APPRENTICE = 'npc_apprentice'; // Lv.3 学徒
const OTHER = 'npc_other'; // Lv.20,在另一个房间
const ALL_NPCS = [SAGE, SMITH, APPRENTICE, OTHER];
const ALL_PLAYERS = ['p1', 'p2', 'p3'];
const ROOMS = [ROOM, ROOM2];
const NOW = 1_000_000;
const HOUR = 3_600_000;

const GRASS = 118; // 柔韧风草 8
const LOG = 101; // 暖松原木 10
const FLOORBOARD = 303; // 暖松人字木地板 10
const PLANK = 151; // 精刨松木板 16(有配方,可 CRAFT)
const SHOVEL = 212; // 140,T2
const SNOWBALL = 233; // 145,T2
const FLUTE = 211; // 150,T3
const KEYBOARD = 254; // 300,T4
const ARMOR = 727; // 480,T4
const FOUNTAIN = 528; // 500,T5
const STAFF = 718; // 520,T5「传奇法杖」
const KEY = 741; // 720,T5
const UNPRICED = 746; // 毛团:value = 0

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });
const del = (itemId: number, count: number): QuestObjective => ({ type: 'DELIVER_ITEM', itemId, count });
const craft = (itemId: number, count: number): QuestObjective => ({ type: 'CRAFT_ITEM', itemId, count });
const kill = (mobId: string, count: number): QuestObjective => ({ type: 'KILL_MOB', mobId, count });
const reach = (regionId: string): QuestObjective => ({ type: 'REACH_REGION', regionId });

function rw(items: ItemStack[], affinity = 0): QuestRewards {
  return { gold: 0, items, xp: 0, affinity, grants: [] };
}

/** 默认提案:交付 5 原木(难度 50,等价天花板 75),报酬 5 风草(40 点),门槛 Lv.1。 */
function prop(over: Partial<QuestProposal> = {}): QuestProposal {
  return {
    issuerNpcId: SAGE, category: 'GATHER_DELIVER', objectives: [del(LOG, 5)], rewards: rw([s(GRASS, 5)]),
    minPlayerLevel: 1, expiresAt: NOW + HOUR, ...over,
  };
}

function npcRow(npcId: string, level: number, roomId: string): NpcRow {
  return {
    npcId, roomId, name: npcId, stage: 'ADULT', level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

/**
 * 固定主线行:动态悬赏内核必须把它当作「不存在」。
 * 主线行可以带剧情核心 NPC 当发布者(设计文档 §4.1),所以夹具默认给了 issuerNpcId:
 * 只看「发布者非空」来认动态悬赏,会把它误当成动态悬赏。
 */
function scriptedRow(questId: string, over: Partial<QuestRow> = {}): QuestRow {
  return {
    questId, roomId: ROOM, sourceType: 'SCRIPTED_STORY', category: 'GATHER_DELIVER', issuerNpcId: SAGE, issuerLevel: 1,
    minPlayerLevel: 1, difficultyValue: 10, rewardValue: 0, maxRewardTier: 1, status: 'POSTED', objectives: [del(LOG, 1)],
    rewards: rw([]), acceptedBy: null, progress: {}, expiresAt: null, ...over,
  };
}

/* ═════════════════════ 夹具:故障注入 ═════════════════════ */

interface Fault {
  /** 从现在起数「会改状态的调用」,在第 n 个之前 / 之后抛错;sticky = 此后每个这类调用都继续抛(模拟修复也失败)。 */
  arm(n: number, mode: 'before' | 'after', sticky?: boolean): void;
  disarm(): void;
  /** 自上次 arm / disarm 以来的「会改状态的调用」次数。 */
  seen(): number;
  effect<T>(label: string, fn: () => T): T;
}

function createFault(): Fault {
  let seen = 0;
  let target = 0;
  let when: 'before' | 'after' = 'after';
  let keepFailing = false;
  let tripped = false;
  return {
    arm(n, mode, sticky = false) {
      seen = 0; target = n; when = mode; keepFailing = sticky; tripped = false;
    },
    disarm() {
      seen = 0; target = 0; keepFailing = false; tripped = false;
    },
    seen: () => seen,
    effect<T>(label: string, fn: () => T): T {
      seen++;
      if (tripped && keepFailing) throw new Error(`INJECTED_STICKY_${label}`);
      const hit = target > 0 && !tripped && seen === target;
      if (hit && when === 'before') {
        tripped = true;
        throw new Error(`INJECTED_BEFORE_${label}#${seen}`);
      }
      const r = fn();
      if (hit && when === 'after') {
        tripped = true;
        throw new Error(`INJECTED_AFTER_${label}#${seen}`);
      }
      return r;
    },
  };
}

/** 包一层存储:五个写方法都过故障点;`atomic` 原样交给内层,所以回滚语义就是参考实现自己的。 */
function withFault(inner: LivingWorldStore, f: Fault): LivingWorldStore {
  return {
    ...inner,
    adjustNpcItem: (n, i, d) => f.effect('adjustNpcItem', () => inner.adjustNpcItem(n, i, d)),
    putEscrow: (r) => f.effect('putEscrow', () => inner.putEscrow(r)),
    deleteEscrow: (id) => f.effect('deleteEscrow', () => inner.deleteEscrow(id)),
    upsertQuest: (r) => f.effect('upsertQuest', () => inner.upsertQuest(r)),
    upsertRelation: (r) => f.effect('upsertRelation', () => inner.upsertRelation(r)),
  };
}

interface BagPort extends PlayerInventoryPort {
  /** 背包最多放多少件(按件数计,足以表达「放得下 / 放不下」)。 */
  capacity: number;
  /** 这些物品的 `take` 一律返回 false,而 `count` 仍说够:模拟端口自己与自己不一致。 */
  refuseTake: Set<number>;
  /** true = `give` 放不下就抛 BAG_FULL:模拟会拒收的真端口。 */
  strictGive: boolean;
  /** true = `canReceive` 一律说放得下:模拟预检失真的端口。 */
  optimisticCanReceive: boolean;
  bagOf(playerId: string): ItemStack[];
  /** 夹具直接增减背包(世界来源 / 玩家随手扔东西),不过故障点也不查容量。 */
  put(playerId: string, itemId: number, delta: number): void;
}

function createBagPort(fault: Fault, capacity = 1000): BagPort {
  const bags = new Map<string, Map<number, number>>();
  const bag = (p: string): Map<number, number> => {
    let m = bags.get(p);
    if (m === undefined) { m = new Map(); bags.set(p, m); }
    return m;
  };
  const total = (p: string): number => {
    let t = 0;
    for (const c of bag(p).values()) t += c;
    return t;
  };
  const port: BagPort = {
    capacity,
    refuseTake: new Set(),
    strictGive: false,
    optimisticCanReceive: false,
    count: (p, id) => bag(p).get(id) ?? 0,
    canReceive: (p, items) => port.optimisticCanReceive || total(p) + items.reduce((t, x) => t + x.count, 0) <= port.capacity,
    take: (p, id, n) => fault.effect('take', () => {
      if (port.refuseTake.has(id)) return false;
      const have = bag(p).get(id) ?? 0;
      if (have < n) return false;
      if (have === n) bag(p).delete(id); else bag(p).set(id, have - n);
      return true;
    }),
    give: (p, id, n) => fault.effect('give', () => {
      if (port.strictGive && total(p) + n > port.capacity) throw new Error('BAG_FULL');
      bag(p).set(id, (bag(p).get(id) ?? 0) + n);
    }),
    bagOf: (p) => [...bag(p).entries()].sort((a, b) => a[0] - b[0]).map(([itemId, count]) => ({ itemId, count })),
    put: (p, id, delta) => {
      const next = (bag(p).get(id) ?? 0) + delta;
      if (next < 0) throw new Error('夹具:背包不够扣');
      if (next === 0) bag(p).delete(id); else bag(p).set(id, next);
    },
  };
  return port;
}

interface World {
  raw: LivingWorldStore;
  store: LivingWorldStore;
  port: BagPort;
  fault: Fault;
}

function makeWorld(
  npcs: readonly (readonly [string, number, string?])[], stock: Record<string, readonly ItemStack[]> = {},
): World {
  const raw = createMemoryLivingWorldStore();
  for (const [npcId, level, room] of npcs) raw.upsertNpc(npcRow(npcId, level, room ?? ROOM));
  for (const [npcId, stacks] of Object.entries(stock)) for (const x of stacks) raw.adjustNpcItem(npcId, x.itemId, x.count);
  const fault = createFault();
  return { raw, store: withFault(raw, fault), port: createBagPort(fault), fault };
}

/** Lv.90 传奇 NPC,库存宽裕:T1 到 T5 各有。 */
const SAGE_STOCK: ItemStack[] = [
  s(LOG, 40), s(GRASS, 30), s(FLOORBOARD, 5), s(SHOVEL, 2), s(SNOWBALL), s(FLUTE, 2), s(KEYBOARD), s(ARMOR), s(FOUNTAIN),
  s(STAFF), s(KEY),
];

function sageWorld(): World {
  return makeWorld([[SAGE, 90]], { [SAGE]: SAGE_STOCK });
}

/* ═════════════════════ 夹具:快照、总量、断言工具 ═════════════════════ */

/** 世界整体快照:NPC 库存 + 全部任务行 + 托管 + 好感 + 玩家背包。拒绝与回滚的判据都是「前后快照逐位相等」。 */
function snap(w: World) {
  const quests = ROOMS.flatMap((r) => w.raw.listQuests(r));
  return {
    npcs: ALL_NPCS.map((id) => [id, w.raw.npcItems(id)]),
    quests,
    escrows: quests.map((q) => w.raw.getEscrowByQuest(q.questId)),
    relations: ALL_NPCS.flatMap((n) => ALL_PLAYERS.map((p) => w.raw.getRelation(n, p))),
    bags: ALL_PLAYERS.map((p) => [p, w.port.bagOf(p)]),
  };
}

/** 每种物品在「NPC 库存 + 托管 + 玩家背包」三处的合计。守恒就是这个对象在任何一步之后都不变。 */
function totals(w: World): Record<number, number> {
  const t: Record<number, number> = {};
  const add = (stacks: readonly ItemStack[]): void => {
    for (const x of stacks) t[x.itemId] = (t[x.itemId] ?? 0) + x.count;
  };
  for (const n of ALL_NPCS) add(w.raw.npcItems(n));
  for (const r of ROOMS) {
    for (const q of w.raw.listQuests(r)) {
      const e = w.raw.getEscrowByQuest(q.questId);
      if (e !== null) add(e.items);
    }
  }
  for (const p of ALL_PLAYERS) add(w.port.bagOf(p));
  return t;
}

const stockOf = (w: World, npcId: string, itemId: number): number =>
  w.raw.npcItems(npcId).find((x) => x.itemId === itemId)?.count ?? 0;

const bagTotal = (w: World, playerId: string): number => w.port.bagOf(playerId).reduce((t, x) => t + x.count, 0);

function reasonOf(r: { ok: boolean; reason?: string }): string {
  return r.ok ? 'OK' : (r.reason ?? 'NO_REASON');
}

function okOf<T extends { ok: boolean }>(r: T, what: string): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`${what}:期望成功,实际 ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

function mustPost(w: World, p: QuestProposal, nowMs = NOW): QuestRow {
  return okOf(postQuest(w.store, p, nowMs), '发布').quest;
}

function mustAccept(w: World, questId: string, playerId: string, playerLevel: number, nowMs = NOW): QuestRow {
  return okOf(acceptQuest(w.store, { questId, playerId, playerLevel, nowMs }), `接取 ${questId}`).quest;
}

function thrown(fn: () => unknown): string | null {
  try {
    fn();
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * 标准交付单:交付 5 原木 + 合成 2 木板(难度 82,T2,门槛 Lv.6),报酬 6 风草 + 2 原木 + 好感 4。
 * 报酬与交付物在原木上有重叠:专门喂「失败后按快照修复」的净差算法。玩家 p1 已接取。
 */
function deliveryProposal(over: Partial<QuestProposal> = {}): QuestProposal {
  return prop({
    objectives: [del(LOG, 5), craft(PLANK, 2)], rewards: rw([s(GRASS, 6), s(LOG, 2)], 4), minPlayerLevel: 6, ...over,
  });
}

function acceptedDelivery(opts: { capacity?: number; bag?: ItemStack[] } = {}): { w: World; quest: QuestRow } {
  const w = sageWorld();
  if (opts.capacity !== undefined) w.port.capacity = opts.capacity;
  for (const x of opts.bag ?? [s(LOG, 7), s(PLANK, 2), s(FLOORBOARD)]) w.port.put('p1', x.itemId, x.count);
  const quest = mustPost(w, deliveryProposal());
  mustAccept(w, quest.questId, 'p1', 6);
  return { w, quest };
}

const turnInOf = (w: World, questId: string, playerId: string, nowMs = NOW + 5) =>
  turnIn(w.store, w.port, { questId, playerId, nowMs });

/* ═════════════════════ 1. 发布 ═════════════════════ */

test('FND207-0 夹具核对:测试依赖的物品价值、难度与最低接取等级与估值内核一致', () => {
  const values: [number, number][] = [
    [GRASS, 8], [LOG, 10], [FLOORBOARD, 10], [PLANK, 16], [SHOVEL, 140], [SNOWBALL, 145], [FLUTE, 150],
    [KEYBOARD, 300], [ARMOR, 480], [FOUNTAIN, 500], [STAFF, 520], [KEY, 720],
  ];
  for (const [id, v] of values) eq(itemValue(id), v, `物品 ${id} 的 value`);
  eq(itemValue(UNPRICED), 0, '未标价夹具必须 value = 0');
  const diff = (o: QuestObjective[]): [number, number] => {
    const r = estimateDifficulty(o);
    if (!r.ok) throw new Error(`估值被拒:${r.reason}`);
    return [r.difficultyValue, r.tier];
  };
  eq(diff([del(LOG, 5)]), [50, 1], '5 原木');
  eq(diff([kill('mob_boar', 2)]), [144, 2], '2 野猪');
  eq(diff([kill('mob_boar', 3)]), [216, 3], '3 野猪');
  eq(diff([kill('mob_clock_knight', 1)]), [450, 4], '1 发条骑士');
  eq(diff([kill('mob_clock_knight', 2)]), [900, 5], '2 发条骑士');
  eq(diff([del(LOG, 5), craft(PLANK, 2)]), [82, 2], '交付 5 原木 + 合成 2 木板');
  eq(diff([kill('mob_sheep', 1)]), [18, 1], '1 绵羊');
});

test('FND207-1 发布成功:任务行字段、托管、库存扣除、任务 id 方案;事后改提案不影响已发布的任务', () => {
  const w = makeWorld([[SAGE, 90], [OTHER, 20, ROOM2]], { [SAGE]: SAGE_STOCK, [OTHER]: [s(GRASS, 9)] });
  const objectives = [kill('mob_boar', 2)];
  const before = totals(w);
  const q = mustPost(w, prop({ category: 'HUNT', objectives, rewards: rw([s(SHOVEL)], 3), minPlayerLevel: 6 }));
  eq(q, {
    questId: 'dyn_r1_00000001', roomId: ROOM, sourceType: 'NPC_DYNAMIC', category: 'HUNT', issuerNpcId: SAGE,
    issuerLevel: 90, minPlayerLevel: 6, difficultyValue: 144, rewardValue: 140, maxRewardTier: 2, status: 'POSTED',
    objectives: [kill('mob_boar', 2)], rewards: { gold: 0, items: [s(SHOVEL)], xp: 0, affinity: 3, grants: [] },
    acceptedBy: null, progress: {}, expiresAt: NOW + HOUR,
  }, '任务行');
  eq(w.raw.getQuest(q.questId), q, '存储里的行与返回值一致');
  eq(w.raw.getEscrowByQuest(q.questId), {
    escrowId: 'esc_dyn_r1_00000001', questId: q.questId, npcId: SAGE, items: [s(SHOVEL)], gold: 0, lockedAt: NOW,
  }, '托管行');
  eq(escrowIdOf(q.questId), 'esc_dyn_r1_00000001', '托管 id 由任务 id 直接推出');
  eq(stockOf(w, SAGE, SHOVEL), 1, '库存 2 → 1:发布即锁定');
  eq(totals(w), before, 'NPC 库存 + 托管 + 背包 的总量不变');

  const q2 = mustPost(w, prop());
  eq(q2.questId, 'dyn_r1_00000002', '同房间序号递增');
  const q3 = mustPost(w, prop({ issuerNpcId: OTHER }));
  eq(q3.questId, 'dyn_r2_00000001', '另一个房间从 1 号起,带房间前缀所以不撞车');
  eq(nextQuestId(w.raw, ROOM), 'dyn_r1_00000003', '只读预览下一个 id');

  (objectives[0] as { count: number }).count = 99;
  eq(w.raw.getQuest(q.questId)?.objectives, [kill('mob_boar', 2)], '提案事后被改,已发布的任务不受影响');
  eq(q.objectives, [kill('mob_boar', 2)], '返回的任务行也不与提案共用引用');
});

test('FND207-2 发布:报酬叠先规范化再托管;同一物品拆成几叠写也绕不过库存', () => {
  const w = makeWorld([[SAGE, 90]], { [SAGE]: [s(LOG, 10), s(GRASS, 5)] });
  const q = mustPost(w, prop({ rewards: rw([s(GRASS, 3), s(LOG), s(GRASS, 2)]) }));
  eq(q.rewards.items, [s(LOG), s(GRASS, 5)], '合并同 id、按 itemId 升序');
  eq(w.raw.getEscrowByQuest(q.questId)?.items, [s(LOG), s(GRASS, 5)], '托管里也是规范化后的叠');
  eq(w.raw.npcItems(SAGE), [s(LOG, 9)], '风草 5 件全部转入托管,库存行删除');

  const w2 = makeWorld([[SAGE, 90]], { [SAGE]: [s(GRASS, 5)] });
  const before = snap(w2);
  const r = postQuest(w2.store, prop({ rewards: rw([s(GRASS, 3), s(GRASS, 3)]) }), NOW);
  ok(!r.ok && r.reason === 'REWARD_REJECTED' && r.detail === 'NOT_OWNED', `拆成 3 + 3 两叠,合并后 6 件 > 库存 5 件:${JSON.stringify(r)}`);
  eq(snap(w2), before, '被拒后世界不动');
});

test('FND207-3 发布拒绝:每个原因都带结构化信息,拒绝之后世界分毫不动;差一点的边界都能通过', () => {
  interface Reject {
    name: string; p: QuestProposal; reason: string; detail?: string; index?: number; requiredMinLevel?: number;
    itemId?: number;
  }
  const withRewards = (r: QuestRewards): QuestProposal => prop({ rewards: r });
  const rejects: Reject[] = [
    { name: '发布者不存在', p: prop({ issuerNpcId: 'npc_ghost' }), reason: 'ISSUER_NOT_FOUND' },
    { name: '任务类别不合法', p: prop({ category: 'PIRACY' as unknown as QuestCategory }), reason: 'BAD_CATEGORY' },
    ...[0, MAX_LEVEL + 1, 1.5, NaN].map((minPlayerLevel): Reject => ({
      name: `门槛等级 ${minPlayerLevel}`, p: prop({ minPlayerLevel }), reason: 'BAD_MIN_LEVEL',
    })),
    ...[NOW, NOW - 1, NaN, Infinity].map((expiresAt): Reject => ({
      name: `截止时间 ${expiresAt}(没有截止的悬赏会永久锁死资产)`, p: prop({ expiresAt }), reason: 'BAD_EXPIRY',
    })),
    { name: '空目标', p: prop({ objectives: [] }), reason: 'OBJECTIVES_INVALID', detail: 'EMPTY_OBJECTIVES', index: -1 },
    {
      name: '第二个目标是未知怪物', p: prop({ objectives: [del(LOG, 1), kill('mob_nope', 1)] }),
      reason: 'OBJECTIVES_INVALID', detail: 'UNKNOWN_MOB', index: 1,
    },
    { name: '交付 0 件', p: prop({ objectives: [del(LOG, 0)] }), reason: 'OBJECTIVES_INVALID', detail: 'BAD_COUNT', index: 0 },
    { name: '交付未标价物品', p: prop({ objectives: [del(UNPRICED, 1)] }), reason: 'OBJECTIVES_INVALID', detail: 'UNPRICED_ITEM', index: 0 },
    {
      name: 'T2 难度、门槛 Lv.5(差 1 级)', p: prop({ objectives: [kill('mob_boar', 2)], minPlayerLevel: 5 }),
      reason: 'MIN_LEVEL_BELOW_DIFFICULTY', requiredMinLevel: 6,
    },
    {
      name: 'T3 难度、门槛 Lv.12(差 1 级)', p: prop({ objectives: [kill('mob_boar', 3)], minPlayerLevel: 12 }),
      reason: 'MIN_LEVEL_BELOW_DIFFICULTY', requiredMinLevel: 13,
    },
    {
      name: 'T5 难度、门槛 Lv.22(差 1 级)', p: prop({ objectives: [kill('mob_clock_knight', 2)], minPlayerLevel: 22 }),
      reason: 'MIN_LEVEL_BELOW_DIFFICULTY', requiredMinLevel: 23,
    },
    { name: '报酬含金币', p: withRewards({ ...rw([s(GRASS, 5)]), gold: 1 }), reason: 'REWARD_REJECTED', detail: 'GOLD_NOT_SUPPORTED' },
    { name: '报酬含经验', p: withRewards({ ...rw([s(GRASS, 5)]), xp: 1 }), reason: 'REWARD_REJECTED', detail: 'XP_NOT_SUPPORTED' },
    {
      name: '报酬含技能凭证', p: withRewards({ ...rw([s(GRASS, 5)]), grants: [{ kind: 'SKILL', id: 'sword_basic', tier: 1 }] }),
      reason: 'REWARD_REJECTED', detail: 'GRANTS_NOT_SUPPORTED',
    },
    { name: '好感度为负', p: withRewards(rw([s(GRASS, 5)], -1)), reason: 'REWARD_REJECTED', detail: 'BAD_AFFINITY' },
    { name: '一无所有的报酬', p: withRewards(rw([], 0)), reason: 'REWARD_REJECTED', detail: 'EMPTY_REWARD' },
    { name: '报酬里有不在物品表的物品', p: withRewards(rw([s(999999)])), reason: 'REWARD_REJECTED', detail: 'UNKNOWN_ITEM', itemId: 999999 },
    { name: '报酬里有未标价物品', p: withRewards(rw([s(UNPRICED)])), reason: 'REWARD_REJECTED', detail: 'UNPRICED_ITEM', itemId: UNPRICED },
    { name: '风草要 31 件、库存 30 件(差 1 件)', p: withRewards(rw([s(GRASS, 31)])), reason: 'REWARD_REJECTED', detail: 'NOT_OWNED', itemId: GRASS },
    { name: '键盘要 2 件、库存 1 件(差 1 件)', p: withRewards(rw([s(KEYBOARD, 2)])), reason: 'REWARD_REJECTED', detail: 'NOT_OWNED', itemId: KEYBOARD },
    { name: '风草 10 件 = 80 点 > 难度 50 的天花板 75', p: withRewards(rw([s(GRASS, 10)])), reason: 'REWARD_REJECTED', detail: 'EXCEEDS_EQUIVALENCE' },
  ];
  for (const c of rejects) {
    const w = sageWorld();
    const before = snap(w);
    const r = postQuest(w.store, c.p, NOW);
    ok(!r.ok, `${c.name}:应被拒`);
    if (r.ok) continue;
    eq(r.reason, c.reason, `${c.name}:reason`);
    if (c.detail !== undefined) eq<unknown>(r.detail, c.detail, `${c.name}:detail`);
    if (c.index !== undefined) eq<unknown>(r.index, c.index, `${c.name}:出问题的目标下标`);
    if (c.requiredMinLevel !== undefined) eq<unknown>(r.requiredMinLevel, c.requiredMinLevel, `${c.name}:requiredMinLevel`);
    if (c.itemId !== undefined) eq<unknown>(r.itemId, c.itemId, `${c.name}:itemId`);
    eq(snap(w), before, `${c.name}:拒绝之后世界必须分毫不动`);
  }

  const passes: [string, Partial<QuestProposal>][] = [
    ['门槛 Lv.1(下限)', { minPlayerLevel: 1 }],
    [`门槛 Lv.${MAX_LEVEL}(玩家等级上限)`, { minPlayerLevel: MAX_LEVEL }],
    ['截止时间 now + 1 毫秒(差 1 毫秒就合规)', { expiresAt: NOW + 1 }],
    ['T2 难度 + 门槛 Lv.6', { objectives: [kill('mob_boar', 2)], minPlayerLevel: 6 }],
    ['T3 难度 + 门槛 Lv.13', { objectives: [kill('mob_boar', 3)], minPlayerLevel: 13 }],
    ['T5 难度 + 门槛 Lv.23', { objectives: [kill('mob_clock_knight', 2)], minPlayerLevel: 23 }],
    ['风草 9 件 = 72 点 ≤ 75', { rewards: rw([s(GRASS, 9)]) }],
    ['只有好感度、没有实物的报酬', { rewards: rw([], 2) }],
  ];
  for (const [name, over] of passes) {
    const w = sageWorld();
    const r = postQuest(w.store, prop(over), NOW);
    ok(r.ok, `${name}:应放行,实际 ${JSON.stringify(r)}`);
  }
});

test('FND207-4 场景:拔 5 棵草换不到传奇法杖;Lv.90 NPC 带飞不了新手;T5 报酬要 Lv.23;玩家单次报酬上限', () => {
  for (const minPlayerLevel of [1, 23, MAX_LEVEL]) {
    const w = sageWorld();
    const before = snap(w);
    const r = postQuest(w.store, prop({ objectives: [del(GRASS, 5)], rewards: rw([s(STAFF)]), minPlayerLevel }), NOW);
    ok(!r.ok && r.reason === 'REWARD_REJECTED' && r.detail === 'EXCEEDS_EQUIVALENCE',
      `拔 5 棵草换传奇法杖(门槛 Lv.${minPlayerLevel}):${JSON.stringify(r)}`);
    eq(snap(w), before, '被拒后世界不动');
  }

  /* Lv.90 的 NPC、真持有 T3+ 物品,在新手门槛(Lv.1–5)下无论配什么难度,T3+ 报酬一律发不出去。 */
  const menu: [string, QuestObjective[]][] = [
    ['T1', [del(LOG, 5)]], ['T2', [kill('mob_boar', 2)]], ['T3', [kill('mob_boar', 3)]],
    ['T4', [kill('mob_clock_knight', 1)]], ['T5', [kill('mob_clock_knight', 2)]],
  ];
  let tried = 0;
  for (let lv = 1; lv <= 5; lv++) {
    for (const [tier, objectives] of menu) {
      for (const reward of [FLUTE, KEYBOARD, STAFF, KEY, FOUNTAIN]) {
        const w = sageWorld();
        const before = snap(w);
        const r = postQuest(w.store, prop({ objectives, rewards: rw([s(reward)]), minPlayerLevel: lv }), NOW);
        ok(!r.ok, `Lv.90 NPC 向 Lv.${lv} 玩家发 ${itemValue(reward)} 点报酬(难度 ${tier}):必须被拒`);
        eq(snap(w), before, '被拒后世界不动');
        tried++;
      }
    }
  }
  eq(tried, 125, '5 个等级 × 5 档难度 × 5 件 T3+ 物品');

  /* 差 1 级:T3 报酬(笛子)配 T2 难度,门槛 Lv.5 因难度不够被拒、Lv.6 放行。 */
  for (const [lv, expected] of [[5, 'MIN_LEVEL_BELOW_DIFFICULTY'], [6, 'OK']] as const) {
    const w = sageWorld();
    const r = postQuest(w.store, prop({ objectives: [kill('mob_boar', 2)], rewards: rw([s(FLUTE)]), minPlayerLevel: lv }), NOW);
    eq(r.ok ? 'OK' : r.reason, expected, `T3 报酬、门槛 Lv.${lv}`);
  }

  /* T5 报酬:难度 T4(最低 Lv.13 可接)也能算出够价,但玩家阶位要到 Lv.23 才放行。 */
  const knight1 = [kill('mob_clock_knight', 1)];
  for (let lv = 13; lv <= 23; lv++) {
    const w = sageWorld();
    const r = postQuest(w.store, prop({ objectives: knight1, rewards: rw([s(STAFF)]), minPlayerLevel: lv }), NOW);
    if (lv < 23) {
      ok(!r.ok && r.reason === 'REWARD_REJECTED' && r.detail === 'TIER_EXCEEDS_PLAYER_CAP', `T5 报酬、门槛 Lv.${lv}:${JSON.stringify(r)}`);
    } else {
      ok(r.ok, `T5 报酬、门槛 Lv.23 放行:${JSON.stringify(r)}`);
    }
  }

  /* 玩家单次报酬上限:Lv.13 段上限 480(T4 最贵一件),品阶都合规,多一叠就超。 */
  const combo = (logs: number): QuestRewards => rw([s(KEYBOARD), s(FLUTE), s(LOG, logs)]);
  const atCap = postQuest(sageWorld().store, prop({ objectives: knight1, rewards: combo(3), minPlayerLevel: 13 }), NOW);
  ok(atCap.ok, `300 + 150 + 3×10 = 480 恰为上限:${JSON.stringify(atCap)}`);
  const w4 = sageWorld();
  const before4 = snap(w4);
  const over = postQuest(w4.store, prop({ objectives: knight1, rewards: combo(4), minPlayerLevel: 13 }), NOW);
  ok(!over.ok && over.reason === 'REWARD_REJECTED' && over.detail === 'VALUE_EXCEEDS_PLAYER_CAP', `490 点超过 Lv.13 段上限 480:${JSON.stringify(over)}`);
  eq(snap(w4), before4, '被拒后世界不动');
});

test('FND207-5 场景:Lv.3 学徒 NPC 面对 Lv.30 玩家,只能拿出自己真实持有的 T1–T2 资产;NPC 等级差 1 级的两侧', () => {
  const stock = [s(GRASS, 9), s(LOG, 10), s(SNOWBALL), s(FLUTE)];
  const apprentice = (rewards: ItemStack[]) => {
    const w = makeWorld([[APPRENTICE, 3]], { [APPRENTICE]: stock });
    const before = snap(w);
    const r = postQuest(w.store, prop({
      issuerNpcId: APPRENTICE, category: 'HUNT', objectives: [kill('mob_boar', 2)], rewards: rw(rewards), minPlayerLevel: MAX_LEVEL,
    }), NOW);
    return { w, r, before };
  };
  const t2 = apprentice([s(SNOWBALL)]);
  ok(t2.r.ok, `T2 持有物放行:${JSON.stringify(t2.r)}`);
  eq(stockOf(t2.w, APPRENTICE, SNOWBALL), 0, '雪球已转入托管');
  ok(apprentice([s(GRASS, 9)]).r.ok, 'T1 持有物 9 件放行(库存恰好够)');

  const t3 = apprentice([s(FLUTE)]);
  ok(!t3.r.ok && t3.r.reason === 'REWARD_REJECTED' && t3.r.detail === 'TIER_EXCEEDS_NPC_CAP', `就算真持有 T3,学徒也发不出:${JSON.stringify(t3.r)}`);
  eq(snap(t3.w), t3.before, '被拒后世界不动');

  const legend = apprentice([s(STAFF)]);
  ok(!legend.r.ok && legend.r.reason === 'REWARD_REJECTED' && legend.r.detail === 'NOT_OWNED' && legend.r.itemId === STAFF, `没持有的传奇法杖:${JSON.stringify(legend.r)}`);
  eq(snap(legend.w), legend.before, '被拒后世界不动');

  const short = apprentice([s(GRASS, 10)]);
  ok(!short.r.ok && short.r.reason === 'REWARD_REJECTED' && short.r.detail === 'NOT_OWNED' && short.r.itemId === GRASS, `库存 9 件、要 10 件(差 1 件):${JSON.stringify(short.r)}`);
  eq(snap(short.w), short.before, '被拒后世界不动');

  /* NPC 等级的三条分界:Lv.5/6(T3)、Lv.30/31(T4)、Lv.60/61(T5),奖品都是真持有的,门槛拉到玩家上限排除玩家侧干扰。 */
  const bands: [number, QuestObjective[], number, number][] = [
    [FLUTE, [kill('mob_boar', 2)], 5, 6],
    [KEYBOARD, [kill('mob_clock_knight', 1)], 30, 31],
    [STAFF, [kill('mob_clock_knight', 2)], 60, 61],
  ];
  for (const [reward, objectives, below, at] of bands) {
    for (const level of [below, at]) {
      const w = makeWorld([['npc_lvl', level]], { npc_lvl: [s(reward)] });
      const r = postQuest(w.store, prop({ issuerNpcId: 'npc_lvl', objectives, rewards: rw([s(reward)]), minPlayerLevel: MAX_LEVEL }), NOW);
      if (level === below) {
        ok(!r.ok && r.reason === 'REWARD_REJECTED' && r.detail === 'TIER_EXCEEDS_NPC_CAP', `NPC Lv.${level} 发 ${itemValue(reward)} 点报酬:${JSON.stringify(r)}`);
      } else {
        ok(r.ok, `NPC Lv.${level} 发 ${itemValue(reward)} 点报酬放行:${JSON.stringify(r)}`);
      }
    }
  }
});

test('FND207-6 同一份库存不能花两次:先发布的悬赏已把物品锁进托管,后发布的看到的是扣过之后的库存', () => {
  const w = makeWorld([[APPRENTICE, 3]], { [APPRENTICE]: [s(GRASS, 6)] });
  const post = (n: number) => postQuest(w.store, prop({ issuerNpcId: APPRENTICE, rewards: rw([s(GRASS, n)]) }), NOW);
  const a = okOf(post(5), '第一张(5 件)').quest;
  const r2 = post(2);
  ok(!r2.ok && r2.reason === 'REWARD_REJECTED' && r2.detail === 'NOT_OWNED', `只剩 1 件、要 2 件(差 1 件库存):${JSON.stringify(r2)}`);
  const b = okOf(post(1), '第二张(1 件,恰好是剩下的)').quest;
  const r4 = post(1);
  ok(!r4.ok && r4.detail === 'NOT_OWNED', `库存已空:${JSON.stringify(r4)}`);
  eq(w.raw.npcItems(APPRENTICE), [], '库存空了');
  ok(a.questId !== b.questId, '两张单 id 不同');
  eq(w.raw.getEscrowByQuest(a.questId)?.items, [s(GRASS, 5)], 'A 的托管');
  eq(w.raw.getEscrowByQuest(b.questId)?.items, [s(GRASS)], 'B 的托管');
  eq(totals(w), { [GRASS]: 6 }, '6 件风草没有多也没有少');
});

test('FND207-7 发布原子性(故障注入):库存扣除 / 托管写入 / 任务行写入的每一步之前或之后抛错,库存分毫不动、没有托管、没有任务行;重试得到同一结果', () => {
  const p = prop({ objectives: [del(LOG, 5)], rewards: rw([s(GRASS, 3), s(LOG, 2)]) });
  const dry = sageWorld();
  dry.fault.disarm();
  const dryQuest = mustPost(dry, p);
  const effects = dry.fault.seen();
  ok(effects >= 4, `发布至少有 4 个写步骤(两叠扣库存 + 托管 + 任务行),实际 ${effects}`);
  const finalSnap = snap(dry);
  for (const mode of ['before', 'after'] as const) {
    for (let n = 1; n <= effects; n++) {
      const tag = `第 ${n}/${effects} 个写步骤${mode === 'before' ? '之前' : '之后'}抛错`;
      const w = sageWorld();
      const before = snap(w);
      const totalsBefore = totals(w);
      w.fault.arm(n, mode);
      const err = thrown(() => postQuest(w.store, p, NOW));
      w.fault.disarm();
      ok(err !== null && err.startsWith('INJECTED_'), `${tag}:注入的错误必须原样抛出,实际 ${err}`);
      eq(snap(w), before, `${tag}:世界必须分毫不动`);
      eq(totals(w), totalsBefore, `${tag}:总量不变`);
      eq(w.raw.listQuests(ROOM), [], `${tag}:没有任务行`);
      eq(mustPost(w, p), dryQuest, `${tag}:重试得到与无故障时同一个任务`);
      eq(snap(w), finalSnap, `${tag}:重试后的终态与无故障时逐位一致`);
    }
  }
});

/* ═════════════════════ 2. 接取与公告板 ═════════════════════ */

/** 一张 T2 难度、门槛 Lv.6 的悬赏(2 野猪 = 144 点),SAGE 发布,报酬 1 铁铲(140 点)。 */
function midQuest(): { w: World; q: QuestRow } {
  const w = sageWorld();
  const q = mustPost(w, prop({
    category: 'HUNT', objectives: [kill('mob_boar', 2)], rewards: rw([s(SHOVEL)], 2), minPlayerLevel: 6,
  }));
  return { w, q };
}

const acceptOf = (w: World, questId: string, playerId: string, playerLevel: number, nowMs = NOW) =>
  acceptQuest(w.store, { questId, playerId, playerLevel, nowMs });

test('FND207-8 接取:服务端硬校验等级(差 1 级两侧),拒绝带门槛与发布者供内容层出劝退台词,拒绝后世界不动', () => {
  for (const level of [1, 5, 5.9, NaN, -3, 0]) {
    const { w, q } = midQuest();
    const before = snap(w);
    const r = acceptOf(w, q.questId, 'p1', level);
    ok(!r.ok && r.reason === 'LEVEL_TOO_LOW', `Lv.${level}:${JSON.stringify(r)}`);
    eq(!r.ok && r.minPlayerLevel, 6, `Lv.${level}:带上门槛`);
    eq(!r.ok && r.issuerNpcId, SAGE, `Lv.${level}:带上发布者`);
    eq(snap(w), before, `Lv.${level}:被拒后世界不动`);
  }
  for (const level of [6, 7, MAX_LEVEL]) {
    const { w, q } = midQuest();
    const r = okOf(acceptOf(w, q.questId, 'p1', level), `Lv.${level}`);
    eq(r.quest.status, 'ACCEPTED', `Lv.${level}:状态`);
    eq(r.quest.acceptedBy, 'p1', `Lv.${level}:接取者`);
    eq(w.raw.getQuest(q.questId), r.quest, `Lv.${level}:存储里的行与返回值一致`);
    eq(w.raw.getEscrowByQuest(q.questId)?.items, [s(SHOVEL)], `Lv.${level}:接取不动托管`);
  }
  const w = sageWorld();
  const easy = mustPost(w, prop());
  ok(acceptOf(w, easy.questId, 'p1', 1).ok, '门槛 Lv.1 的跑腿活,Lv.1 新手可接:门槛不是一刀切锁新手');
});

test('FND207-9 接取:同一任务只能被一个人接;未知 / 主线 / 终态 / 到期(差 1 毫秒两侧)都有结构化拒绝', () => {
  {
    const { w, q } = midQuest();
    mustAccept(w, q.questId, 'p1', 6);
    const before = snap(w);
    for (const who of ['p2', 'p1']) eq(reasonOf(acceptOf(w, q.questId, who, MAX_LEVEL)), 'ALREADY_ACCEPTED', `${who} 再接`);
    eq(snap(w), before, '被拒后世界不动');
    eq(w.raw.getQuest(q.questId)?.acceptedBy, 'p1', '接取者仍是第一个人');
  }
  {
    const w = sageWorld();
    w.raw.upsertQuest(scriptedRow('story_1'));
    /* 发布者为空的「动态」行是脏数据:没有人能收这笔托管,也没有人能被退款,内核当它不存在。 */
    w.raw.upsertQuest(scriptedRow('dyn_r1_00000050', { sourceType: 'NPC_DYNAMIC', issuerNpcId: null }));
    for (const id of ['dyn_r1_00000099', 'story_1', 'dyn_r1_00000050']) {
      eq(reasonOf(acceptOf(w, id, 'p1', MAX_LEVEL)), 'QUEST_NOT_FOUND', id);
    }
    eq(w.raw.getQuest('story_1'), scriptedRow('story_1'), '固定主线行分毫不动:动态内核把它当作不存在(即便它有发布者)');
    eq(w.raw.getQuest('dyn_r1_00000050')?.status, 'POSTED', '脏数据行也分毫不动');
  }
  {
    const w = sageWorld();
    const cancelled = mustPost(w, prop());
    okOf(cancelQuest(w.store, { questId: cancelled.questId, issuerNpcId: SAGE }), '撤单');
    const expired = mustPost(w, prop({ expiresAt: NOW + 10 }));
    expireDue(w.store, ROOM, NOW + 10);
    const settled = mustPost(w, prop({ objectives: [del(LOG, 1)], rewards: rw([s(GRASS)]) }));
    w.port.put('p2', LOG, 1);
    mustAccept(w, settled.questId, 'p2', 1);
    okOf(turnInOf(w, settled.questId, 'p2'), '结算');
    const before = snap(w);
    for (const q of [cancelled, expired, settled]) {
      eq(reasonOf(acceptOf(w, q.questId, 'p1', MAX_LEVEL, NOW + 20)), 'NOT_OPEN', `${q.questId} 已是终态`);
    }
    eq(snap(w), before, '被拒后世界不动');
  }
  {
    const { w, q } = midQuest();
    const at = q.expiresAt as number;
    const before = snap(w);
    eq(reasonOf(acceptOf(w, q.questId, 'p1', 6, at)), 'QUEST_EXPIRED', 'now = expiresAt 起即到期');
    eq(reasonOf(acceptOf(w, q.questId, 'p1', 6, at + 1)), 'QUEST_EXPIRED', 'now = expiresAt + 1');
    eq(snap(w), before, '被拒后世界不动');
    eq(reasonOf(acceptOf(w, q.questId, 'p1', 6, at - 1)), 'OK', 'now = expiresAt − 1 还能接(差 1 毫秒)');
  }
});

test('FND207-10 公告板:高阶悬赏照常可见、分级锁定;锁定原因与接取同口径;只预览报酬品阶、不泄露具体物品', () => {
  const build = (): { w: World; low: QuestRow; mid: QuestRow; high: QuestRow } => {
    const w = sageWorld();
    const low = mustPost(w, prop({ rewards: rw([s(GRASS, 5)]) }));
    const mid = mustPost(w, prop({
      category: 'HUNT', objectives: [kill('mob_boar', 2)], rewards: rw([s(SHOVEL)]), minPlayerLevel: 6,
    }));
    const high = mustPost(w, prop({
      category: 'HUNT', objectives: [kill('mob_clock_knight', 2)], rewards: rw([s(KEYBOARD)]), minPlayerLevel: 23,
    }));
    return { w, low, mid, high };
  };
  const { w, low, mid, high } = build();
  const view = (level: number, nowMs = NOW) => listBoard(w.store, ROOM, level, nowMs);
  const before = snap(w);

  const lv1 = view(1);
  eq(lv1.map((e) => e.questId), [low.questId, mid.questId, high.questId], 'Lv.1 也看得见全部三张(按 id 升序),包括 T5 难度的悬赏');
  eq(lv1.map((e) => e.locked), [false, true, true], 'Lv.1:只有跑腿活解锁');
  eq(lv1.map((e) => e.reason), [null, 'LEVEL_TOO_LOW', 'LEVEL_TOO_LOW'], 'Lv.1:锁定原因');
  eq(lv1.map((e) => e.rewardPreviewTier), [1, 2, 4], '报酬品阶预览:T1 / T2 / T4(故意与难度品阶 T1 / T2 / T5 错开:预览取的是报酬品阶)');
  eq(lv1.map((e) => e.minPlayerLevel), [1, 6, 23], '门槛');
  eq(lv1.map((e) => e.category), ['GATHER_DELIVER', 'HUNT', 'HUNT'], '类别原样带出');
  eq(lv1.map((e) => e.difficultyValue), [50, 144, 900], '难度点');
  eq(lv1.map((e) => e.difficultyTier), [1, 2, 5], '难度品阶');
  eq(lv1.map((e) => e.issuerNpcId), [SAGE, SAGE, SAGE], '发布者');
  eq(lv1.map((e) => e.expiresAt), [NOW + HOUR, NOW + HOUR, NOW + HOUR], '截止时间');
  eq(Object.keys(lv1[0]).sort(), [
    'category', 'difficultyTier', 'difficultyValue', 'expiresAt', 'issuerNpcId', 'locked', 'minPlayerLevel', 'questId', 'reason',
    'rewardPreviewTier',
  ], '公告板一行只有这些字段,没有 rewards / items:报酬只预览品阶,不泄露具体物品');

  const flags = (level: number): boolean[] => view(level).map((e) => e.locked);
  eq(flags(5), [false, true, true], 'Lv.5');
  eq(flags(6), [false, false, true], 'Lv.6(差 1 级,历练段解锁中阶)');
  eq(flags(22), [false, false, true], 'Lv.22');
  eq(flags(23), [false, false, false], 'Lv.23(差 1 级,巅峰段全部解锁)');
  eq(snap(w), before, '读公告板不改任何东西');

  for (const level of [1, 5, 6, 12, 13, 22, 23, MAX_LEVEL]) {
    const fresh = build();
    for (const e of listBoard(fresh.w.store, ROOM, level, NOW)) {
      eq(reasonOf(acceptOf(fresh.w, e.questId, 'p1', level)), e.reason ?? 'OK', `Lv.${level} ${e.questId}:板上的锁定与接取同口径`);
    }
  }

  mustAccept(w, low.questId, 'p1', 1);
  eq(view(1).map((e) => e.questId), [mid.questId, high.questId], '已被接走的悬赏下板');
  w.raw.upsertQuest(scriptedRow('story_1'));
  eq(view(1).length, 2, '固定主线行不上动态公告板');
  eq(listBoard(w.store, ROOM2, 1, NOW), [], '别的房间的公告板看不到本房间的悬赏');
  eq(view(MAX_LEVEL, NOW + HOUR).map((e) => e.reason), ['QUEST_EXPIRED', 'QUEST_EXPIRED'], '到期未清扫的悬赏仍可见但锁定:原因是到期,不是等级');
  expireDue(w.store, ROOM, NOW + HOUR);
  eq(view(MAX_LEVEL, NOW + HOUR), [], '清扫之后下板');
});

test('FND207-11 进度:击杀 / 抵达类目标靠事件累积、封顶、全部完成才变 READY_TO_TURN_IN;交付类目标没有进度', () => {
  const w = sageWorld();
  const q = mustPost(w, prop({
    category: 'HUNT', objectives: [kill('mob_boar', 2), reach('meadow'), del(LOG, 1)], rewards: rw([s(SHOVEL)]), minPlayerLevel: 13,
  }));
  const at = q.expiresAt as number;
  const prog = (objectiveIndex: number, amount: number, playerId = 'p1', nowMs = NOW) =>
    recordProgress(w.store, { questId: q.questId, playerId, objectiveIndex, amount, nowMs });
  eq(reasonOf(prog(0, 1)), 'NOT_ACTIVE', '还没人接取');
  mustAccept(w, q.questId, 'p1', 13);
  const before = snap(w);
  eq(reasonOf(prog(0, 1, 'p2')), 'NOT_ACCEPTER', '别人不能替接取者记进度');
  for (const bad of [0, -1, 1.5, NaN]) eq(reasonOf(prog(0, bad)), 'BAD_AMOUNT', `amount=${bad}`);
  for (const idx of [-1, 3, 99, 1.5]) eq(reasonOf(prog(idx, 1)), 'BAD_OBJECTIVE', `目标下标 ${idx}`);
  eq(reasonOf(prog(2, 1)), 'BAD_OBJECTIVE', '第 3 个目标是交付类,没有进度');
  eq(reasonOf(prog(0, 1, 'p1', at)), 'QUEST_EXPIRED', 'now = expiresAt');
  eq(reasonOf(recordProgress(w.store, { questId: 'dyn_r1_00000099', playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: NOW })), 'QUEST_NOT_FOUND', '未知任务');
  eq(snap(w), before, '上面所有拒绝之后世界不动');

  const r1 = okOf(prog(0, 1), '击杀 1 只');
  eq([r1.done, r1.target, r1.quest.status], [1, 2, 'ACCEPTED'], '击杀 1/2');
  const r2 = okOf(prog(0, 5), '再报 5 只');
  eq([r2.done, r2.target, r2.quest.status], [2, 2, 'ACCEPTED'], '完成量封顶在目标值 2;抵达目标还没完成,所以仍是 ACCEPTED');
  const incomplete = turnInOf(w, q.questId, 'p1');
  ok(!incomplete.ok && incomplete.reason === 'OBJECTIVES_INCOMPLETE' && incomplete.objectiveIndex === 1,
    `第一个没完成的目标是抵达(下标 1):${JSON.stringify(incomplete)}`);
  const r3 = okOf(prog(1, 1), '抵达');
  eq([r3.done, r3.target, r3.quest.status], [1, 1, 'READY_TO_TURN_IN'], '全部进度类目标完成 ⇒ READY_TO_TURN_IN');
  eq(w.raw.getQuest(q.questId)?.progress, { '0': 2, '1': 1 }, '进度存储:目标下标 → 完成量');
  const r4 = okOf(prog(0, 1, 'p1', at - 1), 'READY 状态下继续报,now = expiresAt − 1');
  eq([r4.done, r4.quest.status], [2, 'READY_TO_TURN_IN'], '多报的封顶,状态不回退');

  eq(reasonOf(turnInOf(w, q.questId, 'p1')), 'MISSING_DELIVERY', '进度全完成,但交付类目标的物品不在背包里');
  w.port.put('p1', LOG, 1);
  const done = okOf(turnInOf(w, q.questId, 'p1'), '交付');
  eq(done.delivered, [s(LOG)], '只收交付类目标的实物;击杀与抵达没有实物');
  eq(done.rewarded, [s(SHOVEL)], '报酬');
});

/* ═════════════════════ 3. 交付 ═════════════════════ */

test('FND207-12 交付:原子划转(扣玩家交付物 → 转入 NPC 库存 → 托管释放给玩家 → 写好感 → SETTLED),三处合计不变,重复结算被拒', () => {
  const { w, quest } = acceptedDelivery();
  const total0 = totals(w);
  eq(stockOf(w, SAGE, LOG), 38, '发布时 2 原木进了托管(40 → 38)');
  eq(stockOf(w, SAGE, GRASS), 24, '发布时 6 风草进了托管(30 → 24)');
  eq(w.raw.getEscrowByQuest(quest.questId)?.items, [s(LOG, 2), s(GRASS, 6)], '托管');

  const r = okOf(turnInOf(w, quest.questId, 'p1'), '交付');
  eq(r.delivered, [s(LOG, 5), s(PLANK, 2)], '收走的交付物(CRAFT 目标也是交实物)');
  eq(r.rewarded, [s(LOG, 2), s(GRASS, 6)], '放出的报酬');
  eq(r.affinityGained, 4, '好感');
  eq(r.quest.status, 'SETTLED', '返回的任务行');
  eq(w.raw.getQuest(quest.questId)?.status, 'SETTLED', '存储里的任务行');
  eq(w.port.bagOf('p1'), [s(LOG, 4), s(GRASS, 6), s(FLOORBOARD)], '玩家背包:原木 7 − 5 + 2、木板交完、风草 +6、地板不动');
  eq([stockOf(w, SAGE, LOG), stockOf(w, SAGE, PLANK), stockOf(w, SAGE, GRASS)], [43, 2, 24], 'NPC 库存:收到 5 原木 + 2 木板,风草已在发布时扣过');
  eq(w.raw.getEscrowByQuest(quest.questId), null, '托管已释放、已删除');
  eq(w.raw.getRelation(SAGE, 'p1'), {
    npcId: SAGE, targetId: 'p1', targetType: 'PLAYER', affinity: 4, trust: 0, memorySummary: '',
  }, '好感写入 npc_relations');
  eq(totals(w), total0, 'NPC 库存 + 托管 + 背包 三处合计不变');

  const settled = snap(w);
  for (const who of ['p1', 'p2']) eq(reasonOf(turnInOf(w, quest.questId, who, NOW + 6)), 'ALREADY_SETTLED', `${who} 重复结算`);
  eq(snap(w), settled, '重复结算被拒,世界分毫不动:没有二次入库、二次发奖、二次加好感');

  const w2 = sageWorld();
  w2.raw.upsertRelation({ npcId: SAGE, targetId: 'p1', targetType: 'PLAYER', affinity: 10, trust: 2, memorySummary: '旧识' });
  w2.port.put('p1', LOG, 1);
  const q2 = mustPost(w2, prop({ objectives: [del(LOG, 1)], rewards: rw([s(GRASS)], 3) }));
  mustAccept(w2, q2.questId, 'p1', 1);
  okOf(turnInOf(w2, q2.questId, 'p1'), '交付');
  eq(w2.raw.getRelation(SAGE, 'p1'), {
    npcId: SAGE, targetId: 'p1', targetType: 'PLAYER', affinity: 13, trust: 2, memorySummary: '旧识',
  }, '好感累加,信任与记忆摘要沿用');

  const w3 = sageWorld();
  w3.port.capacity = 0;
  w3.port.put('p1', LOG, 1);
  const q3 = mustPost(w3, prop({ objectives: [del(LOG, 1)], rewards: rw([], 5) }));
  mustAccept(w3, q3.questId, 'p1', 1);
  const r3 = okOf(turnInOf(w3, q3.questId, 'p1'), '只有好感的报酬');
  eq([r3.delivered, r3.rewarded, r3.affinityGained], [[s(LOG)], [], 5], '没有实物报酬时不查背包容量');
  eq(w3.raw.getRelation(SAGE, 'p1')?.affinity, 5, '好感入账');
  eq(w3.raw.getEscrowByQuest(q3.questId), null, '空托管也被释放删除');
});

test('FND207-13 交付拒绝:每条路径都带结构化原因,拒绝之后世界分毫不动;差 1 件 / 差 1 毫秒 / 差 1 格 都在边界上', () => {
  type Turn = ReturnType<typeof turnInOf>;
  const rejected = (name: string, w: World, run: () => Turn, reason: string): Turn => {
    const before = snap(w);
    const r = run();
    eq(reasonOf(r), reason, name);
    eq(snap(w), before, `${name}:拒绝之后世界分毫不动`);
    return r;
  };

  {
    const w = sageWorld();
    for (const x of [s(LOG, 7), s(PLANK, 2)]) w.port.put('p1', x.itemId, x.count);
    const q = mustPost(w, deliveryProposal());
    rejected('还没人接取', w, () => turnInOf(w, q.questId, 'p1'), 'NOT_ACCEPTED');
    rejected('未知任务', w, () => turnInOf(w, 'dyn_r1_00000099', 'p1'), 'QUEST_NOT_FOUND');
    w.raw.upsertQuest(scriptedRow('story_1', { status: 'ACCEPTED', acceptedBy: 'p1' }));
    rejected('固定主线行:动态内核当作不存在', w, () => turnInOf(w, 'story_1', 'p1'), 'QUEST_NOT_FOUND');
  }
  {
    const { w, quest } = acceptedDelivery();
    w.port.put('p2', LOG, 7);
    w.port.put('p2', PLANK, 2);
    rejected('别人替接取者交付', w, () => turnInOf(w, quest.questId, 'p2'), 'NOT_ACCEPTER');
  }
  {
    const { w, quest } = acceptedDelivery();
    const at = quest.expiresAt as number;
    rejected('now = expiresAt', w, () => turnInOf(w, quest.questId, 'p1', at), 'QUEST_EXPIRED');
    rejected('now = expiresAt + 1', w, () => turnInOf(w, quest.questId, 'p1', at + 1), 'QUEST_EXPIRED');
    ok(turnInOf(w, quest.questId, 'p1', at - 1).ok, 'now = expiresAt − 1 还能交(差 1 毫秒)');
  }
  {
    const w1 = acceptedDelivery({ bag: [s(LOG, 4), s(PLANK, 2)] });
    const r1 = rejected('原木 4 件、要 5 件(差 1 件)', w1.w, () => turnInOf(w1.w, w1.quest.questId, 'p1'), 'MISSING_DELIVERY');
    eq(!r1.ok && r1.itemId, LOG, '带上缺的物品');
    const w2 = acceptedDelivery({ bag: [s(LOG, 5), s(PLANK, 1)] });
    const r2 = rejected('木板 1 件、要 2 件(差 1 件)', w2.w, () => turnInOf(w2.w, w2.quest.questId, 'p1'), 'MISSING_DELIVERY');
    eq(!r2.ok && r2.itemId, PLANK, '带上缺的物品');
    const w3 = acceptedDelivery({ bag: [s(LOG, 5), s(PLANK, 2)] });
    ok(turnInOf(w3.w, w3.quest.questId, 'p1').ok, '恰好够');
  }
  {
    const { w, quest } = acceptedDelivery({ capacity: 17 });
    ok(bagTotal(w, 'p1') === 10, '背包 10 件,报酬 8 件');
    rejected('10 + 8 = 18 > 容量 17(差 1 格)', w, () => turnInOf(w, quest.questId, 'p1'), 'INVENTORY_FULL');
    eq(w.raw.getRelation(SAGE, 'p1'), null, '没写好感');
    eq(w.raw.getQuest(quest.questId)?.status, 'ACCEPTED', '任务仍是 ACCEPTED,玩家腾格后可以再来');
    w.port.capacity = 18;
    ok(turnInOf(w, quest.questId, 'p1').ok, '容量 18:恰好放得下');
  }
  {
    const { w, quest } = acceptedDelivery();
    w.raw.deleteEscrow(escrowIdOf(quest.questId));
    rejected('托管丢了(数据异常):不能凭空发奖', w, () => turnInOf(w, quest.questId, 'p1'), 'ESCROW_MISSING');
    eq(w.raw.getQuest(quest.questId)?.status, 'ACCEPTED', '任务行不动,留给人工对账');
  }
});

/* ═════════════════════ 4. 交付原子性(故障注入)═════════════════════ */

/** 去掉玩家背包的快照:背包修复本身失败时背包无法保证,只能断言存储一侧。 */
const withoutBags = (x: ReturnType<typeof snap>) => ({ ...x, bags: null });

test('FND207-14 交付原子性(故障注入):取交付物 / 入 NPC 库存 / 删托管 / 发报酬 / 写好感 / 改任务行的每一步之前或之后抛错,世界回到交付前;重试得到与无故障时逐位一致的终态', () => {
  const dry = acceptedDelivery();
  dry.w.fault.disarm();
  okOf(turnInOf(dry.w, dry.quest.questId, 'p1'), '无故障交付');
  const effects = dry.w.fault.seen();
  eq(effects, 9, '交付共 9 个会改状态的步骤:2 次取 + 2 次入库 + 删托管 + 2 次发 + 写好感 + 改任务行');
  const finalSnap = snap(dry.w);
  for (const mode of ['before', 'after'] as const) {
    for (let n = 1; n <= effects; n++) {
      const tag = `第 ${n}/${effects} 个写步骤${mode === 'before' ? '之前' : '之后'}抛错`;
      const { w, quest } = acceptedDelivery();
      const before = snap(w);
      const totalsBefore = totals(w);
      w.fault.arm(n, mode);
      const err = thrown(() => turnInOf(w, quest.questId, 'p1'));
      w.fault.disarm();
      ok(err !== null && err.startsWith('INJECTED_'), `${tag}:注入的错误必须原样抛出,实际 ${err}`);
      eq(snap(w), before, `${tag}:世界(NPC 库存 + 托管 + 任务行 + 好感 + 背包)必须回到交付前`);
      eq(totals(w), totalsBefore, `${tag}:NPC 库存 + 托管 + 背包 三处合计不变`);
      eq(w.raw.getQuest(quest.questId)?.status, 'ACCEPTED', `${tag}:任务仍是 ACCEPTED,可以重试`);
      okOf(turnInOf(w, quest.questId, 'p1'), `${tag}:重试`);
      eq(snap(w), finalSnap, `${tag}:重试后的终态与无故障时逐位一致`);
    }
  }
});

test('FND207-15 交付的端口失败:端口拒收(与 count 自相矛盾)⇒ 整笔回滚;回滚本身也失败 ⇒ 抛 TURN_IN_REPAIR_FAILED 并带上两个错误,存储侧仍回滚', () => {
  {
    const { w, quest } = acceptedDelivery();
    w.port.refuseTake.add(PLANK);
    const before = snap(w);
    eq(thrown(() => turnInOf(w, quest.questId, 'p1')), 'PORT_TAKE_REFUSED', '第二叠(木板)被端口拒收');
    eq(snap(w), before, '第一叠(原木)已收走并入了 NPC 库存,回滚后全部复原');
    w.port.refuseTake.clear();
    okOf(turnInOf(w, quest.questId, 'p1'), '端口恢复后重试');
  }
  {
    const { w, quest } = acceptedDelivery();
    const storeBefore = withoutBags(snap(w));
    w.fault.arm(6, 'after', true);
    const err = thrown(() => turnInOf(w, quest.questId, 'p1'));
    w.fault.disarm();
    ok(err !== null && err.startsWith('TURN_IN_REPAIR_FAILED'), `修复失败必须明说:${err}`);
    ok(err !== null && err.includes('INJECTED_AFTER_give#6') && err.includes('INJECTED_STICKY_give'),
      `同时带上原始错误与修复错误:${err}`);
    eq(withoutBags(snap(w)), storeBefore, '存储一侧在修复失败时仍然整体回滚:任务仍是 ACCEPTED、托管仍在');
  }
});

/* ═════════════════════ 5. 到期与撤单 ═════════════════════ */

test('FND207-16 到期:POSTED / ACCEPTED / READY_TO_TURN_IN 到期都把托管全额退回发布者,玩家什么都没损失;差 1 毫秒两侧;重复清扫不会二次退还', () => {
  const w = sageWorld();
  w.port.put('p1', LOG, 10);
  const total0 = totals(w);
  const q1 = mustPost(w, prop({ objectives: [del(LOG, 1)], rewards: rw([s(GRASS)]), expiresAt: NOW + 100 }));
  const q2 = mustPost(w, prop({ objectives: [del(LOG, 2)], rewards: rw([s(LOG), s(GRASS, 2)], 1), expiresAt: NOW + 200 }));
  mustAccept(w, q2.questId, 'p1', 1);
  const q3 = mustPost(w, prop({
    category: 'HUNT', objectives: [kill('mob_sheep', 1)], rewards: rw([s(GRASS, 3)]), expiresAt: NOW + 300,
  }));
  mustAccept(w, q3.questId, 'p1', 1);
  okOf(recordProgress(w.store, { questId: q3.questId, playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: NOW }), '击杀');
  const q4 = mustPost(w, prop({ expiresAt: NOW + 10 * HOUR }));
  /* q5 与已接取的 q2 / q3 同时到期,但它是 POSTED 且 id 最大:退回必须按任务 id 升序,而不是按状态分组(分组会把它排到最前)。 */
  const q5 = mustPost(w, prop({ rewards: rw([s(FLOORBOARD)]), expiresAt: NOW + 300 }));
  eq(w.raw.getQuest(q2.questId)?.status, 'ACCEPTED', 'q2 已接取');
  eq(w.raw.getQuest(q3.questId)?.status, 'READY_TO_TURN_IN', 'q3 已就绪');
  eq(totals(w), total0, '发布 / 接取 / 记进度之后总量不变');
  const bag0 = w.port.bagOf('p1');
  const sweep = (nowMs: number) => expireDue(w.store, ROOM, nowMs);

  const s0 = snap(w);
  eq(sweep(NOW + 99), { refunded: [], orphaned: [] }, 'now = 最早截止 − 1 毫秒:一单都没到期');
  eq(snap(w), s0, '没到期就不动');

  eq(sweep(NOW + 100), { refunded: [q1.questId], orphaned: [] }, 'now = q1.expiresAt:恰到期,只清 q1');
  eq(w.raw.getQuest(q1.questId)?.status, 'EXPIRED', 'q1 EXPIRED');
  eq(w.raw.getEscrowByQuest(q1.questId), null, 'q1 托管已删除');
  eq(stockOf(w, SAGE, GRASS), 30 - 2 - 3 - 5, 'q1 的 1 件风草已退回(其余三单仍锁着 2 + 3 + 5 件)');
  eq(totals(w), total0, '退回之后总量不变');

  eq(sweep(NOW + 300), { refunded: [q2.questId, q3.questId, q5.questId], orphaned: [] }, '已接取 / 已就绪 / 未接取的悬赏同时到期:按 id 升序退回');
  for (const q of [q2, q3, q5]) {
    eq(w.raw.getQuest(q.questId)?.status, 'EXPIRED', `${q.questId} EXPIRED`);
    eq(w.raw.getEscrowByQuest(q.questId), null, `${q.questId} 托管已删除`);
  }
  eq(w.port.bagOf('p1'), bag0, '接取者背包分毫未动:交付物只在交付那一刻才离开背包,到期时他什么都没损失');
  eq(w.raw.getQuest(q4.questId)?.status, 'POSTED', '没到期的 q4 照旧');
  eq(w.raw.getEscrowByQuest(q4.questId)?.items, [s(GRASS, 5)], 'q4 的托管还在');
  eq([stockOf(w, SAGE, GRASS), stockOf(w, SAGE, LOG)], [25, 40], '只剩 q4 的 5 件风草锁在托管里,其余全部回到发布者库存');

  const done = snap(w);
  for (const t of [NOW + 300, NOW + 301, NOW + 5 * HOUR]) {
    eq(sweep(t), { refunded: [], orphaned: [] }, `now = NOW + ${t - NOW}:重复清扫什么都不做`);
  }
  eq(snap(w), done, '重复清扫之后世界分毫不动:不会二次退还');
  eq(totals(w), total0, '总量始终不变');

  /* 到期之后:接取 / 记进度 / 交付 / 撤单全部被拒 —— 托管已经退回,再放一次就是凭空造物。 */
  eq(reasonOf(acceptOf(w, q1.questId, 'p2', MAX_LEVEL, NOW + 300)), 'NOT_OPEN', '到期后接取');
  eq(reasonOf(turnInOf(w, q2.questId, 'p1', NOW + 300)), 'NOT_ACCEPTED', 'q2 到期后交付');
  eq(reasonOf(turnInOf(w, q3.questId, 'p1', NOW + 300)), 'NOT_ACCEPTED', 'q3 到期后交付');
  eq(reasonOf(recordProgress(w.store, { questId: q3.questId, playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: NOW })),
    'NOT_ACTIVE', '到期后记进度');
  eq(reasonOf(cancelQuest(w.store, { questId: q1.questId, issuerNpcId: SAGE })), 'ALREADY_CLOSED', '到期后撤单');
  eq(snap(w), done, '上面所有拒绝之后世界不动');
});

test('FND207-17 清扫只管本房间的动态悬赏:别的房间 / 固定主线行不受影响;托管丢失的孤儿悬赏只关单、不凭空造物', () => {
  const w = makeWorld([[SAGE, 90], [OTHER, 20, ROOM2]], { [SAGE]: SAGE_STOCK, [OTHER]: [s(GRASS, 9)] });
  const a = mustPost(w, prop({ expiresAt: NOW + 10 }));
  const b = mustPost(w, prop({ issuerNpcId: OTHER, rewards: rw([s(GRASS, 5)]), expiresAt: NOW + 10 }));
  w.raw.upsertQuest(scriptedRow('story_1', { expiresAt: NOW - 1 }));
  const total0 = totals(w);
  eq(expireDue(w.store, ROOM, NOW + 10), { refunded: [a.questId], orphaned: [] }, '只清本房间');
  eq(w.raw.getQuest(b.questId)?.status, 'POSTED', '另一个房间的悬赏不动');
  eq(w.raw.getQuest('story_1'), scriptedRow('story_1', { expiresAt: NOW - 1 }), '固定主线行不动(即便它带着已过去的截止时间)');
  eq(expireDue(w.store, ROOM2, NOW + 10), { refunded: [b.questId], orphaned: [] }, 'ROOM2 的由 ROOM2 清');
  eq(totals(w), total0, '总量不变');

  const w2 = sageWorld();
  const orphan = mustPost(w2, prop({ expiresAt: NOW + 10 }));
  const kept = mustPost(w2, prop({ expiresAt: NOW + 10 }));
  w2.raw.deleteEscrow(escrowIdOf(orphan.questId));
  eq(stockOf(w2, SAGE, GRASS), 20, '两张单各锁了 5 件风草(30 → 20),其中一份托管被人为删掉,模拟数据异常');
  eq(expireDue(w2.store, ROOM, NOW + 10), { refunded: [kept.questId], orphaned: [orphan.questId] }, '孤儿只关单,单独列出');
  eq(w2.raw.getQuest(orphan.questId)?.status, 'EXPIRED', '孤儿任务被关成 EXPIRED');
  eq(stockOf(w2, SAGE, GRASS), 25, '只退了有托管的那一单的 5 件;孤儿没有可退的东西,也不会凭空多出 5 件');

  const orphan2 = mustPost(w2, prop());
  w2.raw.deleteEscrow(escrowIdOf(orphan2.questId));
  const r = okOf(cancelQuest(w2.store, { questId: orphan2.questId, issuerNpcId: SAGE }), '撤孤儿单');
  eq([r.refunded, r.quest.status], [false, 'CANCELLED'], '孤儿单撤销:关单、refunded = false');
  eq(stockOf(w2, SAGE, GRASS), 20, '撤孤儿单不退任何东西(库存只有发布 orphan2 时扣掉的 5 件,没有回来)');
});

test('FND207-18 撤单:仅限还没人接的 POSTED、仅发布者本人;托管全额退回;接取后撤不了;重复撤单 / 撤已关闭的单被拒且不二次退还', () => {
  const w = sageWorld();
  w.port.put('p1', LOG, 4);
  const total0 = totals(w);
  const q = mustPost(w, prop({ rewards: rw([s(GRASS, 5), s(LOG, 2)]) }));
  eq([stockOf(w, SAGE, GRASS), stockOf(w, SAGE, LOG)], [25, 38], '发布即锁定');
  w.raw.upsertQuest(scriptedRow('story_1'));
  const posted = snap(w);
  eq(reasonOf(cancelQuest(w.store, { questId: q.questId, issuerNpcId: SMITH })), 'NOT_ISSUER', '别的 NPC 不能撤');
  eq(reasonOf(cancelQuest(w.store, { questId: 'dyn_r1_00000099', issuerNpcId: SAGE })), 'QUEST_NOT_FOUND', '未知任务');
  eq(reasonOf(cancelQuest(w.store, { questId: 'story_1', issuerNpcId: SAGE })), 'QUEST_NOT_FOUND', '固定主线行当作不存在');
  eq(snap(w), posted, '上面所有拒绝之后世界不动');

  const r = okOf(cancelQuest(w.store, { questId: q.questId, issuerNpcId: SAGE }), '撤单');
  eq([r.refunded, r.quest.status], [true, 'CANCELLED'], '返回值');
  eq(w.raw.getQuest(q.questId)?.status, 'CANCELLED', '存储里的状态');
  eq(w.raw.getEscrowByQuest(q.questId), null, '托管已删除');
  eq([stockOf(w, SAGE, GRASS), stockOf(w, SAGE, LOG)], [30, 40], '全额退回');
  eq(totals(w), total0, '总量不变');
  const closed = snap(w);
  eq(reasonOf(cancelQuest(w.store, { questId: q.questId, issuerNpcId: SAGE })), 'ALREADY_CLOSED', '重复撤单');
  eq(reasonOf(acceptOf(w, q.questId, 'p1', 1)), 'NOT_OPEN', '撤单后不能接');
  eq(listBoard(w.store, ROOM, MAX_LEVEL, NOW).filter((e) => e.questId === q.questId), [], '撤单后下板');
  eq(expireDue(w.store, ROOM, NOW + 10 * HOUR), { refunded: [], orphaned: [] }, '撤销的单不会再被清扫退一次');
  eq(snap(w), closed, '重复撤单 / 清扫之后世界不动:没有二次退还');

  /* 已被接取的悬赏是双方约定:撤单只能发生在没人接的时候,否则 NPC 能在玩家做完活之后撤单赖账。 */
  const hunt = mustPost(w, prop({ category: 'HUNT', objectives: [kill('mob_sheep', 1)], rewards: rw([s(GRASS, 3)]) }));
  mustAccept(w, hunt.questId, 'p1', 1);
  const accepted = snap(w);
  eq(reasonOf(cancelQuest(w.store, { questId: hunt.questId, issuerNpcId: SAGE })), 'ALREADY_ACCEPTED', 'ACCEPTED 的撤不了');
  eq(snap(w), accepted, '被拒后世界不动');
  okOf(recordProgress(w.store, { questId: hunt.questId, playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: NOW }), '击杀');
  eq(w.raw.getQuest(hunt.questId)?.status, 'READY_TO_TURN_IN', '已就绪');
  const ready = snap(w);
  eq(reasonOf(cancelQuest(w.store, { questId: hunt.questId, issuerNpcId: SAGE })), 'ALREADY_ACCEPTED', 'READY_TO_TURN_IN 的也撤不了');
  eq(snap(w), ready, '被拒后世界不动');

  const settled = mustPost(w, prop({ objectives: [del(LOG, 1)], rewards: rw([s(GRASS)]) }));
  mustAccept(w, settled.questId, 'p1', 1);
  okOf(turnInOf(w, settled.questId, 'p1'), '结算');
  const afterSettle = snap(w);
  eq(reasonOf(cancelQuest(w.store, { questId: settled.questId, issuerNpcId: SAGE })), 'ALREADY_CLOSED', 'SETTLED 的撤不了');
  eq(snap(w), afterSettle, '被拒后世界不动');
  eq(totals(w), total0, '整个过程总量不变');
});

test('FND207-19 撤单与到期的原子性(故障注入):退库存 / 删托管 / 改任务行的每一步之前或之后抛错,世界分毫不动、重试得到同一终态;清扫逐单提交,已清的单不回滚、后面的单不受牵连', () => {
  const build = (): { w: World; ids: string[] } => {
    const w = sageWorld();
    const first = mustPost(w, prop({ rewards: rw([s(GRASS, 3), s(LOG, 2)]), expiresAt: NOW + 10 }));
    const second = mustPost(w, prop({ rewards: rw([s(FLOORBOARD, 2)]), expiresAt: NOW + 10 }));
    return { w, ids: [first.questId, second.questId] };
  };
  const matrix = (label: string, run: (w: World, ids: string[]) => void, firstTxEffects: number): void => {
    const dry = build();
    dry.w.fault.disarm();
    run(dry.w, dry.ids);
    const effects = dry.w.fault.seen();
    const finalSnap = snap(dry.w);
    ok(effects >= firstTxEffects && effects > 0, `${label}:无故障运行至少有 ${firstTxEffects} 个写步骤,实际 ${effects}`);
    for (const mode of ['before', 'after'] as const) {
      for (let n = 1; n <= effects; n++) {
        const tag = `${label}:第 ${n}/${effects} 个写步骤${mode === 'before' ? '之前' : '之后'}抛错`;
        const { w, ids } = build();
        const before = snap(w);
        const t0 = totals(w);
        w.fault.arm(n, mode);
        const err = thrown(() => run(w, ids));
        w.fault.disarm();
        ok(err !== null && err.startsWith('INJECTED_'), `${tag}:注入的错误必须原样抛出,实际 ${err}`);
        eq(totals(w), t0, `${tag}:总量不变`);
        if (n <= firstTxEffects) {
          eq(snap(w), before, `${tag}:第一单的事务整体回滚,世界分毫不动`);
        } else {
          eq(w.raw.getQuest(ids[0])?.status, 'EXPIRED', `${tag}:第一单已经提交,不被后面的失败回滚`);
          eq(w.raw.getEscrowByQuest(ids[0]), null, `${tag}:第一单的托管已退回`);
          eq(w.raw.getQuest(ids[1])?.status, 'POSTED', `${tag}:第二单没被牵连`);
          ok(w.raw.getEscrowByQuest(ids[1]) !== null, `${tag}:第二单的托管仍在`);
        }
        run(w, ids);
        eq(snap(w), finalSnap, `${tag}:重试后的终态与无故障时逐位一致`);
      }
    }
  };
  matrix('撤单', (w, ids) => { okOf(cancelQuest(w.store, { questId: ids[0], issuerNpcId: SAGE }), '撤单'); }, 4);
  matrix('到期清扫', (w) => { expireDue(w.store, ROOM, NOW + 10); }, 4);
});

test('FND207-20 托管只能释放一次:结算后再清扫 / 撤单 / 交付,到期或撤单后再交付 / 清扫,都不会二次放出或二次退还', () => {
  const w = sageWorld();
  w.port.put('p1', LOG, 10);
  const total0 = totals(w);

  const settled = mustPost(w, prop({ objectives: [del(LOG, 2)], rewards: rw([s(GRASS, 2)]), expiresAt: NOW + 100 }));
  mustAccept(w, settled.questId, 'p1', 1);
  okOf(turnInOf(w, settled.questId, 'p1'), '结算');
  const afterSettle = snap(w);
  eq(expireDue(w.store, ROOM, NOW + 200), { refunded: [], orphaned: [] }, '结算后的单不会被清扫');
  eq(reasonOf(cancelQuest(w.store, { questId: settled.questId, issuerNpcId: SAGE })), 'ALREADY_CLOSED', '结算后撤单');
  eq(reasonOf(turnInOf(w, settled.questId, 'p1', NOW + 6)), 'ALREADY_SETTLED', '结算后再交付');
  eq(snap(w), afterSettle, '结算之后的三种重复动作都不动世界:托管只放出过一次');

  const expired = mustPost(w, prop({ objectives: [del(LOG, 2)], rewards: rw([s(GRASS, 2)]), expiresAt: NOW + 100 }));
  mustAccept(w, expired.questId, 'p1', 1);
  eq(expireDue(w.store, ROOM, NOW + 100).refunded, [expired.questId], '到期退回');
  const afterExpire = snap(w);
  eq(reasonOf(turnInOf(w, expired.questId, 'p1', NOW + 100)), 'NOT_ACCEPTED', '到期清扫后再交付');
  eq(reasonOf(cancelQuest(w.store, { questId: expired.questId, issuerNpcId: SAGE })), 'ALREADY_CLOSED', '到期后撤单');
  eq(expireDue(w.store, ROOM, NOW + 100 + HOUR), { refunded: [], orphaned: [] }, '到期后再清扫');
  eq(snap(w), afterExpire, '到期之后的三种重复动作都不动世界:托管只退还过一次');

  const cancelled = mustPost(w, prop({ expiresAt: NOW + 100 }));
  okOf(cancelQuest(w.store, { questId: cancelled.questId, issuerNpcId: SAGE }), '撤单');
  const afterCancel = snap(w);
  eq(expireDue(w.store, ROOM, NOW + 200), { refunded: [], orphaned: [] }, '撤单后到期清扫不会再退一次');
  eq(snap(w), afterCancel, '撤单之后清扫不动世界');
  eq(totals(w), total0, '整个过程 NPC 库存 + 托管 + 背包 的总量不变');
});

test('FND207-21 时钟必须是整数毫秒:NaN / Infinity / 小数的 nowMs 一律抛 BAD_NOW 且世界不动;任务 id 只数本房间的数字序号、不会覆盖别人的任务', () => {
  const { w, quest } = acceptedDelivery();
  const before = snap(w);
  for (const bad of [NaN, Infinity, -Infinity, 1.5]) {
    const calls: [string, () => unknown][] = [
      ['发布', () => postQuest(w.store, prop(), bad)],
      ['接取', () => acceptQuest(w.store, { questId: quest.questId, playerId: 'p2', playerLevel: MAX_LEVEL, nowMs: bad })],
      ['公告板', () => listBoard(w.store, ROOM, 1, bad)],
      ['记进度', () => recordProgress(w.store, { questId: quest.questId, playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: bad })],
      ['交付', () => turnIn(w.store, w.port, { questId: quest.questId, playerId: 'p1', nowMs: bad })],
      ['清扫', () => expireDue(w.store, ROOM, bad)],
    ];
    for (const [name, call] of calls) eq(thrown(call), 'BAD_NOW', `${name}:nowMs = ${bad}`);
  }
  eq(snap(w), before, 'NaN 的时钟在「到期」比较里恒假,会让过期悬赏永远不过期,所以入口处就抛,世界不动');

  const w2 = sageWorld();
  /* 'story_9999' 去掉前缀后恰好是 3 位数字、'dyn_r1_1e3' 与 'dyn_r1_0x20' 被 Number() 读成 1000 与 32:只数「本房间前缀 + 纯十进制数字」才不会被它们带偏。 */
  for (const id of [
    'dyn_r1_abc', 'dyn_r1_00000007', 'dyn_r10_00000050', 'story_9', 'dyn_r1_', 'dyn_r1_00000003x', 'story_9999', 'dyn_r1_1e3',
    'dyn_r1_0x20', 'dyn_r1_9', 'dyn_r1_10', 'dyn_r1_99999999999999999999',
  ]) {
    w2.raw.upsertQuest(scriptedRow(id));
  }
  /* 'dyn_r1_9' 与 'dyn_r1_10':按 id 字典序 '10' 排在 '9' 之前,「取最后一个」会得到 9;'99999999999999999999' 超出安全整数,不能参与比较。 */
  eq(nextQuestId(w2.raw, ROOM), 'dyn_r1_00000011', '只数本房间前缀下的纯十进制序号:取数值最大的 10(不是字典序最后一个的 9)→ 下一个 11');

  const w3 = sageWorld();
  w3.raw.upsertQuest(scriptedRow('dyn_r1_00000001', { roomId: ROOM2 }));
  const taken = snap(w3);
  eq(thrown(() => postQuest(w3.store, prop(), NOW)), 'QUEST_ID_TAKEN',
    '另一个房间里有行占了「下一个 id」:发布必须抛错,而不是用整行替换悄悄覆盖别人的任务');
  eq(snap(w3), taken, '抛错之后世界不动:没有扣库存、没有托管');
});

test('FND207-24 同一件物品被多个目标索取:交付按合并后的总量预检并一次收走;损坏的目标行(count 非正)交付时抛错、世界不动', () => {
  const objectives = [del(LOG, 3), craft(PLANK, 1), del(LOG, 2)];
  const build = (bag: ItemStack[]): { w: World; quest: QuestRow } => {
    const w = sageWorld();
    for (const x of bag) w.port.put('p1', x.itemId, x.count);
    const quest = mustPost(w, prop({ objectives, rewards: rw([s(GRASS, 2)]), minPlayerLevel: 6 }));
    mustAccept(w, quest.questId, 'p1', 6);
    return { w, quest };
  };
  {
    const { w, quest } = build([s(LOG, 4), s(PLANK)]);
    const before = snap(w);
    const r = turnInOf(w, quest.questId, 'p1');
    ok(!r.ok && r.reason === 'MISSING_DELIVERY' && r.itemId === LOG, `原木 4 件、两个目标合计要 5 件(差 1 件):${JSON.stringify(r)}`);
    eq(snap(w), before, '被拒后世界不动:没有先收走一半');
  }
  {
    const { w, quest } = build([s(LOG, 5), s(PLANK)]);
    const total0 = totals(w);
    const r = okOf(turnInOf(w, quest.questId, 'p1'), '恰好够');
    eq(r.delivered, [s(LOG, 5), s(PLANK)], '同一件物品合并成一叠、按 itemId 升序');
    eq(w.port.bagOf('p1'), [s(GRASS, 2)], '背包只剩报酬');
    eq(totals(w), total0, '总量不变');
  }
  {
    const { w, quest } = build([s(LOG, 5), s(PLANK)]);
    w.raw.upsertQuest({ ...(w.raw.getQuest(quest.questId) as QuestRow), objectives: [del(LOG, 0)] });
    const before = snap(w);
    eq(thrown(() => turnInOf(w, quest.questId, 'p1')), 'CORRUPT_OBJECTIVES', '目标行损坏(count = 0):抛错,而不是猜着收');
    eq(snap(w), before, '抛错之后世界不动');
  }
});

test('FND207-25 六种任务类别都能发布、原样存入;门槛高于难度所需时按提案存,接取按提案门槛判', () => {
  eq([...QUEST_CATEGORIES].sort(), ['BUILD_ROOM', 'CRAFT', 'ESCORT', 'EXPLORE', 'GATHER_DELIVER', 'HUNT'], '恰好是类型里的六种');
  for (const category of QUEST_CATEGORIES) {
    const w = sageWorld();
    const q = mustPost(w, prop({ category }));
    eq(q.category, category, `类别 ${category}:返回的行`);
    eq(w.raw.getQuest(q.questId)?.category, category, `类别 ${category}:存储里的行`);
  }
  const w = sageWorld();
  const q = mustPost(w, prop({ minPlayerLevel: 13 }));
  eq(q.minPlayerLevel, 13, '5 原木只要 Lv.1 就够,但提案要求 Lv.13:门槛按提案存,不被难度所需的 Lv.1 覆盖');
  const before = snap(w);
  const low = acceptOf(w, q.questId, 'p1', 12);
  ok(!low.ok && low.reason === 'LEVEL_TOO_LOW' && low.minPlayerLevel === 13, `Lv.12 被拒:${JSON.stringify(low)}`);
  eq(snap(w), before, '被拒后世界不动');
  ok(acceptOf(w, q.questId, 'p1', 13).ok, 'Lv.13 可接(差 1 级)');
});

test('FND207-26 修建房间类目标靠事件记进度(目标量 1);击杀类目标逐次累加到目标值才就绪;没做完不能交付', () => {
  const w = sageWorld();
  const build = mustPost(w, prop({
    category: 'BUILD_ROOM', objectives: [{ type: 'BUILD_ROOM', roomKind: 'COZY_BEDROOM' }], rewards: rw([s(FLUTE)]), minPlayerLevel: 13,
  }));
  eq(build.difficultyValue, 180, '舒适卧室的必需件 = 云端软绵绵单人床 180 点');
  mustAccept(w, build.questId, 'p1', 13);
  const early = turnInOf(w, build.questId, 'p1');
  ok(!early.ok && early.reason === 'OBJECTIVES_INCOMPLETE' && early.objectiveIndex === 0, `房间还没修:${JSON.stringify(early)}`);
  const r = okOf(recordProgress(w.store, { questId: build.questId, playerId: 'p1', objectiveIndex: 0, amount: 1, nowMs: NOW }), '修好了');
  eq([r.done, r.target, r.quest.status], [1, 1, 'READY_TO_TURN_IN'], '修建类目标量为 1,完成即就绪');
  const done = okOf(turnInOf(w, build.questId, 'p1'), '交付');
  eq([done.delivered, done.rewarded], [[], [s(FLUTE)]], '没有实物交付,只发报酬');
  eq(w.port.bagOf('p1'), [s(FLUTE)], '背包里多了笛子');

  const hunt = mustPost(w, prop({ category: 'HUNT', objectives: [kill('mob_boar', 3)], rewards: rw([s(SHOVEL)]), minPlayerLevel: 13 }));
  mustAccept(w, hunt.questId, 'p2', 13);
  const rec = (n: number) =>
    okOf(recordProgress(w.store, { questId: hunt.questId, playerId: 'p2', objectiveIndex: 0, amount: n, nowMs: NOW }), `报 ${n} 只`);
  const a = rec(1);
  eq([a.done, a.quest.status], [1, 'ACCEPTED'], '1/3');
  const b = rec(1);
  eq([b.done, b.quest.status], [2, 'ACCEPTED'], '累加:1 + 1 = 2,不是覆盖');
  const c = rec(1);
  eq([c.done, c.quest.status], [3, 'READY_TO_TURN_IN'], '3/3 就绪');
});

test('FND207-27 没有截止时间的动态行(脏数据)永不到期:清扫不碰它、公告板不因到期锁定、接取不因到期被拒', () => {
  const w = sageWorld();
  w.raw.upsertQuest({ ...scriptedRow('dyn_r1_00000042'), sourceType: 'NPC_DYNAMIC', expiresAt: null });
  const before = snap(w);
  eq(expireDue(w.store, ROOM, Number.MAX_SAFE_INTEGER), { refunded: [], orphaned: [] }, '没有截止时间 = 永不到期');
  eq(snap(w), before, '清扫之后世界不动');
  eq(listBoard(w.store, ROOM, 1, Number.MAX_SAFE_INTEGER).map((e) => [e.questId, e.reason]), [['dyn_r1_00000042', null]],
    '公告板上不因到期锁定');
  ok(acceptOf(w, 'dyn_r1_00000042', 'p1', 1, Number.MAX_SAFE_INTEGER).ok, '接取不因到期被拒');
});

test('FND207-28 端口自己会失败:预检失真(canReceive 乐观)+ 严格容量 ⇒ 发奖时端口抛 BAG_FULL、或写好感时抛错,背包都被修复回交付前;修复必须先收回多出的报酬、再补回交付物', () => {
  /* 背包 10 件、交付物 7 件、报酬 8 件:交付后 3 + 8 = 11 件;修复时若先补回交付物,会先涨到 11 + 7 = 18 件。 */
  const tight = (capacity: number): { w: World; quest: QuestRow } => {
    const made = acceptedDelivery({ capacity });
    made.w.port.strictGive = true;
    made.w.port.optimisticCanReceive = true;
    return made;
  };
  {
    const { w, quest } = tight(12);
    const before = snap(w);
    w.fault.arm(8, 'after');
    const err = thrown(() => turnInOf(w, quest.questId, 'p1'));
    w.fault.disarm();
    ok(err !== null && err.startsWith('INJECTED_AFTER_upsertRelation#8'), `写好感之后抛错:${err}`);
    eq(snap(w), before, '背包 11 件时修复:先收回 8 件报酬(→ 3),再补回 7 件交付物(→ 10),全程不超过容量 12;世界回到交付前');
    okOf(turnInOf(w, quest.questId, 'p1'), '重试成功');
  }
  {
    const { w, quest } = tight(10);
    const before = snap(w);
    eq(thrown(() => turnInOf(w, quest.questId, 'p1')), 'BAG_FULL', '预检失真、第二叠报酬放不下:端口自己抛错,原错误原样重抛');
    eq(snap(w), before, '发了一半的报酬被收回、交付物被补回,存储整体回滚');
  }
});

test('FND207-29 接取判定顺序固定:已被接走 / 已关闭 先于 到期 先于 等级不够 —— 同一个 Lv.1 玩家看同一张门槛 Lv.6 的悬赏,看到的原因随悬赏状态而变', () => {
  const { w, q } = midQuest();
  const at = q.expiresAt as number;
  const probe = (nowMs = NOW): string => reasonOf(acceptOf(w, q.questId, 'p1', 1, nowMs));
  eq(probe(), 'LEVEL_TOO_LOW', '开放且未到期:只因等级被拒');
  eq(probe(at), 'QUEST_EXPIRED', '开放但到期:到期先于等级');
  mustAccept(w, q.questId, 'p2', 6);
  eq(probe(), 'ALREADY_ACCEPTED', '已被接走:先于等级');
  eq(probe(at), 'ALREADY_ACCEPTED', '已被接走且到期:仍是已被接走(清扫之前它还是 ACCEPTED)');
  expireDue(w.store, ROOM, at);
  eq(probe(), 'NOT_OPEN', '已关闭(到期清扫之后):先于等级');
  const other = midQuest();
  okOf(cancelQuest(other.w.store, { questId: other.q.questId, issuerNpcId: SAGE }), '撤单');
  eq(reasonOf(acceptOf(other.w, other.q.questId, 'p1', 1)), 'NOT_OPEN', '已撤单:先于等级');
});

/* ═════════════════════ 6. 守恒性质:固定种子随机混合序列 ═════════════════════ */

const PLAYER_LEVEL: Record<string, number> = { p1: 1, p2: 12, p3: MAX_LEVEL };
const INJECTABLE = [LOG, GRASS, PLANK, FLOORBOARD, SHOVEL];

type Totals = Record<number, number>;

function addTotals(t: Totals, stacks: readonly ItemStack[], sign = 1): void {
  for (const x of stacks) {
    const next = (t[x.itemId] ?? 0) + sign * x.count;
    if (next === 0) delete t[x.itemId];
    else t[x.itemId] = next;
  }
}

const toStacks = (t: Totals): ItemStack[] => Object.entries(t).map(([k, v]) => ({ itemId: Number(k), count: v }));
const flat = (t: Totals): [number, number][] => Object.entries(t).map(([k, v]): [number, number] => [Number(k), v]).sort((a, b) => a[0] - b[0]);

/** b − a(去掉 0 项):用来断言「这一步让某一侧的总量变化了多少」。 */
function flatDelta(a: Totals, b: Totals): [number, number][] {
  const d: Totals = {};
  addTotals(d, toStacks(b));
  addTotals(d, toStacks(a), -1);
  return flat(d);
}

/** NPC 一侧(库存 + 托管)与玩家一侧(背包)分开记账:只有成功的交付会让两侧此消彼长。 */
function sideTotals(w: World): { npc: Totals; bag: Totals } {
  const npc: Totals = {};
  const bag: Totals = {};
  for (const n of ALL_NPCS) addTotals(npc, w.raw.npcItems(n));
  for (const r of ROOMS) {
    for (const q of w.raw.listQuests(r)) {
      const e = w.raw.getEscrowByQuest(q.questId);
      if (e !== null) addTotals(npc, e.items);
    }
  }
  for (const p of ALL_PLAYERS) addTotals(bag, w.port.bagOf(p));
  return { npc, bag };
}

/** 状态机允许的下一状态:终态只能停在终态;PROPOSED 不会出现在存储里。 */
const ALLOWED_NEXT: Record<QuestStatus, readonly QuestStatus[]> = {
  PROPOSED: [],
  POSTED: ['POSTED', 'ACCEPTED', 'EXPIRED', 'CANCELLED'],
  ACCEPTED: ['ACCEPTED', 'READY_TO_TURN_IN', 'SETTLED', 'EXPIRED'],
  READY_TO_TURN_IN: ['READY_TO_TURN_IN', 'SETTLED', 'EXPIRED'],
  SETTLED: ['SETTLED'],
  EXPIRED: ['EXPIRED'],
  CANCELLED: ['CANCELLED'],
};

interface RunResult {
  tally: Record<string, number>;
  /** 全部步骤的结果串 + 终态快照 + 账本:同种子两次运行必须逐位一致。 */
  digest: string;
}

/**
 * 固定种子随机跑 post / accept / progress / turnIn / expire / cancel,外加随机的世界注入与随机故障。
 * 每一步之后断言:
 *  1. 「NPC 库存 + 托管 + 玩家背包」每种物品的总量 = 世界注入的账(没有物品凭空出现或消失);
 *  2. NPC 一侧只因成功的交付变化,恰好「+ 交付物 − 报酬」,玩家一侧恰好相反;
 *  3. 被拒 / 抛错之后世界分毫不动(清扫是逐单提交,抛错时只断言总量);
 *  4. 状态机只走合法边,终态的行永不再变;活跃任务恰有一份托管且等于报酬清单,终态任务没有托管。
 */
function runSequence(seed: number, steps: number): RunResult {
  const rng = mulberry32(seed);
  const int = (lo: number, hi: number): number => lo + Math.floor(rng() * (hi - lo + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
  const w = makeWorld([[SAGE, 90], [SMITH, 20], [APPRENTICE, 3], [OTHER, 20, ROOM2]], {
    [SAGE]: SAGE_STOCK,
    [SMITH]: [s(LOG, 20), s(GRASS, 20), s(PLANK, 4), s(FLOORBOARD, 6), s(SHOVEL), s(FLUTE)],
    [APPRENTICE]: [s(GRASS, 12), s(LOG, 8), s(SNOWBALL)],
    [OTHER]: [s(GRASS, 10), s(LOG, 10), s(KEYBOARD)],
  });
  const ledger: Totals = totals(w);
  const tally: Record<string, number> = {};
  const bump = (k: string, n = 1): void => { tally[k] = (tally[k] ?? 0) + n; };
  const log: string[] = [];
  const prevStatus = new Map<string, QuestStatus>();
  const closedJson = new Map<string, string>();
  const inject = (playerId: string, itemId: number, n: number): void => {
    w.port.put(playerId, itemId, n);
    ledger[itemId] = (ledger[itemId] ?? 0) + n;
  };
  const questsIn = (status: QuestStatus): QuestRow[] => ROOMS.flatMap((r) => w.raw.listQuests(r, status));
  let now = NOW;

  /* 大多数提案合规,发布 / 接取 / 交付的深处才会被走到;少数带噪声(坏目标、金币、不存在的物品、超库存、超等价),专走拒绝路径。 */
  const VALID_OBJECTIVES: (() => QuestObjective[])[] = [
    () => [del(LOG, int(1, 5))],
    () => [del(GRASS, int(1, 6))],
    () => [del(LOG, int(1, 3)), craft(PLANK, int(1, 2))],
    () => [kill('mob_sheep', int(1, 3))],
    () => [reach('meadow')],
    () => [kill('mob_boar', 2)],
    () => [del(FLOORBOARD, int(1, 3)), reach('grove')],
    () => [kill('mob_sheep', 1), reach('grove'), del(LOG, 1)],
  ];
  const BAD_OBJECTIVES: (() => QuestObjective[])[] = [() => [kill('mob_capybara', 1)], () => []];
  const randomProposal = (): QuestProposal => {
    const issuer = pick(ALL_NPCS);
    const minPlayerLevel = pick([1, 1, 1, 6, 13, 23]);
    const objectives = rng() < 0.06 ? pick(BAD_OBJECTIVES)() : pick(VALID_OBJECTIVES)();
    /* 预算 = 等价天花板 ∧ 玩家单次上限,品阶不超过 NPC 与玩家两侧封顶:合规的报酬从发布者此刻的真实库存里挑。 */
    const diff = estimateDifficulty(objectives);
    const budget = diff.ok ? Math.min(rewardEquivalenceCeiling(diff.difficultyValue), playerRewardCap(minPlayerLevel)) : 0;
    const tierCap = Math.min(npcTierCap(w.raw.getNpc(issuer)?.level ?? 1), playerTierCap(minPlayerLevel));
    const pool = w.raw.npcItems(issuer).filter((x) => evaluateItemValue(x.itemId).tier <= tierCap);
    const items: ItemStack[] = [];
    let spent = 0;
    for (let want = int(0, 2); want > 0 && pool.length > 0; want--) {
      const [row] = pool.splice(int(0, pool.length - 1), 1);
      const n = Math.min(row.count, int(1, 3), Math.floor((budget - spent) / Math.max(1, itemValue(row.itemId))));
      if (n >= 1) {
        items.push(s(row.itemId, n));
        spent += n * itemValue(row.itemId);
      }
    }
    const rewards = rw(items, int(0, 5));
    const noise = rng();
    if (noise < 0.03) rewards.gold = 1;
    else if (noise < 0.06) rewards.items.push(s(999999));
    else if (noise < 0.10 && rewards.items.length > 0) rewards.items[0] = s(rewards.items[0].itemId, 99);
    else if (noise < 0.14) rewards.items = [s(STAFF)];
    return {
      issuerNpcId: issuer, category: pick<QuestCategory>(['GATHER_DELIVER', 'HUNT', 'CRAFT', 'EXPLORE']),
      objectives, rewards, minPlayerLevel, expiresAt: now + (rng() < 0.3 ? int(1, 30) : int(60, 600)) * 60_000,
    };
  };

  const checkStructure = (tag: string): void => {
    const present = new Set<string>();
    for (const q of ROOMS.flatMap((r) => w.raw.listQuests(r))) {
      present.add(q.questId);
      const was = prevStatus.get(q.questId);
      if (was === undefined) eq(q.status, 'POSTED', `${tag} ${q.questId}:新出现的任务只能是 POSTED`);
      else ok(ALLOWED_NEXT[was].includes(q.status), `${tag} ${q.questId}:状态 ${was} → ${q.status} 不是合法的边`);
      prevStatus.set(q.questId, q.status);
      const esc = w.raw.getEscrowByQuest(q.questId);
      if (q.status === 'POSTED' || q.status === 'ACCEPTED' || q.status === 'READY_TO_TURN_IN') {
        ok(esc !== null, `${tag} ${q.questId}:活跃任务必须有托管`);
        if (esc !== null) {
          eq(esc.items, q.rewards.items, `${tag} ${q.questId}:托管 = 报酬清单`);
          eq(esc.npcId, q.issuerNpcId as string, `${tag} ${q.questId}:托管属于发布者`);
        }
      } else {
        eq(esc, null, `${tag} ${q.questId}:终态任务不该有托管`);
        const json = JSON.stringify(q);
        const first = closedJson.get(q.questId);
        if (first === undefined) closedJson.set(q.questId, json);
        else eq(json, first, `${tag} ${q.questId}:终态的行不再改动`);
      }
    }
    for (const id of prevStatus.keys()) ok(present.has(id), `${tag} ${id}:任务行不会凭空消失`);
  };

  for (let step = 0; step < steps; step++) {
    now += rng() < 0.04 ? int(20, 90) * 60_000 : int(0, 90_000);
    const tag = `seed ${seed} step ${step}`;
    const roll = rng();
    const kind = roll < 0.22 ? 'post' : roll < 0.40 ? 'accept' : roll < 0.52 ? 'progress'
      : roll < 0.74 ? 'turnIn' : roll < 0.84 ? 'expire' : roll < 0.92 ? 'cancel' : 'inject';

    /* 世界来源 / 玩家随手的行为:不在被测内核里,只改账本。 */
    let turnTarget: QuestRow | null = null;
    if (kind === 'inject') {
      inject(pick(ALL_PLAYERS), pick(INJECTABLE), int(1, 4));
      if (rng() < 0.3) w.port.capacity = pick([8, 20, 60, 1000]);
    } else if (kind === 'turnIn') {
      const live = [...questsIn('ACCEPTED'), ...questsIn('READY_TO_TURN_IN')];
      /* 多数时候挑「此刻进度已齐」的单(READY,或只有交付类目标),交付的深处才会被走到;其余留给 OBJECTIVES_INCOMPLETE。 */
      const ready = live.filter((q) => q.status === 'READY_TO_TURN_IN' || q.objectives.every((o) => o.type === 'DELIVER_ITEM' || o.type === 'CRAFT_ITEM'));
      const turnPool = ready.length > 0 && rng() < 0.8 ? ready : live;
      turnTarget = turnPool.length > 0 ? pick(turnPool) : null;
      if (turnTarget !== null && rng() < 0.7) {
        for (const o of turnTarget.objectives) {
          if (o.type === 'DELIVER_ITEM' || o.type === 'CRAFT_ITEM') inject(turnTarget.acceptedBy as string, o.itemId, o.count);
        }
      }
    }

    const before = snap(w);
    const sides0 = sideTotals(w);
    const armed = kind !== 'inject' && rng() < 0.15;
    if (armed) w.fault.arm(int(1, 8), rng() < 0.5 ? 'before' : 'after');
    let outcome = kind === 'inject' ? 'inject' : 'noop';
    let rejected = false;
    let threw: string | null = null;
    const box = { turned: null as { delivered: ItemStack[]; rewarded: ItemStack[] } | null };
    try {
      switch (kind) {
        case 'post': {
          const r = postQuest(w.store, randomProposal(), now);
          outcome = r.ok ? 'ok' : r.reason;
          rejected = !r.ok;
          break;
        }
        case 'accept': {
          const poolOf = rng() < 0.12 ? [...questsIn('ACCEPTED'), ...questsIn('SETTLED')] : questsIn('POSTED');
          const q = poolOf.length > 0 && rng() < 0.95 ? pick(poolOf) : null;
          /* 大多数时候让够级的人去接;等级不够的拒绝留给少数几次。 */
          const eligible = q === null ? [] : ALL_PLAYERS.filter((p) => PLAYER_LEVEL[p] >= q.minPlayerLevel);
          const playerId = eligible.length > 0 && rng() < 0.85 ? pick(eligible) : pick(ALL_PLAYERS);
          const r = acceptQuest(w.store, {
            questId: q === null ? 'dyn_r1_00009999' : q.questId, playerId, playerLevel: PLAYER_LEVEL[playerId], nowMs: now,
          });
          outcome = r.ok ? 'ok' : r.reason;
          rejected = !r.ok;
          break;
        }
        case 'progress': {
          const live = [...questsIn('ACCEPTED'), ...questsIn('READY_TO_TURN_IN')];
          const q = live.length > 0 ? pick(live) : null;
          const progressAt: number[] = [];
          if (q !== null) {
            q.objectives.forEach((o, i) => {
              if (o.type === 'KILL_MOB' || o.type === 'REACH_REGION' || o.type === 'BUILD_ROOM') progressAt.push(i);
            });
          }
          const r = recordProgress(w.store, {
            questId: q === null ? 'dyn_r1_00009999' : q.questId,
            playerId: q !== null && rng() < 0.9 ? (q.acceptedBy as string) : pick(ALL_PLAYERS),
            objectiveIndex: q === null ? 0 : progressAt.length > 0 && rng() < 0.85 ? pick(progressAt) : int(0, q.objectives.length),
            amount: int(1, 3),
            nowMs: now,
          });
          outcome = r.ok ? 'ok' : r.reason;
          rejected = !r.ok;
          break;
        }
        case 'turnIn': {
          const playerId = turnTarget !== null && rng() < 0.85 ? (turnTarget.acceptedBy as string) : pick(ALL_PLAYERS);
          const r = turnIn(w.store, w.port, {
            questId: turnTarget === null ? 'dyn_r1_00009999' : turnTarget.questId, playerId, nowMs: now,
          });
          if (r.ok) box.turned = r;
          outcome = r.ok ? 'ok' : r.reason;
          rejected = !r.ok;
          break;
        }
        case 'expire': {
          const r = expireDue(w.store, pick(ROOMS), now);
          bump('expire:refunded', r.refunded.length);
          bump('expire:orphaned', r.orphaned.length);
          outcome = `${r.refunded.length}/${r.orphaned.length}`;
          break;
        }
        case 'cancel': {
          const poolOf = rng() < 0.25 ? [...questsIn('ACCEPTED'), ...questsIn('READY_TO_TURN_IN')] : questsIn('POSTED');
          const q = poolOf.length > 0 && rng() < 0.92 ? pick(poolOf) : null;
          const r = cancelQuest(w.store, {
            questId: q === null ? 'dyn_r1_00009999' : q.questId,
            issuerNpcId: q !== null && rng() < 0.85 ? (q.issuerNpcId as string) : pick(ALL_NPCS),
          });
          outcome = r.ok ? 'ok' : r.reason;
          rejected = !r.ok;
          break;
        }
        default:
          break;
      }
    } catch (e) {
      threw = e instanceof Error ? e.message : String(e);
    }
    w.fault.disarm();

    if (threw !== null) {
      ok(armed && threw.startsWith('INJECTED_'), `${tag} ${kind}:除注入的故障外内核不该抛错,实际 ${threw}`);
      bump('fault:threw');
      if (kind !== 'expire') eq(snap(w), before, `${tag} ${kind} 抛错之后世界必须分毫不动`);
    } else if (rejected) {
      eq(snap(w), before, `${tag} ${kind}(${outcome})被拒之后世界必须分毫不动`);
    }
    bump(`${kind}:${threw !== null ? 'threw' : rejected ? 'rejected' : 'ok'}`);
    if (rejected) bump(`reason:${outcome}`);

    const sides1 = sideTotals(w);
    const expectNpc: Totals = {};
    const expectBag: Totals = {};
    if (box.turned !== null) {
      addTotals(expectNpc, box.turned.delivered);
      addTotals(expectNpc, box.turned.rewarded, -1);
      addTotals(expectBag, box.turned.rewarded);
      addTotals(expectBag, box.turned.delivered, -1);
    }
    eq(flatDelta(sides0.npc, sides1.npc), flat(expectNpc), `${tag} ${kind}:NPC 一侧(库存 + 托管)只因成功的交付变化,且恰为「+ 交付物 − 报酬」`);
    eq(flatDelta(sides0.bag, sides1.bag), flat(expectBag), `${tag} ${kind}:玩家一侧(背包)与 NPC 一侧此消彼长`);
    eq(flat(totals(w)), flat(ledger), `${tag} ${kind}:NPC 库存 + 托管 + 背包 的每种物品总量 = 世界注入的账`);
    checkStructure(tag);
    log.push(`${step}:${kind}:${threw !== null ? 'threw' : outcome}`);
  }

  for (const n of ALL_NPCS) {
    for (const p of ALL_PLAYERS) {
      let expected = 0;
      for (const q of questsIn('SETTLED')) if (q.issuerNpcId === n && q.acceptedBy === p) expected += q.rewards.affinity;
      eq(w.raw.getRelation(n, p)?.affinity ?? 0, expected, `seed ${seed}:${n} 对 ${p} 的好感 = 他们之间已结算悬赏的好感之和(没有二次入账)`);
    }
  }
  return { tally, digest: JSON.stringify({ log, final: snap(w), ledger }) };
}

test('FND207-22 守恒性质:固定种子随机混合序列(发布 / 接取 / 进度 / 交付 / 到期 / 撤单 / 随机故障),每一步之后三处总量守恒、状态机合法', () => {
  const total: Record<string, number> = {};
  for (let seed = 1; seed <= 16; seed++) {
    const r = runSequence(seed, 250);
    for (const [k, v] of Object.entries(r.tally)) total[k] = (total[k] ?? 0) + v;
  }
  /* 驱动必须真的走到这些路径,否则「每一步守恒」只是对空操作成立。 */
  const need: [string, number][] = [
    ['post:ok', 100], ['post:rejected', 100], ['accept:ok', 100], ['accept:rejected', 50], ['progress:ok', 40],
    ['turnIn:ok', 60], ['turnIn:rejected', 60], ['turnIn:threw', 5], ['expire:refunded', 30], ['cancel:ok', 10],
    ['fault:threw', 50], ['reason:LEVEL_TOO_LOW', 5], ['reason:INVENTORY_FULL', 3], ['reason:REWARD_REJECTED', 20],
    ['reason:MISSING_DELIVERY', 3], ['reason:OBJECTIVES_INCOMPLETE', 3], ['reason:ALREADY_ACCEPTED', 3],
  ];
  const summary = JSON.stringify(total);
  console.log(`[WS-FND-207] 守恒序列覆盖(16 个种子 × 250 步):${summary}`);
  for (const [k, min] of need) ok((total[k] ?? 0) >= min, `${k} 至少 ${min} 次,实际 ${total[k] ?? 0};全部计数 ${summary}`);
});

test('FND207-23 确定性:同一种子两次运行逐位一致、不同种子不同;内核源码里没有 Date.now / Math.random / new Date', () => {
  const a = runSequence(7, 250);
  const b = runSequence(7, 250);
  eq(a.digest, b.digest, '同种子同结果:时间与随机都由调用方注入');
  ok(runSequence(8, 250).digest !== a.digest, '不同种子结果不同(否则种子根本没起作用)');
  for (const file of ['server/src/quests/dynamic_quest.ts', 'server/src/quests/valuation.ts']) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
    for (const banned of [/Date\.now/, /Math\.random/, /new Date\(/, /performance\.now/]) {
      ok(!banned.test(code), `${file} 的代码里出现 ${banned}`);
    }
  }
});

report('WS-FND-207');
