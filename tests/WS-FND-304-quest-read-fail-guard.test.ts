/**
 * WS-FND-304 · 差事账读库失败不能变成「静默丢账」(WS-FND-297 的读口缺口)。
 *
 * ## 修前的真缺陷(code-review F297-1 复现;本套件 FND304-1..3 钉着)
 * 入场时 `join` 先 `restorePlayerLedger`(背包账)、紧接着 `restorePlayerQuests`(差事账),是前后相邻的**两次独立读库**:
 * ```text
 *   背包账读成功、差事账读失败 ⇒ 进程内差事账留空、join.ok=true、炼金师回到「可接」
 *   第一次存档:`exportPlayerLedgers` 对该玩家导出 quests={}(它分不清「读失败」与「真没有」)
 *              `savePlayerLedgers` 整行 UPDATE ⇒ 库里原有的 `$q={quest_feed_furnace:2}` 被抹掉
 *   之后任何一次重启:差事回到「可接」⇒ 一次性谢礼可再领(背包 130 由 2 变 4)
 * ```
 * 故障是注入的(生产里读口与写口通常一起坏、存档整体失败后退避重试),窗口窄,但一旦命中就是**静默**的。
 *
 * ## 修法(标记 + 仓库层在写事务里并入库里现有 `$q`)
 * ```text
 *   room  `restorePlayerQuests` 读抛错 ⇒ 给该玩家记「差事账未读回」标记;
 *         `exportPlayerLedgers` 对带标记的玩家在快照里带 `mergeStoredQuests`(名册认得的差事 id 集)
 *   repo  `savePlayerLedgers` 看到该字段 ⇒ 用事务里本来就要做的那次 `getUser` 读到的行,把库里现有 `$q`
 *         与进程内账**逐键取大**并入再写(差事状态单调:未接 < 已接 1 < 已交 2,取大永远不会把真回退当脏数据)
 *   标记  不在离场时清(离场后背包非空的玩家仍在导出集合里,下一次存档还会整行重写);
 *         成功读回时清,且先把库里的账逐键取大并入进程内账(进程内已有账时 `restoreNpcTalkQuests` 不覆盖,单靠它对不齐)
 *   无标记玩家  快照不带该字段,落盘字节与改前逐字节相同
 * ```
 *
 * ## 守的是
 *   1  仅差事账读失败:入场不抛、`lastQuestRestore.error` 留痕、背包账读回成功(半截状态真的存在)
 *   2  随后第一次存档:库里 `$q` 与整行逐字节不变
 *   3  之后下次入场(读正常):炼金师仍是 completed;背包 130 链 2/2/2/2/2,补料后再搭话也不再领
 *   4  对照:读正常的玩家落盘串与按规格手工拼的串逐字节相同;无标记时不并入库里的账(内存账照旧覆盖)
 *   5  两个玩家互不串:一个读失败、一个正常
 *   6  (vi) 取舍:带标记的玩家存档前交付了新差事 ⇒ **并入**(逐键取大),不是「只保留库里旧值」
 *   7  标记生命周期:离场不清;成功读回才清,并把库里的账并进进程内账
 *   8  仓库层:`savePlayerLedgers` 的并入口径(过滤名册外 id / 坏行不抛 / 无字段即覆盖 / 垃圾键不挤掉真差事)
 *   9  `mergeNpcTalkQuests`:逐键取大、名册外 id 与坏码丢弃、没有进程内账时不建账
 *  10  存档写口读 users 行也失败:整个存档失败(不写坏行),下一次存档仍保住库里的 `$q`
 *
 * 没覆盖的(写进汇报):真 better-sqlite3 的自然读失败(这里是 Proxy 注入)、
 * 整行读坏(坏 JSON)后的覆盖(WS-FND-163 既有行为,没有可并入的 `$q`)。
 *
 * 读失败那一局内的重领(WS-FND-309 之后已拦,不再是缺口):本车道当年只保库里的账、不拦同局重领
 * (内存账是空的,同局再找炼金师会走 available → accepted → completed,背包 130 由 2 变 4);
 * 现在读失败那一局搭话被 WS-FND-309 的 NPC_TALK 入口闸拒绝(重试读回仍失败就拒),由 `tests/WS-FND-309-quest-retry-gate.test.ts` 钉住。
 * 所以本套件 FND304-6 / 7 不再靠「故障局里搭话」造内存账,改用 `setNpcTalkLedger` 直接种(与 FND304-4 b 同写法);并入断言一字未动。
 *
 * 运行:`tsx tests/WS-FND-304-quest-read-fail-guard.test.ts`
 */
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import * as npcTalkMod from '../server/src/net/actions/npc_talk.ts';
import { forgetNpcTalk, npcTalkLedgerOf, setNpcTalkLedger } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const ALCH = 'npc_alchemist';
const ALCH_QUEST = 'quest_feed_furnace';

const TMP_ROOT = ((): string => {
  const dir = join(process.cwd(), '.data', `wsfnd304-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

/** 开库 + 迁移 + 房主(`assemble` 的房间要求房主在 `users` 里,与 297 同写法)。 */
function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string, inventoryJson?: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
  if (inventoryJson !== undefined) db.update('users', { id }, { inventory_json: inventoryJson });
}
const rowOf = (db: DbLike, uid: string): string => String(db.get('users', { id: uid })?.inventory_json ?? '(无行)');
const questsOfJson = (json: string): unknown => (JSON.parse(json) as { $q?: unknown }).$q;
const bag130Of = (json: string): unknown => (JSON.parse(json) as Record<string, unknown>)['130'];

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
  /** 关服:给定玩家先 leave(leave 自带一次存档),再 close。账本 Map 不动,由调用方决定「进程是否死了」。 */
  shutdown(leavers: readonly string[]): void;
}
interface Receipt {
  ok: boolean; kind: string | undefined; questNow: unknown; turnedIn: unknown; rewardItemId: unknown; rewardCount: unknown;
}
const receipt = (o: Out): Receipt => {
  const e = o.effect ?? {};
  return { ok: o.ok, kind: o.kind, questNow: e.questNow, turnedIn: e.turnedIn, rewardItemId: e.rewardItemId, rewardCount: e.rewardCount };
};

let grantSeq = 0;
/** 装配一间主世界房间(同一个库;时钟钉死)。`dbForRoom` 缺省 = 真库本身;注入时传 Proxy 包过的库。 */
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
      const src = `t:q304_${grantSeq}`;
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
    shutdown(leavers): void {
      for (const u of leavers) rt.leave(u);
      rt.close();
      db.close();
    },
  };
}
/** 「进程死了」:账本 Map 随进程内存一起没。 */
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

/**
 * 注入:只让**差事账读口**读 `users` 行时抛错 —— 按调用栈含 `restorePlayerQuests` 才抛,
 * 且只对 `ids` 里的玩家抛;背包账读口(`restorePlayerLedger`)与存档写口照常。
 * `frames` 可换成别的栈帧名(FND304-10 用 `savePlayerLedgers` 打存档写口)。
 */
interface Fault { readonly ids: Set<string>; frames: string[] }
function faultyDb(db: SqliteDb, fault: Fault): DbLike {
  return new Proxy(db, {
    get(target, key): unknown {
      const v: unknown = Reflect.get(target, key, target);
      if (typeof v !== 'function') return v;
      const fn = v as (...x: unknown[]) => unknown;
      if (key !== 'get') return fn.bind(target);
      return (...a: unknown[]): unknown => {
        const k = a[1] as { id?: string } | undefined;
        if (a[0] === 'users' && k?.id !== undefined && fault.ids.has(k.id)) {
          const stack = new Error().stack ?? '';
          if (fault.frames.some((f) => stack.includes(f))) throw new Error('模拟差事账读库失败');
        }
        return fn.apply(target, a);
      };
    },
  }) as unknown as DbLike;
}

/** 进程 A:建号 → 入场 → 按计划接 / 做完差事 → 存档 → 关服(进程内账随进程一起没)。返回落盘后的行。 */
function processA(path: string, plan: Readonly<Record<string, 'accept' | 'complete'>>): Record<string, string> {
  const uids = Object.keys(plan);
  const r = boot(openDb(path));
  for (const u of uids) { seedUser(r.db, u); r.join(u); }
  r.rt.step(null);
  for (const u of uids) { if (plan[u] === 'complete') r.complete(u); else r.talk(u); }
  eq(r.rt.saveWorldNow('manual'), true, '前置:进程 A 存档成功');
  r.shutdown(uids); processDies(r.roomId, uids);
  const db = openDb(path);
  try {
    const out: Record<string, string> = {};
    for (const u of uids) out[u] = rowOf(db, u);
    return out;
  } finally { db.close(); }
}
/** 进程 B:同一个库重新装配,`faulty` 里的玩家差事账读口会抛。 */
function processB(path: string, faulty: readonly string[]): { r: Rig; fault: Fault } {
  const db = openDb(path);
  const fault: Fault = { ids: new Set(faulty), frames: ['restorePlayerQuests'] };
  return { r: boot(db, faultyDb(db, fault)), fault };
}

test('FND304-1 仅差事账读失败:入场不抛、lastQuestRestore.error 留痕、背包账读回成功、差事账按「没接过」', () => {
  const path = freshDbPath();
  const u = 'q304_i';
  const rows = processA(path, { [u]: 'complete' });
  eq(questsOfJson(rows[u]!), { [ALCH_QUEST]: 2 }, '前置:库里 $q 是已交');
  const { r } = processB(path, [u]);
  try {
    let threw: unknown = null;
    let joined: boolean | undefined;
    try { joined = r.rt.join({ userId: u }).ok; } catch (e) { threw = e; }
    eq(threw, null, '差事账读失败不让入场抛');
    eq(joined, true, 'join.ok=true');
    const lq = r.rt.lastQuestRestore;
    eq(lq?.userId, u, 'lastQuestRestore 记了这位玩家');
    eq(lq?.restored, 0, '还原条数 0');
    ok(typeof lq?.error === 'string' && lq.error.includes('模拟差事账读库失败'), `error 留痕且带原因(实测 ${String(lq?.error)})`);
    eq(r.rt.lastLedgerRestore?.applied, true, '背包账读回成功(「背包读成功、差事读失败」的半截状态真的存在)');
    eq(r.bag(u)['130'], 2, '背包里的一次性谢礼 130×2 读回了');
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '进程内差事账留空(与 297-14 同口径)');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND304-2 读失败后第一次存档:库里 $q 与整行逐字节不变(修前:$q 被整行重写抹掉)', () => {
  const path = freshDbPath();
  const u = 'q304_ii';
  const before = processA(path, { [u]: 'complete' })[u]!;
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    ok(r.rt.lastQuestRestore?.error !== null, '前置:差事账读失败');
    fault.ids.clear();
    r.rt.step(null);
    eq(r.rt.saveWorldNow('manual'), true, '失败入场后的第一次存档成功(写口正常)');
    const after = rowOf(r.db, u);
    eq(JSON.stringify(questsOfJson(after)), JSON.stringify(questsOfJson(before)), '$q 序列化逐字节不变');
    eq(after, before, '整行逐字节不变(背包账、$total 也都没被动)');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND304-3 之后下次入场(读正常):炼金师仍是 completed,背包 130 链 2/2/2/2/2,补料后搭话也不再领', () => {
  const path = freshDbPath();
  const u = 'q304_iii';
  const before = processA(path, { [u]: 'complete' })[u]!;
  const chain: unknown[] = [bag130Of(before)];
  {
    const { r, fault } = processB(path, [u]);
    try {
      r.join(u);
      chain.push(r.bag(u)['130']);
      fault.ids.clear();
      r.rt.step(null);
      r.rt.saveWorldNow('manual');
      chain.push(bag130Of(rowOf(r.db, u)));
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
  const c = boot(openDb(path));
  try {
    c.join(u);
    eq(c.rt.npcQuestsOf(u)?.[ALCH], 'completed', '读正常的下次入场:炼金师仍是 completed(修前:回到 available)');
    chain.push(c.bag(u)['130']);
    const q = activeNpcs().find((n) => n.id === ALCH)!.quest!;
    const have = c.bag(u)[String(q.needItemId)] ?? 0;
    if (have < q.needCount) c.give(u, q.needItemId, q.needCount - have);
    const t1 = receipt(c.talk(u)); const t2 = receipt(c.talk(u));
    ok(!t1.turnedIn && !t2.turnedIn, `补料后搭话两次都没有交差(实测 ${JSON.stringify([t1.turnedIn, t2.turnedIn])})`);
    chain.push(c.bag(u)['130']);
  } finally { c.shutdown([u]); processDies(c.roomId, [u]); }
  eq(chain, [2, 2, 2, 2, 2], '背包 130:进程 A 末 / B 入场 / B 存档后 / C 入场 / C 搭话后');
});

test('FND304-4 对照:读正常的玩家落盘串与手工拼的逐字节相同;无标记时库里的账不并入(内存账照旧覆盖)', () => {
  /* a:读正常 ⇒ 快照不带标记 ⇒ 字节与改前一致。期望串按规格独立拼(键序:整数键升序在前,再 $v / $total / $q)。 */
  {
    const path = freshDbPath();
    const u = 'q304_iv_a';
    const r = boot(openDb(path));
    try {
      seedUser(r.db, u); r.join(u); r.rt.step(null);
      r.complete(u);
      eq(r.rt.saveWorldNow('manual'), true, '存档');
      const bag = r.bag(u);
      const expected: Record<string, unknown> = { $v: 1, $total: Object.values(bag).reduce((s, n) => s + n, 0) };
      for (const k of Object.keys(bag).sort((x, y) => Number(x) - Number(y))) expected[k] = bag[k];
      expected.$q = { [ALCH_QUEST]: 2 };
      eq(rowOf(r.db, u), JSON.stringify(expected), '落盘串与规格手工拼的逐字节相同');
      const snap = r.rt.exportPlayerLedgers().get(u);
      ok(snap !== undefined && !('mergeStoredQuests' in snap), '读正常的玩家快照不带并入标记');
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
  /* b:库里 $q 比内存账大、但这位读正常(进程内已有账 ⇒ 读回不覆盖,297-12)⇒ 无标记 ⇒ 存档仍是「内存账覆盖」,不并入。 */
  {
    const path = freshDbPath();
    const u = 'q304_iv_b';
    const db = openDb(path);
    seedUser(db, u, '{"$v":1,"$total":0,"$q":{"quest_feed_furnace":2,"quest_first_pick":2}}');
    const r = boot(db);
    try {
      setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: { [ALCH_QUEST]: 'accepted' } });
      r.join(u); r.rt.step(null);
      eq(r.rt.saveWorldNow('manual'), true, '存档');
      eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 1 }, '无标记:内存账(已接 1)整行覆盖库里的(已交 2 + quest_first_pick),与改前同');
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
});

test('FND304-5 两个玩家互不串:甲读失败、乙读正常', () => {
  const path = freshDbPath();
  const a = 'q304_va';
  const b = 'q304_vb';
  const rows = processA(path, { [a]: 'complete', [b]: 'accept' });
  eq(questsOfJson(rows[a]!), { [ALCH_QUEST]: 2 }, '前置:甲 已交');
  eq(questsOfJson(rows[b]!), { [ALCH_QUEST]: 1 }, '前置:乙 已接');
  const { r, fault } = processB(path, [a]);
  try {
    r.join(a); r.join(b);
    eq(r.rt.npcQuestsOf(b)?.[ALCH], 'accepted', '乙读正常:已接照常还原');
    eq(npcTalkLedgerOf(r.roomId, a).quests, {}, '甲读失败:内存账留空');
    const snaps = r.rt.exportPlayerLedgers();
    ok(snaps.get(a) !== undefined && 'mergeStoredQuests' in snaps.get(a)!, '甲的快照带并入标记');
    ok(snaps.get(b) !== undefined && !('mergeStoredQuests' in snaps.get(b)!), '乙的快照不带');
    fault.ids.clear();
    r.rt.step(null);
    eq(r.rt.saveWorldNow('manual'), true, '存档');
    eq(questsOfJson(rowOf(r.db, a)), { [ALCH_QUEST]: 2 }, '甲:库里 已交 保住');
    eq(questsOfJson(rowOf(r.db, b)), { [ALCH_QUEST]: 1 }, '乙:已接原样(没被甲的状态污染)');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
  const c = boot(openDb(path));
  try {
    c.join(a); c.join(b);
    eq([a, b].map((u) => c.rt.npcQuestsOf(u)?.[ALCH]), ['completed', 'accepted'], '再入场(读正常):甲已交、乙已接');
  } finally { c.shutdown([a, b]); processDies(c.roomId, [a, b]); }
});

test('FND304-6 (vi) 取舍:带标记的玩家存档前交付了新差事 ⇒ 并入(逐键取大),不是只保留库里旧值', () => {
  const other = activeNpcs().find((n) => n.quest !== undefined && n.id !== ALCH);
  if (other === undefined || other.quest === undefined) throw new Error('名册里没有第二位带差事的居民');
  const OTHER_QUEST = other.quest.id;
  /* a:库里 A=已交;内存账里已有另一位居民的差事 B 已交 ⇒ 落 {A:2, B:2}。「只保留旧值」会丢 B。
     内存账用 `setNpcTalkLedger` 直接种(与 FND304-4 b 同写法):读失败那一局的搭话会被 WS-FND-309 的入口闸拒绝,不能再靠「故障局里搭话」造出它。 */
  {
    const path = freshDbPath();
    const u = 'q304_vi_a';
    processA(path, { [u]: 'complete' });
    const { r, fault } = processB(path, [u]);
    try {
      r.join(u);
      setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: { [OTHER_QUEST]: 'completed' } });
      eq(r.rt.npcQuestsOf(u)?.[other.id], 'completed', `前置:内存里已有 ${OTHER_QUEST} 的已交`);
      fault.ids.clear();
      eq(r.rt.saveWorldNow('manual'), true, '存档');
      eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2, [OTHER_QUEST]: 2 }, '落 {A 已交, B 已交}:库里旧的保住,新交付的并入');
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
  /* b:库里 A=已交;内存里把 A 种成已接(1)⇒ 仍 2(已交不回退)。内存账直接种,理由同 a。 */
  {
    const path = freshDbPath();
    const u = 'q304_vi_b';
    processA(path, { [u]: 'complete' });
    const { r, fault } = processB(path, [u]);
    try {
      r.join(u);
      setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: { [ALCH_QUEST]: 'accepted' } });
      eq(r.rt.npcQuestsOf(u)?.[ALCH], 'accepted', '前置:内存里把 A 重新接成了已接(1)');
      fault.ids.clear();
      eq(r.rt.saveWorldNow('manual'), true, '存档');
      eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2 }, '库里 2 > 内存 1 ⇒ 仍 2,不回退');
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
  /* c:库里 A=已接(1);内存里把 A 种成已交(2)⇒ 2(新进度赢)。内存账直接种,理由同 a。 */
  {
    const path = freshDbPath();
    const u = 'q304_vi_c';
    processA(path, { [u]: 'accept' });
    const { r, fault } = processB(path, [u]);
    try {
      r.join(u);
      setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: { [ALCH_QUEST]: 'completed' } });
      eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', '前置:内存里已把 A 交了(2)');
      fault.ids.clear();
      eq(r.rt.saveWorldNow('manual'), true, '存档');
      eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2 }, '库里 1 < 内存 2 ⇒ 2(新进度赢)');
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
});

test('FND304-7 标记生命周期:离场不清(离场后再存仍保留);成功读回才清,并把库里的账并进进程内账', () => {
  const path = freshDbPath();
  const u = 'q304_vii';
  processA(path, { [u]: 'complete' });
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    setNpcTalkLedger(r.roomId, u, { inventory: {}, quests: { [ALCH_QUEST]: 'accepted' } });
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'accepted', '前置:读失败那一局内存里是已接(1)');
    fault.ids.clear();
    r.rt.leave(u);
    eq(r.rt.saveWorldNow('manual'), true, '离场之后再存一次(玩家背包非空 ⇒ 仍在导出集合里)');
    eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2 }, '离场之后的存档:库里 已交 仍在(离场即清标记会让它在这里被 1 覆盖)');
    const afterLeave = r.rt.exportPlayerLedgers().get(u);
    ok(afterLeave !== undefined && 'mergeStoredQuests' in afterLeave, '离场没清标记');
    r.join(u);
    eq(r.rt.lastQuestRestore?.error, null, '再入场:差事账读正常');
    eq(r.rt.npcQuestsOf(u)?.[ALCH], 'completed', '成功读回:库里的 已交 并进了进程内账(逐键取大),握手读口不再是已接');
    const afterRejoin = r.rt.exportPlayerLedgers().get(u);
    ok(afterRejoin !== undefined && !('mergeStoredQuests' in afterRejoin), '成功读回并对齐之后标记已清');
    eq(afterRejoin?.quests, { [ALCH_QUEST]: 2 }, '导出的账已是 已交');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND304-8 仓库层 savePlayerLedgers 的并入口径', () => {
  const A = 'quest_feed_furnace';
  const B = 'quest_first_pick';
  const save = (db: DbLike, u: string, quests: Record<string, number>, known: ReadonlySet<string> | undefined): string => {
    const snap: repo.PlayerLedgerSnapshot = known === undefined
      ? { counts: new Map(), total: 0, quests }
      : { counts: new Map(), total: 0, quests, mergeStoredQuests: known };
    repo.savePlayerLedgers(db, new Map([[u, snap]]), T0);
    return rowOf(db, u);
  };
  const db = openDb(freshDbPath());
  try {
    /* a:库里 {A:2, 名册外 ghost:1},进程内 {B:1},名册 {A,B} ⇒ {A:2,B:1},ghost 不并入。 */
    seedUser(db, 'q304_r_a', `{"$v":1,"$total":0,"$q":{"${A}":2,"quest_ghost":1}}`);
    eq(questsOfJson(save(db, 'q304_r_a', { [B]: 1 }, new Set([A, B]))), { [A]: 2, [B]: 1 }, '并入库里名册认得的 A,名册外的 ghost 丢弃');
    /* b:库里整行读不懂(坏 JSON)⇒ 没有可并入的,按进程内账写,不抛。 */
    seedUser(db, 'q304_r_b', '{坏');
    eq(questsOfJson(save(db, 'q304_r_b', { [A]: 1 }, new Set([A]))), { [A]: 1 }, '坏行:没有可并入的 ⇒ 只写进程内账,不抛');
    /* c:库里 70 个垃圾键排在 A 之前 ⇒ 名册过滤后 A 不被挤出 64 条上限。 */
    const junk: Record<string, number> = {};
    for (let i = 0; i < 70; i += 1) junk[`a${String(i).padStart(2, '0')}`] = 1;
    seedUser(db, 'q304_r_c', JSON.stringify({ $v: 1, $total: 0, $q: { ...junk, [A]: 2 } }));
    eq(questsOfJson(save(db, 'q304_r_c', {}, new Set([A]))), { [A]: 2 }, '垃圾键不上盘,真差事不被 64 条上限挤掉');
    /* d:不带并入字段 ⇒ 整行覆盖(与改前逐字节相同)。 */
    seedUser(db, 'q304_r_d', `{"$v":1,"$total":0,"$q":{"${A}":2}}`);
    eq(save(db, 'q304_r_d', { [B]: 1 }, undefined), `{"$v":1,"$total":0,"$q":{"${B}":1}}`, '无并入字段:库里的 A 被覆盖(改前行为,字节逐字相同)');
    /* e:带并入字段、库里没有 $q ⇒ 与不带字段逐字节相同。 */
    seedUser(db, 'q304_r_e', '{"$v":1,"$total":0}');
    seedUser(db, 'q304_r_e2', '{"$v":1,"$total":0}');
    eq(save(db, 'q304_r_e', { [B]: 1 }, new Set([A, B])), save(db, 'q304_r_e2', { [B]: 1 }, undefined), '库里没有 $q:有无并入字段落盘字节相同');
    /* f:库里 $v 不认识 ⇒ parsePlayerLedger 不猜 ⇒ 没有可并入的。 */
    seedUser(db, 'q304_r_f', `{"$v":99,"$q":{"${A}":2}}`);
    eq(questsOfJson(save(db, 'q304_r_f', { [B]: 1 }, new Set([A, B]))), { [B]: 1 }, '版本不认识的行不猜,不并入');
  } finally { db.close(); }
});

test('FND304-9 mergeNpcTalkQuests:逐键取大、名册外 id 与坏码丢弃、没有进程内账时不建账', () => {
  const room = 'q304_unit_room';
  const u1 = 'q304_unit_1';
  const u2 = 'q304_unit_2';
  const ids = activeNpcs().filter((n) => n.quest !== undefined).map((n) => n.quest!.id);
  const [A, B, C] = ids as [string, string, string];
  try {
    setNpcTalkLedger(room, u1, { inventory: {}, quests: { [A]: 'accepted', [B]: 'completed' } });
    const n = npcTalkMod.mergeNpcTalkQuests(room, u1, { [A]: 2, [B]: 1, [C]: 9, quest_ghost: 2 });
    eq(n, 1, '只有 A(1→2)真的变了');
    eq(npcTalkLedgerOf(room, u1).quests, { [A]: 'completed', [B]: 'completed' }, 'A 取大成已交,B 不回退,坏码 C 与名册外 ghost 丢弃');
    eq(npcTalkMod.mergeNpcTalkQuests(room, u1, { [A]: 1 }), 0, '库里更小:不动');
    eq(npcTalkMod.mergeNpcTalkQuests(room, u2, { [A]: 2 }), 0, '没有进程内账:不建账(建账是 restoreNpcTalkQuests 的事)');
    eq(npcTalkLedgerOf(room, u2).quests, {}, 'u2 仍是空账');
  } finally { forgetNpcTalk(room, u1); forgetNpcTalk(room, u2); }
});

test('FND304-10 存档写口读 users 行也失败:整个存档失败(不写坏行),下一次存档仍保住库里的 $q', () => {
  const path = freshDbPath();
  const u = 'q304_x';
  const before = processA(path, { [u]: 'complete' })[u]!;
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    ok(r.rt.lastQuestRestore?.error !== null, '前置:差事账读失败');
    fault.frames = ['savePlayerLedgers'];
    eq(r.rt.saveWorldNow('manual'), false, '写口读行失败 ⇒ 存档失败(返回 false)');
    ok(typeof r.rt.lastSaveError === 'string' && r.rt.lastSaveError.includes('自动存档失败'), `留 lastSaveError(实测 ${String(r.rt.lastSaveError)})`);
    eq(rowOf(r.db, u), before, '失败的存档不写坏行:整行逐字节不变');
    fault.frames = ['restorePlayerQuests'];
    fault.ids.clear();
    eq(r.rt.saveWorldNow('manual'), true, '写口恢复后的下一次存档成功');
    eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2 }, '成功的存档仍保住库里的 $q');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND304-11 只导出任务时，旧包无法无损重写就保留整行，不把跳过算成落库', () => {
  const db = openDb(freshDbPath());
  try {
    const originals = [
      '{"130":"2","$v":1,"$total":2}', // 旧的十进制字符串保护
      '{"130":2,"$v":1,"$total":0}', // 明细有货但总量为零
      '{"130":2,"$v":1,"$total":2,"extension":{"future":true}}',
      '{ "130":2, "$v":1, "$total":2 }',
      '{"0130":1,"130":2,"$v":1,"$total":3}',
      '{"130":1,"130":2,"$v":1,"$total":2}',
      '{"$v":1,"$total":0,"extension":"keep"}',
      '{"$v":99,"$total":0}', '{"$v":1,"130":{"toString":1}}', '{坏',
    ];
    const batch = new Map<string, repo.PlayerLedgerSnapshot>();
    const add = (u: string, raw: string, synthetic = true) => {
      seedUser(db, u, raw);
      const ledger = { counts: new Map<number, number>(), total: 0, quests: { [ALCH_QUEST]: 1 }, mainline: 2 };
      if (synthetic) repo.markRoomAssetMetadataLedger(db, u, ledger);
      batch.set(u, ledger);
    };
    originals.forEach((raw, i) => add('guard' + i, raw));
    add('canonical', '{"130":2,"$v":1,"$total":2}');
    add('newcomer', '{}');
    add('empty', '{"$v":1,"$total":0}');
    add('spent', '{"130":2,"$v":1,"$total":2}', false);
    const observed: string[] = [];
    const result = repo.savePlayerLedgers(db, batch, T0 + 10, u => observed.push(u));
    eq(result, { saved: 4, skipped: originals.length, rows: 4, dropped: 0 }, '同批逐人计数');
    eq(observed, ['spent'], '只有真实背包写入触发观察');
    originals.forEach((raw, i) => eq(rowOf(db, 'guard' + i), raw, '保原字节 ' + i));
    const empty = `{"$v":1,"$total":0,"$q":{"${ALCH_QUEST}":1},"$m":2}`;
    for (const u of ['newcomer', 'empty', 'spent']) eq(rowOf(db, u), empty, u + ' 不复活旧物');
    eq(rowOf(db, 'canonical'), `{"130":2,"$v":1,"$total":2,"$q":{"${ALCH_QUEST}":1},"$m":2}`,
      '规范旧包保留明细，仍写入新进度');
  } finally { db.close(); }
});

test('FND304-12 纯元数据来源与目标库、玩家或导出内容不一致时不得当作普通背包', () => {
  const db = openDb(freshDbPath()), other = openDb(freshDbPath());
  try {
    const original = '{"130":2,"$v":1,"$total":2}';
    const batch = new Map<string, repo.PlayerLedgerSnapshot>();
    for (const u of ['wrongDb', 'wrongUser', 'changedItems', 'changedTotal']) {
      seedUser(db, u, original);
      const ledger = { counts: new Map<number, number>(), total: 0, mainline: 2 };
      repo.markRoomAssetMetadataLedger(u === 'wrongDb' ? other : db, u === 'wrongUser' ? 'other' : u, ledger);
      if (u === 'changedItems') ledger.counts.set(130, 1);
      if (u === 'changedTotal') ledger.total = 1;
      batch.set(u, ledger);
    }
    eq(repo.savePlayerLedgers(db, batch, T0), { saved: 0, skipped: 4, rows: 0, dropped: 0 }, '拒绝换源');
    for (const u of batch.keys()) eq(rowOf(db, u), original, u + ' 保留旧行');
  } finally { other.close(); db.close(); }
});

test('FND304-13 背包首读失败但读到了差事，房间长短保存均不抹掉有物品的漂移账', () => {
  const path = freshDbPath(), u = 'q304_meta';
  processA(path, { [u]: 'accept' }); // 已登记起始包，不以新手赠品构造热账
  const { r, fault } = processB(path, [u]);
  const raw = `{"130":2,"$v":1,"$total":0,"$q":{"${ALCH_QUEST}":1}}`;
  try {
    seedUser(r.db, u, raw);
    fault.frames = ['restorePlayerLedgerWithSource'];
    r.join(u);
    ok(r.rt.lastLedgerError?.includes('模拟差事账读库失败'), '仅背包首读失败');
    eq(r.rt.exportPlayerLedgers().get(u)?.quests?.[ALCH_QUEST], 1, '实际导出任务进度');
    eq(r.bag(u), {}, '无热物料');
    fault.ids.clear();
    eq(r.rt.saveLedgerTrackNow('manual'), true, '短保存整体成功');
    eq(r.rt.lastLedgerTrackReport?.ledgerSkipped, 1, '本人库存跳过');
    eq(r.rt.lastLedgerTrackReport?.ledgerSaved, 0, '没有虚报写入');
    eq(rowOf(r.db, u), raw, '短保存保留原行');
    eq(r.rt.saveWorldNow('manual'), true, '长保存整体成功');
    eq(r.rt.lastSaveReport?.ledgerSaved, 0, '没有虚报长保存写入');
    eq(r.rt.lastSaveReport?.ledgerSkipped, 1, '长保存报告单列本人跳过,未把新进度当成已保存');
    eq(rowOf(r.db, u), raw, '长保存保留原行');
    eq(r.bag(u), {}, '保存没有将冷物品补进背包');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-304');
