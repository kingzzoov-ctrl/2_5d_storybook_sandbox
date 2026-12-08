/**
 * WS-FND-492 · 世界形态 v2 批 1:草甸大缓丘、河谷沿河阶地、竹林岩壁台脊(CR-32)。
 *
 * 守的是「批 1 加了地貌,而且只加在该加的地方」:
 * 三个目标群系的台地占比比 v1 有可见的上升;三区之外与 v1 逐格相同;差异只有「抬高 / 新台阶 / 仅物件重抽」三类,
 * 没有降低、没有动水;差异格都在镇、营地、祭坛的避让圈之外;每块新台地至少 3 格宽、离水留出 5 格岸带、台上的空格都走得上去,
 * 每处新台阶都真的通向一块新台地;三个开关各管一区,关哪个就整段撤回哪个,其余不受牵连。
 *
 * 阈值是批 1 第二版的实测读数加余量(c32_findings 第 8、9 节),不是先验的数:
 * 台地占比 v1 → v2(台 + 崖,%):草甸 5.0 → 15.0、河谷 1.4 → 8.2、竹林 9.7 → 17.7。
 * 后面的批改了这些读数,就在那一批里有意识地更新,不要放宽成「≥ 0」。
 *
 * 运行:`node tests/WS-FND-492-world-form-v2-batch1.test.ts`
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { REGION_DEFS, SPAWN_POINT, overworld, walkableFrom } from '../shared/world/overworld.ts';
import { isFluidBase, isSolidObj } from '../shared/world/passable.ts';

const v1 = overworld('v1');
const v2 = overworld('v2');
const N = v2.size;
const reach1 = walkableFrom(v1, SPAWN_POINT.x, SPAWN_POINT.y);
const reach2 = walkableFrom(v2, SPAWN_POINT.x, SPAWN_POINT.y);

const regionIdx = (id: string): number => REGION_DEFS.findIndex((r) => r.id === id);
const MEADOW = regionIdx('meadow');
const VALLEY = regionIdx('valley');
const BAMBOO = regionIdx('bamboo');
const TARGET = new Set([MEADOW, VALLEY, BAMBOO]);

const elevOf = (t: number): number => t & 0x3;
const baseOf = (t: number): number => (t >>> 2) & 0xf;
const objOf = (t: number): number => (t >>> 16) & 0xfff;
const ROCK = 4;
const STAIR = 377;
const PLATFORM = 2;

/** 一个群系里「台 + 崖」格占该群系全部格的百分比。 */
function highShare(ow: typeof v1, region: number): number {
  let n = 0;
  let high = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (ow.region[i] !== region) continue;
    n += 1;
    if (elevOf(ow.tiles[i]!) >= PLATFORM) high += 1;
  }
  return (high / n) * 100;
}

/** 一个群系里不跳走得到的格占该群系全部格的百分比。 */
function reachShare(ow: typeof v1, reach: Uint8Array, region: number): number {
  let n = 0;
  let r = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (ow.region[i] !== region) continue;
    n += 1;
    if (reach[i] === 1) r += 1;
  }
  return (r / n) * 100;
}

/** v2 比 v1 新抬起来的格(v1 不是台、v2 是台)。 */
const raised = new Uint8Array(N * N);
let raisedCount = 0;
for (let i = 0; i < N * N; i += 1) {
  if (elevOf(v1.tiles[i]!) !== PLATFORM && elevOf(v2.tiles[i]!) === PLATFORM) { raised[i] = 1; raisedCount += 1; }
}

test('FND492-1 三个目标群系的台地占比比 v1 有可见上升,又没有变成高原', () => {
  const rows: [string, number, number, number][] = [
    ['草甸', MEADOW, 8, 35],
    ['河谷', VALLEY, 5, 35],
    ['竹林', BAMBOO, 5, 35],
  ];
  for (const [name, rg, minGain, cap] of rows) {
    const a = highShare(v1, rg);
    const b = highShare(v2, rg);
    ok(b >= a + minGain, `★ ${name}台 + 崖占比 ${a.toFixed(1)}% → ${b.toFixed(1)}%,至少涨 ${minGain} 个百分点`);
    ok(b <= cap, `${name}台 + 崖占比不超过 ${cap}%(实得 ${b.toFixed(1)}%)`);
  }
  ok(raisedCount >= 3000, `前置:新抬高格够多(实得 ${raisedCount})`);
});

test('FND492-2 范围与分类:三区之外逐格同 v1;差异只有抬高 / 新台阶 / 仅物件重抽,不降低、不动水', () => {
  let outside = 0;
  let lowered = 0;
  let deepChanged = 0;
  let sameElevNonObj = 0;
  let raisedFloor = 0;
  let raisedBase = 0;
  let diff = 0;
  for (let i = 0; i < N * N; i += 1) {
    const a = v1.tiles[i]!;
    const b = v2.tiles[i]!;
    if (a === b) continue;
    diff += 1;
    if (!TARGET.has(v1.region[i]!)) outside += 1;
    if (elevOf(a) === PLATFORM && elevOf(b) !== PLATFORM) lowered += 1;
    if ((elevOf(a) === 0) !== (elevOf(b) === 0)) deepChanged += 1;
    /* 高程没变的格,低 16 位(高程 / 底面 / 地砖)必须不变,只许物件变。 */
    if (elevOf(a) === elevOf(b) && (a & 0xffff) !== (b & 0xffff)) sameElevNonObj += 1;
    if (raised[i] === 1) {
      if (((a >>> 6) & 0x3f) !== ((b >>> 6) & 0x3f)) raisedFloor += 1;
      /* 台脊面在竹林里换成岩石(路格的底面由路网整理,两种都许),草甸与河谷保持原底面。 */
      const want = v1.region[i] !== BAMBOO ? [baseOf(a)] : v2.road[i] === 1 ? [baseOf(a), ROCK] : [ROCK];
      if (!want.includes(baseOf(b))) raisedBase += 1;
    }
  }
  ok(diff > 3000, `前置:v1 与 v2 确有差异(实得 ${diff})`);
  eq(outside, 0, '★ 草甸 / 河谷 / 竹林之外 0 格与 v1 不同');
  eq(lowered, 0, '没有把 v1 的台地降下来');
  eq(deepChanged, 0, '深水格逐格同 v1(不动水系)');
  eq(sameElevNonObj, 0, '高程没变的格只有物件变');
  eq(raisedFloor, 0, '新台地不改地砖');
  eq(raisedBase, 0, '新台地的底面:竹林是岩石,草甸与河谷保持原样');
});

test('FND492-3 避让圈:差异格离镇心 ≥ 58、离任一祭坛 ≥ 28、离任一营地 ≥ 22', () => {
  /* 这三个半径是 `featureKeepOut` 里的值(镇半径 + 18、祭坛 28、营地 22),场地整平与居民站位都在圈里。 */
  const KEEP = { town: 58, altar: 28, outpost: 22 } as const;
  const sites = v1.sites.filter((s) => s.kind === 'town' || s.kind === 'altar' || s.kind === 'outpost');
  eq(sites.length, 17, '前置:镇 1 + 祭坛 8 + 营地 8');
  const closest = { town: Infinity, altar: Infinity, outpost: Infinity };
  let diff = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (v1.tiles[i] === v2.tiles[i]) continue;
    diff += 1;
    const x = i % N;
    const y = (i - x) / N;
    for (const s of sites) {
      if (s.kind !== 'town' && s.kind !== 'altar' && s.kind !== 'outpost') continue;
      closest[s.kind] = Math.min(closest[s.kind], Math.hypot(x - s.x, y - s.y));
    }
  }
  ok(diff > 3000, `前置:有差异格(实得 ${diff})`);
  ok(closest.town >= KEEP.town, `★ 离镇心最近 ${closest.town.toFixed(2)} ≥ ${KEEP.town}`);
  ok(closest.altar >= KEEP.altar, `★ 离祭坛最近 ${closest.altar.toFixed(2)} ≥ ${KEEP.altar}`);
  ok(closest.outpost >= KEEP.outpost, `★ 离营地最近 ${closest.outpost.toFixed(2)} ≥ ${KEEP.outpost}`);
});

test('FND492-4 新台地每一格都落在某个 3×3 全是台面的窗口里(没有单格尖刺与窄条)', () => {
  let narrow = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (raised[i] === 0) continue;
    const x = i % N;
    const y = (i - x) / N;
    let fit = false;
    for (let oy = -2; oy <= 0 && !fit; oy += 1) {
      for (let ox = -2; ox <= 0 && !fit; ox += 1) {
        let all = true;
        for (let dy = 0; dy <= 2 && all; dy += 1) {
          for (let dx = 0; dx <= 2; dx += 1) {
            const xx = x + ox + dx;
            const yy = y + oy + dy;
            if (xx < 0 || yy < 0 || xx >= N || yy >= N || elevOf(v2.tiles[yy * N + xx]!) !== PLATFORM) { all = false; break; }
          }
        }
        if (all) fit = true;
      }
    }
    if (!fit) narrow += 1;
  }
  ok(raisedCount >= 3000, `前置:新抬高格够多(实得 ${raisedCount})`);
  eq(narrow, 0, '★ 窄于 3 格的新台地格数');
});

test('FND492-5 新台地走得上去:台上的空格全部不跳走得到,各区可达不低于 v1', () => {
  let freeCells = 0;
  let freeUnreachable = 0;
  let reachable = 0;
  for (let i = 0; i < N * N; i += 1) {
    if (raised[i] === 0) continue;
    if (reach2[i] === 1) reachable += 1;
    if (isSolidObj(objOf(v2.tiles[i]!))) continue;
    freeCells += 1;
    if (reach2[i] !== 1) freeUnreachable += 1;
  }
  ok(freeCells > 2000, `前置:台上的空格够多(实得 ${freeCells})`);
  eq(freeUnreachable, 0, '★ 台上不挡路的格全部走得到(不留死台)');
  ok(reachable / raisedCount >= 0.9, `新台地整体可达 ≥ 0.9(实得 ${(reachable / raisedCount).toFixed(3)};余下的是台上的树与矿)`);
  for (const [name, rg] of [['草甸', MEADOW], ['河谷', VALLEY], ['竹林', BAMBOO]] as const) {
    const a = reachShare(v1, reach1, rg);
    const b = reachShare(v2, reach2, rg);
    ok(b >= a - 0.5, `★ ${name}可达 ${a.toFixed(1)}% → ${b.toFixed(1)}%,不低于 v1 减 0.5 个百分点`);
  }
});

test('FND492-6 新台阶:每处都紧贴一块新台地的空落脚格且本身走得到;stats.stairCells 恰好多出这些', () => {
  let newStairs = 0;
  const orphan: string[] = [];
  for (let i = 0; i < N * N; i += 1) {
    if (objOf(v2.tiles[i]!) !== STAIR || objOf(v1.tiles[i]!) === STAIR) continue;
    if (elevOf(v1.tiles[i]!) !== elevOf(v2.tiles[i]!)) continue;
    newStairs += 1;
    const x = i % N;
    const y = (i - x) / N;
    const up = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => {
      const j = (y + dy!) * N + x + dx!;
      /* 落脚格必须是空着、走得到的:落脚格上长了树,这处台阶就通向一堵墙。 */
      return j >= 0 && j < N * N && raised[j] === 1 && elevOf(v2.tiles[j]!) === elevOf(v2.tiles[i]!) + 1
        && !isSolidObj(objOf(v2.tiles[j]!)) && reach2[j] === 1;
    });
    if (!up) orphan.push(`(${x},${y}) 没有紧贴、高一层、空着且走得到的新台地落脚格`);
    if (reach2[i] !== 1) orphan.push(`(${x},${y}) 走不到`);
  }
  ok(newStairs >= 30, `前置:新台阶够多(实得 ${newStairs})`);
  eq(orphan.slice(0, 5), [], '每处新台阶都通向新台地且走得到(最多列 5 条)');
  eq(v2.stats.stairCells - v1.stats.stairCells, newStairs, 'stats.stairCells 多出的数等于新台阶数');
});

test('FND492-8 新台地与水之间留出岸带:每个新抬高格离最近的水(含海)至少 5 格', () => {
  /* 河岸整平带是 2.5 格(`carveRiver`),阶地不许贴着水抬起来,否则河谷交界会出现一级落差把岸边封死。 */
  const dist = new Uint8Array(N * N).fill(255);
  let frontier: number[] = [];
  for (let i = 0; i < N * N; i += 1) {
    const t = v2.tiles[i]!;
    if (elevOf(t) === 0 && isFluidBase(baseOf(t))) { dist[i] = 0; frontier.push(i); }
  }
  for (let d = 1; d <= 5 && frontier.length > 0; d += 1) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % N;
      for (const j of [x > 0 ? i - 1 : -1, x < N - 1 ? i + 1 : -1, i - N, i + N]) {
        if (j < 0 || j >= N * N || dist[j] !== 255) continue;
        dist[j] = d;
        next.push(j);
      }
    }
    frontier = next;
  }
  let near = 0;
  for (let i = 0; i < N * N; i += 1) if (raised[i] === 1 && dist[i]! <= 4) near += 1;
  ok(raisedCount >= 3000, `前置:新抬高格够多(实得 ${raisedCount})`);
  eq(near, 0, '★ 离水不足 5 格的新台地格数');
});

/* ───── 开关独立性:改源码里的开关行,放进临时目录,子进程里各生成一遍 ───── */

const FLAGS_ALL = 'meadow: true, valley: true, bamboo: true,';
const SRC_PATH = fileURLToPath(new URL('../shared/world/overworld.ts', import.meta.url));
const SHARED = fileURLToPath(new URL('../shared', import.meta.url));

/** 子进程:取 v2,把 tiles 以 base64 回报。`process.execArgv` 带上 tsx 的加载器,原生 Node 24 下它是空的。 */
const CHILD_SRC = `
const mod = await import(process.argv[1]);
const ow = mod.overworld('v2');
console.log(Buffer.from(ow.tiles.buffer, ow.tiles.byteOffset, ow.tiles.byteLength).toString('base64'));
`;

function tilesOfText(dir: string, text: string): Uint32Array {
  writeFileSync(join(dir, 'shared/world/overworld.ts'), text);
  const out = execFileSync(
    process.execPath,
    [...process.execArgv, '--input-type=module', '-e', CHILD_SRC, new URL(`file://${dir}/shared/world/overworld.ts`).href],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 240_000 },
  );
  const buf = Buffer.from(out.trim().split('\n').pop()!, 'base64');
  return new Uint32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
}

function tilesWith(dir: string, flagLine: string, src: string): Uint32Array {
  return tilesOfText(dir, src.replace(FLAGS_ALL, flagLine));
}

/** 临时目录:`overworld.ts` 由调用方写入,它依赖的几份文件软链回车道树。 */
function makeScaffold(): string {
  const dir = mkdtempSync(join(tmpdir(), 'c32_sw_'));
  mkdirSync(join(dir, 'shared/world'), { recursive: true });
  symlinkSync(join(SHARED, 'types'), join(dir, 'shared/types'));
  for (const f of ['noise.ts', 'landmarks.ts', 'passable.ts']) symlinkSync(join(SHARED, 'world', f), join(dir, 'shared/world', f));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n');
  return dir;
}

test('FND492-7 三个开关各管一区:全关 = v1;关某一个,本区回到 v1、其余两区与全开逐格相同', () => {
  const src = readFileSync(SRC_PATH, 'utf8');
  eq(src.split(FLAGS_ALL).length - 1, 1, '前置:开关行在源码里恰好出现 1 次');
  const dir = makeScaffold();
  try {
    const all = tilesWith(dir, FLAGS_ALL, src);
    const count = (a: Uint32Array, b: Uint32Array, keep: (i: number) => boolean): number => {
      let n = 0;
      for (let i = 0; i < N * N; i += 1) if (a[i] !== b[i] && keep(i)) n += 1;
      return n;
    };
    eq(count(all, v2.tiles, () => true), 0, '前置:改写开关行的副本全开时与进程内 v2 逐格相同');

    const none = tilesWith(dir, 'meadow: false, valley: false, bamboo: false,', src);
    eq(count(none, v1.tiles, () => true), 0, '★ 三个开关全关 ⇒ 与 v1 逐格相同');

    const variants: [string, string, number][] = [
      ['草甸', 'meadow: false, valley: true, bamboo: true,', MEADOW],
      ['河谷', 'meadow: true, valley: false, bamboo: true,', VALLEY],
      ['竹林', 'meadow: true, valley: true, bamboo: false,', BAMBOO],
    ];
    for (const [name, line, rg] of variants) {
      const t = tilesWith(dir, line, src);
      eq(count(t, v1.tiles, (i) => v1.region[i] === rg), 0, `★ 关${name}:${name}区回到 v1`);
      eq(count(t, all, (i) => v1.region[i] !== rg), 0, `★ 关${name}:其余两区与全开逐格相同`);
      ok(count(t, all, (i) => v1.region[i] === rg) > 500, `关${name}确实改变了${name}区(开关不是摆设)`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('FND492-9 收口的撤回路径:台阶口一处也开不出来时,开不了口的整块新台地已撤回,台上不挡路的格仍全部走得到', () => {
  /* 真世界里每块走不上去的台地都开得出口,「开不了口就整块撤回」那条路径从不触发,
     单看成品抓不到它坏了;所以改写源码让台阶口一处也开不出来,逼它走撤回路径,再看成品。 */
  const src = readFileSync(SRC_PATH, 'utf8');
  const anchor = 'if (j < 0 || j >= N * N || reach[j] === 0 || keep[j] === 1) continue;';
  eq(src.split(anchor).length - 1, 1, '前置:禁开口的锚点在源码里恰好出现 1 次');
  const dir = makeScaffold();
  try {
    const t = tilesOfText(dir, src.replace(anchor, 'continue;'));
    const reach = walkableFrom({ ...v2, tiles: t }, SPAWN_POINT.x, SPAWN_POINT.y);
    let raisedNow = 0;
    let freeUnreachable = 0;
    let newStairs = 0;
    for (let i = 0; i < N * N; i += 1) {
      const a = v1.tiles[i]!;
      const b = t[i]!;
      /* 路格上的新台阶是 `buildRoads` 自己整理路面高程时放的(v2 的路格与 v1 逐格相同,见 491-4),
         不归收口管;收口的台阶口要求 `road === 0`,所以只数非路格。 */
      if (objOf(b) === STAIR && objOf(a) !== STAIR && v1.road[i] === 0) newStairs += 1;
      if (elevOf(a) === PLATFORM || elevOf(b) !== PLATFORM) continue;
      raisedNow += 1;
      if (!isSolidObj(objOf(b)) && reach[i] !== 1) freeUnreachable += 1;
    }
    eq(newStairs, 0, '前置:这份副本里收口没有放任何台阶口(非路格上没有新台阶)');
    ok(raisedNow < raisedCount, `★ 撤回确实发生:新台地格 ${raisedNow} < 正常 v2 的 ${raisedCount}`);
    eq(freeUnreachable, 0, '★ 没有台阶口的新台地要么靠路网连得上,要么整块撤回:台上没有走不到的空格');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

report('WS-FND-492');
