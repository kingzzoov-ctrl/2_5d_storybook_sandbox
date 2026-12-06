/**
 * WS-FND-471 / 立牌批层接进 `three/boot.ts` 生产路径:登记、增量、回落、探针、读数、文本钉
 *
 * ## 这份套件要抓的缺陷
 *
 * `createPropBatchLayer`(WS-FND-470)只是个装配器;不接进 `boot.ts`,世界里的立牌仍是「一个 Sprite 一个
 * draw call」。接线有五处会**不报错地**坏:
 *
 * ```text
 * 1 启用后封顶口径没换(仍按 600 条)/ 批层在线时还在建 Sprite(同一件东西画两遍)
 * 2 块下行 / 预算重排把没变的图集格也重建(与 WS-FND-276「只动变了的块」倒退)
 * 3 批模式下 propSpriteTotal / propVegTotal 没跟着增减(预算越用越歪)
 * 4 批层建不起来 / 材质编译失败却静默黑屏(没有回落、没有读数)
 * 5 夜里批里的树不变暗(批材质不在 propMaterials 里,applyDayNight 够不着)
 * ```
 *
 * ## 判据怎么跑(不是读源码就算数)
 *
 * 与 WS-FND-276 同一手法:从真 `boot.ts` 摘出**立牌段**、**批层接线块**、**图集回调体**与块挂接几行,
 * `ts.transpileModule` 去类型后注入固定依赖,配**真 THREE 场景**执行。摘不到锚点 ⇒ 抛错 ⇒ 判据红。
 * 这里没有 GL 上下文:draw call / 像素 / GL 纹理上传份数读不到,只读场景对象与层的字段。
 *
 * 运行:`node tests/WS-FND-471-prop-batch-wiring.test.ts`
 */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
// @ts-expect-error three 没有类型声明文件(与 276 / prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { test, eq, ok, report } from '../shared/testing/harness.ts';
import { packTile } from '../shared/types/tile.ts';

import { PROP_SPRITE_BUDGET, planChunkProps, planPropApply } from '../client/src/three/boot.ts';
import {
  ATLAS_PX_PER_CELL,
  SPRITE_CELL_WORLD,
  SPRITE_CENTER_X,
  SPRITE_CENTER_Y,
  offsetRepeatOfCell,
} from '../client/src/stage/assembly_math.ts';
import { isBuildingObj } from '../client/src/stage/building_boxes.ts';
import {
  PROP_INSTANCE_BUDGET,
  PROP_VEG_HEIGHT_WORLD,
  admitPropItem,
  planPropBatches,
  planPropLayout,
  propItemsSig,
  type ObjSpriteInput,
} from '../client/src/stage/obj_sprites.ts';
import { type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import * as PB from '../client/src/three/prop_batch.ts';

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');

/* ═══════════════════ 摘段与编译 ═══════════════════ */

const SEG_HEAD = '  const propMaterials = new Map<number, THREE.SpriteMaterial>();';
const SEG_TAIL = '  /* 首帧:按**设计图占位**登记';
const BLOCK_HEAD = '  /* ══════════ ★ WS-FND-471:立牌批层接线块';
const BLOCK_TAIL = '  /* ══════════ ★ WS-FND-471 批层接线块结束 ══════════ */';
const CB_HEAD = '  void loadAtlasImage().then((img) => {\n';

/** 摘出 `head` 起、到 `tail` 前的那一段源码;锚点缺失 ⇒ 抛错(判据红,不是恒绿)。 */
function sliceBetween(head: string, tail: string, from = 0): string {
  const a = bootSrc.indexOf(head, from);
  if (a < 0) throw new Error(`boot.ts 里找不到锚点:${head}`);
  const b = bootSrc.indexOf(tail, a);
  if (b < 0) throw new Error(`boot.ts 里找不到收尾锚点:${tail}`);
  return bootSrc.slice(a, b);
}

function compileRig(): string {
  const seg = sliceBetween(SEG_HEAD, SEG_TAIL);
  const block = sliceBetween(BLOCK_HEAD, BLOCK_TAIL);
  const c0 = bootSrc.indexOf(CB_HEAD, bootSrc.indexOf(BLOCK_TAIL));
  if (c0 < 0) throw new Error('boot.ts 里找不到图集回调锚点');
  const c1 = bootSrc.indexOf('    refreshBossSprites();', c0);
  if (c1 < 0) throw new Error('boot.ts 里找不到图集回调收尾锚点');
  const atlasBody = bootSrc.slice(c0 + CB_HEAD.length, c1);
  const g0 = bootSrc.indexOf('const propPlan = planPropApply(');
  if (g0 < 0) throw new Error('boot.ts 里找不到挂接锚点');
  const g1 = bootSrc.indexOf('propFocusDirty = true;', g0);
  if (g1 < 0) throw new Error('boot.ts 里找不到挂接收尾锚点');
  const glue = bootSrc.slice(g0, bootSrc.indexOf('\n', g1));
  const source = `
function __f(THREE: any, scene: any, renderer: any, deps: any) {
  const { offsetRepeatOfCell, ATLAS_PX_PER_CELL, SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
    isBuildingObj, planChunkProps, planPropApply, PROP_SPRITE_BUDGET, admitPropItem, planPropLayout, propItemsSig,
    createPropBatchLayer, PROP_INSTANCE_BUDGET } = deps;
  let terrainFromServer = false;
${seg}
${block}
  const applyGlue = (plan: { rebuild: any[] }): void => {
${glue}
  };
  const onAtlas = (img: any): void => {
${atlasBody}
  };
  return {
    applyGlue, removePropsForChunk, rebalancePropsAround, onAtlas,
    setServer(v: boolean) { terrainFromServer = v; },
    step: stepPropBatch, probe: probePropBatch, readout: propBatchReadout,
    layer: () => propLayer, limits: () => PROP_ADMIT_LIMITS,
    clearFocusDirty: () => { propFocusDirty = false; },
    snap: () => ({
      total: propSpriteTotal, veg: propVegTotal, removed: propRemovedChunks,
      built: propsByChunk.size, focusDirty: propFocusDirty,
    }),
  };
}
`;
  return ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
}

interface Rig {
  api: any;
  scene: any;
  /** 假渲染器:`properties.get` 由用例改写,用来造「程序链接失败」 */
  renderer: { properties: { get: (m: unknown) => unknown } };
  sprites(): number;
  meshes(): any[];
}

type Create = (o: any) => any;

/** 造一套「场景 + 立牌段 + 批层接线块」并走一遍真的图集回调体。 */
function makeRig(opts: { server?: boolean; create?: Create; budget?: number } = {}): Rig {
  const js = compileRig();
  const scene = new THREE.Scene();
  const renderer = { properties: { get: (_m: unknown): unknown => undefined } };
  const factory = new Function(`${js}\nreturn __f;`)() as (t: unknown, s: unknown, r: unknown, d: unknown) => any;
  const create: Create = opts.create ?? ((o) => (PB as any).createPropBatchLayer(o));
  const api = factory(THREE, scene, renderer, {
    offsetRepeatOfCell, ATLAS_PX_PER_CELL, SPRITE_CELL_WORLD, SPRITE_CENTER_X, SPRITE_CENTER_Y,
    isBuildingObj, planChunkProps, planPropApply, PROP_SPRITE_BUDGET, admitPropItem, planPropLayout, propItemsSig,
    createPropBatchLayer: create, PROP_INSTANCE_BUDGET: opts.budget ?? PROP_INSTANCE_BUDGET,
  });
  api.setServer(opts.server ?? true);
  api.onAtlas({ width: 1280, height: 1152 });
  return {
    api,
    scene,
    renderer,
    sprites: () => scene.children.filter((o: any) => o.isSprite === true).length,
    meshes: () => scene.children.filter((o: any) => o.isInstancedMesh === true),
  };
}

/* ═══════════════════ 造块 ═══════════════════ */

type Obj = [id: number, lx: number, ly: number];
function mkChunk(cx: number, cy: number, objs: readonly Obj[]): ChunkInput {
  const tiles = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) tiles[i] = packTile({ elev: 1, base: 1, floor: 1, wire: 0, obj: 0, meta: 0 });
  for (const [id, lx, ly] of objs) tiles[ly * 16 + lx] = packTile({ elev: 1, base: 1, floor: 1, wire: 0, obj: id, meta: 0 });
  return { key: `${cx},${cy}`, cx, cy, tiles };
}
const LAMP = 522;
const FIRE = 501;
const CHEST = 513;
const BENCH = 502;
const A = (): ChunkInput => mkChunk(0, 0, [[LAMP, 1, 1], [LAMP, 2, 1], [FIRE, 3, 3]]);
const B = (): ChunkInput => mkChunk(1, 0, [[FIRE, 1, 1], [CHEST, 2, 2]]);
const C = (): ChunkInput => mkChunk(0, 1, [[LAMP, 5, 5], [CHEST, 6, 6]]);
const D = (): ChunkInput => mkChunk(1, 1, [[BENCH, 1, 1]]);
const VEG_IDS = [118, 379, 319, 121];

/** 批模式下**应当**被登记的立牌(与装配层同一个入场裁决,口径取实例封顶)。 */
function expected(chunks: readonly ChunkInput[], server: boolean): ObjSpriteInput[] {
  const lim = { budget: PROP_INSTANCE_BUDGET, vegCap: Math.floor(PROP_INSTANCE_BUDGET / 4) };
  return chunks
    .flatMap((c) => planChunkProps(c, server ? [] : VEG_IDS, 0x5eed))
    .filter((it) => admitPropItem(it, 0, 0, lim, isBuildingObj) === 'ok');
}

/** 层的 makeMaterial 一律抛错:造「材质建不起来」。 */
const brokenMaterial: Create = (o) =>
  (PB as any).createPropBatchLayer({ ...o, makeMaterial: () => { throw new Error('材质编译失败(测试注入)'); } });
const throwingCreate: Create = () => { throw new Error('建层失败(测试注入)'); };

/* ═══════════════════ 判据 ═══════════════════ */

test('FND471-1 启用:封顶口径换成实例总数;批层在线期间不建 Sprite;flush 后一格一个批 mesh', () => {
  const rig = makeRig();
  ok(rig.api.layer() !== null, '★ 图集回调之后批层在线');
  eq(rig.api.limits().budget, PROP_INSTANCE_BUDGET, '★ 入场裁决的总封顶 == 实例封顶(不再是 600 条)');
  eq(rig.api.limits().vegCap, Math.floor(PROP_INSTANCE_BUDGET / 4), '植被上限随之取四分之一');
  eq(PROP_SPRITE_BUDGET, 600, 'PROP_SPRITE_BUDGET 仍是 600(Sprite 路径 / 回落后的封顶,WS-FND-188 钉着)');

  const chunks = [A(), B(), C()];
  rig.api.applyGlue({ rebuild: chunks });
  const items = expected(chunks, true);
  const planned = planPropBatches(items);
  eq(planned.length, 3, '前提:三种图集格(路灯 / 篝火 / 储物箱)');
  eq(rig.sprites(), 0, '★ 批层在线 ⇒ 场景里一个 Sprite 都没有(同一件东西不画两遍)');
  eq(rig.api.snap().built, 0, '★ propsByChunk 恒空(批层在线期间的构造不变量)');
  eq(rig.scene.children.length, 0, '登记不碰场景:flush 之前场景是空的');
  eq(rig.api.snap().total, items.length, '计数口径:propSpriteTotal == 登记的立牌条数');

  rig.api.step();
  eq(rig.meshes().length, planned.length, '★ 批 mesh 数 == 真 planPropBatches 的批数(draw call 近似)');
  eq(rig.scene.children.length, planned.length, '场景里除批 mesh 没有别的东西');
  eq(rig.meshes().reduce((n: number, m: any) => n + m.count, 0), items.length, 'Σ 实例数 == 立牌条数');
  const r = rig.api.readout();
  eq(r.propBatchActive, true, '读数:propBatchActive');
  eq(r.propBatchFallback, '', '读数:没回落过');
  eq(r.propBatchMeshCount, planned.length, '读数:批数');
  eq(r.propBatchInstanceCount, items.length, '读数:实例数');
  eq(r.propBatchBudget, PROP_INSTANCE_BUDGET, '读数:实例封顶');
});

test('FND471-2 批路径与 Sprite 路径的计数对账:同一份块(含植被)摆出的条数与植被数逐项相等', () => {
  const chunks = [A(), B(), C()];
  const batch = makeRig({ server: false });
  const sprite = makeRig({ server: false, create: throwingCreate });
  batch.api.applyGlue({ rebuild: chunks });
  sprite.api.applyGlue({ rebuild: chunks });
  const want = expected(chunks, false);
  const wantVeg = want.filter((i) => i.kind === 'vegetation').length;
  ok(wantVeg > 0, '前提:设计图占位阶段撒了装饰植被,否则植被计数没被量到');
  eq(batch.api.snap().total, want.length, '批路径:总数 == 应登记条数');
  eq(sprite.api.snap().total, want.length, 'Sprite 路径:总数 == 应登记条数');
  eq(batch.api.snap().veg, wantVeg, '批路径:植被数');
  eq(sprite.api.snap().veg, wantVeg, 'Sprite 路径:植被数');
  eq(sprite.sprites(), want.length, 'Sprite 路径:场景里 Sprite 数 == 总数');
  batch.api.step();
  eq(batch.meshes().reduce((n: number, m: any) => n + m.count, 0), want.length, '批路径:Σ 实例数 == 同一个总数');
});

test('FND471-3 块下行增量(与 FND276 同口径):内容没变的块 / 格一个都不重建,只动变了的图集格', () => {
  const rig = makeRig();
  rig.api.applyGlue({ rebuild: [A(), B(), C()] });
  rig.api.step();
  const layer = rig.api.layer();
  const by = (name: string): any => rig.meshes().find((m: any) => m.name === name);
  const cellOf = (id: number): number => planChunkProps(mkChunk(0, 0, [[id, 1, 1]]), [], 0)[0]!.atlasCell;
  const nm = (id: number): string => `${PB.PROP_INSTANCED_NAME_PREFIX}${cellOf(id)}`;
  const before = { lamp: by(nm(LAMP)), fire: by(nm(FIRE)), chest: by(nm(CHEST)) };
  ok(before.lamp && before.fire && before.chest, '前提:三格都有 mesh');
  const r0 = layer.stats().rebuilds;
  const f0 = layer.stats().flushes;

  rig.api.applyGlue({ rebuild: [A()] });   /* 同块重发:先摘后建,内容没变 */
  rig.api.step();
  eq(layer.stats().rebuilds, r0, '★ 同块重发且内容没变 ⇒ 一个格都不重建');
  ok(by(nm(LAMP)) === before.lamp && by(nm(FIRE)) === before.fire && by(nm(CHEST)) === before.chest, '★ 三个 mesh 仍是原对象');
  /* 「先摘后建」会把 A 涉及的图集格标脏 ⇒ 这一步 flush 做了一次内容比对(比对结果:一个都没变,0 重建)。
     基准必须取在这之后,否则下面「重排不该让 flush 再做事」会把重发这一步的那次比对算进去。 */
  const f1 = layer.stats().flushes;
  eq(f1 - f0, 1, '同块重发那一步 flush 只做了 1 次判定(比对后 0 重建)');

  rig.api.rebalancePropsAround(0, 0);      /* 预算重排:签名都没变 */
  rig.api.step();
  eq(layer.stats().rebuilds, r0, '★ 重排没有任何块变 ⇒ 一个格都不重建');
  eq(layer.stats().flushes, f1, '且 flush 都没做事(没脏)');

  rig.api.applyGlue({ rebuild: [mkChunk(1, 0, [[CHEST, 2, 2]])] });   /* B 去掉篝火,储物箱原样 */
  rig.api.step();
  eq(layer.stats().rebuilds - r0, 1, '★ 只有篝火那一格变了 ⇒ 只重建 1 格');
  ok(by(nm(LAMP)) === before.lamp, '路灯 mesh 原对象');
  ok(by(nm(CHEST)) === before.chest, '储物箱 mesh 原对象(B 里它没变)');
  ok(by(nm(FIRE)) !== before.fire && by(nm(FIRE)) !== undefined, '篝火格换了新 mesh(A 里还剩一个篝火)');
  eq(by(nm(FIRE)).count, 1, '新篝火 mesh 只剩 A 里那 1 个实例');
  eq(before.fire.parent, null, '旧篝火 mesh 已从场景摘下');
});

test('FND471-4 计数对账:逐块摘除后 propSpriteTotal / propVegTotal / 批 mesh 全部归零,propRemovedChunks 递增', () => {
  const rig = makeRig({ server: false });
  const chunks = [A(), B(), C()];
  rig.api.applyGlue({ rebuild: chunks });
  rig.api.step();
  const want = expected(chunks, false);
  eq(rig.api.snap().total, want.length, '前提:总数');
  let gone = 0;
  for (const c of chunks) {
    const n = rig.api.removePropsForChunk(c.key);
    ok(n > 0, `摘 ${c.key} 返回 > 0`);
    gone += n;
  }
  eq(gone, want.length, '各块返回条数之和 == 总数');
  const s = rig.api.snap();
  eq(s.total, 0, '★ 立牌总数归零');
  eq(s.veg, 0, '★ 植被数归零');
  eq(s.removed, 3, 'propRemovedChunks 逐块递增');
  eq(rig.api.removePropsForChunk('9,9'), 0, '摘不存在的块 ⇒ 0,且不抛');
  eq(rig.api.removePropsForChunk(chunks[0]!.key), 0, '重复摘 ⇒ 0');
  rig.api.step();
  eq(rig.scene.children.length, 0, '★ 场景里一个批 mesh 都不剩');
  eq(rig.api.layer().stats().instanceCount, 0, '层内实例数归零');
});

test('FND471-5 回落一:建层抛错 ⇒ 不静默黑屏:口径回 600 / 150,走 Sprite 路径,读数写明原因', () => {
  const rig = makeRig({ create: throwingCreate });
  eq(rig.api.layer(), null, '层没建起来');
  const r = rig.api.readout();
  eq(r.propBatchActive, false, '读数:未启用');
  eq(r.propBatchFallback, 'create-failed', '★ 读数:原因 create-failed');
  eq(rig.api.limits().budget, PROP_SPRITE_BUDGET, '封顶口径仍是 600');
  eq(rig.api.limits().vegCap, Math.floor(PROP_SPRITE_BUDGET / 4), '植被上限仍是 150');
  const chunks = [A(), B(), C()];
  rig.api.applyGlue({ rebuild: chunks });
  const n = expected(chunks, true).length;
  eq(rig.sprites(), n, '★ 走 Sprite 路径:每条一个 Sprite');
  eq(rig.meshes().length, 0, '没有批 mesh');
  rig.api.step();
  rig.api.probe();
  eq(rig.sprites(), n, 'step / probe 在没有批层时是空操作,不抛');
});

test('FND471-6 回落二:层自报失败(材质建不起来)⇒ 摘层、口径回 600、已登记的块重建成 Sprite、计数不翻倍', () => {
  const rig = makeRig({ create: brokenMaterial });
  ok(rig.api.layer() !== null, '前提:层建起来了(失败发生在 flush 里)');
  const chunks = [A(), B(), C()];
  rig.api.applyGlue({ rebuild: chunks });
  const n = expected(chunks, true).length;
  eq(rig.api.snap().total, n, '前提:批模式下登记了 n 条');
  /* 焦点脏标志初值就是 true,不先清掉的话下面「回落后焦点置脏」恒真(B19 变异「回落不置焦点脏」会存活);先清成 false,回落必须自己把它置回 true。 */
  rig.api.clearFocusDirty();
  eq(rig.api.snap().focusDirty, false, '前提:回落之前焦点脏标志已清掉(否则下面的置脏断言是空断言)');
  rig.api.step();
  eq(rig.api.layer(), null, '★ 回落:层已摘');
  ok(String(rig.api.readout().propBatchFallback).startsWith('material-failed:'), '★ 读数:原因 material-failed:<格>');
  eq(rig.api.limits().budget, PROP_SPRITE_BUDGET, '口径改回 600');
  eq(rig.api.limits().vegCap, Math.floor(PROP_SPRITE_BUDGET / 4), '植被上限改回 150');
  eq(rig.meshes().length, 0, '场景里没有批 mesh');
  eq(rig.sprites(), n, '★ 已登记的块全部重建成 Sprite');
  eq(rig.api.snap().total, n, '★ 计数是 n 而不是 2n(批模式的计数已清零重数)');
  eq(rig.api.snap().focusDirty, true, '焦点置脏:下一轮预算重排按 Sprite 口径对账');
  eq(rig.api.readout().propBatchInstanceCount, n, '读数:批层最后一份读数仍在(它曾登记 n 条)');
  rig.api.rebalancePropsAround(0, 0);
  eq(rig.sprites(), n, '回落后重排:签名对得上,不重复建');
});

test('FND471-7 回落三:渲染后程序诊断 —— 没画过 ⇒ 继续等;链接成功 ⇒ 不回落;链接失败 ⇒ 回落并摘掉已建的批 mesh', () => {
  const rig = makeRig();
  rig.api.applyGlue({ rebuild: [A(), B(), C()] });
  rig.api.step();
  const layer = rig.api.layer();
  eq(layer.probePending(), true, '前提:三份新批材质还没被渲染器编译');
  rig.api.probe();   /* get 返回 undefined:这一帧没画过 */
  eq(layer.probePending(), true, '★ 没有 currentProgram ⇒ 留到下一帧再查');
  eq(rig.api.readout().propBatchFallback, '', '不回落');
  rig.renderer.properties.get = () => ({ currentProgram: { diagnostics: { runnable: true } } });
  rig.api.probe();
  eq(layer.probePending(), false, '链接成功 ⇒ 待查清空');
  eq(rig.api.readout().propBatchFallback, '', '★ 链接成功不回落');

  rig.api.applyGlue({ rebuild: [D()] });   /* 新图集格 ⇒ 新材质 ⇒ 新的待查 */
  rig.api.step();
  eq(layer.probePending(), true, '新格的材质进入待查');
  const old = [...rig.meshes()];
  eq(old.length, 4, '前提:四格四个批 mesh');
  rig.renderer.properties.get = () => ({ currentProgram: { diagnostics: { runnable: false } } });
  rig.api.probe();
  ok(String(rig.api.readout().propBatchFallback).startsWith('program-failed:'), '★ 链接失败 ⇒ 回落,原因 program-failed:<材质名>');
  eq(rig.api.layer(), null, '层已摘');
  eq(rig.meshes().length, 0, '★ 已建的批 mesh 全部摘下(不留一屏白板)');
  ok(old.every((m: any) => m.parent === null), '旧 mesh 的 parent 都为 null');
  eq(rig.sprites(), expected([A(), B(), C(), D()], true).length, '★ 四块全部以 Sprite 画出来');
});

test('FND471-8 boot.ts 接线文本钉(去注释后判):夜间乘色另接、flush / 探针 / 销毁 / 读数的位置与次数', () => {
  const code = stripComments(bootSrc);
  const count = (s: string): number => code.split(s).length - 1;

  /* 昼夜:原两句不动(188 / 215 钉着),批层乘色另起一句,且在同一个 applyDayNight 里 */
  const day = code.slice(code.indexOf('const applyDayNight = (): void => {'), code.indexOf('const beginSpriteFx'));
  const iOld = day.indexOf('for (const m of propMaterials.values()) m.color.copy(propTint);');
  const iNew = day.indexOf('propLayer?.setTint(propTint);');
  ok(iOld > 0, '原句仍在');
  ok(iNew > iOld, '★ 批材质乘色接在 applyDayNight 里原句之后(夜里批里的树才会变暗)');
  eq(count('propLayer?.setTint(propTint);'), 1, '只一处');

  /* 每帧 flush:重排块之后、房顶推进之前,不插进 214 钉的四句之间 */
  const iReb = code.indexOf('rebalancePropsAround(fcx, fcy);');
  const iStep = code.indexOf('stepPropBatch();');
  const iRoof = code.indexOf('houseRoofFader.step(');
  ok(iReb > 0 && iStep > iReb && iRoof > iStep, '★ stepPropBatch() 在重排之后、houseRoofFader.step 之前');
  eq(count('stepPropBatch();'), 1, '每帧只 flush 一次');
  ok(/endSpriteFx\(\);\s*syncTerrainCamera\(mat, camera\);\s*updateNameplates\(\);\s*renderer\.render\(scene, camera\);/.test(code),
    '214 钉的「收尾 → 地形相机 → 名牌 → 渲染」四句仍紧挨');
  const iRender = code.indexOf('renderer.render(scene, camera);');
  const iProbe = code.indexOf('probePropBatch();');
  ok(iProbe > iRender, '★ 探针在 renderer.render 之后(three 第一次画才编译链接)');
  eq(count('probePropBatch();'), 1, '探针每帧只调一次');

  /* 图集回调:先装层、后置 ready */
  const cb = code.slice(code.indexOf('void loadAtlasImage().then((img) => {\n    if (img === null) return;\n    propAtlasImg = img;'));
  const iInst = cb.indexOf('installPropBatch(img);');
  const iReady = cb.indexOf('propAtlasReady = true;');
  ok(iInst > 0 && iReady > iInst, '★ installPropBatch(img) 先于 propAtlasReady = true(此前 buildPropsOf 是空操作 ⇒ 不会先建出 Sprite)');
  eq(count('installPropBatch(img);'), 1, '只一处安装');

  /* 销毁 */
  const iSweep = code.indexOf('for (const list of propsByChunk.values()) for (const sp of list) scene.remove(sp);');
  const iDisp = code.indexOf('propLayer?.dispose();');
  const iMat = code.indexOf('for (const m of propMaterials.values()) {');
  ok(iSweep > 0 && iDisp > iSweep && iMat > iDisp, '★ dispose():批层在摘 Sprite 之后、释放 propMaterials 之前释放');
  eq(count('propLayer?.dispose();'), 1, '批层只释放一次');

  /* 读数 */
  ok(code.includes('propBudget: PROP_ADMIT_LIMITS.budget,'), '★ propBudget 读当前生效的口径');
  ok(!code.includes('propBudget: SPRITE_BUDGET,'), '不再恒读 600');
  ok(code.includes('...propBatchReadout(),'), '批层读数并进 summary()');
  const s = code.indexOf('summary: () => ({');
  ok(s > 0 && code.indexOf('npcTalkLine', s) - s < 9000, 'WS-FND-188 的 9000 字符窗口仍装得下 npcTalkLine');
  const readout = code.slice(code.indexOf('const propBatchReadout = ('), code.indexOf('/* ══════════ ★ WS-FND-471 批层接线块结束'));
  for (const f of ['propBatchActive', 'propBatchFallback', 'propBatchMeshCount', 'propBatchInstanceCount', 'propBatchRebuilds',
    'propBatchOverCap', 'propBatchBudget']) ok(readout.includes(f), `读数字段 ${f}`);

  /* 引入 + 口径 */
  ok(/import\s*\{[^}]*\bcreatePropBatchLayer\b[^}]*\}\s*from\s*'\.\/prop_batch\.ts';/.test(code), 'boot.ts 引入 createPropBatchLayer');
  const imp = code.match(/import\s*\{([^}]*)\}\s*from\s*'\.\.\/stage\/obj_sprites\.ts';/);
  ok(imp !== null && /\bPROP_INSTANCE_BUDGET\b/.test(imp[1]!), 'boot.ts 引入 PROP_INSTANCE_BUDGET');
  const veg = code.match(/const VEG_HEIGHT_WORLD = ([0-9.]+);/);
  ok(veg !== null, '前提:boot.ts 里有 VEG_HEIGHT_WORLD');
  eq(Number(veg![1]), PROP_VEG_HEIGHT_WORLD, '★ boot.ts 的 VEG_HEIGHT_WORLD == obj_sprites 的 PROP_VEG_HEIGHT_WORLD(两份同值常量,漂了不报错)');
});

/** 一个物件 id 在图集里的格号(走真 planChunkProps,不手抄)。 */
const cellOfId = (id: number): number => planChunkProps(mkChunk(0, 0, [[id, 1, 1]]), [], 0)[0]!.atlasCell;
/** 远离 A 的一块(与 A / B 的物件种类刻意不同:窗口平移前后每个图集格的实例数不一样,读得出谁在谁不在)。 */
const E = (): ChunkInput => mkChunk(5, 0, [[CHEST, 1, 1], [CHEST, 2, 1], [BENCH, 3, 3]]);

test('FND471-9 预算窗口平移:重排先摘全部变了的块、后登记 ⇒ 批层实例数从不超过封顶 ⇒ 不误回落,结果 == 窗口内应有的立牌', () => {
  const CAP = 5;
  /* 层的封顶与入场裁决的封顶取同一个数(生产里两者都是 PROP_INSTANCE_BUDGET):瞬时超封顶才有可能发生。 */
  const rig = makeRig({ budget: CAP, create: (o) => (PB as any).createPropBatchLayer({ ...o, budget: CAP }) });
  rig.api.applyGlue({ rebuild: [A(), B(), C(), D(), E()] });
  rig.api.step();
  eq(rig.api.layer().stats().instanceCount, CAP, '前提:焦点在 A 一带时预算恰好用满(A 3 条 + B 2 条,C / D / E 被预算挡掉)');
  eq(rig.api.snap().total, CAP, '前提:propSpriteTotal 同为 5');
  eq(rig.api.readout().propBatchFallback, '', '前提:此刻没回落过');

  rig.api.rebalancePropsAround(5, 0);   /* 焦点移到 E:E 排到最前、A 掉出预算窗口 */
  rig.api.step();
  ok(rig.api.layer() !== null, '★ 平移一步后批层仍在线(没有因为「新块先登记、旧块还没摘」的瞬时超封顶而整层回落)');
  eq(rig.api.readout().propBatchFallback, '', '★ 回落原因仍为空');
  eq(rig.api.layer().stats().overCap, 0, '★ 超封顶次数 0');
  eq(rig.api.limits().budget, CAP, '入场裁决的口径没被改回 600');
  eq(rig.api.snap().total, CAP, '平移后 propSpriteTotal 仍是 5(摘多少、建多少,计数不漂)');
  eq(rig.api.layer().stats().instanceCount, CAP, '层内实例数 5');

  const byCell = new Map<number, number>();
  for (const m of rig.api.layer().meshes()) byCell.set(Number(m.name.slice(PB.PROP_INSTANCED_NAME_PREFIX.length)), m.count);
  eq(byCell.get(cellOfId(CHEST)), 3, '储物箱格 3 个(E 的 2 个 + B 的 1 个)');
  eq(byCell.get(cellOfId(BENCH)), 1, '长凳格 1 个(E 里那个)');
  eq(byCell.get(cellOfId(FIRE)), 1, '篝火格 1 个(B 里那个;A 里那个已随 A 摘掉)');
  eq(byCell.has(cellOfId(LAMP)), false, '路灯格空了 ⇒ mesh 摘掉(路灯只在 A 里,A 掉出窗口)');
  eq(rig.sprites(), 0, '批层在线 ⇒ 仍然一个 Sprite 都没有');

  const r1 = rig.api.layer().stats().rebuilds;
  rig.api.rebalancePropsAround(5, 0);   /* 同一焦点再重排:签名都对得上 */
  rig.api.step();
  eq(rig.api.layer().stats().rebuilds, r1, '★ 同一焦点重排第二次 ⇒ 一个格都不重建(没变的块原样留着)');
});

test('FND471-10 层的封顶与入场裁决的封顶是同一份读数(installPropBatch 显式传 budget);重排的「先摘后建」两趟写法被文本钉住', () => {
  const rig = makeRig({ budget: 7 });
  eq(rig.api.limits().budget, 7, '前提:入场裁决的总封顶取注入的实例封顶');
  eq(rig.api.layer().stats().budget, 7, '★ 层的实例封顶 == 入场裁决的总封顶(层不读自己的默认值 ⇒ 两处各一份会漂)');

  const code = stripComments(bootSrc);
  ok(/createPropBatchLayer\(\{[^}]*\bbudget: PROP_INSTANCE_BUDGET\b[^}]*\}\)/.test(code),
    '★ installPropBatch 里 createPropBatchLayer 显式传 budget: PROP_INSTANCE_BUDGET');
  const a = code.indexOf('const rebalancePropsAround = ');
  const b = code.indexOf('for (const chunk of chunks) addPropsForChunk(chunk);');
  ok(a > 0 && b > a, '前提:摘得到重排体');
  const reb = code.slice(a, b);
  const iRemove = reb.indexOf('removePropsForChunk(e.chunk.key)');
  const iPlace = reb.indexOf('placePropSprite(img,');
  ok(iRemove > 0 && iPlace > iRemove, '★ 重排里「摘」在「登记」之前(两趟:先摘全部变了的块,再登记)');
  eq(reb.split('removePropsForChunk(e.chunk.key)').length - 1, 1, '摘只写一处(不许退回「摘一块、建一块」的交错)');
  const loopBetween = reb.slice(iRemove, iPlace);
  ok(/for\s*\(const e of /.test(loopBetween), '★ 摘与登记分处两个 for 循环(摘的循环先收尾,登记的循环才开始)');
});

/* ═══════════════════ 工具 ═══════════════════ */

/** 剥注释(与 WS-FND-188 / 276 同一手法):不剥的话「把代码注释掉」也能让判据命中 ⇒ 没有牙。 */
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

report('WS-FND-471');
