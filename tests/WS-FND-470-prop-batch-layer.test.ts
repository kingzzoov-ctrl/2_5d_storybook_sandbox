/**
 * WS-FND-470 / 立牌批层 `createPropBatchLayer`(three/prop_batch.ts)
 *
 * ## 这份套件要抓的缺陷
 *
 * 世界里的立牌是「一个 `THREE.Sprite` 一个 draw call」,`InstancedMesh` 批绘制(`buildPropInstanced`,WS-FND-190)
 * 写好了却没有生产调用方。把它接进生产路径要一个**带状态的装配器**:按块登记实例、按图集格合批、
 * 块更新时只重建涉及的格、夜里跟着乘色、封顶与回收都有读数。本套件把这些钉成判据:
 *
 * ```text
 * 2 同图集格合成一批、一批一个 mesh,批数取真 planPropBatches 的输出数(不手抄)
 * 3 每个实例的位置 / 缩放 / 图集格与单个 Sprite 的口径逐项相等(沿用 FND276-10)
 * 4 mesh.position 为 0、包围球覆盖全部实例(批原点已揉进实例矩阵,视锥裁剪读的是世界球)
 * 5 超出实例封顶:place 返回 false + overCap 计数 + failure()='over-cap';坏图集格不算「超封顶」
 * 6 块下行增量:只重建涉及的图集格,没涉及的格 mesh 对象原样不动;内容不变的重放不重建
 * 7 夜间乘色:setTint 作用到全部批材质,新建的格以最近一次乘色出生,且不持有调用方的 Color 引用
 * 8 同一张图集只占一个 Source(GL 侧按 Source 缓存上传),每格一个 Texture、offset/repeat 各自
 * 9 回收:mesh / geometry / 材质 / 贴图各 dispose 一次,场景里不留批对象
 * 10 disposePropInstanced 要派发 mesh 的 'dispose' 事件(r169 才会释放 instanceMatrix 的 GL 缓冲)
 * 11 批材质是单面(FrontSide):每个实例的 +Z 法线朝向相机、实例矩阵行列式 > 0(three 的剔除只看
 *    mesh.matrixWorld 的行列式,看不到实例矩阵;基若是左手系,单面会整批消失,双面则把这个错藏起来)
 * ```
 *
 * 这里没有 GL 上下文:draw call / GL 纹理上传份数 / 像素是否抠边都**读不到**,只读场景对象与材质字段。
 * 运行:`node tests/WS-FND-470-prop-batch-layer.test.ts`
 */

import { test, eq, ok, near, report } from '../shared/testing/harness.ts';
// @ts-expect-error three 没有类型声明文件(与 276 / prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import {
  ATLAS_PX_PER_CELL,
  SPRITE_CELL_WORLD,
  SPRITE_CENTER_Y,
  cameraOffsetDirection,
  cellIndexFromId,
  offsetRepeatOfCell,
} from '../client/src/stage/assembly_math.ts';
import {
  PROP_INSTANCE_BUDGET,
  PROP_SPRITE_ASPECT_X,
  PROP_VEG_HEIGHT_WORLD,
  planPropBatches,
  type ObjSpriteInput,
} from '../client/src/stage/obj_sprites.ts';
import * as PB from '../client/src/three/prop_batch.ts';

type Mesh = ReturnType<PB.PropBatchLayer['meshes']>[number];

/* ═══════════════════ 造数据 ═══════════════════ */

const LAMP = 522;
const FIRE = 501;
const CHEST = 513;
const VEG = 118;

function mkItem(p: Partial<ObjSpriteInput> & { x: number; y: number }): ObjSpriteInput {
  return { kind: 'obj', id: LAMP, atlasCell: cellIndexFromId(LAMP), z: 0, heightPx: 30, ...p };
}
const lamp = (x: number, y: number, z = 0, heightPx = 30): ObjSpriteInput =>
  mkItem({ id: LAMP, atlasCell: cellIndexFromId(LAMP), x, y, z, heightPx });
const fire = (x: number, y: number, z = 0, heightPx = 24): ObjSpriteInput =>
  mkItem({ id: FIRE, atlasCell: cellIndexFromId(FIRE), x, y, z, heightPx });
const chest = (x: number, y: number): ObjSpriteInput =>
  mkItem({ id: CHEST, atlasCell: cellIndexFromId(CHEST), x, y, heightPx: 20 });
const veg = (x: number, y: number, z = 0): ObjSpriteInput =>
  mkItem({ kind: 'vegetation', id: VEG, atlasCell: cellIndexFromId(VEG), x, y, z, heightPx: 20 });

const CELL_L = cellIndexFromId(LAMP);
const CELL_F = cellIndexFromId(FIRE);
const CELL_V = cellIndexFromId(VEG);

/** 一块 3 块 3 种图集格的固定布局(块 key → 立牌)。 */
function layout(): Array<[string, ObjSpriteInput[]]> {
  return [
    ['0,0', [lamp(3, 5, 1), lamp(4, 5, 2)]],
    ['1,0', [fire(20, 5), fire(21, 5, 1)]],
    ['0,1', [lamp(5, 20), veg(6, 20, 2)]],
  ];
}

function newRig(opts: Record<string, unknown> = {}): { scene: any; layer: PB.PropBatchLayer } {
  const factory = PB.createPropBatchLayer as unknown;
  if (typeof factory !== 'function') throw new Error('prop_batch.ts 没有导出 createPropBatchLayer(批层没接入)');
  const scene = new THREE.Scene();
  const layer = (factory as (o: unknown) => PB.PropBatchLayer)({
    parent: scene,
    image: { width: 1280, height: 1152 },
    ...opts,
  });
  return { scene, layer };
}

function fill(layer: PB.PropBatchLayer, groups: Array<[string, ObjSpriteInput[]]> = layout()): boolean[] {
  const res: boolean[] = [];
  for (const [key, items] of groups) for (const it of items) res.push(layer.place(key, it));
  return res;
}

const meshOfCell = (layer: PB.PropBatchLayer, cell: number): Mesh | undefined =>
  layer.meshes().find((m) => m.name === `${PB.PROP_INSTANCED_NAME_PREFIX}${cell}`);

interface Pose { px: number; py: number; pz: number; w: number; h: number; cell: number }

function posesOf(layer: PB.PropBatchLayer): Pose[] {
  const out: Pose[] = [];
  const m = new THREE.Matrix4();
  const p = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  for (const mesh of layer.meshes()) {
    const cell = Number(mesh.name.slice(PB.PROP_INSTANCED_NAME_PREFIX.length));
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m);
      m.decompose(p, q, s);
      out.push({ px: p.x, py: p.y, pz: p.z, w: s.x, h: s.y, cell });
    }
  }
  return out;
}

/* ═══════════════════ 判据 ═══════════════════ */

test('FND470-1 批层导出:createPropBatchLayer 与既有 buildPropInstanced / disposePropInstanced 并存', () => {
  eq(typeof PB.createPropBatchLayer, 'function', '★ prop_batch.ts 必须导出 createPropBatchLayer(没导出 ⇒ 生产路径依旧没有批绘制)');
  eq(typeof PB.buildPropInstanced, 'function', 'buildPropInstanced 仍在');
  eq(typeof PB.disposePropInstanced, 'function', 'disposePropInstanced 仍在');
});

test('FND470-2 同图集格合成一批、一批一个 mesh;批数 == 真 planPropBatches 的批数', () => {
  const { scene, layer } = newRig();
  const groups = layout();
  const all = groups.flatMap(([, items]) => items);
  eq(new Set(all.map((i) => i.atlasCell)).size, 3, '前提:三种图集格(路灯 / 篝火 / 植被),否则「按格分批」没被量到');
  ok(fill(layer, groups).every((b) => b), '前提:全部立牌都登记成功');
  eq(scene.children.length, 0, '★ place 只改内存表,不碰场景(flush 之前场景里一个批对象都没有)');

  const rebuilt = layer.flush();
  const planned = planPropBatches(all);
  eq(planned.length, 3, '前提:真 planPropBatches 对这 7 条给出 3 批');
  eq(rebuilt, planned.length, 'flush 重建的格数 == 批数(首次全是新格)');
  eq(layer.meshes().length, planned.length, '批 mesh 数 == 批数');
  const inScene = scene.children.filter((o: any) => o.isInstancedMesh === true);
  eq(inScene.length, planned.length, '场景里的批 mesh 数 == 批数(draw call 近似 = 批数)');
  eq(scene.children.length, planned.length, '场景里除了批 mesh 没有别的东西(不是 Sprite)');
  eq(inScene.reduce((n: number, m: any) => n + m.count, 0), all.length, 'Σ count == 立牌条数');
  eq(new Set(layer.meshes().map((m) => m.name)).size, planned.length, '一格一个 mesh,名字互异');
  for (const b of planned) {
    const mesh = meshOfCell(layer, b.atlasCell);
    ok(mesh !== undefined, `格 ${b.atlasCell} 有 mesh`);
    eq(mesh!.count, b.count, `格 ${b.atlasCell} 的实例数 == 计划`);
  }
  const st = layer.stats();
  eq(st.meshCount, planned.length, 'stats.meshCount');
  eq(st.cellCount, planned.length, 'stats.cellCount');
  eq(st.instanceCount, all.length, 'stats.instanceCount');
});

test('FND470-3 每个实例与单个 Sprite 的位置 / 缩放 / 图集格逐项相等(口径同 FND276-10)', () => {
  const { layer } = newRig();
  const groups = layout();
  fill(layer, groups);
  layer.flush();
  const up = new THREE.Vector3().setFromMatrixColumn(PB.propBillboardBasis(), 1);
  const lift = 0.5 - SPRITE_CENTER_Y;
  const actual = posesOf(layer);
  const all = groups.flatMap(([, items]) => items);
  eq(actual.length, all.length, '前提:实例数 == 立牌条数');
  for (const it of all) {
    const h = it.kind === 'vegetation' ? PROP_VEG_HEIGHT_WORLD : (it.heightPx / ATLAS_PX_PER_CELL) * SPRITE_CELL_WORLD;
    const want = { x: it.x + 0.5 + up.x * lift * h, y: it.y + 0.5 + up.y * lift * h, z: it.z + up.z * lift * h };
    const at = actual.findIndex((a) =>
      Math.abs(a.px - want.x) < 1e-4 && Math.abs(a.py - want.y) < 1e-4 && Math.abs(a.pz - want.z) < 1e-4);
    ok(at >= 0, `(${it.x},${it.y},${it.z}) 找得到对应实例`);
    const a = actual[at]!;
    near(a.h, h, 1e-4, `高 == Sprite 的 h(${it.kind})`);
    near(a.w, h * PROP_SPRITE_ASPECT_X, 1e-4, '宽 == h × 0.92');
    eq(a.cell, it.atlasCell, '实例落在自己图集格的那一批里');
    actual.splice(at, 1);
  }
  eq(actual.length, 0, '一一对应,没有多出来的实例');
  for (const mesh of layer.meshes()) {
    const cell = Number(mesh.name.slice(PB.PROP_INSTANCED_NAME_PREFIX.length));
    const r = offsetRepeatOfCell(cell);
    const tex = (mesh.material as any).map;
    near(tex.offset.x, r.offsetU, 1e-9, `格 ${cell} 的 offset.x`);
    near(tex.offset.y, r.offsetV, 1e-9, `格 ${cell} 的 offset.y`);
    near(tex.repeat.x, r.repeatU, 1e-9, `格 ${cell} 的 repeat.x`);
    near(tex.repeat.y, r.repeatV, 1e-9, `格 ${cell} 的 repeat.y`);
  }
});

test('FND470-4 mesh.position 为 0、包围球覆盖全部实例、视锥裁剪开着(批原点已揉进实例矩阵)', () => {
  const { layer } = newRig();
  fill(layer);
  layer.flush();
  for (const mesh of layer.meshes()) {
    eq(mesh.position.x === 0 && mesh.position.y === 0 && mesh.position.z === 0, true, `${mesh.name} 的 position 为 0(世界 == 局部)`);
    ok(mesh.boundingSphere !== null, `${mesh.name} 已算包围球(不算 ⇒ 裁剪读单位面的 1×1 球,批一出视口整批消失)`);
    ok(mesh.frustumCulled === true, '视锥裁剪保持开启');
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      ok(p.distanceTo(mesh.boundingSphere!.center) <= mesh.boundingSphere!.radius + 1e-4, `${mesh.name} 第 ${i} 个实例在包围球里`);
    }
  }
});

test('FND470-5 超出实例封顶:place 返回 false、overCap 计数、failure()=over-cap;坏图集格不算超封顶', () => {
  const { layer } = newRig({ budget: 5 });
  const items = [lamp(1, 1), lamp(2, 1), lamp(3, 1), fire(4, 1), fire(5, 1), veg(6, 1), lamp(7, 1), fire(8, 1)];
  const res = items.map((it) => layer.place('0,0', it));
  eq(res.slice(0, 5).every((b) => b), true, '前 5 条在封顶内 ⇒ 登记成功');
  eq(res.slice(5).some((b) => b), false, '后 3 条超封顶 ⇒ 全部 false');
  const st = layer.stats();
  eq(st.budget, 5, 'stats.budget == 传入的封顶');
  eq(st.instanceCount, 5, '实例数停在封顶');
  eq(st.overCap, 3, '★ 超封顶的次数有读数(不是静默丢)');
  eq(layer.failure(), 'over-cap', '★ failure() 给出回落原因,boot 据此回落到 Sprite 路径');

  const fresh = newRig({ budget: 5 }).layer;
  eq(fresh.place('0,0', { ...lamp(1, 1), atlasCell: -1 }), false, '图集格 < 0 ⇒ false');
  eq(fresh.place('0,0', { ...lamp(1, 1), atlasCell: 1.5 }), false, '图集格非整数 ⇒ false');
  eq(fresh.stats().overCap, 0, '★ 坏图集格不算「超封顶」');
  eq(fresh.failure(), '', '坏图集格不触发回落');
  eq(fresh.stats().instanceCount, 0, '坏图集格不占实例名额');
});

test('FND470-6 块下行增量:只重建涉及的图集格;没涉及的格 mesh 对象原样不动;内容不变的重放不重建', () => {
  const { layer } = newRig();
  fill(layer);
  eq(layer.flush(), 3, '前提:首次建 3 格');
  eq(layer.flush(), 0, '没脏 ⇒ flush 不做事');
  const mL = meshOfCell(layer, CELL_L)!;
  const mF = meshOfCell(layer, CELL_F)!;
  const mV = meshOfCell(layer, CELL_V)!;
  const r0 = layer.stats().rebuilds;

  const gone = layer.removeChunk('1,0');
  eq(gone.count, 2, 'removeChunk 返回摘掉的实例数(boot 用它扣 propSpriteTotal)');
  eq(gone.veg, 0, '返回里的植被数(boot 用它扣 propVegTotal)');
  eq(layer.flush(), 1, '★ 只动了篝火那一格 ⇒ 只重建 1 格');
  eq(meshOfCell(layer, CELL_F), undefined, '篝火格空了 ⇒ mesh 摘掉');
  eq(mF.parent, null, '旧篝火 mesh 已从场景摘下');
  ok(meshOfCell(layer, CELL_L) === mL, '★ 路灯格 mesh 对象原样不动');
  ok(meshOfCell(layer, CELL_V) === mV, '★ 植被格 mesh 对象原样不动');
  eq(layer.stats().rebuilds - r0, 1, 'rebuilds 累计 +1');

  const gone2 = layer.removeChunk('0,1');
  eq(gone2.count, 2, '第三块有 2 个实例');
  eq(gone2.veg, 1, '其中植被 1 个');
  eq(layer.flush(), 2, '路灯格少一个、植被格没了 ⇒ 重建 2 格');
  const mL2 = meshOfCell(layer, CELL_L)!;
  ok(mL2 !== mL, '路灯格内容变了 ⇒ 新 mesh');
  ok(mL2.material === mL.material, '★ 同一图集格重建 ⇒ 复用同一个批材质(材质按格缓存;不缓存则每次重建都新建材质与贴图,旧的没人 dispose,会漏)');
  eq(mL2.count, 2, '新路灯 mesh 只剩 2 个实例');
  eq(mV.parent, null, '植被格空了 ⇒ 旧 mesh 摘掉');

  /* 同一块「先摘后建」且内容没变(applyTerrainChunks 对同块重发的真实路径) */
  eq(layer.removeChunk('0,0').count, 2, '摘第一块');
  ok(layer.place('0,0', lamp(3, 5, 1)) && layer.place('0,0', lamp(4, 5, 2)), '原样放回');
  eq(layer.flush(), 0, '★ 先摘后建但内容没变 ⇒ 一个格都不重建');
  ok(meshOfCell(layer, CELL_L) === mL2, '★ 路灯 mesh 仍是同一个对象(与 FND276「同名立牌保持原对象」同精神)');
  eq(layer.removeChunk('9,9').count, 0, '摘一个不存在的块 ⇒ 0,且不抛');
  eq(layer.flush(), 0, '摘不存在的块不把任何格标脏');
});

test('FND470-7 夜间乘色:setTint 作用到全部批材质;新格以最近一次乘色出生;不持有调用方的 Color 引用', () => {
  const { layer } = newRig();
  fill(layer);
  layer.flush();
  const white = new THREE.Color(1, 1, 1);
  for (const m of layer.meshes()) ok((m.material as any).color.equals(white), `${m.name} 白天读数 = 白`);

  const night = new THREE.Color(0.35, 0.4, 0.7);
  const want = night.clone();
  layer.setTint(night);
  for (const m of layer.meshes()) ok((m.material as any).color.equals(want), `${m.name} 夜里读数 = 夜色`);

  night.setRGB(1, 1, 1);
  ok(layer.place('2,2', chest(40, 40)), '放一个新图集格的立牌');
  eq(layer.flush(), 1, '新格建 1 个 mesh');
  const born = meshOfCell(layer, cellIndexFromId(CHEST))!;
  ok((born.material as any).color.equals(want), '★ 夜里新出现的格以最近一次乘色出生(不以白色亮相)');
  ok(!(born.material as any).color.equals(white), '且不是白色(调用方改了自己的 Color 不影响批层)');

  layer.setTint(white);
  for (const m of layer.meshes()) ok((m.material as any).color.equals(white), `${m.name} 回到白天读数`);
});

test('FND470-8 同一张图集只占一个 Source:每格一个 Texture、共用 Source、各自 offset/repeat', () => {
  const { layer } = newRig();
  fill(layer);
  layer.flush();
  const texs = layer.meshes().map((m) => (m.material as any).map);
  eq(new Set(texs).size, texs.length, '每格一个 Texture 对象(offset/repeat 存在 Texture 上,不能共用)');
  const src = texs[0].source;
  for (const t of texs) {
    ok(t.source === src, '★ 所有格的 Texture 共用同一个 Source(GL 侧按 Source 缓存上传,避免每格各占一份整张图集)');
    eq(t.version, 1, 'Texture 已标「需要上传」(version 1)');
    eq(t.magFilter, THREE.NearestFilter, '与 propMaterialOf 同口径:Nearest');
    eq(t.generateMipmaps, false, '不生成 mipmap');
    eq(t.colorSpace, THREE.SRGBColorSpace, 'sRGB');
  }
  eq(src.version, 1, '★ 共享 Source 的 version 恒为 1(每多一格就 +1 ⇒ 整张图集反复重传)');
  ok(layer.place('2,2', chest(40, 40)), '再加一个新格');
  layer.flush();
  eq(src.version, 1, '新格出现后共享 Source 的 version 仍是 1');
});

test('FND470-9 回收:mesh / geometry / 材质 / 贴图各 dispose 一次,场景里不留批对象,之后 place 拒绝', () => {
  const { scene, layer } = newRig();
  fill(layer);
  layer.flush();
  const n = layer.meshes().length;
  const hits = { mesh: 0, geo: 0, mat: 0, tex: 0 };
  for (const m of layer.meshes()) {
    m.addEventListener('dispose', () => { hits.mesh += 1; });
    m.geometry.addEventListener('dispose', () => { hits.geo += 1; });
    (m.material as any).addEventListener('dispose', () => { hits.mat += 1; });
    (m.material as any).map.addEventListener('dispose', () => { hits.tex += 1; });
  }
  layer.dispose();
  eq(hits.mesh, n, '每个 mesh 派发一次 dispose(释放 instanceMatrix 的 GL 缓冲)');
  eq(hits.geo, n, '每份 geometry 释放一次');
  eq(hits.mat, n, '★ 批层自己的材质释放一次');
  eq(hits.tex, n, '★ 批层自己的贴图释放一次');
  eq(scene.children.length, 0, '场景里不留批对象');
  eq(layer.meshes().length, 0, 'meshes() 清空');
  eq(layer.stats().meshCount, 0, 'stats.meshCount 归零');
  eq(layer.place('0,0', lamp(1, 1)), false, 'dispose 之后 place 拒绝(不会把东西登记进一个已死的层)');
});

test('FND470-10 disposePropInstanced 要派发 mesh 的 dispose 事件,且仍不释放共享材质', () => {
  const scene = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial();
  let matDisp = 0;
  mat.addEventListener('dispose', () => { matDisp += 1; });
  const meshes = PB.buildPropInstanced(planPropBatches([lamp(1, 1), fire(2, 2)]), () => mat);
  eq(meshes.length, 2, '前提:两格两个 mesh');
  let meshDisp = 0;
  for (const m of meshes) { scene.add(m); m.addEventListener('dispose', () => { meshDisp += 1; }); }
  eq(PB.disposePropInstanced(meshes), 2, '返回释放的 geometry 份数');
  eq(meshDisp, 2, '★ 每个 mesh 派发一次 dispose(r169 的 InstancedMesh 有 dispose();不派发 ⇒ 每次重建漏一份 instanceMatrix 缓冲)');
  eq(matDisp, 0, '共享材质不被释放');
  eq(scene.children.length, 0, '已摘父');
});

test('FND470-11 批材质是单面:每个实例的行列式 > 0、+Z 法线朝向相机(three 的剔除看不到实例矩阵,基若是左手系单面会整批消失)', () => {
  const { layer } = newRig();
  fill(layer);
  layer.flush();
  ok(layer.meshes().length > 0, '前提:有批 mesh');
  const toCam = cameraOffsetDirection();
  const m = new THREE.Matrix4();
  const nrm = new THREE.Vector3();
  let seen = 0;
  for (const mesh of layer.meshes()) {
    eq((mesh.material as any).side, THREE.FrontSide, `★ ${mesh.name} 的批材质是单面(FrontSide):双面会把「基是左手系」这类错藏起来`);
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, m);
      ok(m.determinant() > 0, `${mesh.name} 第 ${i} 个实例矩阵行列式 > 0(< 0 ⇒ 绕序翻转,单面材质下整个实例被剔除)`);
      /* PlaneGeometry 的法线是 +Z,实例矩阵的第三列就是它在世界里的朝向(缩放只改长度) */
      nrm.setFromMatrixColumn(m, 2).normalize();
      ok(nrm.x * toCam.x + nrm.y * toCam.y + nrm.z * toCam.z > 0.999, `${mesh.name} 第 ${i} 个实例的法线朝向相机`);
      seen += 1;
    }
  }
  eq(seen, layout().flatMap(([, items]) => items).length, '每个实例都被检查过');
});

test('FND470-12 建 mesh 失败:flush 不向外抛、记 build-failed:<格>、skippedCells 累加、场景里不留半成品', () => {
  /* 父节点的 add 抛错 ⇒ 落进 flush 里 try/catch 的 catch 分支(真 THREE.Scene 的 add 不会抛,这里只为走到那条分支) */
  const thrower = { add: () => { throw new Error('parent.add 炸了'); }, remove: () => {}, children: [] as unknown[] };
  const { layer } = newRig({ parent: thrower });
  fill(layer, [['0,0', [lamp(3, 5, 1)]]]);
  let threw = false;
  try { layer.flush(); } catch { threw = true; }
  ok(!threw, '★ flush 不向外抛(高频路径上一个坏格不该打断整帧)');
  eq(layer.failure(), `build-failed:${CELL_L}`, '★ 失败原因 = build-failed:<图集格>(boot 据此回落到 Sprite 路径;不记 ⇒ 静默少画一格)');
  eq(layer.stats().skippedCells, 1, '★ skippedCells 累加 1(有实例却没建出 mesh 的格)');
  eq(layer.stats().meshCount, 0, '没有登记任何 mesh');
});

test('FND470-13 层 dispose 幂等:连调两次,mesh / geometry / 材质 / 贴图各只派发一次 dispose', () => {
  const { layer } = newRig();
  fill(layer);
  eq(layer.flush(), 3, '前提:首次建 3 格');
  const meshes = layer.meshes().slice() as any[];
  eq(meshes.length, 3, '前提:3 个批 mesh');
  const n = { mesh: 0, geo: 0, mat: 0, tex: 0 };
  for (const m of meshes) {
    m.addEventListener('dispose', () => { n.mesh += 1; });
    m.geometry.addEventListener('dispose', () => { n.geo += 1; });
    m.material.addEventListener('dispose', () => { n.mat += 1; });
    if (m.material.map) m.material.map.addEventListener('dispose', () => { n.tex += 1; });
  }
  layer.dispose();
  layer.dispose();
  eq(n.mesh, 3, '★ mesh 的 dispose 事件每个只一次(二次 dispose 不重复释放)');
  eq(n.geo, 3, '★ geometry 每个只释放一次');
  eq(n.mat, 3, '★ 材质每个只释放一次');
  eq(n.tex, 3, '★ 贴图每个只释放一次');
  eq(layer.stats().meshCount, 0, '回收后 meshCount 为 0');
});

test('FND470-14 层的实例封顶高于默认值时,flush 把「层的封顶」传给批计划:登记 16500 个实例、封顶 20000 ⇒ 一个都不丢', () => {
  /* 层封顶与 planPropBatches 的默认封顶同为 PROP_INSTANCE_BUDGET(16384),默认配置下两者不可区分;
     只有层封顶 > 默认值时,flush 里漏传 `maxInstances` 才会被默认值截到 16384。 */
  const N = PROP_INSTANCE_BUDGET + 116;
  const { layer } = newRig({ budget: PROP_INSTANCE_BUDGET + 3616 });
  let accepted = 0;
  for (let i = 0; i < N; i += 1) {
    if (layer.place('0,0', lamp(i % 200, Math.floor(i / 200)))) accepted += 1;
  }
  eq(accepted, N, '前提:16500 条全部登记成功(层封顶 20000 > 16500)');
  eq(layer.stats().instanceCount, N, '前提:层里登记的实例数 == 16500');
  eq(layer.flush(), 1, '前提:全是同一个图集格 ⇒ 重建 1 格');
  const meshes = layer.meshes() as any[];
  eq(meshes.length, 1, '前提:1 个批 mesh');
  eq(meshes[0].count, N, '★ mesh 的实例数 == 登记数(flush 漏传层封顶 ⇒ 被默认 16384 截断,树 / 灯静默少画 116 个)');
});

report('WS-FND-470');
