/**
 * WS-FND-299 · 蓝图框选的 `tileAt` 读的是启动时拼的本地 64×64 `roofMask`,不是服务端真地形,而且不看 z
 *
 * ## 缺陷(读数见 `/root/review/.tools/demoaudit_findings.md`,本套件独立复核并钉成判据)
 * 修前 `boot.ts` 里:
 *   const tileAt = (gx, gy) => { if (gx < 0 || gy < 0 || gx >= WORLD_CELLS || gy >= WORLD_CELLS) return 0;
 *                                return roofMask.tiles[gy * WORLD_CELLS + gx]!; };
 *   const bp = collectBlueprint(range, tileAt, [0, 1, 2]);
 * - `roofMask.tiles` 是 `WORLD_CELLS`(= `demo_world.ts` 的 64)宽的本地拷贝:写侧不检查 gx、gy < 64 会回绕污染,
 *   还被盖了 (44,44) 周围的人造印章(obj = 372);读侧越界(≥ 64)恒返回 0。设计图是 192 格、主世界是 512 格 ⇒
 *   营地 88..104 框选 filled = 0,东南 100..190 框选 filled = 0(实测:修前读数,见 demolegacy_probe_old.mts)。
 * - `tileAt` 是 2 参函数却被当 3 参 `getTile(x, y, z)` 传入:z 被忽略,三层 [0,1,2] 都收到同一份 tile ⇒
 *   「非空构件」被数成 3 倍(evid-iso 里 630 = 3 × 210)。`collectBlueprint` 的契约本来就是「32 位单元值,缺失返回 0」,
 *   重复来自调用方 ⇒ 读侧修就够,不改 `collectBlueprint`。调用写的 `[0,1,2]` 还丢了 z = -1(elev 0)那一层。
 *
 * ## 修法
 * 新增纯函数 `stage/blueprint_tiles.ts`:块表(`"cx,cy"` → 256 格)+ `blueprintTileAt(table, gx, gy, z)`
 * 只在 `ELEV_TO_Z[elev] === z` 的那一层返回该格整格值;缺块 / 越界 / 非层值 z 返回 0。
 * `boot.ts` 启动时用设计图占位 `chunks` 建表,`applyTerrainChunks` 每次块落地后与 `fillGroundZ` 同一份 `plan.rebuild` 更新,
 * `tileAt` 改读它并带 z,`collectBlueprint` 用默认层 `[-1,0,1,2]`。
 *
 * ## 判据(纯函数层 + 真源码执行 + 源码钉)
 *  FND299-1  营地 88..104(真设计图):filled = 289 = area,每格恰收一次,逐格与独立真值相等;
 *  FND299-2  东南 100..190 经 `clampCellRange`(113..176):filled = 4096,逐格相等,各层格数 = 独立直方图;
 *  FND299-3  同一 (x,y) 不同 z 只在匹配层返回(四种海拔都取样),非层值 z 返回 0;
 *  FND299-4  全图 192×192×4 层逐格与独立真值相等(抓块坐标取整、gx/gy 互换、层表取错、块边界 ±1);
 *  FND299-5  越界 / 缺块 / 坏坐标 / 空表返回 0,缺一块只有那 256 格归 0;
 *  FND299-6  不再 3 倍:[0,1,2] 的 filled = 各层 filled 之和,去重格数 = cells 条数;默认层 = 面积;
 *  FND299-7  整块覆盖不合并:同块新字节落地后旧占位读不到;
 *  FND299-8  真 `applyTerrainChunks` 源码(+ 真块仓 + 真 `planTerrainRebuild`):首帧整份、增量脏块,每次都读到最新,空仓不动表;
 *  FND299-9  真 `tileAt` 源码:三参,读块表,与纯函数逐点相同,营地走真 `collectBlueprint` 默认层 = 289;
 *  FND299-10 源码钉:`tileAt` 不再引用 `roofMask` / 本地 64;`collectBlueprint` 调用不再传 `[0, 1, 2]`;
 *  FND299-11 源码钉:`applyTerrainChunks` 里无条件更新块表(在回落返回之后);启动用设计图占位建表。
 *
 * 夹具:从 `boot.ts` 摘**真的** `applyTerrainChunks` / `tileAt` 原文,`typescript.transpileModule` 去类型后执行
 * (与 WS-FND-290 / 293 同一写法);块字节走真 `encodeTerrainFrame` → 真 `ClientChunkStore`。
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';
import { encodeTerrainFrame } from '../shared/net/terrain.ts';
import { ClientChunkStore } from '../client/src/net/chunk_store.ts';
import { buildDesignChunks, DESIGN_WORLD_CELLS } from '../client/src/stage/design_world.ts';
import { ELEV_TO_Z, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import { fillGroundZ, regroundItemsZ } from '../client/src/stage/ground_height.ts';
import { clampCellRange, collectBlueprint } from '../client/src/ui/blueprint.ts';
import {
  planPropApply, planTerrainRebuild, TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
} from '../client/src/three/boot.ts';

type BT = typeof import('../client/src/stage/blueprint_tiles.ts');
/* 动态导入:模块不存在(修前)时不让整套件加载崩,而是逐条判据变红并说明缺什么。 */
const BT = (await import('../client/src/stage/blueprint_tiles.ts').catch(() => null)) as BT | null;
const need = (): BT => {
  if (BT === null) throw new Error('缺少 client/src/stage/blueprint_tiles.ts(蓝图读真地形的纯函数)');
  return BT;
};

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
const strip = (s: string): string =>
  s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
const count = (hay: string, needle: string): number => hay.split(needle).length - 1;

/* ───────────────────── 独立真值(不走被测代码) ───────────────────── */

const SIDE = DESIGN_WORLD_CELLS;
const CHUNKS = buildDesignChunks();
/** 整张设计图拍平:块边长 16 与 z = elev − 1 都手写,不借 `CHUNK_SIZE` / `ELEV_TO_Z`(见判据 4 对 `ELEV_TO_Z` 的钉)。 */
const flat = new Uint32Array(SIDE * SIDE);
for (const c of CHUNKS) {
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      flat[(c.cy * 16 + y) * SIDE + c.cx * 16 + x] = (c.tiles as ArrayLike<number>)[y * 16 + x]!;
    }
  }
}
const layerOf = (v: number): number => (v & 3) - 1;
const refAt = (x: number, y: number, z: number): number => {
  if (x < 0 || y < 0 || x >= SIDE || y >= SIDE) return 0;
  const v = flat[y * SIDE + x]!;
  return layerOf(v) === z ? v : 0;
};

const CAMP = { x0: 88, y0: 88, x1: 104, y1: 104 };
const SE = clampCellRange({ minX: 100, minY: 100, maxX: 190, maxY: 190 });
const ALL_Z = [-1, 0, 1, 2] as const;

type Table = Map<string, ArrayLike<number>>;
const makeTable = (): Table => {
  const t: Table = new Map();
  need().putBlueprintChunks(t, CHUNKS);
  return t;
};
const getter = (t: Table) => (x: number, y: number, z: number): number => need().blueprintTileAt(t, x, y, z);

/** 范围内逐格逐层与独立真值比,返回不一致条数与第一条说明。 */
function diffAgainstRef(
  bp: ReturnType<typeof collectBlueprint>,
  r: { x0: number; y0: number; x1: number; y1: number },
): { bad: number; first: string } {
  let bad = 0;
  let first = '';
  const got = new Map<string, number>();
  for (const c of bp.cells) got.set(`${c.x},${c.y},${c.z}`, c.tile);
  for (let y = r.y0; y <= r.y1; y += 1) {
    for (let x = r.x0; x <= r.x1; x += 1) {
      for (const z of ALL_Z) {
        const want = refAt(x, y, z);
        const have = got.get(`${x},${y},${z}`) ?? 0;
        if (want !== have) {
          bad += 1;
          if (first === '') first = `(${x},${y},z=${z}) 期望 ${want} 实际 ${have}`;
        }
      }
    }
  }
  return { bad, first };
}

/* ───────────────────── 纯函数层 ───────────────────── */

test('FND299-1 营地 88..104 框选读真设计图:filled = 289 = 面积,每格恰收一次,逐格与独立真值相等', () => {
  const bp = collectBlueprint(CAMP, getter(makeTable()));
  eq(bp.area, 289, '营地 17×17 = 289 格');
  eq(bp.filled, 289, '设计图每格都非 0 ⇒ 默认层下 filled 恰等于面积(修前读本地数组 = 0)');
  eq(new Set(bp.cells.map((c) => `${c.x},${c.y}`)).size, 289, '每个 (x,y) 恰收一次(修前三层同值 = 3 倍)');
  const d = diffAgainstRef(bp, CAMP);
  eq(d.bad, 0, `逐格逐层必须与独立真值相等:${d.first}`);
});

test('FND299-2 东南 100..190 经 clampCellRange 后读真地形:filled = 4096,逐格相等,各层格数 = 独立直方图', () => {
  eq(SE.x0, 113, 'clamp 后 x0');
  eq(SE.y0, 113, 'clamp 后 y0');
  eq(SE.x1, 176, 'clamp 后 x1');
  eq(SE.y1, 176, 'clamp 后 y1');
  eq(SE.clipped, true, '东南框选超过 64×64 上限,被居中裁剪');
  const bp = collectBlueprint(SE, getter(makeTable()));
  eq(bp.area, 4096, '64×64');
  eq(bp.filled, 4096, '默认层 [-1,0,1,2] 下每格恰落在一层 ⇒ filled = 面积(修前读本地数组越界 = 0)');
  const d = diffAgainstRef(bp, SE);
  eq(d.bad, 0, `逐格逐层必须与独立真值相等:${d.first}`);
  const hist = new Map<number, number>();
  for (let y = SE.y0; y <= SE.y1; y += 1) {
    for (let x = SE.x0; x <= SE.x1; x += 1) {
      const z = layerOf(flat[y * SIDE + x]!);
      hist.set(z, (hist.get(z) ?? 0) + 1);
    }
  }
  for (const z of ALL_Z) {
    eq(bp.cells.filter((c) => c.z === z).length, hist.get(z) ?? 0, `z=${z} 层格数 = 独立直方图`);
  }
});

test('FND299-3 同一 (x,y) 不同 z 只在匹配层返回;非层值 z 返回 0', () => {
  eq(JSON.stringify(ELEV_TO_Z), JSON.stringify([-1, 0, 1, 2]), '独立真值手写 z = elev − 1,前提是 ELEV_TO_Z = [-1,0,1,2]');
  const table = makeTable();
  const at = getter(table);
  /* 按「各海拔层自己的出现序号」等距取样(每层每 211 个取 1 个,至多 5 个):
     按全图下标定步长会采不到格数少的层(elev=3 全图只有 1059 格,步长 997 恰好踩不中)。 */
  const picked: [number, number][][] = [[], [], [], []];
  const seen = [0, 0, 0, 0];
  for (let i = 0; i < flat.length; i += 1) {
    const e = flat[i]! & 3;
    if (seen[e]! % 211 === 0 && picked[e]!.length < 5) picked[e]!.push([i % SIDE, Math.floor(i / SIDE)]);
    seen[e]! += 1;
  }
  for (let e = 0; e < 4; e += 1) {
    ok(picked[e]!.length > 0, `设计图里取不到 elev=${e} 的样本,夹具失效`);
    for (const [x, y] of picked[e]!) {
      const v = flat[y * SIDE + x]!;
      ok(v !== 0, `(${x},${y}) 样本应非 0`);
      for (const z of ALL_Z) {
        eq(at(x, y, z), z === e - 1 ? v : 0, `(${x},${y}) elev=${e} 在 z=${z} 层应${z === e - 1 ? '返回整格值' : '返回 0'}`);
      }
      for (const z of [-2, 3, 0.5, Number.NaN]) eq(at(x, y, z), 0, `(${x},${y}) 非层值 z=${z} 必须返回 0`);
    }
  }
});

test('FND299-4 全图 192×192×4 层逐格与独立真值相等(块坐标取整 / gx、gy 互换 / 层表 / 块边界 ±1)', () => {
  const at = getter(makeTable());
  let bad = 0;
  let first = '';
  let nonzero = 0;
  for (let y = 0; y < SIDE; y += 1) {
    for (let x = 0; x < SIDE; x += 1) {
      for (const z of ALL_Z) {
        const have = at(x, y, z);
        if (have !== 0) nonzero += 1;
        if (have !== refAt(x, y, z)) {
          bad += 1;
          if (first === '') first = `(${x},${y},z=${z}) 期望 ${refAt(x, y, z)} 实际 ${have}`;
        }
      }
    }
  }
  eq(bad, 0, `全图逐格逐层必须相等:${first}`);
  eq(nonzero, SIDE * SIDE, '设计图每格恰在一层返回(36864),不多不少');
});

test('FND299-5 越界 / 缺块 / 坏坐标 / 空表返回 0;缺一块只有那 256 格归 0', () => {
  const table = makeTable();
  const at = getter(table);
  ok(at(96, 96, layerOf(flat[96 * SIDE + 96]!)) !== 0, '出生点 (96,96) 在自己那层必须读得到(防「恒返回 0」蒙混)');
  const outs: [number, number][] = [
    [-1, 0], [0, -1], [-1, -1], [-16, 0], [-17, -17], [SIDE, 0], [0, SIDE], [SIDE, SIDE], [SIDE + 15, 5],
    [1e9, 1e9], [-1e9, 3], [Number.NaN, 5], [5, Number.NaN], [Number.POSITIVE_INFINITY, 0], [0, Number.NEGATIVE_INFINITY],
  ];
  for (const [x, y] of outs) {
    for (const z of ALL_Z) eq(at(x, y, z), 0, `越界 / 坏坐标 (${x},${y}) z=${z} 必须返回 0`);
  }
  /* 小数格坐标(屏幕反投影来的)归属 floor 那一格:(95.9,96.9) → (95,96);(-0.5,5) → (-1,5) 在世界外 ⇒ 0,
     trunc 会把它误读成 (0,5)(整数坐标下 floor 与 trunc 同值,只有小数负坐标能分开它们)。 */
  const lay95 = layerOf(flat[96 * SIDE + 95]!);
  eq(at(95.9, 96.9, lay95), flat[96 * SIDE + 95]!, '小数坐标 (95.9,96.9) 归属格 (95,96)(floor)');
  const lay0 = layerOf(flat[5 * SIDE + 0]!);
  ok(flat[5 * SIDE + 0]! !== 0, '夹具:(0,5) 在设计图里非 0,否则下一条分不开 floor 与 trunc');
  eq(at(-0.5, 5, lay0), 0, '(-0.5,5) 归属格 (-1,5):在世界外 ⇒ 0(trunc 会误读到 (0,5))');
  /* 缺 (6,6) 一块 = x 96..111、y 96..111 */
  const gap: Table = new Map(table);
  eq(gap.delete('6,6'), true, '夹具:块 6,6 应在表里');
  const atGap = getter(gap);
  let zeros = 0;
  for (let y = 96; y <= 111; y += 1) {
    for (let x = 96; x <= 111; x += 1) for (const z of ALL_Z) if (atGap(x, y, z) === 0) zeros += 1;
  }
  eq(zeros, 16 * 16 * 4, '缺块的 256 格四层全部返回 0');
  const lay = layerOf(flat[96 * SIDE + 95]!);
  eq(atGap(95, 96, lay), flat[96 * SIDE + 95]!, '紧邻缺块的 (95,96)(块 5,6)不受影响');
  const lay2 = layerOf(flat[112 * SIDE + 96]!);
  eq(atGap(96, 112, lay2), flat[112 * SIDE + 96]!, '紧邻缺块的 (96,112)(块 6,7)不受影响');
  const empty: Table = new Map();
  let any = 0;
  for (let y = CAMP.y0; y <= CAMP.y1; y += 1) {
    for (let x = CAMP.x0; x <= CAMP.x1; x += 1) for (const z of ALL_Z) if (getter(empty)(x, y, z) !== 0) any += 1;
  }
  eq(any, 0, '空表(块一块都没到)恒返回 0');
});

test('FND299-6 不再 3 倍:[0,1,2] 的 filled = 各层 filled 之和,去重格数 = cells 条数;默认层 = 面积', () => {
  const at = getter(makeTable());
  const cases: [string, typeof CAMP, number, number][] = [
    ['营地', CAMP, 289, 289],
    ['东南(clamp 后)', SE, 2162, 4096],
  ];
  for (const [name, r, want012, wantAll] of cases) {
    const three = collectBlueprint(r, at, [0, 1, 2]);
    const sum = [0, 1, 2].reduce((a, z) => a + collectBlueprint(r, at, [z]).filled, 0);
    eq(three.filled, sum, `${name}:[0,1,2] 的 filled 必须等于三个单层之和(修前 = 3 × 单层)`);
    eq(three.filled, want012, `${name}:[0,1,2] 读数(独立直方图推出)`);
    eq(new Set(three.cells.map((c) => `${c.x},${c.y}`)).size, three.cells.length,
      `${name}:没有任何 (x,y) 被收两次`);
    const all = collectBlueprint(r, at);
    eq(all.filled, wantAll, `${name}:默认层 [-1,0,1,2] 读数`);
    eq(all.filled, all.area, `${name}:设计图每格非 0 ⇒ 默认层 filled = 面积`);
  }
});

test('FND299-7 整块覆盖不合并:同块新字节落地后旧占位读不到', () => {
  const bt = need();
  const table = makeTable();
  const tiles = new Uint32Array(256);
  const V = packTile({ elev: 2, base: 4, floor: 0, wire: 0, obj: 700, meta: 0 });
  tiles[3 * 16 + 4] = V;   /* 块 (5,5) 内 (4,3) ⇒ 世界格 (84,83) */
  bt.putBlueprintChunks(table, [{ key: '5,5', cx: 5, cy: 5, tiles }]);
  eq(bt.blueprintTileAt(table, 84, 83, 1), V, '新块里唯一非 0 的格(elev 2 ⇒ z=1)读到新值');
  for (const z of ALL_Z) {
    eq(bt.blueprintTileAt(table, 85, 83, z), 0, `旧占位的 (85,83) z=${z} 不许残留(整块覆盖,不是 merge)`);
    eq(bt.blueprintTileAt(table, 84, 83, z) !== 0, z === 1, `(84,83) 只在 z=1 层非 0(z=${z})`);
  }
  const lay = layerOf(flat[85 * SIDE + 96]!);
  eq(bt.blueprintTileAt(table, 96, 85, lay), flat[85 * SIDE + 96]!, '别的块 (6,5) 不受影响');
});

/* ───────────────────── 真源码执行 ───────────────────── */

/** 摘 `boot.ts` 里**真的** `applyTerrainChunks` 原文(含注释),闭包里的名字由夹具提供。 */
const APPLY_START = '  const applyTerrainChunks = (';
const APPLY_END = '    return { rebuilt: plan.rebuild.length, total: meshes.size, full: plan.full, fallback: false };\n  };';
const A0 = bootSrc.indexOf(APPLY_START);
const A1 = A0 < 0 ? -1 : bootSrc.indexOf(APPLY_END, A0);
const APPLY_SRC = A1 > A0 ? bootSrc.slice(A0, A1 + APPLY_END.length) : '';

const APPLY_PARAMS = [
  'planTerrainRebuild', 'planPropApply', 'hud', 'meshes', 'propChunks', 'removePropsForChunk', 'addPropsForChunk',
  'fillGroundZ', 'zAt', 'regroundItemsZ', 'planGroundSprites', 'groundList', 'groundSprites',
  'removeTerrainMesh', 'addTerrainMesh', 'terrainCellsNow', 'CAMERA_BOUNDS', 'worldCells',
  'TERRAIN_SOURCE_DESIGN', 'TERRAIN_SOURCE_SERVER', 'putBlueprintChunks', 'bpTable', 'console',
] as const;

type ApplyFn = (next: readonly ChunkInput[], dirty: readonly string[]) => { rebuilt: number; full: boolean; fallback: boolean };

function makeApply(table: Table): ApplyFn {
  ok(APPLY_SRC !== '', '摘不到 boot.ts 的 applyTerrainChunks 原文(起止锚点失效)');
  const wrapped = `function __rig(${APPLY_PARAMS.join(', ')}) {\n`
    + 'let terrainApplyCalls = 0; let terrainFromServer = false; let designFallbackWarned = false;\n'
    + 'let propFocusDirty = false; let terrainRebuiltChunks = 0;\n'
    + `${APPLY_SRC}\nreturn applyTerrainChunks;\n}`;
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const factory = new Function(`${js}\nreturn __rig;`)() as (...a: unknown[]) => ApplyFn;
  const zAt = new Map<string, number>();
  const env: Record<string, unknown> = {
    planTerrainRebuild, planPropApply,
    hud: { setWorld: (): void => {} },
    meshes: new Map(), propChunks: new Map(),
    removePropsForChunk: (): void => {}, addPropsForChunk: (): void => {},
    fillGroundZ, zAt, regroundItemsZ,
    planGroundSprites: (): [] => [], groundList: [], groundSprites: new Map(),
    removeTerrainMesh: (): void => {}, addTerrainMesh: (): void => {},
    terrainCellsNow: (): number => SIDE, CAMERA_BOUNDS: { maxX: 0, maxY: 0 }, worldCells: SIDE,
    TERRAIN_SOURCE_DESIGN, TERRAIN_SOURCE_SERVER,
    putBlueprintChunks: BT?.putBlueprintChunks, bpTable: table,
    console: { warn: (): void => {}, error: (): void => {} },
  };
  return factory(...APPLY_PARAMS.map((n) => env[n]));
}

const fillBlock = (v: number): Uint32Array => new Uint32Array(256).fill(v);
const frameOf = (cells: { cx: number; cy: number; version: number; v: number }[]): Uint8Array =>
  encodeTerrainFrame(cells.map((c) => ({ cx: c.cx, cy: c.cy, version: c.version, tiles: fillBlock(c.v) })));

test('FND299-8 真 applyTerrainChunks 源码:首帧整份、增量脏块,块表每次都读到最新;空仓不动表', () => {
  const bt = need();
  const V1 = packTile({ elev: 3, base: 4, floor: 0, wire: 0, obj: 801, meta: 0 });   /* z=2 */
  const V2 = packTile({ elev: 0, base: 2, floor: 0, wire: 0, obj: 802, meta: 0 });   /* z=-1 */
  const V3 = packTile({ elev: 1, base: 1, floor: 0, wire: 0, obj: 803, meta: 0 });   /* z=0 */

  /* 启动态:块表 = 设计图占位(与 boot.ts 启动时同一句) */
  const table = makeTable();
  const apply = makeApply(table);
  const store = new ClientChunkStore();
  const lay88 = layerOf(flat[88 * SIDE + 88]!);
  eq(bt.blueprintTileAt(table, 88, 88, lay88), flat[88 * SIDE + 88]!, '落地前:读到设计图占位');

  /* 帧 1:块 (5,5) 与 (6,5);首帧 ⇒ 整份 */
  store.applyWire(frameOf([{ cx: 5, cy: 5, version: 1, v: V1 }, { cx: 6, cy: 5, version: 1, v: V3 }]));
  const r1 = apply(store.chunks(), store.dirty());
  store.clearDirty();
  eq(r1.full, true, '首帧是整份对齐(夹具走的是真 planTerrainRebuild)');
  eq(bt.blueprintTileAt(table, 88, 88, 2), V1, '帧 1 落地后 (88,88) 读到新块(z=2),不是旧占位');
  eq(bt.blueprintTileAt(table, 88, 88, lay88) === flat[88 * SIDE + 88]! && lay88 !== 2, false, '旧占位值不许还在');
  eq(bt.blueprintTileAt(table, 96, 80, 0), V3, '帧 1 的第二块 (6,5) 也读到新块');

  /* 帧 2:只重发 (5,5);增量 ⇒ 只重建脏块 */
  store.applyWire(frameOf([{ cx: 5, cy: 5, version: 2, v: V2 }]));
  const r2 = apply(store.chunks(), store.dirty());
  store.clearDirty();
  eq(r2.full, false, '第二帧是增量');
  eq(bt.blueprintTileAt(table, 88, 88, -1), V2, '帧 2 落地后 (88,88) 读到最新字节(z=-1)——只更新一次的实现会停在帧 1');
  eq(bt.blueprintTileAt(table, 88, 88, 2), 0, '帧 1 的旧值(z=2)被帧 2 覆盖,不许残留');
  eq(bt.blueprintTileAt(table, 96, 80, 0), V3, '未重发的块 (6,5) 保持帧 1 的值(不回退成占位,也不被清空)');
  const lay112 = layerOf(flat[112 * SIDE + 112]!);
  eq(bt.blueprintTileAt(table, 112, 112, lay112), flat[112 * SIDE + 112]!, '服务器一直没发的块 (7,7) 仍是设计图占位(与屏幕上的占位 mesh 同口径)');

  /* 回落:空仓(一帧都没到)⇒ 表不动 */
  const t2 = makeTable();
  const apply2 = makeApply(t2);
  const rf = apply2(new ClientChunkStore().chunks(), []);
  eq(rf.fallback, true, '空仓 ⇒ 回落');
  const d = diffAgainstRef(collectBlueprint(CAMP, getter(t2)), CAMP);
  eq(d.bad, 0, `回落时块表必须还是设计图占位:${d.first}`);
});

/** 摘 `boot.ts` 里**真的** `tileAt` 原文(含 `{}` 体)。 */
const TILEAT_RE = / {2}const tileAt = [\s\S]*?\n {2}\};/;

test('FND299-9 真 tileAt 源码:三参、读块表,与纯函数逐点相同;营地走真 collectBlueprint 默认层 = 289', () => {
  const bt = need();
  const m = TILEAT_RE.exec(bootSrc);
  ok(m !== null, '摘不到 boot.ts 的 tileAt 原文');
  const wrapped = `function __f(bpTable, blueprintTileAt) {\n${m![0]}\nreturn tileAt;\n}`;
  const js = ts.transpileModule(wrapped, { compilerOptions: { target: ts.ScriptTarget.ESNext } }).outputText;
  const table = makeTable();
  const tileAt = (new Function(`${js}\nreturn __f;`)() as (t: Table, f: BT['blueprintTileAt']) => (x: number, y: number, z: number) => number)(
    table, bt.blueprintTileAt,
  );
  eq(tileAt.length, 3, 'tileAt 必须带 z(三参):`collectBlueprint` 的 getTile 契约是 (x,y,z)');
  const bp = collectBlueprint(CAMP, tileAt);
  eq(bp.filled, 289, '真 tileAt + 真 collectBlueprint 默认层:营地 filled = 289(修前 0)');
  eq(diffAgainstRef(bp, CAMP).bad, 0, '营地逐格与独立真值相等');
  const se = collectBlueprint(SE, tileAt);
  eq(se.filled, 4096, '东南 clamp 后 filled = 4096(修前 0)');
  eq(diffAgainstRef(se, SE).bad, 0, '东南逐格与独立真值相等');
  for (const [x, y, z] of [[0, 0, -1], [191, 191, 0], [192, 0, 0], [-1, 5, 1], [96, 96, 0], [96, 96, 1]] as const) {
    eq(tileAt(x, y, z), bt.blueprintTileAt(table, x, y, z), `(${x},${y},${z}) 真 tileAt 与纯函数一致`);
  }
});

/* ───────────────────── 源码钉 ───────────────────── */

test('FND299-10 源码钉:tileAt 不再引用 roofMask / 本地 64;collectBlueprint 调用不再传 [0, 1, 2]', () => {
  const m = TILEAT_RE.exec(bootSrc);
  ok(m !== null, '摘不到 boot.ts 的 tileAt 原文');
  const body = strip(m![0]);
  ok(!/roofMask/.test(body), 'tileAt 不许再读 roofMask(启动时拼的本地 64 宽拷贝,被污染且越界恒 0)');
  ok(!/WORLD_CELLS/.test(body), 'tileAt 不许再用 demo 世界的 WORLD_CELLS(64)夹范围');
  eq(count(body, 'blueprintTileAt(bpTable, gx, gy, z)'), 1, 'tileAt 的读法固定为 blueprintTileAt(bpTable, gx, gy, z)');
  const s = strip(bootSrc);
  eq(count(s, 'collectBlueprint(range, tileAt)'), 1, '调用形状固定:collectBlueprint(range, tileAt),走默认层 [-1,0,1,2]');
  ok(!/collectBlueprint\([^)]*\[/.test(s), 'collectBlueprint 调用不许再显式传层表(修前 [0,1,2] 丢了 z=-1)');
  eq(count(s, "from '../stage/blueprint_tiles.ts'"), 1, 'boot.ts 从 stage/blueprint_tiles.ts 导入(同目录族,不新增跨目录边)');
});

test('FND299-11 源码钉:applyTerrainChunks 里无条件更新块表(在回落返回之后);启动用设计图占位建表', () => {
  ok(APPLY_SRC !== '', '摘不到 boot.ts 的 applyTerrainChunks 原文');
  eq(count(APPLY_SRC, '\n    putBlueprintChunks(bpTable, plan.rebuild);\n'), 1,
    '必须有且仅有一句无条件的 putBlueprintChunks(bpTable, plan.rebuild);(与 fillGroundZ 同一份 plan.rebuild)');
  const fb = APPLY_SRC.indexOf('fallback: true };');
  const put = APPLY_SRC.indexOf('putBlueprintChunks(bpTable, plan.rebuild)');
  ok(fb > 0 && put > fb, '块表更新必须在「一帧服务器地形都没有 ⇒ 回落」的 return 之后(回落时表不动)');
  const s = strip(bootSrc);
  const decl = s.indexOf('const bpTable: BlueprintTileTable = new Map();');
  const init = s.indexOf('putBlueprintChunks(bpTable, chunks);');
  const fn = s.indexOf('const applyTerrainChunks = (');
  eq(count(s, 'const bpTable: BlueprintTileTable = new Map();'), 1, '块表只声明一次');
  eq(count(s, 'putBlueprintChunks(bpTable, chunks);'), 1, '启动时用设计图占位 chunks 建表,只一句');
  ok(decl >= 0 && init > decl && fn > init, '顺序:声明 → 用占位建表 → applyTerrainChunks 定义(块落地前表里至少有占位)');
});

report('WS-FND-299');
