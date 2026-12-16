/** Browser fixture only. Does not load assets, mount a canvas, or run a game. */
import { bindR2ActorAtlas, type R2AtlasDecoded, type R2AtlasPngDecoder } from '../../client/src/three/r2_actor_atlas.ts';
import { createR2ActorPngRuntimeDecoder } from '../../client/src/three/r2_actor_png_runtime_decode.ts';

interface Payload {
  readonly manifest: unknown;
  readonly human: string;
  readonly creatures: string;
}
const unsupported = (reason: string) => ({ status: 'unsupported', reason } as const);
const fail = (reason: string) => ({ status: 'fail', reason } as const);
const toBytes = (text: string) => Uint8Array.from(atob(text), (value) => value.charCodeAt(0));
const noStage = () => { throw new Error('This fixture must not allocate a renderer'); };
const BACKEND = { sRGB: 'srgb', nearest: 0, makeTexture: noStage, makeMaterial: noStage, makeSprite: noStage } as const;

function pixel(image: R2AtlasDecoded, x: number, y: number) {
  const start = (y * image.width + x) * 4;
  return Array.from(image.rgba.subarray(start, start + 4));
}
function equal(a: readonly number[], b: readonly number[]) {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export async function probeR2ActorNativePngBrowser(payload: Payload) {
  if (globalThis.location.protocol !== 'file:' || globalThis.isSecureContext !== true || !globalThis.crypto?.subtle) {
    return unsupported('file-context-is-not-secure');
  }
  if (typeof globalThis.createImageBitmap !== 'function' || typeof globalThis.OffscreenCanvas !== 'function') {
    return unsupported('native-image-bitmap-or-offscreen-canvas-missing');
  }
  const chrome = navigator.userAgent.match(/\b(?:Chrome|Chromium|HeadlessChrome)\/[0-9.]+/)?.[0] ?? 'unknown-engine';
  const pages = { human: toBytes(payload.human), creatures: toBytes(payload.creatures) };
  const readbacks: R2AtlasDecoded[] = [];
  const decode: R2AtlasPngDecoder = createR2ActorPngRuntimeDecoder();
  const binding = await bindR2ActorAtlas(payload.manifest, pages, async (bytes) => {
    const image = await decode(bytes);
    readbacks.push(image);
    return image;
  }, BACKEND);
  if (!binding) return fail('reviewed-pages-rejected-by-native-readback-or-atlas');
  binding.dispose();

  const [human, creatures] = readbacks;
  if (readbacks.length !== 2 || !human || !creatures || human.width !== 512 || human.height !== 512
    || creatures.width !== 1024 || creatures.height !== 1024
    || human.rgba.length !== 512 * 512 * 4 || creatures.rgba.length !== 1024 * 1024 * 4) {
    return fail('wrong-native-page-count-or-dimensions');
  }
  // Independently checked opaque texel pairs from the signed art and a gutter
  // alpha check. Do not promise raw RGB equality at semitransparent edges.
  if (!equal(pixel(human, 64, 60), [74, 54, 46, 255])
    || !equal(pixel(human, 63, 60), [101, 82, 70, 255])
    || !equal(pixel(creatures, 128, 768 + 120), [158, 195, 108, 255])
    || !equal(pixel(creatures, 128, 768 + 170), [218, 229, 163, 255])
    || [pixel(human, 0, 0)[3], pixel(creatures, 0, 768)[3]].some((alpha) => alpha !== 0)) {
    return fail('native-opaque-golden-or-alpha-gutter-differs');
  }
  const tampered = new Uint8Array(pages.human);
  tampered[tampered.length - 1] ^= 1;
  let badDecodeCalls = 0;
  const wrong = await bindR2ActorAtlas(payload.manifest, { ...pages, human: tampered }, (bytes) => {
    badDecodeCalls++;
    return decode(bytes);
  }, BACKEND);
  wrong?.dispose();
  if (wrong || badDecodeCalls !== 0) return fail('altered-page-reached-the-native-decoder');
  return { status: 'pass', engine: chrome, secure: true, pageSizes: [512, 1024],
    opaqueGolden: 4, transparentGutters: 2, tamperedDecodes: 0 } as const;
}
