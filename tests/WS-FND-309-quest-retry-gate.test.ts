/**
 * WS-FND-309 · NPC_TALK 入口闸:差事账没读回来的玩家,搭话先重试读回,仍读不回来就**拒绝**(WS-FND-304 留下的「同局重领」半边)。
 *
 * ## 修前的真缺陷(WS-FND-304 汇报点名没拦的 A'4;`/root/review/.tools/questguard_probe_f297.mts` 的 A'4 行)
 * 304 让「入场读 `$q` 失败」不再抹库里的账(房间记 `questUnread` 标记,导出时带 `mergeStoredQuests`,仓库层在写事务里并入)。
 * 但读失败的**那一局内**,进程内差事账本是空的:
 * ```text
 *   玩家再找炼金师搭话 ⇒ available → accepted;补料后再搭话 ⇒ completed / turnedIn=true
 *   背包 130(一次性谢礼)由 2 变 4
 * ```
 * 这与存档无关(库里的账保住了),是**内存账为空 + NPC_TALK 照常走**。放行后再「导出时并入取大」挡不住这一次重领(304 已证)。
 *
 * ## 修法(默认取舍,用户尚未拍板,可逆)
 * `dispatchAction` 里、预算扣减之后、处理器调用之前,只对 `NPC_TALK` 且带 `questUnread` 标记的玩家:
 * ```text
 *   先 restorePlayerQuests(actorId) 重试一次(它已幂等:进程内已有账不覆盖;成功才清标记并并入库里的账)
 *   重试成功(标记已清)⇒ 继续走处理器,按读回后的账处理
 *   重试仍失败 ⇒ 拒绝本次搭话:{ ok:false, kind:'INVALID', reason:'账本暂时读不出来,稍后再试' },不接取、不交付、不发谢礼
 * ```
 * 代价:读库故障期间该玩家无法接 / 交固定差事;背包 / 采集 / 合成 / 战斗等其它动作不受影响。
 *
 * ## 守的是
 *   1  (i)   读失败的玩家搭话 ⇒ 被拒;背包不变(130 仍是 2、材料没被扣)、账本不变、不记违规;客户端文案是人话
 *   2  (ii)  读库仍失败 ⇒ 每次搭话都拒、每次只重试一次,不累计状态(不建账、标记仍在)
 *   3  (iii) 读库恢复后再搭话 ⇒ 重试成功清标记、按读回的账返回 completed(不重发谢礼),背包 130 链 2/2/2/2/2
 *   4  (iii) 读回的是「已接」⇒ 补料后第一次搭话就交差,只发一次谢礼
 *   5  (iv)  对照:无标记玩家搭话的回执与改前逐字相同(金标准取自 da6dfeb 未改动的树),且一次都不调 restorePlayerQuests
 *   6  (v)   两个玩家互不串(一个有标记、一个正常)
 *   7  (vi)  带标记的玩家做非差事动作(采集 / 合成 / 攻击)不受影响,且一次都不重试
 *   8  (vii) 304 的存档并入行为不变(读失败那一局搭话被拒后,库里整行仍逐字节不变,下次入场仍 completed)
 *   9  (viii) 源码钉:重试只在 `join` 与 `dispatchAction` 的 NPC_TALK 入口,不在 tick / 慢帧;标记只在 `restorePlayerQuests` 里增删
 *  10  客户端把拒绝回执显示成「与 NPC 说话 ✗ <人话>」,不是静默
 *
 * 没覆盖的(写进汇报):真 better-sqlite3 的自然读失败(这里是 Proxy 注入)、真浏览器里拒绝文案的显示(这里只验文案函数)。
 *
 * ## ★ WS-FND-430 订正(上面「修法」「守的是」两段写的是 309 合入时的口径,保留作历史;现行口径以本段为准)
 * 入口闸已收窄:不再对所有 NPC_TALK 一刀切,而是按 `payload.npcId` 只拦「目标居民有差事」的搭话 ——
 * 带 `questUnread` 标记 **且** `npcHasQuestFor(payload.npcId)` 为 true(居民有差事,或证明不了他没有差事:npcId 缺失 / 非串 / 空串 / 名册里找不到)
 * 才重试一次、仍失败就拒。没有差事的居民(现行名册里只有镇长)在读库故障那一局里放行,他们的搭话路径不读写差事账。
 * 因此上文「搭话先重试读回,仍读不回来就拒绝」「读失败的玩家搭话 ⇒ 被拒」说的是**对有差事居民**的搭话;本套件的 12 条断言全部搭炼金师
 * (`payload.npcId` 恒为 `npc_alchemist`,有差事),所以收窄前后都成立,一条没改。收窄后的新口径(无差事居民放行、证明不了就拦、已完成也拦、
 * 站位绕过无效、谓词接缝)由 `tests/WS-FND-430-quest-gate-narrow.test.ts` 钉住。
 *
 * 运行:`tsx tests/WS-FND-309-quest-retry-gate.test.ts`
 */
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk, npcTalkLedgerOf, npcTalkLedgerSize } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { describeEntryReceipt } from '../client/src/net/action_entry.ts';

const T0 = 1_700_000_000_000;
const ALCH = 'npc_alchemist';
const ALCH_QUEST = 'quest_feed_furnace';
/** 拒绝回执里给玩家读的那句话(玩家可见文案,逐字钉住)。 */
const REFUSE = '账本暂时读不出来,稍后再试';

/**
 * 无标记玩家的三次搭话回执(接取 / 交差 / 再搭),**取自 da6dfeb 未改动的树**(闸还不存在时跑 `questretry_probe.mts` 抓的字节)。
 * 「与改前逐字相同」的金标准;若以后有人有意改了居民台词,在这里同步更新是正当的,闸本身不会让它们变。
 * 接取回执里的墨瞳台词已按 #420(311ec53,露水改指向它真正的配方)更新,其余字节仍是当时抓的。
 */
const GOLDEN = [
  '{"ok":true,"kind":"OK","effect":{"npcId":"npc_alchemist","npc":"炼金师·墨瞳","line":"带两簇萤光魔晶给我，我分你两滴梦境露水。露水不能直接投进炼金炉。","x":270,"y":275,"distance":1.118,"questId":"quest_feed_furnace","questTitle":"喂饱炉子","questStatus":"available","needItemId":116,"needCount":2,"have":0,"questNow":"accepted","accepted":true}}',
  '{"ok":true,"kind":"OK","effect":{"npcId":"npc_alchemist","npc":"炼金师·墨瞳","line":"想做万物奇想炼金炉？先用两块秘银矿石和一簇萤光魔晶做一块秘银魔导锭。造炉要四块锭，再加四簇魔晶和两滴露水。","x":270,"y":275,"distance":1.118,"questId":"quest_feed_furnace","questTitle":"喂饱炉子","questStatus":"accepted","needItemId":116,"needCount":2,"have":2,"questNow":"completed","turnedIn":true,"rewardItemId":130,"rewardCount":2}}',
  '{"ok":true,"kind":"OK","effect":{"npcId":"npc_alchemist","npc":"炼金师·墨瞳","line":"想做万物奇想炼金炉？先用两块秘银矿石和一簇萤光魔晶做一块秘银魔导锭。造炉要四块锭，再加四簇魔晶和两滴露水。","x":270,"y":275,"distance":1.118,"questId":"quest_feed_furnace","questTitle":"喂饱炉子","questStatus":"completed","needItemId":116,"needCount":2,"have":0,"questNow":"completed"}}',
] as const;

const TMP_ROOT = ((): string => {
  const dir = join(process.cwd(), '.data', `wsfnd309-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

/** 开库 + 迁移 + 房主(`assemble` 的房间要求房主在 `users` 里,与 304 同写法)。 */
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
  readonly sim: WorldSim;
  join(uid: string): void;
  /** 把玩家站到某位居民身边(权威位置)。 */
  stand(uid: string, npcId?: string): void;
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
  const stand = (uid: string, npcId: string = ALCH): void => {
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
      const src = `t:q309_${grantSeq}`;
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
    rt, db, roomId, sim,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
    },
    stand, talk, give, bag,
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
 * 注入(与 304 同手法):只让**差事账读口**读 `users` 行时抛错 —— 按调用栈含 `restorePlayerQuests` 才抛,
 * 且只对 `ids` 里的玩家抛;背包账读口(`restorePlayerLedger`)与存档写口照常。
 * 闸里的重试也走 `restorePlayerQuests`,所以**同一个注入同时挡住入场读与重试读**;`ids.clear()` = 读库恢复。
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

/** 数 `restorePlayerQuests` 被调了几次、对谁调的(实例属性遮住原型方法,真实现照常执行)。 */
function spyRestore(rt: Rt): string[] {
  const calls: string[] = [];
  const orig = rt.restorePlayerQuests.bind(rt);
  (rt as unknown as { restorePlayerQuests(u: string): number }).restorePlayerQuests = (u: string): number => {
    calls.push(u);
    return orig(u);
  };
  return calls;
}
/** 这位玩家的存档快照是否带「差事账未读回」标记(标记本身是私有集合,只能经导出口观察)。 */
const marked = (rt: Rt, u: string): boolean => rt.exportPlayerLedgers().get(u)?.mergeStoredQuests !== undefined;
const alchQuest = (): NonNullable<ReturnType<typeof activeNpcs>[number]['quest']> => {
  const q = activeNpcs().find((n) => n.id === ALCH)?.quest;
  if (q === undefined) throw new Error('炼金师没有差事');
  return q;
};

test('FND309-1 (i) 读失败的玩家搭话被拒:背包不变(谢礼不重领)、账本不变、不记违规(修前:同局 2→4)', () => {
  const path = freshDbPath();
  const u = 'q309_i';
  const rows = processA(path, { [u]: 'complete' });
  eq(questsOfJson(rows[u]!), { [ALCH_QUEST]: 2 }, '前置:库里 $q 是已交');
  eq(bag130Of(rows[u]!), 2, '前置:库里背包 130 是 2');
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    ok(typeof r.rt.lastQuestRestore?.error === 'string', '前置:差事账读失败');
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '前置:进程内差事账是空的(同局重领的前提)');
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const q = alchQuest();
    r.give(u, q.needItemId, q.needCount);
    const before = r.bag(u);
    eq(before['130'], 2, '前置:搭话前背包 130 是 2');
    const t1 = r.talk(u);
    const t2 = r.talk(u);
    eq(r.bag(u)['130'], 2, '★ 背包 130 仍是 2(修前:第一次搭话接取、第二次交差,2 → 4,一次性谢礼被重领)');
    eq(r.bag(u), before, '背包逐件不变(材料也没被扣)');
    for (const [i, t] of [t1, t2].entries()) {
      eq(t.ok, false, `第 ${String(i + 1)} 次搭话被拒`);
      eq(t.kind, 'INVALID', `第 ${String(i + 1)} 次的回执档位`);
      eq(t.reason, REFUSE, `第 ${String(i + 1)} 次的话是人话,且逐字如此`);
      eq(t.effect, undefined, `第 ${String(i + 1)} 次不带 effect(没说话、没报价)`);
    }
    eq(npcTalkLedgerOf(r.roomId, u).quests, {}, '账本不变:没接取、没交付');
    eq(r.rt.drainViolations().length, 0, '被拒的搭话不记违规');
    eq(calls, [u, u], '每次搭话重试一次读回');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-2 (ii) 读库仍失败:每次搭话都拒、每次只重试一次,不累计状态', () => {
  const path = freshDbPath();
  const u = 'q309_ii';
  processA(path, { [u]: 'complete' });
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    ok(marked(r.rt, u), '前置:带标记');
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const size0 = npcTalkLedgerSize();
    const bag0 = r.bag(u);
    const outs: Out[] = [];
    for (let i = 0; i < 5; i += 1) outs.push(r.talk(u));
    eq(outs.map((o) => o.ok), [false, false, false, false, false], '5 次搭话全拒(没有「第 N 次放行」)');
    eq(outs.map((o) => o.reason), [REFUSE, REFUSE, REFUSE, REFUSE, REFUSE], '每次都是同一句话');
    eq(calls.length, 5, '每次搭话恰好重试一次(不是 0 次、也不是重试多次)');
    eq(npcTalkLedgerSize(), size0, '拒绝不建账(账本条数不变)');
    eq(marked(r.rt, u), true, '标记仍在(拒绝不清标记)');
    eq(r.rt.exportPlayerLedgers().get(u)?.quests, {}, '导出的进程内差事账仍是空的');
    ok(typeof r.rt.lastQuestRestore?.error === 'string', '读失败的留痕仍在');
    eq(r.rt.drainViolations().length, 0, '5 次被拒不累计违规');
    eq(r.bag(u), bag0, '背包不变');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-3 (iii) 读库恢复后再搭话:重试成功清标记、按读回的账返回 completed,不重发谢礼(130 链 2/2/2/2/2)', () => {
  const path = freshDbPath();
  const u = 'q309_iii_a';
  const rows = processA(path, { [u]: 'complete' });
  const chain: unknown[] = [bag130Of(rows[u]!)];
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    chain.push(r.bag(u)['130']);
    ok(marked(r.rt, u), '前置:带标记');
    const calls = spyRestore(r.rt);
    fault.ids.clear();
    const q = alchQuest();
    r.give(u, q.needItemId, q.needCount);
    const t1 = r.talk(u);
    const t2 = r.talk(u);
    chain.push(r.bag(u)['130']);
    eq(r.bag(u)['130'], 2, '★ 背包 130 仍是 2(修前:没读回就当新玩家,接取 → 交差,2 → 4)');
    eq(receipt(t1).ok, true, '重试成功后搭话放行');
    eq(receipt(t1).questNow, 'completed', '第一次搭话就按读回的账:炼金师是 completed');
    ok(receipt(t1).turnedIn !== true && receipt(t2).turnedIn !== true, '两次都没有交差(不重发谢礼)');
    eq(receipt(t1).rewardItemId, undefined, '回执里没有谢礼字段');
    eq(r.bag(u)[String(q.needItemId)], q.needCount, '材料没被扣(没发生交付)');
    eq(calls, [u], '只在第一次搭话时重试了一次(标记清了之后不再重试)');
    eq(marked(r.rt, u), false, '重试成功清标记');
    eq(npcTalkLedgerOf(r.roomId, u).quests, { [ALCH_QUEST]: 'completed' }, '进程内差事账读回了库里的已交');
    eq(r.rt.lastQuestRestore?.error, null, 'lastQuestRestore.error 回到 null');
    r.rt.step(null);
    eq(r.rt.saveWorldNow('manual'), true, '存档');
    chain.push(bag130Of(rowOf(r.db, u)));
    eq(questsOfJson(rowOf(r.db, u)), { [ALCH_QUEST]: 2 }, '库里 $q 仍是已交');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  const c = boot(openDb(path));
  try {
    c.join(u);
    chain.push(c.bag(u)['130']);
  } finally { c.shutdown([u]); processDies(c.roomId, [u]); }
  eq(chain, [2, 2, 2, 2, 2], '背包 130:进程 A 末 / B 入场 / B 搭话后 / B 存档后 / C 入场');
});

test('FND309-4 (iii) 读回的是「已接」:读库恢复后补料搭话,第一次就交差、只发一次谢礼', () => {
  const path = freshDbPath();
  const u = 'q309_iii_b';
  const rows = processA(path, { [u]: 'accept' });
  eq(questsOfJson(rows[u]!), { [ALCH_QUEST]: 1 }, '前置:库里 $q 是已接');
  eq(bag130Of(rows[u]!), undefined, '前置:库里还没有 130');
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    const q = alchQuest();
    r.give(u, q.needItemId, q.needCount);
    const calls = spyRestore(r.rt);
    const early = r.talk(u);
    eq(early.ok, false, '故障未撤:搭话被拒');
    eq(r.bag(u)['130'], undefined, '被拒时没有谢礼');
    fault.ids.clear();
    const t1 = receipt(r.talk(u));
    eq(t1.questNow, 'completed', '读回的是已接 ⇒ 第一次放行的搭话就是交差(修前:没读回,被当成新差事重新接取)');
    eq(t1.turnedIn, true, '交差一次');
    eq(r.bag(u)['130'], q.rewardCount, '谢礼恰好发一次');
    const t2 = receipt(r.talk(u));
    ok(t2.turnedIn !== true, '再搭话不再交差');
    eq(r.bag(u)['130'], q.rewardCount, '谢礼仍是一份');
    eq(calls, [u, u], '被拒那次重试一次、恢复后那次重试一次,之后不再重试');
    eq(marked(r.rt, u), false, '标记清了');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-5 (iv) 对照:无标记玩家搭话的回执与改前逐字相同,且一次都不调 restorePlayerQuests', () => {
  const r = boot(openDb(freshDbPath()));
  const u = 'p1';
  try {
    seedUser(r.db, u);
    r.join(u);
    const calls = spyRestore(r.rt);
    const q = alchQuest();
    const t1 = r.talk(u);
    r.give(u, q.needItemId, q.needCount);
    const t2 = r.talk(u);
    const t3 = r.talk(u);
    eq(JSON.stringify(t1), GOLDEN[0], '第 1 次(接取)回执逐字节同改前');
    eq(JSON.stringify(t2), GOLDEN[1], '第 2 次(交差)回执逐字节同改前');
    eq(JSON.stringify(t3), GOLDEN[2], '第 3 次(已交再搭)回执逐字节同改前');
    eq(calls, [], '无标记玩家:restorePlayerQuests 一次都不调(零额外读库)');
    eq(r.bag(u)['130'], 2, '谢礼发了一次(正常路径不受影响)');
    eq(marked(r.rt, u), false, '无标记');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-6 (v) 两个玩家互不串:一个带标记被拒,另一个正常搭话照旧', () => {
  const path = freshDbPath();
  const a = 'q309_v_a';
  const b = 'q309_v_b';
  processA(path, { [a]: 'complete', [b]: 'complete' });
  const { r, fault } = processB(path, [a]);
  try {
    r.join(b);
    r.join(a);
    eq([marked(r.rt, a), marked(r.rt, b)], [true, false], '前置:只有甲带标记');
    const calls = spyRestore(r.rt);
    const q = alchQuest();
    r.give(a, q.needItemId, q.needCount);
    r.give(b, q.needItemId, q.needCount);
    const ta = r.talk(a);
    const tb1 = r.talk(b);
    const tb2 = r.talk(b);
    eq(ta.ok, false, '甲(带标记)被拒');
    eq(ta.reason, REFUSE, '甲的话');
    eq([receipt(tb1).ok, receipt(tb1).questNow], [true, 'completed'], '乙(正常)搭话放行,按乙自己读回的账是 completed');
    ok(receipt(tb1).turnedIn !== true && receipt(tb2).turnedIn !== true, '乙补料后也不重领(与 304-3 同口径)');
    eq([r.bag(a)['130'], r.bag(b)['130']], [2, 2], '两人背包 130 都还是 2');
    eq(calls, [a], '只为甲重试过读回,乙一次都没有');
    fault.ids.clear();
    const ta2 = receipt(r.talk(a));
    eq([ta2.ok, ta2.questNow], [true, 'completed'], '读库恢复后甲也放行,是 completed');
    eq(r.bag(a)['130'], 2, '甲的谢礼没被重领');
    eq(calls, [a, a], '甲恢复那次再重试一次,乙仍是 0 次');
    eq([marked(r.rt, a), marked(r.rt, b)], [false, false], '甲的标记清了,乙从未有过');
    eq(r.bag(b)['130'], 2, '乙背包不受甲的状态污染');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
});

test('FND309-7 (vi) 带标记的玩家做非差事动作(采集 / 合成 / 攻击)不受影响,且一次都不重试', () => {
  const path = freshDbPath();
  const u = 'q309_vi_u';
  const w = 'q309_vi_w';
  processA(path, { [u]: 'complete', [w]: 'complete' });
  const { r } = processB(path, [u]);
  try {
    r.join(w);
    r.join(u);
    eq([marked(r.rt, u), marked(r.rt, w)], [true, false], '前置:u 带标记、w 正常');
    const calls = spyRestore(r.rt);
    const gather = (uid: string): Out => {
      r.stand(uid, ALCH);
      const pos = r.sim.playerPosition(uid);
      if (!pos) throw new Error('没有权威位置');
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [0, 2]] as const) {
        const cx = Math.floor(pos.x) + dx;
        const cy = Math.floor(pos.y) + dy;
        if (r.sim.materials().placeBlock(cx, cy, 121).ok) return r.rt.dispatchAction(uid, RoomAction.GATHER, { x: cx, y: cy });
      }
      throw new Error('找不到能放自然资源的邻格');
    };
    const gu = gather(u);
    const gw = gather(w);
    eq([gu.ok, gu.kind, gu.effect?.objId, gu.effect?.gained], [true, 'OK', 121, 1], '采集:带标记玩家照常成功');
    eq([gw.ok, gw.kind, gw.effect?.objId, gw.effect?.gained], [true, 'OK', 121, 1], '采集:对照玩家同形');
    eq(r.bag(u)['121'], 1, '采集:背包真的 +1');

    r.give(u, 112, 2); r.give(u, 101, 1);
    const cu = r.rt.dispatchAction(u, RoomAction.CRAFT, { itemId: 155 });
    eq([cu.ok, cu.kind, cu.effect?.itemId, cu.effect?.produced], [true, 'OK', 155, 1], '合成:带标记玩家照常成功');
    eq(cu.effect?.consumed, { 101: 1, 112: 2 }, '合成:扣的料对');
    eq(r.bag(u)['155'], 1, '合成:产物入包');

    const au = r.rt.dispatchAction(u, RoomAction.ATTACK, {});
    const aw = r.rt.dispatchAction(w, RoomAction.ATTACK, {});
    eq(JSON.stringify(au), JSON.stringify(aw), '攻击动作:带标记与对照的回执逐字相同(标记不改任何非搭话动作)');
    eq(au.kind, 'NOT_IMPLEMENTED', '攻击动作:仍是现状的 NOT_IMPLEMENTED(没被闸截成别的)');
    const vu = r.rt.applyAttack(u, 0, 'mob_sheep#1');
    const vw = r.rt.applyAttack(w, 0, 'mob_sheep#1');
    eq(vu.allowed, true, '战斗入口 applyAttack:带标记玩家照常放行');
    eq(JSON.stringify(vu), JSON.stringify(vw), '战斗入口:与对照逐字相同');

    eq(calls, [], '★ 这些动作一次都没触发重试(闸只认 NPC_TALK)');
    eq(marked(r.rt, u), true, '标记没被这些动作清掉');
    eq(r.talk(u).ok, false, '做完这些动作后,搭话照旧被拒');
    eq(calls, [u], '只有那次搭话触发了重试');
  } finally { r.shutdown([u, w]); processDies(r.roomId, [u, w]); }
});

test('FND309-8 (vii) 304 的存档并入行为不变:读失败那一局搭话被拒后,库里整行逐字节不变,下次入场仍 completed', () => {
  const path = freshDbPath();
  const u = 'q309_vii';
  const before = processA(path, { [u]: 'complete' })[u]!;
  const chain: unknown[] = [bag130Of(before)];
  {
    const { r, fault } = processB(path, [u]);
    try {
      r.join(u);
      chain.push(r.bag(u)['130']);
      ok(typeof r.rt.lastQuestRestore?.error === 'string', '前置:差事账读失败');
      eq(r.talk(u).ok, false, '读失败那一局搭话被拒');
      eq(r.talk(u).ok, false, '再搭话仍被拒');
      r.rt.step(null);
      eq(r.rt.saveWorldNow('manual'), true, '故障未撤:存档成功(写口正常)');
      eq(rowOf(r.db, u), before, '★ 整行逐字节不变($q 没被抹、背包账没被动;304-2 的核心断言)');
      fault.ids.clear();
      eq(r.rt.saveWorldNow('manual'), true, '读库恢复后再存一次');
      eq(rowOf(r.db, u), before, '仍逐字节不变');
      chain.push(bag130Of(rowOf(r.db, u)));
    } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
  }
  const c = boot(openDb(path));
  try {
    c.join(u);
    eq(c.rt.npcQuestsOf(u)?.[ALCH], 'completed', '读正常的下次入场:炼金师仍是 completed');
    chain.push(c.bag(u)['130']);
    const q = alchQuest();
    c.give(u, q.needItemId, q.needCount);
    const t1 = receipt(c.talk(u));
    const t2 = receipt(c.talk(u));
    ok(t1.turnedIn !== true && t2.turnedIn !== true, '补料后搭话两次都没有交差');
    chain.push(c.bag(u)['130']);
  } finally { c.shutdown([u]); processDies(c.roomId, [u]); }
  eq(chain, [2, 2, 2, 2, 2], '背包 130:进程 A 末 / B 入场 / B 存档后 / C 入场 / C 搭话后');
});

/* ───────── 源码钉(只扫代码,剥注释:注释里写着修前的话,不剥的话「改好了」与「只在注释里写了」同形)───────── */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function walkTs(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name);
    if (ent.isDirectory()) walkTs(full, out);
    else if (ent.name.endsWith('.ts')) out.push(full);
  }
  return out;
}
/** room.ts 里某个下标落在哪个 2 空格缩进的方法里(类体里方法头的写法:`  name(` / `  private name(`)。 */
function ownerOf(code: string, idx: number): string {
  const head = /^ {2}(?:(?:private|public|protected|async|static)\s+)*([A-Za-z_$][\w$]*)\(/gm;
  let owner = '(无)';
  for (let m = head.exec(code); m !== null && m.index < idx; m = head.exec(code)) owner = m[1] ?? '(无)';
  return owner;
}
/** 某个方法体(从方法头到第一个 2 空格缩进的收尾 `}`)。 */
function bodyOf(code: string, name: string): string {
  const at = code.search(new RegExp(`^ {2}(?:(?:private|public|protected|async|static)\\s+)*${name}\\(`, 'm'));
  if (at < 0) throw new Error(`找不到方法 ${name}`);
  const end = code.indexOf('\n  }\n', at);
  return code.slice(at, end < 0 ? code.length : end);
}

test('FND309-9 (viii) 源码钉:重试只在 join 与 dispatchAction 的 NPC_TALK 入口,不在 tick / 慢帧;标记只在 restorePlayerQuests 里增删', () => {
  const SRC = join(process.cwd(), 'server', 'src');
  const room = stripComments(readFileSync(join(SRC, 'net', 'room.ts'), 'utf8'));

  const callIdx = [...room.matchAll(/\.restorePlayerQuests\(/g)].map((m) => m.index ?? -1);
  eq(callIdx.length, 2, 'room.ts 里恰有两处调用 restorePlayerQuests(入场读 + NPC_TALK 入口重试)');
  eq(callIdx.map((i) => ownerOf(room, i)).sort(), ['dispatchAction', 'join'], '两处分别在 join 与 dispatchAction 里(不在 step / 存档 / 慢帧)');
  const others = walkTs(SRC)
    .filter((f) => !f.endsWith(join('net', 'room.ts')))
    .filter((f) => stripComments(readFileSync(f, 'utf8')).includes('restorePlayerQuests'));
  eq(others, [], 'server/src 其它文件里没有任何 restorePlayerQuests(npc_talk.ts 等不自己读库)');

  const dispatch = bodyOf(room, 'dispatchAction');
  const iBudget = dispatch.indexOf('this.consumeActionBudget(actorId, action)');
  const iGate = dispatch.indexOf('this.restorePlayerQuests(actorId)');
  const iHandler = dispatch.indexOf('handler(this.actionContextFor(');
  ok(iBudget >= 0 && iGate > iBudget && iHandler > iGate, `闸在预算扣减之后、处理器调用之前(实测 预算 ${String(iBudget)} / 闸 ${String(iGate)} / 处理器 ${String(iHandler)})`);
  ok(
    /if\s*\(\s*action\s*===\s*RoomAction\.NPC_TALK\s*&&\s*this\.questUnread\.has\(actorId\)\s*\)\s*\{[^}]*this\.restorePlayerQuests\(actorId\)/.test(dispatch),
    '重试只在「动作是 NPC_TALK 且该玩家带标记」时触发(非搭话动作不查 Set、无标记玩家不重试)',
  );
  ok(
    /this\.restorePlayerQuests\(actorId\);\s*if\s*\(\s*this\.questUnread\.has\(actorId\)\s*\)\s*return\s*\{\s*ok:\s*false,\s*kind:\s*'INVALID'/.test(dispatch),
    '重试之后标记仍在 ⇒ 返回 INVALID 拒绝(判的是标记,不是 restorePlayerQuests 的返回值)',
  );

  for (const name of ['step', 'saveWorldNow']) {
    const body = bodyOf(room, name);
    ok(!body.includes('restorePlayerQuests') && !body.includes('questUnread'), `${name} 方法体里没有重试 / 标记读写(不在 tick / 存档慢帧)`);
  }
  eq(room.split('this.questUnread.add(').length - 1, 1, '标记只有一处增(restorePlayerQuests 的 catch)');
  eq(room.split('this.questUnread.delete(').length - 1, 1, '标记只有一处清(restorePlayerQuests 的成功分支;离场不清,304 的取舍)');
  eq(ownerOf(room, room.indexOf('this.questUnread.add(')), 'restorePlayerQuests', '增在 restorePlayerQuests 里');
  eq(ownerOf(room, room.indexOf('this.questUnread.delete(')), 'restorePlayerQuests', '清在 restorePlayerQuests 里');
});

test('FND309-10 客户端把拒绝回执显示成「与 NPC 说话 ✗ <人话>」,不是静默', () => {
  const path = freshDbPath();
  const u = 'q309_x';
  processA(path, { [u]: 'complete' });
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    const out = r.talk(u);
    eq(out.ok, false, '前置:搭话被拒');
    const line = describeEntryReceipt({
      action: 'NPC_TALK', ok: out.ok, kind: out.kind ?? 'INVALID',
      ...(out.reason === undefined ? {} : { reason: out.reason }),
    });
    eq(line, `与 NPC 说话 ✗ ${REFUSE}`, '客户端状态条文案:动作名 + ✗ + 服务端给的人话');
    ok(!/questUnread|restorePlayerQuests|\$q|INVALID/.test(line), '文案里没有内部词');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-11 (iii) 读回成功但库里本来没有差事账(读回 0 条):重试照样算成功,清标记、放行搭话 —— 判的是标记,不是读回条数', () => {
  const path = freshDbPath();
  const u = 'q309_xi';
  {
    const db = openDb(path);
    try { seedUser(db, u); } finally { db.close(); }
  }
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    ok(typeof r.rt.lastQuestRestore?.error === 'string', '前置:差事账读失败');
    ok(marked(r.rt, u), '前置:带标记');
    eq(r.talk(u).ok, false, '故障未撤:搭话被拒');
    fault.ids.clear();
    const calls = spyRestore(r.rt);
    const t = r.talk(u);
    eq(r.rt.lastQuestRestore?.restored, 0, '前置:这次读回 0 条(库里本来没有 $q,「真没有」与「没读回来」在返回值上同形)');
    eq([receipt(t).ok, receipt(t).questNow, receipt(t).turnedIn], [true, 'accepted', undefined], '重试成功 ⇒ 放行,新玩家正常接取(不因「读回 0 条」被当成还没读回而永远拒)');
    eq(marked(r.rt, u), false, '标记清了');
    eq(calls, [u], '只重试一次');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND309-12 (v) 两人都带标记、只恢复一个:恢复的那位放行,另一位仍被拒(标记按人清、按人判,不是全房一个开关)', () => {
  const path = freshDbPath();
  const a = 'q309_xii_a';
  const b = 'q309_xii_b';
  processA(path, { [a]: 'complete', [b]: 'complete' });
  const { r, fault } = processB(path, [a, b]);
  try {
    r.join(a);
    r.join(b);
    eq([marked(r.rt, a), marked(r.rt, b)], [true, true], '前置:两人都带标记');
    const calls = spyRestore(r.rt);
    const q = alchQuest();
    r.give(a, q.needItemId, q.needCount);
    r.give(b, q.needItemId, q.needCount);
    fault.ids.delete(a);
    const ta = r.talk(a);
    const tb = r.talk(b);
    eq([receipt(ta).ok, receipt(ta).questNow], [true, 'completed'], '甲的读库恢复 ⇒ 甲放行(标记清了),按读回的账是 completed');
    eq([tb.ok, tb.reason], [false, REFUSE], '乙的读库仍坏 ⇒ 乙仍被拒(不因甲恢复而放行,也不因乙还有标记而连累甲)');
    eq([marked(r.rt, a), marked(r.rt, b)], [false, true], '标记按人清:甲清了、乙还在');
    eq([r.bag(a)['130'], r.bag(b)['130']], [2, 2], '两人背包 130 都还是 2');
    fault.ids.delete(b);
    const tb2 = receipt(r.talk(b));
    eq([tb2.ok, tb2.questNow, tb2.turnedIn], [true, 'completed', undefined], '乙恢复后也放行,同样不重领');
    eq(r.bag(b)['130'], 2, '乙的谢礼没被重领');
    eq(calls, [a, b, b], '甲 1 次、乙 2 次;标记清了就不再重试');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-309');
