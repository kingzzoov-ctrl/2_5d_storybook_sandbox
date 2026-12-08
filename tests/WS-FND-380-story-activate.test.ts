/**
 * WS-FND-380 · 故事激活:主世界名册并成 35 位、差事表与站位表灌入、账本容量 128、入口闸认得故事居民。
 *
 * ## 为什么要有这份判据
 * L1~L4 把 16 位新居民、差事结算接线、65 条差事与 195 句台词都合入了,但全部惰性:装配出的主世界里
 * `activeNpcs()` 仍是旧 19 位、差事表与站位表为空,玩家屏幕上没有任何变化。L5 在 `server/src/index.ts` 的主世界分支
 * 一次性接通。本套件钉的是「玩家屏幕上多了什么」,而不是「被 import 了」:
 * 搭话他们能接 / 交 / 送达差事,存档存得下 83 条差事码,读库故障时入口闸对他们同样生效。
 *
 * ## 期望值全部是字面量
 * 35 / 19 / 16 / 65 / 83 / 128 与各居民 id、坐标、差事号都写成字面量,不用「与实现同一个表达式」去算(那会变成自证)。
 *
 * ## 守的是
 *   1   装配主世界后 `activeNpcs()` 恰为 35 位并集(旧 19 在前、新 16 在后),差事表 65 条、站位表 16 位已灌
 *   2   基础 19 位的 id / 名字 / 站位 / `quest` 字面量仍全在、顺序仍在最前
 *   3   旧档(只含旧 18 条差事码)入场读回 18 条完好
 *   4   新差事码保存后重起进程读回不丢(真实 sqlite 临时库)
 *   5   新档(含新差事码)遇到旧名册:旧 18 条完好,新 id 被如实滤掉,不崩
 *   6   账本上限 128:常量值;130 条垃圾键只留 128;127 / 128 条不被多裁;一个玩家做完 83 条差事,保存、重起、读回 83 条全在
 *   7   活态内核仍只收旧 19 位(`LIVING_NPC_MAX_ACTIVE = 24` 装不下 35 位;新居民是静态站桩)
 *   8   站在新居民身边搭话:接取 → 交付 → 谢礼落背包 → 已交不再发奖(走真实 `assemble({ overworld: true })` 的房间与处理器)
 *   9   relay:发布者处 available → accepted,收话人处完成并发谢礼;没接过的玩家在收话人处领不到
 *  10   读库故障注入:带「差事账未读回」标记的玩家搭任何故事居民都被入口闸拦,零副作用(与旧居民一致)
 *  11   下行 NPC 帧 35 条,16 位新居民的坐标等于站位表(客户端据此摆立牌)
 *  12   无 sqlite 库(内存装配,`memory: true, db: null`)的主世界:活态内核同样只收旧 19 位、名册仍是 35 位并集
 *       (`index.ts` 里 `createNpcLive` 有三处调用;380-7 只走 sqlite 那一条,内存那一条由变异 L5-04 暴露出没人守)
 *  13   居民库不可用(预置迁移 checksum 漂移的 v7 登记行,`createNpcLive` 播种时抛错)⇒ 走 `catch` 降级的第三处调用:活态内核仍只收旧 19 位、
 *       名册仍 35 位、`console.warn` 如实说明降级(注入方式与 `WS-FND-255-8d` 同:只预置一行坏登记,不改任何源码)
 *
 * ## 写法约束
 * `shared/testing/harness.ts` 的 `test()` 不等待 async 回调,失败会被吞,所以本文件全部同步。
 * 临时库只放 `/tmp/l5_380_<pid>`。
 */

import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

import { decodeNpcFrame } from '../shared/net/delta.ts';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import {
  forgetNpcTalk, npcTalkLedgerOf, npcTalkLedgerSize, npcTalkQuestCodesOf, restoreNpcTalkQuests, setNpcTalkLedger,
} from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs, setActiveNpcs } from '../server/src/npc/defs.ts';
import type { QuestStatus } from '../server/src/npc/dialogue.ts';
import { OVERWORLD_NPCS } from '../server/src/npc/overworld_npcs.ts';
import { STORY_NPCS } from '../server/src/npc/story_npcs.ts';
import { STORY_QUESTS } from '../server/src/npc/story_quest_data.ts';
import { resetStoryWiring, setStoryWiring, storySpots, storyTable } from '../server/src/npc/story_wiring.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
/** 入口闸拒绝回执里给玩家读的那句话(与 309 / 430 同一句)。 */
const REFUSE = '账本暂时读不出来,稍后再试';

/** 基础 19 位居民字面量:[id, 名字, 站位 x, 站位 y, 差事 id(镇长无), 需求物 id, 需求数]。 */
type OldRow = readonly [string, string, number, number, string | null, number, number];
const OLD19: readonly OldRow[] = [
  ['npc_mayor', '镇长·阿岭', 260, 264, null, 0, 0],
  ['npc_carpenter', '木匠·阿榫', 243, 252, 'quest_first_pick', 101, 6],
  ['npc_smith', '铁匠·炉生', 241, 260, 'quest_iron_sword', 113, 3],
  ['npc_cook', '厨娘·桂姨', 271, 252, 'quest_berry_tea', 121, 6],
  ['npc_merchant', '杂货商·钱串', 272, 263, 'quest_grass_rope', 118, 10],
  ['npc_alchemist', '炼金师·墨瞳', 270, 275, 'quest_feed_furnace', 116, 2],
  ['npc_farmer', '农夫·禾子', 148, 268, 'quest_first_harvest', 123, 8],
  ['npc_fisher', '渔夫·老浆', 153, 268, 'quest_peach_bait', 122, 4],
  ['npc_hermit', '竹林隐士·清和', 144, 152, 'quest_bamboo_bow', 103, 8],
  ['npc_innkeeper', '汤屋老板娘·樱子', 260, 140, 'quest_spring_wood', 102, 5],
  ['npc_miko', '巫女·绯衣', 265, 140, 'quest_seal', 127, 2],
  ['npc_captain', '飞艇船长·云帆', 378, 144, 'quest_patch_blimp', 119, 6],
  ['npc_caravan', '商队头领·驼铃', 386, 264, 'quest_new_bottles', 108, 8],
  ['npc_tamer', '驯兽师·阿蛮', 391, 264, 'quest_banana', 125, 3],
  ['npc_ruins_guard', '遗迹守卫·灰', 368, 366, 'quest_ruins_watch', 116, 2],
  ['npc_scholar', '考古学者·砚书', 373, 366, 'quest_probe', 110, 2],
  ['npc_baker', '糕点师·糖霜', 274, 396, 'quest_sweet_wood', 105, 5],
  ['npc_miner', '矿工·铁生', 164, 370, 'quest_mine_entrance', 106, 10],
  ['npc_geologist', '地质学家·岩心', 169, 370, 'quest_bouncy_sample', 124, 4],
];
const OLD19_IDS: readonly string[] = OLD19.map((r) => r[0]);
const OLD18_QUESTS: readonly string[] = OLD19.flatMap((r) => (r[4] === null ? [] : [r[4]]));

/** 新 16 位居民字面量:[id, 站位 x, 站位 y];顺序 = `STORY_NPCS` 名册顺序(圣经 §8)。 */
const NEW16: readonly (readonly [string, number, number])[] = [
  ['npc_postman', 250, 247],
  ['npc_painter', 265, 243],
  ['npc_watchman', 247, 268],
  ['npc_shepherd', 236, 302],
  ['npc_meadow_keeper', 218, 306],
  ['npc_sluice', 147, 263],
  ['npc_flutist', 149, 152],
  ['npc_fox_cub', 259, 135],
  ['npc_lamplighter', 163, 365],
  ['npc_mushroom_girl', 170, 365],
  ['npc_hourglass', 385, 259],
  ['npc_cocoa', 279, 396],
  ['npc_gingerling', 273, 391],
  ['npc_starpolisher', 383, 144],
  ['npc_tick', 367, 361],
  ['npc_lighthouse', 492, 252],
];
const NEW16_IDS: readonly string[] = NEW16.map((r) => r[0]);

const TMP_ROOT = ((): string => {
  const dir = `/tmp/l5_380_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

/** 开库 + 迁移 + 房主(`assemble` 的房间要求房主在 `users` 里,与 297 / 430 同写法)。 */
function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
}
const rowOf = (db: DbLike, uid: string): string => String(db.get('users', { id: uid })?.inventory_json ?? '(无行)');
const questsOfRow = (db: DbLike, uid: string): Record<string, number> =>
  ((JSON.parse(rowOf(db, uid)) as { $q?: Record<string, number> }).$q ?? {});
/** 键排序后的浅拷贝:深比较不受插入顺序影响。 */
const sortedOf = (o: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
const junkKeys = (n: number): string[] => Array.from({ length: n }, (_, i) => `a${String(i).padStart(3, '0')}`);
const eff = (o: Out): Record<string, unknown> => (o.effect ?? {}) as Record<string, unknown>;

interface Rig {
  readonly rt: Rt;
  readonly sim: WorldSim;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  stand(uid: string, npcId: string): void;
  talk(uid: string, npcId: string): Out;
  give(uid: string, itemId: number, count: number): void;
  bag(uid: string): Items;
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
  const stand = (uid: string, npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
  };
  const give = (uid: string, itemId: number, count: number): void => {
    for (let left = count; left > 0; left -= 60) {
      const c = Math.min(60, left);
      grantSeq += 1;
      const src = `t:q380_${grantSeq}`;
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
    rt, sim, db, roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
    },
    stand,
    talk(uid, npcId): Out {
      stand(uid, npcId);
      return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
    },
    give, bag,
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
 * 注入(与 304 / 309 / 430 同手法):只让**差事账读口**读 `users` 行时抛错 —— 按调用栈含 `restorePlayerQuests` 才抛,
 * 且只对 `ids` 里的玩家抛;背包账读口与存档写口照常。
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
/** 这位玩家的存档快照是否带「差事账未读回」标记(标记本身是私有集合,只能经导出口观察)。 */
const marked = (rt: Rt, u: string): boolean => rt.exportPlayerLedgers().get(u)?.mergeStoredQuests !== undefined;
/** 玩家一侧的「账」读数:背包、进程内差事账、账本条数。放行 / 拒绝前后逐字比较用。 */
function ledgerReading(r: Rig, u: string): { bag: Items; quests: Record<string, unknown>; size: number } {
  return { bag: r.bag(u), quests: { ...npcTalkLedgerOf(r.roomId, u).quests }, size: npcTalkLedgerSize() };
}

test('FND380-1 ★ 装配主世界后 activeNpcs() 是 35 位并集(旧 19 在前、新 16 在后),差事表 65 条、站位表 16 位已灌', () => {
  const r = boot(openDb(freshDbPath()));
  try {
    const roster = activeNpcs();
    eq(roster.length, 35, '名册 35 位');
    eq(roster.map((n) => n.id), [...OLD19_IDS, ...NEW16_IDS], '旧 19 位在前(相对顺序不变),新 16 位在后(圣经 §8 顺序)');
    eq(storyTable().length, 65, '差事表已灌:65 条');
    eq(new Set(storyTable().map((q) => q.id)).size, 65, '65 条 id 互不相同');
    eq(Object.keys(storySpots()).length, 16, '站位表已灌:16 位');
    for (const [id, x, y] of NEW16) eq(storySpots()[id], { x, y }, `${id} 站位 = (${x}, ${y})`);
  } finally { r.shutdown([]); }
});

test('FND380-2 基础 19 位的 id / 名字 / 站位 / quest 字面量仍全在、顺序仍在最前', () => {
  const r = boot(openDb(freshDbPath()));
  try {
    eq(OVERWORLD_NPCS.length, 19, '基础名册本身仍是 19 位(195 钉的那份不许变)');
    const head = activeNpcs().slice(0, 19);
    eq(head.length, 19, '前 19 位存在');
    for (let i = 0; i < OLD19.length; i += 1) {
      const [id, name, x, y, qid, need, count] = OLD19[i]!;
      const n = head[i];
      eq(n?.id, id, `第 ${String(i)} 位 id`);
      eq(n?.name, name, `${id} 名字`);
      eq([n?.home.x, n?.home.y], [x, y], `${id} 站位`);
      eq(n?.quest?.id ?? null, qid, `${id} 差事 id`);
      if (qid !== null) eq([n?.quest?.needItemId, n?.quest?.needCount], [need, count], `${id} 需求物`);
    }
    eq(OLD18_QUESTS.length, 18, '前置:旧差事恰 18 条');
  } finally { r.shutdown([]); }
});

test('FND380-3 ★ 旧档(只含旧 18 条差事码)入场读回 18 条完好', () => {
  const u = 'q380_3';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const codes: Record<string, number> = {};
  OLD18_QUESTS.forEach((id, i) => { codes[id] = i % 2 === 0 ? 2 : 1; });
  repo.savePlayerLedgers(db, new Map([[u, { counts: new Map<number, number>(), total: 0, quests: codes }]]), T0);
  const r = boot(db);
  try {
    r.join(u);
    eq(sortedOf(npcTalkQuestCodesOf(r.roomId, u)), sortedOf(codes), '旧 18 条差事码原样读回(已接 / 已交混排)');
    eq(Object.keys(npcTalkQuestCodesOf(r.roomId, u)).length, 18, '恰 18 条');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND380-4 ★ 新差事码保存后重起进程读回不丢(真实 sqlite 临时库)', () => {
  const path = freshDbPath();
  const u = 'q380_4';
  const want: Record<string, number> = {
    quest_feed_furnace: 2, quest_town_main1: 2, quest_town_post1: 1, quest_finale_finale1: 2, quest_link_mail2: 1,
  };
  const db = openDb(path);
  seedUser(db, u);
  const a = boot(db);
  a.join(u);
  a.rt.step(null);
  const quests: Record<string, QuestStatus> = {};
  for (const [id, c] of Object.entries(want)) quests[id] = c === 2 ? 'completed' : 'accepted';
  setNpcTalkLedger(a.roomId, u, { inventory: {}, quests });
  eq(a.rt.saveWorldNow('manual'), true, '前置:进程 A 存档成功');
  eq(sortedOf(questsOfRow(db, u)), sortedOf(want), '落盘的 $q 含 1 条旧码 + 4 条新码(新码没被当垃圾丢掉)');
  const roomA = a.roomId;
  a.shutdown([u]); processDies(roomA, [u]);
  const b = boot(openDb(path));
  try {
    b.join(u);
    eq(sortedOf(npcTalkQuestCodesOf(b.roomId, u)), sortedOf(want), '进程 B 入场读回 5 条,新码不丢');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND380-5 ★ 新档(含新 id)遇到旧名册:旧 18 条完好,新 id 被如实滤掉,不崩', () => {
  const u = 'q380_5';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const codes: Record<string, number> = {};
  OLD18_QUESTS.forEach((id) => { codes[id] = 2; });
  for (const id of ['quest_town_main1', 'quest_town_post1', 'quest_meadow_awake', 'quest_ruins_door', 'quest_link_mail4']) codes[id] = 1;
  repo.savePlayerLedgers(db, new Map([[u, { counts: new Map<number, number>(), total: 0, quests: codes }]]), T0);
  eq(Object.keys(repo.loadPlayerLedger(db, u)?.quests ?? {}).length, 23, '前置:库里 23 条(18 旧 + 5 新)');
  const r = boot(db);
  const savedRoster = activeNpcs();
  const savedTable = storyTable();
  const savedSpots = storySpots();
  try {
    /* 模拟「旧代码的名册」:只有旧 19 位、差事表空。装配之后再换,免得被 assemble 覆盖回去。 */
    setActiveNpcs(OVERWORLD_NPCS);
    resetStoryWiring();
    r.join(u);
    const got = npcTalkQuestCodesOf(r.roomId, u);
    eq(Object.keys(got).length, 18, '旧名册下只认旧 18 条');
    for (const id of OLD18_QUESTS) eq(got[id], 2, `${id} 完好(已交)`);
    eq(got.quest_town_main1, undefined, '新 id 被如实滤掉(不进账本)');
    const direct = restoreNpcTalkQuests('q380_5_room', 'x', codes);
    eq(direct, 18, '读回口直接喂 23 条:还原 18 条,不抛');
    forgetNpcTalk('q380_5_room', 'x');
  } finally {
    setActiveNpcs(savedRoster);
    setStoryWiring({ table: savedTable, spots: savedSpots });
    r.shutdown([u]); processDies(r.roomId, [u]);
  }
});

test('FND380-6 ★ 账本上限 128:常量值;130 条垃圾键只留 128;127 / 128 条不被多裁;做完 83 条差事保存、重起、读回 83 条全在', () => {
  eq(repo.PLAYER_LEDGER_QUEST_MAX, 128, '常量字面值 128');
  const path = freshDbPath();
  const db = openDb(path);
  const counts = new Map<number, number>();
  const many = (n: number): Record<string, number> => Object.fromEntries(junkKeys(n).map((k) => [k, 2]));
  for (const id of ['q380_j127', 'q380_j128', 'q380_j129', 'q380_j130']) seedUser(db, id);
  repo.savePlayerLedgers(db, new Map([
    ['q380_j127', { counts, total: 0, quests: many(127) }],
    ['q380_j128', { counts, total: 0, quests: many(128) }],
    ['q380_j129', { counts, total: 0, quests: many(129) }],
    ['q380_j130', { counts, total: 0, quests: many(130) }],
  ]), T0);
  eq(Object.keys(questsOfRow(db, 'q380_j127')).length, 127, '127 条 ⇒ 127 条(不多裁)');
  eq(Object.keys(questsOfRow(db, 'q380_j128')).length, 128, '128 条 ⇒ 128 条(边界不多裁)');
  eq(Object.keys(questsOfRow(db, 'q380_j129')).length, 128, '129 条 ⇒ 128 条');
  eq(Object.keys(questsOfRow(db, 'q380_j130')).length, 128, '130 条 ⇒ 恰好 128 条');
  eq(Object.keys(questsOfRow(db, 'q380_j130')), junkKeys(128), '按键序保留前 128 个(落盘字节稳定)');

  /* 一个玩家做完全部 83 条(旧 18 + 新 65):保存 → 进程死 → 重起 → 读回。 */
  eq(STORY_QUESTS.length, 65, '前置:新差事 65 条');
  const u = 'q380_6_all';
  seedUser(db, u);
  const a = boot(db);
  a.join(u);
  a.rt.step(null);
  const allIds = [...OLD18_QUESTS, ...STORY_QUESTS.map((q) => q.id)];
  eq(allIds.length, 83, '前置:共 83 个差事 id');
  const quests: Record<string, QuestStatus> = {};
  for (const id of allIds) quests[id] = 'completed';
  setNpcTalkLedger(a.roomId, u, { inventory: {}, quests });
  eq(a.rt.saveWorldNow('manual'), true, '前置:进程 A 存档成功');
  const saved = questsOfRow(db, u);
  eq(Object.keys(saved).length, 83, '落盘的 $q 恰 83 条(一条不丢)');
  eq(Object.values(saved).every((c) => c === 2), true, '83 条都是码 2(已交)');
  const roomA = a.roomId;
  a.shutdown([u]); processDies(roomA, [u]);
  const b = boot(openDb(path));
  try {
    b.join(u);
    const got = npcTalkQuestCodesOf(b.roomId, u);
    eq(Object.keys(got).length, 83, '进程 B 读回 83 条');
    eq(sortedOf(got), sortedOf(Object.fromEntries(allIds.map((id) => [id, 2]))), '83 条逐键对得上');
  } finally { b.shutdown([u]); processDies(b.roomId, [u]); }
});

test('FND380-7 ★ 活态内核仍只收旧 19 位(新居民是静态站桩,不进 createNpcLive)', () => {
  const r = boot(openDb(freshDbPath()));
  try {
    const wire = r.sim.npcWirePositions();
    ok(wire !== null, '主世界挂了活态内核');
    eq((wire ?? []).map((p) => p.id), [...OLD19_IDS], '活居民恰是旧 19 位(名册顺序),一个新居民都没有');
    eq((wire ?? []).length, 19, '19 位');
  } finally { r.shutdown([]); }
});

test('FND380-8 ★ 站在新居民身边搭话:接取 → 交付 → 谢礼落背包 → 已交不再发奖(画师·阿绘 · show · 露水甜莓 ×3 → 755 金币 ×15)', () => {
  const u = 'q380_8';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    r.rt.step(null);
    const first = r.talk(u, 'npc_painter');
    eq([first.ok, first.kind], [true, 'OK'], '第 1 次搭话成功');
    const f = eff(first);
    eq([f.questId, f.questKind, f.questStatus, f.questNow, f.accepted], ['quest_town_main1', 'show', 'available', 'accepted', true], '接取:available → accepted');
    eq([f.needItemId, f.needCount, f.have], [121, 3, 0], '需求物 121 ×3,手里 0');
    eq(r.bag(u)['755'], undefined, '接取时没有谢礼');
    r.give(u, 121, 3);
    const second = r.talk(u, 'npc_painter');
    const s = eff(second);
    eq([s.questNow, s.turnedIn, s.rewardItemId, s.rewardCount], ['completed', true, 755, 15], '交付:accepted → completed,谢礼 755 金币 ×15(CR-33)');
    eq(r.bag(u)['755'], 15, '谢礼 755 金币 ×15 落进背包');
    eq(r.bag(u)['121'], 3, 'show 只看一眼不收走:121 仍 ×3');
    const before = r.bag(u);
    const third = r.talk(u, 'npc_painter');
    eq(eff(third).turnedIn, undefined, '第 3 次搭话:不再交付');
    eq(r.bag(u), before, '已交不再发奖:背包逐字不变');
    eq(npcTalkQuestCodesOf(r.roomId, u).quest_town_main1, 2, '账本里这条差事是码 2(已交)');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND380-9 ★ relay:邮差·鸽哨处 available → accepted,厨娘·桂姨处完成并发谢礼 160 ×3;没接过的玩家在收话人处领不到', () => {
  const u = 'q380_9';
  const stranger = 'q380_9_x';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  seedUser(db, stranger);
  const r = boot(db);
  try {
    r.join(u);
    r.join(stranger);
    r.rt.step(null);
    const early = r.talk(stranger, 'npc_cook');
    eq(eff(early).turnedIn, undefined, '没接过 relay 的玩家搭收话人:不算送达');
    eq(r.bag(stranger)['160'], undefined, '没有谢礼');
    const post = r.talk(u, 'npc_postman');
    const p = eff(post);
    eq([p.questId, p.questKind, p.questStatus, p.questNow, p.accepted], ['quest_town_post1', 'relay', 'available', 'accepted', true], '发布者处:available → accepted');
    eq(r.bag(u)['160'], undefined, '发布者处没有谢礼');
    const cook = r.talk(u, 'npc_cook');
    const c = eff(cook);
    eq([c.questId, c.questStatus, c.questNow, c.turnedIn, c.rewardItemId, c.rewardCount], ['quest_town_post1', 'accepted', 'completed', true, 160, 3], '收话人处:accepted → completed,谢礼 160 ×3');
    eq(r.bag(u)['160'], 3, '谢礼落进背包');
    eq(npcTalkQuestCodesOf(r.roomId, u).quest_town_post1, 2, '账本里这条 relay 是码 2');
    const before = r.bag(u);
    const again = r.talk(u, 'npc_cook');
    eq(eff(again).turnedIn, undefined, '再搭收话人:不再发奖');
    eq(r.bag(u), before, '背包逐字不变');
  } finally { r.shutdown([u, stranger]); processDies(r.roomId, [u, stranger]); }
});

test('FND380-10 ★ 读库故障注入:带「差事账未读回」标记的玩家搭故事居民被入口闸拦(与旧居民一致),零副作用;全名册 35 位无一漏网', () => {
  const path = freshDbPath();
  const u = 'q380_10';
  const db = openDb(path);
  seedUser(db, u);
  const fault: Fault = { ids: new Set([u]), frames: ['restorePlayerQuests'] };
  const r = boot(db, faultyDb(db, fault));
  try {
    r.join(u);
    ok(marked(r.rt, u), '前置:差事账读失败,带标记');
    r.rt.drainViolations();
    const before = ledgerReading(r, u);
    /* 四种角色各一位:新居民发布者(只当 giver)、新居民(giver + to)、旧居民收话人(无 quest 字段、只当 to)、旧居民对照。 */
    for (const id of ['npc_watchman', 'npc_painter', 'npc_mayor', 'npc_alchemist']) {
      r.rt.step(null);
      const out = r.talk(u, id);
      eq([out.ok, out.kind, out.reason], [false, 'INVALID', REFUSE], `${id}:被入口闸拦,话是闸的话`);
    }
    eq(ledgerReading(r, u), before, '被拦的搭话零副作用:背包 / 差事账 / 账本条数逐字不变');
    eq(r.rt.drainViolations().length, 0, '不记违规');
    eq(marked(r.rt, u), true, '读库仍坏 ⇒ 标记仍在');

    const gated: string[] = [];
    const passed: string[] = [];
    for (const n of activeNpcs()) {
      r.rt.step(null);
      const out = r.talk(u, n.id);
      if (!out.ok && out.reason === REFUSE) gated.push(n.id);
      else passed.push(n.id);
    }
    eq(passed, [], '全名册没有一位被放行(镇长是 3 条 relay 的收话人,新居民都有差事)');
    eq(gated.length, 35, '35 位全被拦');
    eq(gated, [...OLD19_IDS, ...NEW16_IDS], '被拦的集合 = 名册(逐个对得上)');
    eq(ledgerReading(r, u), before, '全名册扫完:背包 / 差事账不动(谁也没被接、没被交、没发谢礼)');
    eq(r.rt.drainViolations().length, 0, '扫完仍不记违规');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND380-11 下行 NPC 帧 35 条,16 位新居民的坐标等于站位表(客户端据此摆立牌)', () => {
  const r = boot(openDb(freshDbPath()));
  try {
    for (let i = 0; i < 30; i += 1) r.rt.step(null);
    const frame = decodeNpcFrame(r.rt.npcFrame());
    eq(frame.npcs.length, 35, '帧里 35 条');
    eq(frame.npcs.map((n) => n.id), [...OLD19_IDS, ...NEW16_IDS], '帧序 = 名册序(旧 19 在前)');
    for (const [id, x, y] of NEW16) {
      const n = frame.npcs.find((w) => w.id === id);
      eq([n?.x, n?.y], [x, y], `${id} 坐标 = 站位表 (${x}, ${y})(静态站桩,走了 30 帧也不动)`);
    }
    eq(frame.npcs.slice(19).every((n) => n.quest === undefined), true, '新居民帧里不带 quest(差事在表里,不占「一人一槽」)');
    eq(frame.npcs.slice(0, 19).filter((n) => n.quest !== undefined).length, 18, '旧居民帧里 18 位仍带 quest');
  } finally { r.shutdown([]); }
});

test('FND380-12 ★ 无 sqlite 库(内存装配)的主世界:活态内核同样只收旧 19 位,名册仍是 35 位并集', () => {
  const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null, clock: fixedClock(T0) });
  try {
    const wire = (a.host as unknown as WorldSim).npcWirePositions();
    ok(wire !== null, '内存装配的主世界也挂了活态内核');
    eq((wire ?? []).map((p) => p.id), [...OLD19_IDS], '活居民恰是旧 19 位(名册顺序),一个新居民都没有');
    eq(activeNpcs().length, 35, '名册仍是 35 位并集(活态内核只收 19 位不影响名册)');
  } finally { a.runtime.close(); }
});

test('FND380-13 ★ 居民库不可用(迁移 checksum 漂移)⇒ catch 降级的第三处 createNpcLive:活态内核仍只收旧 19 位,名册仍 35 位,warn 如实说明', () => {
  const db = openDb(freshDbPath());
  /* 预置一行漂移的 v7 登记:惰性居民库第一次写居民时拒写(LIVING_WORLD_MIGRATION_DRIFT),`createNpcLive` 的播种因此抛错,
     `index.ts` 走 catch 降级为内存居民。warn 只在装配这一小段里被截获,finally 还原,不吞别处的输出。 */
  db.insert('schema_migrations', {
    version: repo.LIVING_WORLD_MIGRATION_VERSION, name: 'ws_fnd210_living_world', checksum: 'fnv1a:deadbeef', applied_at: T0,
  });
  const warns: string[] = [];
  const origWarn = console.warn;
  console.warn = (...a: unknown[]): void => { warns.push(a.map(String).join(' ')); };
  let a: ReturnType<typeof assemble>;
  try {
    a = assemble({ overworld: true, mobs: false, db, clock: fixedClock(T0) });
  } finally { console.warn = origWarn; }
  try {
    ok(warns.some((w) => w.includes('居民库不可用') && w.includes('LIVING_WORLD_MIGRATION_DRIFT')),
      `前置:确实走了 catch 降级分支(实际 warn:${JSON.stringify(warns.map((w) => w.slice(0, 80)))})`);
    const wire = (a.host as unknown as WorldSim).npcWirePositions();
    ok(wire !== null, '降级后仍挂了活态内核(内存居民)');
    eq((wire ?? []).map((p) => p.id), [...OLD19_IDS], '降级分支的活居民也恰是旧 19 位,一个新居民都没有');
    eq(activeNpcs().length, 35, '名册仍是 35 位并集');
  } finally { a.runtime.close(); db.close(); }
});

rmSync(TMP_ROOT, { recursive: true, force: true });
report('WS-FND-380');
