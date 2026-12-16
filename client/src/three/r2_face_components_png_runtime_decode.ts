import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';
import type { R2ActorPngBitmap, R2ActorPngCanvas, R2ActorPngRuntime } from './r2_actor_png_runtime_decode.ts';

/** Opt-in native decoder for exactly the reviewed #759 face-component page.
 * It supplies no player identity, composition/frame authority, loading, or
 * fallback and does not change the square-page decoder. RGB in translucent
 * pixels may be rounded by native canvas premultiplication and readback.
 */
const FACE_PAGE = Object.freeze({
  width: 512, height: 256, byteLength: 4821,
  sha256: '4c3bc18301e6b34862dd292357d70b0c73c75cd984835dfb202df3ab90c05a44',
});
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
const BITMAP: Readonly<ImageBitmapOptions> = Object.freeze({
  imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none',
});
const CONTEXT: Readonly<CanvasRenderingContext2DSettings> = Object.freeze({
  alpha: true, colorSpace: 'srgb', willReadFrequently: true,
});
const browser: R2ActorPngRuntime<ImageBitmap> = {
  createBitmap(blob, options) {
    if (typeof globalThis.createImageBitmap !== 'function' || typeof globalThis.OffscreenCanvas !== 'function') {
      throw new Error('Native R2 face PNG decode is unavailable');
    }
    return globalThis.createImageBitmap(blob, options);
  },
  createCanvas: (w, h) => new OffscreenCanvas(w, h),
};

async function approvedCopy(input: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  if (!ArrayBuffer.isView(input) || !(input instanceof Uint8Array) || input.byteLength !== FACE_PAGE.byteLength) {
    throw new Error('Unapproved R2 face PNG byte length');
  }
  // Pin the exact bytes given to the native codec, across the asynchronous
  // digest. Never hash one view and later decode another mutable view.
  const png = new Uint8Array(input);
  const header = new DataView(png.buffer);
  if (!PNG.every((b, i) => png[i] === b) || header.getUint32(8) !== 13 || header.getUint32(12) !== 0x49484452
    || header.getUint32(16) !== FACE_PAGE.width || header.getUint32(20) !== FACE_PAGE.height
    || png[24] !== 8 || png[25] !== 6 || png[26] !== 0 || png[27] !== 0 || png[28] !== 0) {
    throw new Error('Unapproved R2 face PNG header');
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Secure digest is unavailable for R2 face PNG');
  const digest = new Uint8Array(await subtle.digest('SHA-256', png));
  const sha = Array.from(digest, (n) => n.toString(16).padStart(2, '0')).join('');
  if (sha !== FACE_PAGE.sha256) throw new Error('R2 face PNG bytes differ from the reviewed page');
  return png;
}
function decoder<B extends R2ActorPngBitmap>(runtime: R2ActorPngRuntime<B>): R2AtlasPngDecoder {
  return async (input) => {
    const png = await approvedCopy(input);
    const { width, height } = FACE_PAGE;
    let bitmap: B | undefined, canvas: R2ActorPngCanvas<B> | undefined;
    try {
      bitmap = await runtime.createBitmap(new Blob([png], { type: 'image/png' }), BITMAP);
      if (bitmap.width !== width || bitmap.height !== height) throw new Error('R2 face bitmap dimensions differ');
      canvas = runtime.createCanvas(width, height);
      if (canvas.width !== width || canvas.height !== height) throw new Error('R2 face canvas dimensions differ');
      const ctx = canvas.getContext('2d', CONTEXT);
      if (!ctx) throw new Error('R2 face 2D readback is unavailable');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0);
      const image = ctx.getImageData(0, 0, width, height);
      if (image.width !== width || image.height !== height || !(image.data instanceof Uint8ClampedArray)
        || image.data.length !== width * height * 4) throw new Error('R2 face RGBA readback differs');
      return { width, height, rgba: new Uint8Array(image.data) };
    } finally {
      try {
        if (canvas) {
          try { canvas.width = 0; } finally { canvas.height = 0; }
        }
      } finally { bitmap?.close(); }
    }
  };
}

export function createR2FaceComponentsPngRuntimeDecoder(): R2AtlasPngDecoder;
export function createR2FaceComponentsPngRuntimeDecoder<B extends R2ActorPngBitmap>(runtime: R2ActorPngRuntime<B>): R2AtlasPngDecoder;
export function createR2FaceComponentsPngRuntimeDecoder<B extends R2ActorPngBitmap>(runtime?: R2ActorPngRuntime<B>): R2AtlasPngDecoder {
  return runtime ? decoder(runtime) : decoder(browser);
}
