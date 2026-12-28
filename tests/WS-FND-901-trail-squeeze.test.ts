/**
 * WS-FND-901:第一份差事的指路在有别的路时不钻一格缝,晚一点收手也走得到、不来回反向。
 *
 * 2026-12-27 模拟(晚 125 毫秒反应、照箭头走回阿榫处):24 条路线有 2 条走不到,另计出 651 次反向。
 * 身体半径 .35,过一格缝最多偏中线 .15,晚收手一次就多走半格多。
 */
import { ok, report, test } from '../shared/testing/harness.ts';
import { overworld, overworldCell } from '../shared/world/overworld.ts';
import { blockedAt, slideMove } from '../shared/world/passable.ts';
import { RADIUS_PLAYER } from '../shared/types/physics.ts';
import { CHUNK_SIZE } from '../shared/types/tile.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { createFirstPickTrail } from '../client/src/ui/first_pick_trail.ts';
import { screenToMap } from '../client/src/stage/assembly_math.ts';

type Point = { x: number; y: number };
type Input = Parameters<ReturnType<typeof createFirstPickTrail>['read']>[0];

const real = overworld();
const S = CHUNK_SIZE;
const at = (x: number, y: number): number => y * real.size + x;
const npc = { id: 'npc_carpenter', name: '木匠·阿榫', x: 243, y: 252,
  quest: { id: 'quest_first_pick', title: '第一把镐', needItemId: 101, needCount: 6 } };
/* 已接单、木头够了、斧在手:指引只剩「回去找阿榫」。 */
const fixed = { live: true, playerId: 'one', npcs: [npc], ledger: new Map([[npc.id, 1]]),
  bag: [{ id: 201, count: 1 }, { id: 101, count: 6 }], talkTarget: null };
/* 指引只给这四个屏幕方向。 */
const SCREEN: Record<string, [number, number]> = { '↗': [1, -1], '↙': [-1, 1], '↖': [-1, -1], '↘': [1, 1] };
const OPPOSITE: Record<string, string> = { '↗': '↙', '↙': '↗', '↖': '↘', '↘': '↖' };
const STEP = 0.140625; // 一拍的步长,同 WS-FND-849

const readerOf = (tiles: typeof real.tiles) => {
  const world = { ...real, tiles };
  return (x: number, y: number) => overworldCell(world, x, y);
};
const free = (tiles: typeof real.tiles, p: Point): boolean => {
  const read = readerOf(tiles);
  return !blockedAt(p.x, p.y, RADIUS_PLAYER, 0, read(Math.floor(p.x), Math.floor(p.y)), read);
};

function storeOf(tiles: typeof real.tiles): ClientChunkStore {
  const store = new ClientChunkStore();
  for (let cy = 10; cy <= 18; cy += 1) for (let cx = 11; cx <= 18; cx += 1) {
    const chunk = new Uint32Array(S * S);
    for (let y = 0; y < S; y += 1) for (let x = 0; x < S; x += 1) {
      chunk[y * S + x] = tiles[at(cx * S + x, cy * S + y)]!;
    }
    store.applyFrame({ wireVersion: 1, bytesConsumed: 0, chunks: [{ cx, cy, version: 1, tiles: chunk }] });
  }
  return store;
}

/** 照着箭头走,手上的动作比屏幕上的字晚 `delay` 拍。 */
function walk(tiles: typeof real.tiles, chunks: ClientChunkStore, start: Point, delay: number) {
  const read = readerOf(tiles);
  const route = createFirstPickTrail();
  const seen: (string | null)[] = [];
  const cells = new Set<string>();
  let me = start, last = '', reversals = 0;
  for (let t = 0; t < 2000; t += 1) {
    cells.add(`${Math.floor(me.x)},${Math.floor(me.y)}`);
    if (Math.hypot(me.x - npc.x, me.y - npc.y) <= 2.5) return { arrived: true, reversals, cells };
    const text = route.read({ ...fixed, me, chunks } as unknown as Input)?.hud.text ?? '';
    const arrow = text.match(/[↗↙↖↘]/)?.[0] ?? null;
    if (arrow !== null) {
      if (OPPOSITE[arrow] === last) reversals += 1;
      last = arrow;
    }
    seen.push(arrow);
    const act = seen[Math.max(0, seen.length - 1 - delay)];
    if (!act) continue;
    const m = screenToMap(...SCREEN[act]!);
    const k = STEP / Math.hypot(m.x, m.y);
    const next = slideMove(me.x, me.y, me.x + m.x * k, me.y + m.y * k, RADIUS_PLAYER, 0, read);
    me = { x: next.x, y: next.y };
  }
  return { arrived: false, reversals, cells };
}

/* 合成地形:全是出生点那种空地,y=270 一整排松树,只在 `gaps` 列开口。 */
function walled(gaps: readonly number[]): typeof real.tiles {
  const open = real.tiles[at(256, 260)]!;
  let pine: number | undefined;
  for (let y = 170; y < 300 && pine === undefined; y += 1) for (let x = 186; x < 298; x += 1) {
    if (overworldCell(real, x, y)?.obj === 101) { pine = real.tiles[at(x, y)]!; break; }
  }
  const tiles = real.tiles.slice().fill(open);
  for (let x = 176; x < 304; x += 1) if (!gaps.includes(x)) tiles[at(x, 270)] = pine!;
  return tiles;
}

test('FND901-1 前提:墙格站不进,缺口站得进', () => {
  const tiles = walled([243]);
  ok(free(tiles, { x: 243.5, y: 270.5 }), '缺口是空的');
  ok(!free(tiles, { x: 244.5, y: 270.5 }), '墙是实的');
});

test('FND901-2 ★ 旁边有宽口时,不领人钻一格缝', () => {
  const tiles = walled([243, 247, 248, 249]);
  const r = walk(tiles, storeOf(tiles), { x: 243.5, y: 275.5 }, 0);
  ok(r.arrived, '走到阿榫处');
  ok(!r.cells.has('243,270'), '没走一格缝');
});

test('FND901-3 只有一格缝时照样指过去', () => {
  const tiles = walled([243]);
  const r = walk(tiles, storeOf(tiles), { x: 247.5, y: 275.5 }, 0);
  ok(r.arrived, '走到阿榫处');
  ok(r.cells.has('243,270'), '从缝里过');
});

test('FND901-4 ★ 默认地图上晚 125 毫秒收手:24 条路线都走到,箭头不来回反向', () => {
  const pines: (Point & { d: number })[] = [];
  for (let y = 170; y < 300; y += 1) for (let x = 186; x < 298; x += 1) {
    if (overworldCell(real, x, y)?.obj !== 101) continue;
    const stand = [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dx, dy]) => ({ x: x + dx! + 0.5, y: y + dy! + 0.5 })).find((p) => free(real.tiles, p));
    if (stand) pines.push({ ...stand, d: Math.hypot(stand.x - npc.x, stand.y - npc.y) });
  }
  pines.sort((a, b) => a.d - b.d);
  const pool = pines.filter((p) => p.d > 8).slice(0, 360);
  const starts = pool.filter((_, i) => i % Math.max(1, Math.floor(pool.length / 24)) === 0).slice(0, 24);
  ok(starts.length === 24, `抽到 ${starts.length} 个起点`);
  const chunks = storeOf(real.tiles);
  const runs = starts.map((s) => walk(real.tiles, chunks, { x: s.x, y: s.y }, 4));
  const arrived = runs.filter((r) => r.arrived).length;
  const reversals = runs.reduce((n, r) => n + r.reversals, 0);
  ok(arrived === 24, `走到 ${arrived}/24`);
  ok(reversals === 0, `反向 ${reversals} 次`);
});

report('WS-FND-901');
