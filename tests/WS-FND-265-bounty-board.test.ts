/**
 * WS-FND-265 · 悬赏板端口(`quests/bounty_board.ts`)。
 *
 * 守的是「内核之上端口层补的三样」与「不泄露报酬」:
 *  1 板行带 objectives,但没有任何报酬字段(只有 rewardPreviewTier),字段集合钉死;
 *  2 我已接的单会出现在自己的列表里(mine),别人看不到;主线行不进板、也不算在手上限里;
 *  3 在手上限 MAX_ACTIVE_PER_PLAYER:被拒的接取零副作用,交付后名额释放,READY_TO_TURN_IN 也占名额;
 *  4 抢单:同一张单第二个人接不到;
 *  5 交付走真 turnIn:背包、NPC 库存、托管三处守恒(含到期退还),别人不能代交付;
 *  6 拒绝码与契约联合类型(`npc/bounty_port.ts`)、内核拒绝码三方对齐;
 *  7 代码里没有墙钟与随机。
 *
 * 判据全走内存存储与内存背包,不起服务、不联网。
 *
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-265-bounty-board.test.ts
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import type { BountyBoardPort } from '../server/src/npc/bounty_port.ts';
import type {
  ItemStack, LivingWorldStore, NpcRow, PlayerInventoryPort, QuestObjective, QuestRewards, QuestRow,
} from '../server/src/npc/livingworld_types.ts';
import { expireDue, postQuest, type QuestProposal } from '../server/src/quests/dynamic_quest.ts';
import { MAX_ACTIVE_PER_PLAYER, createBountyBoard } from '../server/src/quests/bounty_board.ts';

const ROOM = 'r1';
const SAGE = 'npc_sage';
const NOW = 1_000_000;
const HOUR = 3_600_000;
const GRASS = 118; // 柔韧风草 8
const LOG = 101; // 暖松原木 10

/** 板行的全部字段:多一个就可能是泄露,少一个就是端口契约被破坏。 */
const BOARD_ROW_KEYS = [
  'category', 'difficultyTier', 'expiresAt', 'issuerNpcId', 'locked', 'minPlayerLevel', 'mine', 'objectives',
  'questId', 'reason', 'rewardPreviewTier',
];

const s = (itemId: number, count = 1): ItemStack => ({ itemId, count });
const del = (itemId: number, count: number): QuestObjective => ({ type: 'DELIVER_ITEM', itemId, count });
const rw = (items: ItemStack[]): QuestRewards => ({ gold: 0, items, xp: 0, affinity: 0, grants: [] });

function npcRow(npcId: string, level: number, roomId: string): NpcRow {
  return {
    npcId, roomId, name: npcId, stage: 'ADULT', level, xp: 0, classes: {}, traits: [], parents: [], homeRoomId: null,
    state: {},
  };
}

function prop(over: Partial<QuestProposal> = {}): QuestProposal {
  return {
    issuerNpcId: SAGE, category: 'GATHER_DELIVER', objectives: [del(LOG, 5)], rewards: rw([s(GRASS, 5)]),
    minPlayerLevel: 1, expiresAt: NOW + HOUR, ...over,
  };
}

/** 固定主线的一行(`SCRIPTED_STORY`):不归悬赏内核管,也不该出现在悬赏板上。 */
function mainRow(over: Partial<QuestRow> = {}): QuestRow {
  return {
    questId: 'main_1', roomId: ROOM, sourceType: 'SCRIPTED_STORY', category: 'GATHER_DELIVER', issuerNpcId: SAGE,
    issuerLevel: 1, minPlayerLevel: 1, difficultyValue: 10, rewardValue: 0, maxRewardTier: 1, status: 'ACCEPTED',
    objectives: [del(LOG, 1)], rewards: rw([]), acceptedBy: 'p1', progress: {}, expiresAt: null, ...over,
  };
}

/** 一个 Lv.90 发布者、20 风草库存、已发布两张默认单(q1 / q2,各托管 5 风草)。 */
function fresh(): { store: LivingWorldStore; board: BountyBoardPort; q1: string; q2: string } {
  const store = createMemoryLivingWorldStore();
  store.upsertNpc(npcRow(SAGE, 90, ROOM));
  store.adjustNpcItem(SAGE, GRASS, 20);
  const ids: string[] = [];
  for (let i = 0; i < 2; i += 1) {
    const r = postQuest(store, prop(), NOW);
    ok(r.ok, `夹具发布失败:${JSON.stringify(r)}`);
    if (r.ok) ids.push(r.quest.questId);
  }
  return { store, board: createBountyBoard(store, ROOM), q1: ids[0], q2: ids[1] };
}

/** 内存背包;`capacity` 是单个玩家背包的总件数上限(用来造 INVENTORY_FULL)。 */
function createBag(initial: Record<string, ItemStack[]>, capacity = 100): PlayerInventoryPort {
  const bags = new Map<string, Map<number, number>>();
  for (const [pid, stacks] of Object.entries(initial)) bags.set(pid, new Map(stacks.map((x) => [x.itemId, x.count])));
  const bagOf = (pid: string): Map<number, number> => {
    let b = bags.get(pid);
    if (b === undefined) { b = new Map(); bags.set(pid, b); }
    return b;
  };
  const sum = (b: Map<number, number>): number => [...b.values()].reduce((a, n) => a + n, 0);
  return {
    count: (pid, id) => bagOf(pid).get(id) ?? 0,
    canReceive: (pid, items) => sum(bagOf(pid)) + items.reduce((a, x) => a + x.count, 0) <= capacity,
    take: (pid, id, n) => {
      const b = bagOf(pid);
      const have = b.get(id) ?? 0;
      if (have < n) return false;
      b.set(id, have - n);
      return true;
    },
    give: (pid, id, n) => { const b = bagOf(pid); b.set(id, (b.get(id) ?? 0) + n); },
  };
}

const stockOf = (store: LivingWorldStore, npcId: string, itemId: number): number =>
  store.npcItems(npcId).filter((x) => x.itemId === itemId).reduce((a, x) => a + x.count, 0);

/** 某种物品在「玩家背包 + 发布者库存 + 全部托管」三处的合计;守恒判据只看它。 */
function total(store: LivingWorldStore, bag: PlayerInventoryPort, itemId: number): number {
  const inBags = ['p1', 'p2'].reduce((a, p) => a + bag.count(p, itemId), 0);
  const inEscrow = store.listQuests(ROOM).reduce((a, q) => {
    const e = store.getEscrowByQuest(q.questId);
    return a + (e === null ? 0 : e.items.filter((x) => x.itemId === itemId).reduce((b, x) => b + x.count, 0));
  }, 0);
  return inBags + stockOf(store, SAGE, itemId) + inEscrow;
}

const srcOf = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

/** 从源码里抠出 `export type <name> = 'A' | 'B' ...;` 的字面量集合(升序)。 */
function literalsOf(rel: string, typeName: string): string[] {
  const m = new RegExp(`export type ${typeName} =([^;]*);`).exec(srcOf(rel));
  ok(m !== null, `${rel} 里找不到 export type ${typeName}`);
  return [...(m?.[1] ?? '').matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]).sort();
}

test('FND265-1 板行带 objectives,不带任何报酬字段(只有品阶预览)', () => {
  const { board, q1 } = fresh();
  const rows = board.list('p1', 1, NOW);
  eq(rows.length, 2);
  const row = rows.find((r) => r.questId === q1);
  ok(row !== undefined, '板上找不到 q1');
  if (row === undefined) return;
  eq(row.objectives, [del(LOG, 5)], '「交付什么」');
  eq(Object.keys(row).sort(), BOARD_ROW_KEYS, '字段集合钉死:多一个就可能是泄露');
  const text = JSON.stringify(rows);
  ok(!/rewards|rewardValue|"gold"/.test(text), `板行里出现了报酬字段:${text}`);
  ok(!text.includes(`"itemId":${GRASS}`), `板行泄露了具体报酬物品:${text}`);
  eq(row.mine, false);
  eq(row.locked, false);
  eq(row.reason, null);
});

test('FND265-2 等级不够:照常可见、locked、reason 是 LEVEL_TOO_LOW;接取被拒且带门槛', () => {
  const store = createMemoryLivingWorldStore();
  store.upsertNpc(npcRow(SAGE, 90, ROOM));
  store.adjustNpcItem(SAGE, GRASS, 20);
  const posted = postQuest(store, prop({ minPlayerLevel: 10 }), NOW);
  ok(posted.ok, `夹具发布失败:${JSON.stringify(posted)}`);
  if (!posted.ok) return;
  const board = createBountyBoard(store, ROOM);
  const row = board.list('p1', 1, NOW)[0];
  eq(row.locked, true);
  eq(row.reason, 'LEVEL_TOO_LOW');
  const out = board.accept({ questId: posted.quest.questId, playerId: 'p1', playerLevel: 1, nowMs: NOW });
  eq(out, { ok: false, reason: 'LEVEL_TOO_LOW', minPlayerLevel: 10, issuerNpcId: SAGE });
  eq(store.getQuest(posted.quest.questId)?.status, 'POSTED', '被拒后任务分毫不动');
  eq(board.list('p1', 10, NOW)[0].locked, false, '10 级就解锁');
});

test('FND265-3 接取后:自己的列表里有 mine 行(字段集合同板行、无报酬),别人的列表里没有', () => {
  const { board, q1 } = fresh();
  const out = board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW });
  eq(out, { ok: true, questId: q1, issuerNpcId: SAGE });
  const rows = board.list('p1', 1, NOW);
  const mine = rows.find((r) => r.questId === q1);
  ok(mine !== undefined, '接取者看不到自己的单');
  eq(mine?.mine, true);
  eq(mine?.locked, false);
  eq(mine?.reason, null);
  eq(mine?.objectives, [del(LOG, 5)]);
  eq(mine?.rewardPreviewTier, 1, 'mine 行也只给品阶:取内核 maxRewardTier(单件最高品阶,风草单价 8 点 → 1 阶),不是总价值');
  eq(Object.keys(mine ?? {}).sort(), BOARD_ROW_KEYS, 'mine 行的字段集合与板行一致');
  ok(!/rewards|rewardValue|"gold"/.test(JSON.stringify(rows)), 'mine 行里出现了报酬字段');
  ok(board.list('p2', 1, NOW).every((r) => r.questId !== q1), '别人不该在板上看到已被接的单');
  eq(board.issuerOf(q1), SAGE);
  eq(board.issuerOf('dyn_nope'), null);
  eq(board.list('p1', 1, NOW), board.list('p1', 1, NOW), '同一状态同一时刻两次列表必须一致');
});

test('FND265-4 在手上限:第二张被拒(TOO_MANY_ACTIVE)且零副作用;别的玩家不受影响;交付后名额释放', () => {
  eq(MAX_ACTIVE_PER_PLAYER, 1);
  const { store, board, q1, q2 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const second = board.accept({ questId: q2, playerId: 'p1', playerLevel: 1, nowMs: NOW });
  eq(second, { ok: false, reason: 'TOO_MANY_ACTIVE' });
  eq(store.getQuest(q2)?.status, 'POSTED');
  eq(store.getQuest(q2)?.acceptedBy, null);
  ok(store.getEscrowByQuest(q2) !== null, '被拒后 q2 的托管还在');
  /* p1 手里还攥着 q1 时,p2 接第三张单不受影响(名额按人算,不是全局的)。 */
  const third = postQuest(store, prop(), NOW);
  ok(third.ok, `夹具发布第三张失败:${JSON.stringify(third)}`);
  if (!third.ok) return;
  const other = board.accept({ questId: third.quest.questId, playerId: 'p2', playerLevel: 1, nowMs: NOW });
  ok(other.ok, `p1 的名额不该挡住 p2:${JSON.stringify(other)}`);
  const bag = createBag({ p1: [s(LOG, 5)] });
  ok(board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW }).ok, '交付 q1');
  const next = board.accept({ questId: q2, playerId: 'p1', playerLevel: 1, nowMs: NOW });
  ok(next.ok, `名额释放后可接下一张:${JSON.stringify(next)}`);
});

test('FND265-5 主线行不占在手名额,也不进板', () => {
  const { store, board, q1, q2 } = fresh();
  store.upsertQuest(mainRow({ questId: 'main_1' }));
  store.upsertQuest(mainRow({ questId: 'main_2', status: 'POSTED', acceptedBy: null }));
  eq(board.list('p1', 1, NOW).map((r) => r.questId).sort(), [q1, q2].sort(), '主线行混进了板面或「我的单」');
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok, '主线在手不应挡住悬赏');
  eq(board.list('p1', 1, NOW).map((r) => r.questId).sort(), [q1, q2].sort(), '接取后主线行也不该出现');
  eq(board.issuerOf('main_1'), null, '主线行不是悬赏,issuerOf 一律 null');
  eq(board.issuerOf('main_2'), null);
});

test('FND265-6 抢单:同一张单第二个人接不到,单子仍归第一个人', () => {
  const { store, board, q1 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const late = board.accept({ questId: q1, playerId: 'p2', playerLevel: 1, nowMs: NOW });
  eq(late.ok, false);
  ok(!late.ok && (late.reason === 'ALREADY_ACCEPTED' || late.reason === 'NOT_OPEN'), `实际:${JSON.stringify(late)}`);
  eq(store.getQuest(q1)?.acceptedBy, 'p1', '被抢的单不能易主');
  ok(board.list('p2', 1, NOW).every((r) => !r.mine), 'p2 的列表里不该有 mine 行');
});

test('FND265-7 交付走真 turnIn:背包 / NPC 库存 / 托管三处守恒,任务出榜,重复交付被拒', () => {
  const { store, board, q1 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const bag = createBag({ p1: [s(LOG, 5)] });
  const out = board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW });
  ok(out.ok, `交付失败:${JSON.stringify(out)}`);
  if (out.ok) {
    eq(out.questId, q1);
    eq(out.issuerNpcId, SAGE);
    eq(out.delivered, [s(LOG, 5)]);
    eq(out.rewarded, [s(GRASS, 5)]);
  }
  eq(bag.count('p1', LOG), 0, '交付物被收走');
  eq(bag.count('p1', GRASS), 5, '报酬入包');
  eq(stockOf(store, SAGE, LOG), 5, '交付物进了发布者库存');
  ok(store.getEscrowByQuest(q1) === null, '托管已释放');
  eq(store.getQuest(q1)?.status, 'SETTLED');
  eq(bag.count('p1', GRASS) + stockOf(store, SAGE, GRASS) + 5 /* q2 的托管 */, 20, 'GRASS 总量守恒');
  const again = board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW });
  eq(again, { ok: false, reason: 'ALREADY_SETTLED' });
  eq(bag.count('p1', GRASS), 5, '重复交付不得再发一次报酬');
  ok(board.list('p1', 1, NOW).every((r) => r.questId !== q1), '已结算的单不再出现');
});

test('FND265-8 别人不能替我交付;没接的单交不了;缺料被拒且背包不动', () => {
  const { store, board, q1, q2 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const thief = createBag({ p2: [s(LOG, 5)] });
  eq(board.turnIn(thief, { questId: q1, playerId: 'p2', nowMs: NOW }), { ok: false, reason: 'NOT_ACCEPTER' });
  eq(thief.count('p2', LOG), 5, '被拒后背包分毫不动');
  eq(thief.count('p2', GRASS), 0, '小偷拿不到报酬');
  eq(store.getQuest(q1)?.acceptedBy, 'p1', '被拒后单子仍归 p1');
  ok(store.getEscrowByQuest(q1) !== null, '被拒后托管还在');
  eq(stockOf(store, SAGE, LOG), 0, '被拒后发布者没收到交付物');
  const idle = createBag({ p1: [s(LOG, 5)] });
  eq(board.turnIn(idle, { questId: q2, playerId: 'p1', nowMs: NOW }), { ok: false, reason: 'NOT_ACCEPTED' }, '没接的单');
  eq(idle.count('p1', LOG), 5);
  const poor = createBag({ p1: [s(LOG, 4)] });
  const out = board.turnIn(poor, { questId: q1, playerId: 'p1', nowMs: NOW });
  eq(out, { ok: false, reason: 'MISSING_DELIVERY', itemId: LOG }, '纯交付任务缺料:进度类目标为空,先判到缺料');
  eq(poor.count('p1', LOG), 4, '缺料被拒后背包分毫不动');
});

test('FND265-9 代码里没有墙钟与随机(时间一律由调用方注入)', () => {
  const code = stripComments(srcOf('../server/src/quests/bounty_board.ts'));
  for (const banned of [/Date\.now/, /Math\.random/, /new Date\(/, /performance\.now/]) {
    ok(!banned.test(code), `bounty_board.ts 的代码里出现 ${banned}`);
  }
});

test('FND265-10 拒绝码三方对齐:契约联合类型 = 内核拒绝码(接取多一个 TOO_MANY_ACTIVE),实现里有编译期 satisfies', () => {
  const port = '../server/src/npc/bounty_port.ts';
  const kernel = '../server/src/quests/dynamic_quest.ts';
  eq(
    literalsOf(port, 'BountyAcceptReason'),
    [...literalsOf(kernel, 'AcceptReject'), 'TOO_MANY_ACTIVE'].sort(),
    '接取拒绝码:契约 ≠ 内核 + TOO_MANY_ACTIVE',
  );
  eq(literalsOf(port, 'BountyTurnInReason'), literalsOf(kernel, 'TurnInReject'), '交付拒绝码:契约 ≠ 内核');
  const code = stripComments(srcOf('../server/src/quests/bounty_board.ts'));
  ok(/satisfies\s+BountyAcceptReason/.test(code), 'bounty_board.ts 没有对接取拒绝码做编译期 satisfies');
  ok(/satisfies\s+BountyTurnInReason/.test(code), 'bounty_board.ts 没有对交付拒绝码做编译期 satisfies');
});

test('FND265-11 全程守恒:发布 / 接取 / 被拒的代交付 / 交付 / 到期退还,每一步之后三处合计件数不变', () => {
  const { store, board, q1, q2 } = fresh();
  const bag = createBag({ p1: [s(LOG, 5)] });
  const check = (step: string): void => {
    eq(total(store, bag, GRASS), 20, `${step}:GRASS 总量`);
    eq(total(store, bag, LOG), 5, `${step}:LOG 总量`);
  };
  check('发布后');
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  check('接取后');
  eq(board.turnIn(bag, { questId: q1, playerId: 'p2', nowMs: NOW }).ok, false);
  check('代交付被拒后');
  ok(board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW }).ok);
  check('交付后');
  const res = expireDue(store, ROOM, NOW + HOUR);
  eq(res.refunded, [q2], '只有没人接的 q2 还在托管里');
  check('到期退还后');
  eq(stockOf(store, SAGE, GRASS), 15, '退还的 5 风草回到发布者库存');
  eq(bag.count('p1', GRASS), 5);
});

test('FND265-12 到期:接取被拒 QUEST_EXPIRED 且零副作用;已接的单到期退还后从「我的单」消失,接取者没有损失', () => {
  const { store, board, q1, q2 } = fresh();
  const late = board.accept({ questId: q2, playerId: 'p2', playerLevel: 1, nowMs: NOW + HOUR });
  eq(late, { ok: false, reason: 'QUEST_EXPIRED' });
  eq(store.getQuest(q2)?.status, 'POSTED', '被拒后任务分毫不动');
  eq(store.getQuest(q2)?.acceptedBy, null);
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const bag = createBag({ p1: [s(LOG, 5)] });
  const res = expireDue(store, ROOM, NOW + HOUR);
  eq(res.refunded, [q1, q2]);
  eq(bag.count('p1', LOG), 5, '接取者在交付之前没有损失任何东西');
  eq(stockOf(store, SAGE, GRASS), 20, '托管全额退回发布者');
  eq(store.getQuest(q1)?.status, 'EXPIRED');
  ok(board.list('p1', 1, NOW + HOUR).every((r) => r.questId !== q1 && r.questId !== q2), '到期的单不再出现');
  const out = board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW + HOUR });
  eq(out.ok, false, '到期后不能再交付');
  eq(bag.count('p1', LOG), 5, '到期后交付被拒,背包不动');
});

test('FND265-13 不存在的单 / 主线行:接取与交付都原样透传 QUEST_NOT_FOUND', () => {
  const { store, board } = fresh();
  store.upsertQuest(mainRow({ questId: 'main_2', status: 'POSTED', acceptedBy: null }));
  const bag = createBag({ p1: [s(LOG, 5)] });
  for (const id of ['dyn_nope', 'main_2']) {
    eq(board.accept({ questId: id, playerId: 'p1', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'QUEST_NOT_FOUND' }, `accept ${id}`);
    eq(board.turnIn(bag, { questId: id, playerId: 'p1', nowMs: NOW }), { ok: false, reason: 'QUEST_NOT_FOUND' }, `turnIn ${id}`);
  }
  eq(store.getQuest('main_2')?.status, 'POSTED', '主线行不被悬赏端口改动');
  eq(bag.count('p1', LOG), 5);
});

test('FND265-14 背包放不下报酬:交付被拒(INVENTORY_FULL),背包 / 库存 / 托管分毫不动,单子仍在手', () => {
  const { store, board, q1 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const full = createBag({ p1: [s(LOG, 5)] }, 4);
  const out = board.turnIn(full, { questId: q1, playerId: 'p1', nowMs: NOW });
  eq(out.ok, false);
  ok(!out.ok && out.reason === 'INVENTORY_FULL', `实际:${JSON.stringify(out)}`);
  eq(full.count('p1', LOG), 5, '交付物没被收走');
  eq(full.count('p1', GRASS), 0, '报酬没发');
  eq(stockOf(store, SAGE, LOG), 0, '发布者没收到交付物');
  ok(store.getEscrowByQuest(q1) !== null, '托管还在');
  ok(board.list('p1', 1, NOW).some((r) => r.questId === q1 && r.mine), '单子仍在我的列表里');
});

test('FND265-15 READY_TO_TURN_IN 的单也占在手名额,且仍在我的列表里', () => {
  const { store, board, q1, q2 } = fresh();
  const row = store.getQuest(q1);
  ok(row !== null, '夹具:q1 应存在');
  if (row === null) return;
  store.upsertQuest({ ...row, status: 'READY_TO_TURN_IN', acceptedBy: 'p1' });
  eq(board.accept({ questId: q2, playerId: 'p1', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'TOO_MANY_ACTIVE' });
  ok(board.list('p1', 1, NOW).some((r) => r.questId === q1 && r.mine), 'READY_TO_TURN_IN 的单该在我的列表里');
  ok(board.list('p2', 1, NOW).every((r) => r.questId !== q1), '别人看不到');
});

/*
 * 以下 16..19 是改坏验证(`/root/review/.tools/mutate_bountyboard.py`)里 R10 / K11 / A10 / K15 四个存活缺陷之后追加的判据,
 * 只追加、不改上面任何一条:
 *  16 FND265-6 当初对 ALREADY_ACCEPTED / NOT_OPEN 两个码都放行(方案里的保守写法),内核 `openRejection` 的次序读过之后可以钉死;
 *  17 mine 行的难度品阶与报酬品阶在前面的夹具里恰好都是 1,取错也看不出来;
 *  18 `NPC_DYNAMIC` 但没有发布者的坏行,前面的夹具里没有;
 *  19 FND265-12 先 `expireDue` 再交付,走到的是 NOT_ACCEPTED,从没走到 turnIn 自己的到期判断。
 */
test('FND265-16 拒绝码钉死:已被接(含 READY_TO_TURN_IN)→ ALREADY_ACCEPTED;已结算 / 已到期关闭 → NOT_OPEN;被拒后单子不易主', () => {
  const { store, board, q1, q2 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  eq(board.accept({ questId: q1, playerId: 'p2', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'ALREADY_ACCEPTED' }, 'ACCEPTED 的单被第二个人接');
  const accepted = store.getQuest(q1);
  ok(accepted !== null, '夹具:q1 应存在');
  if (accepted === null) return;
  store.upsertQuest({ ...accepted, status: 'READY_TO_TURN_IN' });
  eq(board.accept({ questId: q1, playerId: 'p2', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'ALREADY_ACCEPTED' }, 'READY_TO_TURN_IN 的单被第二个人接');
  store.upsertQuest(accepted);
  eq(store.getQuest(q1)?.acceptedBy, 'p1', '被拒后单子仍归 p1');
  const bag = createBag({ p1: [s(LOG, 5)] });
  ok(board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW }).ok, '交付 q1');
  eq(board.accept({ questId: q1, playerId: 'p2', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'NOT_OPEN' }, 'SETTLED 的单');
  expireDue(store, ROOM, NOW + HOUR);
  eq(store.getQuest(q2)?.status, 'EXPIRED', '夹具:q2 已到期关闭');
  eq(board.accept({ questId: q2, playerId: 'p2', playerLevel: 1, nowMs: NOW }), { ok: false, reason: 'NOT_OPEN' }, 'EXPIRED 的单');
  eq(store.getQuest(q2)?.acceptedBy, null, '被拒后 q2 没有易主');
});

test('FND265-17 难度品阶与报酬品阶是两把尺:板行与 mine 行都各取各的(难度 2 阶 / 报酬 1 阶)', () => {
  const store = createMemoryLivingWorldStore();
  store.upsertNpc(npcRow(SAGE, 90, ROOM));
  store.adjustNpcItem(SAGE, GRASS, 20);
  const posted = postQuest(store, prop({ objectives: [del(LOG, 6)], minPlayerLevel: 6 }), NOW);
  ok(posted.ok, `夹具发布失败:${JSON.stringify(posted)}`);
  if (!posted.ok) return;
  const board = createBountyBoard(store, ROOM);
  const open = board.list('p1', 6, NOW)[0];
  eq(open.mine, false);
  eq(open.difficultyTier, 2, '板行难度品阶(6 根原木 = 60 点 → 2 阶)');
  eq(open.rewardPreviewTier, 1, '板行报酬品阶(风草单价 8 点 → 1 阶)');
  eq(open.minPlayerLevel, 6);
  ok(board.accept({ questId: posted.quest.questId, playerId: 'p1', playerLevel: 6, nowMs: NOW }).ok, '接取');
  const mine = board.list('p1', 6, NOW)[0];
  eq(mine.mine, true);
  eq(mine.difficultyTier, 2, 'mine 行难度品阶');
  eq(mine.rewardPreviewTier, 1, 'mine 行报酬品阶');
  eq(mine.minPlayerLevel, 6);
});

test('FND265-18 发布者为空的动态行是坏数据:不进「我的单」、不占名额、issuerOf 回 null', () => {
  const { store, board, q1, q2 } = fresh();
  const brokenId = 'dyn_r1_00000099';
  store.upsertQuest(mainRow({ questId: brokenId, sourceType: 'NPC_DYNAMIC', issuerNpcId: null, status: 'ACCEPTED', acceptedBy: 'p1' }));
  const rows = board.list('p1', 1, NOW);
  eq(rows.map((r) => r.questId).sort(), [q1, q2].sort(), '坏行混进了板面或「我的单」');
  ok(rows.every((r) => typeof r.issuerNpcId === 'string'), '板行的 issuerNpcId 必须是字符串');
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok, '坏行不该占在手名额');
  eq(board.issuerOf(brokenId), null);
});

test('FND265-19 已到期、还没被 expireDue 扫到的单:交付被拒 QUEST_EXPIRED,背包 / 库存 / 托管分毫不动,扫到之后才退还', () => {
  const { store, board, q1 } = fresh();
  ok(board.accept({ questId: q1, playerId: 'p1', playerLevel: 1, nowMs: NOW }).ok);
  const bag = createBag({ p1: [s(LOG, 5)] });
  eq(board.turnIn(bag, { questId: q1, playerId: 'p1', nowMs: NOW + HOUR }), { ok: false, reason: 'QUEST_EXPIRED' });
  eq(bag.count('p1', LOG), 5, '交付物没被收走');
  eq(bag.count('p1', GRASS), 0, '报酬没发');
  eq(stockOf(store, SAGE, LOG), 0, '发布者没收到交付物');
  ok(store.getEscrowByQuest(q1) !== null, '托管还在');
  eq(store.getQuest(q1)?.status, 'ACCEPTED', '还没扫,状态不变');
  eq(total(store, bag, GRASS), 20, '拒绝后 GRASS 总量');
  eq(total(store, bag, LOG), 5, '拒绝后 LOG 总量');
  const res = expireDue(store, ROOM, NOW + HOUR);
  eq(res.refunded, [q1, 'dyn_r1_00000002']);
  eq(total(store, bag, GRASS), 20, '退还后 GRASS 总量');
  eq(stockOf(store, SAGE, GRASS), 20, '托管全额退回发布者');
  eq(bag.count('p1', LOG), 5, '接取者没有损失');
});

report('WS-FND-265');
