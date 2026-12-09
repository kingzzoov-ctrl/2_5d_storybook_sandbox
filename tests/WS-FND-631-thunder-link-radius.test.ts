/**
 * WS-FND-631 · 雷云闪电球(`ThunderSpriteAi`)只链接「以自己为圆心、半径 `THUNDER_LINK_RADIUS` 以内」的地面金属。
 *
 * 用户 12-09 的裁决(玩法改动):原版按物品 id(522 / 155 / 243)数地面金属、完全不看距离,
 * 全图任何角落的一盏路灯都会被「链接」,而红圈只有 6 格 —— 事件载荷 `links` 与 `rt.mem.metalLinks` 因此说假话。
 * 愿景原文 L484:「在空中放电链接**周围**金属物体」。
 *
 * 口径(与红圈同一把尺子):
 *  - 距离 = `Math.hypot(g.x - rt.x, g.y - rt.y)`,边界取 `<=`(正好 6.0 格算);
 *    不加 `MOB_HIT_RADIUS_SLACK`(那 0.25 是给「玩家身体有体积」留的,地面金属是一个点);
 *  - 只改「哪些金属算数」:`THUNDER_LINK_TARGETS = 3` 的封顶、放电冷却 3 秒、预警圈、`metalLinks` 的含义(链接件数)都不动。
 *
 * 钉什么:
 *  - 半径内算、半径外不算;正好在半径上算,多一点点不算;四个轴向与两个斜向(欧氏距离,不是切比雪夫也不是曼哈顿);
 *  - 圆心是雷精灵自己,不是世界原点;
 *  - 封顶 3 发生在**过滤之后**:半径内 5 件 ⇒ 3;半径内 2 件 + 半径外 4 件 ⇒ 2(外面的不顶替);
 *    半径外的排在列表前面也不吃掉名额;
 *  - 三种金属 id 都算,非金属在半径内也不算;
 *  - 红圈半径就是链接半径;事件 `links` 与 `metalLinks` 同值;每次放电按当时的地面重新数,不累加。
 *
 * 为什么:这条判据在没有过滤的版本上必须红 —— 「半径外一件金属」在原版里会被数进去。
 *
 * 驱动口径:`createMobAi(def)` 取真实 AI,`MobWorld` 用接口桩(与 WS-FND-591 / 594 / 595 同一形状),不造假 AI、不改常量。
 */
import { eq, mulberry32, near, ok, report, test } from '../shared/testing/harness.ts';
import {
  createMobAi, THUNDER_LINK_RADIUS, THUNDER_LINK_TARGETS,
  type GroundItem, type MobRuntime, type MobWorld,
} from '../server/src/mobs/behaviors.ts';
import { MobFsm } from '../server/src/mobs/fsm.ts';
import { circleWarn } from '../server/src/mobs/geometry.ts';
import { MOB_BY_ID } from '../shared/constants/mobs.ts';
import { BASE_MOVE_SPEED, DT } from '../shared/types/physics.ts';

const R = THUNDER_LINK_RADIUS;
/** 雷精灵认的三种金属:522 铁艺路灯 / 155 / 243 引雷铁锅头盔(与 `ThunderSpriteAi.tick` 的白名单同一份)。 */
const METAL_IDS = [522, 155, 243];

/* ───────────── 驱动桩 ───────────── */

function thunderAt(x: number, y: number): MobRuntime {
  const id = 'mob_thunder_sprite';
  const def = MOB_BY_ID.get(id);
  if (!def) throw new Error(`未知生物 ${id}`);
  const fsm = new MobFsm(id, {
    homeX: x, homeY: y, speed: BASE_MOVE_SPEED, aggroRadius: 8, attackRadius: 1.5,
    makeTelegraph: (s: { x: number; y: number }) => circleWarn(s.x, s.y, 1.5, 0.8),
  } as never, mulberry32(1));
  return {
    id, def, x, y, z: 0, hp: def.hp, maxHp: def.hp, facingDeg: 0, mem: {}, fsm, alive: true,
    warns: [], anchorX: x, anchorY: y,
  } as unknown as MobRuntime;
}

function worldOf(ground: GroundItem[], events: string[]): MobWorld {
  return {
    probe: () => false,
    players: () => [],
    groundItems: () => ground,
    consumeGroundItem: () => 0,
    setFloor: () => undefined,
    placeObj: () => undefined,
    spawnItem: () => undefined,
    emit: (k: string, d?: unknown) => { events.push(d === undefined ? k : `${k}:${JSON.stringify(d)}`); },
  } as unknown as MobWorld;
}

const M = (x: number, y: number, id = 522): GroundItem => ({ id, x, y, count: 1 });

/** 雷精灵站在 (sx, sy),放电一次,返回链接数。 */
function linksAt(sx: number, sy: number, ground: GroundItem[]): number | undefined {
  const rt = thunderAt(sx, sy);
  createMobAi(rt.def).tick(rt, worldOf(ground, []), DT);
  return rt.mem.metalLinks;
}

/* ═════════════════════ 1. 半径内外 ═════════════════════ */

test('FND631-1 半径内一件、半径外一件 ⇒ 只链接 1 件', () => {
  eq(R, 6, '冻结值:红圈半径 6 格');
  eq(linksAt(0, 0, [M(1, 0), M(R + 3, 0)]), 1, '★ 1 格内算、9 格外不算');
  eq(linksAt(0, 0, [M(R + 3, 0)]), 0, '★ 只有半径外的一件 ⇒ 0(原版会数成 1)');
  eq(linksAt(0, 0, [M(100, 100), M(-80, 3)]), 0, '★ 远在天边的金属不算');
});

test('FND631-2 边界:正好 THUNDER_LINK_RADIUS 算,多 0.01 不算;欧氏距离(不是切比雪夫、不是曼哈顿)', () => {
  /* 站在 (10, 10) 而不是原点:同时防「用世界坐标直接比」。 */
  const [sx, sy] = [10, 10];
  const onEdge: [string, number, number][] = [['+x', sx + R, sy], ['-x', sx - R, sy], ['+y', sx, sy + R], ['-y', sx, sy - R]];
  for (const [name, x, y] of onEdge) {
    eq(linksAt(sx, sy, [M(x, y)]), 1, `★ ${name} 方向正好 ${R} 格:算(<=)`);
  }
  eq(linksAt(sx, sy, [M(sx + R + 0.01, sy)]), 0, '★ +x 方向 6.01 格:不算');
  eq(linksAt(sx, sy, [M(sx, sy - R - 0.01)]), 0, '★ -y 方向 6.01 格:不算');
  /* (4.2, 4.2):欧氏 5.94 < 6,曼哈顿 8.4 > 6 ⇒ 曼哈顿口径会漏掉它。 */
  eq(linksAt(sx, sy, [M(sx + 4.2, sy + 4.2)]), 1, '★ 斜向 5.94 格:算(曼哈顿会错判为不算)');
  /* (4.5, 4.5):欧氏 6.36 > 6,切比雪夫 4.5 < 6 ⇒ 切比雪夫口径会多数它。 */
  eq(linksAt(sx, sy, [M(sx - 4.5, sy - 4.5)]), 0, '★ 斜向 6.36 格:不算(切比雪夫会错判为算)');
});

test('FND631-3 圆心是雷精灵自己,不是世界原点', () => {
  /* 雷精灵在 (20, -7):身边两件算;原点 (0, 0) 那件离它 21 格不算。 */
  eq(linksAt(20, -7, [M(20 + R, -7), M(20, -8), M(0, 0)]), 2, '★ 原点处的金属离雷精灵 21 格,不算');
  /* 反过来:雷精灵在原点远处时,原点附近的金属不算它的邻居。 */
  eq(linksAt(50, 50, [M(0, 0), M(1, 1), M(-2, 3)]), 0, '★ 雷精灵在 (50, 50):原点那堆都不算');
});

/* ═════════════════════ 2. 封顶发生在过滤之后 ═════════════════════ */

test('FND631-4 封顶 THUNDER_LINK_TARGETS 在过滤之后:半径内超员仍封顶,半径外不占名额也不顶替', () => {
  eq(THUNDER_LINK_TARGETS, 3, '冻结值:最多链接 3 件');
  const inR = (n: number): GroundItem[] => Array.from({ length: n }, (_, i) => M(i * 0.5, 0));
  const outR = (n: number): GroundItem[] => Array.from({ length: n }, (_, i) => M(R + 2 + i, 0));
  const cases: [string, GroundItem[], number][] = [
    ['半径内 5 件', inR(5), THUNDER_LINK_TARGETS],
    ['半径内 3 件 + 半径外 2 件', [...inR(3), ...outR(2)], THUNDER_LINK_TARGETS],
    ['半径内 4 件 + 半径外 3 件', [...inR(4), ...outR(3)], THUNDER_LINK_TARGETS],
    ['半径内 2 件 + 半径外 4 件(外面的不顶替)', [...inR(2), ...outR(4)], 2],
    ['半径内 1 件 + 半径外 6 件', [...inR(1), ...outR(6)], 1],
    ['半径外 3 件排在前面、半径内 3 件在后(外面的不吃名额)', [...outR(3), ...inR(3)], THUNDER_LINK_TARGETS],
    ['半径外 5 件排在前面、半径内 1 件在后', [...outR(5), ...inR(1)], 1],
  ];
  for (const [name, ground, want] of cases) {
    eq(linksAt(0, 0, ground), want, `★ ${name} ⇒ ${want}`);
  }
});

/* ═════════════════════ 3. 什么算金属 ═════════════════════ */

test('FND631-5 三种金属 id 在半径内各算 1 件;非金属在半径内也不算', () => {
  for (const id of METAL_IDS) eq(linksAt(0, 0, [M(1, 1, id)]), 1, `★ 金属 ${id} 在半径内:算`);
  for (const id of [999, 151, 0, -1]) eq(linksAt(0, 0, [M(1, 1, id)]), 0, `★ 物品 ${id} 在半径内:非金属不算`);
  eq(linksAt(0, 0, [M(1, 0, 522), M(2, 0, 999), M(3, 0, 155)]), 2, '★ 混放:2 件金属 + 1 件非金属 ⇒ 2');
  eq(linksAt(0, 0, [M(1, 0, 999), M(R + 1, 0, 522)]), 0, '★ 半径内只有非金属、金属在半径外 ⇒ 0');
});

/* ═════════════════════ 4. 没改的东西没被带歪 ═════════════════════ */

test('FND631-6 红圈半径就是链接半径;事件 links 与 metalLinks 同值;放电冷却仍 3 秒', () => {
  const rt = thunderAt(3, 4);
  const events: string[] = [];
  const ground = [M(3 + R, 4), M(3, 4 + 1), M(3 + R + 0.5, 4), M(40, 40)];
  const w = worldOf(ground, events);
  const ai = createMobAi(rt.def);
  const out = ai.tick(rt, w, DT);
  eq(out.length, 1, '放电时出一个预警');
  eq([out[0].kind, out[0].cx, out[0].cy, out[0].radius], ['CIRCLE', 3, 4, R], '★ 预警圈圆心 = 雷精灵、半径 = THUNDER_LINK_RADIUS');
  near(out[0].warnSec, 1.0, 1e-9, '预警 1 秒');
  eq(rt.mem.metalLinks, 2, '★ 圈上一件 + 圈内一件 = 2,圈外两件不算');
  eq(events, ['thunder_discharge:{"links":2}'], '★ 事件载荷与 metalLinks 同值');
  eq(ai.tick(rt, w, DT).length, 0, '冷却中:第二帧不再放电');
  near(rt.mem.dischargeCd ?? -1, 3 - 2 * DT, 1e-9, '★ 放电冷却 3 秒,逐帧递减');

  const none = thunderAt(0, 0);
  const evNone: string[] = [];
  createMobAi(none.def).tick(none, worldOf([M(R + 5, 0)], evNone), DT);
  eq(evNone, ['thunder_discharge:{"links":0}'], '★ 半径内没有金属:仍放电,links 为 0');

  /* 半径内超过封顶:metalLinks 与事件载荷都是封顶后的件数,不是过滤后、封顶前的件数。
     上面两个场景的件数(2、0)都不超过封顶,「封顶前」与「封顶后」恰好相等,抓不到把事件改报 metals.length 的变异。 */
  const over = thunderAt(0, 0);
  const evOver: string[] = [];
  createMobAi(over.def).tick(over, worldOf([M(1, 0), M(2, 0), M(3, 0), M(4, 0), M(5, 0)], evOver), DT);
  eq(over.mem.metalLinks, THUNDER_LINK_TARGETS, '★ 半径内 5 件:metalLinks 封顶为 3');
  eq(evOver, [`thunder_discharge:{"links":${THUNDER_LINK_TARGETS}}`], '★ 半径内 5 件:事件载荷也是封顶后的 3');
});

test('FND631-7 每次放电按当时的地面重新数,不累加不沿用', () => {
  const rt = thunderAt(0, 0);
  const ground: GroundItem[] = [M(1, 0), M(2, 0), M(3, 0)];
  const w = worldOf(ground, []);
  const ai = createMobAi(rt.def);
  ai.tick(rt, w, DT);
  eq([rt.mem.discharges, rt.mem.metalLinks], [1, 3], '第 1 次放电:半径内 3 件');

  /* 金属全被搬到半径外:下一次放电必须数成 0,而不是沿用上次的 3 或累加。 */
  ground.length = 0;
  ground.push(M(R + 4, 0), M(R + 5, 0));
  let guard = 0;
  while ((rt.mem.discharges ?? 0) < 2 && guard < 400) { ai.tick(rt, w, DT); guard += 1; }
  eq(rt.mem.discharges, 2, '冷却走完后放电第 2 次');
  eq(rt.mem.metalLinks, 0, '★ 第 2 次放电:金属都在半径外 ⇒ 0');

  ground.length = 0;
  ground.push(M(-1, -1), M(0, 5), M(R + 4, 0));
  while ((rt.mem.discharges ?? 0) < 3 && guard < 800) { ai.tick(rt, w, DT); guard += 1; }
  eq(rt.mem.discharges, 3, '第 3 次放电');
  eq(rt.mem.metalLinks, 2, '★ 第 3 次放电:只重新数半径内的 2 件');
  ok(guard < 800, '放电节奏在上限内(防死循环)');
});

report('WS-FND-631');
