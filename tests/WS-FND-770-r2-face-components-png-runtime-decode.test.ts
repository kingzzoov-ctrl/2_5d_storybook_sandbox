/** Sealed #770 checks real archive bytes with explicit platform doubles.
 * A true browser probe is separate; these are not device or gameplay checks.
 */
import { readFileSync } from 'node:fs';
import { eq, ok, report, test } from '../shared/testing/harness.ts';
import type { R2AtlasDecoded } from '../client/src/three/r2_actor_atlas.ts';
import {
  createR2ActorPngRuntimeDecoder, type R2ActorPngBitmap, type R2ActorPngRuntime,
} from '../client/src/three/r2_actor_png_runtime_decode.ts';
import { createR2FaceComponentsPngRuntimeDecoder } from '../client/src/three/r2_face_components_png_runtime_decode.ts';

const png = readFileSync(new URL('../art/r2/source/humanoids/face-components/v1/r2-face-components-alpha-v1.png', import.meta.url));
const oldSquare = readFileSync(new URL('../assets/r2/actor-atlas-v1/human-flat.png', import.meta.url));
const width = 512, height = 256;
type Step = 'bitmap' | 'bitmap-size' | 'canvas' | 'canvas-size' | 'context' | 'draw' | 'read' |
  'wrong-read-height' | 'wrong-read-length' | 'shrink-width';
function fixture(fail?: Step) {
  const calls: string[] = [], rgba = new Uint8ClampedArray(width * height * 4);
  const given = (): Uint8Array | undefined => received;
  let closed = 0, w: number = width, h: number = height, received: Uint8Array | undefined;
  rgba.set([65, 46, 42, 255, 132, 103, 87, 161]);
  const bitmap = { width, height: fail === 'bitmap-size' ? width : height,
    close() { closed++; calls.push('close'); } };
  const runtime: R2ActorPngRuntime<R2ActorPngBitmap> = {
    async createBitmap(blob, options) {
      calls.push('bitmap');
      eq([blob.type, blob.size], ['image/png', 4821]);
      eq(options, { imageOrientation: 'none', colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      if (fail === 'bitmap') throw new Error('bitmap-double');
      received = new Uint8Array(await blob.arrayBuffer());
      return bitmap;
    },
    createCanvas(x, y) {
      calls.push('canvas');
      eq([x, y], [512, 256]);
      if (fail === 'canvas') throw new Error('canvas-double');
      if (fail === 'canvas-size') h = width;
      return {
        get width() { return w; },
        get height() { return h; },
        set width(n) { w = n; calls.push('w=' + n); if (fail === 'shrink-width') throw new Error('shrink-double'); },
        set height(n) { h = n; calls.push('h=' + n); },
        getContext(mode, opts) {
          calls.push('context');
          eq(mode, '2d');
          eq(opts, { alpha: true, colorSpace: 'srgb', willReadFrequently: true });
          if (fail === 'context') return null;
          return {
            imageSmoothingEnabled: true,
            drawImage(image, x, y) {
              calls.push('draw');
              ok(image === bitmap);
              eq([x, y, this.imageSmoothingEnabled], [0, 0, false]);
              if (fail === 'draw') throw new Error('draw-double');
            },
            getImageData(x, y, ww, hh) {
              calls.push('read');
              eq([x, y, ww, hh], [0, 0, 512, 256]);
              if (fail === 'read') throw new Error('read-double');
              return { width, height: fail === 'wrong-read-height' ? width : height,
                data: fail === 'wrong-read-length' ? rgba.subarray(4) : rgba };
            },
          };
        },
      };
    },
  };
  return { runtime, calls, rgba, given, closed: () => closed, size: () => [w, h] };
}
type Outcome = { value: R2AtlasDecoded; error: null } | { value: null; error: string };
async function inspect(call: () => R2AtlasDecoded | Promise<R2AtlasDecoded>): Promise<Outcome> {
  try { return { value: await call(), error: null }; }
  catch (e) { return { value: null, error: e instanceof Error ? e.message : String(e) }; }
}

const live = fixture();
const exact = await inspect(() => createR2FaceComponentsPngRuntimeDecoder(live.runtime)(png));
test('FND770-1 reviewed rectangle opens the exact 512×256 resource and returns detached 8-bit RGBA', () => {
  if (!exact.value) throw new Error(exact.error);
  eq([exact.value.width, exact.value.height, exact.value.rgba.byteLength], [512, 256, 524288]);
  ok(live.given() && Buffer.from(live.given()!).equals(png), 'native input contains the exact reviewed archive bytes');
  eq([...exact.value.rgba.subarray(0, 8)], [65, 46, 42, 255, 132, 103, 87, 161]);
  eq(live.calls, ['bitmap', 'canvas', 'context', 'draw', 'read', 'w=0', 'h=0', 'close']);
  eq(live.size(), [0, 0]);
  eq(live.closed(), 1);
});

const altered = new Uint8Array(png); altered[altered.length - 1] ^= 1;
const wide = new Uint8Array(png); wide[18] = 4;
const foreign: ReadonlyArray<readonly [Uint8Array, string]> = [
  [oldSquare, 'Unapproved R2 face PNG byte length'],
  [png.subarray(1), 'Unapproved R2 face PNG byte length'],
  [wide, 'Unapproved R2 face PNG header'],
  [altered, 'R2 face PNG bytes differ from the reviewed page'],
];
const denied = await Promise.all(foreign.map(async ([bytes, reason]) => {
  const f = fixture();
  const outcome = await inspect(() => createR2FaceComponentsPngRuntimeDecoder(f.runtime)(bytes));
  return { f, outcome, reason };
}));
test('FND770-2 rejects other faces/dimensions/pages before allocating a bitmap or canvas', () => {
  for (const { f, outcome, reason } of denied) {
    eq(outcome, { error: reason, value: null });
    eq(f.calls, []);
    eq(f.closed(), 0);
  }
});

const backing = new Uint8Array(png.length + 6).fill(255);
backing.set(png, 2);
const alias = fixture();
const reading = inspect(() => createR2FaceComponentsPngRuntimeDecoder(alias.runtime)(backing.subarray(2, 2 + png.length)));
backing.fill(0); // before asynchronous digest and native input both finish
const saved = await reading;
test('FND770-3 exact supplied subarray is owned across SHA and returned RGBA never aliases the canvas', () => {
  if (!saved.value) throw new Error(saved.error);
  ok(alias.given() && Buffer.from(alias.given()!).equals(png));
  alias.rgba[0] = 192;
  eq(saved.value.rgba[0], 65);
  saved.value.rgba[1] = 191;
  eq(alias.rgba[1], 46);
  eq(alias.closed(), 1);
});

const faults: ReadonlyArray<readonly [Step, string, readonly string[]]> = [
  ['bitmap','bitmap-double',['bitmap']],
  ['bitmap-size','R2 face bitmap dimensions differ',['bitmap','close']],
  ['canvas','canvas-double',['bitmap','canvas','close']],
  ['canvas-size','R2 face canvas dimensions differ',['bitmap','canvas','w=0','h=0','close']],
  ['context','R2 face 2D readback is unavailable',['bitmap','canvas','context','w=0','h=0','close']],
  ['draw','draw-double',['bitmap','canvas','context','draw','w=0','h=0','close']],
  ['read','read-double',['bitmap','canvas','context','draw','read','w=0','h=0','close']],
  ['wrong-read-height','R2 face RGBA readback differs',['bitmap','canvas','context','draw','read','w=0','h=0','close']],
  ['wrong-read-length','R2 face RGBA readback differs',['bitmap','canvas','context','draw','read','w=0','h=0','close']],
  ['shrink-width','shrink-double',['bitmap','canvas','context','draw','read','w=0','h=0','close']],
];
const failed = await Promise.all(faults.map(async ([step, reason, trace]) => {
  const f = fixture(step);
  return { f, step, reason, trace, outcome: await inspect(() => createR2FaceComponentsPngRuntimeDecoder(f.runtime)(png)) };
}));
test('FND770-4 rejects rectangular output mismatches and releases all acquired resources on error', () => {
  for (const { f, outcome, step, trace, reason } of failed) {
    eq(outcome, { value: null, error: reason }, step);
    eq(f.calls, trace, step);
    eq(f.closed(), step === 'bitmap' ? 0 : 1, step);
    if (trace.includes('w=0')) eq(f.size(), [0, 0], step);
  }
});

const untouchedSquare = await inspect(() => createR2ActorPngRuntimeDecoder()(png));
test('FND770-5 the original square decoder still rejects the separate face atlas', () => {
  eq(untouchedSquare, { value: null, error: 'Unapproved actor PNG dimensions' });
});

report('WS-FND-770');
