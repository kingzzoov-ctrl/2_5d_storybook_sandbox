/**
 * WS-FND-542 · CR-33 币来源之二:新手差事谢礼发启动币 755「金币」
 *
 * 为什么单拎出来测:币来源选「D + Q 两者都做」,Q = 差事谢礼。镇章开头两条差事(画师·阿绘的 `quest_town_main1`、
 * 更夫·梆子的 `quest_town_main2`)是新玩家进镇后最先能交的两条,谢礼换成各 15 枚金币,合计 30 枚,
 * 恰好够买一件最便宜的 25 枚上架物。单条差事只有一个 `reward: { itemId, count }`(`story_quests.ts` 的 `QuestView`),
 * 所以币是**替换**原来的物料谢礼,不是并发;`quest_town_main3`(164 ×2)不动。
 *
 * 本套件钉的是「玩家屏幕上多了什么」:真站在居民身边搭话,走完接取 → 交付,背包里多出 15 枚币,
 * 而不是「数据表里写了 755」。期望值全部手写字面量。
 *
 * 守的是
 *   1 静态:65 条差事里谢礼是 755 的恰好 main1 与 main2,各 15 枚;main3 仍是 164 ×2;
 *   2 show 型(画师·阿绘,露水甜莓 ×3):交付后背包 755 ×15、原谢礼 160 不再发、需求物 121 不收走;已交不再发币;
 *   3 relay 型(更夫 → 镇长):镇长处完成后背包 755 ×15;没接过的玩家在镇长处领不到;已交不再发币;
 *   4 两条合计 30 枚,不少于最便宜上架物的价(25)。
 *
 * 写法约束:`test()` 不等待 async 回调,本文件全部同步;临时库只放 `/tmp/c33_542_<pid>`。
 *
 * 运行:`tsx tests/WS-FND-542-coin-quest-reward.test.ts`(Node 22 不能直接跑 .ts)
 */

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { openNodeSqlite } from '../server/src/db/driver.sqlite.ts';
import * as repo from '../server/src/db/repo.ts';
import type { DbLike } from '../server/src/db/repo.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { forgetNpcTalk } from '../server/src/net/actions/npc_talk.ts';
import { activeNpcs } from '../server/src/npc/defs.ts';
import { STORY_QUESTS } from '../server/src/npc/story_quest_data.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

const T0 = 1_700_000_000_000;
const COIN = 755;

const TMP_ROOT = ((): string => {
  const dir = `/tmp/c33_542_${process.pid}`;
  mkdirSync(dir, { recursive: true });
  return dir;
})();
let dbSeq = 0;
const freshDbPath = (): string => { dbSeq += 1; return join(TMP_ROOT, `world_${dbSeq}.db`); };

type Rt = ReturnType<typeof assemble>['runtime'];
type Out = ReturnType<Rt['dispatchAction']>;
type SqliteDb = ReturnType<typeof openNodeSqlite>;
type Items = Record<string, number>;

function openDb(path: string): SqliteDb {
  const db = openNodeSqlite(path);
  repo.migrate(db, T0);
  if (db.get('users', { id: 'u_owner' }) === undefined) repo.createUser(db, { id: 'u_owner', displayName: '房主', nowMs: T0 });
  return db;
}
function seedUser(db: DbLike, id: string): void {
  if (db.get('users', { id }) === undefined) repo.createUser(db, { id, displayName: id, nowMs: T0 });
}
const eff = (o: Out): Record<string, unknown> => (o.effect ?? {}) as Record<string, unknown>;

let grantSeq = 0;
interface Rig {
  readonly rt: Rt;
  readonly db: SqliteDb;
  readonly roomId: string;
  join(uid: string): void;
  talk(uid: string, npcId: string): Out;
  give(uid: string, itemId: number, count: number): void;
  bag(uid: string): Items;
  shutdown(leavers: readonly string[]): void;
}

/** 装配一间主世界房间(`overworld: true` 才有 35 位居民与 65 条差事;同一个库,时钟钉死)。 */
function boot(db: SqliteDb): Rig {
  const a = assemble({ overworld: true, mobs: false, db, clock: fixedClock(T0) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const stand = (uid: string, npcId: string): void => {
    const npc = activeNpcs().find((n) => n.id === npcId);
    if (npc === undefined) throw new Error(`名册里没有 ${npcId}`);
    const at = sim.npcWirePositions()?.find((p) => p.id === npcId) ?? npc.home;
    sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
  };
  return {
    rt, db, roomId,
    join(uid): void {
      if (!rt.join({ userId: uid }).ok) throw new Error(`${uid} join 失败`);
    },
    talk(uid, npcId): Out {
      stand(uid, npcId);
      return rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId });
    },
    give(uid, itemId, count): void {
      grantSeq += 1;
      const src = `t:c33_542_${grantSeq}`;
      rt.grantItemSource(uid, src);
      const r = rt.applyInventory(uid, { ops: [{ itemId, delta: count, source: src }] });
      if (!r.allowed) throw new Error(`发料被拒 ${itemId}×${count}:${String(r.rejectCode)}`);
    },
    bag(uid): Items {
      const items = rt.inventoryOf(uid)?.items ?? {};
      const out: Items = {};
      for (const k of Object.keys(items).sort((x, y) => Number(x) - Number(y))) {
        const n = (items as Record<string, number>)[k] ?? 0;
        if (n !== 0) out[k] = n;
      }
      return out;
    },
    shutdown(leavers): void {
      for (const u of leavers) rt.leave(u);
      rt.close();
      db.close();
    },
  };
}
const processDies = (roomId: string, uids: readonly string[]): void => { for (const u of uids) forgetNpcTalk(roomId, u); };

test('FND542-1 ★ 静态:65 条差事里谢礼是 755 的恰好 main1 与 main2(各 15 枚),main3 仍是 164 ×2', () => {
  /* 怎么变红:没改 ⇒ 谢礼 755 的集合为空;多改了别的差事 ⇒ 集合多出 id;main3 被误改 ⇒ 最后一条。 */
  eq(STORY_QUESTS.length, 65, '前提:差事表 65 条');
  const coinQuests = STORY_QUESTS.filter((q) => q.reward.itemId === COIN).map((q) => `${q.id}x${q.reward.count}`);
  eq(coinQuests, ['quest_town_main1x15', 'quest_town_main2x15'], '谢礼是币的差事与件数(表序)');
  const m3 = STORY_QUESTS.find((q) => q.id === 'quest_town_main3');
  eq([m3?.reward.itemId, m3?.reward.count], [164, 2], 'main3 谢礼不动');
  ok(15 + 15 >= 25, '两条合计 30 枚,不少于最便宜上架物的价 25');
});

test('FND542-2 ★ show 型:画师·阿绘交付后背包多出 15 枚币,原谢礼 160 不再发,甜莓不收走,已交不再发币', () => {
  const u = 'c542_2';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  const r = boot(db);
  try {
    r.join(u);
    r.rt.step(null);
    const first = r.talk(u, 'npc_painter');
    eq([first.ok, eff(first).questId, eff(first).questNow], [true, 'quest_town_main1', 'accepted'], '接取');
    eq(r.bag(u)[String(COIN)], undefined, '接取时没有币');
    r.give(u, 121, 3);
    const second = r.talk(u, 'npc_painter');
    const s = eff(second);
    eq([s.questNow, s.turnedIn, s.rewardItemId, s.rewardCount], ['completed', true, COIN, 15], '交付:谢礼是 755 ×15');
    eq(r.bag(u)[String(COIN)], 15, '★ 背包里多出 15 枚币');
    eq(r.bag(u)['160'], undefined, '原谢礼 160 不再发');
    eq(r.bag(u)['121'], 3, 'show 只看一眼不收走');
    const before = r.bag(u);
    const third = r.talk(u, 'npc_painter');
    eq(eff(third).turnedIn, undefined, '第 3 次搭话不再交付');
    eq(r.bag(u), before, '已交不再发币:背包逐字不变');
  } finally { r.shutdown([u]); processDies(r.roomId, [u]); }
});

test('FND542-3 ★ relay 型:更夫处接取、镇长处送达后背包多出 15 枚币;没接过的玩家在镇长处领不到;再搭不再发', () => {
  const u = 'c542_3';
  const stranger = 'c542_3_x';
  const db = openDb(freshDbPath());
  seedUser(db, u);
  seedUser(db, stranger);
  const r = boot(db);
  try {
    r.join(u);
    r.join(stranger);
    r.rt.step(null);
    const early = r.talk(stranger, 'npc_mayor');
    eq(eff(early).turnedIn, undefined, '没接过 relay 的玩家搭镇长:不算送达');
    eq(r.bag(stranger)[String(COIN)], undefined, '没有币');
    const post = r.talk(u, 'npc_watchman');
    eq([eff(post).questId, eff(post).questNow], ['quest_town_main2', 'accepted'], '更夫处接取');
    eq(r.bag(u)[String(COIN)], undefined, '发布者处没有币');
    const mayor = r.talk(u, 'npc_mayor');
    const m = eff(mayor);
    eq([m.questId, m.questNow, m.turnedIn, m.rewardItemId, m.rewardCount], ['quest_town_main2', 'completed', true, COIN, 15], '镇长处送达:谢礼 755 ×15');
    eq(r.bag(u)[String(COIN)], 15, '★ 背包里多出 15 枚币');
    eq(r.bag(u)['151'], undefined, '原谢礼 151 不再发');
    const before = r.bag(u);
    const again = r.talk(u, 'npc_mayor');
    eq(eff(again).turnedIn, undefined, '再搭镇长不再发');
    eq(r.bag(u), before, '已交不再发币:背包逐字不变');
  } finally { r.shutdown([u, stranger]); processDies(r.roomId, [u, stranger]); }
});

report('WS-FND-542');
