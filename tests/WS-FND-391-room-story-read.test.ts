/**
 * WS-FND-391 · 房间读口 `RoomRuntime.npcStoryOf(userId)`(L6 / G48):成员门、读失败局、重启读回、表空世界。
 *
 * 口径:`npcStoryOf` 与 `npcQuestsOf` 并列(旧读口一个字符不动:284:585-586 钉着它的函数体),只多两件事:
 *   - 不在成员表里 ⇒ `null`(与 `npcQuestsOf` 同:不给外人看别人的差事);
 *   - 差事账「入场没读回来」(`questUnread`)的那一局 ⇒ `null`(如实「读不了」,不替账本编造):
 *     旧读口在那一局仍报 `available`,所以旧居民的叹号照亮、搭话被入口闸拒(309 / 430 钉着,不动);
 *     新读口若照抄,16 位新居民会在读失败局里按「可接」视角多亮、按 E 全被闸拒,比旧居民更糟。
 *   读回成功(标记清除)后下一次读就是非 null,运输层的首帧因此自然补发(见 392 / 399)。
 *
 * 守的事:
 *   1  成员门:没进房间的人 null;进了非 null;leave 之后 null
 *   2  主世界新玩家:恰 3 位可接;真搭话接下 relay 后收话人进 d(读口随真账本变)
 *   3  读失败局:npcStoryOf === null,且同局 npcQuestsOf 与基线逐字节相同(18 键 available);读回成功后非 null
 *   4  真重启读回:关服(账本随进程内存一起没)后重起同一个库,读口给出与关服前逐字相同的标记
 *   5  表空世界(默认 / 设计图)的房间:成员也是 null ⇒ 运输层一帧不发的依据
 *
 * ⚠️ 接口缺席(基线树)时运行时判存在,每条判据各自变红,而不是整套件崩。
 * ⚠️ `test()` 不等待 async,本文件全部同步。临时库只放 `/tmp/l6_391_<pid>`。
 * 运行:/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-391-room-story-read.test.ts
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
import { forgetNpcTalk } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, NPCS, setActiveNpcs } from '../server/src/npc/defs.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { resetStoryWiring } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';
import { DESIGN_SIZE } from '../shared/world/design.ts';

const T0 = 1_700_000_000_000;

interface Marks {
  readonly a: readonly string[];
  readonly d: readonly string[];
  readonly n: Readonly<Record<string, readonly [number, number]>>;
}
type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;

/** 读口(接口缺席 ⇒ 抛,让判据变红)。 */
function storyOf(rt: Rt, uid: string): Marks | null {
  const f = (rt as unknown as { npcStoryOf?: (u: string) => Marks | null }).npcStoryOf;
  if (typeof f !== 'function') throw new Error('RoomRuntime.npcStoryOf 不存在(接口缺席)');
  return f.call(rt, uid);
}

/** 旧读口在主世界里的读数:18 位带旧差事的居民全是 available(309 / 430 钉着:读失败局也是这个视图)。 */
const OLD18_AVAILABLE: Record<string, string> = Object.fromEntries(
  OVERWORLD_NPCS.filter((n) => n.quest !== undefined).map((n) => [n.id, 'available']),
);
const NEW_PLAYER: Marks = { a: ['npc_postman', 'npc_painter', 'npc_watchman'], d: [], n: {} };

const TMP_ROOT = ((): string => {
  const dir = `/tmp/l6_391_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
}

/** 注入(与 304 / 309 / 380 / 430 同手法):只让差事账读口读 `users` 行时抛错 —— 调用栈含 `restorePlayerQuests` 且 id 在 `ids` 里才抛。 */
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

function boot(db: SqliteDb, dbForRoom?: DbLike) {
  const a = assemble({ overworld: true, mobs: false, db: dbForRoom ?? db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const talk = (uid: string, npcId: string): Out => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
    rt.step(null);
    return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
  };
  return { rt, roomId, talk, shutdown: (leavers: readonly string[]): void => { for (const u of leavers) rt.leave(u); rt.close(); db.close(); } };
}
const marked = (rt: Rt, u: string): boolean => rt.exportPlayerLedgers().get(u)?.mergeStoredQuests !== undefined;
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

test('FND391-1 成员门:没进房间的人 null;进了非 null;leave 之后 null(与 npcQuestsOf 同:不给外人看别人的差事)', () => {
  const u = 'q391_1';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const r = boot(db);
  try {
    eq(storyOf(r.rt, 'q391_ghost'), null, '从没进过房间的人 ⇒ null');
    r.rt.join({ userId: u });
    eq(storyOf(r.rt, u), NEW_PLAYER, '进了房间的新玩家:恰 3 位可接');
    eq(r.rt.npcQuestsOf(u), OLD18_AVAILABLE, '对照:旧读口 18 位 available(旧读口一字不动)');
    r.rt.leave(u);
    eq(storyOf(r.rt, u), null, 'leave 之后不再是成员 ⇒ null');
  } finally { r.shutdown([]); processDies(r.roomId, [u]); }
});

test('FND391-2 真搭话推进后读口跟着真账本变:邮差接下 relay ⇒ 收话人(厨娘)进 d、邮差自己熄灭', () => {
  const u = 'q391_2';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const r = boot(db);
  try {
    r.rt.join({ userId: u });
    const out = r.talk(u, 'npc_postman');
    eq([out.ok, (out.effect as Record<string, unknown>).accepted], [true, true], '前提:真搭话接下了 quest_town_post1');
    eq(storyOf(r.rt, u), { a: ['npc_painter', 'npc_watchman'], d: ['npc_cook'], n: {} }, '邮差不再亮,厨娘(收话人)进 d');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND391-3 ★ 读失败局(WS-FND-309 / 430 那一局):npcStoryOf === null,同局 npcQuestsOf 与基线逐字节相同;读回成功后非 null', () => {
  const u = 'q391_3';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const r = boot(db, faultyDb(db, fault));
  try {
    r.rt.join({ userId: u });
    ok(marked(r.rt, u), '前提:差事账读失败,带「未读回」标记');
    eq(storyOf(r.rt, u), null, '读失败局 ⇒ null(如实「读不了」,不按「可接」视角多亮 16 位新居民)');
    eq(r.rt.npcQuestsOf(u), OLD18_AVAILABLE, '同一局旧读口不动:仍是 18 位 available(309 / 430 钉着)');
    r.rt.step(null);
    eq(storyOf(r.rt, u), null, '过一帧仍是 null(标记不会自己消失)');
    fault.ids.clear();
    r.rt.restorePlayerQuests(u);
    ok(!marked(r.rt, u), '读库恢复、重试读回成功 ⇒ 标记清除');
    eq(storyOf(r.rt, u), NEW_PLAYER, '读回成功后:非 null,新玩家 3 位可接(运输层下一个 200ms 门补发首帧靠这一步)');
    eq(r.rt.npcQuestsOf(u), OLD18_AVAILABLE, '旧读口读回后照旧');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND391-4 ★ 真重启读回:关服(进程内账本随内存一起没)后重起同一个库,读口给出与关服前逐字相同的标记', () => {
  const path = freshDbPath();
  const u = 'q391_4';
  let db = openDb(path);
  seedUser(db, u);
  let r = boot(db);
  let before: Marks | null = null;
  const roomId = r.roomId;
  try {
    r.rt.join({ userId: u });
    r.talk(u, 'npc_postman');
    r.talk(u, 'npc_painter');
    before = storyOf(r.rt, u);
    eq(before, { a: ['npc_watchman'], d: ['npc_cook'], n: { npc_painter: [121, 3] } }, '前提:邮差 relay 已接(收话人厨娘 d)、画师 show 已接(n = 露水甜莓 ×3)');
    eq(r.rt.saveWorldNow('manual'), true, '前提:存档');
  } finally { r.shutdown([u]); processDies(roomId, [u]); }
  db = openDb(path);
  r = boot(db);
  try {
    r.rt.join({ userId: u });
    eq(storyOf(r.rt, u), before, '重启重进:读口给出与关服前逐字相同的 a / d / n(差事码随存档读回)');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND391-5 表空世界(默认 / 设计图)的房间:成员也是 null ⇒ 运输层一帧不发、下行字节与改前相同的依据', () => {
  resetStoryWiring();
  setActiveNpcs(NPCS);
  const d = assemble({ memory: true, db: null, archiveSink: null, sizeCells: 48 });
  try {
    d.runtime.join({ userId: 'q391_d1' });
    eq(storyOf(d.runtime, 'q391_d1'), null, '默认世界:差事表空 ⇒ null');
  } finally { d.runtime.close(); setActiveNpcs(NPCS); }
  resetStoryWiring();
  const g = assemble({ memory: true, db: null, archiveSink: null, sizeCells: DESIGN_SIZE, design: true, mobs: false });
  try {
    g.runtime.join({ userId: 'q391_g1' });
    eq(storyOf(g.runtime, 'q391_g1'), null, '设计图世界:差事表空 ⇒ null');
  } finally { g.runtime.close(); setActiveNpcs(NPCS); resetStoryWiring(); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
resetStoryWiring();
setActiveNpcs(NPCS);
report('WS-FND-391');
