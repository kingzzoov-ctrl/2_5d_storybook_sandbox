/**
 * WS-FND-482 · 触屏轻点分派:点中怪 / Boss ⇒ 选中;点放模式开着点空地 ⇒ 点地放置;其余 ⇒ 基线(G10 / V5 剩项)。
 *
 * 纯逻辑在 `client/src/ui/tap_pick.ts`(`pickableTargets` / `pickTargetAtScreen` / `decideTap` / `nextPlaceMode` / `placeModeOn`)
 * 与 `client/src/ui/place_tap.ts#occupantNameAt`。守四件事:
 *   1 优先级:点中怪或 Boss(选中)> 点地放置(仅点放模式开)> 基线(轻点 = 攻击,选中了打选中、没选中打最近);
 *   2 点放模式关着时,任何轻点都不得被判成「放置」(基线行为逐项不变:这是不让玩家每次想打怪都放出方块的唯一保证);
 *   3 命中盘按屏幕像素算(脚点到头点的竖条 + 触屏热区),台地上的怪按台地高度投影,已驯养 / 已死的怪不可点选;
 *   4 点放模式 = 「再点一下正拿在手上的那一格」,换拿别的物品或手持物被别处改掉都自动关。
 * 命中盘的三个像素常量(最小半宽 22、指尖余量 12、头高比 0.55)是车道定的,没有手册依据,判据只钉取值,改它要同时改本判据与 findings 的裁决项。
 *
 * 改前(基线):这些导出都不存在 ⇒ 本套件红(顶层动态 import 收集,红成 ✗ 行而不是崩溃)。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-482-tap-dispatch.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { createCamera, projectGridToScreen, type IsoCamera } from '../client/src/stage/iso_camera.ts';
import { SPRITE_CELL_WORLD } from '../client/src/stage/assembly_math.ts';

interface Cell { x: number; y: number }
interface Target { id: string; x: number; y: number; boss: boolean }
type Decision = { kind: 'baseline' } | { kind: 'select'; id: string } | { kind: 'place'; cell: Cell };
interface DecideIn {
  sx: number; sy: number; cam: IsoCamera | null; targets: readonly Target[];
  groundZOf: (cx: number, cy: number) => number; placeMode: boolean;
}
interface Api {
  PICK_MIN_HALF_W_PX?: number;
  PICK_SLOP_PX?: number;
  PICK_HEAD_RATIO?: number;
  pickableTargets?: (
    wildlife: readonly { id: string; x: number; y: number; hp: number; tameOwnerId: string }[],
    bosses: readonly { bossId: string; x: number; y: number }[],
  ) => Target[];
  pickTargetAtScreen?: (sx: number, sy: number, cam: IsoCamera, targets: readonly Target[], groundZOf: (cx: number, cy: number) => number) => Target | null;
  decideTap?: (i: DecideIn) => Decision;
  nextPlaceMode?: (mode: number, held: number, tapped: number) => number;
  placeModeOn?: (mode: number, held: number) => boolean;
  cellAtScreen?: (sx: number, sy: number, cam: IsoCamera, groundZOf: (cx: number, cy: number) => number) => Cell | null;
}
interface PlaceApi { occupantNameAt?: (cell: Cell, list: readonly { x: number; y: number; name: string }[]) => string | null }

const TP = '../client/src/ui/tap_pick.ts';
const PT = '../client/src/ui/place_tap.ts';
const tp: Api = await import(TP).then((m) => m as Api, () => ({}));
const pt: PlaceApi = await import(PT).then((m) => m as PlaceApi, () => ({}));
function need<T>(v: T | undefined, name: string): T {
  if (v === undefined) throw new Error(`${name} 不存在(改前代码没有点选 / 轻点分派)`);
  return v;
}

const cam = (() => {
  const c = createCamera(390, 844);
  c.focusX = 100.5; c.focusY = 100.5; c.focusZ = 0; c.zoom = 1.5;
  return c;
})();
const flat = (): number => 0;
const mob = (id: string, x: number, y: number): Target => ({ id, x, y, boss: false });
const boss = (id: string, x: number, y: number): Target => ({ id, x, y, boss: true });
/** 站在 (100,100) 格的怪,脚点 = 相机原点 (195,422)。 */
const FOOT = projectGridToScreen(100.5, 100.5, 0, cam);
const pick = (sx: number, sy: number, ts: readonly Target[], gz: (cx: number, cy: number) => number = flat): string | null =>
  need(tp.pickTargetAtScreen, 'pickTargetAtScreen')(sx, sy, cam, ts, gz)?.id ?? null;

test('FND482-1 命中盘三个像素常量(期望值写字面量,不从实现取)', () => {
  eq([tp.PICK_MIN_HALF_W_PX, tp.PICK_SLOP_PX, tp.PICK_HEAD_RATIO], [22, 12, 0.55], '最小半宽 22px / 指尖余量 12px / 头高比 0.55(与 boot.ts 名牌的 NAMEPLATE_HEAD_RATIO 同值)');
  eq([FOOT.x, FOOT.y], [195, 422], '前提:相机焦点落在视口正中,(100,100) 格心的屏幕点 = (195,422)');
});

test('FND482-2 小怪的命中盘:竖向 脚下 12px ~ 头顶 41.2 + 12px,横向 ±22px;边界两侧各留 ≥ 1px 余量', () => {
  const m = [mob('mob_sheep#1', 100, 100)];
  const body = 2 * SPRITE_CELL_WORLD * 0.55 * 24; // 小怪立牌高 = 2.0 个格宽;1.5 倍缩放 ⇒ 24 px / 格
  eq(Math.round(body * 10) / 10, 41.2, '前提:小怪身高 41.2px');
  eq(pick(FOOT.x, FOOT.y, m), 'mob_sheep#1', '脚点');
  eq(pick(FOOT.x, FOOT.y - 30, m), 'mob_sheep#1', '身体中段');
  eq(pick(FOOT.x, FOOT.y - 52, m), 'mob_sheep#1', '头顶上方 10.8px(指尖余量内)');
  eq(pick(FOOT.x, FOOT.y - 55, m), null, '头顶上方 13.8px(余量外)');
  eq(pick(FOOT.x, FOOT.y + 11, m), 'mob_sheep#1', '脚下 11px(余量内)');
  eq(pick(FOOT.x, FOOT.y + 13, m), null, '脚下 13px(余量外)');
  eq(pick(FOOT.x + 21, FOOT.y, m), 'mob_sheep#1', '右偏 21px(半宽内)');
  eq(pick(FOOT.x - 21, FOOT.y, m), 'mob_sheep#1', '左偏 21px');
  eq(pick(FOOT.x + 23, FOOT.y, m), null, '右偏 23px(半宽外)');
  eq(pick(FOOT.x - 23, FOOT.y, m), null, '左偏 23px');
  eq(pick(Number.NaN, FOOT.y, m), null, '屏幕坐标 NaN ⇒ 没点中');
  eq(pick(FOOT.x, Number.POSITIVE_INFINITY, m), null, '屏幕坐标无穷 ⇒ 没点中');
  eq(pick(FOOT.x, FOOT.y, []), null, '没有目标 ⇒ 没点中');
});

test('FND482-3 Boss 立牌更大(3.5 : 2.0):右偏 30px 点中 Boss、点不中同位置的小怪;头顶上方 70px 仍在 Boss 身高内', () => {
  eq(pick(FOOT.x + 30, FOOT.y, [mob('mob_sheep#1', 100, 100)]), null, '小怪半宽 22 ⇒ 右偏 30 点不中');
  eq(pick(FOOT.x + 30, FOOT.y, [boss('boss:boss_jelly_king', 100, 100)]), 'boss:boss_jelly_king', 'Boss 半宽 36 ⇒ 点得中');
  eq(pick(FOOT.x, FOOT.y - 70, [boss('boss:boss_jelly_king', 100, 100)]), 'boss:boss_jelly_king', 'Boss 身高 72.1px');
  eq(pick(FOOT.x, FOOT.y - 70, [mob('mob_sheep#1', 100, 100)]), null, '同一点对小怪是 28px 以外');
  eq(pick(FOOT.x + 40, FOOT.y, [boss('boss:boss_jelly_king', 100, 100)]), null, 'Boss 右偏 40px ⇒ 半宽外');
});

test('FND482-4 重叠时取「离点击点最近的身体中心」那只,与列表顺序无关', () => {
  /* A=(100,100) 脚 (195,422),B=(101,100) 脚 (178,431.7);点 (186,427) 同时落在两块盘里:
     到 A 身体中心 (195,401.4) 距 27.1,到 B 身体中心 (178,411.1) 距 17.8 ⇒ B。 */
  const a = mob('A', 100, 100);
  const b = mob('B', 101, 100);
  eq(pick(186, 427, [a, b]), 'B', 'A 在前');
  eq(pick(186, 427, [b, a]), 'B', 'B 在前(与顺序无关)');
  eq(pick(FOOT.x, FOOT.y - 22, [a, b]), 'A', '点 A 的身体中心 ⇒ A');
});

test('FND482-5 台地上的怪按台地高度投影:点台地顶面点得中,点它脚下的平地点不中', () => {
  const m = [mob('mob_sheep#1', 100, 100)];
  const up = (cx: number, cy: number): number => (cx === 100 && cy === 100 ? 1 : 0);
  const p = projectGridToScreen(100.5, 100.5, 1, cam);
  eq(pick(p.x, p.y, m, up), 'mob_sheep#1', '台地顶面脚点');
  eq(pick(FOOT.x, FOOT.y, m, up), null, '按平地脚点点(台地怪的身体在它上方 19.7px ⇒ 这一点在身体盘下沿 12px 之外)');
  eq(pick(FOOT.x, FOOT.y, m, () => Number.NaN), 'mob_sheep#1', '高度读口给 NaN ⇒ 按平地,平地脚点点得中(与 boot 的 zAt ?? 0 同口径;与上一条「台地有高度时点不中」对照)');
  eq(pick(FOOT.x, FOOT.y + 20, m, () => Number.NaN), null, '高度读口给 NaN 时脚下 20px 仍在盘外(不是把盘无限放大)');
});

test('FND482-6 可点选的目标:已驯养的、血量非正 / 非有限的、坐标非有限的不可点;Boss 带 boss: 前缀', () => {
  const list = need(tp.pickableTargets, 'pickableTargets')(
    [
      { id: 'mob_sheep#1', x: 1, y: 2, hp: 10, tameOwnerId: '' },
      { id: 'mob_sheep#2', x: 1, y: 2, hp: 10, tameOwnerId: 'u_a' },
      { id: 'mob_sheep#3', x: 1, y: 2, hp: 0, tameOwnerId: '' },
      { id: 'mob_sheep#4', x: 1, y: 2, hp: Number.NaN, tameOwnerId: '' },
      { id: 'mob_sheep#5', x: Number.NaN, y: 2, hp: 10, tameOwnerId: '' },
      { id: 'mob_boar#6', x: 3, y: 4, hp: 5, tameOwnerId: '' },
    ],
    [{ bossId: 'boss_jelly_king', x: 7, y: 8 }, { bossId: 'boss_bad', x: Number.POSITIVE_INFINITY, y: 8 }],
  );
  eq(list, [
    { id: 'mob_sheep#1', x: 1, y: 2, boss: false },
    { id: 'mob_boar#6', x: 3, y: 4, boss: false },
    { id: 'boss:boss_jelly_king', x: 7, y: 8, boss: true },
  ], '只剩两只野怪与一只 Boss,顺序 = 小怪在前 Boss 在后');
});

test('FND482-7 分派优先级:点中怪 ⇒ select(哪怕点放模式开着);点放模式开着点空地 ⇒ place 且格 = cellAtScreen;模式关 ⇒ baseline', () => {
  const decide = need(tp.decideTap, 'decideTap');
  const cellAt = need(tp.cellAtScreen, 'cellAtScreen');
  const ts = [mob('mob_sheep#1', 100, 100)];
  const base: DecideIn = { sx: FOOT.x, sy: FOOT.y - 20, cam, targets: ts, groundZOf: flat, placeMode: false };
  eq(decide(base), { kind: 'select', id: 'mob_sheep#1' }, '点中怪、点放关');
  eq(decide({ ...base, placeMode: true }), { kind: 'select', id: 'mob_sheep#1' }, '点中怪、点放开:实体优先于点地放置');
  const ground = projectGridToScreen(104.5, 99.5, 0, cam);
  const empty: DecideIn = { ...base, sx: ground.x, sy: ground.y };
  eq(decide(empty), { kind: 'baseline' }, '点空地、点放关 ⇒ 基线(轻点 = 攻击)');
  const want = cellAt(ground.x, ground.y, cam, flat);
  eq(want, { x: 104, y: 99 }, '前提:这一点换算出 (104,99)');
  eq(decide({ ...empty, placeMode: true }), { kind: 'place', cell: { x: 104, y: 99 } }, '点空地、点放开 ⇒ 放置,格取点击格');
  eq(decide({ ...empty, targets: [] }), { kind: 'baseline' }, '没有目标、点放关');
});

test('FND482-8 兜底:相机读不到(null)/ 屏幕坐标非有限 ⇒ baseline(点放模式开着也不放,不猜格子)', () => {
  const decide = need(tp.decideTap, 'decideTap');
  const ts = [mob('mob_sheep#1', 100, 100)];
  const g = projectGridToScreen(104.5, 99.5, 0, cam);
  eq(decide({ sx: g.x, sy: g.y, cam: null, targets: ts, groundZOf: flat, placeMode: true }), { kind: 'baseline' }, 'cam = null');
  eq(decide({ sx: Number.NaN, sy: g.y, cam, targets: ts, groundZOf: flat, placeMode: true }), { kind: 'baseline' }, 'sx = NaN');
  eq(decide({ sx: g.x, sy: Number.POSITIVE_INFINITY, cam, targets: ts, groundZOf: flat, placeMode: true }), { kind: 'baseline' }, 'sy = Infinity');
});

test('FND482-9 点放模式:再点一下正拿着的那一格 ⇒ 开;再点 ⇒ 关;点别的物品 ⇒ 关;手持物被别处改掉 ⇒ 视为关', () => {
  const next = need(tp.nextPlaceMode, 'nextPlaceMode');
  const on = need(tp.placeModeOn, 'placeModeOn');
  eq(next(0, 151, 151), 151, '关 + 再点正拿的 ⇒ 开(记下是哪一件)');
  eq(next(151, 151, 151), 0, '开 + 再点正拿的 ⇒ 关');
  eq(next(0, 151, 302), 0, '关 + 点别的物品 ⇒ 仍关');
  eq(next(151, 151, 302), 0, '开 + 点别的物品 ⇒ 关');
  eq(next(0, 0, 0), 0, '手上没东西时点 0 ⇒ 不开');
  eq(next(0, -1, -1), 0, '负数 id ⇒ 不开');
  eq(next(0, 1.5, 1.5), 0, '小数 id ⇒ 不开');
  eq(next(0, Number.NaN, Number.NaN), 0, 'NaN ⇒ 不开');
  eq(on(151, 151), true, '记下的 = 手上的 ⇒ 开');
  eq(on(151, 302), false, '手持物被改成别件 ⇒ 关(不需要钩子去清)');
  eq(on(0, 0), false, '都是 0 ⇒ 关(0 不是物品)');
  eq(on(0, 151), false, '没记下 ⇒ 关');
});

test('FND482-10 占格名:按格(floor)匹配;非有限坐标忽略;没有占着的 ⇒ null', () => {
  const at = need(pt.occupantNameAt, 'occupantNameAt');
  const list = [
    { x: 12.9, y: 8.1, name: '云朵绵羊' },
    { x: Number.NaN, y: 8, name: '坏数' },
    { x: -0.5, y: 3.5, name: '负坐标怪' },
  ];
  eq(at({ x: 12, y: 8 }, list), '云朵绵羊', '12.9 向下取整是 12(不是四舍五入的 13)');
  eq(at({ x: 13, y: 8 }, list), null, '13 格没人');
  eq(at({ x: -1, y: 3 }, list), '负坐标怪', '-0.5 向下取整是 -1(不是截断的 0)');
  eq(at({ x: 0, y: 3 }, list), null, '0 格没人');
  eq(at({ x: Number.NaN, y: 8 }, list), null, '坏数不匹配任何格');
  eq(at({ x: 12, y: 8 }, []), null, '空表');
  const first = at({ x: 5, y: 5 }, [{ x: 5.1, y: 5.2, name: '甲' }, { x: 5.8, y: 5.9, name: '乙' }]);
  eq(first, '甲', '同格多个 ⇒ 取表里排在前面的');
  ok(first !== null, '防空转');
});

report('WS-FND-482');
