/**
 * WS-FND-490 · 世界形态:v1 逐字节冻结与缓存隔离(CR-32 步骤 A)。
 *
 * 守的是「加形态不许动老世界」:
 * 无参 `overworld()` 与 `overworld('v1')` 是同一份结果,三个数组的 sha256 与六项统计逐位等于改前基线;
 * `'v2'` 另存一份、生成确定、与 v1 互不污染;v2 里出现的地标号不越出现有的 760..777。
 * 读主世界的 37 个套件、所有调用点都靠 v1 冻结继续成立,所以这里的完整 sha 是整张图的哨兵。
 *
 * v1 的 64 位 sha 取自改前基线(头 9863422)。这些常量不许动:它们变了就是老世界变了,
 * 先找是谁改了 v1 的生成路径,不要改期望。
 *
 * 为什么用子进程:同进程里两次调用拿到的是缓存里的同一个对象,证明不了「确定」与「隔离」;
 * 起干净进程各算一遍再比 sha,不必为此给冻结层加导出。
 *
 * 运行:`node tests/WS-FND-490-world-form-freeze.test.ts`
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { isLandmark } from '../shared/world/landmarks.ts';
import { overworld, WORLD_SIZE, type WorldForm } from '../shared/world/overworld.ts';

/** 改前基线的 v1 读数(头 9863422,探针在 /tmp/s2_base 上实测)。 */
const V1_SHA = {
  tiles: '616154a11fc3c2d90d661e4f6f7a086796155a697f654572c95f13a538b63069',
  region: 'd2ca55a25a5e372968d7ca9722bfe36843b72e6ae3c92c8e36848e72e349af1e',
  road: 'e6aeb31b0f88d2adfffe597bebebeabd597213d1a07674c4eb4173200d3a7cce',
};
const V1_STATS = { land: 148122, sea: 114022, road: 6683, bridge: 103, stair: 68, obj: 20596 };
const V1_REGION_CELLS = [5024, 25669, 15551, 14217, 17053, 14992, 16197, 14467, 13659, 11066, 227];

/** 地标号在 v2 里只许用现有的这一段(新地标另开 CR)。 */
const LANDMARK_USED_MIN = 760;
const LANDMARK_USED_MAX = 777;

type Digest = { tiles: string; region: string; road: string };

const sha = (a: ArrayBufferView): string =>
  createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
const digestOf = (ow: ReturnType<typeof overworld>): Digest => ({
  tiles: sha(ow.tiles), region: sha(ow.region), road: sha(ow.road),
});

const OVERWORLD_URL = new URL('../shared/world/overworld.ts', import.meta.url).href;

/** 子进程按给定顺序取各形态并回报 sha;`process.execArgv` 带上 tsx 的加载器,原生 Node 24 下它是空的。 */
const CHILD_SRC = `
import { createHash } from 'node:crypto';
const [modUrl, order] = process.argv.slice(1);
const mod = await import(modUrl);
const sha = (a) => createHash('sha256').update(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).digest('hex');
const out = {};
for (const form of order.split(',')) {
  const ow = mod.overworld(form);
  out[form] = { tiles: sha(ow.tiles), region: sha(ow.region), road: sha(ow.road) };
}
console.log(JSON.stringify(out));
`;

function inFreshProcess(order: readonly WorldForm[]): Record<string, Digest> {
  const out = execFileSync(
    process.execPath,
    [...process.execArgv, '--input-type=module', '-e', CHILD_SRC, OVERWORLD_URL, order.join(',')],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000 },
  );
  return JSON.parse(out.trim().split('\n').pop()!) as Record<string, Digest>;
}

const v1 = overworld('v1');
const v2 = overworld('v2');

test('FND490-1 v1 冻结:三个数组的完整 sha256 与六项统计、区域格数、场地数逐位等于改前基线', () => {
  const d = digestOf(v1);
  eq(d.tiles, V1_SHA.tiles, 'tiles sha256');
  eq(d.region, V1_SHA.region, 'region sha256');
  eq(d.road, V1_SHA.road, 'road sha256');
  const s = v1.stats;
  eq([s.landCells, s.seaCells, s.roadCells, s.bridgeCells, s.stairCells, s.objCells],
    [V1_STATS.land, V1_STATS.sea, V1_STATS.road, V1_STATS.bridge, V1_STATS.stair, V1_STATS.obj], '六项统计');
  eq(s.regionCells, V1_REGION_CELLS, '各区格数');
  eq(v1.sites.length, 18, '场地数');
});

test('FND490-2 无参 overworld() 就是 overworld(\'v1\'):同一个对象,读主世界的套件与调用点不用改', () => {
  ok(overworld() === v1, '无参与 v1 是同一对象');
  ok(overworld() === overworld(), '重复调用不重算');
});

test('FND490-3 v2 另存一份:对象与数组都和 v1 不同,尺寸同,重复调用拿到同一份', () => {
  ok(v2 !== v1, 'v2 与 v1 是两个对象');
  ok(v2.tiles !== v1.tiles && v2.region !== v1.region && v2.road !== v1.road, '三个数组互不共用');
  eq([v2.size, v2.tiles.length, v2.region.length, v2.road.length],
    [WORLD_SIZE, WORLD_SIZE * WORLD_SIZE, WORLD_SIZE * WORLD_SIZE, WORLD_SIZE * WORLD_SIZE], '尺寸同 v1');
  ok(overworld('v2') === v2, 'v2 重复调用不重算');
});

test('FND490-4 v2 生成确定:两个干净进程各算一遍 sha 相同,且等于本进程缓存里的那份', () => {
  const a = inFreshProcess(['v2']);
  const b = inFreshProcess(['v2']);
  eq(a.v2, b.v2, '两个独立进程的 v2 sha 相同');
  eq(a.v2, digestOf(v2), '独立进程现算的 v2 等于本进程缓存里的 v2');
});

test('FND490-5 缓存隔离:先 v2 后 v1、先 v1 后 v2,v1 的 sha 都不变,v2 也不受顺序影响', () => {
  const v2First = inFreshProcess(['v2', 'v1']);
  const v1First = inFreshProcess(['v1', 'v2']);
  eq(v2First.v1, V1_SHA, '先取 v2 再取 v1:v1 仍等于基线');
  eq(v1First.v1, V1_SHA, '先取 v1 再取 v2:v1 仍等于基线');
  eq(v2First.v2, v1First.v2, 'v2 与取用顺序无关');
  eq(digestOf(overworld('v1')), V1_SHA, '本进程取过 v2 之后 v1 仍等于基线');
});

test('FND490-7 v2 的地形确实不同于 v1(没有它,490-4 / 490-5 在 v2 等于 v1 时也是空转通过)', () => {
  const d1 = digestOf(v1);
  const d2 = digestOf(v2);
  ok(d2.tiles !== d1.tiles, 'v2 的 tiles sha256 不等于 v1');
  let diff = 0;
  for (let i = 0; i < v1.tiles.length; i += 1) if (v1.tiles[i] !== v2.tiles[i]) diff += 1;
  ok(diff > 0, `v2 与 v1 至少有一格不同(实得 ${diff})`);
});

test('FND490-6 v2 里出现的地标号全部落在 760..777(本 CR 不加新地标)', () => {
  const seen = new Set<number>();
  for (let i = 0; i < v2.tiles.length; i += 1) {
    const obj = (v2.tiles[i]! >>> 16) & 0xfff;
    if (isLandmark(obj)) seen.add(obj);
  }
  ok(seen.size > 0, '前置:v2 里有地标');
  const stray = [...seen].filter((o) => o < LANDMARK_USED_MIN || o > LANDMARK_USED_MAX);
  eq(stray, [], '没有越出 760..777 的地标号');
});

report('WS-FND-490');
