/**
 * WS-FND-849:贴着墙时,客户端预测不能因为下行坐标的取整而穿墙。
 *
 * 下行坐标按 1/1024 格取整(`shared/types/wire.ts#POS_SCALE`),服务端的贴墙点 211.649999999 到客户端
 * 成了 211.650390625,压进墙里 0.0004 格。`slideMove` 见起点压着墙就整段放行,预测于是走进墙里,
 * 再被服务端一包包拉回(2026-12-27 浏览器帧记录:上报的 y 一路走到 212.49)。
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { terrainSlideOf } from '../client/src/net/terrain_cells.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { BaseFluid, Elevation } from '../shared/types/tile.ts';
import { POS_SCALE } from '../shared/types/wire.ts';
import { blockedAt, slideMove, type CellReader } from '../shared/world/passable.ts';

type Point = { x: number; y: number };

const world = (...solid: (readonly [number, number])[]): CellReader => (x, y) => ({
  elev: Elevation.GROUND, base: BaseFluid.GRASS, floor: 0,
  obj: solid.some(([cx, cy]) => cx === x && cy === y) ? 106 : 0,
});
const wire = (p: Point): Point => ({
  x: Math.round(p.x * POS_SCALE) / POS_SCALE, y: Math.round(p.y * POS_SCALE) / POS_SCALE,
});
const STEP = 0.140625;
const GAP = RADIUS_PLAYER + 1e-9;

/** 四面墙各一例:墙在哪一格、服务端的贴墙点、往墙里推的方向。 */
const SIDES = [
  { name: '南墙', read: world([212, 212]), at: { x: 212.625, y: 212 - GAP }, dx: 0, dy: STEP },
  { name: '北墙', read: world([212, 210]), at: { x: 212.625, y: 211 + GAP }, dx: 0, dy: -STEP },
  { name: '东墙', read: world([213, 211]), at: { x: 213 - GAP, y: 211.5 }, dx: STEP, dy: 0 },
  { name: '西墙', read: world([211, 211]), at: { x: 212 + GAP, y: 211.5 }, dx: -STEP, dy: 0 },
  { name: '墙角', read: world([213, 211], [212, 212]), at: { x: 213 - GAP, y: 212 - GAP }, dx: STEP, dy: STEP },
];

const blocked = (read: CellReader, p: Point): boolean =>
  blockedAt(p.x, p.y, RADIUS_PLAYER, 0, read(Math.floor(p.x), Math.floor(p.y)), read);

/** 服务端怎么裁:从它自己的(未取整)位置滑到客户端报的点,滑得到才收。 */
const accepted = (read: CellReader, from: Point, to: Point): boolean => {
  const s = slideMove(from.x, from.y, to.x, to.y, RADIUS_PLAYER, 0, read);
  return Math.abs(s.x - to.x) <= 1e-6 && Math.abs(s.y - to.y) <= 1e-6;
};

test('FND849-1 前提:贴墙点本身不压墙,按下行精度取整后压墙', () => {
  for (const s of SIDES) {
    ok(!blocked(s.read, s.at), `${s.name}:服务端贴墙点不压墙`);
    ok(blocked(s.read, wire(s.at)), `${s.name}:取整后压墙`);
  }
});

test('FND849-2 ★ 从取整后的点往墙里推:每一拍服务端都收', () => {
  for (const s of SIDES) {
    const slide = terrainSlideOf(s.read);
    let server: Point = s.at;
    let client: Point = wire(s.at);
    for (let i = 0; i < 4; i += 1) {
      client = slide(client.x, client.y, client.x + s.dx, client.y + s.dy, 0);
      ok(accepted(s.read, server, client), `${s.name} 第 ${i + 1} 拍被拒:(${client.x}, ${client.y})`);
      server = client;
    }
  }
});

test('FND849-3 贴着南墙横着走、往外走:照样走得动', () => {
  const s = SIDES[0]!;
  const slide = terrainSlideOf(s.read);
  const from = wire(s.at);
  const along = slide(from.x, from.y, from.x + STEP, from.y, 0);
  eq(along.x, from.x + STEP, '横向走满一步');
  ok(accepted(s.read, s.at, along), '横着走服务端收');
  const away = slide(from.x, from.y, from.x, from.y - STEP, 0);
  eq(away.y, from.y - STEP, '往外走满一步');
});

test('FND849-4 站着不动:位置一点不改', () => {
  const s = SIDES[0]!;
  const from = wire(s.at);
  const still = terrainSlideOf(s.read)(from.x, from.y, from.x, from.y, 0);
  eq(still.x, from.x, 'x 不动');
  eq(still.y, from.y, 'y 不动');
});

test('FND849-5 压得深(远超取整误差)时照旧放行,脱困不受影响', () => {
  const s = SIDES[0]!;
  const out = terrainSlideOf(s.read)(212.625, 211.75, 212.625, 211.75 + STEP, 0);
  eq(out.y, 211.75 + STEP, '压进 0.1 格仍整段放行');
});

report('WS-FND-849');
