/**
 * WS-FND-430 · NPC_TALK 入口闸收窄:差事账没读回来的玩家,只在「目标居民有差事」时才被拦(WS-FND-309 的一刀切收窄)。
 *
 * ## 修前的真缺陷(GAME-VISION §5.4)
 * 309 的闸对**所有**居民一刀切:读库故障那一局里,带 `questUnread` 标记的玩家连没有差事的居民(只闲聊、不碰账本)
 * 也搭不了话,整个搭话入口被拒。闲聊根本不读写差事账,拦它没有任何保护价值,只是让玩家屏幕上「谁都不理我」。
 *
 * ## 收窄后的口径
 * ```text
 *   闸只对「带标记 且 目标居民有差事」生效;目标居民取自 payload.npcId
 *   fail-closed:npcId 缺失 / 非串 / 空串、在 activeNpcs() 里找不到 ⇒ 不能证明没有差事 ⇒ 仍走旧闸(重试一次,仍失败就拒)
 *   已完成的差事也算「有差事」(账没读回来时「已完成」是推出来的,放行会重领一次性谢礼)
 *   放行路径零账本副作用:背包 / 差事账 / 违规计数与搭话前逐字相同,且不调 restorePlayerQuests(标记原样保留)
 * ```
 *
 * ## 守的是
 *   1   带标记 + 有差事居民:与 309 完全一致(被拒、重试一次、谢礼不重领)
 *   2   带标记 + 无差事居民:放行,回执与无标记玩家逐字相同,背包 / 账本 / 违规不动,不调 restorePlayerQuests,标记仍在
 *   3   带标记 + npcId 缺失 / 非串 / 空串:仍走旧闸(每次重试一次 + 拒)
 *   4   带标记 + 名册里没有的 id:仍走旧闸
 *   5   站在有差事居民旁却报无差事居民的 id:处理器仍 INVALID(「你离 X 更近」),不能借收窄绕过;反向(站无差事旁报有差事)仍被闸拦
 *   6   进程内账已是 completed 的带标记玩家搭有差事居民:仍被拦,谢礼不重领
 *   7   两个玩家互不串;闲聊既不清标记也不连累别人;无标记玩家 / 非搭话动作一次都不进谓词
 *   8   接缝:npcHasQuestFor 对无 quest 居民 false、有 quest 居民 true、证明不了时 true(夹具名册,测完恢复)
 *   9   源码钉:重试点仍只有 join 与 dispatchAction 两处;谓词只在闸内调用一次、正极性、在标记判断之后重试之前;L5 接缝注释在
 *   10  全名册扫一遍:带标记玩家逐个搭话,被拦的恰是有差事的那 18 位(前置:主世界名册里只有镇长没差事 —— L5 激活故事居民后这条会变红,
 *       届时必须同步扩 npcHasQuestFor 并改这里的预期,这是有意的绊线)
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
import { activeNpcs, setActiveNpcs } from '../server/src/npc/defs.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const ALCH = 'npc_alchemist';
const MAYOR = 'npc_mayor';
/** 拒绝回执里给玩家读的那句话(玩家可见文案,逐字钉住;与 309 同一句)。 */
const REFUSE = '账本暂时读不出来,稍后再试';

const TMP_ROOT = ((): string => {
  const dir = join(process.cwd(), '.data', `wsfnd430-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

/** 开库 + 迁移 + 房主(`assemble` 的房间要求房主在 `users` 里,与 304 / 309 同写法)。 */
function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
}

interface Rig {
  readonly rt: Rt;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  /** 把玩家站到某位居民身边(权威位置)。 */
  stand(uid: string, npcId?: string): void;
  talk(uid: string, npcId?: string): Out;
  give(uid: string, itemId: number, count: number): void;
  bag(uid: string): Items;
  /** 接差事 → 补料(够就不补)→ 交差。 */
  complete(uid: string, npcId?: string): void;
  /** 关服:给定玩家先 leave(leave 自带一次存档),再 close。 */
  shutdown(leavers: readonly string[]): void;
}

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
      const src = `t:q430_${grantSeq}`;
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
    stand, talk, give, bag,
    complete(uid, npcId = ALCH): void {
      const q = activeNpcs().find((n) => n.id === npcId)?.quest;
      if (q === undefined) throw new Error(`${npcId} 没有差事`);
      talk(uid, npcId);
      const have = bag(uid)[String(q.needItemId)] ?? 0;
      if (have < q.needCount) give(uid, q.needItemId, q.needCount - have);
      talk(uid, npcId);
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
 * 注入(与 304 / 309 同手法):只让**差事账读口**读 `users` 行时抛错 —— 按调用栈含 `restorePlayerQuests` 才抛,
 * 且只对 `ids` 里的玩家抛;背包账读口与存档写口照常。`ids.clear()` = 读库恢复。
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

/** 进程 A:建号 → 入场 → 做完炼金师差事 → 存档 → 关服(进程内账随进程一起没)。 */
function processA(path: string, uids: readonly string[]): void {
  const r = boot(openDb(path));
  for (const u of uids) { seedUser(r.db, u); r.join(u); }
  r.rt.step(null);
  for (const u of uids) r.complete(u);
  eq(r.rt.saveWorldNow('manual'), true, '前置:进程 A 存档成功');
  r.shutdown(uids); processDies(r.roomId, uids);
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
/** 数闸里「目标居民有没有差事」的谓词被问了几次、问的是谁(私有方法,只能经断言访问)。 */
type GatePredicate = { npcHasQuestFor(npcId: unknown): boolean };
function spyGate(rt: Rt): string[] {
  const calls: string[] = [];
  const host = rt as unknown as GatePredicate;
  const orig = host.npcHasQuestFor.bind(rt);
  host.npcHasQuestFor = (npcId: unknown): boolean => {
    calls.push(String(npcId));
    return orig(npcId);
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
const npcDefOf = (id: string): NpcDef => {
  const n = activeNpcs().find((x) => x.id === id);
  if (n === undefined) throw new Error(`名册里没有 ${id}`);
  return n;
};

/** 玩家一侧的「账」读数:背包、进程内差事账、账本条数。放行 / 拒绝前后逐字比较用。 */
function ledgerReading(r: Rig, u: string): { bag: Items; quests: Record<string, unknown>; size: number } {
  return { bag: r.bag(u), quests: { ...npcTalkLedgerOf(r.roomId, u).quests }, size: npcTalkLedgerSize() };
}

test('FND430-1 带标记 + 有差事的居民:与 309 完全一致(被拒、每次只重试一次、谢礼不重领、账本 / 违规不动)', () => {
  const path = freshDbPath();
  const u = 'q430_1';
  processA(path, [u]);
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    ok(marked(r.rt, u), '前置:差事账读失败,带标记');
    const q = alchQuest();
    r.give(u, q.needItemId, q.needCount);
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const out = r.talk(u);
    eq([out.ok, out.kind, out.reason], [false, 'INVALID', REFUSE], '被拒,回执是 INVALID + 人话');
    eq(calls, [u], '重试恰好一次');
    eq(ledgerReading(r, u), before, '背包 / 差事账 / 账本条数与搭话前逐字相同');
    eq(r.bag(u)['130'], 2, '谢礼 130 仍是 2(没重领)');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '读库仍坏 ⇒ 标记仍在');
    const out2 = r.talk(u);
    eq([out2.ok, out2.reason], [false, REFUSE], '第二次仍被拒');
    eq(calls, [u, u], '每次搭话各重试一次,不累计');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND430-2 带标记 + 无差事的居民:放行 —— 回执与无标记玩家逐字相同,背包 / 账本 / 违规不动,不调 restorePlayerQuests,标记仍在', () => {
  const path = freshDbPath();
  const a = 'q430_2_a';
  const b = 'q430_2_b';
  processA(path, [a, b]);
  const { r } = processB(path, [a]);
  try {
    r.join(b);
    r.join(a);
    eq([marked(r.rt, a), marked(r.rt, b)], [true, false], '前置:只有甲带标记');
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, a);
    const def = npcDefOf(MAYOR);
    ok(def.quest === undefined, '前置:镇长没有差事');

    const ta = r.talk(a, MAYOR);
    const tb = r.talk(b, MAYOR);
    eq([ta.ok, ta.kind], [true, 'OK'], '带标记玩家与镇长闲聊:放行');
    eq(ta.effect?.npcId, MAYOR, '回执里是镇长');
    eq(ta.effect?.npc, def.name, '回执里有镇长的名字');
    ok(def.lines.includes(String(ta.effect?.line)), '台词是镇长自己的台词表里的一句');
    ok(!('questId' in (ta.effect ?? {})) && !('questStatus' in (ta.effect ?? {})), '无差事居民的回执不带差事键');
    eq(JSON.stringify(ta), JSON.stringify(tb), '带标记玩家的回执与无标记玩家(同背包同站位)逐字节相同');

    eq(calls, [], '放行路径不调 restorePlayerQuests(零读库)');
    eq(ledgerReading(r, a), before, '放行后背包 / 差事账 / 账本条数与搭话前逐字相同');
    eq(r.bag(a)['130'], 2, '背包 130 不变');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, a), true, '标记原样保留(闲聊没有读回账,也就没资格清标记)');

    for (let i = 0; i < 3; i += 1) r.rt.step(null);
    eq(calls, [], '放行之后过几帧:restorePlayerQuests 仍零调用(重试只在 join 与搭话入口,tick 里没人替带标记玩家读库)');
    eq(marked(r.rt, a), true, '过几帧之后标记仍在');
    eq(ledgerReading(r, a), before, '过几帧之后背包 / 差事账 / 账本条数仍与搭话前逐字相同');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
});

test('FND430-3 带标记 + npcId 缺失 / 非串 / 空串:证明不了没差事 ⇒ 仍走旧闸(每次重试一次 + 拒绝)', () => {
  const path = freshDbPath();
  const u = 'q430_3';
  processA(path, [u]);
  const { r, fault } = processB(path, [u]);
  try {
    r.join(u);
    r.stand(u, ALCH);
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const variants: ReadonlyArray<{ npcId?: unknown }> = [
      {}, { npcId: undefined }, { npcId: '' }, { npcId: null }, { npcId: 42 }, { npcId: true }, { npcId: { id: ALCH } }, { npcId: [ALCH] },
    ];
    variants.forEach((p, i) => {
      const out = r.rt.dispatchAction(u, RoomAction.NPC_TALK, p);
      eq([out.ok, out.kind, out.reason], [false, 'INVALID', REFUSE], `变体 ${String(i)} ${JSON.stringify(p)}:被旧闸拒(话是「账本读不出来」,不是处理器的「需要 npcId」)`);
      eq(calls.length, i + 1, `变体 ${String(i)}:到此累计重试 ${String(i + 1)} 次(每次一次)`);
    });
    eq(ledgerReading(r, u), before, '全部变体之后:背包 / 账本不动');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '读库仍坏 ⇒ 标记仍在');

    fault.ids.clear();
    const healed = r.rt.dispatchAction(u, RoomAction.NPC_TALK, {});
    eq(calls.length, variants.length + 1, '读库恢复后再来一次:仍是走旧闸重试(多一次)');
    eq(marked(r.rt, u), false, '重试成功清了标记');
    eq([healed.ok, healed.kind], [false, 'INVALID'], '旧闸放行后由处理器按缺 npcId 拒');
    ok(String(healed.reason).includes('npcId'), '处理器的拒绝话是「需要 npcId」(与旧闸的话不同 —— 证明确实走到了处理器)');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND430-4 带标记 + 名册里没有的 id:证明不了没差事 ⇒ 仍走旧闸', () => {
  const path = freshDbPath();
  const u = 'q430_4';
  processA(path, [u]);
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    r.stand(u, MAYOR);
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const ids = ['npc_ghost', 'NPC_MAYOR', ' npc_mayor', 'npc_mayor ', '__proto__', 'constructor', 'toString'];
    ids.forEach((id, i) => {
      const out = r.rt.dispatchAction(u, RoomAction.NPC_TALK, { npcId: id });
      eq([out.ok, out.kind, out.reason], [false, 'INVALID', REFUSE], `${JSON.stringify(id)}:被旧闸拒`);
      eq(calls.length, i + 1, `${JSON.stringify(id)}:累计重试 ${String(i + 1)} 次`);
    });
    eq(ledgerReading(r, u), before, '背包 / 账本不动');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '标记仍在');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND430-5 不能借收窄绕过:站在有差事居民旁却报无差事居民的 id ⇒ 处理器仍 INVALID;反向仍被闸拦', () => {
  const path = freshDbPath();
  const u = 'q430_5';
  processA(path, [u]);
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const alchName = npcDefOf(ALCH).name;

    r.stand(u, ALCH);
    const bypass = r.rt.dispatchAction(u, RoomAction.NPC_TALK, { npcId: MAYOR });
    eq([bypass.ok, bypass.kind], [false, 'INVALID'], '站炼金师旁报镇长的 id:被拒(闸放行了镇长,处理器按「你离更近」拒)');
    ok(String(bypass.reason).includes('更近') && String(bypass.reason).includes(alchName), `拒绝话指向离得更近的炼金师(实测:${String(bypass.reason)})`);
    ok(bypass.reason !== REFUSE, '拒绝话不是闸的话(闸对镇长是放行的)');
    eq(calls, [], '这一步没有重试(无差事 id 不进旧闸)');
    eq(ledgerReading(r, u), before, '背包 / 账本不动(炼金师那边的账一个字节都没碰)');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '标记仍在');

    r.stand(u, ALCH);
    const same = r.rt.dispatchAction(u, RoomAction.NPC_TALK, { npcId: ALCH });
    eq([same.ok, same.reason], [false, REFUSE], '站炼金师旁报炼金师:被闸拦');

    r.stand(u, MAYOR);
    const reverse = r.rt.dispatchAction(u, RoomAction.NPC_TALK, { npcId: ALCH });
    eq([reverse.ok, reverse.reason], [false, REFUSE], '站镇长旁报炼金师(有差事):仍被闸拦,话是闸的话');
    eq(calls, [u, u], '后两步各重试一次');
    eq(ledgerReading(r, u), before, '全程背包 / 账本不动');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND430-6 已完成的差事也算「有差事」:进程内账已是 completed 的带标记玩家搭炼金师仍被拦,谢礼不重领', () => {
  const path = freshDbPath();
  const u = 'q430_6';
  const db = openDb(path);
  const fault: Fault = { ids: new Set<string>(), frames: ['restorePlayerQuests'] };
  const r = boot(db, faultyDb(db, fault));
  try {
    seedUser(r.db, u);
    r.join(u);
    r.complete(u);
    eq(npcTalkLedgerOf(r.roomId, u).quests, { quest_feed_furnace: 'completed' }, '前置:进程内账里炼金师差事已是 completed(进程内存状态串,落库才是码 2)');
    eq(r.bag(u)['130'], 2, '前置:谢礼 130 已发一次');
    fault.ids.add(u);
    r.rt.restorePlayerQuests(u);
    ok(marked(r.rt, u), '前置:这一局中途读库坏了一次,标记上了');

    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const out = r.talk(u);
    eq([out.ok, out.kind, out.reason], [false, 'INVALID', REFUSE], '已完成的差事:仍被拦(不因「账里写着已完成」就放行)');
    eq(calls, [u], '重试一次');
    eq(ledgerReading(r, u), before, '背包 / 账本不动');
    eq(r.bag(u)['130'], 2, '谢礼不重领');
    eq(r.rt.drainViolations().length, 0, '不记违规');

    fault.ids.clear();
    const healed = r.talk(u);
    eq([healed.ok, healed.effect?.questNow, healed.effect?.turnedIn], [true, 'completed', undefined], '读库恢复:重试成功,按账返回 completed,不重发谢礼');
    eq(r.bag(u)['130'], 2, '恢复后谢礼仍是 2');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND430-7 两个玩家互不串;闲聊既不清标记也不连累别人;无标记玩家与非搭话动作一次都不进谓词', () => {
  const path = freshDbPath();
  const a = 'q430_7_a';
  const b = 'q430_7_b';
  processA(path, [a, b]);
  const { r, fault } = processB(path, [a]);
  try {
    r.join(b);
    r.join(a);
    eq([marked(r.rt, a), marked(r.rt, b)], [true, false], '前置:只有甲带标记');
    const calls = spyRestore(r.rt);
    const gate = spyGate(r.rt);
    r.rt.drainViolations();

    const tb1 = r.talk(b, MAYOR);
    const tb2 = r.talk(b, ALCH);
    eq([tb1.ok, tb2.ok], [true, true], '乙(无标记)闲聊 / 搭炼金师都照旧');
    eq([calls, gate], [[], []], '无标记玩家:restorePlayerQuests 与谓词一次都不碰(零额外开销)');
    eq(r.bag(b)['130'], 2, '乙背包 130 不变');

    const ta1 = r.talk(a, MAYOR);
    const ta2 = r.talk(a, ALCH);
    eq(ta1.ok, true, '甲(带标记)与镇长闲聊:放行');
    eq([ta2.ok, ta2.reason], [false, REFUSE], '甲搭炼金师:被拦');
    eq(calls, [a], '只为甲搭炼金师那一次重试过');
    eq(gate, [MAYOR, ALCH], '谓词只被问了甲的两次,问的是镇长与炼金师');
    eq(marked(r.rt, a), true, '闲聊 + 被拒之后甲的标记仍在');
    eq(r.bag(a)['130'], 2, '甲背包 130 不变');

    const atk = r.rt.dispatchAction(a, RoomAction.ATTACK, {});
    eq(atk.kind, 'NOT_IMPLEMENTED', '非搭话动作:与 309 一样不被闸截');
    eq(gate, [MAYOR, ALCH], '非搭话动作不进谓词');
    eq(calls, [a], '非搭话动作不重试');

    fault.ids.clear();
    const ta3 = r.talk(a, MAYOR);
    eq(ta3.ok, true, '读库恢复后甲仍可闲聊');
    eq(calls, [a], '闲聊不触发重试 ⇒ 标记还在,没被闲聊误清');
    eq(marked(r.rt, a), true, '标记只由有差事居民那一次重试清');
    const ta4 = r.talk(a, ALCH);
    eq([ta4.ok, ta4.effect?.questNow, ta4.effect?.turnedIn], [true, 'completed', undefined], '甲搭炼金师:重试成功,按读回的账是 completed,不重领');
    eq(calls, [a, a], '此时才第二次重试');
    eq(marked(r.rt, a), false, '重试成功清了标记');
    eq([r.bag(a)['130'], r.bag(b)['130']], [2, 2], '两人谢礼都还是 2');
  } finally { r.shutdown([a, b]); processDies(r.roomId, [a, b]); }
});

test('FND430-8 接缝:npcHasQuestFor 对无 quest 居民 false、有 quest 居民 true、证明不了时 true(夹具名册,测完恢复)', () => {
  const r = boot(openDb(freshDbPath()));
  const saved = activeNpcs();
  try {
    const gate = r.rt as unknown as GatePredicate;
    const fx: NpcDef[] = [
      { id: 'fx_plain', name: '闲人', home: { x: 1, y: 1 }, lines: ['甲', '乙', '丙'] },
      /* 下面两位的 id 本身就是「证明不了」的形状:名册里恰好有这样一位无差事居民时,fail-closed 也不能被名册查找绕过
         (空串 / 非串 id 的守卫与 `find` 的 `===` 结果重叠,没有这两位夹具,去掉守卫的变异是测不出来的等价变异)。 */
      { id: '', name: '空 id 的人', home: { x: 3, y: 3 }, lines: ['甲', '乙', '丙'] },
      { id: 7 as unknown as string, name: '数字 id 的人', home: { x: 4, y: 4 }, lines: ['甲', '乙', '丙'] },
      {
        id: 'fx_busy', name: '有活的人', home: { x: 2, y: 2 }, lines: ['甲', '乙', '丙'],
        quest: { id: 'quest_fx', title: '夹具差事', needItemId: 101, needCount: 1, rewardItemId: 130, rewardCount: 1 },
      },
    ];
    setActiveNpcs(fx);
    eq(gate.npcHasQuestFor('fx_plain'), false, '没有 quest 字段的居民:false(可以证明没有差事)');
    eq(gate.npcHasQuestFor('fx_busy'), true, '有 quest 的居民:true');
    eq(gate.npcHasQuestFor('fx_ghost'), true, '名册里没有:true(证明不了 ⇒ fail-closed)');
    eq(gate.npcHasQuestFor(undefined), true, 'undefined:true');
    eq(gate.npcHasQuestFor(null), true, 'null:true');
    eq(gate.npcHasQuestFor(''), true, '空串:true');
    eq(gate.npcHasQuestFor(7), true, '数字:true');
    eq(gate.npcHasQuestFor({ id: 'fx_plain' }), true, '对象:true');
    eq(gate.npcHasQuestFor('FX_PLAIN'), true, '大小写不同:true');
    setActiveNpcs([]);
    eq(gate.npcHasQuestFor('fx_plain'), true, '名册空:true(现取名册,不缓存)');
  } finally {
    setActiveNpcs(saved);
    r.shutdown([]);
  }
  eq(activeNpcs(), saved, '名册已恢复为 assemble 装配的那一份');
  eq(activeNpcs().find((n) => n.id === MAYOR)?.quest, undefined, '恢复后镇长仍无差事');
});

/* ───────── 源码钉(只扫代码,剥注释:注释里写着收窄的话,不剥的话「改好了」与「只在注释里写了」同形)───────── */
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

test('FND430-9 源码钉:重试点仍只有 join 与 dispatchAction;谓词只在闸内调用一次、正极性、在标记判断之后重试之前;L5 接缝注释在', () => {
  const SRC = join(process.cwd(), 'server', 'src');
  const raw = readFileSync(join(SRC, 'net', 'room.ts'), 'utf8');
  const room = stripComments(raw);

  const callIdx = [...room.matchAll(/\.restorePlayerQuests\(/g)].map((m) => m.index ?? -1);
  eq(callIdx.length, 2, 'room.ts 里恰有两处调用 restorePlayerQuests(入场读 + NPC_TALK 入口重试;收窄没有新增第三处)');
  eq(callIdx.map((i) => ownerOf(room, i)).sort(), ['dispatchAction', 'join'], '两处分别在 join 与 dispatchAction 里');
  const others = walkTs(SRC)
    .filter((f) => !f.endsWith(join('net', 'room.ts')))
    .filter((f) => stripComments(readFileSync(f, 'utf8')).includes('restorePlayerQuests'));
  eq(others, [], 'server/src 其它文件里没有任何 restorePlayerQuests');

  const defs = [...room.matchAll(/^ {2}(?:(?:private|public|protected)\s+)*npcHasQuestFor\(/gm)];
  eq(defs.length, 1, 'npcHasQuestFor 恰有一处定义(判据只有一个落脚点,L5 只改它)');
  const uses = [...room.matchAll(/this\.npcHasQuestFor\(/g)].map((m) => m.index ?? -1);
  eq(uses.length, 1, 'npcHasQuestFor 恰有一处调用');
  eq(uses.map((i) => ownerOf(room, i)), ['dispatchAction'], '那一处在 dispatchAction 里');

  const dispatch = bodyOf(room, 'dispatchAction');
  const iHead = dispatch.indexOf('this.questUnread.has(actorId)');
  const iPred = dispatch.indexOf('this.npcHasQuestFor(');
  const iRetry = dispatch.indexOf('this.restorePlayerQuests(actorId)');
  const iHandler = dispatch.indexOf('handler(this.actionContextFor(');
  ok(iHead >= 0 && iPred > iHead && iRetry > iPred && iHandler > iRetry,
    `顺序:标记判断 < 谓词 < 重试 < 处理器(实测 ${String(iHead)} / ${String(iPred)} / ${String(iRetry)} / ${String(iHandler)})—— 无标记玩家不付谓词的开销`);
  ok(/if\s*\(\s*this\.npcHasQuestFor\(payload\.npcId\)\s*\)\s*\{[^}]*this\.restorePlayerQuests\(actorId\)/.test(dispatch),
    '谓词为真(有差事 / 证明不了)才进重试块 —— 正极性,目标取自 payload.npcId');
  ok(/this\.restorePlayerQuests\(actorId\);\s*if\s*\(\s*this\.questUnread\.has\(actorId\)\s*\)\s*return\s*\{\s*ok:\s*false,\s*kind:\s*'INVALID'/.test(dispatch),
    '重试之后标记仍在 ⇒ INVALID(判标记,不判返回值)');

  const body = bodyOf(room, 'npcHasQuestFor');
  ok(body.includes('activeNpcs()') && body.includes('.quest'), '谓词每次现取 activeNpcs() 并看 quest 字段(不缓存第二份名册)');
  ok(!body.includes('restorePlayerQuests') && !body.includes('questUnread'), '谓词本身零读库、不碰标记');
  for (const name of ['step', 'saveWorldNow', 'join']) {
    ok(!bodyOf(room, name).includes('npcHasQuestFor'), `${name} 里没有谓词调用(不在 tick / 慢帧 / 入场)`);
  }

  const at = raw.search(/^ {2}(?:(?:private|public|protected)\s+)*npcHasQuestFor\(/m);
  const doc = raw.slice(Math.max(0, at - 4000), at);
  ok(/STORY_QUESTS/.test(doc) && /giver/.test(doc) && /\bto\b/.test(doc) && /relay/.test(doc),
    'L5 接缝注释在:点名故事差事表 STORY_QUESTS、giver / to(含 relay 收话人)—— 激活故事居民必须并上他们');
  ok(/fail-closed|证明不了/.test(doc), '注释里写明 fail-closed 的口径');
});

test('FND430-10 全名册扫一遍:带标记玩家逐个搭话,被拦的恰是有差事的居民;镇长之外全拦(L5 激活故事居民后此条会红,须同步扩谓词)', () => {
  const path = freshDbPath();
  const u = 'q430_10';
  processA(path, [u]);
  const { r } = processB(path, [u]);
  try {
    r.join(u);
    const roster = activeNpcs();
    eq(roster.filter((n) => n.quest === undefined).map((n) => n.id), [MAYOR],
      '前置:主世界名册里只有镇长没有差事(若这条红了:名册里多了没有 quest 字段的居民 —— 先确认 npcHasQuestFor 已并上故事差事表,再改本条)');
    eq(roster.length, 19, '前置:主世界名册 19 位');
    const calls = spyRestore(r.rt);
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    const gated: string[] = [];
    const passed: string[] = [];
    for (const n of roster) {
      const out = r.talk(u, n.id);
      if (!out.ok && out.reason === REFUSE) gated.push(n.id);
      else passed.push(n.id);
    }
    eq(passed, [MAYOR], '放行的恰是镇长');
    eq(gated.length, 18, '被闸拦的是其余 18 位有差事的居民');
    eq(gated, roster.filter((n) => n.quest !== undefined).map((n) => n.id), '被拦的集合 = 有 quest 的居民(逐个对得上)');
    eq(calls.length, 18, '每个被拦的居民各重试一次,镇长没有');
    eq(ledgerReading(r, u), before, '全名册扫完:背包 / 差事账不动(谁也没被接、没被交、没发谢礼)');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '标记仍在');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-430');
