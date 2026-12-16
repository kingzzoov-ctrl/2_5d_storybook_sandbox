/** Detached CPU-renderable actor art for an opt-in R2 preview.
 *
 * Inputs are reviewed static artwork choices, not people, NPC projection,
 * wire data, authority or gameplay state. No scene, camera, loop, IO or V1
 * atlas is selected here. A future caller attaches the owned root explicitly.
 */
import {
  bindR2ActorAtlas, type R2AtlasCreatureLook, type R2AtlasHumanLook, type R2AtlasMaterial,
  type R2AtlasPngDecoder, type R2AtlasSprite, type R2AtlasTexture,
} from './r2_actor_atlas.ts';

export type R2ActorArtDraw =
  | { readonly source: 'r2-reviewed-static-art'; readonly kind: 'human'; readonly look: R2AtlasHumanLook }
  | { readonly source: 'r2-reviewed-static-art'; readonly kind: 'creature'; readonly look: R2AtlasCreatureLook };

/** In the group's Three axes and world units (not pixels or tile coordinates). */
export interface R2ActorArtFoot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface ArtSprite extends R2AtlasSprite {
  readonly position: { set(x: number, y: number, z: number): unknown };
  removeFromParent(): unknown;
}

interface ArtGroup {
  add(sprite: ArtSprite): unknown;
  removeFromParent(): unknown;
}

// There are no declarations for the optional Three package in this project.
interface ThreeArt {
  readonly NearestFilter: number;
  readonly SRGBColorSpace: 'srgb';
  readonly DataTexture: new (rgba: Uint8Array, w: number, h: number) => R2AtlasTexture;
  readonly SpriteMaterial: new (options: { map: R2AtlasTexture; transparent: true }) => R2AtlasMaterial;
  readonly Sprite: new (material: R2AtlasMaterial) => ArtSprite;
  readonly Group: new () => ArtGroup;
}
function isThreeArt(value: unknown): value is ThreeArt {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return Number.isInteger(v.NearestFilter) && v.SRGBColorSpace === 'srgb'
    && typeof v.DataTexture === 'function' && typeof v.SpriteMaterial === 'function'
    && typeof v.Sprite === 'function' && typeof v.Group === 'function';
}

const artMount = Symbol('r2-actor-art-mount');
export interface R2ActorArtMount { readonly [artMount]: true }

export interface R2ActorSpriteStage {
  /** Owned group, initially detached. Other scene objects are not owned here. */
  readonly group: ArtGroup;
  /** The atlas accepts exact reviewed idle art only; unavailable art stays absent. */
  mount(draw: R2ActorArtDraw, foot: R2ActorArtFoot, worldSize: number): R2ActorArtMount | null;
  move(handle: R2ActorArtMount, foot: R2ActorArtFoot): boolean;
  unmount(handle: R2ActorArtMount): boolean;
  /** Detaches our actors and group, releases shared atlas material/views exactly once. */
  dispose(): void;
}

function finiteFoot(foot: R2ActorArtFoot): boolean {
  return foot != null && [foot.x, foot.y, foot.z].every((n) => Number.isFinite(n) && Number.isFinite(Math.fround(n)));
}

export async function createR2ActorSpriteStage(
  three: unknown, manifest: unknown,
  png: Readonly<{ human: Uint8Array; creatures: Uint8Array }>, decode: R2AtlasPngDecoder,
): Promise<R2ActorSpriteStage | null> {
  if (!isThreeArt(three)) return null;

  // Only the actual sprites built through this stage's constructor are admitted
  // by the narrow atlas port, with no cast from a plain frame or scene object.
  const built = new WeakMap<R2AtlasSprite, ArtSprite>();
  const atlas = await bindR2ActorAtlas(manifest, png, decode, {
    nearest: three.NearestFilter,
    sRGB: three.SRGBColorSpace,
    makeTexture: (pixels, w, h) => new three.DataTexture(pixels, w, h),
    makeMaterial: (map) => new three.SpriteMaterial({ map, transparent: true }),
    makeSprite: (material) => {
      const sprite = new three.Sprite(material);
      built.set(sprite, sprite);
      return sprite;
    },
  });
  if (!atlas) return null;
  let group: ArtGroup;
  try { group = new three.Group(); } catch { atlas.dispose(); return null; }

  const mounted = new Map<R2ActorArtMount, ArtSprite>();
  let disposed = false;
  return {
    group,
    mount(draw, foot, worldSize) {
      if (disposed || draw?.source !== 'r2-reviewed-static-art' || !finiteFoot(foot)
        || !Number.isFinite(worldSize)) return null;
      const floatSize = Math.fround(worldSize);
      if (!Number.isFinite(floatSize) || !(floatSize > 0)) return null;
      const frame = draw.kind === 'human' ? atlas.human(draw.look, worldSize)
        : draw.kind === 'creature' ? atlas.creature(draw.look, worldSize) : null;
      if (!frame) return null;
      const sprite = built.get(frame);
      if (!sprite) return null;
      sprite.position.set(foot.x, foot.y, foot.z);
      group.add(sprite);
      const handle = Object.freeze({ [artMount]: true as const });
      mounted.set(handle, sprite);
      return handle;
    },
    move(handle, foot) {
      const sprite = mounted.get(handle);
      if (!sprite || !finiteFoot(foot)) return false;
      sprite.position.set(foot.x, foot.y, foot.z);
      return true;
    },
    unmount(handle) {
      const sprite = mounted.get(handle);
      if (!sprite) return false;
      mounted.delete(handle);
      sprite.removeFromParent();
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const sprite of mounted.values()) sprite.removeFromParent();
      mounted.clear();
      group.removeFromParent();
      atlas.dispose();
    },
  };
}
