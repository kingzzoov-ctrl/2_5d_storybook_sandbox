/**
 * WS-FND-211 · 活态世界存储一致性套件(内存参考实现 vs SQLite 实现)。
 *
 * 为什么是「一套断言跑两遍」:`livingworld_memory_store.ts` 定义的是语义(错误码、排序、副本隔离、
 * 回滚),SQLite 实现必须与它逐行为一致 —— 谁和它不一致,谁就是错的。契约套件覆盖每个方法的
 * 正常路径与全部错误码;差分对拍(本文件后半)用固定种子的随机操作序列逐步比较两者的返回值与快照。
 *
 * 环境变量 `LW_STORES=memory|sqlite|better` 只跑其中一个实现(改坏验证、看桩变红时用);缺省全跑
 * (`better` = better-sqlite3 驱动,optionalDependency,没装就跳过)。
 *
 * -0 为什么有两层判据(改坏验证 M22 的结论):读回层的判据(写入 -0 读回必须是 +0:level / affinity / trust 与 JSON 里的 x)
 * 杀不死「入口不归一」—— 引擎往 INTEGER / REAL 列落盘时自己就把 -0 变成 +0(node:sqlite / SQLite 3.46.1 与
 * better-sqlite3 / SQLite 3.49.2 实测一致),单看读回,归一与否没有区别,在读回层面它是等价变异。
 * 所以另有一条驱动边界判据:包住连接、记下全部绑参,断言没有任何 -0 被交给驱动;它与引擎的落盘细节无关,
 * 才杀得死 M22。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-211-livingworld-store.test.ts`
 */
import { eq, mulberry32, ok, report, test } from '../shared/testing/harness.ts';
import { createRequire } from 'node:module';
import { betterSqlite3Connection, nodeSqliteConnection, type SqlConnection } from '../server/src/db/driver.sqlite.ts';
import { createMemoryLivingWorldStore } from '../server/src/db/livingworld_memory_store.ts';
import { createSqliteLivingWorldStore } from '../server/src/db/livingworld_sqlite_store.ts';
import type {
  ChronicleRow, LivingWorldStore, NpcGenealogyRow, NpcRelationRow, NpcRow, NpcStage,
  QuestEscrowRow, QuestRow,
} from '../server/src/npc/livingworld_types.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const nodeSqlite = process.getBuiltinModule('node:sqlite') as unknown as {
  DatabaseSync: new (path: string) => Parameters<typeof nodeSqliteConnection>[0];
};

export function openMemoryConn(): SqlConnection {
  return nodeSqliteConnection(new nodeSqlite.DatabaseSync(':memory:'));
}

/** `better-sqlite3` 是 optionalDependency:装了就把同一套断言再对它跑一遍(两个驱动的报错文案、`changes`、RETURNING 的行为各有差异)。 */
const BetterSqlite3 = ((): (new (path: string) => unknown) | null => {
  try {
    return createRequire(import.meta.url)('better-sqlite3') as new (path: string) => unknown;
  } catch {
    return null;
  }
})();

export function openBetterConn(): SqlConnection {
  if (BetterSqlite3 === null) throw new Error('better-sqlite3 不可用');
  return betterSqlite3Connection(new BetterSqlite3(':memory:') as Parameters<typeof betterSqlite3Connection>[0]);
}

const STORES: Record<string, () => LivingWorldStore> = {
  memory: () => createMemoryLivingWorldStore(),
  sqlite: () => createSqliteLivingWorldStore(openMemoryConn()),
  ...(BetterSqlite3 === null ? {} : { better: () => createSqliteLivingWorldStore(openBetterConn()) }),
};

/** SQL 驱动的开库函数表:SQLite 专属判据与差分对拍按它逐个驱动各跑一遍。 */
const SQL_CONNS: Record<string, () => SqlConnection> = {
  sqlite: openMemoryConn,
  ...(BetterSqlite3 === null ? {} : { better: openBetterConn }),
};

/** 与参考实现同一个比较器:UTF-16 码元序,不用 `localeCompare`(随区域设置变)。 */
function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function npcRow(id: string, o: Partial<NpcRow> = {}): NpcRow {
  return {
    npcId: id, roomId: 'r1', name: `居民-${id}`, stage: 'ADULT', level: 3, xp: 120,
    classes: { SWORDSMAN: 40, MAGE: 10 }, traits: ['慷慨', '精明'], parents: [], homeRoomId: null,
    state: { need: { hunger: 0.5, rest: 0.25 }, act: 'idle', path: [1, 2, 3] }, ...o,
  };
}

export function questRow(id: string, o: Partial<QuestRow> = {}): QuestRow {
  return {
    questId: id, roomId: 'r1', sourceType: 'NPC_DYNAMIC', category: 'GATHER_DELIVER',
    issuerNpcId: 'n1', issuerLevel: 7, minPlayerLevel: 2, difficultyValue: 120, rewardValue: 90,
    maxRewardTier: 2, status: 'POSTED',
    objectives: [{ type: 'DELIVER_ITEM', itemId: 11, count: 5 }, { type: 'REACH_REGION', regionId: '北境·雪线' }],
    rewards: {
      gold: 30, items: [{ itemId: 3, count: 2 }], xp: 15, affinity: 4,
      grants: [{ kind: 'RECIPE', id: 'r_bread', tier: 1 }],
    },
    acceptedBy: null, progress: { '0': 2 }, expiresAt: 1_700_000_000_000, ...o,
  };
}

export function escrowRow(id: string, questId: string, npcId: string, o: Partial<QuestEscrowRow> = {}): QuestEscrowRow {
  return { escrowId: id, questId, npcId, items: [{ itemId: 3, count: 2 }], gold: 30, lockedAt: 1000, ...o };
}

export function chronicleRow(id: string, roomId: string, createdAt: number, o: Partial<ChronicleRow> = {}): ChronicleRow {
  return { eventId: id, roomId, era: '第一纪元', summary: `事件 ${id} 🌟`, actors: ['n1', 'u:alice'], createdAt, ...o };
}

export function genealogyRow(id: string, roomId: string, archivedAt: number, o: Partial<NpcGenealogyRow> = {}): NpcGenealogyRow {
  return {
    npcId: id, roomId, name: `故人-${id}`, level: 9, classes: { ALCHEMIST: 77 }, parents: ['p1'],
    children: ['c1', 'c2'], bequest: [{ itemId: 5, count: 1 }], archivedAt, epitaph: '一生炼药,安然终老', ...o,
  };
}

export function relationRow(npcId: string, targetId: string, o: Partial<NpcRelationRow> = {}): NpcRelationRow {
  return { npcId, targetId, targetType: 'PLAYER', affinity: 12, trust: 3, memorySummary: '帮过忙', ...o };
}

/** 断言 `fn` 抛出的 `Error.message` 恰为 `code`(不许把底层异常原样漏出去)。 */
export function throwsCode(fn: () => unknown, code: string, msg = ''): void {
  try {
    fn();
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    if (m === code) return;
    throw new Error(`${msg} 期望抛 ${code},实得 ${m}`.trim());
  }
  throw new Error(`${msg} 期望抛 ${code},但没有抛`.trim());
}

/** 一次性读出所有可观测状态(契约用例与差分对拍共用)。 */
export interface Pools { rooms: string[]; npcIds: string[]; targetIds: string[]; questIds: string[] }
export function snapshot(s: LivingWorldStore, p: Pools): unknown {
  const stages: NpcStage[] = ['CHILD', 'ADULT', 'RETIRED'];
  return {
    npcs: p.rooms.map((r) => s.listNpcs(r)),
    npcsByStage: p.rooms.map((r) => stages.map((st) => s.listNpcs(r, st))),
    npcById: p.npcIds.map((n) => s.getNpc(n)),
    items: p.npcIds.map((n) => s.npcItems(n)),
    rels: p.npcIds.flatMap((n) => p.targetIds.map((t) => s.getRelation(n, t))),
    quests: p.rooms.map((r) => s.listQuests(r)),
    questById: p.questIds.map((q) => s.getQuest(q)),
    escrows: p.questIds.map((q) => s.getEscrowByQuest(q)),
    chronicle: p.rooms.map((r) => s.listChronicle(r, 1_000_000)),
    genealogy: p.rooms.map((r) => s.listGenealogy(r, 1_000_000)),
    genealogyById: p.npcIds.map((n) => s.getGenealogy(n)),
  };
}

const POOLS: Pools = {
  rooms: ['r1', 'r2'],
  npcIds: ['n1', 'n2', 'n3', 'n4', 'ghost'],
  targetIds: ['n1', 'n2', 'u:alice'],
  questIds: ['q1', 'q2', 'q3'],
};

/* ═════════════════════ 契约套件 ═════════════════════ */

export function runStoreContract(label: string, makeStore: () => LivingWorldStore): void {
  const t = (name: string, fn: (s: LivingWorldStore) => void): void => {
    test(`${label} · ${name}`, () => fn(makeStore()));
  };

  t('空库:所有读都是空 / null', (s) => {
    eq(s.listNpcs('r1'), []);
    eq(s.getNpc('n1'), null);
    eq(s.npcItems('n1'), []);
    eq(s.getRelation('n1', 'n2'), null);
    eq(s.getQuest('q1'), null);
    eq(s.listQuests('r1'), []);
    eq(s.getEscrowByQuest('q1'), null);
    eq(s.listChronicle('r1', 10), []);
    eq(s.getGenealogy('n1'), null);
    eq(s.listGenealogy('r1', 10), []);
  });

  /* ── NPC ── */
  t('NPC:upsert → get 往返(含中文、emoji、嵌套 JSON)', (s) => {
    const row = npcRow('n1', { name: '阿狸🦊·Ålex', traits: ['慷慨', '🍵'], state: { deep: { a: [1, { b: null }], z: 'ü' } } });
    s.upsertNpc(row);
    eq(s.getNpc('n1'), row);
    eq(s.getNpc('nope'), null);
  });

  t('NPC:upsert 是整行替换(旧的 classes 键不会残留),homeRoomId 可为 null / 字符串', (s) => {
    s.upsertNpc(npcRow('n1', { classes: { SWORDSMAN: 1, MAGE: 2 }, homeRoomId: 'home' }));
    s.upsertNpc(npcRow('n1', { classes: { RANGER: 5 }, homeRoomId: null, level: 4 }));
    eq(s.getNpc('n1'), npcRow('n1', { classes: { RANGER: 5 }, homeRoomId: null, level: 4 }));
    eq(s.listNpcs('r1').length, 1);
  });

  t('NPC:level / xp 无硬上限(远超玩家 Lv.30 帽),安全整数边界内原样往返', (s) => {
    const big = Number.MAX_SAFE_INTEGER;
    s.upsertNpc(npcRow('n1', { level: 5000, xp: big }));
    eq(s.getNpc('n1')!.level, 5000);
    eq(s.getNpc('n1')!.xp, big);
  });

  t('NPC:listNpcs 按房间过滤、可按 stage 过滤,按 npcId 码元序(非数字序、非区域序)', (s) => {
    const ids = ['n10', 'n2', 'n1', 'b', 'B', 'a', 'A', '_x', '1', '张三', '李四', '王五'];
    ids.forEach((id, i) => s.upsertNpc(npcRow(id, { stage: i % 2 === 0 ? 'ADULT' : 'CHILD' })));
    s.upsertNpc(npcRow('other', { roomId: 'r2' }));
    const all = s.listNpcs('r1').map((r) => r.npcId);
    eq(all, [...ids].sort(cmpStr));
    const adults = s.listNpcs('r1', 'ADULT').map((r) => r.npcId);
    eq(adults, ids.filter((_, i) => i % 2 === 0).sort(cmpStr));
    eq(s.listNpcs('r1', 'RETIRED'), []);
    eq(s.listNpcs('r2').map((r) => r.npcId), ['other']);
    eq(s.listNpcs('r3'), []);
  });

  t('NPC:读出的是副本(改返回值不影响存储),写入的也是副本(改入参不影响存储)', (s) => {
    const input = npcRow('n1');
    s.upsertNpc(input);
    input.name = '被改了';
    input.traits.push('偷偷加的');
    (input.state as { need: { hunger: number } }).need.hunger = 99;
    eq(s.getNpc('n1'), npcRow('n1'));

    const got = s.getNpc('n1')!;
    got.classes.SWORDSMAN = 999;
    got.traits.push('x');
    (got.state as { need: { hunger: number } }).need.hunger = 7;
    eq(s.getNpc('n1'), npcRow('n1'));

    const list = s.listNpcs('r1');
    list[0]!.name = 'hacked';
    list[0]!.parents.push('p');
    eq(s.listNpcs('r1'), [npcRow('n1')]);
  });

  /* ── 库存 ── */
  t('库存:adjust 加 / 减 / 清零删行,返回调整后件数', (s) => {
    eq(s.adjustNpcItem('n1', 7, 5), 5);
    eq(s.adjustNpcItem('n1', 7, 3), 8);
    eq(s.adjustNpcItem('n1', 7, -2), 6);
    eq(s.npcItems('n1'), [{ itemId: 7, count: 6 }]);
    eq(s.adjustNpcItem('n1', 7, -6), 0);
    eq(s.npcItems('n1'), []);
  });

  t('库存:绝不透支 —— 不够 ⇒ INSUFFICIENT_STOCK 且不改动;不存在的物品同理', (s) => {
    s.adjustNpcItem('n1', 7, 4);
    throwsCode(() => s.adjustNpcItem('n1', 7, -5), 'INSUFFICIENT_STOCK');
    eq(s.npcItems('n1'), [{ itemId: 7, count: 4 }]);
    throwsCode(() => s.adjustNpcItem('n1', 8, -1), 'INSUFFICIENT_STOCK');
    throwsCode(() => s.adjustNpcItem('nobody', 7, -1), 'INSUFFICIENT_STOCK');
    eq(s.npcItems('n1'), [{ itemId: 7, count: 4 }]);
    eq(s.npcItems('nobody'), []);
    eq(s.adjustNpcItem('n1', 7, -4), 0);
  });

  t('库存:delta 必须是非零整数,否则 BAD_DELTA 且不改动', (s) => {
    s.adjustNpcItem('n1', 7, 4);
    for (const bad of [0, 1.5, -0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      throwsCode(() => s.adjustNpcItem('n1', 7, bad), 'BAD_DELTA', `delta=${bad}`);
    }
    eq(s.npcItems('n1'), [{ itemId: 7, count: 4 }]);
  });

  t('库存:npcItems 按 itemId 数值升序(10 排在 2 后面),各 NPC 互不串', (s) => {
    for (const id of [33, 10, 2, 100, 1]) s.adjustNpcItem('n1', id, id + 1);
    s.adjustNpcItem('n2', 5, 9);
    eq(s.npcItems('n1'), [1, 2, 10, 33, 100].map((id) => ({ itemId: id, count: id + 1 })));
    eq(s.npcItems('n2'), [{ itemId: 5, count: 9 }]);
  });

  t('库存:库存行不要求 NPC 行存在(开局物资可先于 NPC 落库)', (s) => {
    s.adjustNpcItem('ghost', 1, 3);
    eq(s.getNpc('ghost'), null);
    eq(s.npcItems('ghost'), [{ itemId: 1, count: 3 }]);
  });

  t('库存:npcItems 返回的是副本', (s) => {
    s.adjustNpcItem('n1', 7, 4);
    const got = s.npcItems('n1');
    got[0]!.count = 999;
    got.push({ itemId: 1, count: 1 });
    eq(s.npcItems('n1'), [{ itemId: 7, count: 4 }]);
  });

  /* ── 关系 ── */
  t('关系:upsert / get / 整行替换 / 未命中 null;(npcId,targetId) 是复合键', (s) => {
    s.upsertRelation(relationRow('n1', 'u:alice'));
    s.upsertRelation(relationRow('n1', 'n2', { targetType: 'NPC', affinity: -4, trust: 0.5, memorySummary: '曾借剑不还' }));
    eq(s.getRelation('n1', 'u:alice'), relationRow('n1', 'u:alice'));
    eq(s.getRelation('n1', 'n2')!.affinity, -4);
    eq(s.getRelation('n1', 'n2')!.trust, 0.5);
    s.upsertRelation(relationRow('n1', 'u:alice', { affinity: 99, memorySummary: '' }));
    eq(s.getRelation('n1', 'u:alice'), relationRow('n1', 'u:alice', { affinity: 99, memorySummary: '' }));
    eq(s.getRelation('u:alice', 'n1'), null);
    s.upsertRelation(relationRow('a', 'b|c'));
    eq(s.getRelation('a|b', 'c'), null);
    eq(s.getRelation('a', 'b|c')!.targetId, 'b|c');
  });

  /* ── 任务 ── */
  t('任务:upsert → get 往返(目标 / 报酬 / 进度 JSON,null 与数值的 expiresAt)', (s) => {
    const q = questRow('q1');
    s.upsertQuest(q);
    eq(s.getQuest('q1'), q);
    s.upsertQuest(questRow('q2', { expiresAt: null, issuerNpcId: null, sourceType: 'SCRIPTED_STORY', status: 'ACCEPTED', acceptedBy: 'u:alice', progress: {} }));
    eq(s.getQuest('q2'), questRow('q2', { expiresAt: null, issuerNpcId: null, sourceType: 'SCRIPTED_STORY', status: 'ACCEPTED', acceptedBy: 'u:alice', progress: {} }));
    eq(s.getQuest('nope'), null);
    s.upsertQuest(questRow('q1', { status: 'SETTLED', rewards: { gold: 0, items: [], xp: 0, affinity: 0, grants: [] } }));
    eq(s.getQuest('q1')!.status, 'SETTLED');
    eq(s.getQuest('q1')!.rewards.items, []);
  });

  t('任务:listQuests 按房间 / 状态过滤,按 questId 码元序', (s) => {
    const ids = ['q10', 'q2', 'q1', 'Q9'];
    ids.forEach((id, i) => s.upsertQuest(questRow(id, { status: i % 2 === 0 ? 'POSTED' : 'SETTLED' })));
    s.upsertQuest(questRow('qq', { roomId: 'r2' }));
    eq(s.listQuests('r1').map((q) => q.questId), [...ids].sort(cmpStr));
    eq(s.listQuests('r1', 'POSTED').map((q) => q.questId), ids.filter((_, i) => i % 2 === 0).sort(cmpStr));
    eq(s.listQuests('r1', 'EXPIRED'), []);
    eq(s.listQuests('r2').map((q) => q.questId), ['qq']);
  });

  t('任务:读出是副本、写入也是副本', (s) => {
    const input = questRow('q1');
    s.upsertQuest(input);
    input.objectives.push({ type: 'BUILD_ROOM', roomKind: 'forge' });
    input.rewards.items[0]!.count = 777;
    eq(s.getQuest('q1'), questRow('q1'));
    const got = s.getQuest('q1')!;
    got.progress['0'] = 100;
    got.rewards.grants.length = 0;
    const list = s.listQuests('r1');
    list[0]!.objectives.length = 0;
    eq(s.getQuest('q1'), questRow('q1'));
  });

  /* ── 托管 ── */
  t('托管:put / getByQuest / delete,删后可重新托管', (s) => {
    const e = escrowRow('e1', 'q1', 'n1');
    s.putEscrow(e);
    eq(s.getEscrowByQuest('q1'), e);
    eq(s.getEscrowByQuest('q2'), null);
    s.deleteEscrow('e1');
    eq(s.getEscrowByQuest('q1'), null);
    s.putEscrow(escrowRow('e1', 'q1', 'n1', { gold: 5 }));
    eq(s.getEscrowByQuest('q1')!.gold, 5);
  });

  t('托管:同 escrowId 或同 questId ⇒ ESCROW_EXISTS,且原托管原样保留', (s) => {
    const e = escrowRow('e1', 'q1', 'n1');
    s.putEscrow(e);
    throwsCode(() => s.putEscrow(escrowRow('e1', 'q9', 'n2')), 'ESCROW_EXISTS', '同 escrowId');
    throwsCode(() => s.putEscrow(escrowRow('e9', 'q1', 'n2')), 'ESCROW_EXISTS', '同 questId');
    throwsCode(() => s.putEscrow(e), 'ESCROW_EXISTS', '完全重复');
    eq(s.getEscrowByQuest('q1'), e);
    eq(s.getEscrowByQuest('q9'), null);
  });

  t('托管:删除不存在的托管 ⇒ ESCROW_NOT_FOUND(重复释放必须被抓住)', (s) => {
    throwsCode(() => s.deleteEscrow('nope'), 'ESCROW_NOT_FOUND');
    s.putEscrow(escrowRow('e1', 'q1', 'n1'));
    s.deleteEscrow('e1');
    throwsCode(() => s.deleteEscrow('e1'), 'ESCROW_NOT_FOUND', '重复释放');
  });

  t('托管:读出是副本、写入也是副本', (s) => {
    const input = escrowRow('e1', 'q1', 'n1');
    s.putEscrow(input);
    input.items[0]!.count = 123;
    eq(s.getEscrowByQuest('q1'), escrowRow('e1', 'q1', 'n1'));
    const got = s.getEscrowByQuest('q1')!;
    got.items.push({ itemId: 1, count: 1 });
    eq(s.getEscrowByQuest('q1'), escrowRow('e1', 'q1', 'n1'));
  });

  /* ── 史册 ── */
  t('史册:append → list 最新在前(createdAt 降序,再 eventId 降序),按房间过滤', (s) => {
    s.appendChronicle(chronicleRow('e1', 'r1', 100));
    s.appendChronicle(chronicleRow('e3', 'r1', 300));
    s.appendChronicle(chronicleRow('e2', 'r1', 200));
    s.appendChronicle(chronicleRow('a', 'r1', 200));
    s.appendChronicle(chronicleRow('b', 'r1', 200));
    s.appendChronicle(chronicleRow('x', 'r2', 999));
    eq(s.listChronicle('r1', 10).map((r) => r.eventId), ['e3', 'e2', 'b', 'a', 'e1']);
    eq(s.listChronicle('r2', 10).map((r) => r.eventId), ['x']);
    eq(s.listChronicle('r3', 10), []);
  });

  t('史册:同 eventId ⇒ CHRONICLE_EXISTS,且原行不被覆盖', (s) => {
    s.appendChronicle(chronicleRow('e1', 'r1', 100));
    throwsCode(() => s.appendChronicle(chronicleRow('e1', 'r2', 555, { summary: '覆盖者' })), 'CHRONICLE_EXISTS');
    eq(s.listChronicle('r1', 10), [chronicleRow('e1', 'r1', 100)]);
    eq(s.listChronicle('r2', 10), []);
  });

  t('史册:limit 取整 / 夹紧(0、负数、NaN ⇒ 空;小数向零取整;超大 ⇒ 全部)', (s) => {
    for (let i = 0; i < 5; i += 1) s.appendChronicle(chronicleRow(`e${i}`, 'r1', i));
    eq(s.listChronicle('r1', 2).map((r) => r.eventId), ['e4', 'e3']);
    eq(s.listChronicle('r1', 2.9).map((r) => r.eventId), ['e4', 'e3']);
    eq(s.listChronicle('r1', 0), []);
    eq(s.listChronicle('r1', -3), []);
    eq(s.listChronicle('r1', Number.NaN), []);
    eq(s.listChronicle('r1', 0.9), []);
    eq(s.listChronicle('r1', 1000).length, 5);
    eq(s.listChronicle('r1', Number.POSITIVE_INFINITY).length, 5);
  });

  t('史册:读出是副本', (s) => {
    s.appendChronicle(chronicleRow('e1', 'r1', 100));
    const got = s.listChronicle('r1', 5);
    got[0]!.actors.push('x');
    got[0]!.summary = 'hacked';
    eq(s.listChronicle('r1', 5), [chronicleRow('e1', 'r1', 100)]);
  });

  /* ── 冷归档 ── */
  t('归档:成功路径 —— 写入归档行、删 npcs 行、关系行保留', (s) => {
    s.upsertNpc(npcRow('n1'));
    s.upsertRelation(relationRow('n2', 'n1', { targetType: 'NPC' }));
    s.upsertRelation(relationRow('n1', 'u:alice'));
    const g = genealogyRow('n1', 'r1', 5000);
    s.archiveNpc(g);
    eq(s.getNpc('n1'), null);
    eq(s.listNpcs('r1'), []);
    eq(s.getGenealogy('n1'), g);
    eq(s.listGenealogy('r1', 10), [g]);
    /* 再归档一次:npcs 里已经没有它了,但必须先报 ALREADY_ARCHIVED 而不是 NPC_NOT_FOUND(检查顺序的第一档) */
    throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 6000)), 'ALREADY_ARCHIVED');
    eq(s.getGenealogy('n1'), g);
    eq(s.getRelation('n2', 'n1')!.memorySummary, '帮过忙');
    eq(s.getRelation('n1', 'u:alice')!.affinity, 12);
  });

  t('归档:拒绝条件的检查顺序 = ALREADY_ARCHIVED → NPC_NOT_FOUND → INVENTORY_NOT_EMPTY → ESCROW_OUTSTANDING', (s) => {
    /* 一个既不在 npcs、又有库存、又有托管的 ghost:先报 NPC_NOT_FOUND(而不是库存 / 托管) */
    s.adjustNpcItem('ghost', 1, 2);
    s.putEscrow(escrowRow('eg', 'qg', 'ghost'));
    throwsCode(() => s.archiveNpc(genealogyRow('ghost', 'r1', 1)), 'NPC_NOT_FOUND');

    /* 既有库存又有托管的真 NPC:先报 INVENTORY_NOT_EMPTY;转走库存后报 ESCROW_OUTSTANDING;放行托管后成功 */
    s.upsertNpc(npcRow('n1'));
    s.adjustNpcItem('n1', 9, 3);
    s.putEscrow(escrowRow('e1', 'q1', 'n1'));
    throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 2)), 'INVENTORY_NOT_EMPTY');
    s.adjustNpcItem('n1', 9, -3);
    throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 2)), 'ESCROW_OUTSTANDING');
    eq(s.getNpc('n1'), npcRow('n1'));
    eq(s.getGenealogy('n1'), null);
    s.deleteEscrow('e1');
    s.archiveNpc(genealogyRow('n1', 'r1', 2));
    eq(s.getNpc('n1'), null);

    /* 已归档:即便同 id 又被 upsert 回来、还带库存与托管,也先报 ALREADY_ARCHIVED */
    s.upsertNpc(npcRow('n1'));
    s.adjustNpcItem('n1', 9, 1);
    s.putEscrow(escrowRow('e2', 'q2', 'n1'));
    throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 3)), 'ALREADY_ARCHIVED');
    eq(s.getGenealogy('n1'), genealogyRow('n1', 'r1', 2));
    eq(s.getNpc('n1'), npcRow('n1'));
  });

  t('归档:拒绝后不留半截状态(NPC 仍在、无归档行、库存与托管不变)', (s) => {
    s.upsertNpc(npcRow('n1'));
    s.adjustNpcItem('n1', 9, 3);
    const before = snapshot(s, POOLS);
    throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 1)), 'INVENTORY_NOT_EMPTY');
    eq(snapshot(s, POOLS), before);
  });

  t('归档:别人的库存 / 别人的托管不挡路;库存减到 0 也不挡路', (s) => {
    s.upsertNpc(npcRow('n1'));
    s.upsertNpc(npcRow('n2'));
    s.adjustNpcItem('n2', 1, 5);
    s.putEscrow(escrowRow('e2', 'q2', 'n2'));
    s.adjustNpcItem('n1', 4, 2);
    s.adjustNpcItem('n1', 4, -2);
    s.archiveNpc(genealogyRow('n1', 'r1', 10));
    eq(s.getNpc('n1'), null);
    eq(s.getNpc('n2'), npcRow('n2'));
    eq(s.npcItems('n2'), [{ itemId: 1, count: 5 }]);
  });

  t('归档:listGenealogy 最近归档在前(archivedAt 降序,再 npcId 降序),按房间过滤,limit 夹紧', (s) => {
    for (const [id, at] of [['a', 100], ['b', 300], ['c', 300], ['d', 200]] as const) {
      s.upsertNpc(npcRow(id));
      s.archiveNpc(genealogyRow(id, 'r1', at));
    }
    s.upsertNpc(npcRow('z', { roomId: 'r2' }));
    s.archiveNpc(genealogyRow('z', 'r2', 999));
    eq(s.listGenealogy('r1', 10).map((g) => g.npcId), ['c', 'b', 'd', 'a']);
    eq(s.listGenealogy('r1', 2).map((g) => g.npcId), ['c', 'b']);
    eq(s.listGenealogy('r1', 0), []);
    eq(s.listGenealogy('r1', -1), []);
    eq(s.listGenealogy('r2', 10).map((g) => g.npcId), ['z']);
    eq(s.getGenealogy('nope'), null);
  });

  t('归档:读出 / 写入都是副本', (s) => {
    s.upsertNpc(npcRow('n1'));
    const g = genealogyRow('n1', 'r1', 1);
    s.archiveNpc(g);
    g.children.push('改了');
    g.bequest[0]!.count = 99;
    eq(s.getGenealogy('n1'), genealogyRow('n1', 'r1', 1));
    const got = s.getGenealogy('n1')!;
    got.classes.ALCHEMIST = 1;
    got.parents.length = 0;
    const list = s.listGenealogy('r1', 5);
    list[0]!.epitaph = 'hacked';
    eq(s.getGenealogy('n1'), genealogyRow('n1', 'r1', 1));
  });

  /* ── atomic ── */
  t('atomic:返回回调的值,提交后可见,回调内能读到自己尚未提交的写', (s) => {
    const r = s.atomic(() => {
      s.upsertNpc(npcRow('n1'));
      ok(s.getNpc('n1') !== null, '回调内应读到自己的写');
      return 42;
    });
    eq(r, 42);
    eq(s.getNpc('n1'), npcRow('n1'));
  });

  t('atomic:回调抛错 ⇒ 多表一起回滚,原错误原样重抛(同一个对象)', (s) => {
    s.upsertNpc(npcRow('n1'));
    s.upsertNpc(npcRow('n2'));
    s.adjustNpcItem('n1', 3, 5);
    s.putEscrow(escrowRow('e0', 'q0', 'n1'));
    const before = snapshot(s, POOLS);
    const boom = new Error('boom');
    let caught: unknown;
    try {
      s.atomic(() => {
        s.upsertNpc(npcRow('n3'));
        s.upsertNpc(npcRow('n1', { level: 99 }));
        s.adjustNpcItem('n1', 3, -5);
        s.adjustNpcItem('n2', 8, 8);
        s.upsertRelation(relationRow('n1', 'u:alice'));
        s.upsertQuest(questRow('q1'));
        s.deleteEscrow('e0');
        s.putEscrow(escrowRow('e1', 'q1', 'n2'));
        s.appendChronicle(chronicleRow('c1', 'r1', 1));
        s.archiveNpc(genealogyRow('n2', 'r1', 7)) /* n2 有库存 ⇒ 这里本身会抛;先清再归档见下 */;
      });
    } catch (e) {
      caught = e;
    }
    ok(caught instanceof Error, '应当抛出');
    eq(snapshot(s, POOLS), before);

    /* 回调自己抛 boom:验证"原样重抛" */
    caught = undefined;
    try {
      s.atomic(() => {
        s.upsertNpc(npcRow('n4'));
        s.adjustNpcItem('n2', 8, 8);
        s.adjustNpcItem('n2', 8, -8);
        s.archiveNpc(genealogyRow('n2', 'r1', 7));
        s.appendChronicle(chronicleRow('c2', 'r1', 2));
        throw boom;
      });
    } catch (e) {
      caught = e;
    }
    ok(caught === boom, '应当原样重抛同一个错误对象');
    eq(snapshot(s, POOLS), before);
    eq(s.getNpc('n2'), npcRow('n2'));
    eq(s.getGenealogy('n2'), null);
  });

  t('atomic:嵌套 ⇒ NESTED_ATOMIC;外层随之整体回滚;之后 atomic 仍可正常使用', (s) => {
    s.upsertNpc(npcRow('n1'));
    const before = snapshot(s, POOLS);
    throwsCode(() => s.atomic(() => {
      s.upsertNpc(npcRow('n2'));
      s.atomic(() => { s.upsertNpc(npcRow('n3')); });
    }), 'NESTED_ATOMIC');
    eq(snapshot(s, POOLS), before);
    eq(s.atomic(() => { s.upsertNpc(npcRow('n2')); return 'ok'; }), 'ok');
    eq(s.getNpc('n2'), npcRow('n2'));
  });

  t('atomic:回调里捕获了受控错误并继续 ⇒ 失败的操作不留痕,其余写入照常提交', (s) => {
    s.upsertNpc(npcRow('n1'));
    s.adjustNpcItem('n1', 3, 2);
    s.atomic(() => {
      s.upsertNpc(npcRow('n2'));
      throwsCode(() => s.adjustNpcItem('n1', 3, -5), 'INSUFFICIENT_STOCK');
      throwsCode(() => s.archiveNpc(genealogyRow('n1', 'r1', 1)), 'INVENTORY_NOT_EMPTY');
      s.putEscrow(escrowRow('e1', 'q1', 'n2'));
      throwsCode(() => s.putEscrow(escrowRow('e2', 'q1', 'n2')), 'ESCROW_EXISTS');
      s.appendChronicle(chronicleRow('c1', 'r1', 1));
      throwsCode(() => s.appendChronicle(chronicleRow('c1', 'r1', 2)), 'CHRONICLE_EXISTS');
    });
    eq(s.npcItems('n1'), [{ itemId: 3, count: 2 }]);
    eq(s.getNpc('n1'), npcRow('n1'));
    eq(s.getNpc('n2'), npcRow('n2'));
    eq(s.getEscrowByQuest('q1')!.escrowId, 'e1');
    eq(s.listChronicle('r1', 10).length, 1);
    eq(s.getGenealogy('n1'), null);
  });

  t('atomic:块内成功的归档 + 之后抛错 ⇒ NPC 复原、归档行消失;整行替换也复原', (s) => {
    s.upsertNpc(npcRow('n1'));
    const before = snapshot(s, POOLS);
    throwsCode(() => s.atomic(() => {
      s.upsertNpc(npcRow('n1', { level: 50, name: '被替换' }));
      s.archiveNpc(genealogyRow('n1', 'r1', 1));
      throw new Error('NESTED_ATOMIC'); /* 借同名错误码走一遍"自定义抛错" */
    }), 'NESTED_ATOMIC');
    eq(snapshot(s, POOLS), before);
    eq(s.getNpc('n1'), npcRow('n1'));
  });

  t('atomic:回滚之后立刻再开一个 atomic 并提交,不残留上一个的状态', (s) => {
    try { s.atomic(() => { s.upsertNpc(npcRow('n1')); throw new Error('x'); }); } catch { /* 预期 */ }
    s.atomic(() => { s.upsertNpc(npcRow('n2')); });
    eq(s.listNpcs('r1').map((r) => r.npcId), ['n2']);
  });

  t('排序:id 按 UTF-16 码元序 —— 增补平面字符(😀 = U+1F600)排在 U+FF5E 之前(UTF-8 字节序恰好相反)', (s) => {
    const ids = ['～', '😀', 'a'];
    const asc = ['a', '😀', '～'];
    const desc = [...asc].reverse();
    for (const id of ids) {
      s.upsertNpc(npcRow(id));
      s.upsertQuest(questRow(id));
      s.appendChronicle(chronicleRow(id, 'r1', 5));
    }
    eq(s.listNpcs('r1').map((r) => r.npcId), asc);
    eq(s.listQuests('r1').map((r) => r.questId), asc);
    eq(s.listChronicle('r1', 10).map((r) => r.eventId), desc);
    eq(s.listChronicle('r1', 2).map((r) => r.eventId), desc.slice(0, 2), 'LIMIT 切在并列时间戳中间也不许乱序');
    /* 只取 1 条:索引按 UTF-8 字节序倒扫会先给出 😀,而 UTF-16 序的第一名是 ～ —— 边界并列组必须整组重取再排 */
    eq(s.listChronicle('r1', 1).map((r) => r.eventId), desc.slice(0, 1), 'LIMIT 1 切在并列组内');
    for (const id of ids) s.archiveNpc(genealogyRow(id, 'r1', 5));
    eq(s.listGenealogy('r1', 10).map((g) => g.npcId), desc);
    eq(s.listGenealogy('r1', 2).map((g) => g.npcId), desc.slice(0, 2));
    eq(s.listGenealogy('r1', 1).map((g) => g.npcId), desc.slice(0, 1), 'LIMIT 1 切在并列组内');
  });

  t('SQL 元字符:引号 / 分号 / 百分号 / 下划线 / 反斜杠都原样往返,等值比较不被当成通配符,库表安然无恙', (s) => {
    const evil = "x'); DROP TABLE npcs; --";
    const room = "r'1\"%_\\";
    s.upsertNpc(npcRow(evil, { roomId: room, name: "O'Brien; DELETE FROM npcs;" }));
    s.adjustNpcItem(evil, 1, 2);
    s.upsertRelation(relationRow(evil, "t'1"));
    s.upsertQuest(questRow(evil, { roomId: room }));
    s.appendChronicle(chronicleRow(evil, room, 1));
    eq(s.getNpc(evil)!.name, "O'Brien; DELETE FROM npcs;");
    eq(s.listNpcs(room).map((r) => r.npcId), [evil]);
    eq(s.listNpcs('r%'), []);
    eq(s.listNpcs('r_1'), []);
    eq(s.npcItems(evil), [{ itemId: 1, count: 2 }]);
    eq(s.getRelation(evil, "t'1")!.targetId, "t'1");
    eq(s.listQuests(room).length, 1);
    eq(s.listChronicle(room, 5).length, 1);
    s.upsertNpc(npcRow('n1'));
    eq(s.getNpc('n1'), npcRow('n1'));
  });
}

/* ═════════════════════ SQLite 专属判据(参考实现没有这些概念,只能对着 SQL 层断言)═════════════════════ */

/**
 * 包住连接,记下所有绑给驱动的参数。有的判据要看的是「store 把什么交给了引擎」,而不是引擎读回什么:
 * 引擎自己会做的归一(例如落盘时把 -0 变成 +0)会把 store 一侧的缺陷遮住,只有在这条边界上才看得见。
 */
function spied(conn: SqlConnection, seen: unknown[]): SqlConnection {
  const rec = (params: readonly unknown[]): void => {
    seen.push(...params);
  };
  return {
    exec: (sql) => conn.exec(sql),
    all: (sql, params) => {
      rec(params);
      return conn.all(sql, params);
    },
    get: (sql, params) => {
      rec(params);
      return conn.get(sql, params);
    },
    run: (sql, params) => {
      rec(params);
      return conn.run(sql, params);
    },
    transaction: (fn) => conn.transaction(fn),
    close: () => conn.close(),
  };
}

function runSqliteOnly(label: string, openConn: () => SqlConnection): void {
  const sqliteFixture = (): { conn: SqlConnection; store: LivingWorldStore } => {
    const conn = openConn();
    return { conn, store: createSqliteLivingWorldStore(conn) };
  };

  test(`${label} · JSON 列键递归按字典序:同一对象不论键的插入顺序,落库字节一致`, () => {
    const { conn, store } = sqliteFixture();
    store.upsertNpc(npcRow('a', { classes: { SWORDSMAN: 1, MAGE: 2 }, state: { z: 1, a: { y: [{ d: 1, c: 2 }], b: 0 } } }));
    store.upsertNpc(npcRow('b', { classes: { MAGE: 2, SWORDSMAN: 1 }, state: { a: { b: 0, y: [{ c: 2, d: 1 }] }, z: 1 } }));
    const rows = conn.all('SELECT npc_id, classes_json, state_json FROM npcs ORDER BY npc_id', []);
    eq(rows[0]!['classes_json'], rows[1]!['classes_json']);
    eq(rows[0]!['state_json'], rows[1]!['state_json']);
    eq(rows[0]!['classes_json'], '{"MAGE":2,"SWORDSMAN":1}');
    eq(rows[0]!['state_json'], '{"a":{"b":0,"y":[{"c":2,"d":1}]},"z":1}');
  });

  test(`${label} · 写入口拒绝无法无损往返的值(NaN / undefined 进 JSON、非整数或超安全整数进整数列)⇒ 抛错且什么都不写`, () => {
    const { store } = sqliteFixture();
    throwsCode(() => store.upsertNpc(npcRow('n1', { state: { x: Number.NaN } })), 'NOT_JSON:state.x');
    throwsCode(() => store.upsertNpc(npcRow('n1', { state: { x: undefined } })), 'NOT_JSON:state.x');
    throwsCode(() => store.upsertNpc(npcRow('n1', { level: 1.5 })), 'UNSAFE_INTEGER:npcs.level');
    throwsCode(() => store.upsertNpc(npcRow('n1', { level: 2 ** 53 })), 'UNSAFE_INTEGER:npcs.level');
    throwsCode(() => store.upsertNpc(npcRow('n1', { xp: -(2 ** 53) })), 'UNSAFE_INTEGER:npcs.xp');
    throwsCode(() => store.upsertRelation(relationRow('n1', 'n2', { affinity: Number.NaN })), 'UNSAFE_NUMBER:npc_relations.affinity');
    throwsCode(() => store.upsertQuest(questRow('q1', { expiresAt: 2 ** 60 })), 'UNSAFE_INTEGER:quests.expires_at');
    throwsCode(() => store.putEscrow(escrowRow('e1', 'q1', 'n1', { gold: 1.5 })), 'UNSAFE_INTEGER:quest_escrow.gold');
    eq(store.getNpc('n1'), null);
    eq(store.getRelation('n1', 'n2'), null);
    eq(store.getQuest('q1'), null);
    eq(store.getEscrowByQuest('q1'), null);
  });

  test(`${label} · 库存累加越过 2^53-1 ⇒ COUNT_OVERFLOW 且原值不变;delta / itemId 不是安全整数 ⇒ 抛错`, () => {
    const { store } = sqliteFixture();
    eq(store.adjustNpcItem('n1', 1, Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
    throwsCode(() => store.adjustNpcItem('n1', 1, 1), 'COUNT_OVERFLOW');
    eq(store.npcItems('n1'), [{ itemId: 1, count: Number.MAX_SAFE_INTEGER }]);
    eq(store.adjustNpcItem('n1', 1, -Number.MAX_SAFE_INTEGER), 0);
    throwsCode(() => store.adjustNpcItem('n1', 1, 2 ** 53), 'BAD_DELTA');
    throwsCode(() => store.adjustNpcItem('n1', Number.NaN, 1), 'UNSAFE_INTEGER:npc_inventory.item_id');
    eq(store.npcItems('n1'), []);
  });

  test(`${label} · 文本闸:含 NUL / 孤立代理项的字符串不许写入、也不许当查询键(否则被截成另一个 id 去命中别的行);JSON 列与合法增补平面字符照常无损往返`, () => {
    const { store } = sqliteFixture();
    store.upsertNpc(npcRow('a'));
    for (const bad of ['a\u0000b', 'x\uD800y', '\uDC00', 'tail\uD83D']) {
      const tag = JSON.stringify(bad);
      throwsCode(() => store.upsertNpc(npcRow('z', { name: bad })), 'NOT_TEXT', `name=${tag}`);
      throwsCode(() => store.upsertNpc(npcRow(bad)), 'NOT_TEXT', `npcId=${tag}`);
      throwsCode(() => store.getNpc(bad), 'NOT_TEXT', `getNpc(${tag})`);
      throwsCode(() => store.listNpcs(bad), 'NOT_TEXT', `listNpcs(${tag})`);
      throwsCode(() => store.npcItems(bad), 'NOT_TEXT', `npcItems(${tag})`);
      throwsCode(() => store.adjustNpcItem(bad, 1, 1), 'NOT_TEXT', `adjust(${tag})`);
      throwsCode(() => store.appendChronicle(chronicleRow('c1', 'r1', 1, { summary: bad })), 'NOT_TEXT', `summary=${tag}`);
      throwsCode(() => store.archiveNpc(genealogyRow(bad, 'r1', 1)), 'NOT_TEXT', `archive(${tag})`);
    }
    /* 被拒之后什么都没落库;最危险的静默错误 —— 'a\0b' 被截成 'a' 去命中另一行 —— 不会发生 */
    eq(store.getNpc('a'), npcRow('a'));
    eq(store.getNpc('z'), null);
    eq(store.listChronicle('r1', 5), []);
    const fine = '😀𝒳-合法';
    store.upsertNpc(npcRow(fine, { name: fine }));
    eq(store.getNpc(fine)!.name, fine);
    const odd = { 'k\u0000': 'v\uD800', nul: 'a\u0000b' };
    store.upsertNpc(npcRow('j', { state: odd }));
    eq(store.getNpc('j')!.state, odd, 'JSON.stringify 会转义 NUL 与孤立代理项,JSON 列必须无损往返');
  });

  test(`${label} · -0 统一成 +0(不随驱动变);Date / Map / Set / 类实例进 JSON 列 ⇒ NOT_JSON,而不是静默变成 {}`, () => {
    const { store } = sqliteFixture();
    store.upsertRelation(relationRow('n1', 'n2', { affinity: -0, trust: -0 }));
    ok(Object.is(store.getRelation('n1', 'n2')!.affinity, 0), 'affinity -0 → +0');
    ok(Object.is(store.getRelation('n1', 'n2')!.trust, 0), 'trust -0 → +0');
    store.upsertNpc(npcRow('n1', { level: -0 }));
    ok(Object.is(store.getNpc('n1')!.level, 0), 'level -0 → +0');
    store.upsertNpc(npcRow('n4', { state: { x: -0 } }));
    ok(Object.is((store.getNpc('n4')!.state as { x: number }).x, 0), 'JSON 列里的 -0 经 JSON.stringify 同样读回 +0');
    class Pos { x = 1; }
    for (const [name, v] of [['Date', new Date(0)], ['Map', new Map([[1, 2]])], ['Set', new Set([1])], ['类实例', new Pos()]] as const) {
      throwsCode(() => store.upsertNpc(npcRow('n2', { state: { v } })), 'NOT_JSON:state.v', name);
    }
    eq(store.getNpc('n2'), null);
    store.upsertNpc(npcRow('n3', { state: Object.assign(Object.create(null) as Record<string, unknown>, { ok: 1 }) }));
    eq(store.getNpc('n3')!.state, { ok: 1 });
  });

  test(`${label} · -0 在写入口归一:绑给驱动的参数里没有 -0(读回判据杀不死「入口不归一」,引擎落盘时自己就把 -0 变成 +0;这条钉的是绑参本身,与引擎无关)`, () => {
    const seen: unknown[] = [];
    const store = createSqliteLivingWorldStore(spied(openConn(), seen));
    store.upsertNpc(npcRow('n1', { level: -0, xp: -0 }));
    store.upsertRelation(relationRow('n1', 'n2', { affinity: -0, trust: -0 }));
    store.upsertQuest(questRow('q1', {
      issuerLevel: -0, minPlayerLevel: -0, difficultyValue: -0, rewardValue: -0, expiresAt: -0,
    }));
    store.putEscrow(escrowRow('e1', 'q1', 'n1', { gold: -0, lockedAt: -0 }));
    store.appendChronicle(chronicleRow('c1', 'r1', -0));
    store.upsertNpc(npcRow('n9'));
    store.archiveNpc(genealogyRow('n9', 'r1', -0, { level: -0 }));
    eq(store.adjustNpcItem('n1', -0, 1), 1);
    /* 探针自己要有牙:上面这几次写入共 15 个「零」参数,都必须被记到,否则「没有 -0」只是没记到 */
    const zeros = seen.filter((p) => p === 0).length;
    ok(zeros >= 15, `探针只记到 ${zeros} 个零参数(应 >= 15)`);
    ok(!seen.some((p) => Object.is(p, -0)), '有 -0 被绑给了驱动');
  });

  test(`${label} · 稀疏数组(带洞)进 JSON 列 ⇒ NOT_JSON:路径[下标] 且什么都不写(不拒绝的话落库的是不合法 JSON,之后读这一行与整房 listNpcs 全抛 SyntaxError)`, () => {
    const { conn, store } = sqliteFixture();
    store.upsertNpc(npcRow('ok'));
    const holey = ['a', , 'c'] as unknown as string[];
    throwsCode(() => store.upsertNpc(npcRow('n1', { traits: holey })), 'NOT_JSON:traits[1]');
    throwsCode(() => store.upsertNpc(npcRow('n2', { state: { path: [1, , 3] } })), 'NOT_JSON:state.path[1]');
    throwsCode(() => store.upsertQuest(questRow('q1', { objectives: new Array(2) as unknown as QuestRow['objectives'] })), 'NOT_JSON:objectives[0]');
    eq(store.getNpc('n1'), null);
    eq(store.getNpc('n2'), null);
    eq(store.listNpcs('r1'), [npcRow('ok')], '整房读取不许被一行坏数据毒死');
    eq(conn.get('SELECT COUNT(*) AS c FROM npcs', [])!['c'], 1);
    /* 显式 undefined 元素(不是洞)同样拒绝;紧凑数组照常往返 */
    throwsCode(() => store.upsertNpc(npcRow('n3', { traits: ['a', undefined] as unknown as string[] })), 'NOT_JSON:traits[1]');
    store.upsertNpc(npcRow('n4', { traits: ['a', 'b', 'c'] }));
    eq(store.getNpc('n4')!.traits, ['a', 'b', 'c']);
  });

  /* 用触发器在 `DELETE FROM npcs` 这一步制造「归档行已经写进去、npcs 行没删掉」的半截失败 */
  const BOOM = "CREATE TRIGGER lw_boom BEFORE DELETE ON npcs WHEN OLD.npc_id = 'n1' BEGIN SELECT RAISE(ABORT, 'FUZZ_TRIGGER_BOOM'); END";

  test(`${label} · archiveNpc 在 atomic 之外中途失败 ⇒ SAVEPOINT 回滚,不留半截(归档行不残留、NPC 仍在),连接仍可用`, () => {
    const { conn, store } = sqliteFixture();
    store.upsertNpc(npcRow('n1'));
    conn.exec(BOOM);
    throwsCode(() => store.archiveNpc(genealogyRow('n1', 'r1', 1)), 'FUZZ_TRIGGER_BOOM');
    eq(store.getGenealogy('n1'), null, '归档行不许残留');
    eq(store.getNpc('n1'), npcRow('n1'), 'NPC 行不许丢');
    eq(conn.get('SELECT COUNT(*) AS c FROM npc_genealogy', [])!['c'], 0);
    conn.exec('DROP TRIGGER lw_boom');
    store.archiveNpc(genealogyRow('n1', 'r1', 1));
    eq(store.getNpc('n1'), null);
    eq(store.getGenealogy('n1'), genealogyRow('n1', 'r1', 1));
  });

  test(`${label} · archiveNpc 在 atomic 之内中途失败 ⇒ 只撤销自己(块内其它写入照常提交);错误冒出 atomic ⇒ 全部回滚`, () => {
    const { conn, store } = sqliteFixture();
    store.upsertNpc(npcRow('n1'));
    store.upsertNpc(npcRow('n2'));
    conn.exec(BOOM);
    store.atomic(() => {
      store.upsertNpc(npcRow('n3'));
      throwsCode(() => store.archiveNpc(genealogyRow('n1', 'r1', 1)), 'FUZZ_TRIGGER_BOOM');
      store.archiveNpc(genealogyRow('n2', 'r1', 2));
    });
    eq(store.getGenealogy('n1'), null, '失败那一次的归档行不许残留');
    eq(store.getNpc('n1'), npcRow('n1'));
    eq(store.getGenealogy('n2'), genealogyRow('n2', 'r1', 2));
    eq(store.getNpc('n3'), npcRow('n3'));
    const before = snapshot(store, POOLS);
    throwsCode(() => store.atomic(() => {
      store.upsertNpc(npcRow('n4'));
      store.archiveNpc(genealogyRow('n1', 'r1', 3));
    }), 'FUZZ_TRIGGER_BOOM');
    eq(snapshot(store, POOLS), before);
  });
}

/* ═════════════════════ 差分对拍:同一条随机操作序列喂给两个实现,逐步比较 ═════════════════════ */

const FZ = {
  rooms: ['r1', 'r2'],
  npcs: ['n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7', 'n8', 'n9', 'n10', 'n11', 'n12', 'ghost'],
  targets: ['n1', 'n2', 'u:alice'],
  quests: ['q1', 'q2', 'q3', 'q4', 'q5', 'q6'],
  escrows: ['e1', 'e2', 'e3', 'e4', 'e5', 'e6'],
  events: Array.from({ length: 24 }, (_, i) => `c${i}`),
  items: [1, 2, 3, 10, 100],
  stages: ['CHILD', 'ADULT', 'RETIRED'],
  statuses: ['PROPOSED', 'POSTED', 'ACCEPTED', 'READY_TO_TURN_IN', 'SETTLED', 'EXPIRED', 'CANCELLED'],
  limits: [0, 1, 2, 3, 5, 2.5, -1, Number.NaN, 1e9, Number.POSITIVE_INFINITY],
} as const;

const FUZZ_POOLS: Pools = {
  rooms: [...FZ.rooms], npcIds: [...FZ.npcs], targetIds: [...FZ.targets], questIds: [...FZ.quests],
};

type LeafOp =
  | { k: 'upsertNpc'; row: NpcRow }
  | { k: 'adjust'; npcId: string; itemId: number; delta: number }
  | { k: 'upsertRelation'; row: NpcRelationRow }
  | { k: 'upsertQuest'; row: QuestRow }
  | { k: 'putEscrow'; row: QuestEscrowRow }
  | { k: 'deleteEscrow'; escrowId: string }
  | { k: 'appendChronicle'; row: ChronicleRow }
  | { k: 'archive'; row: NpcGenealogyRow }
  /* 先把库存转空(full=true 时再放行它名下的托管)再归档:让成功路径和 ESCROW_OUTSTANDING 都够得着 */
  | { k: 'retire'; row: NpcGenealogyRow; full: boolean }
  | { k: 'nested' }
  /* 现造一个「在册、库存空、名下挂着托管」的新 NPC 再去归档它:拒绝理由只可能是 ESCROW_OUTSTANDING。
     随机选 id 的话,归档行永不删除、id 池很快被归档殆尽,这个错误码在长序列里几乎碰不到 */
  | { k: 'escrowTrap'; id: string; room: string; at: number }
  | { k: 'getNpc'; id: string }
  | { k: 'listNpcs'; room: string; stage: NpcStage | undefined }
  | { k: 'npcItems'; id: string }
  | { k: 'getRel'; a: string; b: string }
  | { k: 'getQuest'; id: string }
  | { k: 'listQuests'; room: string; status: QuestRow['status'] | undefined }
  | { k: 'getEscrow'; q: string }
  | { k: 'listChron'; room: string; limit: number }
  | { k: 'getGen'; id: string }
  | { k: 'listGen'; room: string; limit: number };

interface AtomicOp { k: 'atomic'; ops: LeafOp[]; catchEach: boolean; throwAfter: boolean }
type Op = LeafOp | AtomicOp;

interface Outcome { ok?: unknown; err?: string; trace?: Outcome[] }

const pick = <T,>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]!;
const rint = (rng: () => number, n: number): number => Math.floor(rng() * n);

function shuffle<T>(rng: () => number, xs: T[]): void {
  for (let i = xs.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [xs[i], xs[j]] = [xs[j]!, xs[i]!];
  }
}

function genNpc(rng: () => number): NpcRow {
  const classes: NpcRow['classes'] = {};
  if (rng() < 0.6) classes.SWORDSMAN = rint(rng, 100);
  if (rng() < 0.4) classes.MAGE = rint(rng, 100);
  if (rng() < 0.3) classes.RANGER = rint(rng, 100);
  /* 键的插入顺序随机:SQLite 一侧按字典序落库,深比较不看键序,但读出必须仍是同一个对象 */
  const entries: [string, unknown][] = [
    ['need', { hunger: rng(), rest: rng() }],
    ['act', pick(rng, ['idle', 'walk', '采集🌾'])],
    ['path', Array.from({ length: rint(rng, 4) }, () => rint(rng, 50))],
  ];
  shuffle(rng, entries);
  return npcRow(pick(rng, FZ.npcs), {
    roomId: pick(rng, FZ.rooms), name: pick(rng, ['阿狸🦊', 'Bob', "O'Brien", '']),
    stage: pick(rng, FZ.stages), level: rint(rng, 200), xp: rint(rng, 1_000_000), classes,
    traits: rng() < 0.5 ? ['慷慨'] : [], parents: rng() < 0.3 ? ['n1', 'n2'] : [],
    homeRoomId: rng() < 0.5 ? null : pick(rng, FZ.rooms), state: Object.fromEntries(entries),
  });
}

function genQuest(rng: () => number): QuestRow {
  return questRow(pick(rng, FZ.quests), {
    roomId: pick(rng, FZ.rooms), status: pick(rng, FZ.statuses),
    issuerNpcId: rng() < 0.2 ? null : pick(rng, FZ.npcs),
    issuerLevel: rint(rng, 100), minPlayerLevel: rint(rng, 30),
    difficultyValue: rint(rng, 4000) / 8, rewardValue: rint(rng, 4000) / 8,
    acceptedBy: rng() < 0.5 ? null : 'u:alice', expiresAt: rng() < 0.4 ? null : rint(rng, 1_000_000) * 1000,
    progress: rng() < 0.5 ? {} : { '1': rint(rng, 9), '0': rint(rng, 9) },
  });
}

function genDelta(rng: () => number): number {
  const r = rng();
  if (r < 0.03) return 0;
  if (r < 0.05) return 1.5;
  if (r < 0.06) return Number.NaN;
  const mag = 1 + rint(rng, 6);
  return r < 0.55 ? mag : -mag;
}

function genLeaf(rng: () => number): LeafOp {
  const r = rng();
  const room = pick(rng, FZ.rooms);
  const npc = pick(rng, FZ.npcs);
  const gen = (id: string): NpcGenealogyRow => genealogyRow(id, room, rint(rng, 6), { epitaph: pick(rng, ['安然终老', '', '战死🗡️']) });
  if (r < 0.12) return { k: 'upsertNpc', row: genNpc(rng) };
  if (r < 0.32) return { k: 'adjust', npcId: npc, itemId: pick(rng, FZ.items), delta: genDelta(rng) };
  if (r < 0.37) {
    return {
      k: 'upsertRelation',
      row: relationRow(npc, pick(rng, FZ.targets), {
        targetType: rng() < 0.5 ? 'PLAYER' : 'NPC', affinity: rint(rng, 200) - 100, trust: rint(rng, 100) / 10,
        memorySummary: pick(rng, ['', '帮过忙', "it's"]),
      }),
    };
  }
  if (r < 0.44) return { k: 'upsertQuest', row: genQuest(rng) };
  if (r < 0.52) {
    return {
      k: 'putEscrow',
      row: escrowRow(pick(rng, FZ.escrows), pick(rng, FZ.quests), npc, {
        gold: rint(rng, 100), items: rng() < 0.5 ? [{ itemId: 3, count: 2 }] : [], lockedAt: rint(rng, 1000),
      }),
    };
  }
  if (r < 0.57) return { k: 'deleteEscrow', escrowId: pick(rng, FZ.escrows) };
  if (r < 0.65) {
    return {
      k: 'appendChronicle',
      row: chronicleRow(pick(rng, FZ.events), room, rint(rng, 6), { summary: pick(rng, ['x', '史诗🌟']) }),
    };
  }
  if (r < 0.70) return { k: 'archive', row: gen(npc) };
  if (r < 0.75) return { k: 'retire', row: gen(npc), full: rng() < 0.6 };
  if (r < 0.77) return { k: 'nested' };
  if (r < 0.80) return { k: 'escrowTrap', id: `trap${rint(rng, 1_000_000_000)}`, room, at: rint(rng, 6) };
  const s = rng();
  if (s < 0.1) return { k: 'getNpc', id: npc };
  if (s < 0.2) return { k: 'listNpcs', room, stage: rng() < 0.5 ? undefined : pick(rng, FZ.stages) };
  if (s < 0.4) return { k: 'npcItems', id: npc };
  if (s < 0.5) return { k: 'getRel', a: npc, b: pick(rng, FZ.targets) };
  if (s < 0.6) return { k: 'getQuest', id: pick(rng, FZ.quests) };
  if (s < 0.7) return { k: 'listQuests', room, status: rng() < 0.5 ? undefined : pick(rng, FZ.statuses) };
  if (s < 0.75) return { k: 'getEscrow', q: pick(rng, FZ.quests) };
  if (s < 0.85) return { k: 'listChron', room, limit: pick(rng, FZ.limits) };
  if (s < 0.9) return { k: 'getGen', id: npc };
  return { k: 'listGen', room, limit: pick(rng, FZ.limits) };
}

function genOp(rng: () => number): Op {
  if (rng() >= 0.1) return genLeaf(rng);
  return {
    k: 'atomic', ops: Array.from({ length: 1 + rint(rng, 6) }, () => genLeaf(rng)),
    catchEach: rng() < 0.5, throwAfter: rng() < 0.3,
  };
}

function execLeaf(s: LivingWorldStore, op: LeafOp): unknown {
  switch (op.k) {
    case 'upsertNpc': s.upsertNpc(op.row); return null;
    case 'adjust': return s.adjustNpcItem(op.npcId, op.itemId, op.delta);
    case 'upsertRelation': s.upsertRelation(op.row); return null;
    case 'upsertQuest': s.upsertQuest(op.row); return null;
    case 'putEscrow': s.putEscrow(op.row); return null;
    case 'deleteEscrow': s.deleteEscrow(op.escrowId); return null;
    case 'appendChronicle': s.appendChronicle(op.row); return null;
    case 'archive': s.archiveNpc(op.row); return null;
    case 'retire': {
      const id = op.row.npcId;
      for (const it of s.npcItems(id)) s.adjustNpcItem(id, it.itemId, -it.count);
      if (op.full) {
        for (const q of FZ.quests) {
          const e = s.getEscrowByQuest(q);
          if (e !== null && e.npcId === id) s.deleteEscrow(e.escrowId);
        }
      }
      s.archiveNpc(op.row);
      return null;
    }
    case 'nested': return s.atomic(() => 1);
    case 'escrowTrap': {
      s.upsertNpc(npcRow(op.id, { roomId: op.room }));
      s.putEscrow(escrowRow(`et_${op.id}`, `qt_${op.id}`, op.id));
      let first = 'no-throw';
      try {
        s.archiveNpc(genealogyRow(op.id, op.room, op.at));
      } catch (e) {
        first = msgOf(e);
      }
      /* 放行托管后同一个 NPC 必须能成功归档:证明刚才的拒绝没有留下半截状态 */
      s.deleteEscrow(`et_${op.id}`);
      s.archiveNpc(genealogyRow(op.id, op.room, op.at));
      return first;
    }
    case 'getNpc': return s.getNpc(op.id);
    case 'listNpcs': return s.listNpcs(op.room, op.stage);
    case 'npcItems': return s.npcItems(op.id);
    case 'getRel': return s.getRelation(op.a, op.b);
    case 'getQuest': return s.getQuest(op.id);
    case 'listQuests': return s.listQuests(op.room, op.status);
    case 'getEscrow': return s.getEscrowByQuest(op.q);
    case 'listChron': return s.listChronicle(op.room, op.limit);
    case 'getGen': return s.getGenealogy(op.id);
    case 'listGen': return s.listGenealogy(op.room, op.limit);
  }
}

const msgOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function execOp(s: LivingWorldStore, op: Op): Outcome {
  if (op.k !== 'atomic') {
    try {
      return { ok: execLeaf(s, op) };
    } catch (e) {
      return { err: msgOf(e) };
    }
  }
  const trace: Outcome[] = [];
  try {
    const v = s.atomic(() => {
      for (const sub of op.ops) {
        /* catchEach:块内吞掉受控错误继续写(失败的那条必须不留痕);否则第一个错误冒出去触发整块回滚 */
        if (op.catchEach) trace.push(execOp(s, sub));
        else trace.push({ ok: execLeaf(s, sub) });
      }
      if (op.throwAfter) throw new Error('FUZZ_BOOM');
      return trace.length;
    });
    return { ok: v, trace };
  } catch (e) {
    return { err: msgOf(e), trace };
  }
}

const REQUIRED_CODES = [
  'INSUFFICIENT_STOCK', 'BAD_DELTA', 'ESCROW_EXISTS', 'ESCROW_NOT_FOUND', 'CHRONICLE_EXISTS',
  'NPC_NOT_FOUND', 'ALREADY_ARCHIVED', 'INVENTORY_NOT_EMPTY', 'ESCROW_OUTSTANDING', 'NESTED_ATOMIC',
];

interface FuzzStats { codes: Map<string, number>; rollbacks: number; archived: number; atomics: number }

function tally(op: Op, o: Outcome, st: FuzzStats): void {
  if (o.err !== undefined) st.codes.set(o.err, (st.codes.get(o.err) ?? 0) + 1);
  if (op.k === 'atomic') {
    st.atomics += 1;
    if (o.err !== undefined) st.rollbacks += 1;
    op.ops.forEach((sub, i) => { const t = o.trace?.[i]; if (t !== undefined) tally(sub, t, st); });
  } else if (op.k === 'escrowTrap') {
    if (typeof o.ok === 'string') st.codes.set(o.ok, (st.codes.get(o.ok) ?? 0) + 1);
    if (o.err === undefined) st.archived += 1;
  } else if ((op.k === 'archive' || op.k === 'retire') && o.err === undefined) {
    st.archived += 1;
  }
}

export function runDifferential(label: string, openConn: () => SqlConnection, seed: number, steps: number): void {
  test(`${label} · 差分对拍 seed=${seed}:${steps} 步随机操作逐步比较返回值 / 错误码,每 100 步比较全量快照`, () => {
    const rng = mulberry32(seed);
    const mem = createMemoryLivingWorldStore();
    const sql = createSqliteLivingWorldStore(openConn());
    const st: FuzzStats = { codes: new Map(), rollbacks: 0, archived: 0, atomics: 0 };
    for (let i = 0; i < steps; i += 1) {
      const op = genOp(rng);
      const a = execOp(mem, op);
      const b = execOp(sql, op);
      try {
        eq(b, a);
      } catch (e) {
        throw new Error(`第 ${i} 步返回值分叉:${msgOf(e)}\n  op=${JSON.stringify(op).slice(0, 500)}\n  mem=${JSON.stringify(a).slice(0, 300)}\n  sql=${JSON.stringify(b).slice(0, 300)}`);
      }
      tally(op, a, st);
      if ((i + 1) % 100 === 0) {
        try {
          eq(snapshot(sql, FUZZ_POOLS), snapshot(mem, FUZZ_POOLS));
        } catch (e) {
          throw new Error(`第 ${i} 步后全量快照分叉:${msgOf(e)}`);
        }
      }
    }
    eq(snapshot(sql, FUZZ_POOLS), snapshot(mem, FUZZ_POOLS), '末态快照');
    /* 生成器本身要有牙:每个错误码、回滚、成功归档都必须真的被打到,否则「全一致」只是没测到 */
    for (const code of REQUIRED_CODES) {
      ok((st.codes.get(code) ?? 0) >= 3, `生成器没有打到错误码 ${code}(${st.codes.get(code) ?? 0} 次)`);
    }
    ok(st.rollbacks >= 20, `atomic 回滚只发生 ${st.rollbacks} 次`);
    ok(st.archived >= 5, `成功归档只有 ${st.archived} 次`);
    console.log(`  [差分 ${label} seed=${seed}] ${steps} 步 / atomic ${st.atomics}(回滚 ${st.rollbacks})/ 成功归档 ${st.archived} / 错误码命中 ${
      REQUIRED_CODES.map((c) => `${c}=${st.codes.get(c) ?? 0}`).join(' ')}`);
  });
}

const only = process.env['LW_STORES'] ?? '';
for (const [label, make] of Object.entries(STORES)) {
  if (only !== '' && only !== label) continue;
  runStoreContract(label, make);
}
for (const [label, openConn] of Object.entries(SQL_CONNS)) {
  if (only !== '' && only !== label) continue;
  runSqliteOnly(label, openConn);
  runDifferential(label, openConn, 0xC0FFEE, 3000);
  runDifferential(label, openConn, 20261128, 3000);
}
if (BetterSqlite3 === null) console.log('  [注意] better-sqlite3 不可用,只跑了 node:sqlite 一个驱动');

report('WS-FND-211');
