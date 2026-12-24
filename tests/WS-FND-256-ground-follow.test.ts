/**
 * WS-FND-256 · Boss 立牌与脚底阴影不跟地面高度(取证 A 的读数)。
 *
 * 取证 A(真浏览器 390×844,hour=12)量到:
 *   - Boss 立牌 position.z 在 8 个站位全是 0,而祭坛旁与 (207,319) 脚下地形顶面是 z=1;
 *   - Boss 脚底阴影实例 z 恒为 0.04,在 z=1 台地上被地形盖住(抬到 1.0 才看得见);
 *   - 玩家自己的既有阴影在同一台地处也看不见,而玩家立牌 z 已经是 1。
 *
 * 根因(本文件第 2、3 条用读数钉住,不是源码推断):
 *   `boot.ts` 的 `zAt`(格 → 地形高程)只在启动时按 **192×192 的设计图占位块**建一次,
 *   服务器块落地(`applyTerrainChunks`)之后没有任何人再写它。主世界是 512×512,Boss 站位横坐标 ≥ 207
 *   全部落在表外,`zAt.get(...) ?? 0` 查空后兜底成 0 ⇒ 立牌 z = 0、阴影 z = 0 + 0.04,而地形顶面是 1。
 *   玩家立牌之所以「z 已经是 1」,是因为权威 z 本身就是**绝对海拔**(见第 1 条:服务端物理把站在台地上的刚体 z 落成 `elev - 1`),
 *   立牌 z = zAt 兜底的 0 + 权威 z 1 = 1 —— 凑巧对;而它的阴影只读 `zAt`(0),所以照样被盖住。
 *
 * ⚠️ 修好 `zAt` 之后,「地面高度 + 权威 z」会把站在台地上的玩家 / 远端立牌多抬:地面为 1 的格多抬 1(1 + 1 = 2),
 *   地面为 2 的格多抬 2(2 + 2 = 4),**不是统一的一格**(WS-FND-281 实测:设计图 36864 格里,旧「相加」写法在 3107 格
 *   (8.43%,= 地面 1 的 2048 格 + 地面 2 的 1059 格)上比「取大」更高,最大差 2)。
 *   所以立牌高度改走纯函数 `standZOf(groundZ, authorityZ)`:权威 z 是绝对海拔,只有**高出地面的那一截**才叠加。
 *
 * 守的是:
 *   1 前提:服务端玩家 z 是**绝对海拔**(用真物理量:静止站在台地上 z=1、高台 z=2、平地 z=0);
 *   2 前提(修前的读数):修前的表在 Boss 站位全读不到,阴影实例 z=0.04 低于地形顶面 1 ⇒ 被盖;
 *   3 (a) 服务器块落地后,Boss 站位的 `zAt` 读到落地块的真实高度(逐三角形读地形顶面对账),改过的块覆盖旧值,没落地的格不被凭空写;
 *   4 (b) Boss 立牌 z 与阴影实例 z 跟着同一个地面高度(用真阴影层读实例矩阵),阴影在地形顶面之上且不悬空;
 *   5 (c) 玩家既有阴影在台地处不被地形盖住,立牌 z 不比地形顶面多抬(权威 z 绝对海拔,取大而非相加:地面 1 不多抬 1、地面 2 不多抬 2),起跳时影子留在地面;
 *   6 (d) 设计图占位范围(< 192)的读数与修前逐位相同,地面 ≤ 0 的立牌高度与修前逐位相同;
 *   7 源码接线:`boot.ts` 里写表的两处(启动 + 服务器块落地)、玩家 / 远端立牌的 `standZOf`,注入验证。
 * 这个文件证明的是「给定地形表,立牌与阴影的数值」;阴影在真浏览器里看得见,由取证的像素统计负责,不在这里。
 *
 * 运行:`/root/review/.tools/node_modules/.bin/tsx tests/WS-FND-256-ground-follow.test.ts`
 */
import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 WS-FND-243 同一处理,不是笔误)
import * as THREE from 'three';
import { eq, inRange, near, ok, report, test } from '../shared/testing/harness.ts';
import { overworld, WORLD_SIZE } from '../shared/world/overworld.ts';
import { packTile, unpackTile } from '../shared/types/tile.ts';
import { PhysicsWorld } from '../server/src/physics/world.ts';
import { emitChunkGeometry } from '../client/src/stage/chunk_geometry.ts';
import { CHUNK_SIZE, ELEV_TO_Z, type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import { buildDesignChunks } from '../client/src/stage/design_world.ts';
import { BOB_MAX_CELLS, bossLiftOf, bossShadowRadius } from '../client/src/stage/sprite_fx.ts';
import { createContactShadows, SHADOW_LIFT } from '../client/src/three/contact_shadows.ts';

/* ═════════════════════ 被测的新纯函数(动态加载:缺了是「功能缺失」的断言失败,不是加载崩) ═════════════════════ */

interface GroundHeightMod {
  fillGroundZ(zAt: Map<string, number>, chunks: readonly ChunkInput[]): void;
  standZOf(groundZ: number, authorityZ: number): number;
}
const GH_URL = new URL('../client/src/stage/ground_height.ts', import.meta.url).href;
let GH: GroundHeightMod | null = null;
let ghErr = '';
try {
  GH = (await import(GH_URL)) as GroundHeightMod;
} catch (e) {
  ghErr = String((e as Error).message ?? e).split('\n')[0] ?? '';
}
const needGH = (): GroundHeightMod | null => {
  ok(GH !== null, `功能缺失:client/src/stage/ground_height.ts 没有可用的 fillGroundZ / standZOf(${ghErr})`);
  return GH;
};

/* ═════════════════════ 夹具 ═════════════════════ */

const SRC_BOOT = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');
/** 先去注释再判:说明文字会引用这些名字,拿原文 includes 会让判据恒真。 */
const strip = (raw: string): string => raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1 ');
const bootFlat = strip(SRC_BOOT).replace(/\s+/g, ' ');
const countOf = (code: string, needle: string): number => code.split(needle).length - 1;

const OW = overworld();
const owElev = (x: number, y: number): number => unpackTile(OW.tiles[y * WORLD_SIZE + x]!).elev;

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

interface Station { name: string; x: number; y: number; top: number }
/** Boss 站位与祭坛旁(取证 A 的读数:z=1 的是祭坛旁与 (207,319),其余 z=0)。`top` 是取证量到的地形顶面,下面还会逐三角形再读一遍对账。 */
const STATIONS: readonly Station[] = [
  { name: '站位(207,319)', x: 207, y: 319, top: 1 },
  { name: '站位(222,322)', x: 222, y: 322, top: 0 },
  { name: '站位(227,318)', x: 227, y: 318, top: 0 },
  { name: '站位(227,299)', x: 227, y: 299, top: 0 },
  { name: '站位(207,299)', x: 207, y: 299, top: 0 },
  { name: '站位(242,308)', x: 242, y: 308, top: 0 },
  { name: '祭坛旁(213,308)', x: 213, y: 308, top: 1 },
  { name: '祭坛旁(216,310)', x: 216, y: 310, top: 1 },
  { name: '祭坛旁(218,312)', x: 218, y: 312, top: 1 },
];
const chunkKeyOf = (x: number, y: number): string => `${Math.floor(x / CHUNK_SIZE)},${Math.floor(y / CHUNK_SIZE)}`;
const keyOf = (x: number, y: number): string => `${Math.floor(x)},${Math.floor(y)}`;

/** 站位所在的那几块(服务器「落地」的那一批,只有这几块,别的块还没到)。 */
function landedChunks(): ChunkInput[] {
  const seen = new Set<string>();
  const out: ChunkInput[] = [];
  for (const s of STATIONS) {
    const k = chunkKeyOf(s.x, s.y);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(mainChunk(Math.floor(s.x / CHUNK_SIZE), Math.floor(s.y / CHUNK_SIZE)));
  }
  return out;
}

/** 修前 `boot.ts` 的建表,原样搬来(只有设计图占位块,192×192)。 */
function legacyTable(): Map<string, number> {
  const zAt = new Map<string, number>();
  for (const chunk of buildDesignChunks()) {
    for (let by = 0; by < CHUNK_SIZE; by += 1) {
      for (let bx = 0; bx < CHUNK_SIZE; bx += 1) {
        const f = unpackTile((chunk.tiles as Uint32Array)[by * CHUNK_SIZE + bx]!);
        zAt.set(`${chunk.cx * CHUNK_SIZE + bx},${chunk.cy * CHUNK_SIZE + by}`, ELEV_TO_Z[f.elev] ?? 0);
      }
    }
  }
  return zAt;
}

/** 设计图占位 + 服务器块落地之后的表(修好之后 boot 里那张表该有的样子)。 */
function landedTable(gh: GroundHeightMod): Map<string, number> {
  const zAt = legacyTable();
  gh.fillGroundZ(zAt, landedChunks());
  return zAt;
}

/** 逐三角形读地形顶面:某一格的「朝上」三角形的顶点 z 集合(升序去重)。独立于 `ELEV_TO_Z` 与 `zAt`。 */
function topZsOfCell(chunk: ChunkInput, x: number, y: number): number[] {
  const g = emitChunkGeometry(chunk, 0);
  const P = g.positions;
  const N = g.normals;
  const I = g.indices;
  const out = new Set<number>();
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t]!;
    const b = I[t + 1]!;
    const c = I[t + 2]!;
    if (N[a * 3 + 2] !== 1 || N[b * 3 + 2] !== 1 || N[c * 3 + 2] !== 1) continue;
    const mx = (P[a * 3]! + P[b * 3]! + P[c * 3]!) / 3;
    const my = (P[a * 3 + 1]! + P[b * 3 + 1]! + P[c * 3 + 1]!) / 3;
    if (Math.floor(mx) !== x || Math.floor(my) !== y) continue;
    out.add(P[a * 3 + 2]!);
    out.add(P[b * 3 + 2]!);
    out.add(P[c * 3 + 2]!);
  }
  return [...out].sort((p, q) => p - q);
}

/** 站在 (x, y) 的玩家刚体,服务端物理落稳之后的 z(用主世界真地形,不碰网络)。 */
function settledPlayerZ(x: number, y: number): number {
  const at = (px: number, py: number) => unpackTile(OW.tiles[Math.floor(py) * WORLD_SIZE + Math.floor(px)]!);
  const terrain = {
    floorSlotAt: (px: number, py: number): number => at(px, py).floor,
    objIdAt: (): number => 0,
    elevAt: (px: number, py: number): number => at(px, py).elev,
    faceDirAt: (): number => 0,
  };
  const w = new PhysicsWorld({ terrain, bounds: { minX: 0, minY: 0, maxX: WORLD_SIZE, maxY: WORLD_SIZE }, pairwise: false, hazards: false });
  const b = w.spawn('probe', { x, y, z: 0 });
  for (let i = 0; i < 4; i += 1) w.step();
  return b.z;
}

/** 真阴影层登记一个阴影,读回第 0 个实例矩阵里的 z(平移分量 `[14]`)。 */
function shadowInstanceZ(groundZ: number, x = 10.5, y = 10.5, radius = 1): number {
  const layer = createContactShadows(new THREE.Scene());
  if (layer === null) {
    ok(false, '真阴影层应能在 node 里创建(createContactShadows 返回了 null)');
    return Number.NaN;
  }
  layer.begin();
  layer.add(x, y, groundZ, radius);
  layer.end();
  const z = (layer.mesh.instanceMatrix.array as Float32Array)[14]!;
  layer.dispose();
  return z;
}

/* ═════════════════════ 1 前提:服务端玩家 z 是绝对海拔 ═════════════════════ */

test('FND256-1 前提:服务端玩家权威 z 是**绝对海拔**(真物理量:台地 1、高台 2、平地 0),不是「相对地面的偏移」', () => {
  eq(owElev(207, 319), 2, '前提:(207,319) 在主世界是 elev=2(台地)');
  eq(settledPlayerZ(207.5, 319.5), 1, '静止站在台地(elev=2)上的玩家刚体 z = 1(地面高度本身),不是 0');
  eq(settledPlayerZ(216.5, 310.5), 1, '祭坛旁台地同理');
  eq(settledPlayerZ(222.5, 322.5), 0, '平地(elev=1)上 z = 0');
  eq(owElev(279, 69), 3, '前提:(279,69) 在主世界是 elev=3(高台)');
  eq(settledPlayerZ(279.5, 69.5), 2, '高台(elev=3)上 z = 2:权威 z 就是地形高程 elev-1');
});

/* ═════════════════════ 2 前提:修前的读数 ═════════════════════ */

test('FND256-2 前提(修前):表只有设计图 192×192,Boss 站位全读不到 ⇒ 兜底 0;阴影实例 z 低于地形顶面 ⇒ 被盖', () => {
  const zAt = legacyTable();
  eq(zAt.size, 192 * 192, '修前的表项数 = 192×192 = 36864(设计图占位),不含主世界');
  for (const s of STATIONS) {
    eq(zAt.get(keyOf(s.x, s.y)), undefined, `${s.name} 横坐标或纵坐标 ≥ 192,修前的表里没有它`);
    const gz = zAt.get(keyOf(s.x, s.y)) ?? 0;
    eq(gz, 0, `${s.name} 兜底成 0`);
  }
  const hidden = shadowInstanceZ(0);
  near(hidden, SHADOW_LIFT, 1e-6, '修前所有站位的阴影实例 z 恒为 SHADOW_LIFT(取证 A 读到的 0.04)');
  const top = topZsOfCell(mainChunk(12, 19), 207, 319);
  eq(top, [1], '(207,319) 地形顶面逐三角形读 = 1');
  ok(hidden < top[0]!, `修前:阴影实例 z=${hidden} 低于地形顶面 ${top[0]} ⇒ 被地形盖住(取证 A 的「抬高 0.9 仍不可见」也是同一回事:0.94 < 1)`);
  ok(SHADOW_LIFT > 0 && SHADOW_LIFT < 0.1, `SHADOW_LIFT=${SHADOW_LIFT} 本身够用(0.04 抬在地形顶面之上就能看见):不是抬升量不够,是 gz 读空了`);
});

/* ═════════════════════ 3 (a) 服务器块落地后 zAt 读到真实高度 ═════════════════════ */

test('FND256-3 (a) 服务器块落地后,Boss 站位的 zAt 读到落地块的真实高度(逐三角形对账),不再兜底 0', () => {
  const gh = needGH();
  if (gh === null) return;
  const zAt = landedTable(gh);
  for (const s of STATIONS) {
    const tris = topZsOfCell(mainChunk(Math.floor(s.x / CHUNK_SIZE), Math.floor(s.y / CHUNK_SIZE)), s.x, s.y);
    eq(tris, [s.top], `${s.name}:地形顶面逐三角形读 = ${s.top}(取证 A 的读数)`);
    eq(zAt.get(keyOf(s.x, s.y)), tris[0], `${s.name}:落地之后 zAt 读到顶面真实高度 ${tris[0]},不是兜底 0`);
  }
  eq(zAt.get(keyOf(207, 319)), 1, '(207,319) = 1');
  eq(zAt.get(keyOf(222, 322)), 0, '(222,322) = 0');
});

test('FND256-3b 落地的每个格都与块字节一致;没落地的格不被凭空写;改过的块覆盖旧值', () => {
  const gh = needGH();
  if (gh === null) return;
  const chunks = landedChunks();
  const zAt = landedTable(gh);
  eq(zAt.size, 192 * 192 + chunks.length * CHUNK_SIZE * CHUNK_SIZE, '表项数 = 设计图 + 落地块数 × 256(没有多写、没有漏写)');
  let bad = 0;
  for (const c of chunks) {
    for (let by = 0; by < CHUNK_SIZE; by += 1) {
      for (let bx = 0; bx < CHUNK_SIZE; bx += 1) {
        const f = unpackTile((c.tiles as Uint32Array)[by * CHUNK_SIZE + bx]!);
        if (zAt.get(`${c.cx * CHUNK_SIZE + bx},${c.cy * CHUNK_SIZE + by}`) !== (ELEV_TO_Z[f.elev] ?? 0)) bad += 1;
      }
    }
  }
  eq(bad, 0, '落地块里每一格的 zAt 都等于 ELEV_TO_Z[该格 elev]');
  eq(zAt.get(keyOf(400, 400)), undefined, '没落地的块(400,400)读不到,仍由调用方兜底 0,不写脏数据');

  /* 服务器改了地形 ⇒ 这一块变脏、重发 ⇒ 重建时表要跟着变:把 (207,319) 从台地改成平地再落一次。 */
  const base = mainChunk(12, 19);
  const tiles = new Uint32Array(base.tiles as Uint32Array);
  const i = (319 - 19 * CHUNK_SIZE) * CHUNK_SIZE + (207 - 12 * CHUNK_SIZE);
  tiles[i] = packTile({ ...unpackTile(tiles[i]!), elev: 1 });
  gh.fillGroundZ(zAt, [{ key: base.key, cx: base.cx, cy: base.cy, tiles }]);
  eq(zAt.get(keyOf(207, 319)), 0, '后到的块整块覆盖:(207,319) 台地被改成平地后读到 0');
  eq(zAt.get(keyOf(208, 319)), ELEV_TO_Z[owElev(208, 319)] ?? 0, '同块的邻格不受影响');
});

/* ═════════════════════ 4 (b) Boss 立牌 z 与阴影 z 跟着同一个地面高度 ═════════════════════ */

test('FND256-4 (b) Boss 立牌 z 与阴影实例 z 跟着同一个地面高度:阴影在地形顶面之上、不悬空,弹跳不带着影子升空', () => {
  const gh = needGH();
  if (gh === null) return;
  const zAt = landedTable(gh);
  const maxBob = bossLiftOf(BOB_MAX_CELLS);
  for (const s of STATIONS) {
    /* 与 boot.ts 的 Boss 循环同一句:地面高度 = zAt.get(floor(x), floor(y)) ?? 0。 */
    const gz = zAt.get(`${Math.floor(s.x)},${Math.floor(s.y)}`) ?? 0;
    near(gz, s.top, 1e-12, `${s.name}:Boss 脚下地面高度 = 地形顶面 ${s.top}`);
    near(gz + 0, s.top, 1e-12, `${s.name}:不弹跳时立牌 z = 地形顶面(脚踩在地上,取证 A 读到 0 的就是这里)`);
    const shadowZ = shadowInstanceZ(gz, s.x + 0.5, s.y + 0.5, bossShadowRadius(5.5));
    near(shadowZ, s.top + SHADOW_LIFT, 1e-6, `${s.name}:阴影实例 z = 地面 + SHADOW_LIFT`);
    ok(shadowZ > s.top, `${s.name}:阴影实例 z=${shadowZ} 必须高于地形顶面 ${s.top}(否则被地形盖住)`);
    ok(shadowZ - s.top < 0.1, `${s.name}:阴影不许悬空(离地 ${shadowZ - s.top} < 0.1 格)`);
    /* 弹到最高时立牌升空,阴影仍落在地面(阴影登记读 gz,不读立牌当前 z)。 */
    near(gz + maxBob, s.top + maxBob, 1e-12, `${s.name}:弹到最高时立牌 z = 地面 + ${maxBob}`);
    ok(maxBob <= 0.175 + 1e-12, '步态弹高上限不超过 BOB_MAX_CELLS × BOSS_BOB_SCALE = 0.175(取证 A:0.1679,这一项没问题)');
  }
});

/* ═════════════════════ 5 (c) 玩家既有阴影在台地处不被盖 ═════════════════════ */

test('FND256-5 (c) 玩家:权威 z 是绝对海拔 ⇒ 立牌 z 不多抬一格,阴影落在台地顶面之上,起跳时影子留在地面', () => {
  const gh = needGH();
  if (gh === null) return;
  const zAt = landedTable(gh);
  const gz = zAt.get(keyOf(207, 319)) ?? 0;
  const authZ = settledPlayerZ(207.5, 319.5);
  eq(gz, 1, '前提:(207,319) 地面高度 1');
  eq(authZ, 1, '前提:站在 (207,319) 的权威 z = 1(绝对海拔)');
  eq(gh.standZOf(gz, authZ), 1, '站在台地上:立牌 z = 1(= 地形顶面),不是 gz + z = 2(修好 zAt 之后相加会在地面 1 的格多抬 1,地面 2 的格多抬 2,见 WS-FND-281)');
  ok(gh.standZOf(gz, authZ) !== 2, '不许多抬(相加写法在这一格会得 2)');
  const shadowZ = shadowInstanceZ(gz, 207.5, 319.5, 0.9);
  ok(shadowZ > 1, `玩家阴影实例 z=${shadowZ} 必须高于台地顶面 1(取证 A:站位 0 玩家阴影被盖,0.0)`);
  near(shadowZ, 1 + SHADOW_LIFT, 1e-6, '玩家阴影 = 台地顶面 + SHADOW_LIFT');
  /* 起跳:权威 z 变成 1.5(高出地面 0.5),立牌跟着升,影子仍留在地面格的高度。 */
  near(gh.standZOf(gz, 1.5), 1.5, 1e-12, '在台地上起跳 0.5 格:立牌 z = 1.5');
  near(shadowInstanceZ(gz, 207.5, 319.5, 0.9), 1 + SHADOW_LIFT, 1e-6, '影子仍在地面(阴影登记读 gz,不读立牌 z)');
  /* 权威 z 滞后于地面(刚走上台地、z 还是 0):立牌不许沉进台地里。 */
  eq(gh.standZOf(1, 0), 1, '地面高 1、权威 z 还是 0:立牌停在台地顶面,不沉进去');
  /* 平地与深沟。 */
  eq(gh.standZOf(0, 0), 0, '平地:0');
  near(gh.standZOf(0, 0.4), 0.4, 1e-12, '平地起跳 0.4:0.4');
  eq(gh.standZOf(-1, 0), -1, '深沟格(地面 -1,服务端 z 硬钳 ≥ 0):立牌仍画在 -1,与修前相同');
  near(gh.standZOf(-1, 0.3), -0.7, 1e-12, '深沟格上空 0.3:-0.7,与修前 gz + z 相同');
  eq(gh.standZOf(2, 2), 2, '高台:2');
  /* 坏数。 */
  eq(gh.standZOf(1, Number.NaN), 1, '权威 z 非有限 ⇒ 按「站在地面」兜底(与 placementForHeight 同口径)');
  eq(gh.standZOf(Number.NaN, 1), 1, '地面高度非有限 ⇒ 按 0 兜底,权威 z=1 ⇒ 1');
  eq(gh.standZOf(Number.POSITIVE_INFINITY, 0), 0, '地面高度为 ∞ ⇒ 按 0 兜底');
});

/* ═════════════════════ 6 (d) 不回归 ═════════════════════ */

test('FND256-6 (d) 设计图占位范围(< 192)的读数与修前逐位相同;地面 ≤ 0 的立牌高度与修前逐位相同', () => {
  const gh = needGH();
  if (gh === null) return;
  const legacy = legacyTable();
  const fresh = new Map<string, number>();
  gh.fillGroundZ(fresh, buildDesignChunks());
  eq(fresh.size, legacy.size, '表项数与修前相同(36864)');
  let bad = 0;
  let platform = 0;
  for (const [k, v] of legacy) {
    if (!Object.is(fresh.get(k), v)) bad += 1;
    if (v >= 1) platform += 1;
  }
  eq(bad, 0, '设计图占位的每一格读数与修前逐位相同');
  ok(platform > 0, `设计图里确有 z ≥ 1 的格(${platform} 格):这条判据能看见台地,不是全平地的空判据`);
  for (const gz of [-1, 0]) {
    for (let z = 0; z <= 2; z += 0.25) {
      ok(Object.is(gh.standZOf(gz, z), gz + z), `地面 ${gz}、权威 z ${z}:立牌 z 与修前 gz + z 逐位相同`);
    }
  }
});

/* ═════════════════════ 7 源码接线 ═════════════════════ */

/** `applyTerrainChunks` 的函数体(去注释、折空白后)。 */
function applyBodyOf(code: string): string {
  const from = code.indexOf('const applyTerrainChunks = (');
  const to = code.indexOf("const hintEl = document.getElementById('hint');", from);
  return from < 0 || to < 0 ? '' : code.slice(from, to);
}

/** 服务器块落地那一处写表:在「算出重建计划」之后、「摘旧块」之前,且喂的是 `plan.rebuild`。 */
function landingWired(code: string): boolean {
  const body = applyBodyOf(code);
  const iPlan = body.indexOf('planTerrainRebuild(next, dirtyKeys, terrainFromServer)');
  const iFill = body.indexOf('fillGroundZ(zAt, plan.rebuild);');
  const iRemove = body.indexOf('removeTerrainMesh(chunk.key);');
  return iPlan >= 0 && iFill > iPlan && iRemove > iFill && countOf(body, 'fillGroundZ(') === 1;
}

test('FND256-7 源码接线:启动与服务器块落地两处都走 fillGroundZ;玩家 / 远端立牌的高度走 standZOf;相机仍吃权威 z', () => {
  ok(/import \{[^}]*\bfillGroundZ\b[^}]*\} from '\.\.\/stage\/ground_height\.ts';/.test(bootFlat), 'boot.ts 必须从 ../stage/ground_height.ts 导入 fillGroundZ');
  ok(/import \{[^}]*\bstandZOf\b[^}]*\} from '\.\.\/stage\/ground_height\.ts';/.test(bootFlat), 'boot.ts 必须从 ../stage/ground_height.ts 导入 standZOf');
  eq(countOf(bootFlat, 'zAt.set('), 0, 'boot.ts 里不许再有自己手写的 zAt.set(…) 建表(建表只有 fillGroundZ 一份实现)');
  eq(countOf(bootFlat, 'fillGroundZ(zAt, chunks);'), 1, '启动时按设计图占位块建表:恰好一处 fillGroundZ(zAt, chunks)');
  ok(landingWired(bootFlat), '服务器块落地:fillGroundZ(zAt, plan.rebuild) 必须在 planTerrainRebuild 之后、removeTerrainMesh 之前,且只有一处');
  ok(bootFlat.includes('gz: standZOf(baseShown.gz, playerGz)'), '本地玩家立牌 z = standZOf(地面, 权威 z),不再是 地面 + 权威 z');
  ok(bootFlat.includes('standZOf(base.gz, spec.z)'), '远端玩家 / 野怪立牌 z = standZOf(地面, 权威 z)');
  ok(bootFlat.includes('cameraFocusZTarget = mount.cameraFocus.z;'), '相机高度目标仍读 placementForHeight 的 cameraFocus(吃权威 z,不因修表而改手感)');
  ok(bootFlat.includes('stepLocalPlayerFx(baseShown.gz);'), '本地玩家阴影仍按地面高度登记(起跳时影子留在地面)');

  /* 注入:每个缺陷都必须让上面的判定转红(有牙)。 */
  ok(landingWired(bootFlat), '前提:未注入时判定为真');
  ok(!landingWired(bootFlat.replace('fillGroundZ(zAt, plan.rebuild);', '')), '注入(落地时不写表)后必须转红');
  ok(!landingWired(bootFlat.replace('fillGroundZ(zAt, plan.rebuild);', 'fillGroundZ(zAt, chunks);')), '注入(落地时喂启动那份占位块)后必须转红');
  ok(
    !landingWired(bootFlat.replace('fillGroundZ(zAt, plan.rebuild);', '').replace('removeTerrainMesh(chunk.key);', 'removeTerrainMesh(chunk.key); fillGroundZ(zAt, plan.rebuild);')),
    '注入(写表挪到摘旧块之后)后必须转红',
  );
});

/* ═════════════════════ 8、9 补判据(改坏验证里 S08 / B16 存活后追加,只追加不改上面的断言) ═════════════════════ */

test('FND256-8 补:权威 z 非有限时,站姿在地面 ≤ 0 的格也是「站在地面」,不是「地面 + 地面」(改坏 S08 存活后补)', () => {
  const gh = needGH();
  if (gh === null) return;
  eq(gh.standZOf(-1, Number.NaN), -1, '深沟格(地面 -1)权威 z 非有限 ⇒ 站在 -1;兜底成地面会得到 -2,立牌沉进沟底');
  eq(gh.standZOf(-1, Number.POSITIVE_INFINITY), -1, '权威 z 为 ∞ 同理');
  eq(gh.standZOf(0, Number.NaN), 0, '平地权威 z 非有限 ⇒ 0');
  eq(gh.standZOf(1, Number.NaN), 1, '台地权威 z 非有限 ⇒ 1');
  eq(gh.standZOf(2, Number.NaN), 2, '高台权威 z 非有限 ⇒ 2');
});

/** boot.ts 里四处阴影登记(本地玩家 / 远端玩家与野怪 / 居民 / Boss)的字面写法:第三个参数必须是「地面高度」。 */
const SHADOW_CALLS: readonly (readonly [string, string])[] = [
  ['本地玩家', 'contactShadows?.add(playerMarker.position.x, playerMarker.position.y, groundZ, contactShadowRadius(baseW));'],
  ['远端玩家 / 野怪', 'contactShadows?.add(sp.position.x, sp.position.y, base.gz, contactShadowRadius(baseW))'],
  ['居民', 'contactShadows?.add(sp.position.x, sp.position.y, gz, contactShadowRadius(baseW));'],
  ['Boss', 'contactShadows?.add(sp.position.x, sp.position.y, gz, bossShadowRadius(baseW));'],
];
/** 居民与 Boss 循环里「地面高度」的来源,各一处。两者都画在 `x + 0.5`:居民按立牌脚下那一格取高;
 *  Boss 仍按 `floor(x)`,它只站在开战祭坛上、坐标是整数,两种写法取到同一格。
 *  Boss 哪天能站到小数坐标或会移动,产品代码与这一条要一起改。 */
const NPC_SLIDE_GZ = 'const gz = zAt.get(`${Math.floor(shown.x + 0.5)},${Math.floor(shown.y + 0.5)}`) ?? 0;';
const BOSS_SLIDE_GZ = 'const gz = zAt.get(`${Math.floor(shown.x)},${Math.floor(shown.y)}`) ?? 0;';

function shadowsOnGround(code: string): boolean {
  return countOf(code, 'contactShadows?.add(') === SHADOW_CALLS.length
    && SHADOW_CALLS.every(([, call]) => countOf(code, call) === 1)
    && countOf(code, NPC_SLIDE_GZ) === 1 && countOf(code, BOSS_SLIDE_GZ) === 1;
}

test('FND256-9 补:boot.ts 四处阴影登记都吃「地面高度」,不吃立牌当前 z、也不是写死的 0(改坏 B16 存活后补)', () => {
  eq(countOf(bootFlat, 'contactShadows?.add('), 4, '阴影登记点恰好四处(本地玩家 / 远端玩家与野怪 / 居民 / Boss);多一处或少一处都要有人说清');
  for (const [who, call] of SHADOW_CALLS) {
    eq(countOf(bootFlat, call), 1, `${who}:阴影登记的第三个参数是地面高度(恰好一处)`);
  }
  eq(countOf(bootFlat, NPC_SLIDE_GZ), 1, '居民循环的地面高度取自立牌脚下那一格');
  eq(countOf(bootFlat, BOSS_SLIDE_GZ), 1, 'Boss 循环的地面高度取自 zAt.get(滑过的那一格)');
  ok(shadowsOnGround(bootFlat), '前提:未注入时判定为真');
  /* 注入:每一路阴影的高度改成写死 0 / 立牌当前 z / 丢掉地面查表,判定都必须转红(有牙)。 */
  const npc = SHADOW_CALLS[2]![1];
  const boss = SHADOW_CALLS[3]![1];
  ok(!shadowsOnGround(bootFlat.replace(npc, npc.replace(', gz,', ', 0,'))), '注入(居民阴影恒 0)后必须转红');
  ok(!shadowsOnGround(bootFlat.replace(npc, npc.replace(', gz,', ', sp.position.z,'))), '注入(居民阴影吃立牌 z)后必须转红');
  ok(!shadowsOnGround(bootFlat.replace(boss, boss.replace(', gz,', ', 0,'))), '注入(Boss 阴影恒 0)后必须转红');
  ok(!shadowsOnGround(bootFlat.replace(boss, boss.replace(', gz,', ', sp.position.z,'))), '注入(Boss 阴影吃立牌 z,弹跳带着影子升空)后必须转红');
  ok(!shadowsOnGround(bootFlat.replace(NPC_SLIDE_GZ, 'const gz = 0;')), '注入(居民循环丢掉地面查表)后必须转红');
  ok(!shadowsOnGround(bootFlat.replace(BOSS_SLIDE_GZ, 'const gz = 0;')), '注入(Boss 循环丢掉地面查表)后必须转红');
});

report('WS-FND-256');
