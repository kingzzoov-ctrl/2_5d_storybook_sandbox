/**
 * Private R2 actor atlas adapter: only the reviewed idle pages, no wire, URL,
 * image loading, actor lookup, scene or legacy atlas dependency. The future
 * authorized loader supplies a PNG decoder; world scale remains the caller's.
 */
import { frameToOffsetRepeat } from '../stage/assembly_math.ts';

const VERSION = 'r2.actor-atlas@1';
const HUMAN_PREFIX = 'r2.look.d4.idle.v2';
const PAGES = ['human', 'creatures'] as const;
type Page = typeof PAGES[number];
const ART = {
  human: {
    filename: 'human-flat.png', width: 512, height: 512, guard: 4, byteLength: 95835,
    sha256: '06ab914d8c97a5d9f449d1a2a1b8a3e77460b4eeb3aed80242eeb8367cee4a65',
  },
  creatures: {
    filename: 'creatures.png', width: 1024, height: 1024, guard: 8, byteLength: 216843,
    sha256: '2d380eebab6a8eefbdf9a7722fac26448ec39db1a5aa173891bc1a8c67da3437',
  },
} as const;

const STAGES = ['ADULT', 'CHILD'] as const;
const LOOKS = ['tide', 'kiln'] as const;
const DIRECTIONS = ['S', 'E', 'N', 'W'] as const;
const CREATURES = ['berry-jelly', 'foldback', 'jelly-king'] as const;

interface Rect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
interface Point { readonly x: number; readonly y: number }
interface Frame { readonly page: Page; readonly rect: Rect; readonly foot: Point }
// Bind keys to reviewed rectangles, not any plausible empty/staged .png cell.
const EXPECTED = new Map<string, Frame>();
for (const [r, stage] of STAGES.entries()) for (const [l, look] of LOOKS.entries()) {
  for (const [d, direction] of DIRECTIONS.entries()) {
    EXPECTED.set(`${HUMAN_PREFIX}.${stage}.${look}.${direction}`, {
      page: 'human', rect: { x: d * 128, y: (r * 2 + l) * 128, w: 128, h: 128 }, foot: { x: 64, y: 109 },
    });
  }
}
for (const [i, who] of CREATURES.entries()) {
  const king = who === 'jelly-king';
  const w = king ? 256 : 128;
  for (let step = 0; step < (king ? 2 : 3); step += 1) {
    EXPECTED.set(`${who}.idle.0${step}`, {
      page: 'creatures', rect: { x: i === 1 ? 512 : 0, y: (king ? 512 : 0) + step * w, w, h: w },
      foot: { x: w / 2, y: king ? 216 : 104 },
    });
  }
}

type Row = Record<string, unknown>;
function record(value: unknown): Row | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null ? value as Row : null;
}
function exact(value: Row, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every((k) => Object.hasOwn(value, k));
}
function isOneOf<const T extends readonly string[]>(values: T, value: unknown): value is T[number] {
  return typeof value === 'string' && values.some((v) => v === value);
}
function approvedFrames(raw: unknown): Map<string, Frame> | null {
  const m = record(raw);
  if (!m || !exact(m, ['version', 'pages', 'frames']) || m.version !== VERSION
    || !Array.isArray(m.pages) || m.pages.length !== PAGES.length
    || !Array.isArray(m.frames) || m.frames.length !== EXPECTED.size) return null;
  const pages = new Set<Page>();
  for (const rawPage of m.pages) {
    const p = record(rawPage);
    if (!p || !exact(p, ['id', 'filename', 'sha256', 'byteLength', 'width', 'height', 'guard'])
      || !isOneOf(PAGES, p.id) || pages.has(p.id)) return null;
    const fixed = ART[p.id];
    if (p.filename !== fixed.filename || p.sha256 !== fixed.sha256 || p.byteLength !== fixed.byteLength
      || p.width !== fixed.width || p.height !== fixed.height || p.guard !== fixed.guard) return null;
    pages.add(p.id);
  }
  const frames = new Map<string, Frame>();
  for (const rawFrame of m.frames) {
    const f = record(rawFrame);
    if (!f || !exact(f, ['key', 'page', 'rect', 'foot']) || typeof f.key !== 'string' || frames.has(f.key)) return null;
    const fixed = EXPECTED.get(f.key);
    if (!fixed || f.page !== fixed.page) return null;
    const r = record(f.rect), a = record(f.foot);
    if (!r || !a || !exact(r, ['x', 'y', 'w', 'h']) || !exact(a, ['x', 'y'])) return null;
    const { x, y, w, h } = fixed.rect;
    if (r.x !== x || r.y !== y || r.w !== w || r.h !== h || a.x !== fixed.foot.x || a.y !== fixed.foot.y
      || x < 0 || y < 0 || x + w > ART[fixed.page].width || y + h > ART[fixed.page].height
      || fixed.foot.x <= 0 || fixed.foot.y <= 0 || fixed.foot.x >= w || fixed.foot.y >= h) return null;
    frames.set(f.key, { page: fixed.page, rect: { x, y, w, h }, foot: { x: fixed.foot.x, y: fixed.foot.y } });
  }
  return frames;
}

function hasHeader(png: Uint8Array, page: Page): boolean {
  if (png.length !== ART[page].byteLength
    || ![137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82].every((n,i) => png[i] === n)) return false;
  const data = new DataView(png.buffer, png.byteOffset, png.byteLength);
  return data.getUint32(16) === ART[page].width && data.getUint32(20) === ART[page].height
    && png[24] === 8 && png[25] === 6 && png[26] === 0 && png[27] === 0 && png[28] === 0;
}
function cleanRim(pixels: Uint8Array, frames: ReadonlyMap<string, Frame>, page: Page): boolean {
  const { width, guard } = ART[page];
  for (const f of frames.values()) {
    if (f.page !== page) continue;
    const {x,y,w,h} = f.rect;
    let visible = false;
    for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) {
      const a = pixels[((y + j) * width + x + i) * 4 + 3];
      if (!a) continue;
      if (i < guard || j < guard || i >= w - guard || j >= h - guard) return false;
      visible ||= a >= 128;
    }
    if (!visible) return false;
  }
  return true;
}

export interface R2AtlasDecoded {
  readonly width: number;
  readonly height: number;
  /** Straight RGBA in PNG top-down row order; a trusted decoder of the supplied bytes. */
  readonly rgba: Uint8Array;
}
export type R2AtlasPngDecoder = (png: Uint8Array) => R2AtlasDecoded | Promise<R2AtlasDecoded>;
export interface R2AtlasHumanLook {
  readonly stage: string;
  readonly look: string;
  readonly direction: string;
  readonly pose: string;
  readonly physicalHand: string | null;
}
export interface R2AtlasCreatureLook {
  readonly kind: string;
  readonly pose: string;
  readonly sample: number;
}
interface Disposable {
  dispose(): void;
  addEventListener(kind: 'dispose', listener: () => void): void;
}
interface Pair { readonly x: number; readonly y: number; set(x: number, y: number): unknown }
interface Triple { readonly x: number; readonly y: number; readonly z: number; set(x: number, y: number, z: number): unknown }

export interface R2AtlasTexture extends Disposable {
  readonly source: unknown;
  readonly image: unknown;
  readonly offset: Pair;
  readonly repeat: Pair;
  magFilter: number;
  minFilter: number;
  generateMipmaps: boolean;
  flipY: boolean;
  premultiplyAlpha: boolean;
  colorSpace: string;
  needsUpdate: boolean;
  clone(): R2AtlasTexture;
}
export interface R2AtlasMaterial extends Disposable { readonly map: R2AtlasTexture | null }
export interface R2AtlasSprite {
  readonly material: R2AtlasMaterial;
  readonly center: Pair;
  readonly scale: Triple;
}
/**
 * The eventual assembly binds these operations to its existing Three module.
 * The repository has no Three declarations; this avoids a fake blanket any
 * and keeps image loading and ownership of unrelated renderers out of the adapter.
 */
export interface R2AtlasBackend {
  readonly nearest: number;
  readonly sRGB: string;
  makeTexture(rgba: Uint8Array, width: number, height: number): R2AtlasTexture;
  makeMaterial(texture: R2AtlasTexture): R2AtlasMaterial;
  makeSprite(material: R2AtlasMaterial): R2AtlasSprite;
}

export interface R2ActorAtlas {
  human(request: R2AtlasHumanLook, worldSize: number): R2AtlasSprite | null;
  creature(request: R2AtlasCreatureLook, worldSize: number): R2AtlasSprite | null;
  /** Materials/textures are atlas-owned; callers own no material disposal. */
  dispose(): void;
}

export async function bindR2ActorAtlas(
  manifest: unknown, png: Readonly<Record<Page, Uint8Array>>, decode: R2AtlasPngDecoder, backend: R2AtlasBackend,
): Promise<R2ActorAtlas | null> {
  let frames: Map<string, Frame> | null;
  try { frames = approvedFrames(manifest); } catch { return null; }
  const subtle = globalThis.crypto?.subtle;
  if (!frames || !subtle) return null;
  const validated = new Map<Page, Uint8Array>();
  try {
    // Own both original byte streams before yielding to Web Crypto or the decoder.
    if (!(png.human instanceof Uint8Array) || !(png.creatures instanceof Uint8Array)
      || png.human.length !== ART.human.byteLength || png.creatures.length !== ART.creatures.byteLength) return null;
    const owned = { human: Uint8Array.from(png.human), creatures: Uint8Array.from(png.creatures) };
    for (const page of PAGES) {
      const bytes = owned[page], p = ART[page];
      if (!hasHeader(bytes, page)) return null;
      const sha = [...new Uint8Array(await subtle.digest('SHA-256', bytes))].map((v) => v.toString(16).padStart(2, '0')).join('');
      if (sha !== p.sha256) return null;
      const r = await decode(bytes);
      if (r.width !== p.width || r.height !== p.height || !(r.rgba instanceof Uint8Array)
        || r.rgba.length !== p.width * p.height * 4) return null;
      const rgba = Uint8Array.from(r.rgba);
      if (!cleanRim(rgba, frames, page)) return null;
      validated.set(page, rgba);
    }
  } catch { return null; }

  const textures = new Map<Page, R2AtlasTexture>();
  const materials = new Map<string, R2AtlasMaterial>();
  let disposed = false;
  function sprite(key: string, worldSize: number): R2AtlasSprite | null {
    const frame = frames!.get(key);
    if (disposed || !frame || !Number.isFinite(worldSize) || worldSize <= 0) return null;
    let view = materials.get(key);
    if (!view) {
      const page = ART[frame.page];
      let atlas = textures.get(frame.page);
      if (!atlas) {
        atlas = backend.makeTexture(validated.get(frame.page)!, page.width, page.height);
        atlas.magFilter = backend.nearest;
        atlas.minFilter = backend.nearest;
        atlas.generateMipmaps = false;
        atlas.flipY = true;
        atlas.premultiplyAlpha = false;
        atlas.colorSpace = backend.sRGB;
        atlas.needsUpdate = true;
        textures.set(frame.page, atlas);
      }
      // Independent UV transform per frame, shared Source per page in Three r169.
      const tex = atlas.clone();
      const r = frame.rect;
      const uv = frameToOffsetRepeat(r.x, r.y, r.w, r.h, page.width, page.height);
      tex.offset.set(uv.offsetU, uv.offsetV);
      tex.repeat.set(uv.repeatU, uv.repeatV);
      tex.needsUpdate = true;
      view = backend.makeMaterial(tex);
      materials.set(key, view);
    }
    const out = backend.makeSprite(view);
    out.center.set(frame.foot.x / frame.rect.w, 1 - frame.foot.y / frame.rect.h);
    out.scale.set(worldSize, worldSize, 1);
    return out;
  }
  return {
    human(r, worldSize) {
      if (!r || r.pose !== 'idle' || !isOneOf(STAGES, r.stage) || !isOneOf(LOOKS, r.look)
        || !isOneOf(DIRECTIONS, r.direction) || r.physicalHand !== (r.look === 'kiln' ? 'right' : null)) return null;
      return sprite(`${HUMAN_PREFIX}.${r.stage}.${r.look}.${r.direction}`, worldSize);
    },
    creature(r, worldSize) {
      if (!r || r.pose !== 'idle' || !isOneOf(CREATURES, r.kind) || !Number.isSafeInteger(r.sample)
        || r.sample < 0 || r.sample >= (r.kind === 'jelly-king' ? 2 : 3)) return null;
      return sprite(`${r.kind}.idle.0${r.sample}`, worldSize);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const view of materials.values()) {
        view.map?.dispose();
        view.dispose();
      }
      for (const tex of textures.values()) tex.dispose();
      materials.clear();
      textures.clear();
      validated.clear();
    },
  };
}
