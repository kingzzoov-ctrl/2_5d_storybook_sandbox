import type { R2AtlasPngDecoder } from './r2_actor_atlas.ts';

/** Opt-in decoder for already supplied R2 actor PNG bytes. The atlas caller,
 * not this adapter, owns manifest/SHA approval. No loading or scene setup.
 * Canvas returns top-down straight 8-bit RGBA in sRGB; transparent color
 * values may be rounded by native premultiplication/readback.
 */
export interface R2ActorPngBitmap {
  readonly width: number;
  readonly height: number;
  close(): void;
}
export interface R2ActorPngReadback<B extends R2ActorPngBitmap> {
  imageSmoothingEnabled: boolean;
  drawImage(image: B, x: number, y: number): void;
  getImageData(x: number, y: number, w: number, h: number): Readonly<{
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }>;
}
export interface R2ActorPngCanvas<B extends R2ActorPngBitmap> {
  width: number;
  height: number;
  getContext(mode: '2d', options: CanvasRenderingContext2DSettings): R2ActorPngReadback<B> | null;
}
export interface R2ActorPngRuntime<B extends R2ActorPngBitmap> {
  createBitmap(blob: Blob, options: ImageBitmapOptions): Promise<B>;
  createCanvas(w: number, h: number): R2ActorPngCanvas<B>;
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const MAX_INPUT = 5 * 1024 * 1024;
const BITMAP_OPTIONS: Readonly<ImageBitmapOptions> = Object.freeze({
  imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none',
});
const CANVAS_OPTIONS: Readonly<CanvasRenderingContext2DSettings> = Object.freeze({
  alpha: true, colorSpace: 'srgb', willReadFrequently: true,
});

function sideOf(bytes: Uint8Array): 512 | 1024 {
  const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Only the first IHDR profile is inspected here. The trusted native codec
  // decodes the full stream; the existing atlas checks both original digests.
  if (!PNG_SIGNATURE.every((b, i) => bytes[i] === b) || d.getUint32(8) !== 13 || d.getUint32(12) !== 0x49484452
    || bytes[24] !== 8 || bytes[25] !== 6 || bytes[26] !== 0 || bytes[27] !== 0 || bytes[28] !== 0) {
    throw new Error('Expected noninterlaced 8-bit RGBA actor PNG');
  }
  const side = d.getUint32(16);
  if ((side !== 512 && side !== 1024) || d.getUint32(20) !== side) throw new Error('Unapproved actor PNG dimensions');
  return side;
}
const BROWSER: R2ActorPngRuntime<ImageBitmap> = {
  createBitmap(blob, options) {
    if (typeof globalThis.createImageBitmap !== 'function' || typeof globalThis.OffscreenCanvas !== 'function') {
      throw new Error('Actor PNG browser decode is unavailable');
    }
    return globalThis.createImageBitmap(blob, options);
  },
  createCanvas: (w, h) => new OffscreenCanvas(w, h),
};

function decoderFor<B extends R2ActorPngBitmap>(runtime: R2ActorPngRuntime<B>): R2AtlasPngDecoder {
  return async (input) => {
    if (!ArrayBuffer.isView(input) || !(input instanceof Uint8Array) || input.byteLength < 33 || input.byteLength > MAX_INPUT) {
      throw new Error('Actor PNG byte length outside preview bounds');
    }
    // Own the exact supplied view, including when it is a subarray. Validate
    // and hand the codec the same copy, even if the caller reuses its buffer.
    const png = new Uint8Array(input);
    const side = sideOf(png);
    let bitmap: B | undefined;
    let canvas: R2ActorPngCanvas<B> | undefined;
    try {
      bitmap = await runtime.createBitmap(new Blob([png], { type: 'image/png' }), BITMAP_OPTIONS);
      if (bitmap.width !== side || bitmap.height !== side) throw new Error('Actor PNG bitmap dimensions differ');
      canvas = runtime.createCanvas(side, side);
      if (canvas.width !== side || canvas.height !== side) throw new Error('Actor PNG canvas dimensions differ');
      const ctx = canvas.getContext('2d', CANVAS_OPTIONS);
      if (!ctx) throw new Error('Actor PNG 2D readback is unavailable');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(bitmap, 0, 0);
      const image = ctx.getImageData(0, 0, side, side);
      if (image.width !== side || image.height !== side || !(image.data instanceof Uint8ClampedArray)
        || image.data.length !== side * side * 4) throw new Error('Actor PNG RGBA readback differs');
      return { width: side, height: side, rgba: new Uint8Array(image.data) };
    } finally {
      // Shrink the owned backing store on both success and failure. If a
      // cleanup step itself throws, still try the remaining released handle.
      try {
        if (canvas) {
          try { canvas.width = 0; } finally { canvas.height = 0; }
        }
      } finally { bitmap?.close(); }
    }
  };
}

/** The default uses only browser capabilities at invocation time. An opt-in
 * host can supply the returned function to bindR2ActorAtlas; no game uses it
 * automatically. The explicit runtime argument also permits sealed tests.
 */
export function createR2ActorPngRuntimeDecoder(): R2AtlasPngDecoder;
export function createR2ActorPngRuntimeDecoder<B extends R2ActorPngBitmap>(runtime: R2ActorPngRuntime<B>): R2AtlasPngDecoder;
export function createR2ActorPngRuntimeDecoder<B extends R2ActorPngBitmap>(runtime?: R2ActorPngRuntime<B>): R2AtlasPngDecoder {
  return runtime ? decoderFor(runtime) : decoderFor(BROWSER);
}
