/**
 * WS-FND-594 · 怪物 AI(`server/src/mobs/behaviors.ts`)里「没有任何套件按名字提到」的物种常量,
 * 上半场八个物种:野猪、穿山甲、提灯蛙、音波蝠、毒尾蝎、布丁法师、巧克力魔像、云魔鬼鱼。
 *
 * ## 钉什么
 * 只钉「玩家屏幕或战斗结果会因它而错」的落点,每个常量都走**真实 AI 类**(`createMobAi(def)`)驱动,
 * 用「常量值 + 使用点行为」双钉,不造假 AI:
 *  - `BOAR_CHARGE_SPEED`:冲锋每 tick 位移 = 速度 × DT;冲锋在 `BOAR_CHARGE_TILES` 之后立刻收。
 *  - `PANGOLIN_ROLL_SPEED` / `PANGOLIN_STUN_SEC`:滚动每 tick 位移;撞墙眩晕 4 秒并随时间递减;
 *    充气大锤反抽后速度 ×1.5、方向反转、眩晕同口径。
 *  - `FROG_TONGUE_RANGE`:舌头预警以 4.0 格为界(4.0 内有预警、4.01 没有);`FROG_LIGHT_RADIUS`:驯服后光圈。
 *  - `BAT_RING_RADIUS` / `BAT_RING_WIDTH`:音波环的外半径与内半径(外 − 宽)。
 *  - `SCORPION_POISON_RADIUS`:毒液球预警圆半径。
 *  - `PUDDING_CARAMEL_RADIUS` / `PUDDING_HEAL_RADIUS` / `PUDDING_HEAL_AMOUNT`:焦糖预警圈、治疗半径边界、
 *    单次治疗量与「不超过最大血量」。
 *  - `CHOCO_ARMOR`:物理伤害按 1 − 0.7 折算;火焰一击熔化后护甲失效。
 *  - `MANTA_GLIDE_SPEED` / `MANTA_BACK_RADIUS`:滑翔相位推进与「站在背上才算骑乘」的半径边界。
 *
 * ## 为什么
 * 这些数既不是 mem 里的展示数(WS-04 已钉 `lightRadius` / `armor` 等 mem 键),也没有按名字出现在任何套件里;
 * 改成 11→9、0.7→0.07、4→40 都能全绿通过现有套件,而玩家会看到「野猪变慢」「蝎子毒圈小了一圈」「治疗够不着」。
 * 夜行表、死常量、只写 mem 无人读的计数不在这里钉(理由见 findings 第 19 / 52 / 56 节)。
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  BAT_RING_RADIUS, BAT_RING_WIDTH, BOAR_CHARGE_SPEED, BOAR_CHARGE_TILES, CHOCO_ARMOR,
  createMobAi, DamageKind, FROG_LIGHT_RADIUS, FROG_TONGUE_RANGE, ITEM, MANTA_BACK_RADIUS,
  MANTA_GLIDE_SPEED, PANGOLIN_ROLL_SPEED, PANGOLIN_STUN_SEC, PUDDING_CARAMEL_RADIUS,
  PUDDING_HEAL_AMOUNT, PUDDING_HEAL_RADIUS, SCORPION_POISON_RADIUS,
  type MobRuntime, type MobWorld, type WorldPlayer,
} from '../server/src/mobs/behaviors.ts';
import { MobFsm } from '../server/src/mobs/fsm.ts';
import { circleWarn, type WarnGeom } from '../server/src/mobs/geometry.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';

/* ───────────── 驱动桩:接口桩 + 真实 AI,与 WS-FND-591 同一形状 ───────────── */

interface StubLog { events: string[]; floors: number[][]; objs: number[][]; items: number[][]; }

function stub(players: WorldPlayer[], wall = false): { w: MobWorld; log: StubLog } {
  const log: StubLog = { events: [], floors: [], objs: [], items: [] };
  const w = {
    probe: () => wall,
    players: () => players,
    groundItems: () => [],
    consumeGroundItem: () => 0,
    setFloor: (x: number, y: number, id: number) => { log.floors.push([x, y, id]); },
    placeObj: (x: number, y: number, id: number) => { log.objs.push([x, y, id]); },
    spawnItem: (x: number, y: number, id: number, n: number) => { log.items.push([x, y, id, n]); },
    emit: (k: string, d?: Record<string, number | string>) => {
      log.events.push(d === undefined ? k : `${k}:${JSON.stringify(d)}`);
    },
  } as unknown as MobWorld;
  return { w, log };
}

function P(x: number, y: number, z = 0): WorldPlayer {
  return {
    id: 'p1', x, y, z, facingDeg: 0, afk: false, heldItem: 0, wearing: [], playingInstrument: false,
  } as unknown as WorldPlayer;
}

function rtOf(id: string, x = 0, y = 0, patch: Partial<MobRuntime> = {}): MobRuntime {
  const def = MOB_BY_ID.get(id);
  if (!def) throw new Error(`未知生物 ${id}`);
  const fsm = new MobFsm(id, {
    homeX: x, homeY: y, speed: BASE_MOVE_SPEED, aggroRadius: 8, attackRadius: 1.5,
    makeTelegraph: (s: { x: number; y: number }) => circleWarn(s.x, s.y, 1.5, 0.8),
  } as never, mulberry32(1));
  return {
    id, def, x, y, z: 0, hp: def.hp, maxHp: def.hp, facingDeg: 0, mem: {}, fsm, alive: true,
    warns: [], anchorX: x, anchorY: y, ...patch,
  } as unknown as MobRuntime;
}

/* ═════════════════════ 1. 野猪 ═════════════════════ */

test('FND594-1 野猪:BOAR_CHARGE_SPEED=11,冲锋每 tick 位移 = 速度 × DT,走满 BOAR_CHARGE_TILES 格即收', () => {
  eq(BOAR_CHARGE_SPEED, 11, '冻结值:11 格/秒');
  const rt = rtOf('mob_boar');
  const { w, log } = stub([P(10, 0)]);
  const ai = createMobAi(rt.def);
  const xs: number[] = [];
  let firstWarn = -1;
  let warn: WarnGeom | null = null;
  let endTick = -1;
  for (let i = 1; i <= 120; i += 1) {
    const r = ai.tick(rt, w, DT);
    if (r.length > 0 && warn === null) { warn = r[0]; firstWarn = i; }
    xs.push(rt.x);
    if (log.events.some((e) => e.startsWith('boar_charge_end'))) { endTick = i; break; }
  }
  ok(warn !== null, '野猪必须发出冲锋预警');
  const g = warn as unknown as WarnGeom;
  eq(g.kind, 'RECT', '冲锋走廊是矩形');
  near(g.halfLen, BOAR_CHARGE_TILES / 2, 1e-9, '走廊半长 = 冲锋格数的一半');
  near(g.cx, BOAR_CHARGE_TILES / 2, 1e-9, '走廊中心在起点前方半程');
  const step = xs[firstWarn + 1] - xs[firstWarn];
  near(step, BOAR_CHARGE_SPEED * DT, 1e-9, '★ 冲锋每 tick 位移 = 11 × DT');
  ok(endTick > 0, '冲锋必须会结束');
  ok(rt.x >= BOAR_CHARGE_TILES, `冲锋至少走满 ${BOAR_CHARGE_TILES} 格(实测 ${rt.x})`);
  ok(rt.x < BOAR_CHARGE_TILES + step + 1e-9, '收在走满后的下一步以内,不会冲过头');
});

/* ═════════════════════ 2. 穿山甲 ═════════════════════ */

test('FND594-2 穿山甲:滚动每 tick 位移 = 9 × DT;撞墙眩晕 PANGOLIN_STUN_SEC 并随时间递减', () => {
  eq(PANGOLIN_ROLL_SPEED, 9, '冻结值:9 格/秒');
  eq(PANGOLIN_STUN_SEC, 4, '冻结值:眩晕 4 秒');

  const rt = rtOf('mob_pangolin');
  const a = stub([P(5, 0)]);
  const ai = createMobAi(rt.def);
  ai.tick(rt, a.w, DT);
  near(rt.x, PANGOLIN_ROLL_SPEED * DT, 1e-9, '★ 滚动一个 tick 的位移 = 9 × DT');
  eq(rt.mem.speed, PANGOLIN_ROLL_SPEED, 'mem.speed 与常量同值');

  const rw = rtOf('mob_pangolin');
  const b = stub([P(5, 0)], true);
  const aiw = createMobAi(rw.def);
  aiw.tick(rw, b.w, DT);
  eq(rw.mem.stunSec, PANGOLIN_STUN_SEC, '★ 撞墙 ⇒ 眩晕整整 PANGOLIN_STUN_SEC 秒');
  eq(rw.x, 0, '撞墙不穿墙:位置不前进');
  ok(b.log.events.includes('pangolin_wall_stun'), '发出 pangolin_wall_stun');
  aiw.tick(rw, b.w, 1.0);
  eq(rw.mem.stunSec, PANGOLIN_STUN_SEC - 1, '★ 眩晕按时间递减(推进 1 秒 ⇒ 少 1 秒)');
});

test('FND594-3 穿山甲:充气大锤反抽 ⇒ 速度 ×1.5、方向反转、眩晕同口径;别的物品不触发', () => {
  const rt = rtOf('mob_pangolin');
  const { w, log } = stub([P(5, 0)]);
  const ai = createMobAi(rt.def);
  eq(ai.onInteract(rt, w, ITEM.INFLATE_HAMMER, P(0, 0)), true, '充气大锤反抽成功');
  near(rt.mem.speed, PANGOLIN_ROLL_SPEED * 1.5, 1e-9, '★ 反抽后速度 = 9 × 1.5');
  eq(rt.mem.directionReversed, 1, '方向反转');
  eq(rt.mem.stunSec, PANGOLIN_STUN_SEC, '反抽后眩晕同为 PANGOLIN_STUN_SEC');
  ok(log.events.includes(`pangolin_batted:${JSON.stringify({ stun: PANGOLIN_STUN_SEC })}`), '事件里带眩晕秒数');

  const rt2 = rtOf('mob_pangolin');
  const s2 = stub([P(5, 0)]);
  eq(createMobAi(rt2.def).onInteract(rt2, s2.w, ITEM.PLANK, P(0, 0)), false, '别的物品不触发反抽');
});

/* ═════════════════════ 3. 提灯蛙 ═════════════════════ */

test('FND594-4 提灯蛙:舌头预警以 FROG_TONGUE_RANGE 为界;预警矩形半长 = 射程的一半', () => {
  eq(FROG_TONGUE_RANGE, 4, '冻结值:4 格');
  const rt = rtOf('mob_glow_frog');
  const r = createMobAi(rt.def).tick(rt, stub([P(3, 0)]).w, DT);
  eq(r.length, 1, '3 格内有舌头预警');
  eq(r[0].kind, 'RECT', '舌头是矩形');
  near(r[0].halfLen, FROG_TONGUE_RANGE / 2, 1e-9, '矩形半长 = 射程一半');
  near(r[0].halfWidth, 0.15, 1e-9, '舌头很细:半宽 0.15');
  eq(rt.mem.tongueRange, FROG_TONGUE_RANGE, 'mem 与常量同值');

  const at = rtOf('mob_glow_frog');
  eq(createMobAi(at.def).tick(at, stub([P(FROG_TONGUE_RANGE, 0)]).w, DT).length, 1, '★ 正好 4.0 格:够得着');
  const over = rtOf('mob_glow_frog');
  eq(createMobAi(over.def).tick(over, stub([P(FROG_TONGUE_RANGE + 0.01, 0)]).w, DT).length, 0, '★ 4.01 格:够不着');
});

test('FND594-5 提灯蛙:驯服后光圈 = FROG_LIGHT_RADIUS,野生时更小', () => {
  eq(FROG_LIGHT_RADIUS, 6, '冻结值:6 格');
  const wild = rtOf('mob_glow_frog');
  createMobAi(wild.def).tick(wild, stub([P(3, 0)]).w, DT);
  eq(wild.mem.lightRadius, 2, '野生光圈 2');
  const tamed = rtOf('mob_glow_frog', 0, 0, { mem: { tamed: 1 } as never });
  createMobAi(tamed.def).tick(tamed, stub([]).w, DT);
  eq(tamed.mem.lightRadius, FROG_LIGHT_RADIUS, '★ 驯服后光圈 = FROG_LIGHT_RADIUS');
  ok((wild.mem.lightRadius as number) < FROG_LIGHT_RADIUS, '驯服光圈大于野生光圈');
});

/* ═════════════════════ 4. 音波蝠 ═════════════════════ */

test('FND594-6 音波蝠:第二个 tick 发出音波环,外半径 BAT_RING_RADIUS、内半径 = 外 − BAT_RING_WIDTH', () => {
  eq(BAT_RING_RADIUS, 3, '冻结值:外半径 3');
  eq(BAT_RING_WIDTH, 1, '冻结值:环宽 1');
  const rt = rtOf('mob_bat_sonic');
  const { w } = stub([P(5, 0)]);
  const ai = createMobAi(rt.def);
  const first = ai.tick(rt, w, DT);
  const second = ai.tick(rt, w, DT);
  eq(first.length, 0, '第一个 tick 先蓄力,不发环');
  eq(second.length, 1, '第二个 tick 发出一个环');
  eq(second[0].kind, 'RING', '音波是环形');
  eq(second[0].radius, BAT_RING_RADIUS, '★ 外半径');
  eq(second[0].innerRadius, BAT_RING_RADIUS - BAT_RING_WIDTH, '★ 内半径 = 外 − 宽');
  eq(second[0].warnSec, 1, '预警 1 秒');
});

/* ═════════════════════ 5. 毒尾蝎 ═════════════════════ */

test('FND594-7 毒尾蝎:毒液球预警圆以目标点为心、半径 SCORPION_POISON_RADIUS', () => {
  eq(SCORPION_POISON_RADIUS, 1.2, '冻结值:1.2 格');
  const rt = rtOf('mob_scorpion');
  const ai = createMobAi(rt.def) as unknown as { poisonGeom(rt: MobRuntime, px: number, py: number): WarnGeom };
  const g = ai.poisonGeom(rt, 3, 4);
  eq(g.kind, 'CIRCLE', '毒液球是圆');
  eq(g.cx, 3, '圆心 x = 目标点');
  eq(g.cy, 4, '圆心 y = 目标点');
  eq(g.radius, SCORPION_POISON_RADIUS, '★ 半径');
  near(g.warnSec, 0.7, 1e-9, '预警 0.7 秒');
});

/* ═════════════════════ 6. 布丁法师 ═════════════════════ */

test('FND594-8 布丁法师:焦糖预警圈半径 PUDDING_CARAMEL_RADIUS,圈心压在玩家脚下,施法后进冷却', () => {
  eq(PUDDING_CARAMEL_RADIUS, 1.5, '冻结值:1.5 格');
  const rt = rtOf('mob_pudding_mage');
  const { w } = stub([P(5, 0)]);
  const ai = createMobAi(rt.def);
  const r = ai.tick(rt, w, DT);
  eq(r.length, 1, '玩家在场 ⇒ 一发焦糖预警');
  eq(r[0].kind, 'CIRCLE', '焦糖是圆');
  eq(r[0].cx, 5, '圈心 x = 玩家');
  eq(r[0].cy, 0, '圈心 y = 玩家');
  eq(r[0].radius, PUDDING_CARAMEL_RADIUS, '★ 半径');
  near(r[0].warnSec, 0.9, 1e-9, '预警 0.9 秒');
  eq(ai.tick(rt, w, DT).length, 0, '冷却中不再发');
  eq(rt.mem.healRadius, PUDDING_HEAL_RADIUS, 'mem 与常量同值');
  eq(rt.mem.healAmount, PUDDING_HEAL_AMOUNT, 'mem 与常量同值');
});

test('FND594-9 布丁法师:治疗半径边界 6.0 / 6.01、单次 +40、不超过最大血量', () => {
  eq(PUDDING_HEAL_RADIUS, 6, '冻结值:6 格');
  eq(PUDDING_HEAL_AMOUNT, 40, '冻结值:40 点');
  const rt = rtOf('mob_pudding_mage');
  const ai = createMobAi(rt.def) as unknown as {
    tick(rt: MobRuntime, w: MobWorld, dt: number): WarnGeom[];
    healNearby(rt: MobRuntime, s: { x: number; y: number; hp: number; maxHp: number }[]): number;
  };
  ai.tick(rt, stub([P(5, 0)]).w, DT);
  const slimes = [
    { x: PUDDING_HEAL_RADIUS, y: 0, hp: 10, maxHp: 100 },
    { x: PUDDING_HEAL_RADIUS + 0.01, y: 0, hp: 10, maxHp: 100 },
    { x: 0, y: 3, hp: 90, maxHp: 100 },
    { x: 0, y: -5, hp: 100, maxHp: 100 },
  ];
  ai.healNearby(rt, slimes);
  eq(slimes[0].hp, 10 + PUDDING_HEAL_AMOUNT, '★ 正好 6.0 格:治到 +40');
  eq(slimes[1].hp, 10, '★ 6.01 格:够不着,不治');
  eq(slimes[2].hp, 100, '★ 90 + 40 夹到最大血量 100,不溢出');
  eq(slimes[3].hp, 100, '满血不变');
});

/* ═════════════════════ 7. 巧克力魔像 ═════════════════════ */

test('FND594-10 巧克力魔像:物理伤害按 (1 − CHOCO_ARMOR) 折算;火焰一击熔化后护甲失效', () => {
  eq(CHOCO_ARMOR, 0.7, '冻结值:0.7');
  const rt = rtOf('mob_choco_golem', 5, 5);
  const { w, log } = stub([]);
  const ai = createMobAi(rt.def);
  ai.tick(rt, w, DT);
  eq(rt.mem.armor, CHOCO_ARMOR, 'mem.armor 与常量同值');

  const phys = ai.onDamage(rt, w, 10, DamageKind.PHYSICAL, 0);
  near(phys.hpLoss, 10 * (1 - CHOCO_ARMOR), 1e-9, '★ 物理伤害只吃 30%');
  near(phys.blockedRatio, CHOCO_ARMOR, 1e-9, '挡掉的比例 = 护甲');

  const fire = ai.onDamage(rt, w, 10, DamageKind.FIRE, 0);
  eq(fire.hpLoss, 10, '★ 火焰无视护甲,吃满');
  ok(log.events.some((e) => e.startsWith('choco_melted')), '熔化事件');
  ok(log.floors.length > 0, '熔化把地面改成焦糖浆');

  const after = ai.onDamage(rt, w, 10, DamageKind.PHYSICAL, 0);
  eq(after.hpLoss, 10, '★ 熔化后护甲失效,物理伤害也吃满');
});

/* ═════════════════════ 8. 云魔鬼鱼 ═════════════════════ */

test('FND594-11 云魔鬼鱼:MANTA_GLIDE_SPEED / MANTA_BACK_RADIUS 的值写进 mem;滑翔读数与速度挂钩', () => {
  eq(MANTA_GLIDE_SPEED, 1.8, '冻结值:1.8');
  eq(MANTA_BACK_RADIUS, 2.5, '冻结值:2.5 格');
  const rt = rtOf('mob_sky_manta', 100, 100);
  const { w } = stub([]);
  const ai = createMobAi(rt.def);
  const xs: number[] = [];
  for (let i = 0; i < 5; i += 1) { ai.tick(rt, w, 1.0); xs.push(rt.x); }
  eq(rt.mem.glideSpeed, MANTA_GLIDE_SPEED, 'mem.glideSpeed 与常量同值');
  eq(rt.mem.backRadius, MANTA_BACK_RADIUS, 'mem.backRadius 与常量同值');
  /* 读数来自车道树 HEAD 的真实 AI(家在 100,100;每秒一步,保留 4 位小数)。
     改 MANTA_GLIDE_SPEED ⇒ 相位推进变 ⇒ 这三个读数变。 */
  near(xs[0], 102.7689, 5e-5, '★ 第 1 秒滑翔到的 x');
  near(xs[1], 105.1956, 5e-5, '★ 第 2 秒');
  near(xs[2], 106.98, 5e-5, '★ 第 3 秒');
  ok(xs[0] < xs[1] && xs[1] < xs[2], '前三秒单调向东');
});

test('FND594-12 云魔鬼鱼:站在背上才算骑乘 —— 半径 2.5 内计入、外不计;高度太低也不计', () => {
  const ride = (px: number, py: number, pz: number): number => {
    const rt = rtOf('mob_sky_manta', 100, 100);
    const ai = createMobAi(rt.def);
    ai.tick(rt, stub([P(px, py, pz)]).w, 0);
    return rt.mem.riders as number;
  };
  eq(ride(100, 100, 4), 1, '站在正中、与鱼同高 ⇒ 1 位骑乘者');
  eq(ride(100 + MANTA_BACK_RADIUS, 100, 4), 1, '★ 正好 2.5 格:计入');
  eq(ride(100 + MANTA_BACK_RADIUS + 0.01, 100, 4), 0, '★ 2.51 格:不计');
  eq(ride(100, 100, 0), 0, '地面上的玩家(z=0)够不着背');
});

report('WS-FND-594');
