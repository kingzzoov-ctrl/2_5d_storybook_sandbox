/**
 * WS-FND-276 / 立牌跟着块走,而且**只动变了的块**
 *
 * ## 这份套件要抓的缺陷
 *
 * `docs/GAME-VISION.md` V4 写着「立牌尚未跟着服务器块更新」。读码 + 探针(不起浏览器)的实测是**部分跟随**:
 *
 * ```text
 * 块下行  applyTerrainChunks → planPropApply → 先摘后建(WS-FND-188)  ✅ 同块立牌增删正确、重复更新幂等、摘块无泄漏
 * 主循环  rebalancePropsAround(预算按焦点重排)                          ❌ 改前:把屏幕上**全部**块的立牌全摘全建
 * ```
 *
 * 后者的代价看不见:新旧画面一样,所以不报错。实测(探针 S3):只更新了 A 一块,重排一次
 * `new Sprite` 5 次、B / C 两块的 Sprite 对象**全换**。本套件把「没变的块不重建」钉成判据。
 *
 * ## 判据怎么跑(不是读源码就算数)
 *
 * `three/boot.ts` 顶层 import three 且 `boot()` 碰 `document`,在 node 里调不了。但立牌那一段是**闭包里的纯 three 场景图操作**
 * (不碰 DOM):本套件把 `boot.ts` 里**真的**立牌段(`propMaterials` 声明起、到「首帧登记」注释止)与
 * `applyTerrainChunks` 里的立牌挂接那几行**原样摘出来**,用仓库已有的 `typescript.transpileModule` 去类型,
 * 配**真 THREE**(`Scene` / `Sprite` / `SpriteMaterial`)执行。不是另抄一份逻辑:源码被改,这里读到的就是改后的行为。
 * 摘不到锚点 ⇒ 抛错 ⇒ 判据红(不会因为「没摘到所以没断言」而恒绿)。
 *
 * 运行:`node tests/WS-FND-276-obj-sprites-follow.test.ts`
 */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 214 / prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { test, eq, ok, near, report } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';

import { PROP_SPRITE_BUDGET, planChunkProps, planPropApply } from '../client/src/three/boot.ts';
import {
  ATLAS_PX_PER_CELL,
  SPRITE_CELL_WORLD,
  SPRITE_CENTER_X,
  SPRITE_CENTER_Y,
  cellIndexFromId,
  offsetRepeatOfCell,
} from '../client/src/stage/assembly_math.ts';
import { isBuildingObj } from '../client/src/stage/building_boxes.ts';
import {
  admitPropItem,
  planPropBatches,
  planPropLayout,
  propItemsSig,
  type ObjSpriteInput,
} from '../client/src/stage/obj_sprites.ts';
import { type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import { PROP_INSTANCED_NAME_PREFIX, buildPropInstanced } from '../client/src/three/prop_batch.ts';

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');

/* ═══════════════════ 执行真实 boot.ts 立牌段的脚手架 ═══════════════════ */

interface SpriteLike { name: string; isSprite?: boolean }
interface MaterialLike { addEventListener(type: string, fn: () => void): void }
interface Snap {
  total: number;
  veg: number;
  dropped: number;
  removed: number;
  registered: string[];
  built: Record<string, number>;
  focusDirty: boolean;
  materials: number;
}
interface RigApi {
  applyGlue(plan: { rebuild: ChunkInput[] }): void;
  removePropsForChunk(key: string): number;
  rebalancePropsAround(fcx: number, fcy: number): void;
  setAtlas(img: unknown): void;
  /** 把「焦点脏」清掉(主循环重排完会清;判据借它看 `applyTerrainChunks` 是否重新置脏) */
  clearFocusDirty(): void;
  setServer(v: boolean): void;
  snap(): Snap;
  byChunk: Map<string, SpriteLike[]>;
  materials: Map<number, MaterialLike>;
  /** 屏幕上每块立牌的签名表(摘块必须同步删) */
  sigs: Map<string, string>;
}
interface Rig {
  api: RigApi;
  scene: { children: SpriteLike[] };
  /** 累计 `new THREE.Sprite` 次数(重建次数的计数口) */
  created(): number;
  /** 场景里 Sprite 的个数(与 `snap().total` 对账) */
  sprites(): number;
  /** 某块当前的 Sprite 对象(按建出顺序) */
  spritesOf(key: string): SpriteLike[];
  /** 某块当前的 Sprite 名字,升序 */
  namesOf(key: string): string[];
}

/** 摘出 `head` 起、到 `tail` 前的那一段源码;锚点缺失 ⇒ 抛错(判据红,不是恒绿)。 */
function sliceBetween(head: string, tail: string, from = 0): string {
  const a = bootSrc.indexOf(head, from);
  if (a < 0) throw new Error(`boot.ts 里找不到锚点:${head}`);
  const b = bootSrc.indexOf(tail, a);
  if (b < 0) throw new Error(`boot.ts 里找不到收尾锚点:${tail}`);
  return bootSrc.slice(a, b);
}

/** 立牌段(含 `rebalancePropsAround`)+ `applyTerrainChunks` 里的挂接几行,去类型后的可执行 JS。 */
function compileRig(): string {
  const seg = sliceBetween(
    '  const propMaterials = new Map<number, THREE.SpriteMaterial>();',
    '  /* 首帧:按**设计图占位**登记',
  );
  const glueHead = 'const propPlan = planPropApply(';
  const glueTail = 'propFocusDirty = true;';
  const g0 = bootSrc.indexOf(glueHead);
  if (g0 < 0) throw new Error(`boot.ts 里找不到挂接锚点:${glueHead}`);
  const g1 = bootSrc.indexOf(glueTail, g0);
  if (g1 < 0) throw new Error(`boot.ts 里找不到挂接收尾锚点:${glueTail}`);
  /* 截到行尾而不是截到 `propFocusDirty = true;` 为止:同一行里它后面若被人追加了语句(例如又把它写回 false),
     也要进到被执行的那一段里,判据才咬得到。 */
  const gEnd = bootSrc.indexOf('\n', g1);
  if (gEnd < 0) throw new Error('boot.ts 里挂接收尾锚点之后没有换行');
  const glue = bootSrc.slice(g0, gEnd);
  const source = `
function __f(THREE: any, scene: any, deps: any) {
  const { offsetRepeatOfCell, ATLAS_PX_PER_CELL, SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
    isBuildingObj, planChunkProps, planPropApply, PROP_SPRITE_BUDGET, admitPropItem, planPropLayout, propItemsSig } = deps;
  let terrainFromServer = false;
${seg}
  const applyGlue = (plan: { rebuild: any[] }): void => {
${glue}
  };
  return {
    applyGlue, removePropsForChunk, rebalancePropsAround,
    setAtlas(img: unknown) { propAtlasImg = img as any; propAtlasReady = true; },
    clearFocusDirty() { propFocusDirty = false; },
    setServer(v: boolean) { terrainFromServer = v; },
    snap: () => ({
      total: propSpriteTotal, veg: propVegTotal, dropped: propDroppedByBudget, removed: propRemovedChunks,
      registered: [...propChunks.keys()],
      built: Object.fromEntries([...propsByChunk.entries()].map(([k, v]) => [k, v.length])),
      focusDirty: propFocusDirty, materials: propMaterials.size,
    }),
    byChunk: propsByChunk, materials: propMaterials, sigs: propSigByChunk,
  };
}
`;
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}

/** 造一套新的「场景 + 立牌段」。`server=true`:模拟地形已来自服务器(不撒装饰植被)。 */
function makeRig(server = true, atlas = true): Rig {
  const js = compileRig();
  let created = 0;
  class CountingSprite extends THREE.Sprite {
    constructor(m: unknown) {
      super(m);
      created += 1;
    }
  }
  const T = { ...THREE, Sprite: CountingSprite };
  const scene = new THREE.Scene() as { children: SpriteLike[] };
  const factory = new Function(`${js}\nreturn __f;`)() as (t: unknown, s: unknown, d: unknown) => RigApi;
  const api = factory(T, scene, {
    offsetRepeatOfCell, ATLAS_PX_PER_CELL, SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
    isBuildingObj, planChunkProps, planPropApply, PROP_SPRITE_BUDGET, admitPropItem, planPropLayout, propItemsSig,
  });
  if (atlas) api.setAtlas({ width: 1280, height: 1152 });
  api.setServer(server);
  return {
    api,
    scene,
    created: () => created,
    sprites: () => scene.children.filter((o) => o.isSprite === true).length,
    spritesOf: (key) => [...(api.byChunk.get(key) ?? [])],
    namesOf: (key) => (api.byChunk.get(key) ?? []).map((s) => s.name).sort(),
  };
}

/* ═══════════════════ 造块 ═══════════════════ */

/** 摆在块内 (lx, ly) 的一个物件。 */
type Obj = [id: number, lx: number, ly: number];

function mkChunk(cx: number, cy: number, objs: readonly Obj[]): ChunkInput {
  const tiles = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) tiles[i] = packTile({ elev: 1, base: 1, floor: 1, wire: 0, obj: 0, meta: 0 });
  for (const [id, lx, ly] of objs) tiles[ly * 16 + lx] = packTile({ elev: 1, base: 1, floor: 1, wire: 0, obj: id, meta: 0 });
  return { key: `${cx},${cy}`, cx, cy, tiles };
}

/** 三个**确实在图集里、又不是实心建筑**的物件 id(前提由用例里的 `ok` 钉住,不是我说了算)。 */
const LAMP = 522;
const FIRE = 501;
const CHEST = 513;

/** 两组对象逐个同一引用、同一顺序。 */
function sameObjects(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/* ═══════════════════ 判据 ═══════════════════ */

test('FND276-1 块更新后立牌增删正确:只动被更新的那一块,别的块的 Sprite 对象原样不动,场景里没有幽灵', () => {
  ok(cellIndexFromId(LAMP) >= 0 && cellIndexFromId(FIRE) >= 0 && cellIndexFromId(CHEST) >= 0,
    '前提:路灯 / 篝火 / 储物箱都在图集里(否则「没立牌」是图集缺格,不是跟块失败)');
  ok(!isBuildingObj(LAMP) && !isBuildingObj(FIRE) && !isBuildingObj(CHEST),
    '前提:三者都不是实心建筑(建筑走盒子,不出立牌)');

  const rig = makeRig();
  const A = mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]]);
  const B = mkChunk(1, 0, [[LAMP, 2, 2], [CHEST, 5, 5]]);
  const C = mkChunk(0, 1, [[FIRE, 3, 3]]);
  rig.api.applyGlue({ rebuild: [A, B, C] });
  eq(rig.namesOf('0,0'), ['obj_501_4_4', 'obj_522_1_1'].sort(), '首帧 A 的立牌(篝火 + 路灯)');
  eq(rig.sprites(), 5, '首帧场景里 5 个 Sprite(A 2 + B 2 + C 1)');

  const aOld = rig.spritesOf('0,0');
  const bBefore = rig.spritesOf('1,0');
  const cBefore = rig.spritesOf('0,1');
  const createdBefore = rig.created();

  /* 玩家拆了 A 的篝火、在 (10,10) 加了一盏路灯 ⇒ 只有 A 被重建 */
  const A2 = mkChunk(0, 0, [[LAMP, 1, 1], [LAMP, 10, 10]]);
  rig.api.applyGlue({ rebuild: [A2] });

  eq(rig.namesOf('0,0'), ['obj_522_1_1', 'obj_522_10_10'].sort(), 'A 的立牌换成:路灯 @(1,1) + 路灯 @(10,10),篝火已摘');
  ok(aOld.every((s) => !rig.scene.children.includes(s)), '★ A 的旧 Sprite 一个都不在场景里(没有幽灵)');
  ok(sameObjects(rig.spritesOf('1,0'), bBefore), '★ B 块的 Sprite 对象与更新前逐个同一引用(没被牵连重建)');
  ok(sameObjects(rig.spritesOf('0,1'), cBefore), '★ C 块的 Sprite 对象与更新前逐个同一引用');
  eq(rig.created() - createdBefore, 2, '本步只新建 A 的 2 个 Sprite');
  eq(rig.sprites(), 5, '场景里仍是 5 个(2 + 2 + 1),无多无少');
  eq(rig.api.snap().total, 5, '计数口与场景实数对账');
});

/** 一整块全是同一个物件(256 个立牌),用来把 600 的预算挤满。 */
function mkFull(cx: number, cy: number, id: number): ChunkInput {
  const objs: Obj[] = [];
  for (let ly = 0; ly < 16; ly += 1) for (let lx = 0; lx < 16; lx += 1) objs.push([id, lx, ly]);
  return mkChunk(cx, cy, objs);
}

/** 一块的立牌计划里**前 n 条**对应的 Sprite 名字(升序)—— 预算截断留下的应当正是计划顺序的前缀。 */
function planNamesHead(c: ChunkInput, n: number): string[] {
  return planChunkProps(c, [], 0x5eed).slice(0, n).map((it) => `${it.kind}_${it.id}_${it.x}_${it.y}`).sort();
}

/** 给立牌表里已有的共享材质挂「被 dispose」的计数(材质按图集格共享,摘块时绝不许 dispose)。 */
function watchDispose(rig: Rig): () => number {
  let n = 0;
  for (const m of rig.api.materials.values()) m.addEventListener('dispose', () => { n += 1; });
  return () => n;
}

test('FND276-2 块摘除后立牌全摘无泄漏:场景 / 立牌表 / 登记表 / 计数口四处对账,共享材质一个都不 dispose', () => {
  const rig = makeRig();
  rig.api.applyGlue({
    rebuild: [
      mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]]),
      mkChunk(1, 0, [[LAMP, 2, 2], [CHEST, 5, 5]]),
      mkChunk(0, 1, [[FIRE, 3, 3]]),
    ],
  });
  const disposed = watchDispose(rig);
  eq(rig.api.materials.size, 3, '前提:三种物件 ⇒ 三份按图集格缓存的材质');
  eq(rig.sprites(), 5, '前提:首帧 5 个立牌');
  eq(rig.api.sigs.size, 3, '前提:三块都有立牌 ⇒ 三份签名');

  eq(rig.api.removePropsForChunk('0,0'), 2, '摘 A:返回摘掉 2 个');
  eq(rig.sprites(), 3, '场景里只剩 B 的 2 个与 C 的 1 个');
  eq(rig.api.snap().total, 3, '计数口与场景实数对账');
  ok(!('0,0' in rig.api.snap().built), 'A 的立牌表项已删(否则下次重建会当成已有块,计数虚高)');
  ok(!rig.api.snap().registered.includes('0,0'), 'A 的登记项已删');
  ok(!rig.api.sigs.has('0,0'), '★ A 的签名已删(漏删 ⇒ 下次对账会误判「这块还有立牌」)');

  eq(rig.api.removePropsForChunk('1,0'), 2, '摘 B:2 个');
  eq(rig.api.removePropsForChunk('0,1'), 1, '摘 C:1 个');
  const s = rig.api.snap();
  eq(rig.sprites(), 0, '★ 全摘之后场景里一个 Sprite 都不剩');
  eq(rig.scene.children.length, 0, '★ 场景里一个子对象都不剩(不止是 Sprite)');
  eq(s.total, 0, '总数归零');
  eq(s.veg, 0, '植被数归零');
  eq(Object.keys(s.built).length, 0, '立牌表清空');
  eq(s.registered.length, 0, '登记表清空');
  eq(s.removed, 3, '真的摘过 3 次块');
  eq(rig.api.removePropsForChunk('9,9'), 0, '摘一个不存在的块 ⇒ 0');
  eq(rig.api.snap().removed, 3, '摘不存在的块不增加「摘过几次」(否则读数虚高)');
  eq(disposed(), 0, '★ 摘块不 dispose 共享材质(dispose 一格会把别的块用同一格的立牌一起弄黑)');
  eq(rig.api.materials.size, 3, '材质缓存仍在,留给 dispose() 统一释放');
  eq(rig.api.sigs.size, 0, '★ 全摘之后签名表也清空(与立牌表同生同灭)');
});

test('FND276-2b 设计图占位阶段(撒装饰植被)的块被摘光后,植被计数与总数也归零', () => {
  const rig = makeRig(false);
  rig.api.applyGlue({ rebuild: [mkChunk(0, 0, []), mkChunk(1, 0, [[LAMP, 2, 2]])] });
  const before = rig.api.snap();
  ok(before.veg > 0, `前提:占位阶段确实撒出了植被(实得 ${before.veg}),否则这条什么都没量`);
  eq(before.total, rig.sprites(), '前提:计数口与场景实数一致');
  rig.api.removePropsForChunk('0,0');
  rig.api.removePropsForChunk('1,0');
  const after = rig.api.snap();
  eq(after.veg, 0, '★ 植被数归零(漏减 ⇒ 植被上限被幽灵名额占满,新植被再也撒不出来)');
  eq(after.total, 0, '总数归零');
  eq(rig.sprites(), 0, '场景里不剩');
});

test('FND276-3 同块重复更新幂等:同一份块连发多次,最终状态与发一次完全相同,旧立牌不留', () => {
  const rig = makeRig();
  rig.api.applyGlue({
    rebuild: [mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]]), mkChunk(1, 0, [[CHEST, 5, 5]])],
  });
  const A2 = mkChunk(0, 0, [[LAMP, 1, 1], [LAMP, 10, 10]]);
  rig.api.applyGlue({ rebuild: [A2] });
  const names = rig.namesOf('0,0');
  eq(names, ['obj_522_1_1', 'obj_522_10_10'].sort(), '前提:发一次之后 A 是两盏路灯');

  const gone: SpriteLike[] = [];
  for (let i = 0; i < 3; i += 1) {
    gone.push(...rig.spritesOf('0,0'));
    rig.api.applyGlue({ rebuild: [A2] });
  }
  rig.api.applyGlue({ rebuild: [A2, A2] });   /* 同一帧里同一块出现两次 */

  const s = rig.api.snap();
  eq(rig.namesOf('0,0'), names, '连发之后 A 的立牌名与发一次相同');
  eq(s.built['0,0'], 2, 'A 仍是 2 个(没有叠成 4 个、8 个)');
  eq(s.built['1,0'], 1, 'B 仍是 1 个');
  eq(s.total, 3, '总数不漂');
  eq(rig.sprites(), 3, '场景里 Sprite 数不漂');
  ok(gone.every((sp) => !rig.scene.children.includes(sp)), '★ 每一轮被换下来的旧 Sprite 都不在场景里(没有幽灵)');
});

test('FND276-4 未变化的块不重建:空脏集 / 主循环重排 / 换焦点,只要立牌口径没变就一个 Sprite 都不新建', () => {
  const rig = makeRig();
  const A = mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]]);
  const B = mkChunk(1, 0, [[LAMP, 2, 2], [CHEST, 5, 5]]);
  const C = mkChunk(0, 1, [[FIRE, 3, 3]]);
  rig.api.applyGlue({ rebuild: [A, B, C] });
  const objs = { a: rig.spritesOf('0,0'), b: rig.spritesOf('1,0'), c: rig.spritesOf('0,1') };
  const base = rig.created();
  const stays = (label: string): void => {
    ok(sameObjects(rig.spritesOf('0,0'), objs.a), `${label}:A 的 Sprite 对象原样`);
    ok(sameObjects(rig.spritesOf('1,0'), objs.b), `${label}:B 的 Sprite 对象原样`);
    ok(sameObjects(rig.spritesOf('0,1'), objs.c), `${label}:C 的 Sprite 对象原样`);
    eq(rig.created() - base, 0, `${label}:一个 Sprite 都没新建`);
  };

  rig.api.applyGlue({ rebuild: [] });
  stays('空脏集');
  rig.api.rebalancePropsAround(0, 0);
  stays('主循环重排(焦点 0,0)');
  rig.api.rebalancePropsAround(1, 0);
  rig.api.rebalancePropsAround(0, 1);
  rig.api.rebalancePropsAround(7, 7);
  stays('换了三次焦点(预算远没用满,谁近谁远都不改变画面)');

  /* 正向:真改了的那一块才重建,且只重建它 */
  const A2 = mkChunk(0, 0, [[LAMP, 1, 1]]);
  rig.api.applyGlue({ rebuild: [A2] });
  eq(rig.created() - base, 1, '只更新 A ⇒ 只新建 A 的 1 个 Sprite');
  ok(sameObjects(rig.spritesOf('1,0'), objs.b) && sameObjects(rig.spritesOf('0,1'), objs.c), 'B / C 仍原样');
  const afterA = rig.created();
  rig.api.rebalancePropsAround(0, 0);
  eq(rig.created() - afterA, 0, '★ 更新 A 之后紧跟的重排不再重建任何块(改前这里会把 5 个全换)');
});

test('FND276-5 预算被挤满时重排只动要变的块:近的留 / 远的让,总数恒为预算,留下的是计划顺序的前缀', () => {
  const rig = makeRig();
  const A = mkFull(0, 0, LAMP);
  const B = mkFull(1, 0, LAMP);
  const C = mkFull(0, 1, LAMP);
  const D = mkFull(1, 1, LAMP);
  eq(PROP_SPRITE_BUDGET, 600, '前提:预算 600');
  rig.api.applyGlue({ rebuild: [A, B, C, D] });
  eq(rig.api.snap().total, 600, '首帧四块共 1024 条计划,按预算封顶在 600');
  eq(rig.sprites(), 600, '场景实数 600');

  /* 焦点 (0,0):A 最近,其次是 C(0,1) 与 B(1,0)(并列,key 小者先),D 最远 */
  const before = rig.created();
  const droppedBefore = rig.api.snap().dropped;
  rig.api.rebalancePropsAround(0, 0);
  const s1 = rig.api.snap();
  eq(s1.dropped - droppedBefore, (256 - 88) + 1, '丢弃读数:B 被预算挡掉 168 条(逐项)+ D 整块被挡记 1(与改前全摘全建的口径一致)');
  eq([s1.built['0,0'], s1.built['0,1'], s1.built['1,0'], s1.built['1,1'] ?? 0], [256, 256, 88, 0], '焦点 (0,0):A 256 / C 256 / B 88 / D 0');
  eq(s1.total, 600, '总数仍是预算');
  eq(rig.sprites(), 600, '场景实数仍是预算');
  eq(rig.created() - before, 256 + 88, '只重建 C(88→256)与 B(256→88);A 没动');
  eq(rig.namesOf('1,0'), planNamesHead(B, 88), 'B 留下的 88 个正是它计划顺序的前 88 个');

  /* 焦点换到 (1,1):D 进来、A 出去;C 与 B 的口径不变 ⇒ 原样 */
  const cObjs = rig.spritesOf('0,1');
  const bObjs = rig.spritesOf('1,0');
  const mid = rig.created();
  rig.api.rebalancePropsAround(1, 1);
  const s2 = rig.api.snap();
  eq([s2.built['1,1'], s2.built['0,1'], s2.built['1,0'], s2.built['0,0'] ?? 0], [256, 256, 88, 0], '焦点 (1,1):D 256 / C 256 / B 88 / A 0');
  eq(s2.total, 600, '总数仍是预算');
  eq(rig.sprites(), 600, '场景实数仍是预算');
  eq(rig.created() - mid, 256, '★ 只新建 D 的 256 个;C、B 没被牵连');
  ok(sameObjects(rig.spritesOf('0,1'), cObjs) && sameObjects(rig.spritesOf('1,0'), bObjs), '★ C、B 的 Sprite 对象原样');

  const end = rig.created();
  rig.api.rebalancePropsAround(1, 1);
  eq(rig.created() - end, 0, '同焦点再重排一次 ⇒ 一个都不新建');
});

test('FND276-4b 图集没到之前重排是空操作(不建、不丢登记),图集到了之后的重排把立牌补齐', () => {
  const rig = makeRig(true, false);
  rig.api.applyGlue({ rebuild: [mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]])] });
  eq(rig.sprites(), 0, '前提:图集没到,块只登记、不建 Sprite');
  eq(rig.api.snap().registered, ['0,0'], '前提:块已登记');
  rig.api.rebalancePropsAround(0, 0);
  eq(rig.sprites(), 0, '★ 图集没到时重排不建 Sprite(没有材质,建出来是白方块)');
  eq(rig.created(), 0, '一个 Sprite 都没 new');
  eq(rig.api.snap().registered, ['0,0'], '重排不丢登记(图集到了之后要靠它补齐)');
  rig.api.setAtlas({ width: 1280, height: 1152 });
  rig.api.rebalancePropsAround(0, 0);
  eq(rig.namesOf('0,0'), ['obj_501_4_4', 'obj_522_1_1'].sort(), '图集到了之后重排把 A 的立牌补齐');
  eq(rig.sprites(), 2, '场景里 2 个');
});

test('FND276-3b 块更新必须把「焦点脏」置上:主循环据此在 500ms 内重排预算', () => {
  const rig = makeRig();
  rig.api.applyGlue({ rebuild: [mkChunk(0, 0, [[LAMP, 1, 1]])] });
  rig.api.clearFocusDirty();
  eq(rig.api.snap().focusDirty, false, '前提:清掉之后确实是 false');
  rig.api.applyGlue({ rebuild: [mkChunk(0, 0, [[LAMP, 1, 1], [FIRE, 4, 4]])] });
  eq(rig.api.snap().focusDirty, true, '★ 块更新之后焦点脏 = true(漏置 ⇒ 玩家站着不动时,新进来的块要等换块才排得上预算)');
});

test('FND276-5b 植被上限两条路径一致:占位阶段撒满植被时,单块重建与预算重排都封顶在总预算的四分之一', () => {
  const rig = makeRig(false);
  const chunks: ChunkInput[] = [];
  for (let cy = 0; cy < 4; cy += 1) for (let cx = 0; cx < 4; cx += 1) chunks.push(mkChunk(cx, cy, []));
  const cap = Math.floor(PROP_SPRITE_BUDGET / 4);
  const planned = chunks.reduce(
    (n, c) => n + planChunkProps(c, [118, 379, 319, 121], 0x5eed).filter((it) => it.atlasCell >= 0).length, 0);
  ok(planned > cap, `前提:16 块空地的植被计划(${planned})超过上限 ${cap},否则这条什么都没量`);
  rig.api.applyGlue({ rebuild: chunks });
  const s1 = rig.api.snap();
  eq(s1.veg, cap, '单块重建路径:植被封顶在总预算的四分之一');
  ok(s1.dropped > 0, '★ 单块重建路径把被上限挡掉的植被计入「被丢」读数(不静默丢)');
  eq(s1.total, cap, '空地上只有植被 ⇒ 总数 = 植被数');
  eq(rig.sprites(), cap, '场景实数与计数口对账');
  rig.api.rebalancePropsAround(0, 0);
  const s2 = rig.api.snap();
  eq(s2.veg, cap, '重排路径:植被同样封顶');
  eq(s2.total, cap, '重排之后总数不漂');
  eq(rig.sprites(), cap, '重排之后场景实数不漂');
  ok(s2.dropped > s1.dropped, '被上限挡掉的植被计入「被丢」读数(不静默丢)');
});

/* ═══════════════════ 纯函数口径(入场裁决 / 签名 / 布局计划) ═══════════════════ */

/** 一个**是**实心建筑的 obj id(从口径函数里找,不抄数字)。 */
const BUILDING_ID = Array.from({ length: 4096 }, (_, i) => i).find((i) => isBuildingObj(i));

function mkItem(over: Partial<ObjSpriteInput>): ObjSpriteInput {
  return { kind: 'obj', id: LAMP, x: 0, y: 0, z: 0, atlasCell: cellIndexFromId(LAMP), heightPx: 20, ...over };
}

test('FND276-6 入场裁决 admitPropItem:检查顺序即契约(建筑 → 总预算 → 植被上限 → 不在图集)', () => {
  ok(BUILDING_ID !== undefined, '前提:口径里确实有实心建筑 id');
  const lim = { budget: 10, vegCap: 3 };
  const v = (it: ObjSpriteInput, total: number, veg: number): string => admitPropItem(it, total, veg, lim, isBuildingObj);
  eq(v(mkItem({}), 0, 0), 'ok', '普通物件 ⇒ ok');
  eq(v(mkItem({}), 9, 0), 'ok', '预算边界:已有 9 个、上限 10 ⇒ 还能进');
  eq(v(mkItem({}), 10, 0), 'budget', '预算边界:已有 10 个 ⇒ 挡');
  eq(v(mkItem({}), 0, 99), 'ok', '物件不受植被上限管(植被上限只管 kind=vegetation)');
  eq(v(mkItem({ atlasCell: 0 }), 0, 0), 'ok', '图集格号 0 是合法格(只有 < 0 才是「不在图集」)');
  eq(v(mkItem({ id: BUILDING_ID! }), 99, 99), 'building', '建筑最先裁决:预算早满了也是 building(不记「被丢」)');
  eq(v(mkItem({ kind: 'vegetation', id: BUILDING_ID! }), 0, 0), 'ok', '植被与建筑 id 撞号不算建筑(只有 kind=obj 才查)');
  eq(v(mkItem({ kind: 'vegetation', id: 118 }), 0, 2), 'ok', '植被边界:已有 2 株、上限 3 ⇒ 还能进');
  eq(v(mkItem({ kind: 'vegetation', id: 118 }), 0, 3), 'vegCap', '植被边界:已有 3 株 ⇒ 挡');
  eq(v(mkItem({ kind: 'vegetation', id: 118 }), 10, 3), 'budget', '总预算先于植被上限');
  eq(v(mkItem({ atlasCell: -1 }), 0, 0), 'noCell', '不在图集 ⇒ noCell');
  eq(v(mkItem({ atlasCell: -1 }), 10, 0), 'budget', '总预算先于「不在图集」');
  eq(v(mkItem({ kind: 'vegetation', id: 118, atlasCell: -1 }), 0, 3), 'vegCap', '植被上限先于「不在图集」');
});

test('FND276-7 签名 propItemsSig:决定 Sprite 长相的每个字段都进签名,顺序也进签名', () => {
  const base = mkItem({ x: 3, y: 4, z: 1 });
  eq(propItemsSig([]), '', '空批 = 空串');
  eq(propItemsSig([base]), propItemsSig([{ ...base }]), '同内容 ⇒ 同签名');
  const variants: Array<[string, Partial<ObjSpriteInput>]> = [
    ['kind', { kind: 'vegetation' }],
    ['id', { id: FIRE }],
    ['x', { x: 5 }],
    ['y', { y: 6 }],
    ['z', { z: 2 }],
    ['atlasCell', { atlasCell: cellIndexFromId(FIRE) }],
    ['heightPx', { heightPx: 33 }],
  ];
  for (const [field, over] of variants) {
    ok(propItemsSig([base]) !== propItemsSig([{ ...base, ...over }]), `改 ${field} ⇒ 签名必须变(否则这一块改了也会被当成没变而原样留着)`);
  }
  const other = mkItem({ x: 8, y: 8 });
  ok(propItemsSig([base, other]) !== propItemsSig([other, base]), '顺序不同 ⇒ 签名不同');
});

test('FND276-8 布局计划 planPropLayout:按入参顺序分配预算,满了就不再规划,丢弃计数口径与逐项裁决一致', () => {
  const lim = { budget: 3, vegCap: 99 };
  const A = mkChunk(0, 0, []);
  const B = mkChunk(1, 0, []);
  const C = mkChunk(2, 0, []);
  const called: string[] = [];
  const two = (c: ChunkInput): ObjSpriteInput[] => {
    called.push(c.key);
    return [mkItem({ x: c.cx * 16 }), mkItem({ x: c.cx * 16 + 1 })];
  };
  const layout = planPropLayout([A, B, C], two, lim, isBuildingObj);
  eq(layout.entries.map((e) => e.chunk.key), ['0,0', '1,0', '2,0'], 'entries 与入参同序同长');
  eq(layout.entries.map((e) => e.items.length), [2, 1, 0], '预算 3:A 拿 2、B 拿 1、C 拿 0');
  eq(layout.dropped, 2, '丢弃 = B 的第 2 条(逐项挡)+ C 整块(记 1)');
  eq(called, ['0,0', '1,0'], '★ 预算满了之后的块不再规划(不白花 planChunkProps 的 256 格扫描)');
  for (const e of layout.entries) eq(e.sig, propItemsSig(e.items), `${e.chunk.key} 的签名 = propItemsSig(items)`);

  /* 植被上限:植被先到先得,到顶之后只丢植被,物件照进 */
  const veg = (id: number): ObjSpriteInput => mkItem({ kind: 'vegetation', id, atlasCell: cellIndexFromId(id) });
  const lim2 = { budget: 100, vegCap: 1 };
  const L2 = planPropLayout([A], () => [veg(118), veg(379), mkItem({})], lim2, isBuildingObj);
  eq(L2.entries[0]!.items.map((i) => i.kind), ['vegetation', 'obj'], '第 2 株植被被上限挡掉,物件照进');
  eq(L2.dropped, 1, '植被被挡计 1');

  /* 建筑与不在图集的:不进、也不记「被丢」 */
  const L3 = planPropLayout([A], () => [mkItem({ id: BUILDING_ID! }), mkItem({ atlasCell: -1 })], lim2, isBuildingObj);
  eq(L3.entries[0]!.items.length, 0, '建筑 / 不在图集 ⇒ 都不进');
  eq(L3.dropped, 0, '它们不是「预算挡的」,不计丢弃(否则读数会把「没东西」说成「被挤掉」)');
});

/* ═══════════════════ 批绘制装配层 ⇄ boot.ts 单个 Sprite:逐项对拍 ═══════════════════
 *
 * 批绘制(`prop_batch.ts`)本轮**没有**接进 `boot.ts`(阻塞点见汇报:透明排序 / 材质类型 / 日夜乘色都无法在没有真浏览器的
 * 情况下证明视觉不变)。但它接线前必须先过的一道前置判据就是这条:同一批立牌用批绘制算出来的位置 / 缩放 / 图集格,
 * 与 `boot.ts` 里一个个 `THREE.Sprite` 的数学**逐项相等**。期望值按 `boot.ts` 的 Sprite 口径从输入项**独立**算出
 * (不读批计划的 offsets),所以读错批内偏移这类缺陷在这里一定现形(190 的位置判据只用单实例,批内偏移恒为 0,看不出)。 */

test('FND276-10 批绘制与 boot.ts 的单个 Sprite 逐项对拍:多实例 / 多高度 / 多图集格,位置、缩放、图集格逐项相等', () => {
  const vegM = bootSrc.match(/const VEG_HEIGHT_WORLD = ([0-9.]+);/);
  ok(vegM !== null, '前提:boot.ts 里有 VEG_HEIGHT_WORLD');
  const vegH = Number(vegM![1]);
  ok(bootSrc.includes('sp.scale.set(h * 0.92, h, 1);'), '前提:boot.ts 的 Sprite 缩放口径是 (h × 0.92, h)');
  ok(bootSrc.includes('sp.position.set(it.x + 0.5, it.y + 0.5, it.z);'), '前提:boot.ts 的 Sprite 落点是 (格心 x, 格心 y, 地面 z)');

  const veg = (x: number, y: number, z: number): ObjSpriteInput =>
    mkItem({ kind: 'vegetation', id: 118, atlasCell: cellIndexFromId(118), x, y, z, heightPx: 20 });
  const fire = (x: number, y: number, z: number, heightPx: number): ObjSpriteInput =>
    mkItem({ id: FIRE, atlasCell: cellIndexFromId(FIRE), x, y, z, heightPx });
  const items: ObjSpriteInput[] = [
    mkItem({ x: 3, y: 5, z: 1, heightPx: 20 }),
    mkItem({ x: 10, y: 2, z: 0, heightPx: 33 }),
    mkItem({ x: 7, y: 9, z: 2, heightPx: 41 }),
    mkItem({ x: 21, y: 14, z: 1, heightPx: 27 }),
    fire(4, 12, 0, 24),
    fire(18, 3, 2, 36),
    veg(30, 31, 1),
    veg(40, 8, 0),
  ];
  const cells = [...new Set(items.map((i) => i.atlasCell))].sort((a, b) => a - b);
  eq(cells.length, 3, '前提:三种图集格(路灯 / 篝火 / 植被),否则「按格分批」没被量到');

  interface Pose { x: number; y: number; z: number; w: number; h: number }
  const byXY = (a: { x: number; y: number }, b: { x: number; y: number }): number => a.x - b.x || a.y - b.y;
  /** boot.ts 里一个 Sprite 的落点与尺寸(口径逐行照抄 `placePropSprite`;锚点抬升按 `Sprite.center` 的含义算) */
  const spritePose = (it: ObjSpriteInput): Pose => {
    const h = it.kind === 'vegetation' ? vegH : (it.heightPx / ATLAS_PX_PER_CELL) * SPRITE_CELL_WORLD;
    return { x: it.x + 0.5, y: it.y + 0.5, z: it.z + (0.5 - SPRITE_CENTER_Y) * h, w: h * 0.92, h };
  };

  const batches = planPropBatches(items);
  eq(batches.length, 3, '三种图集格 ⇒ 三批(同格合并)');
  const asked: number[] = [];
  const meshes = buildPropInstanced(batches, (cell: number) => {
    asked.push(cell);
    return new THREE.MeshBasicMaterial();
  }, { faceDirection: { x: 0, y: 1, z: 0 } }) as Array<{
    name: string;
    count: number;
    instanceMatrix: { array: Float32Array };
  }>;
  eq(meshes.length, 3, '三批 ⇒ 三个 mesh(= 三次 draw call)');
  eq([...asked].sort((a, b) => a - b), cells, '每批按自己的图集格取一次材质(图集格逐项相等)');

  for (const cell of cells) {
    const want = items.filter((i) => i.atlasCell === cell).map(spritePose).sort(byXY);
    const mesh = meshes.find((m: { name: string }) => m.name === `${PROP_INSTANCED_NAME_PREFIX}${cell}`);
    ok(mesh !== undefined, `图集格 ${cell} 有对应的批 mesh`);
    eq(mesh!.count, want.length, `图集格 ${cell}:实例数 = 该格的立牌数(不丢不多)`);
    const arr = mesh!.instanceMatrix.array;
    const got: Pose[] = [];
    for (let i = 0; i < mesh!.count; i += 1) {
      const o = i * 16;
      /* 视线取 (0,1,0) ⇒「屏幕上」= 世界 +Z、屏幕右 = 世界 −X(推导见 WS-FND-190 判据 12):
         列 0 的 x 分量 = −宽,列 1 的 z 分量(下标 6)= 高,平移在 12..14。 */
      got.push({ x: arr[o + 12]!, y: arr[o + 13]!, z: arr[o + 14]!, w: Math.abs(arr[o]!), h: arr[o + 6]! });
    }
    got.sort(byXY);
    for (let i = 0; i < want.length; i += 1) {
      const w = want[i]!;
      const g = got[i]!;
      const tag = `图集格 ${cell} 第 ${i} 个(世界 ${w.x},${w.y})`;
      near(g.x, w.x, 1e-4, `${tag}:x 与 Sprite 落点相等`);
      near(g.y, w.y, 1e-4, `${tag}:y 与 Sprite 落点相等`);
      near(g.z, w.z, 1e-4, `${tag}:z = 地面高 + 锚点抬升,与 Sprite 相等`);
      near(g.w, w.w, 1e-4, `${tag}:宽 = 高 × 0.92`);
      near(g.h, w.h, 1e-4, `${tag}:高与 Sprite 相等`);
    }
  }
});

/* ═══════════════════ boot.ts 接线(源码钉) ═══════════════════ */

/** 剥注释(与 WS-FND-188 同一手法):不剥的话「把代码注释掉」也能让判据命中 ⇒ 没有牙。 */
function stripComments(src: string): string {
  let out = '';
  let i = 0;
  let inLine = false;
  let inBlock = false;
  let quote = '';
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (inLine) {
      if (c === '\n') { inLine = false; out += c; }
      i += 1;
      continue;
    }
    if (inBlock) {
      if (c === '*' && n === '/') { inBlock = false; i += 2; continue; }
      if (c === '\n') out += c;
      i += 1;
      continue;
    }
    if (quote !== '') {
      out += c;
      if (c === '\\') { out += src[i + 1] ?? ''; i += 2; continue; }
      if (c === quote) quote = '';
      i += 1;
      continue;
    }
    if (c === '/' && n === '/') { inLine = true; i += 2; continue; }
    if (c === '/' && n === '*') { inBlock = true; i += 2; continue; }
    if (c === '"' || c === '\'' || c === '`') { quote = c; out += c; i += 1; continue; }
    out += c;
    i += 1;
  }
  return out;
}

test('FND276-9 boot.ts 接线:重排走布局计划 + 签名对账(不再全摘),入场裁决只有 admitPropItem 一份口径,签名表与立牌表同生同灭', () => {
  const code = stripComments(bootSrc);
  const at = code.indexOf('const rebalancePropsAround = (');
  ok(at > 0, '前提:存在 rebalancePropsAround');
  const end = code.indexOf('for (const chunk of chunks) addPropsForChunk(chunk);', at);
  ok(end > at, '前提:能找到重排函数的收尾');
  const rebalance = code.slice(at, end);
  ok(rebalance.includes('planPropLayout('), '★ 预算布局由纯函数算');
  ok(rebalance.includes('propSigByChunk.get(e.chunk.key)'), '★ 与屏幕上那批的签名对账');
  ok(rebalance.includes('=== e.sig'), '★ 签名相同就原样留着');
  ok(!rebalance.includes('removePropsForChunk(c.key)'), '★ 不许再「全摘」(改前就是这一行把没变的块也拆了)');

  const rmAt = code.indexOf('const removePropsForChunk = (key: string)');
  ok(rmAt > 0, '前提:存在 removePropsForChunk');
  ok(code.slice(rmAt, rmAt + 400).includes('propSigByChunk.delete(key)'),
    '★ 摘块同步删签名(漏删 ⇒ 下次对账误判「这块还有立牌」而不重建,画面上就是一块空地)');

  const buildAt = code.indexOf('const buildPropsOf = (chunk: ChunkInput)');
  ok(buildAt > 0, '前提:存在 buildPropsOf');
  const build = code.slice(buildAt, buildAt + 1500);
  ok(build.includes('admitPropItem('), '★ 单块重建也走共用的入场裁决');
  ok(build.includes('propItemsSig('), '★ 单块重建记下签名');
  ok(build.includes('removePropsForChunk(chunk.key)'),
    '★ 单块重建自己先摘后建(不依赖调用方先摘:图集就绪后的补建与首帧登记都直接走它,漏了就叠成两份立牌)');

  ok(!code.includes('propSpriteTotal >= SPRITE_BUDGET'), '★ boot.ts 里不许再有第二份「总预算」判断(口径只在 admitPropItem 一处)');
  ok(!code.includes('propVegTotal >= VEG_SPRITE_CAP'), '★ 也不许再有第二份「植被上限」判断');
  ok(code.includes('budget: SPRITE_BUDGET, vegCap: VEG_SPRITE_CAP'), '裁决口径取自装配层那两个常量(不写第二份数)');
  ok(code.includes('propSigByChunk.clear()'), 'dispose() 里签名表一并清空');

  const imp = code.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/stage\/obj_sprites\.ts';/);
  ok(imp !== null, '前提:boot.ts 从 stage/obj_sprites.ts 引了东西');
  for (const name of ['admitPropItem', 'planPropLayout', 'propItemsSig']) {
    ok(new RegExp(`\\b${name}\\b`).test(imp![1]!),
      `boot.ts 必须引入 ${name}(没引 ⇒ 重排第一次执行就 ReferenceError;上面的立牌段是用注入的依赖跑的,看不见 import)`);
  }
  ok(code.includes('rebalancePropsAround(fcx, fcy);'), '★ 主循环仍在调用重排(漏了它,预算永远不会跟着玩家走)');
  ok(code.includes('propRebalanceAtMs >= 500'), '★ 重排仍然 500ms 节流(每帧重排会让 planChunkProps 每帧把块扫一遍)');
});

report('WS-FND-276');
