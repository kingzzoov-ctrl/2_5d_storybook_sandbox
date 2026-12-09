/**
 * WS-FND-595 · 怪物 AI(`server/src/mobs/behaviors.ts`)里「没有任何套件按名字提到」的物种常量与小出口,
 * 下半场:紫晶甲虫、竖琴风精鸟、雷云闪电球、发条宝箱怪、熔炉火灵、造坝河狸、武士火椒箭、姜饼小鬼、幻叶狸猫,
 * 以及 `isInstrument` / `INSTRUMENT_*` / `noDamage` / `MOB_AI_FACTORY` 的键集。
 *
 * 钉什么:
 *  - 甲虫正面减伤弧 ±75°(`BEETLE_FRONT_ARC_DEG = 150`)、掀翻秒数(`BEETLE_FLIP_SEC = 6`)、爆破一击碎壳;
 *  - 鹰身女妖的悬崖边距(`HARPY_CLIFF_MARGIN = 2`)只对 x≤2 或 y≤2 的玩家放风,合奏 5 秒掉礼物,
 *    乐器门禁 `isInstrument` 的真值表(整数集合 ∪ [246, 255] 区间);
 *  - 雷精灵一次最多链接 `THUNDER_LINK_TARGETS = 3` 件金属、预警圈半径 `THUNDER_LINK_RADIUS = 6`、
 *    头盔攻速 `1 + 0.15 × min(n, 5)`;
 *  - 拟态宝箱怪的咬合距离 `MIMIC_BITE_RANGE = 1.5`、熔炉火灵的烧焦半径 `LAVA_BURN_RADIUS = 1`(3×3 烧焦格);
 *  - 河狸坝高上限 `BEAVER_DAM_MAX = 8`、武士火椒箭 `FIRE_PEPPER_ARROW = 126` 点燃 `SAMURAI_BURN_SEC = 6` 秒;
 *  - 姜饼小鬼每 1 秒掉 `GINGER_CANDY = 128`、狸猫现形掉 `TANUKI_MIST_FRUIT = 127`(现形距离 2 格,边界含);
 *  - `MOB_AI_FACTORY` 的键集与 `MOB_LIST` 的 id 集合完全相等(多一个键 = 死工厂,少一个键 = 回退到默认 AI)。
 *
 * 为什么:这些数既不是 mem 里的展示数,也没有按名字出现在任何套件里;
 * 改成 150→15、2→20、126→125、1→0 都能让现有套件全绿,而玩家会看到「甲虫正面不减伤」「悬崖风永远不吹」
 * 「火椒箭点不着武士」「熔岩只烧脚下一格」。
 * 不在这里钉的(理由见 findings 第 19 / 52 / 56 / 60 节):
 * `NOCTURNAL_MOBS`(死表且与刷怪器名单对不上)、`MIMIC_EXPOSE_SEC`、`BEAVER_STEAL_TILES`(全仓无使用点)
 * 已由 mobfix 车道删除,「已删」由 WS-FND-630 钉;
 * `LAVA_SHIELD_HP`(全仓无使用点,护盾读口已通、写点未接,留作设计预留)的值与「仍导出」也由 WS-FND-630 钉;
 * 河狸坝放置坐标(始终同一格,见 findings 的 O4);
 * 雷精灵「只链接红圈半径内的金属」(用户 12-09 裁决按距离过滤)由 WS-FND-631 钉,
 * 本套件 FND595-5 摆的金属全在半径内,只钉封顶 / 预警圈 / 冷却 / 事件载荷,不涉及距离。
 *
 * 驱动口径:`createMobAi(def)` 取真实 AI,`MobWorld` / `WorldPlayer` 用接口桩(与 WS-FND-591 / 594 同一形状),
 * 不造假 AI、不改常量。
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  BEAVER_DAM_MAX, BEETLE_FLIP_SEC, BEETLE_FRONT_ARC_DEG, createMobAi, DamageKind,
  FIRE_PEPPER_ARROW, GINGER_CANDY, HARPY_CLIFF_MARGIN, INSTRUMENT_IDS, INSTRUMENT_MAX,
  INSTRUMENT_MIN, isInstrument, ITEM, LAVA_BURN_RADIUS, MIMIC_BITE_RANGE, MOB_AI_FACTORY,
  noDamage, SAMURAI_BURN_SEC, TANUKI_MIST_FRUIT, THUNDER_HELM_ATK_SPEED_STACK,
  THUNDER_HELM_STACK_MAX, THUNDER_LINK_RADIUS, THUNDER_LINK_TARGETS,
  type GroundItem, type HarpyAi, type MobRuntime, type MobWorld, type ThunderSpriteAi,
  type WorldPlayer,
} from '../server/src/mobs/behaviors.ts';
import { MobFsm } from '../server/src/mobs/fsm.ts';
import { circleWarn } from '../server/src/mobs/geometry.ts';
import { MOB_BY_ID, MOB_LIST } from '../shared/constants/mobs.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';

/* ───────────── 驱动桩:接口桩 + 真实 AI,与 WS-FND-591 / 594 同一形状 ───────────── */

interface StubLog { events: string[]; floors: number[][]; objs: number[][]; items: number[][]; }

function stub(
  players: WorldPlayer[],
  opts: { wall?: boolean; ground?: GroundItem[] } = {},
): { w: MobWorld; log: StubLog } {
  const log: StubLog = { events: [], floors: [], objs: [], items: [] };
  const w = {
    probe: () => !!opts.wall,
    players: () => players,
    groundItems: () => opts.ground ?? [],
    consumeGroundItem: () => 0,
    setFloor: (x: number, y: number, id: number) => { log.floors.push([x, y, id]); },
    placeObj: (x: number, y: number, id: number) => { log.objs.push([x, y, id]); },
    spawnItem: (x: number, y: number, id: number, n: number) => { log.items.push([x, y, id, n]); },
    emit: (k: string, d?: unknown) => { log.events.push(d === undefined ? k : `${k}:${JSON.stringify(d)}`); },
  } as unknown as MobWorld;
  return { w, log };
}

function P(x: number, y: number, z = 0, extra: Partial<WorldPlayer> = {}): WorldPlayer {
  return {
    id: 'p1', x, y, z, facingDeg: 0, afk: false, heldItem: 0, wearing: [], playingInstrument: false, ...extra,
  } as unknown as WorldPlayer;
}

function rtOf(id: string, x = 0, y = 0, patch: Record<string, unknown> = {}): MobRuntime {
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

/** 按 id 正则取真实生物 id(甲虫 / 河狸这类 id 不在正文里写死),找不到就抛,不静默跳过。 */
function idOf(re: RegExp): string {
  const m = MOB_LIST.find((d) => re.test(d.id));
  if (!m) throw new Error(`MOB_LIST 里没有匹配 ${re} 的生物`);
  return m.id;
}

/* ═════════════════════ 1. 紫晶重甲虫 ═════════════════════ */

test('FND595-1 甲虫:正面 ±BEETLE_FRONT_ARC_DEG/2 = 75° 内物理伤害 ×0.2,76° 起吃满', () => {
  eq(BEETLE_FRONT_ARC_DEG, 150, '冻结值:150°');
  const id = idOf(/beetle/);
  const { w } = stub([]);
  const hit = (from: number): number => {
    const r = rtOf(id);
    createMobAi(r.def).tick(r, w, DT);
    return createMobAi(r.def).onDamage(r, w, 100, DamageKind.PHYSICAL, from).hpLoss;
  };
  const r0 = rtOf(id);
  createMobAi(r0.def).tick(r0, w, DT);
  eq(r0.mem.frontArcDeg, BEETLE_FRONT_ARC_DEG, '★ mem 里的弧度就是常量');
  for (const from of [0, 74, 75, -75, 285]) near(hit(from), 20, 1e-9, `★ 正面 ${from}° 内:100 → 20`);
  for (const from of [76, 180, -76]) near(hit(from), 100, 1e-9, `★ 侧后 ${from}°:吃满 100`);
});

test('FND595-2 甲虫:弹簧垫掀翻 BEETLE_FLIP_SEC 秒(抬高 z、正面减伤消失、受击 ×2);爆破一击碎壳', () => {
  eq(BEETLE_FLIP_SEC, 6, '冻结值:6 秒');
  const id = idOf(/beetle/);
  const { w, log } = stub([]);

  const r = rtOf(id);
  const ai = createMobAi(r.def);
  eq(ai.onInteract(r, w, ITEM.SPRING_PAD, P(0, 0)), true, '弹簧垫能掀翻');
  eq(r.mem.flipSec, BEETLE_FLIP_SEC, '★ 掀翻秒数 = 常量');
  near(r.z, 1.2, 1e-9, '★ 翻肚皮抬高 z = 1.2');
  eq(log.events, ['beetle_flipped:{"sec":6}'], '★ 事件带秒数');
  ai.tick(r, w, 1.0);
  near(r.mem.flipSec ?? -1, BEETLE_FLIP_SEC - 1, 1e-9, '★ 1 秒后剩 5 秒');
  eq(r.mem.frontDr, 0, '★ 翻肚皮期间正面减伤归零');

  const r2 = rtOf(id);
  const a2 = createMobAi(r2.def);
  a2.onInteract(r2, w, ITEM.SPRING_PAD, P(0, 0));
  near(a2.onDamage(r2, w, 100, DamageKind.PHYSICAL, 0).hpLoss, 200, 1e-9, '★ 翻肚皮后受击 ×2');

  const r3 = rtOf(id);
  const out = createMobAi(r3.def).onDamage(r3, w, 100, DamageKind.EXPLOSION, 0);
  eq(out.hpLoss, 100, '★ 爆破:不被减伤,吃满');
  eq(out.events, ['beetle_shell_broken'], '★ 碎壳事件');
  eq(r3.mem.shellBroken, 1, '★ 壳碎标记');
});

/* ═════════════════════ 2. 竖琴风精鸟 + 乐器门禁 ═════════════════════ */

test('FND595-3 鹰身女妖:玩家 x≤HARPY_CLIFF_MARGIN 或 y≤HARPY_CLIFF_MARGIN 才放风(6 格内),边界含', () => {
  eq(HARPY_CLIFF_MARGIN, 2, '冻结值:2 格');
  const id = idOf(/harpy/);
  const warns = (px: number, py: number): number => {
    const r = rtOf(id, 5, 5);
    const { w } = stub([P(px, py)]);
    return createMobAi(r.def).tick(r, w, DT).length;
  };
  eq(warns(2, 6), 1, '★ x = 2 恰在边距上:放风');
  eq(warns(2.01, 6.01), 0, '★ x、y 都刚过边距:不放');
  eq(warns(6, 2), 1, '★ y = 2 恰在边距上:放风');
  eq(warns(20, 20), 0, '远处且不在悬崖边:不放');

  const r = rtOf(id, 5, 5);
  const { w, log } = stub([P(2, 5)]);
  const out = createMobAi(r.def).tick(r, w, DT);
  eq(out.length, 1, '放风时出一个预警');
  eq([out[0].kind, out[0].cx, out[0].cy, out[0].radius, out[0].centerDeg, out[0].halfDeg],
    ['SECTOR', 5, 5, 6, 180, 35], '★ 扇形:朝玩家(180°)、半角 35°、半径 6');
  eq(log.events, ['harpy_gust:{"force":9}'], '★ 事件带风力 9');
});

test('FND595-4 乐器门禁:isInstrument 真值表 = 整数集合 ∪ [INSTRUMENT_MIN, INSTRUMENT_MAX];合奏 5 秒掉礼物', () => {
  eq([...INSTRUMENT_IDS], [248, 251, 253], '★ 乐器 id 集合冻结值');
  eq([INSTRUMENT_MIN, INSTRUMENT_MAX], [246, 255], '★ 区间冻结值');
  const table: [number, boolean][] = [
    [245, false], [246, true], [248, true], [250, true], [253, true], [255, true], [256, false], [0, false],
  ];
  for (const [item, want] of table) eq(isInstrument(item), want, `★ isInstrument(${item}) = ${want}`);

  const id = idOf(/harpy/);
  const ens = (item: number, secs: number): [boolean, number | undefined, number] => {
    const r = rtOf(id);
    const { w, log } = stub([]);
    const a = createMobAi(r.def) as HarpyAi;
    let last = false;
    for (let i = 0, n = Math.round(secs / DT); i < n; i += 1) last = a.ensemble(r, w, DT, item);
    return [last, r.mem.ensembleSec, log.items.length];
  };
  for (const item of [248, 251, 253, 246, 255]) eq(ens(item, 5), [true, 5, 1], `★ 乐器 ${item} 合奏 5 秒:成功并掉 1 件`);
  for (const item of [245, 256, 100]) eq(ens(item, 5), [false, undefined, 0], `★ 非乐器 ${item}:不计时、不掉`);
  eq(ens(248, 4.9)[0], false, '★ 4.9 秒还差一点:不成功');
  eq(ens(248, 4.9)[2], 0, '★ 4.9 秒不掉礼物');

  const r = rtOf(id, 5, 5);
  const { w, log } = stub([]);
  const a = createMobAi(r.def) as HarpyAi;
  for (let i = 0; i < 160; i += 1) a.ensemble(r, w, DT, 248);
  eq(log.items, [[5, 5, 117, 1]], '★ 礼物:物品 117 × 1,掉在鸟脚下');
  eq(log.events, ['harpy_ensemble_gift'], '★ 礼物事件');
});

/* ═════════════════════ 3. 雷云闪电球 ═════════════════════ */

test('FND595-5 雷精灵:最多链接 THUNDER_LINK_TARGETS 件金属,预警圈半径 THUNDER_LINK_RADIUS,放电冷却 3 秒', () => {
  eq([THUNDER_LINK_RADIUS, THUNDER_LINK_TARGETS], [6, 3], '冻结值');
  const id = idOf(/thunder/);
  const ground = [522, 155, 243, 522, 155].map((g, i): GroundItem => ({ id: g, x: i, y: 0, count: 1 }));

  const r = rtOf(id);
  const { w, log } = stub([P(1, 1, 0, { wearing: [ITEM.LIGHTNING_HELM] })], { ground });
  const a = createMobAi(r.def);
  const out = a.tick(r, w, DT);
  eq(out.length, 1, '放电时出一个预警');
  eq([out[0].kind, out[0].cx, out[0].cy, out[0].radius], ['CIRCLE', 0, 0, THUNDER_LINK_RADIUS], '★ 预警圈半径 = 常量');
  eq(r.mem.metalLinks, THUNDER_LINK_TARGETS, '★ 5 件金属只链接 3 件');
  eq(r.mem.helmAbsorbs, 1, '★ 戴头盔的队友吸收 1 次');
  eq(log.events, ['thunder_discharge:{"links":3}'], '★ 事件带链接数');
  eq(a.tick(r, w, DT).length, 0, '★ 冷却中:第二帧不再放电');
  near(r.mem.dischargeCd ?? -1, 3 - 2 * DT, 1e-9, '★ 放电冷却 3 秒,逐帧递减');

  for (const [items, want] of [[[522], 1], [[999], 0]] as [number[], number][]) {
    const rr = rtOf(id);
    const s = stub([P(1, 1)], { ground: items.map((g): GroundItem => ({ id: g, x: 0, y: 0, count: 1 })) });
    createMobAi(rr.def).tick(rr, s.w, DT);
    eq(rr.mem.metalLinks, want, `★ 地面物品 ${items.join(',')}:链接 ${want} 件(非金属不链接)`);
  }
});

test('FND595-6 雷精灵:头盔攻速 1 + THUNDER_HELM_ATK_SPEED_STACK × min(n, THUNDER_HELM_STACK_MAX);没戴头盔 0', () => {
  eq([THUNDER_HELM_ATK_SPEED_STACK, THUNDER_HELM_STACK_MAX], [0.15, 5], '冻结值');
  const id = idOf(/thunder/);
  const buff = (n: number, wear: boolean): number => {
    const r = rtOf(id);
    r.mem.helmAbsorbs = n;
    const a = createMobAi(r.def) as ThunderSpriteAi;
    return a.helmAtkSpeedBuff(r, P(0, 0, 0, { wearing: wear ? [ITEM.LIGHTNING_HELM] : [] }));
  };
  for (const [n, want] of [[0, 1], [1, 1.15], [2, 1.3], [5, 1.75], [7, 1.75]] as [number, number][]) {
    near(buff(n, true), want, 1e-9, `★ 吸收 ${n} 次:攻速 ×${want}(第 5 层封顶)`);
  }
  eq(buff(3, false), 0, '★ 没戴头盔:没有加成(0,不是 1)');
});

/* ═════════════════════ 4. 发条宝箱怪 / 熔炉火灵 ═════════════════════ */

test('FND595-7 拟态宝箱怪:2 格内现形不对 —— 现形距离 1.0 含边界;咬合距离 MIMIC_BITE_RANGE 含边界', () => {
  eq(MIMIC_BITE_RANGE, 1.5, '冻结值:1.5 格');
  const id = idOf(/mimic/);
  const reveal = (d: number): [number | undefined, string[]] => {
    const r = rtOf(id);
    const { w, log } = stub([P(d, 0)]);
    createMobAi(r.def).tick(r, w, DT);
    return [r.mem.disguise, log.events];
  };
  eq(reveal(1.0), [0, ['mimic_ambush']], '★ 1.0 格:现形并发伏击事件');
  eq(reveal(1.01), [1, []], '★ 1.01 格:仍伪装');

  const bites = (d: number): number => {
    const r = rtOf(id, 0, 0, { mem: { disguise: 0 } });
    const { w } = stub([P(d, 0)]);
    createMobAi(r.def).tick(r, w, DT);
    return r.mem.bites ?? 0;
  };
  eq(bites(1.5), 1, '★ 1.5 格(恰在咬合距离上):咬');
  eq(bites(1.51), 0, '★ 1.51 格:够不着');
  eq(bites(0.5), 1, '★ 贴脸:咬');
});

test('FND595-8 熔炉火灵:烧焦半径 LAVA_BURN_RADIUS = 1 → 以所在格四舍五入为中心的 3×3,地面材质 320', () => {
  eq(LAVA_BURN_RADIUS, 1, '冻结值:1 格');
  const id = idOf(/lava/);

  const r = rtOf(id, 10, 10);
  const s = stub([]);
  const a = createMobAi(r.def);
  for (let i = 0; i < 15; i += 1) a.tick(r, s.w, DT);
  eq(s.log.floors.length, 0, '★ 15 帧(0.469 秒)还没烧');
  for (let i = 0; i < 2; i += 1) a.tick(r, s.w, DT);
  eq(s.log.floors.length, 9, '★ 17 帧后烧出 9 格');
  ok(s.log.floors.every((f) => f[2] === 320), '★ 烧焦格的地面 id 全是 320');
  eq(s.log.floors.map((f) => `${f[0]},${f[1]}`).sort(),
    ['10,10', '10,11', '10,9', '11,10', '11,11', '11,9', '9,10', '9,11', '9,9'], '★ 以 (10,10) 为中心的 3×3');
  eq(r.mem.charCells, 9, '★ 记录烧焦格数');

  const r2 = rtOf(id, 10.4, 10.6);
  const s2 = stub([]);
  createMobAi(r2.def).tick(r2, s2.w, 0.5);
  eq(s2.log.floors.map((f) => `${f[0]},${f[1]}`).sort(),
    ['10,10', '10,11', '10,12', '11,10', '11,11', '11,12', '9,10', '9,11', '9,12'], '★ 四舍五入到 (10,11) 再展开 3×3');

  const fire = (d: number): number => {
    const rr = rtOf(id);
    return createMobAi(rr.def).tick(rr, stub([P(d, 0)]).w, DT).length;
  };
  eq(fire(3), 1, '★ 玩家在 3 格:喷火预警');
  eq(fire(3.01), 0, '★ 3.01 格:够不着');
  const rw = rtOf(id);
  const warn = createMobAi(rw.def).tick(rw, stub([P(3, 0)]).w, DT)[0];
  eq([warn.kind, warn.radius], ['CIRCLE', 2.6], '★ 喷火预警圈半径 2.6');
});

/* ═════════════════════ 5. 河狸 / 武士 / 姜饼 / 狸猫 ═════════════════════ */

test('FND595-9 造坝河狸:坝高每 3 秒 +1,封顶 BEAVER_DAM_MAX', () => {
  eq(BEAVER_DAM_MAX, 8, '冻结值:8');
  const id = idOf(/beaver/);
  const r = rtOf(id, 0, 0, { mem: { carrying: 2 } });
  const { w } = stub([]);
  const a = createMobAi(r.def);
  const seen: Record<number, number | undefined> = {};
  for (let i = 1; i <= 1200; i += 1) {
    r.mem.carrying = 2;
    a.tick(r, w, DT);
    if (i % 100 === 0) seen[i] = r.mem.damCells;
  }
  for (let k = 1; k <= 8; k += 1) eq(seen[k * 100], k, `★ ${k * 100} 帧:坝高 ${k}`);
  for (const t of [900, 1000, 1100, 1200]) eq(seen[t], BEAVER_DAM_MAX, `★ ${t} 帧:封顶在 ${BEAVER_DAM_MAX}`);
});

test('FND595-10 武士:只有 FIRE_PEPPER_ARROW 能点燃,烧 SAMURAI_BURN_SEC 秒,每秒 15 血,烧完不再掉', () => {
  eq([FIRE_PEPPER_ARROW, SAMURAI_BURN_SEC], [126, 6], '冻结值');
  const id = idOf(/samurai/);
  const r = rtOf(id);
  const { w, log } = stub([]);
  const a = createMobAi(r.def);
  eq(a.onInteract(rtOf(id), w, 125, P(0, 0)), false, '★ 差一号的物品点不着');
  eq(a.onInteract(r, w, FIRE_PEPPER_ARROW, P(0, 0)), true, '★ 火椒箭点得着');
  eq(r.mem.burnSec, SAMURAI_BURN_SEC, '★ 灼烧秒数 = 常量');
  eq([r.mem.armorBurnt, r.mem.frontBlock], [1, 0], '★ 甲被烧、正面格挡失效');
  eq(log.events, ['samurai_ignited'], '★ 点燃事件');

  const loss: number[] = [];
  const left: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    const hp0 = r.hp;
    a.tick(r, w, 1.0);
    loss.push(hp0 - r.hp);
    left.push(r.mem.burnSec ?? -1);
  }
  eq(loss, [15, 15, 15, 15, 15, 15, 0, 0], '★ 6 秒每秒掉 15,之后不再掉');
  eq(left, [5, 4, 3, 2, 1, 0, 0, 0], '★ 剩余灼烧秒数逐秒递减');
});

test('FND595-11 姜饼小鬼每 32 帧掉 GINGER_CANDY;狸猫 2 格内现形掉 TANUKI_MIST_FRUIT(边界含)', () => {
  eq([GINGER_CANDY, TANUKI_MIST_FRUIT], [128, 127], '冻结值');
  const gid = idOf(/ginger/);
  const g = rtOf(gid);
  const gs = stub([P(5, 0)]);
  const ga = createMobAi(g.def);
  for (let i = 0; i < 31; i += 1) ga.tick(g, gs.w, DT);
  eq(gs.log.items.length, 0, '★ 31 帧还没掉');
  ga.tick(g, gs.w, DT);
  eq(gs.log.items, [[0, 0, GINGER_CANDY, 1]], '★ 第 32 帧掉 1 颗糖果,落在脚下');
  for (let i = 0; i < 64; i += 1) ga.tick(g, gs.w, DT);
  eq(gs.log.items.length, 3, '★ 96 帧共 3 颗(每秒一颗)');

  const reveal = (d: number): [number | undefined, number[][], string[]] => {
    const r = rtOf('mob_tanuki');
    const s = stub([P(d, 0)]);
    createMobAi(r.def).tick(r, s.w, DT);
    return [r.mem.disguise, s.log.items, s.log.events];
  };
  eq(reveal(2), [0, [[0, 0, TANUKI_MIST_FRUIT, 1]], ['tanuki_ambush']], '★ 2 格:现形、掉迷雾果、发伏击事件');
  eq(reveal(2.01), [1, [], []], '★ 2.01 格:仍伪装,什么也不掉');
  eq(reveal(1), [0, [[0, 0, TANUKI_MIST_FRUIT, 1]], ['tanuki_ambush']], '★ 1 格:同样现形');
});

/* ═════════════════════ 6. 小出口与工厂表 ═════════════════════ */

test('FND595-12 noDamage:默认空事件的零伤害结果;事件原样带出。MOB_AI_FACTORY 键集 = MOB_LIST id 集合', () => {
  eq(noDamage(), { hpLoss: 0, blocked: false, blockedRatio: 0, reflectHearts: 0, events: [] }, '★ 零伤害结果');
  eq(noDamage(['a', 'b']).events, ['a', 'b'], '★ 事件原样带出');
  const first = noDamage();
  first.events.push('x');
  eq(noDamage().events, [], '★ 默认事件数组每次新建,不会串到下一次调用');

  eq(Object.keys(MOB_AI_FACTORY).sort(), MOB_LIST.map((d) => d.id).sort(), '★ 工厂键集与生物表一一对应');
  for (const d of MOB_LIST) {
    const ai = MOB_AI_FACTORY[d.id](d);
    ok(typeof ai.tick === 'function', `${d.id} 的工厂返回可驱动的 AI`);
    ok(ai.constructor.name !== 'DefaultMobAi', `${d.id} 不是回退的默认 AI`);
  }
});

report('WS-FND-595');
