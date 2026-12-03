/**
 * WS-FND-281 · 地面掉落物立牌的 z 不随后到的地形块更新(真浏览器 h3 / h4 / h5 三遍复现)
 *
 * ## 缺陷
 * `three/boot.ts` 的 `refreshGroundSprites` 只在「图集就绪」与「地面表到了」两处被调用,立牌的 z 在函数里**算一次**
 * (`zAt` 查那一格)。而 `zAt` 在建出立牌时往往还是**设计图占位**(192×192):服务器块是后到的(`applyTerrainChunks`),
 * 它只改 `zAt`、地形网格与树/墙立牌,没人回头改已经建出的地面物立牌。真浏览器读数:
 *
 * ```text
 * 格 (369,148)  期望 2   立牌 z = 0 且 25 秒不变(占位表里没有 ≥192 的格 ⇒ 兜底 0)
 * 格 (71,56)    期望 -1  读到 0                 (占位表里这一格是 0)
 * 格 (138,153)  期望 0   h3 / h4 读到 -1         (占位表里这一格是 -1)
 * 在别处再掉一件地面物触发地面帧重发 ⇒ refreshGroundSprites 重跑,所有点才变成期望值
 * ```
 * Boss / 居民是逐帧写 z,不受影响。
 *
 * ## 判据怎么跑
 * `boot.ts` 顶层 import three 且 `boot()` 碰 `document`,node 里调不了。但地面立牌那一段是闭包里的纯 three 场景图操作,
 * 本套件把 `boot.ts` 里**真的**那一段(`let groundList` 起、到 Boss 立牌段的标题注释止)与 `applyTerrainChunks` 里
 * `fillGroundZ(zAt, plan.rebuild)` 到「摘旧块」之间的挂接原样摘出来,用 `typescript.transpileModule` 去类型,
 * 配**真 THREE**(`Scene` / `Sprite` / `SpriteMaterial`)执行 —— 不是另抄一份逻辑,源码被改,这里读到的就是改后的行为。
 * 摘不到锚点 ⇒ 抛错 ⇒ 判据红(不会因为「没摘到所以没断言」而恒绿)。
 * 材质用空 `SpriteMaterial` 代替图集材质:这里只关心 z,不关心贴图。
 *
 * 真浏览器里掉落物立牌的复测由取证车道做;这个文件证明的是「给定块落地序列,立牌 z 的数值」。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-281-ground-z-follow.test.ts`
 */
import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 256 / 276 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { NPC_SPOTS, overworld, WORLD_SIZE } from '../shared/world/overworld.ts';
import { unpackTile } from '../shared/types/tile.ts';
import { buildDesignChunks } from '../client/src/stage/design_world.ts';
import { planGroundSprites, type GroundItemWire } from '../client/src/stage/ground_items.ts';
import { SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y } from '../client/src/stage/assembly_math.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
/* 命名空间引入:被测的新纯函数缺了是「功能缺失」的断言失败,不是加载期的 SyntaxError。 */
import * as GH from '../client/src/stage/ground_height.ts';
/* ★ WS-FND-299 之后 `applyTerrainChunks` 的挂接段里多了一句 `putBlueprintChunks(bpTable, plan.rebuild);`,
   摘出来执行时必须把它和块表一并注入(与 WS-FND-299 的 APPLY_PARAMS 同一做法),否则挂接段在第一行就抛 ReferenceError。 */
import { putBlueprintChunks } from '../client/src/stage/blueprint_tiles.ts';

/* ═════════════════════ 夹具 ═════════════════════ */

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const bootFlat = strip(bootSrc).replace(/\s+/g, ' ');
const countOf = (code: string, needle: string): number => code.split(needle).length - 1;

const OW = overworld();
/** 主世界一格的地面高度(逐格读块字节,不经过被测代码)。 */
const cellZ = (x: number, y: number): number => ELEV_TO_Z[unpackTile(OW.tiles[y * WORLD_SIZE + x]!).elev] ?? 0;

/** 主世界的一个 16×16 块(与服务器下发给客户端的块同一份字节口径)。 */
function mainChunk(cx: number, cy: number): ChunkInput {
  const tiles = new Uint32Array(CHUNK_SIZE * CHUNK_SIZE);
  for (let by = 0; by < CHUNK_SIZE; by += 1) {
    for (let bx = 0; bx < CHUNK_SIZE; bx += 1) {
      tiles[by * CHUNK_SIZE + bx] = OW.tiles[(cy * CHUNK_SIZE + by) * WORLD_SIZE + cx * CHUNK_SIZE + bx]!;
    }
  }
  return { key: `${cx},${cy}`, cx, cy, tiles };
}
const chunkOf = (x: number, y: number): ChunkInput => mainChunk(Math.floor(x / CHUNK_SIZE), Math.floor(y / CHUNK_SIZE));
/** 去重后的块列表(服务器「落地」的那一批)。 */
function chunksAt(cells: readonly (readonly [number, number])[]): ChunkInput[] {
  const seen = new Set<string>();
  const out: ChunkInput[] = [];
  for (const [x, y] of cells) {
    const c = chunkOf(x, y);
    if (seen.has(c.key)) continue;
    seen.add(c.key);
    out.push(c);
  }
  return out;
}

const item = (x: number, y: number): GroundItemWire => ({ itemId: 513, count: 1, x, y });
const keysOf = (items: readonly GroundItemWire[]): string[] => planGroundSprites(items).map((p) => p.key);

/** 真浏览器取证的三格:`want` 是主世界真值(逐格读块字节),`before` 是建出时设计图占位表给的读数。 */
const FORENSIC = [
  { x: 369, y: 148, want: 2, before: 0 },
  { x: 71, y: 56, want: -1, before: 0 },
  { x: 138, y: 153, want: 0, before: -1 },
] as const;
const FORENSIC_ITEMS = FORENSIC.map((f) => item(f.x, f.y));
const FORENSIC_LANDING = chunksAt(FORENSIC.map((f) => [f.x, f.y] as const));

/**
 * 找一个 floor 与 round 读数不同的落点:格 (x,y) 的 (+0.7, +0.9) 处,floor 读 (x,y)、两轴都 round 读 (x+1,y+1)、
 * 只 x 进位读 (x+1,y)、只 y 进位读 (x,y+1);要求这三个邻格的读数都与 floor 读数不同,
 * 这样「只有一个轴误用 round」也会读错(只比对角那一格,单轴误用会漏)。`cells` 是这四格,供调用方让它们所在的块都落地。
 * 样本取自真世界(不手抄坐标);第一个满足的即可,扫描顺序固定 ⇒ 可复现。
 */
function findSplitSample(): {
  x: number; y: number; floorZ: number; roundZ: number; cells: readonly (readonly [number, number])[];
} {
  for (let y = 0; y < WORLD_SIZE - 1; y += 1) {
    for (let x = 0; x < WORLD_SIZE - 1; x += 1) {
      const a = cellZ(x, y);
      if (a !== cellZ(x + 1, y) && a !== cellZ(x, y + 1) && a !== cellZ(x + 1, y + 1)) {
        return {
          x: x + 0.7, y: y + 0.9, floorZ: a, roundZ: cellZ(x + 1, y + 1),
          cells: [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]],
        };
      }
    }
  }
  throw new Error('主世界里找不到 floor / round 读数不同的落点');
}

/* ═════════════════════ 摘 boot.ts 真实段并执行 ═════════════════════ */

/** 摘出 `head` 起、到 `tail` 前的那一段源码;锚点缺失或 `head` 不唯一 ⇒ 抛错(判据红,不是恒绿)。 */
function sliceBetween(head: string, tail: string): string {
  const a = bootSrc.indexOf(head);
  if (a < 0) throw new Error(`boot.ts 里找不到锚点:${head}`);
  if (bootSrc.indexOf(head, a + 1) >= 0) throw new Error(`boot.ts 里锚点不唯一:${head}`);
  const b = bootSrc.indexOf(tail, a + head.length);
  if (b < 0) throw new Error(`boot.ts 里找不到收尾锚点:${tail}`);
  return bootSrc.slice(a, b);
}

interface SpriteLike {
  name: string;
  visible: boolean;
  position: { x: number; y: number; z: number };
}
interface RigApi {
  applyGlue(plan: { rebuild: ChunkInput[] }): void;
  setGroundItems(list: readonly GroundItemWire[]): void;
  refreshGroundSprites(): void;
  setAtlas(on: boolean): void;
  groundSprites: Map<string, SpriteLike>;
}

/** 地面立牌段 + `applyTerrainChunks` 里 `fillGroundZ(zAt, plan.rebuild)` 到「摘旧块」之间的挂接,去类型后的可执行 JS。 */
function compileRig(): string {
  const seg = sliceBetween('  let groundList: readonly GroundItemWire[] = [];', '/* ══════════ ★ WS-FND-231');
  /* 挂接从 fillGroundZ 起截到逐块摘旧块的 for 之前:块落地后在这中间做的事全都会被执行到。 */
  const glue = sliceBetween('fillGroundZ(zAt, plan.rebuild);', 'for (const chunk of plan.rebuild) {');
  const source = `
function __f(THREE: any, scene: any, zAt: Map<string, number>, deps: any) {
  const { planGroundSprites, fillGroundZ, groundItemZ, regroundItemsZ, standZOf, SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y, putBlueprintChunks, bpTable } = deps;
  const GROUND_SPRITE_WORLD = SPRITE_CELL_WORLD * 0.7;
  let propAtlasReady = false;
  let propAtlasImg: any = null;
  const propMaterialOf = (_img: unknown, _cell: number): any => new THREE.SpriteMaterial();
${seg}
  const applyGlue = (plan: { rebuild: any[] }): void => {
${glue}
  };
  return {
    applyGlue, setGroundItems, refreshGroundSprites,
    setAtlas(on: boolean) { propAtlasReady = on; propAtlasImg = on ? {} : null; },
    groundSprites,
  };
}
`;
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}

interface Rig extends RigApi {
  zAt: Map<string, number>;
  /** 某个立牌当前的 z;立牌不存在 ⇒ 抛错(判据红)。 */
  zOf(key: string): number;
}

/**
 * 造一套新的「场景 + 地面立牌段」。表先按**设计图占位**(启动时的样子)填,再按 `landed` 叠已落地的块;
 * 默认图集已就绪(真浏览器里图集比服务器块先到是常态)。
 */
function makeRig(landed: readonly ChunkInput[] = [], atlas = true): Rig {
  const zAt = new Map<string, number>();
  GH.fillGroundZ(zAt, buildDesignChunks());
  GH.fillGroundZ(zAt, landed);
  const scene = new THREE.Scene();
  const factory = new Function(`${compileRig()}\nreturn __f;`)() as (
    t: unknown, s: unknown, z: Map<string, number>, d: unknown,
  ) => RigApi;
  const api = factory(THREE, scene, zAt, {
    planGroundSprites,
    fillGroundZ: GH.fillGroundZ,
    groundItemZ: GH.groundItemZ,
    regroundItemsZ: GH.regroundItemsZ,
    standZOf: GH.standZOf,
    SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
    putBlueprintChunks, bpTable: new Map(),
  });
  if (atlas) api.setAtlas(true);
  return {
    ...api,
    zAt,
    zOf(key: string): number {
      const sp = api.groundSprites.get(key);
      if (sp === undefined) throw new Error(`场景里没有地面立牌 ${key}`);
      return sp.position.z;
    },
  };
}

const needGH = (): void => {
  ok(typeof GH.groundItemZ === 'function' && typeof GH.regroundItemsZ === 'function',
    '功能缺失:client/src/stage/ground_height.ts 没有 groundItemZ / regroundItemsZ');
};

/* ═════════════════════ 判据 ═════════════════════ */

test('FND281-1 前提(修前现象):立牌建出时读的是设计图占位表 ⇒ 三格读数与主世界真值不同;主世界真值与取证期望一致', () => {
  const design = new Map<string, number>();
  GH.fillGroundZ(design, buildDesignChunks());
  eq(design.size, 192 * 192, '建出时的表是设计图占位:192×192 = 36864 项');
  for (const f of FORENSIC) {
    eq(cellZ(f.x, f.y), f.want, `主世界 (${f.x},${f.y}) 真值 = ${f.want}(逐格读块字节)`);
    eq(design.get(`${f.x},${f.y}`) ?? 0, f.before, `设计图占位表读 (${f.x},${f.y}) = ${f.before}(≥192 的格查空兜底 0)`);
    ok(f.before !== f.want, `(${f.x},${f.y}):建出时的读数 ${f.before} 与真值 ${f.want} 不同 —— 这就是取证看到的错位`);
  }
});

test('FND281-2 ★ 缺陷复现:立牌先建出,服务器块后落地 ⇒ 立牌 z 必须随之变成块里的真值(修前:停在建出时的读数,25 秒不变)', () => {
  const rig = makeRig();
  rig.setGroundItems(FORENSIC_ITEMS);
  const keys = keysOf(FORENSIC_ITEMS);
  eq(rig.groundSprites.size, 3, '前提:三件地面物都建出了立牌');
  eq(keys.map((k) => rig.zOf(k)), FORENSIC.map((f) => f.before), '前提:建出时立牌 z = 设计图占位读数(取证读到的 0 / 0 / -1)');

  rig.applyGlue({ rebuild: FORENSIC_LANDING });
  eq(keys.map((k) => rig.zOf(k)), FORENSIC.map((f) => f.want),
    '块落地后立牌 z = 真值 2 / -1 / 0(修前仍是 0 / 0 / -1:取证 h3 / h4 / h5 三遍读到的就是它)');
});

test('FND281-3 只重算落在被重建块里的立牌:别的块里的立牌一个字节都不动(用哨兵 z 证明,不是「恰好算出同一个数」)', () => {
  const rig = makeRig();
  const inside = item(369, 148);       // 在落地的块里
  const outside = item(400, 400);      // 块没落地
  const items = [inside, outside];
  rig.setGroundItems(items);
  const [kIn, kOut] = keysOf(items) as [string, string];
  rig.groundSprites.get(kIn)!.position.z = 7.5;
  rig.groundSprites.get(kOut)!.position.z = 7.5;

  rig.applyGlue({ rebuild: chunksAt([[369, 148]]) });
  eq(rig.zOf(kIn), 2, '落地块里的立牌被重算成真值 2(哨兵 7.5 被覆盖,不是叠加)');
  eq(rig.zOf(kOut), 7.5, '★ 没落地的块里的立牌不动:哨兵 7.5 原样保留(别每次全刷)');

  rig.applyGlue({ rebuild: [] });
  eq(rig.zOf(kOut), 7.5, '空的重建批 ⇒ 谁都不动');
  eq(rig.zOf(kIn), 2, '空的重建批 ⇒ 已经对的也不动');
});

test('FND281-4 重算口径与建立时同源:块落地后重算的 z = 在已落地的表上全新建出的 z;全表重发之后 z 不变;小数落点按 floor 取格', () => {
  const split = findSplitSample();
  ok(split.floorZ !== split.roundZ, `前提:样本 (${split.x},${split.y}) 的 floor 读数 ${split.floorZ} 与 round 读数 ${split.roundZ} 不同`);
  const items = [...FORENSIC_ITEMS, item(split.x, split.y), item(369.4, 148.6)];
  const landing = chunksAt([
    ...FORENSIC.map((f) => [f.x, f.y] as const),
    ...split.cells,
  ]);
  const keys = keysOf(items);

  const fresh = makeRig(landing);
  fresh.setGroundItems(items);
  const freshZ = keys.map((k) => fresh.zOf(k));

  const late = makeRig();
  late.setGroundItems(items);
  late.applyGlue({ rebuild: landing });
  eq(keys.map((k) => late.zOf(k)), freshZ, '先建后落地的立牌 z = 先落地后建的立牌 z(两条路径同一口径)');
  eq(freshZ[3], split.floorZ, `小数落点 (${split.x},${split.y}) 按 floor 取格 ⇒ ${split.floorZ}(round 会读到 ${split.roundZ})`);
  eq(freshZ[4], 2, '(369.4,148.6) 落在格 (369,148) ⇒ 2');

  late.setGroundItems(items);
  eq(keys.map((k) => late.zOf(k)), freshZ, '落地后地面表整表重发(refreshGroundSprites 重跑)⇒ z 不变:两条路径没有漂');
});

test('FND281-5 纯函数 groundItemZ / regroundItemsZ:取格 floor、越界与坏数读 0、只收落在被重建块里的立牌', () => {
  needGH();
  const one = new Map<string, number>();
  GH.fillGroundZ(one, [mainChunk(23, 9)]);
  eq(GH.groundItemZ(one, 369, 148), 2, '整格坐标读该格');
  eq(GH.groundItemZ(one, 369.99, 148.99), 2, '小数落点取格用 floor');
  eq(GH.groundItemZ(one, 10, 10), 0, '表里没有的格读 0');
  eq(GH.groundItemZ(one, -0.3, 148), 0, '负坐标 floor 到 -1,表里没有 ⇒ 0');
  eq(GH.groundItemZ(one, NaN, 148), 0, 'NaN ⇒ 0');
  eq(GH.groundItemZ(one, 369, Infinity), 0, 'Infinity ⇒ 0');

  const split = findSplitSample();
  const two = new Map<string, number>();
  GH.fillGroundZ(two, chunksAt(split.cells));
  eq(GH.groundItemZ(two, split.x, split.y), split.floorZ, 'floor 读数,不是 round 读数(四个邻格所在的块都已落地,读错格会读到不同的值)');

  const table = new Map<string, number>();
  GH.fillGroundZ(table, [mainChunk(0, 0), mainChunk(1, 0)]);
  const items = [
    { key: 'in0', x: 3, y: 3 },
    { key: 'edge', x: 15.7, y: 3.2 },   // floor ⇒ 块 (0,0);round(15.7) = 16 会错进块 (1,0)
    { key: 'in1', x: 16.2, y: 3 },
    { key: 'edgeY', x: 3.2, y: 15.7 },  // y 轴同理:floor ⇒ 块 (0,0);round(15.7) = 16 会错进块 (0,1)(单轴误用 round 也要抓到)
    { key: 'neg', x: -0.3, y: 3 },      // floor ⇒ 块 (-1,0);round ⇒ -0 会错进块 (0,0)
    { key: 'negY', x: 3, y: -0.3 },     // y 轴同理:floor ⇒ 块 (0,-1);round ⇒ -0 会错进块 (0,0)
    { key: 'nan', x: NaN, y: 3 },
    { key: 'far', x: 400.5, y: 400.5 },
  ];
  const got0 = GH.regroundItemsZ(table, [mainChunk(0, 0)], items);
  eq([...got0.keys()].sort(), ['edge', 'edgeY', 'in0'], '重建块 (0,0):只收 in0 / edge / edgeY;neg / negY / nan / far / in1 都不收');
  eq(got0.get('in0'), table.get('3,3') ?? 0, 'in0 = 该格读数');
  eq(got0.get('edge'), table.get('15,3') ?? 0, 'edge 取格 (15,3)');
  eq(got0.get('edgeY'), table.get('3,15') ?? 0, 'edgeY 取格 (3,15)');
  const got1 = GH.regroundItemsZ(table, [mainChunk(1, 0)], items);
  eq([...got1.keys()], ['in1'], '重建块 (1,0):只收 in1');
  const both = GH.regroundItemsZ(table, [mainChunk(0, 0), mainChunk(1, 0)], items);
  eq([...both.keys()].sort(), ['edge', 'edgeY', 'in0', 'in1'], '两块都重建:四个');
  eq(GH.regroundItemsZ(table, [], items).size, 0, '没有重建块 ⇒ 空');
  eq(GH.regroundItemsZ(table, [mainChunk(0, 0)], []).size, 0, '没有立牌 ⇒ 空');
});

test('FND281-6 补:图集晚于块落地时,没有立牌可重算也不出错,图集就绪后建出的立牌直接吃落地后的表', () => {
  const rig = makeRig([], false);
  rig.setGroundItems(FORENSIC_ITEMS);
  eq(rig.groundSprites.size, 0, '前提:图集没到 ⇒ 不建立牌');
  rig.applyGlue({ rebuild: FORENSIC_LANDING });
  eq(rig.groundSprites.size, 0, '块落地时没有立牌 ⇒ 什么都不建、不抛错');
  rig.setAtlas(true);
  rig.refreshGroundSprites();
  eq(keysOf(FORENSIC_ITEMS).map((k) => rig.zOf(k)), FORENSIC.map((f) => f.want), '图集就绪后建出的立牌 z = 落地后的真值');

  const empty = makeRig();
  empty.setGroundItems([]);
  empty.applyGlue({ rebuild: FORENSIC_LANDING });
  eq(empty.groundSprites.size, 0, '地面表为空 ⇒ 块落地不凭空建立牌');
});

test('FND281-7 boot.ts 接线:重算只挂在 applyTerrainChunks 里、在 fillGroundZ 之后、摘旧块之前;建立时走同一个 groundItemZ;不进每帧', () => {
  const imp = bootSrc.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/stage\/ground_height\.ts';/);
  ok(imp !== null, '前提:boot.ts 从 stage/ground_height.ts 引了东西');
  for (const name of ['fillGroundZ', 'standZOf', 'groundItemZ', 'regroundItemsZ']) {
    ok(new RegExp(`\\b${name}\\b`).test(imp![1]!),
      `boot.ts 必须引入 ${name}(没引 ⇒ 第一次执行就 ReferenceError;上面的段是用注入的依赖跑的,看不见 import)`);
  }

  eq(countOf(bootFlat, 'regroundItemsZ('), 1, '★ 重算调用恰好一处(多一处 = 别处也在重算,可能进了每帧)');
  const fillAt = bootFlat.indexOf('fillGroundZ(zAt, plan.rebuild);');
  const reAt = bootFlat.indexOf('regroundItemsZ(');
  const meshAt = bootFlat.indexOf('for (const chunk of plan.rebuild) {', fillAt);
  ok(fillAt > 0 && reAt > fillAt && meshAt > reAt, '★ 顺序:fillGroundZ 写表 → 重算立牌 z → 逐块摘旧建新(重算必须在写表之后,否则读到的还是旧高度)');
  const applyAt = bootFlat.indexOf('const applyTerrainChunks = (');
  const hintAt = bootFlat.indexOf("const hintEl = document.getElementById('hint');");
  ok(applyAt > 0 && reAt > applyAt && reAt < hintAt, '★ 重算在 applyTerrainChunks 函数体内(只在块落地时跑一次,不是每帧)');
  ok(bootFlat.slice(reAt - 80, reAt + 160).includes('planGroundSprites(groundList)'), '重算的立牌来源是 planGroundSprites(groundList) —— 与建立时同一份计划(键与坐标同源)');

  eq(countOf(bootFlat, 'groundItemZ('), 1, '建立时的取高只有 groundItemZ 一处');
  const refAt = bootFlat.indexOf('function refreshGroundSprites(): void {');
  const setAt = bootFlat.indexOf('const setGroundItems = ');
  const gAt = bootFlat.indexOf('groundItemZ(');
  ok(refAt > 0 && gAt > refAt && gAt < setAt, '★ groundItemZ 在 refreshGroundSprites 函数体里(建立时与重算同一个口径)');
  eq(countOf(bootFlat, 'zAt.get(`${Math.floor(g.x)}'), 0, '建立时不再内联一份 zAt.get(floor) 口径');
  ok(bootFlat.includes('sp.position.set(g.x + 0.5, g.y + 0.5, gz)'), '建立时立牌仍画在格心 (+0.5),z 取 gz');
});

/* ═════════════════════ standZOf 当前实际返回值 + 真世界样本(读数先自己量过一遍再钉) ═════════════════════ */

/** 主世界满表(32×32 块全落地,262144 项)。样本全部取自 `overworld()` 的真构造,不手抄坐标。 */
function mainTable(): Map<string, number> {
  const all: ChunkInput[] = [];
  for (let cy = 0; cy < WORLD_SIZE / CHUNK_SIZE; cy += 1) {
    for (let cx = 0; cx < WORLD_SIZE / CHUNK_SIZE; cx += 1) all.push(mainChunk(cx, cy));
  }
  const t = new Map<string, number>();
  GH.fillGroundZ(t, all);
  return t;
}
const designTable = (): Map<string, number> => {
  const t = new Map<string, number>();
  GH.fillGroundZ(t, buildDesignChunks());
  return t;
};

test('FND281-8 standZOf 当前实际返回值钉死:负权威 z / NaN / ±Infinity / 地面非有限 / 越出四档(这是现状,不是承诺;谁改了分支必须先过这里)', () => {
  /* [地面, 权威 z, 期望]。地面 > 0 取大;地面 ≤ 0 相加;非有限一律按 0。 */
  const rows: readonly (readonly [number, number, number])[] = [
    [0, 0, 0], [0, 2, 2], [0, -1, -1],
    [-1, 0, -1], [-1, 1, 0], [-1, -1, -2],
    [1, 0, 1], [1, 1, 1], [1, 2, 2], [1, -1, 1],
    [2, 0, 2], [2, 1, 2], [2, 2, 2], [2, 3, 3], [2, -1, 2], [2, -5, 2],
    [1, NaN, 1], [0, NaN, 0], [2, Infinity, 2], [2, -Infinity, 2], [0, Infinity, 0], [-1, -Infinity, -1],
    [NaN, 1, 1], [Infinity, 1, 1], [-Infinity, 1, 1], [NaN, NaN, 0],
    [5, 0, 5], [5, 7, 7], [-3, 0, -3], [-3, 2, -1],
  ];
  for (const [g, z, want] of rows) {
    eq(GH.standZOf(g, z), want, `standZOf(地面 ${g}, 权威 z ${z}) = ${want}`);
  }
  /* 地面 ≤ 0 时负权威 z 原样相加(服务端把 z 钳在 ≥ 0,这条分支现实里到不了;钉住以免有人悄悄改成 max):*/
  eq(GH.standZOf(-1, -1), -2, '地面 -1 + 权威 z -1 = -2:相加分支对负数不设下限');
  /* 地面 > 0 时负权威 z 被「取大」吞掉:*/
  eq(GH.standZOf(2, -5), 2, '地面 2 与权威 z -5:取大 = 2,不是 -3');
  /* 返回值里不会出现 NaN(坏数入口全部按 0 兜底)。 */
  for (const g of [NaN, Infinity, -Infinity, 0, 1, 2, -1]) {
    for (const z of [NaN, Infinity, -Infinity, 0, 1, -1]) {
      ok(Number.isFinite(GH.standZOf(g, z)), `standZOf(${g}, ${z}) 必须是有限数`);
    }
  }
});

test('FND281-9 读表越界读 0:负数 / NaN / ≥512 查空兜底 0,而世界边缘格本身是 -1(越界读数与边缘读数不连续 —— 现状,钉住)', () => {
  const t = mainTable();
  eq(t.size, WORLD_SIZE * WORLD_SIZE, '主世界满表 = 512×512 = 262144 项');
  eq(GH.groundItemZ(t, 0, 0), -1, '世界边缘 (0,0) = -1');
  eq(GH.groundItemZ(t, WORLD_SIZE - 1, WORLD_SIZE - 1), -1, '世界边缘 (511,511) = -1');
  eq(GH.groundItemZ(t, -1, 5), 0, '越界 x = -1 ⇒ 0(不是边缘的 -1)');
  eq(GH.groundItemZ(t, -0.5, 5), 0, '越界 x = -0.5(floor 到 -1)⇒ 0');
  eq(GH.groundItemZ(t, WORLD_SIZE, 5), 0, '越界 x = 512 ⇒ 0');
  eq(GH.groundItemZ(t, 5, WORLD_SIZE), 0, '越界 y = 512 ⇒ 0');
  eq(GH.groundItemZ(t, NaN, NaN), 0, 'NaN ⇒ 0');
  eq(GH.groundItemZ(t, Infinity, 5), 0, 'Infinity ⇒ 0');
  eq(GH.groundItemZ(t, 5, -Infinity), 0, '-Infinity ⇒ 0');
  /* 一格之隔:越界 0 与边缘 -1 并排 ⇒ 立牌站在世界边缘外一格会比边缘内一格高 1(现状)。 */
  ok(GH.groundItemZ(t, -1, 0) !== GH.groundItemZ(t, 0, 0), '越界 (-1,0) 与边缘 (0,0) 读数不同(0 vs -1)');
});

test('FND281-10 设计图世界:gz=2 静止落稳 standZOf(2,2)=2(取大),相加会得 4;gz=1 取大 1,相加得 2 —— 逐格对账总抬升量', () => {
  const t = designTable();
  eq(t.size, 192 * 192, '设计图占位表 = 192×192 = 36864 项');
  let gz1 = 0;
  let gz2 = 0;
  let bad = 0;
  let extra = 0;
  for (const g of t.values()) {
    if (g === 1) {
      gz1 += 1;
      if (GH.standZOf(1, 1) !== 1) bad += 1;
      extra += 1 + 1 - GH.standZOf(1, 1);
    } else if (g === 2) {
      gz2 += 1;
      if (GH.standZOf(2, 2) !== 2) bad += 1;
      extra += 2 + 2 - GH.standZOf(2, 2);
    }
  }
  eq(gz1, 2048, '设计图 gz=1 的格数 = 2048');
  eq(gz2, 1059, '设计图 gz=2 的格数 = 1059');
  eq(bad, 0, '每个静止落稳的格(权威 z = 地面)standZOf 都等于地面(取大)');
  eq(GH.standZOf(1, 1), 1, 'gz=1 静止落稳 = 1(相加会是 2:多抬 1)');
  eq(GH.standZOf(2, 2), 2, 'gz=2 静止落稳 = 2(相加会是 4:多抬 2,不是「一格」)');
  eq(extra, 2048 * 1 + 1059 * 2, '若误用相加:gz=1 的格各多抬 1、gz=2 的格各多抬 2,合计 4166(取大 ⇒ 0)');
});

test('FND281-11 主世界 x≥192 或 y≥192 的落点读到非零高度:祭坛(gz=2 共 5、gz=1 共 1)、居民 home(npc_captain gz=2,npc_innkeeper / npc_miko gz=1);设计图占位读不到', () => {
  const t = mainTable();
  const design = designTable();
  let far = 0;
  for (let y = 0; y < WORLD_SIZE; y += 1) {
    for (let x = 0; x < WORLD_SIZE; x += 1) if (x >= 192 || y >= 192) far += 1;
  }
  eq(far, 225280, '主世界 x≥192 或 y≥192 的格数 = 225280(不是「横坐标 ≥ 192」)');
  eq(far / (WORLD_SIZE * WORLD_SIZE), 0.859375, '占比 = 85.9375%');

  const altars = OW.sites.filter((s) => s.kind === 'altar');
  eq(altars.length, 8, '祭坛共 8 座');
  const gzOf = (x: number, y: number): number => GH.groundItemZ(t, x, y);
  const by2 = altars.filter((s) => gzOf(s.x, s.y) === 2).map((s) => s.id).sort();
  const by1 = altars.filter((s) => gzOf(s.x, s.y) === 1).map((s) => s.id).sort();
  eq(by2, ['altar_oasis', 'altar_ruins', 'altar_sakura', 'altar_skysea', 'altar_dessert'].sort(), 'gz=2 的祭坛恰好这 5 座');
  eq(by1, ['altar_meadow'], 'gz=1 的祭坛恰好 altar_meadow');
  eq(altars.filter((s) => gzOf(s.x, s.y) > 0).length, 6, '8 座里 6 座被抬高(gz>0)');
  for (const s of altars) {
    ok(s.x >= 192 || s.y >= 192, `${s.id}(${s.x},${s.y}) 属于 x≥192 或 y≥192 的 85.9%`);
    const g = gzOf(s.x, s.y);
    if (g > 0) {
      eq(design.get(`${s.x},${s.y}`), undefined, `${s.id} 设计图占位表里没有这一格(修前读 0)`);
      eq(GH.standZOf(g, g), g, `${s.id} 静止落稳 = 地面 ${g}`);
      eq(GH.standZOf(g, 0), g, `${s.id} 权威 z 滞后(还是 0)时取地面 ${g},不沉进台地`);
    }
  }

  const homes: readonly (readonly [string, number])[] = [['npc_captain', 2], ['npc_innkeeper', 1], ['npc_miko', 1]];
  for (const [id, want] of homes) {
    const p = NPC_SPOTS[id]!;
    ok(p.x >= 192 || p.y >= 192, `${id}(${p.x},${p.y}) 属于 x≥192 或 y≥192`);
    eq(gzOf(p.x, p.y), want, `${id} home 的地面 = ${want}`);
    eq(GH.standZOf(want, want), want, `${id} 静止落稳 = ${want}(不是 ${want + want})`);
    eq(design.get(`${p.x},${p.y}`), undefined, `${id} home 在设计图占位表里读不到(修前兜底 0)`);
  }
});

report('WS-FND-281');
