/** FND758 uses actual archive bytes and body-free platform doubles, not a
 * browser/GPU/phone run or an independent PNG approval path.
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';
import {
  createR2ActorPngRuntimeDecoder, type R2ActorPngBitmap, type R2ActorPngRuntime,
} from '../client/src/three/r2_actor_png_runtime_decode.ts';

const dir = new URL('../assets/r2/actor-atlas-v1/', import.meta.url);
const originalHuman = readFileSync(new URL('human-flat.png', dir));
const originalCreature = readFileSync(new URL('creatures.png', dir));
type Step = 'bitmap' | 'bitmap-size' | 'canvas' | 'canvas-size' | 'context' | 'draw' | 'read' |
  'read-width' | 'read-kind' | 'read-length' | 'shrink-width';
function fixture(side: 512 | 1024, fail?: Step) {
  const log: string[] = [];
  const pixels = new Uint8ClampedArray(side * side * 4);
  pixels.set([19, 35, 180, 128, 44, 61, 125, 255]);
  let bytes: Uint8Array | undefined;
  let outputSamples: readonly number[] = [];
  let closed = 0;
  let w: number = side, h: number = side;
  const bitmap: R2ActorPngBitmap = {
    width: side, height: fail === 'bitmap-size' ? 23 : side,
    close() { closed++; log.push('bitmap.close'); },
  };
  const runtime: R2ActorPngRuntime<R2ActorPngBitmap> = {
    async createBitmap(blob, options) {
      log.push('bitmap');
      eq(blob.type, 'image/png');
      eq(options, { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (fail === 'bitmap') throw new Error('bitmap-double');
      bytes = new Uint8Array(await blob.arrayBuffer());
      return bitmap;
    },
    createCanvas(width, height) {
      log.push('canvas');
      eq([width, height], [side, side]);
      if (fail === 'canvas') throw new Error('canvas-double');
      if (fail === 'canvas-size') h = 23;
      return {
        get width() { return w; },
        get height() { return h; },
        set width(n) {
          log.push('width=' + n);
          w = n;
          if (fail === 'shrink-width') throw new Error('shrink-double');
        },
        set height(n) { log.push('height=' + n); h = n; },
        getContext(mode, opts) {
          log.push('context');
          eq(mode, '2d');
          eq(opts, { alpha: true, colorSpace: 'srgb', willReadFrequently: true });
          if (fail === 'context') return null;
          return {
            imageSmoothingEnabled: true,
            drawImage(image, x, y) {
              log.push('draw');
              ok(image === bitmap);
              eq([this.imageSmoothingEnabled, x, y], [false, 0, 0]);
              if (fail === 'draw') throw new Error('draw-double');
            },
            getImageData(x, y, width, height) {
              log.push('read');
              eq([x, y, width, height], [0, 0, side, side]);
              if (fail === 'read') throw new Error('read-double');
              const data = fail === 'read-length' ? pixels.subarray(4)
                : fail === 'read-kind' ? new Uint8Array(pixels) as unknown as Uint8ClampedArray : pixels;
              outputSamples = [...data.subarray(0, 8)];
              return { width: fail === 'read-width' ? 1 : side, height: side, data };
            },
          };
        },
      };
    },
  };
  return {
    log, pixels, runtime,
    bytes: () => bytes,
    size: () => [w, h],
    closed: () => closed,
    outputSamples: () => outputSamples,
  };
}

type Attempt = { result: R2AtlasDecoded; error: null } | { result: null; error: string };
async function capture(run: () => R2AtlasDecoded | Promise<R2AtlasDecoded>): Promise<Attempt> {
  try { return { result: await run(), error: null }; }
  catch (cause) { return { result: null, error: cause instanceof Error ? cause.message : String(cause) }; }
}

const actualSizes = await Promise.all(([[originalHuman, 512], [originalCreature, 1024]] as const).map(async ([png, side]) => {
  const f = fixture(side);
  const result = await capture(() => createR2ActorPngRuntimeDecoder(f.runtime)(png));
  return { png, side, f, result };
}));
test('FND758-1 exact approved page sizes use supplied Blob bytes and fully release successful readback', () => {
  for (const { png, side, f, result } of actualSizes) {
    if (!result.result) throw new Error(result.error);
    eq([result.result.width, result.result.height, result.result.rgba.length], [side, side, side * side * 4]);
    ok(f.bytes() && Buffer.from(f.bytes()!).equals(png), 'bitmap received the actual same repository PNG bytes');
    eq([...result.result.rgba.subarray(0, 8)], [19, 35, 180, 128, 44, 61, 125, 255]);
    eq(f.outputSamples(), [19, 35, 180, 128, 44, 61, 125, 255]);
    eq(f.log, ['bitmap', 'canvas', 'context', 'draw', 'read', 'width=0', 'height=0', 'bitmap.close']);
    eq(f.size(), [0, 0]);
    eq(f.closed(), 1);
  }
});

function badHeader(index: number, value: number) {
  const png = new Uint8Array(originalHuman);
  png[index] = value;
  return png;
}
const rejectedInputs: ReadonlyArray<readonly [Uint8Array, string]> = [
  [new Uint8Array(32), 'Actor PNG byte length outside preview bounds'],
  [new Uint8Array(5 * 1024 * 1024 + 1), 'Actor PNG byte length outside preview bounds'],
  [new DataView(new ArrayBuffer(40)) as unknown as Uint8Array, 'Actor PNG byte length outside preview bounds'],
  [badHeader(0, 0), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(11, 12), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(12, 87), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(24, 16), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(25, 2), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(28, 1), 'Expected noninterlaced 8-bit RGBA actor PNG'],
  [badHeader(18, 4), 'Unapproved actor PNG dimensions'],
  [badHeader(21, 1), 'Unapproved actor PNG dimensions'],
];
const rejected = await Promise.all(rejectedInputs.map(async ([bytes, reason]) => {
  const f = fixture(512);
  const result = await capture(() => createR2ActorPngRuntimeDecoder(f.runtime)(bytes));
  return { f, result, reason };
}));
test('FND758-2 malformed, excessive and unsupported byte profiles stop before native allocation', () => {
  for (const { f, result, reason } of rejected) {
    eq(result.error, reason);
    eq(result.result, null);
    eq(f.log, []);
    eq(f.closed(), 0);
  }
});

const aliasFixture = fixture(512);
const backing = new Uint8Array(originalHuman.length + 7).fill(0x77);
backing.set(originalHuman, 3);
const alias = capture(() => createR2ActorPngRuntimeDecoder(aliasFixture.runtime)(backing.subarray(3, 3 + originalHuman.length)));
backing.fill(0); // before the asynchronous bitmap method finishes reading the Blob
const owned = await alias;
test('FND758-3 caller-subarray and native ImageData do not alias returned bytes', () => {
  if (!owned.result) throw new Error(owned.error);
  const b = aliasFixture.bytes();
  ok(b && Buffer.from(b).equals(originalHuman));
  aliasFixture.pixels[0] = 201;
  eq(owned.result.rgba[0], 19);
  owned.result.rgba[1] = 252;
  eq(aliasFixture.pixels[1], 35);
  eq(aliasFixture.closed(), 1);
});

const failureTable: readonly [Step, string, readonly string[]][] = [
  ['bitmap', 'bitmap-double', ['bitmap']],
  ['bitmap-size', 'Actor PNG bitmap dimensions differ', ['bitmap','bitmap.close']],
  ['canvas', 'canvas-double', ['bitmap','canvas','bitmap.close']],
  ['canvas-size', 'Actor PNG canvas dimensions differ', ['bitmap','canvas','width=0','height=0','bitmap.close']],
  ['context', 'Actor PNG 2D readback is unavailable', ['bitmap','canvas','context','width=0','height=0','bitmap.close']],
  ['draw', 'draw-double', ['bitmap','canvas','context','draw','width=0','height=0','bitmap.close']],
  ['read', 'read-double', ['bitmap','canvas','context','draw','read','width=0','height=0','bitmap.close']],
  ['read-width', 'Actor PNG RGBA readback differs', ['bitmap','canvas','context','draw','read','width=0','height=0','bitmap.close']],
  ['read-kind', 'Actor PNG RGBA readback differs', ['bitmap','canvas','context','draw','read','width=0','height=0','bitmap.close']],
  ['read-length', 'Actor PNG RGBA readback differs', ['bitmap','canvas','context','draw','read','width=0','height=0','bitmap.close']],
  ['shrink-width', 'shrink-double', ['bitmap','canvas','context','draw','read','width=0','height=0','bitmap.close']],
];
const failures = await Promise.all(failureTable.map(async ([step, reason, expected]) => {
  const f = fixture(512, step);
  const result = await capture(() => createR2ActorPngRuntimeDecoder(f.runtime)(originalHuman));
  return { step, reason, expected, f, result };
}));
test('FND758-4 every failed stage releases each acquired resource, even if shrinking fails', () => {
  for (const { step, reason, expected, f, result } of failures) {
    eq(result.error, reason, step);
    eq(result.result, null, step);
    eq(f.log, expected, step);
    eq(f.closed(), step === 'bitmap' ? 0 : 1, step);
    if (expected.includes('width=0')) eq(f.size(), [0, 0], step);
  }
});

const nativeShape = typeof globalThis.createImageBitmap === 'function' && typeof globalThis.OffscreenCanvas === 'function';
// A missing host must fail explicitly. In a future Node with real primitives
// this case reads the actual human page instead of reporting a silent skip.
const native = await capture(() => createR2ActorPngRuntimeDecoder()(originalHuman));
test('FND758-5 default adapter asks only for native facilities, never returns a mock pixel fallback', () => {
  if (nativeShape) {
    if (!native.result) throw new Error(native.error);
    eq([native.result.width, native.result.height, native.result.rgba.length], [512, 512, 512 * 512 * 4]);
  } else {
    eq(native.error, 'Actor PNG browser decode is unavailable');
    eq(native.result, null);
  }
});

report('WS-FND-758');
