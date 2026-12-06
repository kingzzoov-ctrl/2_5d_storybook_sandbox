/**
 * WS-FND-190 / 把 `stage/obj_sprites.planPropBatches` 的**批计划**装成
 * `THREE.InstancedMesh` —— **一批一次 draw call**。
 *
 * ## 为什么需要这一层
 *
 * 改前世界里的立牌是**一个 `THREE.Sprite` 一个 draw call**:`three/boot.ts` 用
 * `SPRITE_BUDGET = 600` 按「立牌条数」封顶,而实测世界里已有 **615 条**立牌在画
 * ⇒ 密度被 draw call 次数而不是被 GPU 能力卡住,树/草只能稀疏地撒。
 *
 * 同一图集格的实例**共用同一份材质**(纹理 + `offset/repeat` 都相同)⇒ 可以一次画完。
 * 于是封顶口径从「立牌条数」换成「实例总数」(`obj_sprites.PROP_INSTANCE_BUDGET`),
 * 而 draw call 数变成**批数**(实测:几批到几十批)。
 *
 * ## 本模块只做「装配」,不做「规则」
 *
 * | 规则 | 在哪 |
 * |------|------|
 * | 哪一格该摆什么、多高、怎么分组、怎么封顶 | `stage/obj_sprites.ts`(**纯函数,有测试**) |
 * | 矩阵怎么填、怎么建 mesh、怎么回收 | 本文件(允许 import three) |
 *
 * 这个切分与 `assembly_math.ts` 的分层不变量同一条:`stage/**` 永不 import three,
 * 纯规则因此可以被 `node` 直接驱动的测试覆盖,而不是只能靠截图看。
 *
 * ## 实例矩阵的口径(这一层最容易写错的地方)
 *
 * 立牌面 = `PlaneGeometry(1, 1)`(单位方图,中心在原点,法线 `+Z`),
 * 每个实例的矩阵 = `compose(position, 四元数, scale)`,其中:
 *
 * ```
 * scale    = (高 × 0.92, 高, 1)            ← 宽高比与 boot.ts 的 Sprite 同源
 * 旋转     = propBillboardBasis(视线方向)   ← 列 = 屏幕右 / 屏幕上 / 朝相机
 * position = 批原点 + 批内偏移 + 屏幕上 × (0.5 − SPRITE_CENTER_Y) × 高
 * ```
 *
 * 三点理由,缺一条就会静默画歪:
 *
 * 1. **朝向必须是「屏幕轴」而不是 `lookAt`**:three 的 `Sprite` 用的是**相机自身的
 *    三个轴**,所以「一个 Sprite 长什么样」= 面贴在屏幕平面上。实例化以后没有
 *    逐实例 `lookAt` 的机会,而相机是**正交 + 固定俯仰/方位**(`iso_camera` 的
 *    35°/45°)⇒ 视线方向**处处相同** ⇒ 一个全局旋转基与逐实例 `lookAt`
 *    **完全等价**(正交投影下没有透视方向差)。这不是近似,是恒等。
 * 2. **锚点要抬到面心**:`Sprite.center = (0.5, 0.15)`(见 `SPRITE_CENTER_Y`)的含义是
 *    「`position` 落在立牌从底部往上 15% 处」。而 `PlaneGeometry` 的 `position`
 *    对齐的是**面心**(50%)⇒ 面心必须再往「屏幕上」抬 `(0.5 − 0.15) × 高 = 0.35 × 高`,
 *    否则整批立牌会**静默下沉 0.35 个立牌高**(脚埋进地里)。
 * 3. **`position` 与 `scale` 必须一起定**:只改高度不改锚点抬升,会得到
 *    「越高沉得越深」——一个只在截图里看得出来的错。
 *
 * ## 每实例高度不同怎么进同一批
 *
 * 高度**逐实例进矩阵**(`heights` 每个实例一个 float,`scale.y` 就是它)。
 * 单位面 `1×1` 是共享的几何体,所以「同一批里既有 2.6 格高的树又有 0.46 格高的
 * 草丛」没有任何问题:几何体只描述「一个方形面」,大小全在矩阵里。
 * 这正是 `PropBatch.heights` 存在的理由 —— 否则就得按高度再分组,把批数乘上去。
 *
 * ## 谁负责回收(接线时照这个写)
 *
 * ```
 * const meshes = buildPropInstanced(batches, materialOfCell);   // 每批一个
 * for (const m of meshes) scene.add(m);
 * // ……重建世界(换 chunk / 换世界)时:
 * disposePropInstanced(meshes);   // 摘父 + 释放 geometry;材质**不**由它释放
 * ```
 *
 * ★ WS-FND-470 订正:旧注释写「`InstancedMesh` 的实例数据随 geometry 一起释放、r169 没有 `dispose()`」,与现实不符
 * —— r169 的 `InstancedMesh.dispose()` 存在,它派发 'dispose' 事件,而渲染器**只在收到这个事件时**才释放
 * `instanceMatrix` 的 GL 缓冲(`WebGLObjects` 首次绘制该 mesh 时挂的监听)。只释放 geometry 不触发它 ⇒
 * 每重建一个批就漏一份实例缓冲,所以 `disposePropInstanced` 先 `mesh.dispose()` 再释放 geometry。
 * 材质是调用方**按格缓存**的共享对象,故 `buildPropInstanced` 与
 * `disposePropInstanced` 都**不碰**它。
 */

/* three 未随包发布类型声明(`node_modules/three` 里没有 `*.d.ts`)⇒ `tsc` 对这条
   import 报 TS7016。既有两处同因,且已登记在 `scripts/typecheck-baseline.json`:
     · `client/src/three/boot.ts:22`
     · `client/src/three/stage_assembly.ts:25`
   这里**不复用那条欠账**:基线指纹是 `${file}|${code}|${msg}`,带**文件路径**
   (`scripts/typecheck-baseline-audit.ts:102`)⇒ 多一个文件就是多一条指纹 ⇒
   改基线等于把「新增欠账」写成「存量」。
   故用指令就地豁免:
   ⚠️ 它**自带判据** —— 哪天 three 补上类型声明,这条指令会因为「没有错误可忽略」
   而报 TS2578 ⇒ 那时应当删掉它并改用真类型(而不是顺手再忽略一次)。 */
// @ts-expect-error three 没有类型声明文件(理由见上,不是笔误)
import * as THREE from 'three';

import { SPRITE_CENTER_Y, cameraOffsetDirection, offsetRepeatOfCell, type Vec3 } from '../stage/assembly_math.ts';
import {
  OBJ_SPRITE_FALLBACK_HEIGHT_WORLD,
  PROP_INSTANCE_BUDGET,
  PROP_SPRITE_ASPECT_X,
  planPropBatches,
  type ObjSpriteInput,
  type PropBatch,
} from '../stage/obj_sprites.ts';

/* ───────────────────────────── 对外契约 ───────────────────────────── */

/**
 * 图集格 → 材质。**必须按格缓存**(同一格的所有批共用一份):
 * 每次调用都新建材质会让「一批一次 draw call」变成「一批一次纹理上传」,
 * 把实例化省下来的开销又还回去。
 *
 * 返回 `null` 表示「这一格现在没有材质」(例如图集图片还没加载完)⇒ 对应批**跳过**。
 */
export type PropMaterialOfCell = (atlasCell: number) => THREE.Material | null;

/** 装配旋钮(全部有默认值) */
export interface PropBatchBuildOptions {
  /**
   * 立牌面朝向的**视线方向**(单位向量,由焦点指向相机)。
   * 默认 `assembly_math.cameraOffsetDirection()`(35°/45° 固定相机)。
   * 相机是正交的 ⇒ 全局一个方向与逐实例 `lookAt` 等价(见文件头第 1 条)。
   */
  faceDirection?: Vec3;
  /** mesh 名字前缀,默认 `PROP_INSTANCED_NAME_PREFIX`;名字里会带上图集格号,便于回查 */
  namePrefix?: string;
}

/** 批 mesh 的名字前缀:`prop_batch_<图集格号>` */
export const PROP_INSTANCED_NAME_PREFIX = 'prop_batch_';

/** 单位面:每实例 4 顶点 / 2 三角形(与 `three.PlaneGeometry(1, 1)` 一致) */
export const PROP_PLANE_VERTS = 4;

/* ───────────────────────────── 朝向基 ───────────────────────────── */

/**
 * 立牌面的旋转基:列为 **(屏幕右, 屏幕上, 朝相机)**,右手系。
 *
 * 与 three 的 `Sprite` 用的是同一套轴 —— Sprite 取相机自身的三个轴,而在
 * **正交固定相机**下那三个轴处处相同 ⇒ 这里算一次,所有实例共用。
 *
 * 算法:
 * ```
 * z = 视线方向(归一)
 * y = worldUp 去掉沿 z 的分量后归一            (屏幕上)
 * x = y × z                                    (屏幕右)
 * y = z × x                                    (正交化,保证右手系)
 * ```
 * `worldUp` 与视线平行时(理论上的正俯视)`(0,0,1)` 的投影会退化成零向量 ⇒
 * 依次换 `(1,0,0)`、`(0,1,0)` 再投一次;三次都退化只可能发生在 `z` 非单位向量时,
 * 此时直接用 `(0,1,0)` 收尾 —— **不抛异常,也不留 `NaN`**(高频路径上的坏方向
 * 应该退化成「朝向不对」而不是「整帧崩」)。
 */
export function propBillboardBasis(dir: Vec3 = cameraOffsetDirection()): THREE.Matrix4 {
  const zAxis = new THREE.Vector3(dir.x, dir.y, dir.z);
  if (!Number.isFinite(zAxis.lengthSq()) || zAxis.lengthSq() === 0) zAxis.set(0, 0, 1);
  zAxis.normalize();

  const up = new THREE.Vector3();
  for (const cand of [[0, 0, 1], [1, 0, 0], [0, 1, 0]]) {
    /* 投影:`up − (up·z)·z`(去掉了沿视线的分量 ⇒ 与面法线垂直) */
    up.set(cand[0], cand[1], cand[2]).addScaledVector(zAxis, -up.dot(zAxis));
    if (up.lengthSq() > 1e-12) break;
  }
  if (up.lengthSq() <= 1e-12) up.set(0, 1, 0);
  up.normalize();

  const xAxis = new THREE.Vector3().crossVectors(up, zAxis).normalize();
  const yAxis = new THREE.Vector3().crossVectors(zAxis, xAxis).normalize();
  return new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis);
}

/* ───────────────────────────── 建批 ───────────────────────────── */

/**
 * 批计划 → 批 mesh 列表。**返回数组里的每个对象对应一次 draw call**。
 *
 * ## 跳过条件(每一条都对应一种「画出来是错的」)
 *
 * | 条件 | 不跳会怎样 |
 * |------|-----------|
 * | `atlasCell < 0`(含非整数) | 去采样 `frameRectOfCell(-1)`(实为 `cellCoordsOf(-1)` ⇒ 列 `-1`)⇒ 取到**错位的图**,而且不报错 |
 * | `count === 0` | 建出一个什么都不画的对象 + 一次空调用,白占预算 |
 * | `offsets`/`heights` 长度不足 | 越界读 `undefined` ⇒ 矩阵里出现 `NaN` ⇒ **整批消失** |
 * | `materialOfCell` 返回 `null` | 材质为空 ⇒ three 走默认材质 ⇒ 白方块盖住地形 |
 *
 * 这些条件都属于「输入是坏数据」而不该是「抛异常」:高频路径上一个坏批不该打断整帧。
 *
 * ## 视锥裁剪
 *
 * 每个批**重算包围球**(`computeBoundingSphere()`)。不重算的话裁剪读的是
 * `PlaneGeometry` 的 1×1 单位球 ⇒ 批原点一离开视口,整批立牌会**一起消失**。
 *
 * ## 名下的所有权
 *
 * 返回的 mesh:`geometry` 由本模块新建(每批一份,不共享)⇒ **归调用方释放**;
 * `material` 由 `materialOfCell` 提供(调用方按格缓存)⇒ **仍归调用方**,
 * 本模块不释放、也不应被外部释放到别的批还在用的那份。回收见 `disposePropInstanced`。
 */
export function buildPropInstanced(
  batches: readonly PropBatch[],
  materialOfCell: PropMaterialOfCell,
  opts?: PropBatchBuildOptions,
): THREE.InstancedMesh[] {
  const out: THREE.InstancedMesh[] = [];
  if (batches.length === 0) return out;
  if (typeof materialOfCell !== 'function') return out;

  const basis = propBillboardBasis(opts?.faceDirection);
  const quat = new THREE.Quaternion().setFromRotationMatrix(basis);
  /* 屏幕上(世界方向)= 基的第二列。锚点落在实例位置、面心在锚点上方 ⇒ 见文件头第 2 条 */
  const up = new THREE.Vector3().setFromMatrixColumn(basis, 1);
  const anchorToCenter = 0.5 - SPRITE_CENTER_Y;
  const prefix = opts?.namePrefix ?? PROP_INSTANCED_NAME_PREFIX;

  /* 循环外复用的临时量(每实例 new 一个 Vector3/Matrix4 会在几千实例时变成 GC 压力) */
  const pos = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const m4 = new THREE.Matrix4();

  for (const b of batches) {
    if (!Number.isInteger(b.atlasCell) || b.atlasCell < 0) continue;
    if (b.count === 0) continue;
    if (b.offsets.length < b.count * 3 || b.heights.length < b.count) continue;
    const material = materialOfCell(b.atlasCell);
    if (material === null || material === undefined) continue;

    const geometry = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.InstancedMesh(geometry, material, b.count);
    mesh.name = `${prefix}${b.atlasCell}`;
    mesh.count = b.count;
    for (let i = 0; i < b.count; i += 1) {
      const hRaw = b.heights[i];
      /* 高度坏掉 ⇒ 兜底档(与 `obj_sprites.OBJ_SPRITE_FALLBACK_HEIGHT_WORLD` 同源)。
         为什么不是「跳过这个实例」:那会让 `count` 与矩阵里的实例数对不上 ——
         而 `InstancedMesh` 画的就是前 `count` 个 ⇒ 末位会画出一个**未初始化的单位面**
         (位于世界原点),比「矮了一点」难查得多。 */
      const h = Number.isFinite(hRaw) && hRaw > 0 ? hRaw : OBJ_SPRITE_FALLBACK_HEIGHT_WORLD;
      pos
        .set(
          b.originX + b.offsets[i * 3],
          b.originY + b.offsets[i * 3 + 1],
          b.originZ + b.offsets[i * 3 + 2],
        )
        .addScaledVector(up, anchorToCenter * h);
      scale.set(h * PROP_SPRITE_ASPECT_X, h, 1);
      m4.compose(pos, quat, scale);
      mesh.setMatrixAt(i, m4);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    out.push(mesh);
  }
  return out;
}

/* ───────────────────────────── 回收 ───────────────────────────── */

/**
 * 回收批 mesh:**从父节点摘下来 + 释放 geometry**。返回释放了几份 geometry
 * (调用方可以拿它断言「计划里的批都回收了」)。
 *
 * - `geometry` 由本模块释放:每个批一份 `PlaneGeometry`,不共享 ⇒ 释放它不影响别的批;
 * - **材质不在这里释放**:`materialOfCell` 返回的是调用方按格缓存的**共享**材质
 *   (多个批可能共用,甚至与别的立牌共用)⇒ 在这里 dispose 会让别的批整批变黑。
 *   它归缓存持有者统一回收。
 * - ★ WS-FND-470 订正:`InstancedMesh` 自己的 `dispose()` 要先调(它派发 'dispose' 事件,渲染器靠这个
 *   事件才释放 `instanceMatrix` 的 GL 缓冲);旧注释写「r169 没有 `dispose()`」与现实不符。
 */
export function disposePropInstanced(objects: readonly THREE.Object3D[]): number {
  let n = 0;
  for (const o of objects) {
    /* 结构类型而不是 `as THREE.Mesh`:调用方手里可能是 `Object3D[]`(例如它把 mesh
       混进了通用的场景对象列表),这里只用到「摘父」「mesh.dispose」与「geometry」三个能力。 */
    const mesh = o as {
      geometry?: { dispose?: () => void } | null;
      removeFromParent?: () => void;
      dispose?: () => void;
    };
    if (typeof mesh.removeFromParent === 'function') mesh.removeFromParent();
    /* ★ WS-FND-470:先派发 mesh 的 dispose(释放实例矩阵缓冲),再释放 geometry;不碰材质。 */
    if (typeof mesh.dispose === 'function') mesh.dispose();
    const g = mesh.geometry;
    if (g !== null && g !== undefined && typeof g.dispose === 'function') {
      g.dispose();
      n += 1;
    }
  }
  return n;
}

/* ═══════════ ★ WS-FND-470:批层 —— 把「批计划 + 批 mesh」装成一个**带状态**的装配器 ═══════════
 *
 * ## 为什么要这一层(`buildPropInstanced` 只是「一次性把计划变成 mesh」)
 *
 * 世界里的立牌会**按块增删**(块下行、预算窗口平移):每次都 `planPropBatches` 全量重算、
 * 全拆全建,等于把 WS-FND-276「只动变了的块」的成果又还回去。批层记住「每个块登记了哪些实例」
 * 与「每个图集格当前的批 mesh」,只重建**被改动涉及的图集格**,内容没变的格 mesh 对象原样不动。
 *
 * ## 三件被 WS-FND-190 留到接线时才暴露的事(都有判据钉住,见 `tests/WS-FND-470`)
 *
 * 1. **材质不能再是 `SpriteMaterial`**:它的着色器不读 `instanceMatrix`,放进 `InstancedMesh`
 *    什么都画不出来。批用 `MeshBasicMaterial`(同走 map / alphatest / 色彩空间 / 雾 的 include,
 *    色彩与雾的口径与 Sprite 一致)。
 * 2. **半透明边与排序**:three r169 里一个 `InstancedMesh` 只有**一个**排序键(包围球中心),
 *    批内实例按提交序画。若批是 `transparent: true`,它与玩家 / NPC / 怪(仍是 `Sprite`)共排时
 *    「树遮住该在树前面的人」只能靠这一个键蒙对。所以批走 `transparent: false` + `alphaTest` +
 *    `depthWrite: true`:进**不透明列表**、先于所有透明实体绘制,遮挡交给逐像素的深度缓冲。
 *    代价:半透明边被二值化(图集上按 alpha 误差量约 4%,见 findings 2.16)。
 * 3. **贴图只能上传一份**:`propMaterialOf` 给每个图集格 `new THREE.Texture(img)`,每个 `Texture`
 *    各带一个 `Source`,GL 侧按 `Source` 缓存 ⇒ 每个用到的格各占一整张 1280×1152 图集的显存。
 *    批层让所有格的 `Texture` **共用同一个 `Source`**(offset / repeat 存在 `Texture` 上,各格不同)。
 *
 * ## 回落不是静默的
 *
 * 任何一步失败(超封顶、材质建不起来、批 mesh 建不出来、WebGL 程序链接失败)都记进 `failure()`
 * (**第一条原因胜出**,之后不覆盖),由 `boot.ts` 读它并回落到 Sprite 路径、同时把原因写进 `summary()`。
 */

/**
 * 批材质的 `alphaTest`。取 0.5 的依据(量过):图集半透明像素 175489 个,阈值 0.5 时覆盖误差
 * Σ|α − 二值化后α| / Σα = 4.03%,在量过的 0.25 / 0.35 / 0.5 / 0.65 / 0.75 五档里最小。
 */
export const PROP_BATCH_ALPHA_TEST = 0.5;

/** 批材质名前缀(程序诊断的失败原因里带它,便于回查是哪一格)。 */
export const PROP_BATCH_MATERIAL_PREFIX = 'prop_batch_mat_';

/** 批层读程序诊断用的结构类型:`renderer.properties.get` 的返回里,批层只关心这几个字段。 */
export type PropProgramProperties = (material: THREE.Material) =>
  | { currentProgram?: { diagnostics?: { runnable?: boolean } | null } | null }
  | undefined;

export interface PropBatchLayerOptions {
  /** 批 mesh 挂在哪(通常是 `scene`) */
  parent: THREE.Object3D;
  /** 图集图片(`HTMLImageElement`;测试里可以是 `{ width, height }`) */
  image: unknown;
  /** 实例总数封顶,默认 `PROP_INSTANCE_BUDGET` */
  budget?: number;
  /** 立牌面朝向,默认固定相机方向 */
  faceDirection?: Vec3;
  /** 测试缝:造一份批材质。默认 `MeshBasicMaterial`(见上)。抛错 ⇒ 记 `material-failed:<格>` */
  makeMaterial?: (map: THREE.Texture, atlasCell: number) => THREE.Material;
}

export interface PropBatchLayerStats {
  /** 场景里的批 mesh 数(= draw call 近似:每批一次) */
  meshCount: number;
  /** 已登记的实例总数(含还没 flush 的) */
  instanceCount: number;
  /** 有实例的图集格数 */
  cellCount: number;
  budget: number;
  /** 因超封顶被拒的 `place` 次数(累计) */
  overCap: number;
  /** 材质建失败的次数(累计) */
  materialFailures: number;
  /** 有实例却没建出 mesh 的格次数(累计) */
  skippedCells: number;
  /** 重建(含「空了摘掉」)的格次数(累计) */
  rebuilds: number;
  /** 真的做过事的 `flush` 次数(累计;没脏的不算) */
  flushes: number;
}

export interface PropBatchLayer {
  /** 登记一个实例。图集格非法 / 超封顶 / 已 dispose ⇒ `false`。只改内存表,不碰场景。 */
  place(chunkKey: string, item: ObjSpriteInput): boolean;
  /** 摘掉一整块的实例;返回条数与其中植被条数(调用方据此扣自己的计数)。 */
  removeChunk(chunkKey: string): { count: number; veg: number };
  /** 把被改动涉及的图集格重建一次;返回重建的格数。没脏 ⇒ `0`,O(1)。 */
  flush(): number;
  /** 夜间乘色:写到全部批材质,并记住,之后新建的材质以它出生。 */
  setTint(color: THREE.Color): void;
  /** 第一条失败原因;`''` = 一切正常。 */
  failure(): string;
  /** 还有批材质没被渲染器编译过(没法判断它能不能跑) */
  probePending(): boolean;
  /** 读渲染器的程序诊断,链接失败 ⇒ 记 `program-failed:<材质名>`。返回当前 `failure()`。 */
  probe(propertiesOf: PropProgramProperties): string;
  meshes(): THREE.InstancedMesh[];
  stats(): PropBatchLayerStats;
  /** 摘 mesh、释放 geometry / 材质 / 贴图;之后 `place` 一律拒绝。 */
  dispose(): void;
}

/** 两份同一图集格的批计划是否逐项相同(相同 ⇒ 现有 mesh 原样留着)。 */
function samePropBatch(a: PropBatch, b: PropBatch): boolean {
  if (a.atlasCell !== b.atlasCell || a.count !== b.count || a.kind !== b.kind || a.mixedKind !== b.mixedKind) return false;
  if (a.originX !== b.originX || a.originY !== b.originY || a.originZ !== b.originZ) return false;
  if (a.offsets.length !== b.offsets.length || a.heights.length !== b.heights.length) return false;
  for (let i = 0; i < a.offsets.length; i += 1) if (a.offsets[i] !== b.offsets[i]) return false;
  for (let i = 0; i < a.heights.length; i += 1) if (a.heights[i] !== b.heights[i]) return false;
  return true;
}

export function createPropBatchLayer(opts: PropBatchLayerOptions): PropBatchLayer {
  const parent = opts.parent;
  const image = opts.image;
  const rawBudget = opts.budget === undefined ? PROP_INSTANCE_BUDGET : opts.budget;
  /* 与 `planPropBatches` 的口径一致:非有限数 ⇒ 0(什么都不收),其余取整不为负 */
  const budget = Number.isFinite(rawBudget) ? Math.max(0, Math.trunc(rawBudget)) : 0;
  const buildOpts: PropBatchBuildOptions = opts.faceDirection === undefined ? {} : { faceDirection: opts.faceDirection };
  const makeMaterial = opts.makeMaterial ?? ((map: THREE.Texture, cell: number): THREE.Material => {
    const m = new THREE.MeshBasicMaterial({
      map,
      transparent: false,
      alphaTest: PROP_BATCH_ALPHA_TEST,
      depthWrite: true,
      /* 单面(three 默认 FrontSide),不写 DoubleSide:three 的剔除只看 `mesh.matrixWorld` 的行列式,看不到实例矩阵,
         实例基若是左手系,单面会整批消失;双面则把这个错藏起来。基的右手性与法线朝向由 FND470-11 逐实例钉住。 */
    });
    m.name = `${PROP_BATCH_MATERIAL_PREFIX}${cell}`;
    return m;
  });

  /* 登记表:块 → 该块全部实例;图集格 → (块 → 该块在这一格的实例)。两张表是同一份数据的两个索引,
     `place` / `removeChunk` 是仅有的写入口,所以总是一致。 */
  const chunks = new Map<string, ObjSpriteInput[]>();
  const cells = new Map<number, Map<string, ObjSpriteInput[]>>();
  const dirty = new Set<number>();
  const cellMeshes = new Map<number, THREE.InstancedMesh>();
  const cellPlans = new Map<number, PropBatch>();
  const materials = new Map<number, THREE.Material>();
  const pendingProbe = new Set<THREE.Material>();
  const tint = new THREE.Color(1, 1, 1);

  /* 一张图集只占一份 GL 纹理:所有格的 Texture 共用这一个 Source,且它的 version 恒为 1。 */
  const sharedSource = new THREE.Source(image);
  sharedSource.needsUpdate = true;

  let total = 0;
  let disposed = false;
  let failureReason = '';
  let overCap = 0;
  let materialFailures = 0;
  let skippedCells = 0;
  let rebuilds = 0;
  let flushes = 0;

  const fail = (reason: string): void => {
    if (failureReason === '') failureReason = reason;
  };

  const materialOf: PropMaterialOfCell = (cell) => {
    const hit = materials.get(cell);
    if (hit !== undefined) return hit;
    if (disposed) return null;
    let tex: THREE.Texture | null = null;
    try {
      const { offsetU, offsetV, repeatU, repeatV } = offsetRepeatOfCell(cell);
      tex = new THREE.Texture(image);
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.offset.set(offsetU, offsetV);
      tex.repeat.set(repeatU, repeatV);
      /* 先标脏(这次 +1 落在 Texture 自带的临时 Source 上),再把 Source 换成共享的:
         `needsUpdate` 的 setter 会连带把 `source.version` 加一,换之前做 ⇒ 共享 Source 的 version 不被碰。 */
      tex.needsUpdate = true;
      tex.source = sharedSource;
      const made = makeMaterial(tex, cell);
      made.color?.copy(tint);
      materials.set(cell, made);
      pendingProbe.add(made);
      return made;
    } catch {
      if (tex !== null) tex.dispose();
      materialFailures += 1;
      fail(`material-failed:${cell}`);
      return null;
    }
  };

  const dropMesh = (cell: number): void => {
    const m = cellMeshes.get(cell);
    if (m === undefined) return;
    disposePropInstanced([m]);
    cellMeshes.delete(cell);
  };

  return {
    place(chunkKey, item) {
      if (disposed) return false;
      const cell = item.atlasCell;
      /* 坏图集格先于封顶判:它是「画不了」而不是「画不下」,不能触发回落。 */
      if (!Number.isInteger(cell) || cell < 0) return false;
      if (total >= budget) {
        overCap += 1;
        fail('over-cap');
        return false;
      }
      let list = chunks.get(chunkKey);
      if (list === undefined) { list = []; chunks.set(chunkKey, list); }
      list.push(item);
      let per = cells.get(cell);
      if (per === undefined) { per = new Map(); cells.set(cell, per); }
      let sub = per.get(chunkKey);
      if (sub === undefined) { sub = []; per.set(chunkKey, sub); }
      sub.push(item);
      total += 1;
      dirty.add(cell);
      return true;
    },

    removeChunk(chunkKey) {
      const list = chunks.get(chunkKey);
      if (list === undefined) return { count: 0, veg: 0 };
      chunks.delete(chunkKey);
      let veg = 0;
      const touched = new Set<number>();
      for (const it of list) {
        if (it.kind === 'vegetation') veg += 1;
        touched.add(it.atlasCell);
      }
      for (const cell of touched) {
        const per = cells.get(cell);
        if (per !== undefined) {
          per.delete(chunkKey);
          if (per.size === 0) cells.delete(cell);
        }
        dirty.add(cell);
      }
      total -= list.length;
      return { count: list.length, veg };
    },

    flush() {
      if (disposed || dirty.size === 0) return 0;
      flushes += 1;
      const todo = [...dirty].sort((a, b) => a - b);
      dirty.clear();
      let n = 0;
      for (const cell of todo) {
        const per = cells.get(cell);
        const items: ObjSpriteInput[] = [];
        if (per !== undefined) for (const sub of per.values()) for (const it of sub) items.push(it);
        const plan = items.length === 0 ? undefined : planPropBatches(items, { maxInstances: budget })[0];
        const old = cellPlans.get(cell);
        if (plan === undefined && old === undefined) continue;
        /* 内容没变(典型:同一块「先摘后建」但立牌一个没改)⇒ mesh 对象原样留着。 */
        if (plan !== undefined && old !== undefined && cellMeshes.has(cell) && samePropBatch(old, plan)) continue;
        dropMesh(cell);
        cellPlans.delete(cell);
        if (plan !== undefined) {
          try {
            const mesh = buildPropInstanced([plan], materialOf, buildOpts)[0];
            if (mesh === undefined) {
              skippedCells += 1;
              fail(`build-empty:${cell}`);
            } else {
              parent.add(mesh);
              cellMeshes.set(cell, mesh);
              cellPlans.set(cell, plan);
            }
          } catch {
            skippedCells += 1;
            fail(`build-failed:${cell}`);
          }
        }
        rebuilds += 1;
        n += 1;
      }
      return n;
    },

    setTint(color) {
      tint.copy(color);
      for (const m of materials.values()) m.color?.copy(tint);
    },

    failure() {
      return failureReason;
    },

    probePending() {
      return pendingProbe.size > 0;
    },

    probe(propertiesOf) {
      for (const m of pendingProbe) {
        const prog = propertiesOf(m)?.currentProgram;
        /* 这一帧没画过它(被视锥裁掉)⇒ 还没有程序,留到下一次再查。 */
        if (prog === undefined || prog === null) continue;
        pendingProbe.delete(m);
        /* r169 只在链接失败或有日志时才挂 `diagnostics`;`runnable === false` 才是真失败。 */
        if (prog.diagnostics?.runnable === false) fail(`program-failed:${m.name}`);
      }
      return failureReason;
    },

    meshes() {
      return [...cellMeshes.values()];
    },

    stats() {
      return {
        meshCount: cellMeshes.size,
        instanceCount: total,
        cellCount: cells.size,
        budget,
        overCap,
        materialFailures,
        skippedCells,
        rebuilds,
        flushes,
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      disposePropInstanced([...cellMeshes.values()]);
      cellMeshes.clear();
      cellPlans.clear();
      /* 材质与贴图是批层自己建的(与 boot 里 Sprite 路径共享的 `propMaterials` 无关)⇒ 在这里释放。 */
      for (const m of materials.values()) {
        m.map?.dispose();
        m.dispose();
      }
      materials.clear();
      pendingProbe.clear();
      chunks.clear();
      cells.clear();
      dirty.clear();
      total = 0;
    },
  };
}
