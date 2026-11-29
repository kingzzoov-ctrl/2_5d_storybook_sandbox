/**
 * 脚底接触阴影层:全场所有立牌的阴影合成**一个** InstancedMesh ⇒ 一次 draw call,
 * 与场上有多少个人、怪、NPC 无关(一个立牌一个阴影 Mesh 会让老手机的 draw call 随人数线性增长)。
 *
 * 用法:每帧 `begin()` → 逐个 `add(x, y, z, 半径)` → `end()`。超过容量的阴影被丢弃并计数,
 * 不扩容也不抛错:「少画一个阴影」是可接受的降级,「某一帧抛错」不是。
 * 阴影贴图是程序化的 32×32 软边圆盘(`stage/sprite_fx.shadowRgba`,4KB、逐字节确定),
 * 不新增位图文件;创建失败(例如没有 WebGL 的环境)返回 null,调用方按「没有阴影」继续。
 */
// @ts-expect-error three 没有类型声明文件(与 prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import { SHADOW_ALPHA, SHADOW_TEX_SIZE, shadowRgba } from '../stage/sprite_fx.ts';

/** 阴影容量:一屏里的玩家 + 怪 + NPC 远低于它。 */
export const SHADOW_CAPACITY = 128;
/** 阴影抬离地面的高度(格):贴着地面会与地形共面闪烁。 */
export const SHADOW_LIFT = 0.04;

export interface ContactShadows {
  readonly mesh: THREE.InstancedMesh;
  /** 本帧已登记数与被丢弃数(自检与判据读它)。 */
  readonly stats: { count: number; dropped: number };
  /** 调试用:差分截图关掉这一层;关了之后 `end()` 一律不显示。 */
  enabled: boolean;
  begin(): void;
  /** 登记一个阴影:圆心 (x, y, z) 是脚下的地面点,radius 是半径(格)。坏数静默忽略。 */
  add(x: number, y: number, z: number, radius: number): void;
  end(): void;
  dispose(): void;
}

/** 失败只 warn 一次:每帧 warn 会把控制台刷满,真正的错误反而淹没。 */
let warned = false;

export function createContactShadows(scene: THREE.Scene, capacity: number = SHADOW_CAPACITY): ContactShadows | null {
  try {
    const tex = new THREE.DataTexture(shadowRgba(), SHADOW_TEX_SIZE, SHADOW_TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    const geometry = new THREE.PlaneGeometry(1, 1);
    /* depthWrite 关:半透明的阴影不该挡住后画的立牌;depthTest 开:被地形、墙体挡住的脚不会透出阴影。 */
    const material = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: SHADOW_ALPHA, depthWrite: false });
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = 'contact_shadows';
    /* 实例逐帧搬动,three 缓存的包围球只在第一次算:开着剔除会让阴影在镜头移走后凭空消失。 */
    mesh.frustumCulled = false;
    /* 先于所有半透明立牌绘制:立牌的像素叠在阴影上,而不是阴影盖在脚上。 */
    mesh.renderOrder = -1;
    mesh.count = 0;
    mesh.visible = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    const stats = { count: 0, dropped: 0 };
    let enabled = true;
    return {
      mesh,
      stats,
      get enabled(): boolean { return enabled; },
      set enabled(v: boolean) { enabled = v; },
      begin: (): void => {
        stats.count = 0;
        stats.dropped = 0;
      },
      add: (x: number, y: number, z: number, radius: number): void => {
        if (!Number.isFinite(x + y + z + radius) || radius <= 0) return;
        if (stats.count >= capacity) {
          stats.dropped += 1;
          return;
        }
        /* 直接写列主序矩阵:平铺在 XY 平面(z 向上),缩放 = 直径,平移 = 脚下的地面点。
           比逐个 compose 少一次对象分配,每帧几十个实体也不产生垃圾。 */
        const a = mesh.instanceMatrix.array as Float32Array;
        const o = stats.count * 16;
        const d = radius * 2;
        a[o] = d; a[o + 1] = 0; a[o + 2] = 0; a[o + 3] = 0;
        a[o + 4] = 0; a[o + 5] = d; a[o + 6] = 0; a[o + 7] = 0;
        a[o + 8] = 0; a[o + 9] = 0; a[o + 10] = 1; a[o + 11] = 0;
        a[o + 12] = x; a[o + 13] = y; a[o + 14] = z + SHADOW_LIFT; a[o + 15] = 1;
        stats.count += 1;
      },
      end: (): void => {
        mesh.count = stats.count;
        /* 一个阴影都没有时整层不画:连那一次 draw call 也省掉。 */
        mesh.visible = enabled && stats.count > 0;
        mesh.instanceMatrix.needsUpdate = true;
      },
      dispose: (): void => {
        scene.remove(mesh);
        geometry.dispose();
        material.dispose();
        tex.dispose();
        mesh.dispose();
      },
    };
  } catch (err) {
    if (!warned) {
      warned = true;
      console.warn('[contact_shadows] 阴影层创建失败,按"没有阴影"继续:', err);
    }
    return null;
  }
}
