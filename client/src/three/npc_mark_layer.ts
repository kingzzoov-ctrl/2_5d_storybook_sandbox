/**
 * NPC 头顶任务标识层(three 侧):每种标识一个 InstancedMesh ⇒ 最多 4 次 draw call,
 * 带任务的 NPC 再多也不增加提交次数。
 *
 * 为什么不是「每个 NPC 一个 Sprite」:一个 Sprite 一次 draw call,老手机上 draw call 是第一瓶颈。
 * 实例要永远面向相机:每帧把相机矩阵的右 / 上 / 后三根轴直接写进实例矩阵(等价于 Sprite 的朝向,
 * 但整层只有一次提交)。位置由调用方给(标识的基准点),浮动在这里叠加,相位由调用方给 ⇒ 多个
 * NPC 的标识不会同步上下蹦。
 * 贴图是程序化的 32×32(`stage/npc_marks.markRgba`),不新增位图文件;创建失败返回 null,
 * 调用方按「没有头顶标识」继续。
 *
 * 材质刻意 depthTest 关、fog 关、最后画:标识是「信息层」不是场景里的物件,
 * 不该被相邻的立牌 / 墙体遮住,也不该在夜里被雾吃掉(任务提示在黑夜里恰恰更需要被看见)。
 */
// @ts-expect-error three 没有类型声明文件(与 prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { NPC_MARK_TEX_SIZE, NpcMark, markRgba } from '../stage/npc_marks.ts';

const TAU = Math.PI * 2;

/** 标识边长(世界单位;屏上约 24px × 缩放档):手机上看得清,又不压住 NPC 的脸。 */
export const MARK_WORLD_SIZE = 1.0;
/** 每种标识的实例容量:一屏里带任务的 NPC 远低于它;超出的丢弃并计数。 */
export const MARK_CAPACITY = 48;
/** 上下浮动的振幅(世界单位)与周期(毫秒):提示「这里有事」,又不分散注意力。 */
export const MARK_BOB_AMPLITUDE = 0.12;
export const MARK_BOB_PERIOD_MS = 1600;

export type DrawnMark = Exclude<NpcMark, typeof NpcMark.NONE>;
const DRAWN: readonly DrawnMark[] = [NpcMark.EXCLAIM, NpcMark.QUESTION, NpcMark.SCROLL, NpcMark.LOCK];

export interface NpcMarkLayer {
  readonly meshes: Readonly<Record<DrawnMark, THREE.InstancedMesh>>;
  /** 本帧登记数 / 被丢弃数 / 各类数量(自检与判据读它)。 */
  readonly stats: { total: number; dropped: number; byMark: Record<DrawnMark, number> };
  /** 调试用:差分截图关掉这一层;关了之后 `end()` 一律不显示。 */
  enabled: boolean;
  begin(): void;
  /** 登记一个标识:(x, y, z) 是标识的基准点(NPC 头顶),phase 是浮动相位。NONE 与坏数静默忽略。 */
  add(mark: NpcMark, x: number, y: number, z: number, phase: number): void;
  /** `cameraWorld` 传 `camera.matrixWorld.elements`;`nowMs` 由调用方注入,本层不读时钟。 */
  end(cameraWorld: ArrayLike<number>, nowMs: number): void;
  dispose(): void;
}

/**
 * `markRgba` 是「图像顺序」(第 0 行在上);DataTexture 的第 0 行对应 v = 0,即四边形的**下沿**。
 * 不翻的话标识是倒着的 —— 不报错、只有眼睛看得出,所以在上传前自己翻好,不去赌 flipY 对 DataTexture 生效。
 */
function flipRows(src: Uint8Array): Uint8Array {
  const n = NPC_MARK_TEX_SIZE;
  const row = n * 4;
  const out = new Uint8Array(src.length);
  for (let y = 0; y < n; y++) out.set(src.subarray(y * row, (y + 1) * row), (n - 1 - y) * row);
  return out;
}

/** 失败只 warn 一次:每帧 warn 会把控制台刷满,真正的错误反而淹没。 */
let warned = false;

export function createNpcMarkLayer(scene: THREE.Scene, capacity: number = MARK_CAPACITY): NpcMarkLayer | null {
  try {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const meshes = {} as Record<DrawnMark, THREE.InstancedMesh>;
    const pending = {} as Record<DrawnMark, Float32Array>;
    const byMark = {} as Record<DrawnMark, number>;
    const textures: THREE.DataTexture[] = [];
    const materials: THREE.MeshBasicMaterial[] = [];
    for (const mark of DRAWN) {
      const tex = new THREE.DataTexture(
        flipRows(markRgba(mark)), NPC_MARK_TEX_SIZE, NPC_MARK_TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType,
      );
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.generateMipmaps = false;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const material = new THREE.MeshBasicMaterial({
        map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false,
      });
      const mesh = new THREE.InstancedMesh(geometry, material, capacity);
      mesh.name = `npc_mark_${mark.toLowerCase()}`;
      /* 实例逐帧搬动,three 缓存的包围球只在第一次算:开着剔除会让标识在镜头移走后凭空消失。 */
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      mesh.count = 0;
      mesh.visible = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      textures.push(tex);
      materials.push(material);
      meshes[mark] = mesh;
      pending[mark] = new Float32Array(capacity * 4);
      byMark[mark] = 0;
    }
    /* 全部建好才进场景:中途抛错不会在场景里留下半层。 */
    for (const mark of DRAWN) scene.add(meshes[mark]);
    const stats = { total: 0, dropped: 0, byMark };
    let enabled = true;
    return {
      meshes,
      stats,
      get enabled(): boolean { return enabled; },
      set enabled(v: boolean) { enabled = v; },
      begin: (): void => {
        stats.total = 0;
        stats.dropped = 0;
        for (const mark of DRAWN) byMark[mark] = 0;
      },
      add: (mark, x, y, z, phase): void => {
        if (mark === NpcMark.NONE || !Number.isFinite(x + y + z + phase)) return;
        const n = byMark[mark];
        if (n >= capacity) {
          stats.dropped += 1;
          return;
        }
        const p = pending[mark];
        p[n * 4] = x;
        p[n * 4 + 1] = y;
        p[n * 4 + 2] = z;
        p[n * 4 + 3] = phase;
        byMark[mark] = n + 1;
        stats.total += 1;
      },
      end: (cam, nowMs): void => {
        const t = Number.isFinite(nowMs) ? (nowMs / MARK_BOB_PERIOD_MS) * TAU : 0;
        const S = MARK_WORLD_SIZE;
        const rx = cam[0]; const ry = cam[1]; const rz = cam[2];
        const ux = cam[4]; const uy = cam[5]; const uz = cam[6];
        const bx = cam[8]; const by = cam[9]; const bz = cam[10];
        for (const mark of DRAWN) {
          const mesh = meshes[mark];
          const n = byMark[mark];
          const a = mesh.instanceMatrix.array as Float32Array;
          const p = pending[mark];
          for (let i = 0; i < n; i++) {
            /* 沿相机「上」方向浮动:屏幕上是纯竖直的起伏,与相机俯角无关。 */
            const bob = MARK_BOB_AMPLITUDE * Math.sin(t + p[i * 4 + 3]);
            const o = i * 16;
            a[o] = rx * S; a[o + 1] = ry * S; a[o + 2] = rz * S; a[o + 3] = 0;
            a[o + 4] = ux * S; a[o + 5] = uy * S; a[o + 6] = uz * S; a[o + 7] = 0;
            a[o + 8] = bx; a[o + 9] = by; a[o + 10] = bz; a[o + 11] = 0;
            a[o + 12] = p[i * 4] + ux * bob;
            a[o + 13] = p[i * 4 + 1] + uy * bob;
            a[o + 14] = p[i * 4 + 2] + uz * bob;
            a[o + 15] = 1;
          }
          mesh.count = n;
          /* 一个标识都没有的那一类整层不画:连那一次 draw call 也省掉。 */
          mesh.visible = enabled && n > 0;
          mesh.instanceMatrix.needsUpdate = true;
        }
      },
      dispose: (): void => {
        for (const mark of DRAWN) {
          scene.remove(meshes[mark]);
          meshes[mark].dispose();
        }
        geometry.dispose();
        for (const m of materials) m.dispose();
        for (const t of textures) t.dispose();
      },
    };
  } catch (err) {
    if (!warned) {
      warned = true;
      console.warn('[npc_mark_layer] 头顶标识层创建失败,按"没有标识"继续:', err);
    }
    return null;
  }
}
