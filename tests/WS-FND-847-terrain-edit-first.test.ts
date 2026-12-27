/**
 * WS-FND-847:进场地图还没发完时,刚改过的地形要排到前面发。
 *
 * 无头浏览器实测:放下方块约 6 秒后才传到客户端,这段时间人看不到它,往上走还会被服务端拉回。
 * 原因是下发队列没发完就不算新变更。客户端套用区块时不比版本号,所以插队的同时必须
 * 把队列里同一块的旧版本剔掉。
 */
import { eq, report, test } from '../shared/testing/harness.ts';
import { promoteTerrainFrames } from '../server/src/net/ws_server.ts';
import {
  decodeTerrainFrames, encodeTerrainFrames, type TerrainChunkInput,
} from '../shared/net/terrain.ts';

const PER_WINDOW = 2;
const chunk = (cx: number, cy: number, version: number): TerrainChunkInput =>
  ({ cx, cy, version, tiles: new Uint32Array(256).fill(version) });
const row = (cy: number, n: number, version: number): TerrainChunkInput[] =>
  Array.from({ length: n }, (_, cx) => chunk(cx, cy, version));
const ids = (frames: readonly Uint8Array[]): string[] =>
  decodeTerrainFrames(frames).map((c) => `${c.cx},${c.cy}`).sort();
const versionsOf = (frames: readonly Uint8Array[], cx: number, cy: number): number[] =>
  decodeTerrainFrames(frames).filter((c) => c.cx === cx && c.cy === cy).map((c) => c.version);
const rowsIn = (frame: Uint8Array): number[] =>
  [...new Set(decodeTerrainFrames([frame]).map((c) => c.cy))];

/* 进场地图:40 块,一帧还没发。 */
const join = (): Uint8Array[] => encodeTerrainFrames(row(0, 40, 1));
const one = (): Uint8Array[] => encodeTerrainFrames([chunk(37, 0, 2)]);

test('FND847-1 刚改的块进第一帧', () => {
  const q = promoteTerrainFrames(one(), join(), PER_WINDOW);
  eq(versionsOf([q[0]!], 37, 0), [2], '第一帧就带新版本');
});

test('FND847-2 队列里同一块的旧版本剔掉,别的块一块不少', () => {
  const q = promoteTerrainFrames(one(), join(), PER_WINDOW);
  eq(versionsOf(q, 37, 0), [2], '旧版本若留在后面,会盖掉新方块');
  eq(ids(q), ids(join()), '进场地图的每一块仍在,且各一次');
});

test('FND847-3 改动超过一个发送窗口时,进场地图每轮仍分到一帧', () => {
  const q = promoteTerrainFrames(encodeTerrainFrames(row(5, 24, 2)), join(), PER_WINDOW);
  eq(rowsIn(q[0]!), [5], '第一帧给改动');
  eq(rowsIn(q[1]!), [0], '第二帧给进场地图');
  eq(ids(q).length, 64, '40 + 24 块,不丢不重');
});

test('FND847-4 排队中的改动再改一次:换成新内容,不挪到队尾', () => {
  const first = promoteTerrainFrames(encodeTerrainFrames(row(5, 24, 2)), join(), PER_WINDOW);
  const second = promoteTerrainFrames(encodeTerrainFrames([chunk(0, 5, 3)]), first, PER_WINDOW);
  eq(versionsOf([second[0]!], 0, 5), [3], '仍在第一帧,内容是新的');
  eq(versionsOf(second, 0, 5), [3], '旧内容不留');
});

test('FND847-5 排队中的插队帧仍算插队帧:后来的改动不抢到先来的前面', () => {
  const first = promoteTerrainFrames(encodeTerrainFrames(row(5, 24, 2)), join(), PER_WINDOW);
  const second = promoteTerrainFrames(encodeTerrainFrames([chunk(3, 9, 2)]), first, PER_WINDOW);
  eq(rowsIn(second[0]!), [5], '先来的改动还在第一帧');
  eq(rowsIn(second[1]!), [0], '进场地图这一轮仍分到一帧');
  eq(versionsOf(second, 3, 9), [2], '新改动也在队里');
  eq(ids(second).length, 65, '40 + 24 + 1 块,不丢不重');
});

report('WS-FND-847');
