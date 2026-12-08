/**
 * WS-FND-491 · 世界形态 v2 的不变量(CR-32 步骤 A 起,每一批落地后都要重跑)。
 *
 * 守的是「v2 再怎么加地貌,这张图仍然是能玩的、该不动的不动」:
 * 18 个场地、35 位居民的站位格、出生点、八座祭坛逐格等于 v1;路网与群系划分逐格等于 v1;
 * 不跳也能走到的陆地不少于 85%;台阶与栈桥数不低于 195 的下限;挡路资源仍互不相邻;
 * 营地仍摆得出来且每处落脚格合格。
 *
 * 为什么营地不钉「与 v1 逐项相同」:营地是全图一次摆放、彼此挤占间距的(`planCamps` 的两步摆法),
 * 动了几个群系的地势,没动过的群系的营地也会重新分配(实测 oasis 6 → 5、ruins 4 → 5)。
 * 这是现行 `planCamps` 的性质,不是 v2 地貌盖到了别区,所以只钉总数、非空、落脚格合格、每区至少一处。
 *
 * 运行:`node tests/WS-FND-491-world-form-v2-invariants.test.ts`
 */
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { Landmark } from '../shared/world/landmarks.ts';
import {
  NPC_SPOTS, REGION_DEFS, REGION_SEA, SPAWN_POINT, overworld, overworldCell, walkableFrom,
} from '../shared/world/overworld.ts';
import { canEnter, isSolidObj } from '../shared/world/passable.ts';
import { planCamps } from '../server/src/mobs/camps.ts';
import { STORY_NPC_SPOTS } from '../server/src/npc/story_npcs.ts';

const v1 = overworld('v1');
const v2 = overworld('v2');
const N = v2.size;
const reach1 = walkableFrom(v1, SPAWN_POINT.x, SPAWN_POINT.y);
const reach2 = walkableFrom(v2, SPAWN_POINT.x, SPAWN_POINT.y);
const objOf = (t: number): number => (t >>> 16) & 0xfff;

/** 不跳可达比例的下限:v1 实测 0.8810,`FND195-2` 的底线是 0.8,这里给 v2 的硬红线 0.85。 */
const REACH_FLOOR = 0.85;

const spots: [string, { x: number; y: number }][] = [
  ...Object.entries(NPC_SPOTS),
  ...Object.entries(STORY_NPC_SPOTS),
];

test('FND491-1 18 个场地逐项 id / name / kind / region / 坐标等于 v1', () => {
  eq(v2.sites.length, 18, '场地数');
  eq(v2.sites, v1.sites, '场地表逐项相同');
});

test('FND491-2 35 位居民站位:格内容与 v1 逐格相同、无挡路物、不跳走得到', () => {
  eq(spots.length, 35, '旧 19 位 + 新 16 位');
  const bad: string[] = [];
  for (const [id, p] of spots) {
    const i = p.y * N + p.x;
    if (v2.tiles[i] !== v1.tiles[i]) bad.push(`${id} 格内容与 v1 不同`);
    if (isSolidObj(objOf(v2.tiles[i]!))) bad.push(`${id} 站在挡路物上`);
    if (reach2[i] !== 1) bad.push(`${id} 从出生点走不到`);
  }
  eq(bad, [], '居民站位全部合格');
});

test('FND491-3 出生点与八座祭坛:格内容逐格等于 v1;出生点走得到,祭坛周围两格内走得到', () => {
  const sp = SPAWN_POINT.y * N + SPAWN_POINT.x;
  eq(v2.tiles[sp], v1.tiles[sp], '出生点格内容');
  eq(reach2[sp], 1, '出生点自己在可达集里');
  const cellAt = (x: number, y: number) => overworldCell(v2, x, y)!;
  ok(canEnter(cellAt(SPAWN_POINT.x, SPAWN_POINT.y), cellAt(SPAWN_POINT.x, SPAWN_POINT.y), 0), '出生点可进入');
  const altars = v2.sites.filter((s) => s.kind === 'altar');
  eq(altars.length, 8, '八座祭坛');
  for (const a of altars) {
    const i = a.y * N + a.x;
    eq(v2.tiles[i], v1.tiles[i], `${a.name} 格内容`);
    eq(objOf(v2.tiles[i]!), Landmark.ALTAR, `${a.name} 正中是祭坛`);
    let near = false;
    for (let dy = -2; dy <= 2 && !near; dy += 1) {
      for (let dx = -2; dx <= 2; dx += 1) if (reach2[(a.y + dy) * N + a.x + dx] === 1) { near = true; break; }
    }
    ok(near, `★ ${a.name} 周围走得到`);
  }
});

test('FND491-4 路网与群系划分逐格等于 v1;陆海格数不变', () => {
  let roadDiff = 0;
  let regionDiff = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (v1.road[i] !== v2.road[i]) roadDiff += 1;
    if (v1.region[i] !== v2.region[i]) regionDiff += 1;
  }
  eq([roadDiff, regionDiff], [0, 0], '路格与区域逐格相同(v2 的地貌不改路、不改区)');
  eq([v2.stats.landCells, v2.stats.seaCells, v2.stats.roadCells, v2.stats.bridgeCells],
    [v1.stats.landCells, v1.stats.seaCells, v1.stats.roadCells, v1.stats.bridgeCells], '陆 / 海 / 路 / 栈桥格数不变');
});

test('FND491-5 不跳可达比例不低于 0.85,台阶与栈桥不低于 195 的下限', () => {
  const ratio = (reach: Uint8Array, land: number): number => {
    let total = 0;
    for (let i = 0; i < reach.length; i += 1) total += reach[i]!;
    return total / land;
  };
  const r1 = ratio(reach1, v1.stats.landCells);
  const r2 = ratio(reach2, v2.stats.landCells);
  ok(r1 >= REACH_FLOOR, `前置:v1 本身过线(实得 ${r1.toFixed(4)})`);
  ok(r2 >= REACH_FLOOR, `★ v2 不跳可达 ≥ ${REACH_FLOOR}(实得 ${r2.toFixed(4)})`);
  /* 0.85 的底线留了 3 个百分点的余量,单靠它抓不住「台阶口没开」(实测只掉到约 0.859);v2 只许加台地,不许让走得到的陆地变少。 */
  ok(r2 >= r1 - 0.005, `★ v2 不跳可达不低于 v1 减 0.5 个百分点(v1 ${r1.toFixed(4)} → v2 ${r2.toFixed(4)})`);
  ok(v2.stats.stairCells >= 30, `台阶 ≥ 30(实得 ${v2.stats.stairCells})`);
  ok(v2.stats.bridgeCells >= 60, `栈桥 ≥ 60(实得 ${v2.stats.bridgeCells})`);
  ok(v2.stats.stairCells >= v1.stats.stairCells, `v2 的台阶不少于 v1(${v2.stats.stairCells} ≥ ${v1.stats.stairCells})`);
});

test('FND491-6 挡路的资源在 v2 里仍互不相邻:林子里永远有路', () => {
  let adjacent = 0;
  let solidNatural = 0;
  for (let y = 1; y < N - 1; y += 1) {
    for (let x = 1; x < N - 1; x += 1) {
      const o = objOf(v2.tiles[y * N + x]!);
      if (o < 101 || o > 130 || !isSolidObj(o)) continue;
      solidNatural += 1;
      for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]] as const) {
        const n = objOf(v2.tiles[(y + dy) * N + x + dx]!);
        if (n >= 101 && n <= 130 && isSolidObj(n)) adjacent += 1;
      }
    }
  }
  ok(solidNatural > 3000, `树和矿够多(实得 ${solidNatural})`);
  eq(adjacent, 0, '★ 没有两棵树 / 两块矿贴在一起');
});

test('FND491-7 营地:总数同 v1、无空营地、落脚格全部合格、每个陆地群系至少一处', () => {
  const c1 = planCamps(v1);
  const c2 = planCamps(v2);
  eq(c2.length, c1.length, '营地总数同 v1');
  const perRegion = new Map<string, number>();
  const bad: string[] = [];
  for (const c of c2) {
    perRegion.set(c.region, (perRegion.get(c.region) ?? 0) + 1);
    if (c.cells.length === 0) bad.push(`${c.id} 没有落脚格`);
    const centre = v2.tiles[Math.floor(c.y) * N + Math.floor(c.x)]! & 3;
    for (const [x, y] of c.cells) {
      const i = y * N + x;
      const t = v2.tiles[i]!;
      if (objOf(t) !== 0) bad.push(`${c.id} (${x},${y}) 有物件`);
      else if (v2.road[i] === 1) bad.push(`${c.id} (${x},${y}) 在路上`);
      else if ((t & 3) !== centre) bad.push(`${c.id} (${x},${y}) 与圆心不同高`);
      else if (reach2[i] !== 1) bad.push(`${c.id} (${x},${y}) 走不到`);
    }
  }
  eq(bad.slice(0, 5), [], '落脚格全部合格(最多列 5 条)');
  for (const r of REGION_DEFS) {
    if (r.id === 'town' || r.id === 'islet') continue;
    ok((perRegion.get(r.id) ?? 0) >= 1, `${r.name} 至少有一处营地`);
  }
  ok(REGION_SEA === 255, '前置:海的区域号');
});

report('WS-FND-491');
