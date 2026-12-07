/**
 * WS-FND-404 · L7「章末 Boss 见证」只记账:真 Boss 战端到端 + 默认关门时与改前逐位相同(V7 / L7)。
 *
 * 夹具照 `WS-FND-237`(真 `assemble({ overworld: true })`,召出果冻国王,真走 `attackMobAuthorized` 补最后一刀)。
 * 见证口径与经验、战利品同口径:击败那一刻在 24 格内、不在打盹名单、仍在房内。
 *   1 单人击败:总线上恰 1 条 `story_boss_witness`(`source` = 出手者),`storyWitnessOf` = [该 Boss]
 *   2 多人合打:在半径内的两人都入账(不只最后一击者);站远 / 打盹 / 没出手 / 已离房的四人都不入账,也不发事件
 *   3 半径是闭区间:恰好 24 格也算见证
 *   4 同一个 Boss 打倒两次、同一人两次:事件各发一条(一场一发),账里只有一条(不多记)
 *   5 默认关门:同一个玩家有 / 没有全部八条见证,逐个居民搭话的回执、头顶标记、主线视图、下行帧哈希逐位相同
 *     (门没接线 = 见证只记账不改任何出牌;将来谁把门接上,这一条会当场红)
 *
 * 基线(没有新事件 / 新导出)上这些判据落在「断言红」:总线上收不到 `story_boss_witness` / `recordStoryWitness` 不存在。
 *
 * 运行:`node tests/WS-FND-404-story-witness-boss-e2e.test.ts`(Node 22 要带 tsx 的 NODE_OPTIONS,见 lane_verify.sh)
 */
import { createHash } from 'node:crypto';

import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { assemble } from '../server/src/index.ts';
import { RoomAction } from '../server/src/net/room.ts';
import { fixedClock } from '../server/src/net/anticheat.ts';
import { NPCS, activeNpcs, setActiveNpcs } from '../server/src/npc/defs.ts';
import { REGION_DEFS, overworld } from '../shared/world/overworld.ts';
import { BOSS_BY_ID, BOSS_LIST } from '../shared/constants/bosses.ts';
import { SHARE_EXP_RADIUS } from '../shared/types/entities.ts';
import * as talk from '../server/src/net/actions/npc_talk.ts';
import type { WorldSim } from '../server/src/sim/world_sim.ts';

type Rt = ReturnType<typeof assemble>['runtime'];

const KIND = 'story_boss_witness';
const BOSS = 'boss_jelly_king';
const SWORD = 711;

const T = talk as unknown as {
  recordStoryWitness(roomId: string, actorId: string, bossId: string): boolean;
  storyWitnessOf(roomId: string, actorId: string): string[];
};
const need = (): void => {
  ok(typeof T.recordStoryWitness === 'function' && typeof T.storyWitnessOf === 'function', '前提:npc_talk 导出 recordStoryWitness / storyWitnessOf');
};

let seq = 0;
function give(rt: Rt, who: string, itemId: number): void {
  seq += 1;
  const src = `seed:${itemId}:${seq}`;
  rt.grantItemSource(who, src);
  const r = rt.applyInventory(who, { ops: [{ itemId, delta: 1, source: src }] });
  if (!r.allowed) throw new Error(`前置失败:塞不进 ${itemId}(${r.rejectCode ?? '被拒'})`);
}

function altar(): { x: number; y: number } {
  const ow = overworld();
  const site = ow.sites.find((s) => s.kind === 'altar' && REGION_DEFS.find((r) => r.id === s.region)?.biome === 'MEADOW');
  if (site === undefined) throw new Error('设计表里没有草甸祭坛');
  return { x: site.x, y: site.y };
}

interface Seen { readonly userId: unknown; readonly bossId: unknown; readonly source: string }

/** 召出果冻国王;p1 拿木剑站在祭坛东侧 2 格;并在总线上挂一个只收 `story_boss_witness` 的探针。 */
function arena() {
  const a = assemble({ overworld: true, memory: true, db: null, archiveSink: null, clock: fixedClock(1_700_000_000_000) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const seen: Seen[] = [];
  sim.bus.on(KIND, (e) => { seen.push({ userId: e.payload.userId, bossId: e.payload.bossId, source: e.source }); });
  rt.join({ userId: 'p1' });
  sim.setProfile('p1', { wearing: [SWORD] });
  const at = altar();
  give(rt, 'p1', 734);
  sim.setPlayerPos('p1', at.x + 1, at.y);
  const s = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
  if (!s.ok) throw new Error(`前置失败:召不出 Boss(${s.reason ?? ''})`);
  sim.setPlayerPos('p1', at.x + 2, at.y);
  return { rt, sim, at, roomId, seen };
}

function addPlayer(rt: Rt, sim: WorldSim, id: string, dx: number, dy: number): void {
  rt.join({ userId: id });
  sim.setProfile(id, { wearing: [SWORD] });
  const st = sim.bossRaid.stateOf(BOSS)!;
  sim.setPlayerPos(id, st.x + dx, st.y + dy);
}

/** 补最后一刀(血量压到 1,真走 `attackMobAuthorized`),再推一帧让总线投递。 */
function finish(sim: WorldSim, who: string): void {
  const st = sim.bossRaid.stateOf(BOSS)!;
  st.hp = 1;
  const out = sim.attackMobAuthorized(who, BOSS);
  ok(out.hit !== null && out.hit.events.includes(`boss:defeated:${BOSS}`), `前提:最后一刀击败了 Boss(实得 ${out.hit?.events.join('|') ?? 'null'})`);
  sim.advance(1);
}

const byUser = (xs: readonly Seen[]): string[] => xs.map((x) => String(x.userId)).sort();
const forget = (roomId: string, ids: readonly string[]): void => { for (const u of ids) talk.forgetNpcTalk(roomId, u); };

test('FND404-1 单人击败:总线上恰 1 条 story_boss_witness(source = 出手者),账里 = [该 Boss]', () => {
  need();
  const { sim, roomId, seen } = arena();
  try {
    eq(T.storyWitnessOf(roomId, 'p1'), [], '前提:击败之前没有见证');
    finish(sim, 'p1');
    eq(seen, [{ userId: 'p1', bossId: BOSS, source: 'p1' }], '恰 1 条,负载 { userId, bossId },source = userId');
    eq(T.storyWitnessOf(roomId, 'p1'), [BOSS], '订阅方把它记进了见证账');
  } finally {
    forget(roomId, ['p1']);
    setActiveNpcs(NPCS);
  }
});

test('FND404-2 多人合打:半径内的人都入账;站远 / 打盹 / 没出手 / 已离房的都不入账,也不发事件', () => {
  need();
  const { rt, sim, roomId, seen } = arena();
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
  try {
    eq(SHARE_EXP_RADIUS, 24, '前提:参战半径 24 格(冻结层)');
    addPlayer(rt, sim, 'p2', 5, 0); /* 半径内,出了手 */
    addPlayer(rt, sim, 'p3', 24.5, 0); /* 半径外,出了手 */
    addPlayer(rt, sim, 'p4', 3, 0); /* 半径内,没出手 */
    addPlayer(rt, sim, 'p5', 3, 1); /* 半径内,出了手,但在打盹 */
    addPlayer(rt, sim, 'p6', 4, 0); /* 半径内,出了手,但击败前离房 */
    ok(sim.setPlayerAfk('p5', true), '前提:p5 进入打盹');
    sim.damageBoss(BOSS, 100, 'p2');
    sim.damageBoss(BOSS, 100, 'p3');
    sim.damageBoss(BOSS, 100, 'p5');
    sim.damageBoss(BOSS, 100, 'p6');
    ok(rt.leave('p6'), '前提:p6 离开了房间');
    finish(sim, 'p1');
    eq(byUser(seen), ['p1', 'p2'], '★ 只给半径内、没打盹、仍在房内的出手者发(不只最后一击者 p1)');
    eq(T.storyWitnessOf(roomId, 'p1'), [BOSS], 'p1(最后一击)入账');
    eq(T.storyWitnessOf(roomId, 'p2'), [BOSS], 'p2(队友,不是最后一击)也入账');
    for (const u of ['p3', 'p4', 'p5', 'p6']) eq(T.storyWitnessOf(roomId, u), [], `${u} 不入账`);
  } finally {
    forget(roomId, ids);
    setActiveNpcs(NPCS);
  }
});

test('FND404-3 半径是闭区间:恰好 24 格也算见证', () => {
  need();
  const { rt, sim, roomId, seen } = arena();
  try {
    const st = sim.bossRaid.stateOf(BOSS)!;
    eq((st.x + SHARE_EXP_RADIUS) - st.x, SHARE_EXP_RADIUS, '前提:这个站位到 Boss 恰好 24 格(浮点没有误差)');
    addPlayer(rt, sim, 'p2', SHARE_EXP_RADIUS, 0);
    sim.damageBoss(BOSS, 100, 'p2');
    finish(sim, 'p1');
    eq(byUser(seen), ['p1', 'p2'], '恰好 24 格的 p2 也发');
    eq(T.storyWitnessOf(roomId, 'p2'), [BOSS], 'p2 入账');
  } finally {
    forget(roomId, ['p1', 'p2']);
    setActiveNpcs(NPCS);
  }
});

test('FND404-4 同一个 Boss 打倒两次、同一人两次:事件一场一发,账里只有一条', () => {
  need();
  const { rt, sim, at, roomId, seen } = arena();
  try {
    finish(sim, 'p1');
    eq(seen.length, 1, '第一场发 1 条');
    give(rt, 'p1', 734);
    sim.setPlayerPos('p1', at.x + 1, at.y);
    const again = rt.dispatchAction('p1', RoomAction.USE_ITEM, { itemId: 734 });
    eq(again.ok, true, `前提:能再召唤(${again.reason ?? ''})`);
    const st = sim.bossRaid.stateOf(BOSS)!;
    sim.setPlayerPos('p1', st.x + 2, st.y);
    finish(sim, 'p1');
    eq(seen.length, 2, '第二场再发 1 条(事件是一场一发)');
    eq(T.storyWitnessOf(roomId, 'p1'), [BOSS], '★ 账里仍只有一条(不多记)');
    eq(T.recordStoryWitness(roomId, 'p1', BOSS), false, '直接再记同一条 ⇒ false');
  } finally {
    forget(roomId, ['p1']);
    setActiveNpcs(NPCS);
  }
});

/** 一个玩家依次到每个居民身边搭话,收集回执、头顶标记、主线视图与下行帧哈希。 */
function readings(withWitness: boolean): { talks: string; marks: string; mainline: string; frame: string } {
  const a = assemble({ overworld: true, mobs: false, memory: true, db: null, archiveSink: null, clock: fixedClock(1_700_000_000_000) });
  const rt = a.runtime;
  const sim = a.host as unknown as WorldSim;
  const roomId = rt.state.roomId;
  const uid = 'q404';
  forget(roomId, [uid]);
  try {
    if (!rt.join({ userId: uid }).ok) throw new Error('join 失败');
    rt.step(null);
    if (withWitness) for (const b of BOSS_LIST) T.recordStoryWitness(roomId, uid, b.id);
    const talks: unknown[] = [];
    const marks: unknown[] = [];
    for (const n of activeNpcs()) {
      const live = sim.npcWirePositions()?.find((p) => p.id === n.id);
      const at = live ?? n.home;
      sim.setPlayerPos(uid, at.x + 0.5, at.y + 1.0);
      talks.push([n.id, rt.dispatchAction(uid, RoomAction.NPC_TALK, { npcId: n.id })]);
      marks.push(rt.npcStoryOf(uid));
    }
    const frame = createHash('sha1').update(rt.step(null)).digest('hex');
    return { talks: JSON.stringify(talks), marks: JSON.stringify(marks), mainline: JSON.stringify(rt.mainlineOf(uid)), frame };
  } finally {
    forget(roomId, [uid]);
  }
}

test('FND404-5 默认关门:有 / 没有全部八条见证,搭话回执、头顶标记、主线视图、下行帧哈希逐位相同', () => {
  need();
  try {
    const none = readings(false);
    const all = readings(true);
    ok(none.talks.length > 2000, `前提:真的搭了一圈话(回执串 ${none.talks.length} 字符)`);
    eq(all.talks, none.talks, '★ 逐个居民搭话的回执逐位相同');
    eq(all.marks, none.marks, '★ 头顶标记逐位相同');
    eq(all.mainline, none.mainline, '★ 主线视图逐位相同');
    eq(all.frame, none.frame, '★ 下行帧哈希相同');
  } finally {
    setActiveNpcs(NPCS);
  }
});

ok(BOSS_BY_ID.has(BOSS), '前提:果冻国王在内容表里');
report('WS-FND-404');
