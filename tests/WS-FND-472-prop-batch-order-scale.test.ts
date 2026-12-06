/**
 * WS-FND-472 / 立牌批绘制的两个「画面上会不会错」的读数:排序(树遮人)与规模(draw call / 重建量)
 *
 * ## 这份套件要抓的缺陷
 *
 * 1. **排序**:three r169 里一个 `InstancedMesh` 只有**一个**排序键(包围球中心),批内实例按下标顺序画。
 *    若批是 `transparent: true`,它与玩家 / NPC / 怪(仍是 `Sprite`,透明、按各自的键排)共排时,
 *    「先画的是更近的、且它在 alpha = 0 的像素上也写深度」⇒ 后画的那个在重叠处被一块**透明方框**挡掉
 *    (方框抠洞,画面上是树或人身边出现一块矩形缺口),而且**不报错**。
 *    批走 `transparent: false` + `alphaTest` + `depthWrite: true` 以后进不透明列表、先于全部透明实体绘制,
 *    alpha < alphaTest 的像素既不着色也不写深度,遮挡交给逐像素的深度缓冲。
 * 2. **规模**:批的意义是 draw call 数 = 批数(而不是立牌条数)、封顶口径换成实例总数。
 *    这里用设计图真世界读两个封顶口径下的条数 / 批数,并读「预算窗口平移一步」时 Sprite 路径要新建的对象数
 *    与批路径要重建的 mesh 数 / 重写的实例矩阵数(两边的代价不是同一种,都读出来,不下「更快」的结论)。
 *
 * ## 读数怎么得到(没有 GL 上下文,也没有真渲染器)
 *
 * - 排序键 / 分流 / 绘制序:用 three 自带的**真** `WebGLRenderLists`(零 import 的纯 JS);取 z 的两种公式
 *   (Sprite:`matrixWorld` 平移;Mesh / InstancedMesh:包围球中心经 `matrixWorld`)照抄 `WebGLRenderer.projectObject`。
 *   这不是真渲染器:视锥裁剪被略去(场景全部在视野内)、像素级结果读不到。
 * - 「抠洞」= 屏幕矩形相交的一对(至少一个是树)里,绘制序在前的那个**更近**且它的材质在 alpha = 0 处也写深度
 *   (`depthWrite !== false` 且 `alphaTest <= 0`)。人与人之间两条路径都是 Sprite、没变,不计。
 * - 三组对照给这个读数「牙」:全 Sprite(正确序,必须 0)、`transparent` 批(必须 > 0)、
 *   不透明但无 `alphaTest` 的批(必须 > 0)。对照组读不出问题 ⇒ 读数抓不到缺陷 ⇒ 判据红。
 *
 * 运行:`node tests/WS-FND-472-prop-batch-order-scale.test.ts`
 */

import { readFileSync } from 'node:fs';
// @ts-expect-error three 没有类型声明文件(与 276 / prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
// @ts-expect-error three 的深路径 .js 同样没有类型声明
import { WebGLRenderLists } from 'three/src/renderers/webgl/WebGLRenderLists.js';
import { test, eq, ok, mulberry32, report } from '../shared/testing/harness.ts';

import { planChunkProps, PROP_SPRITE_BUDGET } from '../client/src/three/boot.ts';
import {
  ATLAS_SPRITE_COUNT,
  SPRITE_CENTER_X,
  SPRITE_CENTER_Y,
  cameraOffsetDirection,
  cellIndexFromId,
} from '../client/src/stage/assembly_math.ts';
import { isBuildingObj } from '../client/src/stage/building_boxes.ts';
import {
  PROP_INSTANCE_BUDGET,
  PROP_VEG_HEIGHT_WORLD,
  PROP_SPRITE_ASPECT_X,
  planPropLayout,
  type ObjSpriteInput,
  type PropAdmitLimits,
} from '../client/src/stage/obj_sprites.ts';
import { buildDesignChunks } from '../client/src/stage/design_world.ts';
import { type ChunkInput } from '../client/src/stage/tile_mesh.ts';
import * as PB from '../client/src/three/prop_batch.ts';

const bootSrc = readFileSync(new URL('../client/src/three/boot.ts', import.meta.url), 'utf8');

/* ═══════════════════ 排序读数 ═══════════════════ */

const IMG = { width: 1280, height: 1152 };
const VEG_CELL = cellIndexFromId(118);
const PERSON_H = 1.75;   /* 玩家立牌 28px ≈ 1.75 格(见 obj_sprites 里 PROP_VEG_HEIGHT_WORLD 的注释) */

function makeCamera(target: [number, number, number]): any {
  const cam = new THREE.OrthographicCamera(-30, 30, 30, -30, -1024, 4096);
  const d = cameraOffsetDirection();
  cam.up.set(0, 0, 1);
  cam.position.set(target[0] + d.x * 200, target[1] + d.y * 200, target[2] + d.z * 200);
  cam.lookAt(target[0], target[1], target[2]);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

interface Quad {
  obj: any;
  /** 在该 obj 内的下标(Sprite 为 0;批 mesh 为实例下标)—— 批内按下标顺序提交 */
  inst: number;
  kind: 'person' | 'tree';
  x0: number; x1: number; y0: number; y1: number;
  /** 视空间 z:越大越近 */
  vz: number;
}

/** 与 `boot.ts` 一个玩家 / NPC / 怪立牌同口径的透明 Sprite(`transparent: true`,`depthWrite` 取 three 默认 true)。 */
function makePerson(x: number, y: number): any {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
  sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
  sp.scale.set(PERSON_H * PROP_SPRITE_ASPECT_X, PERSON_H, 1);
  sp.position.set(x + 0.5, y + 0.5, 0);
  return sp;
}

function makeTreeSprite(x: number, y: number): any {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true }));
  sp.center.set(SPRITE_CENTER_X, SPRITE_CENTER_Y);
  const h = PROP_VEG_HEIGHT_WORLD;
  sp.scale.set(h * PROP_SPRITE_ASPECT_X, h, 1);
  sp.position.set(x + 0.5, y + 0.5, 0);
  return sp;
}

/** 屏幕矩形与视空间深度。Sprite 的矩形按 `center` 展开,批实例按其矩阵里的位置 / 缩放(位置已含沿屏幕上的抬升)。 */
function quadsOf(scene: any, camera: any): Quad[] {
  /* 先更新世界矩阵:不更新时 Sprite 的 matrixWorld 还是单位阵、全落在原点,所有矩形互相重叠(首跑读到 62850 对就是这个) */
  scene.updateMatrixWorld(true);
  const out: Quad[] = [];
  const view: any = camera.matrixWorldInverse;
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  scene.traverse((o: any) => {
    if (o.isSprite === true) {
      const kind = o.userData.kind === 'tree' ? 'tree' : 'person';
      v.setFromMatrixPosition(o.matrixWorld).applyMatrix4(view);
      const w = o.scale.x;
      const h = o.scale.y;
      out.push({
        obj: o, inst: 0, kind,
        x0: v.x - o.center.x * w, x1: v.x + (1 - o.center.x) * w,
        y0: v.y - o.center.y * h, y1: v.y + (1 - o.center.y) * h,
        vz: v.z,
      });
    } else if (o.isInstancedMesh === true) {
      for (let i = 0; i < o.count; i += 1) {
        o.getMatrixAt(i, m);
        m.premultiply(o.matrixWorld);
        m.decompose(p, q, s);
        v.copy(p).applyMatrix4(view);
        out.push({
          obj: o, inst: i, kind: 'tree',
          x0: v.x - s.x / 2, x1: v.x + s.x / 2, y0: v.y - s.y / 2, y1: v.y + s.y / 2,
          vz: v.z,
        });
      }
    }
  });
  return out;
}

/** 用 three 的真 `WebGLRenderLists` 排出绘制序(取 z 的公式照抄 `projectObject`)。返回每个 obj 的绘制名次与分流。 */
function drawOrder(scene: any, camera: any): { rank: Map<any, number>; opaque: any[]; transparent: any[] } {
  scene.updateMatrixWorld(true);
  const proj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const list = new WebGLRenderLists().get(scene, 0);
  list.init();
  const v = new THREE.Vector3();
  scene.traverse((o: any) => {
    if (o.isSprite === true) {
      v.setFromMatrixPosition(o.matrixWorld).applyMatrix4(proj);
      list.push(o, o.geometry, o.material, 0, v.z, null);
    } else if (o.isMesh === true) {
      if (o.boundingSphere !== undefined) {
        if (o.boundingSphere === null) o.computeBoundingSphere();
        v.copy(o.boundingSphere.center);
      } else {
        if (o.geometry.boundingSphere === null) o.geometry.computeBoundingSphere();
        v.copy(o.geometry.boundingSphere.center);
      }
      v.applyMatrix4(o.matrixWorld).applyMatrix4(proj);
      list.push(o, o.geometry, o.material, 0, v.z, null);
    }
  });
  list.sort();
  const opaque = list.opaque.map((it: any) => it.object);
  const trans = list.transmissive.map((it: any) => it.object);
  const transparent = list.transparent.map((it: any) => it.object);
  const rank = new Map<any, number>();
  [...opaque, ...trans, ...transparent].forEach((o, i) => rank.set(o, i));
  return { rank, opaque, transparent };
}

/** 材质在 alpha = 0 的像素上是否仍写深度(`alphaTest > 0` 时那些像素被丢弃,不写)。 */
const writesDepthAtClear = (mat: any): boolean => mat.depthWrite !== false && !(mat.alphaTest > 0);

interface OrderReading {
  pairs: number;
  /** 绘制序在前的那个更近、且它在透明像素上也写深度 ⇒ 后画的被一块透明方框挡掉 */
  haloCuts: number;
  /** 绘制序在前的那个更近(与材质无关;不透明批靠深度缓冲逐像素纠正,所以只当参考) */
  paintOrderInversions: number;
  opaqueItems: number;
  transparentItems: number;
}

function readOrder(scene: any, camera: any): OrderReading {
  const quads = quadsOf(scene, camera);
  const { rank, opaque, transparent } = drawOrder(scene, camera);
  let pairs = 0;
  let haloCuts = 0;
  let inversions = 0;
  for (let i = 0; i < quads.length; i += 1) {
    const a = quads[i]!;
    for (let j = i + 1; j < quads.length; j += 1) {
      const b = quads[j]!;
      if (a.kind === 'person' && b.kind === 'person') continue;
      if (a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0) continue;
      pairs += 1;
      const ra = rank.get(a.obj)!;
      const rb = rank.get(b.obj)!;
      const aFirst = ra !== rb ? ra < rb : a.inst < b.inst;
      const first = aFirst ? a : b;
      const second = aFirst ? b : a;
      if (first.vz > second.vz + 1e-6) {
        inversions += 1;
        if (writesDepthAtClear(first.obj.material)) haloCuts += 1;
      }
    }
  }
  return { pairs, haloCuts, paintOrderInversions: inversions, opaqueItems: opaque.length, transparentItems: transparent.length };
}

interface Layout {
  trees: Array<[number, number]>;
  persons: Array<[number, number]>;
}

/** 固定种子:40×40 格里 300 棵树 + 60 个人(格互不相同),屏幕上互相重叠的对子很多。 */
function layout(): Layout {
  const rnd = mulberry32(0x472);
  const used = new Set<number>();
  const take = (n: number): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    while (out.length < n) {
      const x = Math.floor(rnd() * 40);
      const y = Math.floor(rnd() * 40);
      const k = y * 40 + x;
      if (used.has(k)) continue;
      used.add(k);
      out.push([x, y]);
    }
    return out;
  };
  return { trees: take(300), persons: take(60) };
}

type BatchMaker = (map: any, cell: number) => any;

/** 一个场景:人是透明 Sprite;树按 `mode` 摆成「全 Sprite」或「某种材质的批」。 */
function buildScene(mode: 'sprites' | { make?: BatchMaker }): { scene: any; camera: any; layer: PB.PropBatchLayer | null } {
  const { trees, persons } = layout();
  const scene = new THREE.Scene();
  for (const [x, y] of persons) {
    const sp = makePerson(x, y);
    sp.userData.kind = 'person';
    scene.add(sp);
  }
  let layer: PB.PropBatchLayer | null = null;
  if (mode === 'sprites') {
    for (const [x, y] of trees) {
      const sp = makeTreeSprite(x, y);
      sp.userData.kind = 'tree';
      scene.add(sp);
    }
  } else {
    const opts: Record<string, unknown> = { parent: scene, image: IMG };
    if (mode.make !== undefined) opts.makeMaterial = mode.make;
    layer = PB.createPropBatchLayer(opts as unknown as Parameters<typeof PB.createPropBatchLayer>[0]);
    for (const [x, y] of trees) {
      const item: ObjSpriteInput = { kind: 'vegetation', id: 118, atlasCell: VEG_CELL, x, y, z: 0, heightPx: 20 };
      layer.place('0,0', item);
    }
    layer.flush();
  }
  return { scene, camera: makeCamera([20, 20, 0]), layer };
}

test('FND472-1 对照组先证明读数有牙:全 Sprite 的树 = 0 次抠洞(正确序不被冤枉);透明批 > 0;不透明但没有 alphaTest 的批 > 0', () => {
  const sprites = buildScene('sprites');
  const rs = readOrder(sprites.scene, sprites.camera);
  ok(rs.pairs > 100, `前提:屏幕上相交的「人 × 树 / 树 × 树」对子足够多(读到 ${rs.pairs} 对),否则读数没量到东西`);
  eq(rs.haloCuts, 0, '★ 对照 a:全 Sprite(每个一个键、严格由远到近)⇒ 抠洞 0');
  eq(rs.paintOrderInversions, 0, '对照 a:绘制序与深度序没有一对相反');

  const transparentBatch = buildScene({
    make: (map: any) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: true }),
  });
  const rt = readOrder(transparentBatch.scene, transparentBatch.camera);
  ok(rt.haloCuts > 0, `★ 对照 b:transparent 批 ⇒ 抠洞 > 0(读到 ${rt.haloCuts});读不出来 = 读数抓不到「一个批一个排序键」的缺陷`);
  eq(rt.pairs, rs.pairs, '对照 b 与 a 的对子数相同(同一份布局、同一台相机)');

  const noAlphaTest = buildScene({
    make: (map: any) => new THREE.MeshBasicMaterial({ map, transparent: false, depthWrite: true }),
  });
  const rn = readOrder(noAlphaTest.scene, noAlphaTest.camera);
  ok(rn.haloCuts > 0, `★ 对照 c:不透明但 alphaTest = 0 ⇒ 抠洞 > 0(读到 ${rn.haloCuts});alphaTest 才是这条路径的牙`);
  console.log(`[472 排序读数] 对子 ${rs.pairs};抠洞:全Sprite ${rs.haloCuts} / transparent批 ${rt.haloCuts} / 无alphaTest批 ${rn.haloCuts}`);
});

test('FND472-2 生产配置的批(createPropBatchLayer 默认材质):抠洞 0;批进不透明列表、先于全部透明实体', () => {
  const real = buildScene({});
  const lay = real.layer!;
  eq(lay.meshes().length, 1, '前提:一种图集格 ⇒ 一个批 mesh');
  const mat: any = lay.meshes()[0]!.material;
  eq(mat.transparent, false, '★ 批材质 transparent === false(进不透明列表)');
  ok(mat.alphaTest > 0, '★ 批材质 alphaTest > 0(透明像素既不着色也不写深度)');
  eq(mat.depthWrite, true, '批材质 depthWrite === true(遮挡靠深度缓冲)');

  const r = readOrder(real.scene, real.camera);
  ok(r.pairs > 100, `前提:对子足够多(${r.pairs})`);
  eq(r.haloCuts, 0, '★ 抠洞 0(与对照 b / c 的 > 0 同一份布局、同一台相机)');
  eq(r.opaqueItems, 1, '渲染列表的不透明分流里是这 1 个批 mesh');
  eq(r.transparentItems, 60, '透明分流里是 60 个人');

  const order = drawOrder(real.scene, real.camera);
  const meshRank = order.rank.get(lay.meshes()[0]!)!;
  let allAfter = true;
  for (const o of order.transparent) if ((order.rank.get(o) as number) < meshRank) allAfter = false;
  ok(allAfter, '★ 批 mesh 的绘制名次先于每一个透明实体(树不会因为「一个键」画在人后面)');
});

/* ═══════════════════ 规模读数(设计图真世界) ═══════════════════ */

const vegIdsM = bootSrc.match(/const VEGETATION_IDS: readonly number\[\] = \[([0-9, ]+)\];/);
const vegSeedM = bootSrc.match(/const VEG_SEED = (0x[0-9a-fA-F]+|[0-9]+);/);

function designItemsOf(): (c: ChunkInput) => readonly ObjSpriteInput[] {
  ok(vegIdsM !== null && vegSeedM !== null, '前提:boot.ts 里有 VEGETATION_IDS 与 VEG_SEED(从源码读,不手抄一份)');
  const ids = vegIdsM![1]!.split(',').map((s) => Number(s.trim()));
  const seed = Number(vegSeedM![1]);
  return (c) => planChunkProps(c, ids, seed);
}

function orderAround(chunks: readonly ChunkInput[], fcx: number, fcy: number): ChunkInput[] {
  const all = [...chunks];
  all.sort((a, b) => Math.hypot(a.cx - fcx, a.cy - fcy) - Math.hypot(b.cx - fcx, b.cy - fcy) || (a.key < b.key ? -1 : 1));
  return all;
}

const limitsOf = (budget: number): PropAdmitLimits => ({ budget, vegCap: Math.floor(budget / 4) });

function newLayer(scene: any, budget: number = PROP_INSTANCE_BUDGET): PB.PropBatchLayer {
  return PB.createPropBatchLayer({ parent: scene, image: IMG, budget });
}

test('FND472-3 设计图真世界:两个封顶口径下的条数 / 批数 —— draw call 从「条数」变成「批数」,批数不超过图集格数', () => {
  const chunks = buildDesignChunks();
  const itemsOf = designItemsOf();
  const order = orderAround(chunks, 6, 6);
  const sprite = planPropLayout(order, itemsOf, limitsOf(PROP_SPRITE_BUDGET), isBuildingObj);
  const batch = planPropLayout(order, itemsOf, limitsOf(PROP_INSTANCE_BUDGET), isBuildingObj);
  const spriteItems = sprite.entries.reduce((n, e) => n + e.items.length, 0);
  const batchItems = batch.entries.reduce((n, e) => n + e.items.length, 0);
  ok(spriteItems > 0 && spriteItems <= PROP_SPRITE_BUDGET, `Sprite 口径:条数 ${spriteItems} ≤ ${PROP_SPRITE_BUDGET}`);
  ok(batchItems >= spriteItems, `批口径:条数 ${batchItems} ≥ Sprite 口径的 ${spriteItems}(封顶放宽只会多不会少)`);
  ok(batchItems <= PROP_INSTANCE_BUDGET, '批口径:条数 ≤ 实例封顶');

  const scene = new THREE.Scene();
  const layer = newLayer(scene);
  let accepted = 0;
  for (const e of batch.entries) for (const it of e.items) if (layer.place(e.chunk.key, it)) accepted += 1;
  eq(accepted, batchItems, '★ 入场裁决放行的每一条,批层都登记成功(两处封顶口径对得上,不会触发 over-cap)');
  eq(layer.failure(), '', '没有回落原因');
  layer.flush();
  const st = layer.stats();
  eq(st.instanceCount, batchItems, '批层实例数 == 放行条数');
  eq(scene.children.length, st.meshCount, '场景里只有批 mesh');
  ok(st.meshCount <= ATLAS_SPRITE_COUNT, `★ 批数 ${st.meshCount} ≤ 图集格数 ${ATLAS_SPRITE_COUNT}(draw call 与实例数无关)`);
  ok(st.meshCount < spriteItems, `★ 批数 ${st.meshCount} < Sprite 路径的 draw call 数 ${spriteItems}`);
  const cells = new Set(batch.entries.flatMap((e) => e.items.map((i) => i.atlasCell)));
  eq(st.meshCount, cells.size, '批数 == 放行条数里不同图集格的个数(一格一批)');
  console.log(`[472 规模读数·设计图 192×192,焦点块 (6,6)] 候选块 ${chunks.length};Sprite 口径 ${spriteItems} 条 = ${spriteItems} 次 draw call;批口径 ${batchItems} 条 / ${st.meshCount} 批`);
  layer.dispose();
});

/** 焦点块 (6,6) → (7,6):按 `budget` 口径各排一遍布局,并列出「变了的块」(签名不同,含变空的)。 */
function shiftPlans(budget: number): {
  l0: ReturnType<typeof planPropLayout>;
  l1: ReturnType<typeof planPropLayout>;
  changed: ReturnType<typeof planPropLayout>['entries'];
} {
  const chunks = buildDesignChunks();
  const itemsOf = designItemsOf();
  const lim = limitsOf(budget);
  const l0 = planPropLayout(orderAround(chunks, 6, 6), itemsOf, lim, isBuildingObj);
  const l1 = planPropLayout(orderAround(chunks, 7, 6), itemsOf, lim, isBuildingObj);
  const s0 = new Map(l0.entries.map((e) => [e.chunk.key, e.sig]));
  const changed = l1.entries.filter((e) => (s0.get(e.chunk.key) ?? '') !== e.sig);
  return { l0, l1, changed };
}

interface ShiftReading {
  changedChunks: number;
  spriteNew: number;
  spriteGone: number;
  totalMeshes: number;
  rebuiltMeshes: number;
  keptMeshes: number;
  matricesWritten: number;
  rebuildsDelta: number;
  flushReturn: number;
  failure: string;
  incrementalCounts: string;
  freshCounts: string;
  incrementalTotal: number;
  freshTotal: number;
}

/** 平移一步的读数:批层先按 l0 建好,再按「先摘全部变了的块、后登记」(与 boot.ts 重排同一顺序,见 FND471-9)更新到 l1。 */
function readShift(budget: number): ShiftReading {
  const { l0, l1, changed } = shiftPlans(budget);
  const scene = new THREE.Scene();
  const layer = newLayer(scene, budget);
  for (const e of l0.entries) for (const it of e.items) layer.place(e.chunk.key, it);
  layer.flush();
  const before = new Map(layer.meshes().map((m) => [m.name, m]));
  const r0 = layer.stats().rebuilds;

  for (const e of changed) layer.removeChunk(e.chunk.key);
  for (const e of changed) for (const it of e.items) layer.place(e.chunk.key, it);
  const flushReturn = layer.flush();
  const after = layer.meshes();
  let rebuiltMeshes = 0;
  let matricesWritten = 0;
  for (const m of after) if (before.get(m.name) !== m) { rebuiltMeshes += 1; matricesWritten += m.count; }

  /* 增量 == 全量:同一份 l1 从零建一遍,逐格实例数必须一致(增量路径丢 / 多登记一条这里就红) */
  const freshScene = new THREE.Scene();
  const fresh = newLayer(freshScene, budget);
  for (const e of l1.entries) for (const it of e.items) fresh.place(e.chunk.key, it);
  fresh.flush();
  const countsOf = (ms: Array<{ name: string; count: number }>): string =>
    ms.map((m) => `${m.name}:${m.count}`).sort().join('|');

  const changedKeys = new Set(changed.map((e) => e.chunk.key));
  const out: ShiftReading = {
    changedChunks: changed.length,
    spriteNew: changed.reduce((n, e) => n + e.items.length, 0),
    spriteGone: l0.entries.filter((e) => changedKeys.has(e.chunk.key)).reduce((n, e) => n + e.items.length, 0),
    totalMeshes: after.length,
    rebuiltMeshes,
    keptMeshes: after.length - rebuiltMeshes,
    matricesWritten,
    rebuildsDelta: layer.stats().rebuilds - r0,
    flushReturn,
    failure: layer.failure(),
    incrementalCounts: countsOf(after),
    freshCounts: countsOf(fresh.meshes()),
    incrementalTotal: layer.stats().instanceCount,
    freshTotal: fresh.stats().instanceCount,
  };
  layer.dispose();
  fresh.dispose();
  return out;
}

test('FND472-4 预算窗口平移一步 · 真实封顶 16384:设计图全世界都放得下 ⇒ 没有块变、批路径重建 0 个 mesh、不回落', () => {
  const r = readShift(PROP_INSTANCE_BUDGET);
  eq(r.changedChunks, 0, '读数:真实封顶下设计图 2862 条全部放行,焦点平移一步没有任何块的签名变');
  eq(r.rebuiltMeshes, 0, '批路径重建的 mesh 数');
  eq(r.rebuildsDelta, 0, 'stats.rebuilds 的增量');
  eq(r.failure, '', '层没有失败原因');
  eq(r.incrementalCounts, r.freshCounts, '每格实例数 == 从零重建');
  console.log(`[472 规模读数·平移一步 真实封顶 ${PROP_INSTANCE_BUDGET}] 变了的块 ${r.changedChunks};批路径重建 ${r.rebuiltMeshes} 个 mesh(共 ${r.totalMeshes} 批)`);
});

test('FND472-5 预算窗口平移一步 · 小封顶 1500(迫使窗口会动):增量 == 从零重建;不触发 over-cap;读出 Sprite 与批两边各自的代价', () => {
  const r = readShift(1500);
  ok(r.changedChunks > 0, `前提:小封顶下平移一步确有块变了(读到 ${r.changedChunks} 个),否则增量路径没被量到`);
  eq(r.failure, '', '★ 先摘全部变了的块、后登记 ⇒ 层的实例数从不超过封顶 ⇒ 没有 over-cap');
  eq(r.incrementalCounts, r.freshCounts, '★ 增量更新后每个图集格的实例数 == 同一份布局从零重建');
  eq(r.incrementalTotal, r.freshTotal, '实例总数一致');
  eq(r.rebuildsDelta, r.flushReturn, 'stats.rebuilds 的增量 == flush 返回的重建格数');
  ok(r.rebuiltMeshes <= r.totalMeshes, '重建的 mesh 数不超过批数');
  console.log(`[472 规模读数·平移一步 小封顶 1500,设计图 (6,6)→(7,6)] 变了的块 ${r.changedChunks};`
    + `Sprite 路径:新建 ${r.spriteNew} 个 Sprite、摘 ${r.spriteGone} 个;`
    + `批路径:重建 ${r.rebuiltMeshes} 个 mesh(共 ${r.totalMeshes} 批,原样留着 ${r.keptMeshes} 个)、重写 ${r.matricesWritten} 个实例矩阵`);
});

report('WS-FND-472');
