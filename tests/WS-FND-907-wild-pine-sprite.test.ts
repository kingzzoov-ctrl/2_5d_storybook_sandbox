/**
 * WS-FND-907:地图自带的暖松画立树,别处的 101 号仍画横放原木(G97)。
 *
 * 两者格子数据一样,客户端只能按坐标清单分。地图生成器不进客户端包,所以清单是导出来的一份拷贝,
 * 这里钉住它和生成器逐格一致:生成器改了而清单没重导 ⇒ 红。
 * 树图单独一张,画之前在内存里贴进图集副本的 358 号空格。图集文件和立牌规划都不改:
 * `FND285-2` 要求规划出来的每个物件都用图集登记过的帧,写进没登记的格会红。
 */
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import { frameRectOfCell } from '../client/src/stage/assembly_math.ts';
import {
  admitPropItem, objAtlasCellOf, objSpriteHeightPx, planObjSprites, planPropBatches,
} from '../client/src/stage/obj_sprites.ts';
import { CHUNK_CELLS, CHUNK_SIZE } from '../client/src/stage/tile_mesh.ts';
import {
  atlasWithWildPine, WILD_PINE_ART_CELL, WILD_PINE_ART_URL, WILD_PINE_HEIGHT_PX, wildPineSkin,
} from '../client/src/stage/wild_pine_art.ts';
import { WILD_PINE_CELLS, WILD_PINE_STRIDE } from '../client/src/stage/wild_pines.ts';
import { packTile } from '../shared/types/tile.ts';
import { overworld, overworldCell } from '../shared/world/overworld.ts';

const ow = overworld();
const pines: { x: number; y: number }[] = [];
for (let y = 0; y < ow.size; y += 1) {
  for (let x = 0; x < ow.size; x += 1) {
    if (overworldCell(ow, x, y)!.obj === 101) pines.push({ x, y });
  }
}

/** 只在 (x, y) 放一个物件的区块,交给立牌规划。 */
const spriteAt = (x: number, y: number, obj = 101) => {
  const cx = Math.floor(x / CHUNK_SIZE);
  const cy = Math.floor(y / CHUNK_SIZE);
  const tiles = new Uint32Array(CHUNK_CELLS);
  tiles[(y - cy * CHUNK_SIZE) * CHUNK_SIZE + (x - cx * CHUNK_SIZE)] =
    packTile({ elev: 1, base: 1, floor: 0, wire: 0, obj, meta: 0 });
  return planObjSprites({ key: `${cx},${cy}`, cx, cy, tiles })[0]!;
};

/** 清单外、和第一株同一行的一格:玩家在这里放下的原木。 */
const offList = (): { x: number; y: number } => {
  const p = pines[0]!;
  let x = p.x;
  while (WILD_PINE_CELLS.has(p.y * WILD_PINE_STRIDE + x)) x += 1;
  return { x, y: p.y };
};

test('FND907-1 ★ 清单与生成器里的暖松逐格一致', () => {
  eq(WILD_PINE_STRIDE, ow.size, '编码步长等于主世界边长');
  ok(pines.length > 0, '生成器里有暖松');
  eq(WILD_PINE_CELLS.size, pines.length, '个数一致');
  eq(pines.filter((p) => !WILD_PINE_CELLS.has(p.y * WILD_PINE_STRIDE + p.x)).length, 0, '每株都在清单里');
});

test('FND907-2 ★ 每株野生暖松都换成立树,位置不变;树图没就绪时原样返回', () => {
  let wrong = 0;
  for (const p of pines) {
    const planned = spriteAt(p.x, p.y);
    const s = wildPineSkin(planned, true);
    if (s.x !== p.x || s.y !== p.y || s.atlasCell !== WILD_PINE_ART_CELL
      || s.heightPx !== WILD_PINE_HEIGHT_PX || wildPineSkin(planned, false) !== planned) wrong += 1;
  }
  eq(wrong, 0, '画错的株数');
});

test('FND907-3 ★ 放下的原木、野生暖松原址上换的别的东西,都不换', () => {
  const off = offList();
  const placed = spriteAt(off.x, off.y);
  eq(wildPineSkin(placed, true), placed, '清单外的 101 原样返回');
  eq(placed.atlasCell, objAtlasCellOf(101), '图集格不变');
  eq(placed.heightPx, objSpriteHeightPx(101), '高度不变');
  const other = spriteAt(pines[0]!.x, pines[0]!.y, 106);
  eq(wildPineSkin(other, true), other, '别的物件原样返回');
});

test('FND907-4 ★ 换过的立树过得了准入,和原木分在两批', () => {
  const tree = wildPineSkin(spriteAt(pines[0]!.x, pines[0]!.y), true);
  const off = offList();
  eq(admitPropItem(tree, 0, 0, { budget: 9, vegCap: 9 }, () => false), 'ok', '准入');
  /* 树图在内存里贴进这一格:清单里的图要是占着它,那张图会被树盖掉。 */
  const manifest = JSON.parse(readFileSync(new URL('../assets/atlas_sprites.json', import.meta.url), 'utf8')) as
    { frames: Record<string, { frame: { x: number; y: number } }> };
  const occupants = (r: { x: number; y: number }): number =>
    Object.values(manifest.frames).filter((f) => f.frame.x === r.x && f.frame.y === r.y).length;
  eq(occupants(frameRectOfCell(0)), 1, '对照:第 0 格查得到占用者');
  const cell = frameRectOfCell(WILD_PINE_ART_CELL);
  eq(occupants(cell), 0, '借用的格没有被清单里的图占着');
  const atlasPng = readFileSync(new URL('../assets/atlas_sprites.png', import.meta.url));
  ok(cell.x + cell.w <= atlasPng.readUInt32BE(16) && cell.y + cell.h <= atlasPng.readUInt32BE(20), '借用的格在图集画布内');
  eq(planPropBatches([tree, spriteAt(off.x, off.y)]).map((b) => b.atlasCell),
    [objAtlasCellOf(101), WILD_PINE_ART_CELL], '两批');
});

test('FND907-5 树图是一棵立着的树', () => {
  const png = readFileSync(new URL(`../assets/${WILD_PINE_ART_URL}`, import.meta.url));
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  eq([png[24], png[25], png[28]].join(','), '8,6,0', '8 位 RGBA、不隔行');
  const idat: Buffer[] = [];
  for (let o = 8; o < png.length;) {
    const len = png.readUInt32BE(o);
    if (png.toString('latin1', o + 4, o + 8) === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    for (let i = 0; i < stride; i += 1) {
      const a = i >= 4 ? px[y * stride + i - 4]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const c = i >= 4 && y > 0 ? px[(y - 1) * stride + i - 4]! : 0;
      const pa = Math.abs(b - c);
      const pb = Math.abs(a - c);
      const pc = Math.abs(a + b - 2 * c);
      const paeth = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const pred = filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth : 0;
      px[y * stride + i] = (raw[y * (stride + 1) + 1 + i]! + pred) & 0xff;
    }
  }
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (px[y * stride + x * 4 + 3]! > 127) { xs.push(x); ys.push(y); }
    }
  }
  ok(xs.length > 500, `不透明像素 ${xs.length}`);
  const w = Math.max(...xs) - Math.min(...xs) + 1;
  const h = Math.max(...ys) - Math.min(...ys) + 1;
  ok(h > w, `竖着的:宽 ${w} 高 ${h}`);
});

test('FND907-6 图集副本和原图同尺寸,树图贴在 358 号格', () => {
  const drawn: unknown[][] = [];
  const ctx = new Proxy({ drawImage: (...args: unknown[]) => { drawn.push(args); } } as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : () => {}),
    set: () => true,
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx };
  const g = globalThis as Record<string, unknown>;
  g['document'] = { createElement: () => canvas };
  const image = (width: number, height: number): HTMLImageElement =>
    ({ width, height, naturalWidth: width, naturalHeight: height }) as unknown as HTMLImageElement;
  const atlas = image(1280, 1152);
  const pine = image(64, 64);
  try {
    eq(atlasWithWildPine(atlas, pine) as unknown, canvas, '返回画布');
  } finally {
    delete g['document'];
  }
  eq([canvas.width, canvas.height], [1280, 1152], '同尺寸');
  eq(drawn.map((a) => a[0] === atlas ? 'atlas' : a[0] === pine ? 'pine' : '?'), ['atlas', 'pine'], '先图集后树');
  const r = frameRectOfCell(WILD_PINE_ART_CELL);
  eq([drawn[1]![1], drawn[1]![2]], [r.x, r.y], '贴在取帧的同一个位置');
});

test('FND907-7 ★ 换图收在唯一的排布入口里,两条建立牌路径都走它,构建把树图拷进产物', () => {
  const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  /* 只数代码行:注释里提到函数名不算调用。 */
  const boot = read('client/src/three/boot.ts').split('\n').filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
  const at = boot.indexOf('export function planChunkProps(');
  ok(at >= 0, '找得到 planChunkProps');
  ok(boot.slice(at, boot.indexOf('\n}\n', at)).includes('wildPineSkin(it, wildPineReady)'), '排布入口里换图');
  eq(boot.match(/planChunkProps\(/g)?.length, 3, '定义一处,整图重排和逐块建立各走一次');
  eq(boot.match(/planObjSprites\(/g)?.length, 1, '没有绕过入口直接排物件的路径');
  eq(boot.match(/atlasWithWildPine\(/g)?.length, 1, '图集到手时合一次');
  ok(read('vite.config.ts').includes("copyArtDirPlugin('tree'"), '拷 assets/tree');
});

test('FND907-8 ★ 图集加载:合成成了才置就绪,交出带树的那张;合成不了退回原图集', () => {
  const boot = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
  ok(/^\s*wildPineReady = withPine !== null;/m.test(boot), '就绪标记跟着合成结果走(不置真 ⇒ 树永远不画)');
  ok(/^\s*return withPine \?\? atlas;/m.test(boot), '交出带树的图集(交原图 ⇒ 358 号格是空的,野生暖松看不见)');
});

report('WS-FND-907');
