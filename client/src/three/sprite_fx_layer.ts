/**
 * 立牌表现层(three 侧):行走摇摆 / 弹跳 / 压扁拉长 / 受击闪白 / 昼夜乘色。
 *
 * 为什么给每个被管的立牌换一份**自己的材质**:图集立牌的材质按图集格缓存、被许多立牌共用
 * (`boot.ts` 的 `propMaterialOf`),直接改共享材质的 rotation / color 会让所有同款立牌一起歪、一起闪。
 * 克隆只复制材质对象,贴图仍是同一份 ⇒ 不多占显存;立牌本来就是一只一次 draw call,所以 draw call 数不变。
 * 曲线与步态跟踪在 `stage/sprite_fx.ts`(纯函数),本文件只负责把结果写到立牌上。
 *
 * 调用约定:每帧 `beginFrame()` → 对每个立牌 `step()` → `endFrame()`(清掉本帧没出现的键)。
 * 弹跳叠在「调用方摆好的高度」上:调用方每帧重摆 position(玩家 / 野怪)或只摆一次(NPC)都行 ——
 * 本层记下自己上次写进 z 的值与其中叠的弹跳量,发现 z 没被重摆就先扣掉上次叠的,免得一帧一帧累加、立牌一路飘高。
 * 缩放不同:`boot.ts` 只在建立与换皮时写 scale,所以本层记「基准尺寸」,每帧写 基准 × 姿态;
 * 发现别人改了 scale(换皮)就重新取基准,不会把压扁后的值当成基准。
 * 摇摆走 `SpriteMaterial.rotation`:three 的精灵绕 `center`(脚下锚点)旋转,脚始终踩在原地。
 */
// @ts-expect-error three 没有类型声明文件(与 prop_batch.ts 同一处理,不是笔误)
import * as THREE from 'three';
import {
  COVER_OPACITY, actorArtFrame, bossArt, covers, entityArt, playerArt,
  type ActorArtSpec, type ViewCard,
} from '../stage/actor_art.ts';
import {
  hitFlash, makeWalkTrack, stepWalkTrack, walkPoseInto, type WalkPose, type WalkTrack,
} from '../stage/sprite_fx.ts';

/** 命中瞬间的颜色倍率增量:线性空间里乘 (1 + 3),贴图亮部冲到饱和、描边仍是深色,读起来就是「闪白」。 */
export const FLASH_BOOST = 3;

interface Slot {
  track: WalkTrack;
  pose: WalkPose;
  /** 本层给这个立牌克隆的材质;`null` = 还没接管。 */
  own: THREE.SpriteMaterial | null;
  /** 基准颜色(线性):有贴图的材质恒为白(颜色由贴图决定),无贴图的色块沿用它自己的颜色。 */
  baseR: number;
  baseG: number;
  baseB: number;
  /** 基准尺寸,以及本层上一次写进去的尺寸(用来识别「别人改了 scale」,即换皮)。 */
  baseSx: number;
  baseSy: number;
  wroteSx: number;
  wroteSy: number;
  /** 本层上一次写进 position.z 的值,以及其中叠的弹跳量(用来识别「调用方没重摆位置」,见 step)。 */
  wroteZ: number;
  wroteBob: number;
  lastHp: number;
  hitAtMs: number;
  seen: number;
}

export interface SpriteFx {
  readonly stats: { tracked: number };
  /** 昼夜乘色:三个分量是 sRGB 显示值(与光照 / 雾 / 天色同一口径),内部转线性再乘。 */
  setTint(r: number, g: number, b: number): void;
  beginFrame(): void;
  /**
   * `x, y` 是格坐标(只用来量步速与步距),`hp` 比上一帧小 ⇒ 判为受击;坏数不触发。
   * 返回立牌的**基准宽度**(未被压扁 / 拉长的宽,世界单位):调用方拿它定脚底阴影的大小,
   * 阴影不该跟着一步一步的压扁抖动。
   */
  step(key: string, sp: THREE.Sprite, x: number, y: number, hp: number, nowMs: number, dtSec: number): number;
  endFrame(): void;
  dispose(): void;
}

function makeSlot(): Slot {
  return {
    track: makeWalkTrack(),
    pose: { bob: 0, sway: 0, sx: 1, sy: 1 },
    own: null,
    baseR: 1,
    baseG: 1,
    baseB: 1,
    baseSx: 1,
    baseSy: 1,
    wroteSx: Number.NaN,
    wroteSy: Number.NaN,
    wroteZ: Number.NaN,
    wroteBob: 0,
    lastHp: Number.NaN,
    hitAtMs: Number.NEGATIVE_INFINITY,
    seen: -1,
  };
}

export function createSpriteFx(): SpriteFx {
  const slots = new Map<string, Slot>();
  const stats = { tracked: 0 };
  const tintScratch = new THREE.Color();
  let tr = 1;
  let tg = 1;
  let tb = 1;
  let frame = 0;

  /** 接管(或重新接管)一个立牌的材质:别人换了材质就丢掉旧克隆,按新材质再克隆一份。 */
  const adopt = (s: Slot, sp: THREE.Sprite): void => {
    const src = sp.material;
    if (s.own !== null) s.own.dispose();
    const own = src.clone();
    s.own = own;
    if (src.map === null) {
      s.baseR = src.color.r;
      s.baseG = src.color.g;
      s.baseB = src.color.b;
    } else {
      s.baseR = 1;
      s.baseG = 1;
      s.baseB = 1;
    }
    if (!(sp.scale.x === s.wroteSx && sp.scale.y === s.wroteSy)) {
      s.baseSx = sp.scale.x;
      s.baseSy = sp.scale.y;
    }
    sp.material = own;
  };

  return {
    stats,
    setTint: (r: number, g: number, b: number): void => {
      if (!Number.isFinite(r + g + b)) return;
      tintScratch.setRGB(r, g, b, THREE.SRGBColorSpace);
      tr = tintScratch.r;
      tg = tintScratch.g;
      tb = tintScratch.b;
    },
    beginFrame: (): void => {
      frame += 1;
    },
    step: (key, sp, x, y, hp, nowMs, dtSec): number => {
      let s = slots.get(key);
      if (s === undefined) {
        s = makeSlot();
        slots.set(key, s);
      }
      s.seen = frame;
      if (sp.material !== s.own) adopt(s, sp);
      stepWalkTrack(s.track, x, y, dtSec);
      walkPoseInto(s.pose, s.track.phase, s.track.speed);
      if (Number.isFinite(hp)) {
        if (Number.isFinite(s.lastHp) && hp < s.lastHp) s.hitAtMs = nowMs;
        s.lastHp = hp;
      }
      const own = s.own as THREE.SpriteMaterial;
      const m = 1 + FLASH_BOOST * hitFlash(nowMs - s.hitAtMs);
      own.color.setRGB(s.baseR * tr * m, s.baseG * tg * m, s.baseB * tb * m);
      own.rotation = s.pose.sway;
      /* 调用方重摆了位置 ⇒ z 与上次写入值不同,直接以它为基准;调用方只摆了一次 ⇒ z 恰是上次写入值,
         先扣掉上次叠的弹跳再叠这次的。 */
      const z0 = sp.position.z === s.wroteZ ? s.wroteZ - s.wroteBob : sp.position.z;
      sp.position.z = z0 + s.pose.bob;
      s.wroteZ = sp.position.z;
      s.wroteBob = s.pose.bob;
      sp.scale.x = s.baseSx * s.pose.sx;
      sp.scale.y = s.baseSy * s.pose.sy;
      s.wroteSx = sp.scale.x;
      s.wroteSy = sp.scale.y;
      return s.baseSx;
    },
    endFrame: (): void => {
      for (const [k, s] of slots) {
        if (s.seen === frame) continue;
        if (s.own !== null) s.own.dispose();
        slots.delete(k);
      }
      stats.tracked = slots.size;
    },
    dispose: (): void => {
      for (const s of slots.values()) if (s.own !== null) s.own.dispose();
      slots.clear();
      stats.tracked = 0;
    },
  };
}

/**
 * 原画立牌的贴图层(取图名单与尺寸见 `stage/actor_art.ts`)。
 *
 * 每帧在特效层收尾之后调一次 `step`:给还没换皮的立牌换上原画,并在居民、Boss 或换过原画的野怪挡住玩家时让它半透明。
 * 特效层下一帧发现材质换了会按新材质重新克隆,所以同一张立牌只换一次皮;
 * 不透明度只改那份逐立牌克隆,不碰共享材质。图没到或加载失败时立牌保持图集格。
 */
export interface ActorArtLayer {
  step(
    player: THREE.Sprite, playerId: string,
    entities: ReadonlyMap<string, THREE.Sprite>, bosses: ReadonlyMap<string, THREE.Sprite>,
    camera: THREE.Camera, tint: THREE.Color,
    residents?: ReadonlyMap<string, THREE.Sprite>,
  ): void;
  dispose(): void;
}

interface Loaded { material: THREE.SpriteMaterial; width: number; height: number; }

export function createActorArtLayer(size: { character: number; mob: number; boss: number }): ActorArtLayer {
  /* 值为 null = 在途或加载失败:不重复发请求。 */
  const loaded = new Map<string, Loaded | null>();
  let closed = false;
  const view = new THREE.Vector3();

  const artOf = (url: string): Loaded | null => {
    const hit = loaded.get(url);
    if (hit !== undefined) return hit;
    if (typeof Image === 'undefined') return null;
    loaded.set(url, null);
    const img = new Image();
    img.onload = () => {
      if (closed) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.needsUpdate = true;
      const material = new THREE.SpriteMaterial({ map: tex, transparent: true });
      loaded.set(url, { material, width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => console.warn(`原画立牌加载失败:${url}`);
    img.src = url;
    return null;
  };

  const dress = (sp: THREE.Sprite, spec: ActorArtSpec, edge: number, tint: THREE.Color): void => {
    const art = artOf(spec.url);
    if (art === null) return;
    const frame = actorArtFrame(art.width, art.height, edge, spec.heightRatio);
    if (frame === null) return;
    art.material.color.copy(tint);
    sp.material = art.material;
    sp.scale.set(frame.width, frame.height, 1);
    sp.center.y = frame.centerY;
    sp.userData.headRatio = 1 - frame.centerY;
    /* 图集换皮那一步不许再盖回去。 */
    sp.userData.skinned = true;
    sp.userData.dressed = true;
  };

  /* Sprite 是视图空间里的公告牌,整张卡与锚点同深,所以按锚点深度比前后即可。 */
  const cardOf = (sp: THREE.Sprite, camera: THREE.Camera): ViewCard => {
    view.copy(sp.position).applyMatrix4(camera.matrixWorldInverse);
    return {
      x: view.x, y: view.y, depth: -view.z,
      width: sp.scale.x, height: sp.scale.y, centerX: sp.center.x, centerY: sp.center.y,
    };
  };

  return {
    step: (player, playerId, entities, bosses, camera, tint, residents): void => {
      // 先确定本人本帧的实际尺寸。换上原画时宽高和脚底锚点会同时改变。
      if (playerId !== '' && player.userData.dressed !== true) {
        dress(player, playerArt(playerId), size.character, tint);
      }
      /* 本人以外的立牌先调透明度(此刻 Boss 与野怪的材质是特效层的逐立牌克隆),再换皮。
         野怪只动换过原画的(色块自带 0.9,不归这一层管);别的玩家不淡。 */
      camera.updateMatrixWorld();
      const me = player.visible ? cardOf(player, camera) : null;
      const fade = (sp: THREE.Sprite): void => {
        sp.material.opacity = me !== null && covers(cardOf(sp, camera), me) ? COVER_OPACITY : 1;
      };
      // G91: both atlas and full-image residents use individual clones
      // after spriteFx.step. Hidden sprites can still have a shared material.
      if (residents) {
        for (const sp of residents.values()) if (sp.visible) fade(sp);
      }
      for (const sp of bosses.values()) fade(sp);
      for (const sp of entities.values()) {
        if (sp.userData.dressed === true && sp.userData.kind !== 'player') fade(sp);
      }
      for (const [key, sp] of entities) {
        if (sp.userData.dressed === true) continue;
        const kind = String(sp.userData.kind);
        const spec = entityArt(kind, String(sp.userData.label), key.slice(key.indexOf(':') + 1));
        if (spec !== null) dress(sp, spec, kind === 'player' ? size.character : size.mob, tint);
      }
      for (const [key, sp] of bosses) {
        const spec = bossArt(key);
        if (spec !== null && sp.userData.dressed !== true) dress(sp, spec, size.boss, tint);
      }
    },
    dispose: (): void => {
      closed = true;
      for (const a of loaded.values()) { a?.material.map?.dispose(); a?.material.dispose(); }
      loaded.clear();
    },
  };
}
