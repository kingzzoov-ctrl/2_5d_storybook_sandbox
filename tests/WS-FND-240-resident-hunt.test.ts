/**
 * WS-FND-240 · 居民狩猎端口(活态世界 G4 的最后一块):镇外营地边上的居民会去打怪,战利品进居民自己的库存。
 *
 * 此前 `npc_live.ts` 对内核的 `nearestMob()` 永远答「没有」、`hunt()` 永远答「没赢」,
 * 所以内核里的 HUNT 行为从来选不中 —— 居民只会砍树、合成、吃东西,碰都不碰怪。
 * 做法照 232(采集口)的写法:世界把三个**可选**的狩猎口(`mobsWithin` / `mobOf` / `slayMob`)交给 `createNpcLive`,
 * 三个都给才接通;少给任何一个 ⇒ 狩猎端口回答「没有」,与此前逐位相同(221 / 232 / 241 的假世界判据不受影响)。
 *
 * 守的是「物品守恒」「不抢玩家」「口径不漂」:
 *   1 胜负是纯函数、确定性:不读随机数;等级差与血量决定输赢,输了不白打(扣血、怪不死、不出货)
 *   2 能打的猎物 = 敌对 / 淘气且有经验的怪;可驯养的、坐骑、打不死的、宝箱怪、精英一律不碰
 *   3 目标选择:取最近的合格猎物;玩家身边的怪不抢(`HUNT_PLAYER_KEEPOUT`);两位居民不挑同一只(预订);
 *     同一位居民再问仍给原目标;放弃 / 走远 / 超时 / 怪没了都会释放
 *   4 结算:赢了才叫世界把怪摘掉并出货(掉落与玩家打死同一张表、同一个种子),经验 = 怪经验 × `HUNT_XP_SHARE`(取整);
 *     输了 / 怪已没了 / 有玩家贴着 ⇒ 不叫世界摘怪
 *   5 适配层:三个口缺一个 ⇒ 不狩猎(与采集口同一条纪律);给齐 ⇒ 居民真的去打,库存与掉落账逐项对得上,同种子确定
 *   6 主世界(`WorldSim.npcLiveWorld()`):居民打死的怪不给玩家发经验、不在地上落东西,掉落进居民库存;可驯养的羊不碰
 *   7 旧注释「狩猎端口仍一律回答没有」已改正
 *
 * 运行:`tsx tests/WS-FND-240-resident-hunt.test.ts`(Node 22 不能直接跑 .ts)
 */
import { readFileSync } from 'node:fs';
import { test, ok, eq, near, mulberry32, report } from '../shared/testing/harness.ts';
import { MOB_LIST } from '../shared/constants/mobs.ts';
import { MobBehavior } from '../shared/types/entities.ts';
import {
  HUNT_HP_PENALTY_BELOW, HUNT_LOSS_BASE, HUNT_LOSS_ON_DEFEAT, HUNT_LOSS_PER_LEVEL, HUNT_PLAYER_KEEPOUT,
  HUNT_RESERVE_MS, HUNT_WIN_EDGE_LEVELS, HUNT_XP_SHARE,
  createHuntScanner, huntOutcome, isResidentPrey,
  type HuntMobView, type HuntRead, type HuntScanner,
} from '../server/src/npc/hunt_scan.ts';
import { HARVEST_RESERVE_MS } from '../server/src/npc/harvest_scan.ts';
import { createNpcLive, type NpcLive, type NpcLiveWorld } from '../server/src/npc/npc_live.ts';
import { NPC_TICK_MS } from '../server/src/npc/npc_sim.ts';
import type { ItemStack } from '../server/src/npc/livingworld_types.ts';
import type { NpcDef } from '../server/src/npc/defs.ts';
import { rollMobDrops } from '../server/src/mobs/drops.ts';
import { MOB_CORPSE_FRAMES } from '../server/src/mobs/host.ts';
import { WorldSim } from '../server/src/sim/world_sim.ts';

/* ═════════════════════ 假世界 ═════════════════════ */

interface FakeMob {
  id: string; x: number; y: number; level: number; behavior: MobBehavior; exp: number; drops: ItemStack[]; alive: boolean;
}

function fakeMob(id: string, x: number, y: number, over: Partial<FakeMob> = {}): FakeMob {
  return {
    id, x, y, level: 2, behavior: MobBehavior.MISCHIEVOUS, exp: 25,
    drops: [{ itemId: 119, count: 2 }, { itemId: 701, count: 1 }], alive: true, ...over,
  };
}

const viewOf = (m: FakeMob): HuntMobView => ({ mobId: m.id, x: m.x, y: m.y, level: m.level, behavior: m.behavior, exp: m.exp });

/** 假世界的狩猎读写口:`slain` 记下被摘掉的怪(按顺序),判据用它数「世界到底摘了几只」。 */
function huntRead(mobs: FakeMob[], players: { x: number; y: number }[]): HuntRead & { slain: string[] } {
  const slain: string[] = [];
  return {
    slain,
    mobsWithin: (x, y, maxDist) => mobs.filter((m) => m.alive && Math.hypot(m.x - x, m.y - y) <= maxDist).map(viewOf),
    mobOf: (id) => {
      const m = mobs.find((q) => q.id === id && q.alive);
      return m === undefined ? null : viewOf(m);
    },
    slayMob: (id) => {
      const m = mobs.find((q) => q.id === id && q.alive);
      if (m === undefined) return null;
      m.alive = false;
      slain.push(id);
      return { drops: m.drops.map((d) => ({ ...d })), exp: m.exp };
    },
    players: () => players,
  };
}

/* ═════════════════════ 1 胜负 ═════════════════════ */

test('FND240-1 胜负是确定性的纯函数:等级差与血量定输赢;赢的掉血随等级差单调;输了掉血固定;坏数不出 NaN', () => {
  /* [居民等级, 血量比, 怪等级, 赢?] —— 有效等级差 = 居民 − 怪 − (血量 < 0.75 ? 2 : 0),≥ −2 才赢 */
  const table: [number, number, number, boolean][] = [
    [6, 1, 2, true],      /* 高 4 级 */
    [5, 1, 5, true],      /* 同级 */
    [5, 1, 7, true],      /* 低 2 级:边界,赢 */
    [5, 1, 8, false],     /* 低 3 级:输 */
    [5, 0.75, 6, true],   /* 血量恰好 0.75:不扣罚,有效 −1,赢 */
    [5, 0.7, 6, false],   /* 血量 < 0.75:罚 2 级,有效 −3,输 */
    [5, 0.7, 5, true],    /* 罚后有效 −2:边界,赢 */
    [8, 0.5, 2, true],    /* 血量下限也打得过弱怪 */
  ];
  for (const [n, hp, m, want] of table) eq(huntOutcome(n, hp, m).won, want, `居民 ${n} 级 / 血 ${hp} / 怪 ${m} 级 ⇒ ${want ? '赢' : '输'}`);
  eq(HUNT_WIN_EDGE_LEVELS, 2, '边界 = 2 级(与内核 `NPC_HUNT_MAX_LEVEL_GAP` 同一个数:内核只放行低 2 级以内的怪)');
  eq(HUNT_HP_PENALTY_BELOW, 0.75, '血量罚的门槛');

  near(huntOutcome(6, 1, 2).hpLossRatio, HUNT_LOSS_BASE, 1e-9, '赢且比怪高 ⇒ 只掉底噪');
  near(huntOutcome(5, 1, 5).hpLossRatio, HUNT_LOSS_BASE, 1e-9, '赢且同级 ⇒ 只掉底噪');
  near(huntOutcome(5, 1, 7).hpLossRatio, HUNT_LOSS_BASE + 2 * HUNT_LOSS_PER_LEVEL, 1e-9, '赢且怪高 2 级 ⇒ 底噪 + 2 级的量');
  near(huntOutcome(5, 1, 7).hpLossRatio, 0.19, 1e-9, '字面量:0.05 + 2 × 0.07');
  eq(huntOutcome(5, 1, 8).hpLossRatio, HUNT_LOSS_ON_DEFEAT, '输了 ⇒ 固定掉 0.4');
  eq(HUNT_LOSS_ON_DEFEAT, 0.4, '字面量');
  let prev = -1;
  for (let m = 1; m <= 7; m += 1) {
    const r = huntOutcome(5, 1, m);
    ok(r.won, `前提:怪 ${m} 级打得赢`);
    ok(r.hpLossRatio >= prev - 1e-12, `怪越强赢得越吃力:${m} 级掉 ${r.hpLossRatio} ≥ 上一级 ${prev}`);
    prev = r.hpLossRatio;
  }

  const a = huntOutcome(6, 0.9, 4);
  const b = huntOutcome(6, 0.9, 4);
  eq(b, a, '同参数 ⇒ 同结果(不读随机数)');

  for (const [n, hp, m] of [[Number.NaN, 1, 2], [5, Number.NaN, 2], [5, 1, Number.NaN], [Infinity, 1, 2], [5, -3, 2], [5, 9, 2]] as const) {
    const r = huntOutcome(n, hp, m);
    ok(Number.isFinite(r.hpLossRatio) && r.hpLossRatio >= 0 && r.hpLossRatio <= 1, `坏数 (${n}, ${hp}, ${m}) 的掉血仍是 [0,1] 内的有限数:${r.hpLossRatio}`);
  }
  eq(huntOutcome(5, 1, Number.NaN).won, false, '怪等级是坏数 ⇒ 不算赢');
  eq(huntOutcome(Number.NaN, 1, 2).won, false, '居民等级是坏数 ⇒ 不算赢');
});

/* ═════════════════════ 2 猎物 ═════════════════════ */

test('FND240-2 能打的猎物:敌对 / 淘气且有经验;可驯养的、坐骑、打不死的、宝箱怪、精英、零经验一律不碰', () => {
  eq(isResidentPrey(MobBehavior.HOSTILE, 45), true, '敌对 + 有经验');
  eq(isResidentPrey(MobBehavior.MISCHIEVOUS, 25), true, '淘气 + 有经验');
  for (const b of [MobBehavior.TAMEABLE, MobBehavior.MOUNT, MobBehavior.PASSIVE_UNKILLABLE, MobBehavior.TREASURE_TRICKSTER, MobBehavior.HOSTILE_ELITE]) {
    eq(isResidentPrey(b, 100), false, `${b} 不是猎物`);
  }
  eq(isResidentPrey(MobBehavior.HOSTILE, 0), false, '零经验的不打(经验是打它的理由)');
  eq(isResidentPrey(MobBehavior.HOSTILE, Number.NaN), false, '经验是坏数 ⇒ 不打');

  const prey = (id: string): boolean => {
    const row = MOB_LIST.find((m) => m.id === id);
    ok(row !== undefined, `前提:内容表里有 ${id}`);
    return row === undefined ? false : isResidentPrey(row.behavior, row.exp);
  };
  eq(prey('mob_slime_green'), true, '史莱姆(淘气)');
  eq(prey('mob_boar'), true, '野猪(敌对)');
  eq(prey('mob_samurai_bamboo'), true, '竹林剑客傀儡(敌对)');
  eq(prey('mob_sheep'), false, '绵羊(可驯养:玩家要拿来驯服)');
  eq(prey('mob_capybara'), false, '卡皮巴拉(打不死 + 零经验)');
  eq(prey('mob_chocobo'), false, '陆行鸟(坐骑)');
  eq(prey('mob_ginger_imp'), false, '姜饼小人(宝箱怪)');
  eq(prey('mob_beetle_crystal'), false, '紫晶重甲虫(精英)');
  const n = MOB_LIST.filter((m) => isResidentPrey(m.behavior, m.exp)).length;
  ok(n >= 8 && n <= 16, `内容表里有一批但不是全部怪可打(实得 ${n} / ${MOB_LIST.length})`);
});

/* ═════════════════════ 3 目标选择与预订 ═════════════════════ */

test('FND240-3 目标选择:取最近的合格猎物;不抢玩家身边的怪;不碰非猎物;exclude 与 maxDist 都生效', () => {
  const mobs = [
    fakeMob('mob_slime_green#1', 14.5, 10.5),                                                /* 离 (10.5,10.5) 4 格 */
    fakeMob('mob_slime_green#2', 10.5, 20.5),                                                /* 10 格 */
    fakeMob('mob_sheep#1', 11.5, 10.5, { behavior: MobBehavior.TAMEABLE, exp: 15 }),         /* 1 格,可驯养 */
    fakeMob('mob_beetle_crystal#1', 10.5, 12.5, { behavior: MobBehavior.HOSTILE_ELITE, exp: 200 }),
  ];
  const sc = createHuntScanner(huntRead(mobs, []));
  const t = sc.nearest('r1', 10.5, 10.5, 24, [], 0);
  ok(t !== null, '找得到');
  eq(t?.mobKey, 'mob_slime_green#1', '取最近的**猎物**:更近的羊和精英都不碰');
  eq([t?.x, t?.y, t?.level], [14.5, 10.5, 2], '坐标 / 等级原样交给内核(世界口径 = 内核口径,不做半格换算)');

  const sc2 = createHuntScanner(huntRead(mobs, []));
  eq(sc2.nearest('r1', 10.5, 10.5, 3, [], 0), null, '最近的猎物在 4 格外,maxDist = 3 ⇒ 没有');
  eq(sc2.nearest('r1', 10.5, 10.5, 4, [], 0)?.mobKey, 'mob_slime_green#1', 'maxDist = 4 含边界');
  const sc3 = createHuntScanner(huntRead(mobs, []));
  eq(sc3.nearest('r1', 10.5, 10.5, 24, ['mob_slime_green#1'], 0)?.mobKey, 'mob_slime_green#2', 'exclude 的跳过,取次近');
  const sc4 = createHuntScanner(huntRead(mobs, []));
  eq(sc4.nearest('r1', 10.5, 10.5, 24, undefined, 0)?.mobKey, 'mob_slime_green#1', 'exclude 缺省(威胁探测 / 到达复核)照样回答');

  /* 玩家身边:距离 < HUNT_PLAYER_KEEPOUT 不抢;恰好等于不算「身边」 */
  const near1 = createHuntScanner(huntRead(mobs, [{ x: 14.5 - HUNT_PLAYER_KEEPOUT + 0.5, y: 10.5 }]));
  eq(near1.nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#2', `玩家离 1 号 ${HUNT_PLAYER_KEEPOUT - 0.5} 格 ⇒ 不抢,打 2 号`);
  const edge = createHuntScanner(huntRead(mobs, [{ x: 14.5 - HUNT_PLAYER_KEEPOUT, y: 10.5 }]));
  eq(edge.nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#1', `玩家离 1 号恰好 ${HUNT_PLAYER_KEEPOUT} 格 ⇒ 可以打`);
  eq(HUNT_PLAYER_KEEPOUT, 10, '字面量:与营地刷怪避让玩家的距离同一个口径');
  const all = createHuntScanner(huntRead(mobs, [{ x: 12.5, y: 14.5 }]));
  eq(all.nearest('r1', 10.5, 10.5, 24, [], 0), null, '所有猎物都在玩家身边 ⇒ 没有');
});

test('FND240-3b 预订:两位居民不挑同一只;同一位再问仍给原目标(不换、不续期);放弃 / 超时 / 怪没了 / 玩家走近都会释放', () => {
  const mobs = [fakeMob('mob_slime_green#1', 14.5, 10.5), fakeMob('mob_slime_green#2', 10.5, 20.5)];
  const players: { x: number; y: number }[] = [];
  const sc: HuntScanner = createHuntScanner(huntRead(mobs, players));

  eq(sc.nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#1', 'r1 先问 ⇒ 1 号');
  eq(sc.nearest('r2', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#2', 'r2 站在同一点也问:1 号已被订走 ⇒ 给 2 号');
  eq(sc.nearest('r3', 10.5, 10.5, 24, [], 0), null, '没有第三只了 ⇒ 没有');
  eq(sc.reservations(), [
    { mobKey: 'mob_slime_green#1', owner: 'r1', untilMs: HUNT_RESERVE_MS },
    { mobKey: 'mob_slime_green#2', owner: 'r2', untilMs: HUNT_RESERVE_MS },
  ], '预订表:按 mobKey 升序,每位居民至多 1 只');

  /* 同一位再问:即使出现了更近的合格猎物,仍给原目标(内核每 0.5 秒问一次,目标不能每次问都换) */
  mobs.push(fakeMob('mob_slime_green#3', 11.5, 10.5));
  eq(sc.nearest('r1', 10.5, 10.5, 24, [], 1000)?.mobKey, 'mob_slime_green#1', 'r1 再问 ⇒ 仍是 1 号(原目标还合格)');
  eq(sc.reservations().find((r) => r.owner === 'r1')?.untilMs, HUNT_RESERVE_MS, '再问不续期:到期点仍是第一次挑中时定下的');

  /* 放弃:r1 把 1 号放进 exclude ⇒ 释放;r3 就能拿到它 */
  eq(sc.nearest('r1', 10.5, 10.5, 24, ['mob_slime_green#1'], 2000)?.mobKey, 'mob_slime_green#3', 'r1 放弃 1 号 ⇒ 改挑最近的未被订的 3 号');
  eq(sc.nearest('r4', 10.5, 10.5, 24, [], 2000)?.mobKey, 'mob_slime_green#1', '1 号被释放 ⇒ r4 拿得到');

  /* 超时:到期点 ≤ 当前时刻 ⇒ 释放(r2 在 0 时刻订了 2 号,到期点 = HUNT_RESERVE_MS) */
  eq(sc.nearest('r5', 10.5, 10.5, 24, [], HUNT_RESERVE_MS - 1)?.mobKey ?? null, null, '到期前一刻 ⇒ 2 号仍被 r2 占着');
  eq(sc.nearest('r5', 10.5, 10.5, 24, [], HUNT_RESERVE_MS)?.mobKey, 'mob_slime_green#2', '到期那一刻 ⇒ 释放,r5 拿得到');

  /* 怪没了:持有者再问时,原目标不在视野里 ⇒ 释放,改挑别的 */
  const m3 = mobs.find((m) => m.id === 'mob_slime_green#3')!;
  m3.alive = false;
  const after = sc.nearest('r1', 10.5, 10.5, 24, [], HUNT_RESERVE_MS + 10);
  ok(after === null || after.mobKey !== 'mob_slime_green#3', '3 号已死 ⇒ 不再给它');
  /* 玩家走到持有者的猎物身边:不抢,释放 */
  const sc2 = createHuntScanner(huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5), fakeMob('mob_slime_green#2', 10.5, 20.5)], players));
  eq(sc2.nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#1', '前提:r1 订了 1 号');
  players.push({ x: 15.5, y: 10.5 });
  eq(sc2.nearest('r1', 10.5, 10.5, 24, [], 100)?.mobKey, 'mob_slime_green#2', '玩家走到 1 号身边 ⇒ r1 让出来,改打 2 号');
});

/* ═════════════════════ 4 结算 ═════════════════════ */

test('FND240-4 结算:赢了才叫世界摘怪并出货(掉落原样、经验 = 怪经验 × 份额取整);输了 / 怪没了 / 玩家贴着 ⇒ 不摘怪', () => {
  const mobs = [fakeMob('mob_slime_green#1', 14.5, 10.5), fakeMob('mob_boar#1', 30.5, 10.5, { behavior: MobBehavior.HOSTILE, level: 6, exp: 45 })];
  const read = huntRead(mobs, []);
  const sc = createHuntScanner(read);

  /* 赢 */
  const t = sc.nearest('r1', 10.5, 10.5, 24, [], 0);
  eq(t?.mobKey, 'mob_slime_green#1', '前提');
  const w = sc.hunt('mob_slime_green#1', 6, 1);
  eq(w.won, true, '6 级打 2 级 ⇒ 赢');
  eq(w.drops, [{ itemId: 119, count: 2 }, { itemId: 701, count: 1 }], '掉落 = 世界给的,原样');
  eq(w.xp, Math.floor(25 * HUNT_XP_SHARE), '经验 = 怪经验 × 份额,向下取整');
  eq(HUNT_XP_SHARE, 0.5, '字面量(居民只拿一半:怪是替玩家留的,居民的成长不该比玩家快)');
  near(w.hpLossRatio, HUNT_LOSS_BASE, 1e-9, '掉血 = 赢的那一档');
  eq(read.slain, ['mob_slime_green#1'], '世界恰好摘了这一只');
  eq(sc.reservations().length, 0, '打完释放预订');
  ok(Number.isSafeInteger(w.xp) && w.xp >= 0, '经验是非负安全整数(内核只认这个)');
  w.drops[0]!.count = 99;
  eq(read.slain.length, 1, '(改返回值不影响世界)');

  /* 同一只不会被打两次 */
  const again = sc.hunt('mob_slime_green#1', 6, 1);
  eq(again, { won: false, drops: [], xp: 0, hpLossRatio: 0 }, '怪已经没了 ⇒ 没打,不掉血、不出货');
  eq(read.slain.length, 1, '世界没再摘第二次');

  /* 输:5 级、血 0.5 打 6 级野猪(有效 −3) */
  const lose = sc.hunt('mob_boar#1', 5, 0.5);
  eq(lose, { won: false, drops: [], xp: 0, hpLossRatio: HUNT_LOSS_ON_DEFEAT }, '输了 ⇒ 不出货、不加经验,掉 0.4');
  eq(read.slain, ['mob_slime_green#1'], '输了不摘怪');
  ok(mobs.find((m) => m.id === 'mob_boar#1')!.alive, '野猪还活着');

  /* 非猎物 / 没有这只 / 玩家贴着 */
  const sheep = fakeMob('mob_sheep#1', 12.5, 10.5, { behavior: MobBehavior.TAMEABLE, exp: 15 });
  const read2 = huntRead([sheep, fakeMob('mob_slime_green#2', 14.5, 10.5)], [{ x: 16.5, y: 10.5 }]);
  const sc2 = createHuntScanner(read2);
  eq(sc2.hunt('mob_sheep#1', 9, 1), { won: false, drops: [], xp: 0, hpLossRatio: 0 }, '羊不是猎物 ⇒ 不打');
  eq(sc2.hunt('mob_nope#1', 9, 1), { won: false, drops: [], xp: 0, hpLossRatio: 0 }, '没有这只 ⇒ 不打');
  eq(sc2.hunt('mob_slime_green#2', 9, 1), { won: false, drops: [], xp: 0, hpLossRatio: 0 }, '玩家就在 2 格外 ⇒ 不抢,不掉血');
  eq(read2.slain, [], '以上三种都没摘怪');

  /* 经验取整的坏数 */
  const read3 = huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5, { exp: 1 }), fakeMob('mob_slime_green#2', 15.5, 10.5, { exp: 7 })], []);
  const sc3 = createHuntScanner(read3);
  eq(sc3.hunt('mob_slime_green#1', 9, 1).xp, 0, '经验 1 × 0.5 向下取整 = 0(不是 0.5)');
  eq(sc3.hunt('mob_slime_green#2', 9, 1).xp, 3, '经验 7 × 0.5 向下取整 = 3');
});

/* ═════════════════════ 5 适配层 + 假世界端到端 ═════════════════════ */

const WSIZE = 200;
const WTOWN = { x: 20, y: 20 };
const WDEFS: readonly NpcDef[] = [
  ['npc_h_a', 101, 101], ['npc_h_b', 111, 101], ['npc_h_c', 106, 111],
].map(([id, x, y]) => ({ id: id as string, name: `居民${id as string}`, home: { x: x as number, y: y as number }, lines: ['一', '二', '三'] }));

/** 六只史莱姆摆在居民家周围 8 ~ 18 格、都离玩家 > 10 格的地方。 */
function sixMobs(): FakeMob[] {
  return [
    fakeMob('mob_slime_green#1', 120.5, 100.5), fakeMob('mob_slime_green#2', 121.5, 104.5),
    fakeMob('mob_slime_green#3', 120.5, 108.5), fakeMob('mob_slime_green#4', 122.5, 112.5),
    fakeMob('mob_slime_green#5', 118.5, 96.5), fakeMob('mob_slime_green#6', 119.5, 116.5),
  ];
}

type Ports = { mobsWithin: boolean; mobOf: boolean; slayMob: boolean };

function mkWorld(mobs: FakeMob[], ports: Ports): { world: NpcLiveWorld; read: ReturnType<typeof huntRead> } {
  const players = [{ id: 'p1', x: 106.5, y: 106.5 }];
  const read = huntRead(mobs, players);
  const world: NpcLiveWorld = {
    mapSize: () => WSIZE,
    townCenter: () => WTOWN,
    townRadius: () => 20,
    /* 一名玩家站在居民群中间:没有玩家时居民都在 48 格之外,内核走摘要模拟(不决策、不狩猎)。 */
    players: () => players,
    blocked: (x, y) => x < 0 || y < 0 || x >= WSIZE || y >= WSIZE,
    ...(ports.mobsWithin ? { mobsWithin: read.mobsWithin } : {}),
    ...(ports.mobOf ? { mobOf: read.mobOf } : {}),
    ...(ports.slayMob ? { slayMob: read.slayMob } : {}),
  };
  return { world, read };
}

function runFor(live: NpcLive, seconds: number): void {
  for (let f = 1; f <= 32 * seconds; f += 1) live.tick(f);
}

function totalsOf(live: NpcLive, defs: readonly NpcDef[]): Record<number, number> {
  const t: Record<number, number> = {};
  for (const d of defs) for (const s of live.inventoryOf(d.id)) t[s.itemId] = (t[s.itemId] ?? 0) + s.count;
  return Object.fromEntries(Object.entries(t).filter(([, n]) => n !== 0));
}

const nonZero = (r: Record<number, number>): Record<number, number> => Object.fromEntries(Object.entries(r).filter(([, n]) => n !== 0));

test('FND240-5 三个狩猎口缺一个 ⇒ 居民不狩猎(与采集口同一条纪律);给齐 ⇒ 居民真的去打', () => {
  const variants: [string, Ports, boolean][] = [
    ['给齐', { mobsWithin: true, mobOf: true, slayMob: true }, true],
    ['缺 mobsWithin', { mobsWithin: false, mobOf: true, slayMob: true }, false],
    ['缺 mobOf', { mobsWithin: true, mobOf: false, slayMob: true }, false],
    ['缺 slayMob', { mobsWithin: true, mobOf: true, slayMob: false }, false],
    ['一个都不给', { mobsWithin: false, mobOf: false, slayMob: false }, false],
  ];
  for (const [name, ports, expectHunt] of variants) {
    const mobs = sixMobs();
    const w = mkWorld(mobs, ports);
    const live = createNpcLive(w.world, WDEFS, 'r_fnd240', 7);
    runFor(live, 300);
    const st = live.stats();
    if (expectHunt) {
      ok(st.hunts > 0, `${name}:居民真的去打了(hunts=${st.hunts})`);
    } else {
      eq(st.hunts, 0, `${name}:不狩猎`);
      eq(w.read.slain, [], `${name}:世界没摘过怪`);
      ok(mobs.every((m) => m.alive), `${name}:六只怪都还在`);
      eq(totalsOf(live, WDEFS), {}, `${name}:居民库存里没有凭空出现的东西`);
    }
    eq(st.badPortOutputs, 0, `${name}:内核没收到过非法数`);
  }
});

test('FND240-6 假世界端到端:居民真的打怪;世界摘的怪数 = 赢的场数、同一只不摘两次;库存 = 掉落账;同种子逐字一致', () => {
  const runOnce = (seed: number) => {
    const mobs = sixMobs();
    const w = mkWorld(mobs, { mobsWithin: true, mobOf: true, slayMob: true });
    const live = createNpcLive(w.world, WDEFS, 'r_fnd240', seed);
    runFor(live, 600);
    return { live, st: live.stats(), slain: [...w.read.slain], hash: live.stateHash(), inv: totalsOf(live, WDEFS), alive: mobs.filter((m) => m.alive).map((m) => m.id) };
  };
  const a = runOnce(7);
  ok(a.st.hunts > 0, `前提:居民去打过(hunts=${a.st.hunts})`);
  ok(a.st.huntWins > 0, `前提:打赢过(huntWins=${a.st.huntWins})`);
  eq(a.slain.length, a.st.huntWins, '世界摘的怪数 = 内核记的赢的场数(赢才摘、摘了才算赢)');
  eq(new Set(a.slain).size, a.slain.length, '同一只怪没被摘两次');
  eq(a.alive.length, 6 - a.slain.length, '剩下的活怪 = 6 − 摘掉的');
  eq(nonZero(a.st.dropped), a.inv, '居民库存 = 内核的掉落账(物品守恒:库存里的战利品只来自赢下的战斗)');
  const per = { 119: 2 * a.slain.length, 701: 1 * a.slain.length };
  eq(a.inv, per, '每只怪掉 119×2 + 701×1,库存逐项 = 摘掉的只数 × 单只掉落');
  eq(a.st.badPortOutputs, 0, '端口没给过坏数');

  const b = runOnce(7);
  eq({ hash: b.hash, inv: b.inv, slain: b.slain }, { hash: a.hash, inv: a.inv, slain: a.slain }, '同种子 ⇒ 状态哈希 / 库存 / 摘怪顺序逐字一致');
  const c = runOnce(8);
  ok(c.hash !== a.hash, '换种子 ⇒ 状态哈希应不同(否则种子没进居民的决策)');
});

/* ═════════════════════ 6 主世界 ═════════════════════ */

test('FND240-7 主世界:`npcLiveWorld()` 交出狩猎口;居民打死怪 ⇒ 玩家 0 经验、地上 0 掉落、掉落进居民库存(与玩家打死同一张表);羊不碰', () => {
  const sim = new WorldSim({ sizeCells: 200, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), regionAt: () => 'meadow' });
  const w = sim.npcLiveWorld();
  ok(typeof w.mobsWithin === 'function', '世界交出了 mobsWithin');
  ok(typeof w.mobOf === 'function', '世界交出了 mobOf');
  ok(typeof w.slayMob === 'function', '世界交出了 slayMob');

  /* 挑一个掉落非空的实例 id:概率掉落可能一件都不掉,那样「库存 = 掉落」就验不出东西。
     序号从 9001 起:这个夹具没有营地,世界的 `trySpawnOne` 会按 `#1`、`#2`… 自己铸同名实例,而 `addMob` 不推进
     `mobOrdinals` —— 手工登记的 `#1` 会在被居民打死之后被刷怪器铸出的同名新怪**覆盖**(`addMob` 会撤销待收标记),
     断言看到的就成了「新的一只」。高序号让手工登记的怪与刷怪器的序号段互不相撞。 */
  let victim = '';
  let rolled: { itemId: number; count: number }[] = [];
  for (let k = 9001; k <= 9060 && victim === ''; k += 1) {
    const id = `mob_slime_green#${k}`;
    const r = rollMobDrops('mob_slime_green', sim.worldSeed, id).filter((d) => d.count > 0);
    if (r.length > 0) { victim = id; rolled = r.map((d) => ({ itemId: d.itemId, count: d.count })); }
  }
  ok(victim !== '', '前提:找得到一个掉落非空的实例 id');

  sim.addPlayer('p1', 125, 100);
  sim.addMob(victim, 'MEADOW', 140.5, 100.5);       /* 离玩家 15.5 格:不在「玩家身边」里 */
  sim.addMob('mob_sheep#9001', 'MEADOW', 138.5, 104.5); /* 可驯养的羊:居民不碰(高序号,理由同上) */
  const def: NpcDef = { id: 'npc_h_main', name: '居民', home: { x: 135, y: 100 }, lines: ['一', '二', '三'] };
  const live = createNpcLive(w, [def], 'r_fnd240', 7);
  sim.attachNpcLive(live);

  const progress0 = JSON.stringify(sim.progressSnapshotOf('p1'));
  for (let s = 0; s < 150; s += 1) sim.advance(32);
  const st = live.stats();
  ok(st.hunts > 0, `前提:居民去打过(hunts=${st.hunts})`);
  eq(st.huntWins, 1, '打赢 1 场(场上只有 1 只猎物)');
  const rt = sim.mobHost.runtimeOf(victim);
  ok(rt === null || !rt.alive, '那只史莱姆死了(或已被收尸)');
  eq(sim.mobHost.runtimeOf('mob_sheep#9001')?.alive, true, '羊还活着:居民不碰可驯养的');
  eq(JSON.stringify(sim.progressSnapshotOf('p1')), progress0, '玩家 0 经验(居民打死的怪不走玩家的击杀结算)');
  eq(sim.groundItemsNear(140.5, 100.5, 60).length, 0, '地上 0 掉落(战利品进居民库存,不落地)');
  const inv = Object.fromEntries(live.inventoryOf('npc_h_main').map((s) => [s.itemId, s.count]));
  eq(inv, Object.fromEntries(rolled.map((d) => [d.itemId, d.count])), '居民库存 = 世界掉落表对这个实例 id 的结算(与玩家打死同一张表、同一个种子)');
  eq(st.badPortOutputs, 0, '端口没给过坏数');
});

/* ═════════════════════ 7 旧注释 ═════════════════════ */

test('FND240-8 旧注释与现实相符:「狩猎端口仍一律回答没有」已改正,新注释写明三个狩猎口与 WS-FND-240', () => {
  const raw = readFileSync(new URL('../server/src/npc/npc_live.ts', import.meta.url), 'utf8');
  ok(!raw.includes('狩猎端口仍一律回答'), '文件头「狩猎端口仍一律回答「没有」」与现实不符(240 起狩猎端口接通了),必须改正');
  ok(!raw.includes('狩猎端口由本层固定回答'), '`NpcLiveWorld` 的注释「狩猎端口由本层固定回答「没有」」同理');
  ok(/WS-FND-240/.test(raw), '新注释应记录 WS-FND-240');
  /* 只看文件头的第一块注释:代码里本来就有 `mobsWithin` / `slayMob` 这两个标识符(解构世界口),
     查整个文件会让「只把注释里的名字删掉」也通过,判据就没牙了。 */
  const head = raw.slice(0, raw.indexOf('*/'));
  ok(head.includes('mobsWithin') && head.includes('slayMob'), '文件头注释应写明狩猎口的名字(mobsWithin / slayMob)');
});

/* ═════════════════════ 8 补牙:改坏验证(92 个)里存活的缺陷 ═════════════════════ */

const NO_FIGHT: { won: boolean; drops: ItemStack[]; xp: number; hpLossRatio: number } = { won: false, drops: [], xp: 0, hpLossRatio: 0 };
const ALL_PORTS: Ports = { mobsWithin: true, mobOf: true, slayMob: true };

test('FND240-9 纯函数补牙:坏血量比 / 无穷经验不打;两只等距取 id 字典序小的(与遍历顺序无关);放弃后不留陈旧预订;预订表按 mobKey 升序、时长钉死', () => {
  for (const hp of [Number.NaN, Infinity, -Infinity]) {
    eq(huntOutcome(5, hp, 5), { won: false, hpLossRatio: HUNT_LOSS_ON_DEFEAT }, `血量比 ${hp} 是坏数 ⇒ 输,固定掉 ${HUNT_LOSS_ON_DEFEAT}(不拿坏数赌赢)`);
  }
  eq(isResidentPrey(MobBehavior.HOSTILE, Infinity), false, '敌对 + 无穷经验 ⇒ 不打');
  eq(isResidentPrey(MobBehavior.MISCHIEVOUS, Infinity), false, '淘气 + 无穷经验 ⇒ 不打');

  /* 平手:离 (10.5, 10.5) 都是 4 格;世界按 id 升序 / 降序交出,答案都必须是 1 号 */
  const tieMobs = [fakeMob('mob_slime_green#1', 14.5, 10.5), fakeMob('mob_slime_green#2', 6.5, 10.5)];
  for (const [label, dir] of [['升序', 1], ['降序', -1]] as const) {
    const base = huntRead(tieMobs, []);
    const read: HuntRead = {
      ...base,
      mobsWithin: (x, y, d) => [...base.mobsWithin(x, y, d)].sort((a, b) => (a.mobId < b.mobId ? -dir : dir)),
    };
    eq(createHuntScanner(read).nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#1', `两只等距,世界按 id ${label}交出 ⇒ 都取 id 字典序小的`);
  }

  /* 放弃即释放:r1 把唯一的怪放进 exclude,预订表里不能留着它的陈旧条目,别的居民立刻能挑 */
  const scLone = createHuntScanner(huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5)], []));
  eq(scLone.nearest('r1', 10.5, 10.5, 24, [], 0)?.mobKey, 'mob_slime_green#1', 'r1 订下唯一的一只');
  eq(scLone.nearest('r1', 10.5, 10.5, 24, ['mob_slime_green#1'], 100), null, 'r1 放弃它(进了 exclude)⇒ 没有别的可挑');
  eq(scLone.reservations(), [], '放弃即释放:预订表里没有 r1 的陈旧条目');
  eq(scLone.nearest('r4', 10.5, 10.5, 24, [], 200)?.mobKey, 'mob_slime_green#1', '别的居民立刻能挑它(不必等预订到期)');

  /* 预订表按 mobKey 升序,与谁先订无关;到期点 = 问话时刻 + HUNT_RESERVE_MS */
  const scTwo = createHuntScanner(huntRead([fakeMob('mob_slime_green#1', 30.5, 10.5), fakeMob('mob_slime_green#2', 10.5, 20.5)], []));
  eq(scTwo.nearest('r2', 10.5, 20.5, 5, [], 0)?.mobKey, 'mob_slime_green#2', 'r2 先问(站在 2 号旁)');
  eq(scTwo.nearest('r1', 30.5, 10.5, 5, [], 0)?.mobKey, 'mob_slime_green#1', 'r1 后问(站在 1 号旁)');
  eq(scTwo.reservations(), [
    { mobKey: 'mob_slime_green#1', owner: 'r1', untilMs: HUNT_RESERVE_MS },
    { mobKey: 'mob_slime_green#2', owner: 'r2', untilMs: HUNT_RESERVE_MS },
  ], '预订表按 mobKey 升序(r2 先订也排在后面)');
  eq(HUNT_RESERVE_MS, 30_000, '字面量:预订 30 秒');
  eq(HUNT_RESERVE_MS, HARVEST_RESERVE_MS, '与采集预订(harvest_scan.ts)同值:源码注释写着「与采集预订同值」,漂开就红');
});

test('FND240-10 结算补牙:世界摘怪失败 ⇒ 不算赢;非猎物不打(身边没玩家也一样);掉落是副本;经验的坏数一律记 0', () => {
  /* 世界读得到怪、却摘不掉(读写之间被抢先):不算赢、不掉血、不出货 */
  const stale = createHuntScanner({ ...huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5)], []), slayMob: () => null });
  eq(stale.hunt('mob_slime_green#1', 9, 1), NO_FIGHT, '世界摘不掉 ⇒ 没打:won=false、不出货、不掉血');

  /* 非猎物:周围没有玩家,仍是「因为不是猎物」被挡掉,而不是被「玩家贴着」那条挡掉 */
  const readSheep = huntRead([fakeMob('mob_sheep#1', 14.5, 10.5, { behavior: MobBehavior.TAMEABLE, exp: 15 })], []);
  eq(createHuntScanner(readSheep).hunt('mob_sheep#1', 9, 1), NO_FIGHT, '可驯养的羊,身边没有玩家 ⇒ 不打');
  eq(readSheep.slain, [], '世界没摘羊');

  /* 掉落是副本:改结果不能改到世界给的原对象 */
  const given = { drops: [{ itemId: 119, count: 2 }], exp: 25 };
  const scCopy = createHuntScanner({ ...huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5)], []), slayMob: () => given });
  const won = scCopy.hunt('mob_slime_green#1', 9, 1);
  ok(won.won, '前提:赢了');
  ok(won.drops !== given.drops, '交给内核的掉落数组不是世界给的那一个');
  won.drops[0]!.count = 99;
  eq(given.drops[0]!.count, 2, '改结果的掉落项不改世界给的原对象');

  /* 世界交来的经验是坏数 / 负数:一律记 0,不把 NaN / 无穷 / 负数漏给内核 */
  for (const exp of [Number.NaN, Infinity, -Infinity, -5]) {
    const sc = createHuntScanner({ ...huntRead([fakeMob('mob_slime_green#1', 14.5, 10.5)], []), slayMob: () => ({ drops: [], exp }) });
    const r = sc.hunt('mob_slime_green#1', 9, 1);
    ok(r.won && r.xp === 0 && Number.isSafeInteger(r.xp), `世界给的经验 ${exp} ⇒ 记 0(得 ${r.xp})`);
  }
});

test('FND240-11 玩家身边的怪居民不动(端到端):离玩家 4 格的怪是居民最近的一只,仍然不被打;别的怪照常被打', () => {
  const mobs = [...sixMobs(), fakeMob('mob_slime_green#7', 110.5, 106.5)]; /* 离玩家 (106.5, 106.5) 4 格,离居民家也近 */
  const w = mkWorld(mobs, ALL_PORTS);
  const live = createNpcLive(w.world, WDEFS, 'r_fnd240', 7);
  runFor(live, 600);
  ok(live.stats().huntWins > 0, `前提:别的怪照常被打(huntWins=${live.stats().huntWins})`);
  ok(!w.read.slain.includes('mob_slime_green#7'), '玩家身边的那只没被摘');
  eq(mobs.find((m) => m.id === 'mob_slime_green#7')?.alive, true, '那只还活着');
});

test('FND240-12 回避环生效:最近的怪太强(居民打不过)⇒ 内核记进回避环、世界跳过它 ⇒ 居民转去打远处打得过的,不死盯强怪', () => {
  const mobs = [
    fakeMob('mob_boar#1', 117.5, 106.5, { level: 30, behavior: MobBehavior.HOSTILE, exp: 100 }), /* 比居民近,但强几十级 */
    fakeMob('mob_slime_green#1', 121.5, 100.5),
  ];
  const w = mkWorld(mobs, ALL_PORTS);
  const live = createNpcLive(w.world, [WDEFS[1]!], 'r_fnd240', 7);
  let firstSlainSec = -1;
  for (let s = 1; s <= 300; s += 1) {
    for (let f = 32 * (s - 1) + 1; f <= 32 * s; f += 1) live.tick(f);
    if (firstSlainSec < 0 && w.read.slain.length > 0) firstSlainSec = s;
  }
  /* 时间窗:真实现 14 秒就摘到;内核每次问怪都带回避环(`exclude`),若适配层不把它交给世界,
     居民会反复被「最近的强怪」绊住,改坏实测要到第 64 秒才摘到。30 秒夹在两者之间(种子固定,数是确定的)。 */
  ok(firstSlainSec > 0 && firstSlainSec <= 30, `回避环交给了世界:第一只远处的怪应在 30 秒内被摘(实际第 ${firstSlainSec} 秒)`);
  eq(w.read.slain, ['mob_slime_green#1'], '摘掉的是远处打得过的史莱姆');
  eq(mobs[0]!.alive, true, '强怪没被碰');
});

test('FND240-13 预订到期点跟着内核的钟走:到期点 = 订下那一刻的钟 + HUNT_RESERVE_MS,不会恒等于一个与钟无关的数', () => {
  const w = mkWorld(sixMobs(), ALL_PORTS);
  const live = createNpcLive(w.world, WDEFS, 'r_fnd240', 7);
  const bad: string[] = [];
  let seen = 0;
  for (let s = 1; s <= 300; s += 1) {
    for (let f = 32 * (s - 1) + 1; f <= 32 * s; f += 1) live.tick(f);
    const nowMs = live.stats().ticks * NPC_TICK_MS;
    for (const r of live.huntReservations()) {
      seen += 1;
      if (!(r.untilMs > HUNT_RESERVE_MS)) bad.push(`t=${s}s ${r.owner}→${r.mobKey} untilMs=${r.untilMs} 不大于 ${HUNT_RESERVE_MS}(订下时的钟 > 0)`);
      if (!(r.untilMs <= nowMs + HUNT_RESERVE_MS)) bad.push(`t=${s}s ${r.owner}→${r.mobKey} untilMs=${r.untilMs} 超过 现在 ${nowMs} + ${HUNT_RESERVE_MS}`);
    }
  }
  ok(seen > 0, `前提:300 秒里观察到过预订(${seen} 次)`);
  eq(bad, [], '每一条预订的到期点都落在 (HUNT_RESERVE_MS, 现在 + HUNT_RESERVE_MS] 内');
});

test('FND240-14 主世界狩猎口逐项:读口含边界且只交活怪;摘怪置死并登记收尸、只摘一次;掉落与经验取自怪定义、掉落只含 itemId / count', () => {
  const sim = new WorldSim({ sizeCells: 200, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), regionAt: () => 'meadow' });
  const w = sim.npcLiveWorld();
  const def = MOB_LIST.find((m) => m.id === 'mob_slime_green')!;
  const slimeId = 'mob_slime_green#9001';
  sim.addMob(slimeId, 'MEADOW', 140.5, 100.5);
  sim.addMob('mob_sheep#9001', 'MEADOW', 60.5, 60.5); /* 远处的一只 */

  eq(w.mobsWithin!(137.5, 100.5, 3).map((v) => v.mobId), [slimeId], '恰在 3 格 ⇒ 含边界;60 格外的羊不在');
  eq(w.mobsWithin!(137.5, 100.5, 2.999).map((v) => v.mobId), [], '2.999 格 ⇒ 不含');
  eq(w.mobOf!(slimeId), { mobId: slimeId, x: 140.5, y: 100.5, level: def.level, behavior: def.behavior, exp: def.exp }, '视图 = 运行时坐标 + 怪定义的等级 / 行为 / 经验');

  const out = w.slayMob!(slimeId);
  ok(out !== null, '活着的怪摘得掉');
  const want = rollMobDrops(def.id, sim.worldSeed, slimeId).filter((d) => d.count > 0).map((d) => ({ itemId: d.itemId, count: d.count }));
  eq(out?.drops, want, '掉落 = 与玩家击杀同一张表、同一个种子、同一个击杀键');
  eq(out?.exp, def.exp, '交出的经验 = 怪定义的经验');
  for (const d of out?.drops ?? []) eq(Object.keys(d).sort(), ['count', 'itemId'], '掉落只交 itemId / count(不把 chance / roll 漏出去)');

  const rt = sim.mobHost.runtimeOf(slimeId);
  eq([rt?.alive, rt?.hp], [false, 0], '摘怪后:已死、血量 0');
  eq(w.mobsWithin!(137.5, 100.5, 3).map((v) => v.mobId), [], '死怪不在 mobsWithin 里');
  eq(w.mobOf!(slimeId), null, '死怪 mobOf ⇒ null');
  eq(w.slayMob!(slimeId), null, '同一只不会被摘第二次(也不会出第二次货)');

  /* 登记了待收标记:与玩家打死的怪同一套收尸窗口 —— 差一帧都不行(不登记的话收尸晚一帧) */
  sim.advance(MOB_CORPSE_FRAMES - 1);
  ok(sim.mobHost.runtimeOf(slimeId) !== null, `摘怪后 ${MOB_CORPSE_FRAMES - 1} 帧:尸体还在`);
  sim.advance(1);
  eq(sim.mobHost.runtimeOf(slimeId), null, `摘怪后 ${MOB_CORPSE_FRAMES} 帧:尸体已被收走`);
});

test('FND240-15 掉落与玩家击杀同一张表、同一个种子、同一个击杀键:换种子 / 去掉击杀键结果就不同(用一只带概率掉落的怪验出来)', () => {
  const sim = new WorldSim({ sizeCells: 200, townCenter: { x: 10, y: 10 }, seed: 7, rng: mulberry32(7), regionAt: () => 'meadow' });
  const w = sim.npcLiveWorld();
  const sig = (r: { itemId: number; count: number }[]): string => JSON.stringify(r.filter((d) => d.count > 0).map((d) => [d.itemId, d.count]));
  let id = '';
  for (let k = 9001; k <= 9600 && id === ''; k += 1) {
    const cand = `mob_squirrel#${k}`;
    const real = sig(rollMobDrops('mob_squirrel', sim.worldSeed, cand));
    if (real !== sig(rollMobDrops('mob_squirrel', sim.worldSeed)) && real !== sig(rollMobDrops('mob_squirrel', 0, cand))) id = cand;
  }
  ok(id !== '', '前提:找得到一个「带键 / 不带键 / 换种子」三种掷法结果不同的实例 id');
  sim.addMob(id, 'MEADOW', 150.5, 100.5);
  const got = w.slayMob!(id);
  eq(sig(got?.drops ?? []), sig(rollMobDrops('mob_squirrel', sim.worldSeed, id)), '居民摘怪的掉落 = 世界种子 + 实例 id 掷出的那一份(与玩家打死逐项相同)');
});

report('WS-FND-240');
