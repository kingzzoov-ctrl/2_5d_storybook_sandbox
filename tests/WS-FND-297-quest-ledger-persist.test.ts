/**
 * WS-FND-297 · 差事账本落盘:服务端重启后已完成的差事不能重新接、一次性谢礼不能再领一份(G4 / V6)。
 *
 * ## 修前的真缺陷(设计员两进程重启复现;本套件的 FND297-1 / 2 / 3 钉着)
 * 差事账本 `QUEST_LEDGER`(`server/src/net/actions/npc_talk.ts`)是模块级进程内 Map,没有任何持久化:
 * ```text
 *   进程 A  接差事 → 补料 → 交差(收谢礼 130×2) → 存档 → 关服
 *   进程 B  同库重新装配、同 id 入场 ⇒ 账本为空 ⇒ 差事回到 available
 *           再接 → 再补料 → 再交差 ⇒ 谢礼第二次到手(背包 130 由 2 变 4)
 * ```
 * 谢礼是一次性的,所以后果不是「件数净增」(补料要真材料),而是「每次重启可多领一份、玩家重新凑一份材料」。
 *
 * ## 修法(方案 a':差事账本进 `users.inventory_json` 的 `$q` 键)
 * ```text
 *   落盘  `exportPlayerLedgers` 把账本码(1 已接 / 2 已交)随背包同一条 UPDATE 写进 `$q`(原子,不新增表、不加迁移)
 *   读回  `join` 里背包账读回之后读 `$q` 还原进程内账本(进程内已有这位的账 ⇒ 不覆盖)
 *   过滤  导出与读回都只认「名册里有人带着的差事 id」:未知 id 不入账、不被反复重存、更不会在 128 条上限处挤掉真差事
 * ```
 *
 * ## 守的是(判据 ↔ 设计文档 §6.5 的 QL 编号)
 *   1  QL-1  重启读回:已完成差事仍是 completed,落盘串里 `$q` 键名与内容逐字
 *   2  QL-2  重启后再搭话不重接、补料后无 turnedIn 无谢礼、背包净变化只剩人为补的料
 *   3  QL-2  已接差事重启后仍是已接(码 1 与码 2 不对调),且仍能交差一次
 *   4  QL-3  空包玩家离场:差事账仍落盘并能读回
 *   5  QL-4  旧串(无 `$q`)入场不崩、全部 available、背包原样
 *   6  QL-4  字节兼容:没差事的玩家写出的串与改前逐字节相同;`$q` 不污染数字键账;旧读者(基底逐字摘录)读新串得同样的背包账
 *   7  QL-5  坏码 / 未知 id / 数组 / 字符串 / 负数 / 小数 / 空键:丢、不抛,重存后只剩合法项
 *   8  QL-5  库里 `$q` 超 128 条且混垃圾键:读回时真差事不被挤掉
 *   9  QL-5  进程内账本混了 130 个垃圾键:落盘时真差事不被挤掉、垃圾不上盘
 *  10  QL-5  仓库层兜底:直接交 130 条给 `savePlayerLedgers`,行里 `$q` 恰好 128 条;非法码 / 空键不写
 *  11  QL-5  主世界 18 位居民的差事 id 全部能往返(已接 / 已交混排)
 *  12  QL-6  进程内已有这位的账本时入场读回不覆盖
 *  13  QL-7  握手读口:`join` 一返回(不用等任何一帧)`npcQuestsOf` 就是读回后的状态;握手里 `join` 排在首帧推送之前
 *  14  --    读库失败:入场不抛、账本按「没接过」处理、`lastQuestRestore.error` 留痕
 *  15  --    取舍钉:`RESET_WORLD` 不清账(与起始包台账「重置不清标记」同向),重置即存的行仍含 `$q`
 *  16  --    两个新常量的字面值
 *
 * ## 「重启」怎么模拟
 * 同一个 SQLite 文件:先 `leave` + `saveWorldNow` + `close` 关服,再对同一文件重新 `assemble`、同 id 重新入场读回。
 * 差事账本是模块级 Map、同进程里「进程死掉」不会自己清,所以关服之后对每个用过的玩家调 `forgetNpcTalk`
 * (等价于进程内存随进程一起没了;生产里 `forgetNpcTalk` 没有调用方,账本本来就只活在进程里)。
 * 真的两个进程(设计员的 `ledger_probe1p.mts` A / B)另有读数,见汇报。
 *
 * 没覆盖的:真 kill -9(进程崩溃前最后一次存档之后的变化会丢,与背包同口径)、真 WS 握手帧(不起网络服务;
 * 只验服务端读口与握手里的先后顺序)、多进程并发写同一个库、磁盘满、多房间同一账号(落盘按账号级,内存键按房间)。
 *
 * 运行:`tsx tests/WS-FND-297-quest-ledger-persist.test.ts`
 */
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk, npcTalkLedgerOf, npcTalkLedgerSize, setNpcTalkLedger } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const ALCH = 'npc_alchemist';
const ALCH_QUEST = 'quest_feed_furnace';

const TMP_ROOT = ((): string => {
  const dir = join(process.cwd(), '.data', `wsfnd297-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

/** 开库 + 迁移 + 房主(`assemble` 的房间要求房主在 `users` 里,与 165 / 探针同写法)。 */
function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
/** 建号(可选预置 `inventory_json`:旧串 / 手写坏串用)。 */
function seedUser(db: DbLike, id: string, inventoryJson?: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
  if (inventoryJson !== undefined) db.update('users', { id }, { inventory_json: inventoryJson });
}
const rowOf = (db: DbLike, uid: string): string => String(db.get('users', { id: uid })?.inventory_json ?? '(无行)');
const questsOfRow = (db: DbLike, uid: string): unknown => (JSON.parse(rowOf(db, uid)) as { $q?: unknown }).$q;

interface Rig {
  readonly rt: Rt;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  talk(uid: string, npcId?: string): Out;
  give(uid: string, itemId: number, count: number): void;
  bag(uid: string): Items;
  /** 接差事 → 补料(够就不补)→ 交差,返回两次回执。 */
  complete(uid: string, npcId?: string): { accept: Receipt; turnIn: Receipt };
  emptyBag(uid: string): void;
  /** 关服:给定玩家先 leave(leave 自带一次存档),再 close。账本 Map 不动,由调用方决定「进程是否死了」。 */
  shutdown(leavers: readonly string[]): void;
}
interface Receipt {
  ok: boolean; kind: string | undefined; questStatus: unknown; questNow: unknown; have: unknown;
  turnedIn: unknown; rewardItemId: unknown; rewardCount: unknown;
}
const receipt = (o: Out): Receipt => {
  const e = o.effect ?? {};
  return {
    ok: o.ok, kind: o.kind, questStatus: e.questStatus, questNow: e.questNow, have: e.have,
    turnedIn: e.turnedIn, rewardItemId: e.rewardItemId, rewardCount: e.rewardCount,
  };
};

let grantSeq = 0;
/** 装配一间主世界房间(同一个库;时钟钉死,悬赏泵的提案不随墙钟飘)。`dbForRoom` 缺省 = 真库本身。 */
function boot(db: SqliteDb, dbForRoom?: DbLike): Rig {
  const a = assemble({ overworld: true, mobs: false, db: dbForRoom ?? db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const stand = (uid: string, npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
  };
  const talk = (uid: string, npcId: string = ALCH): Out => {
    stand(uid, npcId);
    return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
  };
  const give = (uid: string, itemId: number, count: number): void => {
    for (let left = count; left > 0; left -= 60) {
      const c = Math.min(60, left);
      grantSeq += 1;
      const src = `t:q297_${grantSeq}`;
      rt.grantItemSource(uid, src);
      const r = rt.applyInventory(uid, { ops: [{ itemId, delta: c, source: src }] });
      if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${c}:${String(r.rejectCode)}`);
    }
  };
  const bag = (uid: string): Items => {
    const items = rt.inventoryOf(uid)?.items ?? {};
    const out: Items = {};
    for (const k of Object.keys(items).sort((x, y) => Number(x) - Number(y))) {
      const n = (items as Record<string, number>)[k] ?? 0;
      if (n !== 0) out[k] = n;
    }
    return out;
  };
  return {
    rt, db, roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
    },
    talk, give, bag,
    complete(uid, npcId = ALCH) {
      const q = activeNpcs().find((n) => n.id === npcId)?.quest;
      if (q === undefined) throw new Error(`${npcId} 没有差事`);
      const accept = receipt(talk(uid, npcId));
      const have = bag(uid)[String(q.needItemId)] ?? 0;
      if (have < q.needCount) give(uid, q.needItemId, q.needCount - have);
      const turnIn = receipt(talk(uid, npcId));
      return { accept, turnIn };
    },
    emptyBag(uid): void {
      for (const [k, v] of Object.entries(bag(uid))) {
        const r = rt.applyInventory(uid, { ops: [{ itemId: Number(k), delta: -v }] });
        if (!r.allowed) throw new Error(`扣料被拒 ${k}×${v}`);
      }
    },
    shutdown(leavers): void {
      for (const u of leavers) rt.leave(u);
      rt.close();
      db.close();
    },
  };
}
/** 「进程死了」:账本 Map 随进程内存一起没。 */
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

/** 两次装配之间的重启:关服 → 内存清空 → 同一文件重新开库装配。 */
function restart(r: Rig, path: string, uids: readonly string[]): Rig {
  r.shutdown(uids);
  processDies(r.roomId, uids);
  return boot(openDb(path));
}

const diff = (a: Items, b: Items): Items => {
  const out: Items = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const d = (b[k] ?? 0) - (a[k] ?? 0);
    if (d !== 0) out[k] = d;
  }
  return out;
};

/* 先装一间房把主世界名册定下来(`assemble({ overworld })` 会换名册),再取差事 id。 */
const probe = boot(openDb(freshDbPath()));
const ROSTER = activeNpcs().filter((n) => n.quest !== undefined).map((n) => ({ npcId: n.id, questId: n.quest!.id }));
const QUEST_IDS = ROSTER.map((r) => r.questId).sort();
probe.shutdown([]);

/* ───────────────────────── 重启读回 ───────────────────────── */

test('FND297-1 重启读回:已完成差事仍是 completed;落盘串里 $q 键名与内容逐字;其余 17 位居民仍是可接', () => {
  const path = freshDbPath();
  const u = 'q297_u1';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  const done = r.complete(u);
  eq(done.accept.questNow, 'accepted', '前置:第一次搭话接下差事');
  eq([done.turnIn.turnedIn, done.turnIn.rewardItemId, done.turnIn.rewardCount], [true, 130, 2], '前置:交差收谢礼 130×2');
  eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', '前置:关服前账本是 completed');
  eq(r.rt.saveWorldNow('manual'), true, '存档成功');
  eq(questsOfRow(r.db, u), { [ALCH_QUEST]: 2 }, '落盘串的 $q 恰好是 {"quest_feed_furnace":2}(键名 $q、码 2 = 已交)');
  r = restart(r, path, [u]);
  try {
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '前置:重启后进程内账本是空的(读回之前)');
    seedUser(r.db, u);
    r.join(u);
    const view = r.rt.npcQuestsOf(u) ?? {};
    eq(view[ALCH], 'completed', '重启后同 id 入场:炼金师仍是 completed');
    eq(Object.entries(view).filter(([, s]) => s !== 'available').map(([k]) => k), [ALCH], '其余居民没有被误标');
    eq(Object.keys(view).length, 18, '主世界 18 位带差事的居民都在表里');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND297-2 重启后再搭话不重接;补料后再搭话无 turnedIn 无谢礼;背包净变化只剩人为补的料', () => {
  const path = freshDbPath();
  const u = 'q297_u2';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  r.complete(u);
  eq(r.rt.saveWorldNow('manual'), true, '前置:存档');
  r = restart(r, path, [u]);
  try {
    r.join(u); r.rt.step(null);
    const q = activeNpcs().find((n) => n.id === ALCH)!.quest!;
    const bagBefore = r.bag(u);
    const first = receipt(r.talk(u));
    eq(first.questStatus, 'completed', '重启后第 1 次搭话:账本是 completed,不重新接');
    eq([first.turnedIn, first.rewardItemId, first.rewardCount], [undefined, undefined, undefined], '第 1 次搭话没有交差、没有谢礼');
    const have = r.bag(u)[String(q.needItemId)] ?? 0;
    if (have < q.needCount) r.give(u, q.needItemId, q.needCount - have);
    const second = receipt(r.talk(u));
    eq(second.questStatus, 'completed', '补料后再搭话:仍是 completed');
    eq([second.turnedIn, second.rewardItemId, second.rewardCount], [undefined, undefined, undefined], '补料后再搭话:无 turnedIn、无谢礼(一次性谢礼不再发)');
    eq(diff(bagBefore, r.bag(u)), { [String(q.needItemId)]: q.needCount - have }, '背包净变化只剩人为补的料:材料没被扣,谢礼没发');
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', '整段走完仍是 completed');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND297-3 已接差事重启后仍是已接(码 1 ≠ 码 2),且仍能交差一次、之后封账', () => {
  const path = freshDbPath();
  const u = 'q297_u3';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  eq(receipt(r.talk(u)).questNow, 'accepted', '前置:只接不交');
  eq(r.rt.saveWorldNow('manual'), true, '前置:存档');
  eq(questsOfRow(r.db, u), { [ALCH_QUEST]: 1 }, '落盘串的 $q 是 {"quest_feed_furnace":1}(码 1 = 已接)');
  r = restart(r, path, [u]);
  try {
    r.join(u); r.rt.step(null);
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'accepted', '重启后:仍是 accepted(不回退成可接,也不被抬成已完成)');
    const q = activeNpcs().find((n) => n.id === ALCH)!.quest!;
    const have = r.bag(u)[String(q.needItemId)] ?? 0;
    if (have < q.needCount) r.give(u, q.needItemId, q.needCount - have);
    const turn = receipt(r.talk(u));
    eq([turn.questNow, turn.turnedIn, turn.rewardItemId, turn.rewardCount], ['completed', true, 130, 2], '已接的差事重启后仍可交差一次,收谢礼 130×2');
    const again = receipt(r.talk(u));
    eq([again.turnedIn, again.rewardItemId], [undefined, undefined], '交过之后再搭话不再发');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND297-4 空包玩家离场:差事账仍落盘并能读回(导出不能只看背包非空)', () => {
  const path = freshDbPath();
  const u = 'q297_u4';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  r.complete(u);
  r.emptyBag(u);
  eq(r.bag(u), {}, '前置:背包已清空(只剩差事账)');
  eq(r.rt.leave(u), true, 'leave 成功(自带一次存档)');
  eq(questsOfRow(r.db, u), { [ALCH_QUEST]: 2 }, '空包离场后:库里仍写着 $q');
  r.shutdown([]);
  processDies(r.roomId, [u]);
  r = boot(openDb(path));
  try {
    r.join(u);
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', '重启重进:空包玩家的差事账读得回来');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

/* ───────────────────────── 兼容 ───────────────────────── */

test('FND297-5 旧串(无 $q)入场:不崩、18 位全部可接、背包原样、进程内账本为空', () => {
  const path = freshDbPath();
  const u = 'q297_old';
  const db = openDb(path);
  seedUser(db, u, '{"101":2,"116":3,"$v":1,"$total":5}');
  const r = boot(db);
  try {
    const size0 = npcTalkLedgerSize();
    r.join(u);
    eq(r.rt.npcQuestsOf(u), Object.fromEntries(ROSTER.map((x) => [x.npcId, 'available'])), '无 $q ⇒ 全部可接');
    eq(npcTalkLedgerSize(), size0, '读回 0 条时不往进程内账本里塞空账(账本条数没变;塞了空账会让之后的读回被「已有账本」守卫挡掉)');
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '进程内账本为空(没有凭空造账)');
    eq(r.bag(u), { '101': 2, '116': 3 }, '背包按旧串原样读回');
    eq(r.rt.lastQuestRestore?.error ?? null, null, '读回没有报错');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

/** 基底(8eb1a20)`parsePlayerLedger` 数字键循环的逐字摘录:旧程序读到新串时走的就是这几行,`$q` 在它眼里是个读不成数字的键。 */
function legacyRead(raw: string): { counts: Record<string, number>; total: number; drift: boolean } {
  const obj = JSON.parse(raw) as Record<string, unknown>;
  const counts: Record<string, number> = {};
  let sum = 0;
  for (const [key, value] of Object.entries(obj)) {
    if (key === '$v' || key === '$total') continue;
    const id = Number(key);
    const qty = typeof value === 'number' ? value : Number(value);
    if (!Number.isInteger(id) || id <= 0 || !Number.isInteger(qty) || qty <= 0) continue;
    counts[String(id)] = Math.trunc(qty);
    sum += Math.trunc(qty);
  }
  const storedTotal = Number(obj['$total']);
  const readable = Number.isInteger(storedTotal) && storedTotal >= 0;
  return { counts, total: readable ? storedTotal : sum, drift: readable ? storedTotal !== sum : false };
}

test('FND297-6 字节兼容:没差事的玩家写出的串与改前逐字节相同;有差事只多一个 $q;旧读者读新串背包账不变', () => {
  const db = openDb(freshDbPath());
  try {
    seedUser(db, 'q297_b1'); seedUser(db, 'q297_b2'); seedUser(db, 'q297_b3');
    const counts = new Map<number, number>([[116, 3], [101, 2]]);
    const snap = (quests?: Record<string, number>): repo.PlayerLedgerSnapshot => (quests === undefined ? { counts, total: 5 } : { counts, total: 5, quests });
    repo.savePlayerLedgers(db, new Map([['q297_b1', snap()], ['q297_b2', snap({})], ['q297_b3', snap({ [ALCH_QUEST]: 2 })]]), T0);
    const OLD = '{"101":2,"116":3,"$v":1,"$total":5}';
    eq(rowOf(db, 'q297_b1'), OLD, '不带 quests 的快照:与改前逐字节相同');
    eq(rowOf(db, 'q297_b2'), OLD, 'quests 为空对象:仍与改前逐字节相同(空 $q 不写)');
    eq(rowOf(db, 'q297_b3'), '{"101":2,"116":3,"$v":1,"$total":5,"$q":{"quest_feed_furnace":2}}', '有差事:只在末尾多一个 $q,键名与码逐字');
    const legacyOld = legacyRead(OLD);
    eq(legacyRead(rowOf(db, 'q297_b3')), legacyOld, '旧读者读新串:背包账 / 总量 / drift 与读旧串完全一致,$q 不污染');
    const now = repo.loadPlayerLedger(db, 'q297_b3');
    eq(now === undefined ? null : [[...now.counts.entries()].sort((x, y) => x[0] - y[0]), now.total, now.drift], [[[101, 2], [116, 3]], 5, false], '新读者:数字键账同样不被 $q 污染');
  } finally { db.close(); }
});

/* ───────────────────────── 坏数据 ───────────────────────── */

const BAD_CODES =
  '{"$v":1,"$total":0,"$q":{"quest_feed_furnace":2,"quest_ghost":1,"quest_bad3":3,"quest_str":"2","quest_neg":-1,"quest_float":1.5,"quest_zero":0,"":2}}';

test('FND297-7 坏码 / 未知 id / 数组 / 字符串 / 负数 / 小数 / 空键:丢、不抛;未知 id 不被反复重存', () => {
  const path = freshDbPath();
  const db = openDb(path);
  seedUser(db, 'q297_bad', BAD_CODES);
  seedUser(db, 'q297_arr', '{"$v":1,"$total":0,"$q":[1,2]}');
  seedUser(db, 'q297_str', '{"$v":1,"$total":0,"$q":"x"}');
  seedUser(db, 'q297_nul', '{"$v":1,"$total":0,"$q":null}');
  const r = boot(db);
  const all = ['q297_bad', 'q297_arr', 'q297_str', 'q297_nul'];
  try {
    for (const u of all) r.join(u);
    eq(npcTalkLedgerOf(r.roomId, 'q297_bad').quests, { [ALCH_QUEST]: 'completed' }, '混杂坏码:只留合法的那一条(未知 id quest_ghost 也不进账)');
    for (const u of ['q297_arr', 'q297_str', 'q297_nul']) {
      eq(npcTalkLedgerOf(r.roomId, u).quests, {}, `${u}:$q 不是对象 ⇒ 空账`);
      eq(r.rt.npcQuestsOf(u)?.[ALCH], 'available', `${u}:可接`);
    }
    eq(r.rt.lastQuestRestore?.error ?? null, null, '坏数据不算读库失败:没有 error');
    /* 仓库读口自己也不能把形状不对的 $q 读成账(这一步必须在下面的重存之前:重存会把这几行重写掉)。 */
    for (const u of ['q297_arr', 'q297_str', 'q297_nul']) {
      eq(repo.loadPlayerLedger(db, u)?.quests, {}, `${u}:仓库读口读到形状不对的 $q ⇒ 空账(数组不能把下标 0 / 1 当差事 id 读出来)`);
    }
    /* 重存:坏键不被写回去(「反复重存」就是它每存一次都带着幽灵 id 走一遍)。 */
    r.give('q297_bad', 101, 1);
    eq(r.rt.saveWorldNow('manual'), true, '存档成功');
    eq(questsOfRow(db, 'q297_bad'), { [ALCH_QUEST]: 2 }, '重存后落盘串的 $q 只剩合法项,quest_ghost 等没被写回');
    eq(r.rt.saveWorldNow('manual'), true, '再存一次');
    eq(questsOfRow(db, 'q297_bad'), { [ALCH_QUEST]: 2 }, '再存仍然只剩合法项(稳定,不累积)');
    eq(questsOfRow(db, 'q297_arr'), undefined, '数组 / 字符串 / null 的玩家重存后:不再带 $q');
  } finally { r.shutdown(all); processDies(r.roomId, all); }
});

/* 补零宽度 3:垃圾键最多 130 条,两位补零时 `a100` 会排在 `a11` 之前,「按键序保留前 N 个」就对不上生成序。 */
const junkKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `a${String(i).padStart(3, '0')}`);

test('FND297-8 库里 $q 超 128 条且混垃圾键:读回时真差事不被挤掉(垃圾键按序排在真键前面)', () => {
  const many: Record<string, number> = {};
  for (const k of junkKeys(130)) many[k] = 1;
  many[ALCH_QUEST] = 2;
  eq(Object.keys(many).sort()[0], 'a000', '前置:垃圾键按字典序排在 quest_* 之前(先排序后截断会先吃掉真键)');
  const db = openDb(freshDbPath());
  seedUser(db, 'q297_many', JSON.stringify({ $v: 1, $total: 0, $q: many }));
  const r = boot(db);
  try {
    r.join('q297_many');
    eq(npcTalkLedgerOf(r.roomId, 'q297_many').quests, { [ALCH_QUEST]: 'completed' }, '131 条里只有 1 条是已知差事:恰好它被读回,垃圾键一条都不进账');
    eq(r.rt.npcQuestsOf('q297_many')?.[ALCH], 'completed', '炼金师 completed');
  } finally { r.shutdown(['q297_many']); processDies(r.roomId, ['q297_many']); }
});

test('FND297-9 进程内账本混了 130 个垃圾键:落盘时真差事不被挤掉、垃圾不上盘', () => {
  const db = openDb(freshDbPath());
  seedUser(db, 'q297_mem');
  const r = boot(db);
  try {
    r.join('q297_mem'); r.rt.step(null);
    const quests: Record<string, 'accepted' | 'completed'> = {};
    for (const k of junkKeys(130)) quests[k] = 'completed';
    quests[ALCH_QUEST] = 'accepted';
    setNpcTalkLedger(r.roomId, 'q297_mem', { inventory: {}, quests });
    eq(r.rt.saveWorldNow('manual'), true, '存档成功');
    eq(questsOfRow(db, 'q297_mem'), { [ALCH_QUEST]: 1 }, '落盘的 $q 恰好只有那条已知差事(码 1);垃圾键 130 条一条都没上盘');
  } finally { r.shutdown(['q297_mem']); processDies(r.roomId, ['q297_mem']); }
});

test('FND297-10 仓库层兜底:直接交 130 条给 savePlayerLedgers ⇒ $q 恰好 128 条;非法码 / 空键 / 超长键不写', () => {
  const db = openDb(freshDbPath());
  try {
    seedUser(db, 'q297_cap'); seedUser(db, 'q297_shape');
    const many: Record<string, number> = {};
    /* 倒序插入:不排序的实现会保留先插入的 a129..a002,排序后保留 a000..a127 ⇒ 这一步让「按键排序」有牙。 */
    for (const k of junkKeys(130).reverse()) many[k] = 2;
    const counts = new Map<number, number>([[101, 1]]);
    repo.savePlayerLedgers(db, new Map([
      ['q297_cap', { counts, total: 1, quests: many }],
      ['q297_shape', {
        counts, total: 1,
        quests: { ok1: 1, ok2: 2, bad3: 3, neg: -1, flt: 1.5, zero: 0, str: '2' as unknown as number, '': 2, ['k'.repeat(65)]: 1 },
      }],
    ]), T0);
    const capped = questsOfRow(db, 'q297_cap') as Record<string, number>;
    eq(Object.keys(capped).length, 128, '130 条 ⇒ 恰好 128 条(PLAYER_LEDGER_QUEST_MAX)');
    eq(Object.keys(capped), junkKeys(128), '兜底的截断是按键排序保留前 128 个(落盘字节稳定);认得出差事 id 的一侧另有过滤,见 FND297-9');
    eq(questsOfRow(db, 'q297_shape'), { ok1: 1, ok2: 2 }, '只收整数码 1 / 2、非空且不超过 64 字符的键');
  } finally { db.close(); }
});

test('FND297-11 主世界 18 位居民的差事 id 全部能往返(已接 / 已交混排),不丢不串', () => {
  eq(QUEST_IDS.length, 18, '前置:名册里带差事的居民恰好 18 位');
  eq(new Set(QUEST_IDS).size, 18, '前置:18 条差事 id 互不相同');
  const path = freshDbPath();
  const u = 'q297_u18';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  const want: Record<string, 'accepted' | 'completed'> = {};
  QUEST_IDS.forEach((id, i) => { want[id] = i % 2 === 0 ? 'completed' : 'accepted'; });
  setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: want });
  eq(r.rt.saveWorldNow('manual'), true, '存档成功');
  eq(Object.keys(questsOfRow(r.db, u) as object).sort(), QUEST_IDS, '落盘:18 条差事 id 一条不少');
  r = restart(r, path, [u]);
  try {
    r.join(u);
    eq(npcTalkLedgerOf(r.roomId, u).quests, want, '读回的账本与落盘前逐条相同');
    const view = r.rt.npcQuestsOf(u) ?? {};
    eq(ROSTER.map((x) => [x.npcId, view[x.npcId]]), ROSTER.map((x) => [x.npcId, want[x.questId]]), '18 位居民的头顶状态与账本逐位对上');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

/* ───────────────────────── 不覆盖 / 握手 / 失败 ───────────────────────── */

test('FND297-12 进程内已有这位的账本:入场读回不覆盖(内存比库新),也不与库里的合并', () => {
  const db = openDb(freshDbPath());
  seedUser(db, 'q297_live', '{"$v":1,"$total":0,"$q":{"quest_feed_furnace":2,"quest_first_pick":2}}');
  const r = boot(db);
  try {
    setNpcTalkLedger(r.roomId, 'q297_live', { inventory: {}, quests: { [ALCH_QUEST]: 'accepted' } });
    r.join('q297_live');
    eq(npcTalkLedgerOf(r.roomId, 'q297_live').quests, { [ALCH_QUEST]: 'accepted' }, '内存里的 accepted 原样保留:库里的 completed 与 quest_first_pick 都没被读进来');
    eq(r.rt.npcQuestsOf('q297_live')?.[ALCH], 'accepted', '握手读口也是内存里的状态');
  } finally { r.shutdown(['q297_live']); processDies(r.roomId, ['q297_live']); }
});

const stripComments = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');

test('FND297-13 握手读口:join 一返回 npcQuestsOf 就是读回后的状态(不用等任何一步);握手里 join 排在首帧推送之前', () => {
  const path = freshDbPath();
  const u = 'q297_hs';
  let r = boot(openDb(path));
  seedUser(r.db, u);
  r.join(u); r.rt.step(null);
  r.complete(u);
  eq(r.rt.saveWorldNow('manual'), true, '前置:存档');
  r = restart(r, path, [u]);
  try {
    seedUser(r.db, u);
    const j = r.rt.join({ userId: u });
    eq(j.ok, true, 'join 成功');
    /* 注意这里没有 step:握手首帧的 npcQuests 读的就是 join 之后立刻能读到的状态。 */
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', 'join 一返回:炼金师已是 completed ⇒ 握手首帧不会把已完成的居民画成可接');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  const ws = stripComments(readFileSync(new URL('../server/src/net/ws_server.ts', import.meta.url), 'utf8'));
  const iJoin = ws.indexOf('opts.room.join({');
  const iHello = ws.indexOf('c.helloDone = true;', iJoin);
  const iPush = ws.indexOf('pushNpcQuests(c);', iJoin);
  ok(iJoin >= 0 && iHello > iJoin && iPush > iHello, `握手顺序 join(${iJoin}) → helloDone(${iHello}) → 首次 pushNpcQuests(${iPush})`);
});

test('FND297-14 读库失败:入场不抛、账本按「没接过」处理、lastQuestRestore.error 留痕', () => {
  const path = freshDbPath();
  const u = 'q297_fail';
  const db = openDb(path);
  seedUser(db, u, '{"$v":1,"$total":0,"$q":{"quest_feed_furnace":2}}');
  const armed = { on: false };
  /* 只让 users 行的 inventory_json 一读就抛:别的列(等级 / 血量 / 位置)照常,专门打背包账与差事账这两个读口。 */
  const flaky = new Proxy(db, {
    get(target, key): unknown {
      const v: unknown = Reflect.get(target, key, target);
      if (key !== 'get') return typeof v === 'function' ? (v as (...x: unknown[]) => unknown).bind(target) : v;
      return (table: string, k: Record<string, unknown>): unknown => {
        const row = target.get(table, k as never);
        if (!armed.on || table !== 'users' || row === undefined) return row;
        return new Proxy(row, {
          get(rr, kk): unknown {
            if (kk === 'inventory_json') throw new Error('模拟读库失败');
            return Reflect.get(rr, kk);
          },
        });
      };
    },
  }) as unknown as DbLike;
  const r = boot(db, flaky);
  try {
    armed.on = true;
    let threw: unknown = null;
    try { r.join(u); } catch (e) { threw = e; }
    armed.on = false;
    eq(threw, null, '读库失败不让入场失败');
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '读不回来 ⇒ 账本按「没接过」处理(不编造)');
    const lq = r.rt.lastQuestRestore;
    eq(lq?.userId, u, 'lastQuestRestore 记了这位玩家');
    eq(lq?.restored, 0, '还原条数 0');
    ok(typeof lq?.error === 'string' && lq.error.includes('模拟读库失败'), `error 留痕且带原因(实测 ${String(lq?.error)})`);
  } finally { armed.on = false; r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND297-15 取舍钉:RESET_WORLD 不清账(与起始包台账「重置不清标记」同向);重置即存的行仍含 $q', () => {
  const db = openDb(freshDbPath());
  seedUser(db, 'q297_rs');
  const r = boot(db);
  try {
    r.join('u_owner'); r.join('q297_rs'); r.rt.step(null);
    r.complete('q297_rs');
    eq(r.rt.saveWorldNow('manual'), true, '前置:存档');
    const rr = r.rt.dispatchAction('u_owner', RoomAction.RESET_WORLD, { seed: 424242, confirm: true });
    eq(rr.ok, true, `前置:房主重置成功(${String(rr.reason)})`);
    eq(r.rt.npcQuestsOf('q297_rs')?.[ALCH], 'completed', '重置后:账本仍是 completed(不清账;清账而谢礼还在包里 = 再领一份)');
    eq(questsOfRow(db, 'q297_rs'), { [ALCH_QUEST]: 2 }, '重置即存之后:库里仍有 $q');
  } finally { r.shutdown(['u_owner', 'q297_rs']); processDies(r.roomId, ['u_owner', 'q297_rs']); }
});

test('FND297-16 新常量的字面值:键名 $q、条目上限 128', () => {
  const k = repo as unknown as Record<string, unknown>;
  eq(k['PLAYER_LEDGER_QUESTS_KEY'], '$q', '差事账本键名');
  eq(k['PLAYER_LEDGER_QUEST_MAX'], 128, '差事账本条目上限(现行 83 条差事 = 旧 18 + 故事 65,留约一半余量)');
});

test('FND297-17 无库房间(db: null):入场不抛、不把「没有库」报成读库失败、不凭空造账;导出口照常可调', () => {
  /* 没有库是配置(内存房间),不是故障:`lastQuestRestore.error` 只留给「真去读了、读挂了」。 */
  const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null, clock: fixedClock(T0) });
  const rt = a.runtime;
  const u = 'q297_nodb';
  try {
    eq(rt.db, null, '前置:这间房没有库');
    const size0 = npcTalkLedgerSize();
    eq(rt.join({ userId: u }).ok, true, '无库入场成功');
    eq(rt.lastQuestRestore?.error ?? null, null, '没有库 ⇒ 不是读库失败:lastQuestRestore.error 为空');
    eq(npcTalkLedgerSize(), size0, '没读到任何东西 ⇒ 进程内账本条数不变');
    eq(rt.npcQuestsOf(u)?.[ALCH], 'available', '无库房间:炼金师可接');
    eq(rt.exportPlayerLedgers().has(u), true, '导出口照常可调:起始包让这位玩家有账可导');
  } finally { rt.leave(u); rt.close(); processDies(rt.state.roomId, [u]); }
});

test('FND297-18 成员但背包账里没有键的玩家:导出口仍带出差事账(并集里要有 members),并真的落盘', () => {
  const db = openDb(freshDbPath());
  seedUser(db, 'q297_nokey');
  const r = boot(db);
  try {
    r.join('q297_nokey'); r.rt.step(null);
    setNpcTalkLedger(r.roomId, 'q297_nokey', { inventory: {}, quests: { [ALCH_QUEST]: 'completed' } });
    /* 背包账两张表里都没有这位的键、而他仍是成员:直接摘掉两个键来造(生产里这条窄,但「导出只看背包非空」正是设计员点名要堵的洞)。 */
    const priv = r.rt as unknown as { itemCounts: Map<string, unknown>; inventoryTotals: Map<string, number> };
    priv.itemCounts.delete('q297_nokey');
    priv.inventoryTotals.delete('q297_nokey');
    eq(priv.itemCounts.has('q297_nokey') || priv.inventoryTotals.has('q297_nokey'), false, '前置:背包账两张表里都没有他');
    eq(r.rt.exportPlayerLedgers().get('q297_nokey')?.quests, { [ALCH_QUEST]: 2 }, '导出口:他的差事账仍被带出(没有背包键也不漏)');
    eq(r.rt.saveWorldNow('manual'), true, '存档成功');
    eq(questsOfRow(db, 'q297_nokey'), { [ALCH_QUEST]: 2 }, '落盘:库里有他的 $q');
  } finally { r.shutdown(['q297_nokey']); processDies(r.roomId, ['q297_nokey']); }
});

test('FND297-19 三个玩家各有各的账(已交 / 已接 / 没有):各自落各自的 $q,重启后各读各的,不串', () => {
  const path = freshDbPath();
  const [a, b, c] = ['q297_ma', 'q297_mb', 'q297_mc'] as const;
  let r = boot(openDb(path));
  for (const u of [a, b, c]) { seedUser(r.db, u); r.join(u); }
  r.rt.step(null);
  r.complete(a);
  eq(receipt(r.talk(b)).questNow, 'accepted', '前置:乙只接不交');
  eq(r.rt.saveWorldNow('manual'), true, '存档成功');
  eq(questsOfRow(r.db, a), { [ALCH_QUEST]: 2 }, '甲:已交 = 码 2');
  eq(questsOfRow(r.db, b), { [ALCH_QUEST]: 1 }, '乙:已接 = 码 1');
  eq(questsOfRow(r.db, c), undefined, '丙:没有差事 ⇒ 行里没有 $q');
  r = restart(r, path, [a, b, c]);
  try {
    for (const u of [a, b, c]) r.join(u);
    eq([a, b, c].map((u) => r.rt.npcQuestsOf(u)?.[ALCH]), ['completed', 'accepted', 'available'], '重启后:甲已交、乙已接、丙可接,互不串');
  } finally { r.shutdown([a, b, c]); processDies(r.roomId, [a, b, c]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-297');
