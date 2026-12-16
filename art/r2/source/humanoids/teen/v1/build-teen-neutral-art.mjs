#!/usr/bin/env node
// Local/offline, art-only. No imports from the application or an asset registry.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const here = fileURLToPath(new URL('.', import.meta.url));
const sourceName = 'teen-neutral-originals-v1.svg';
const imageName = 'r2-teen-neutral-alpha-v1.png';
const manifestName = 'r2-teen-neutral-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const size = 512, cell = 128, rim = 4;
const directions = ['S', 'E', 'N', 'W'];
const layers = ['body', 'head', 'hair', 'coat'];
const foot = { x: 64, y: 109 };
const hash = b => createHash('sha256').update(b).digest('hex');
const point = (x, y) => ({ x, y });

function requireArt(ok, note) {
  if (!ok) throw new Error(note);
}
function inspectSource(svg) {
  const root = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">\n';
  requireArt(svg.startsWith(root) && svg.endsWith('</svg>\n') && svg.length < 25_000, 'unexpected SVG canvas or source length');
  const palette = new Set();
  function validateShape(line, direction) {
    const shape = /^  <(path|ellipse)((?: [a-z-]+="[^"<>&\r\n]*")+)\/>$/.exec(line);
    requireArt(shape, 'non-vector or unsupported inline SVG element');
    const attrs = new Map();
    for (const [, key, value] of shape[2].matchAll(/ ([a-z-]+)="([^"]*)"/g)) {
      requireArt(!attrs.has(key), 'duplicate SVG attribute');
      attrs.set(key, value);
    }
    const names = shape[1] === 'path'
      ? ['d', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'transform']
      : ['cx', 'cy', 'rx', 'ry', 'fill', 'transform'];
    requireArt([...attrs.keys()].every(key => names.includes(key)), 'foreign SVG attribute');
    function paint(key, optional) {
      if (optional && !attrs.has(key)) return;
      const value = attrs.get(key);
      requireArt(value === 'none' || /^#[0-9a-f]{6}$/.test(value ?? ''), 'SVG paint is not a literal color');
      if (value !== 'none') palette.add(value);
    }
    function number(key, min, max) {
      const value = attrs.get(key);
      requireArt(/^\d+(?:\.\d+)?$/.test(value ?? '') && Number(value) >= min && Number(value) <= max, 'out-of-range SVG ' + key);
    }
    paint('fill', false);
    if (shape[1] === 'path') {
      requireArt(/^M[MmLlHhVvCcSsQqTtAaZz0-9 .,+-]{3,650}$/.test(attrs.get('d') ?? ''), 'unsupported path data');
      paint('stroke', true);
      if (attrs.has('stroke')) {
        number('stroke-width', 0.6, 3);
        requireArt(attrs.get('stroke-linecap') === 'round' && attrs.get('stroke-linejoin') === 'round', 'unexpected stroke mode');
      } else {
        requireArt(!attrs.has('stroke-width') && !attrs.has('stroke-linecap') && !attrs.has('stroke-linejoin'), 'orphan stroke detail');
      }
    } else {
      for (const key of ['cx', 'cy']) number(key, 4, 124);
      for (const key of ['rx', 'ry']) number(key, 0.1, 9);
    }
    if (direction === 'W') requireArt(attrs.get('transform') === 'translate(128 0) scale(-1 1)', 'wrong W artwork mirror');
    else requireArt(!attrs.has('transform'), 'unexpected per-shape transform');
  }
  const rows = svg.slice(root.length, -'</svg>\n'.length).trimEnd().split('\n');
  let next = 0;
  const frames = directions.flatMap((direction, y) => layers.map((layer, x) => {
    const sourceGroup = 'teen-' + layer + '-' + direction;
    requireArt(rows[next++] === '<g id="' + sourceGroup + '" transform="translate(' + x * cell + ' ' + y * cell + ')">', 'absent, duplicate or misplaced source group: ' + sourceGroup);
    let shapeCount = 0;
    while (next < rows.length && rows[next] !== '</g>') {
      validateShape(rows[next++], direction);
      shapeCount++;
    }
    requireArt(rows[next++] === '</g>' && shapeCount >= 3 && shapeCount <= 18, 'incomplete source layer: ' + sourceGroup);
    return { direction, layer, sourceGroup, shapeCount, frame: { x: x * cell, y: y * cell, w: cell, h: cell } };
  }));
  requireArt(next === rows.length && palette.size >= 12, 'unowned source or incomplete authored palette');
  return frames;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let bit = 0; bit < 8; bit++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ crcTable[(value ^ byte) & 255];
  return (value ^ 0xffffffff) >>> 0;
}
function readPixels(bytes) {
  requireArt(bytes.length > 2000 && bytes.length < 155_000 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'invalid PNG signature or size budget');
  const idat = [];
  let ptr = 8, seenHead = false, ended = false;
  while (ptr < bytes.length) {
    requireArt(ptr + 12 <= bytes.length && !ended, 'trailing or truncated PNG');
    const n = bytes.readUInt32BE(ptr), end = ptr + 12 + n;
    requireArt(end <= bytes.length, 'truncated PNG chunk');
    const tag = bytes.toString('ascii', ptr + 4, ptr + 8), data = bytes.subarray(ptr + 8, end - 4);
    requireArt(crc32(bytes.subarray(ptr + 4, end - 4)) === bytes.readUInt32BE(end - 4), 'CRC mismatch: ' + tag);
    if (tag === 'IHDR' && ptr === 8) {
      requireArt(n === 13 && data.readUInt32BE(0) === size && data.readUInt32BE(4) === size &&
        data.subarray(8).equals(Buffer.from([8,6,0,0,0])), 'unexpected dimensions, depth, RGB alpha or interlace');
      seenHead = true;
    } else {
      requireArt(seenHead, 'missing PNG header');
      if (tag === 'IDAT') idat.push(data);
      else if (tag === 'IEND') { requireArt(n === 0 && idat.length, 'invalid PNG ending'); ended = true; }
      else if (tag === 'pHYs') requireArt(n === 9, 'malformed pixel-density metadata');
      else if (tag === 'tEXt') requireArt(data.equals(Buffer.from('Software\0www.inkscape.org')), 'unexpected PNG text');
      else requireArt(false, 'unreviewed PNG metadata: ' + tag);
    }
    ptr = end;
  }
  requireArt(ended && ptr === bytes.length, 'unterminated PNG');
  const stride = size * 4, length = (stride + 1) * size;
  const compressed = inflateSync(Buffer.concat(idat), { maxOutputLength: length });
  requireArt(compressed.length === length, 'unexpected scanline size');
  const rgba = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const type = compressed[y * (stride + 1)], start = y * stride;
    requireArt(type <= 4, 'unknown PNG scanline filter');
    for (let x = 0; x < stride; x++) {
      const i = start + x, a = x >= 4 ? rgba[i - 4] : 0, b = y ? rgba[i - stride] : 0;
      const c = y && x >= 4 ? rgba[i - stride - 4] : 0;
      const p = a + b - c, pa = Math.abs(p-a), pb = Math.abs(p-b), pc = Math.abs(p-c);
      const guess = [0, a, b, (a+b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][type];
      rgba[i] = (compressed[y * (stride + 1) + 1 + x] + guess) & 255;
    }
  }
  return rgba;
}
function anchorsFor(direction) {
  const x = { S: 64, E: 65, N: 64, W: 63 }[direction];
  const reflect = p => point(128 - p.x, p.y);
  const sideEye = point(73.7, 37.1), sideBrow = point(73.3, 33.6);
  const sideNose = point(76.4, 40.1), sideMouth = point(74.2, 44);
  const south = direction === 'S', east = direction === 'E', west = direction === 'W';
  return {
    'foot.center': foot,
    neck: point(x, 51),
    'head.center': point(x, 36.6),
    hairline: point(x, 24),
    'wardrobe.chest': point(x, 63),
    'wardrobe.waist': point(x, 74),
    'face.eyes.L': south ? point(69.28, 37.08) : west ? reflect(sideEye) : null,
    'face.eyes.R': south ? point(58.72, 37.08) : east ? sideEye : null,
    'face.brows.L': south ? point(69.28, 33.8) : west ? reflect(sideBrow) : null,
    'face.brows.R': south ? point(58.72, 33.8) : east ? sideBrow : null,
    'face.nose': south ? point(64, 39.9) : east ? sideNose : west ? reflect(sideNose) : null,
    'face.mouth': south ? point(64, 42.36) : east ? sideMouth : west ? reflect(sideMouth) : null,
  };
}
function inspectRaster(rgba, plan) {
  const lookup = (f, x, y) => rgba[((f.frame.y + y) * size + f.frame.x + x) * 4 + 3];
  const raster = plan.map(frame => {
    let minX = cell, minY = cell, maxX = -1, maxY = -1, count = 0, opaque = 0;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const alpha = lookup(frame, x, y);
      if (!alpha) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      count++; if (alpha === 255) opaque++;
    }
    const guardPx = Math.min(minX, minY, cell - 1 - maxX, cell - 1 - maxY);
    requireArt(count >= 300 && opaque >= 220 && count !== opaque && guardPx >= rim, 'empty, clipped or no alpha edge: ' + frame.sourceGroup);
    return { ...frame, alphaBoundsPxInFrame: { x: minX, y: minY, w: maxX-minX+1, h: maxY-minY+1, guardPx, nonzeroPixels: count, opaquePixels: opaque } };
  });
  const socket = (f, p) => lookup(f, Math.round(p.x), Math.round(p.y));
  for (const direction of directions) {
    const [body, head, hair, coat] = raster.filter(f => f.direction === direction);
    const a = anchorsFor(direction);
    for (const f of [body, head]) requireArt(socket(f, a.neck) >= 220, 'body/head disconnect: ' + direction);
    requireArt(socket(hair, a.hairline) >= 220, 'hairline disconnect: ' + direction);
    const footSample = direction === 'E' ? 70 : direction === 'W' ? 58 : 54;
    requireArt(lookup(body, footSample, 108) >= 220 && body.alphaBoundsPxInFrame.y + body.alphaBoundsPxInFrame.h - 1 <= 110, 'soles disagree with shared ground: ' + direction);
    let coatContact = 0;
    for (let y = 60; y <= 74; y++) for (let x = 56; x <= 72; x++) {
      if (lookup(coat, x, y) === 255 && lookup(body, x, y) === 255) coatContact++;
    }
    requireArt(coatContact >= 95 && coat.alphaBoundsPxInFrame.y >= 49, 'coat is not a separate fitted torso overlay: ' + direction);
    for (const [key, p] of Object.entries(a)) if (p && key.startsWith('face.')) {
      requireArt(socket(head, p) === 255 && socket(hair, p) <= 20 && socket(coat, p) === 0, 'face authoring socket is unreachable: ' + direction + ' ' + key);
    }
  }
  return raster;
}

function main() {
  const args = process.argv.slice(2);
  const check = args.length === 1 && args[0] === '--check';
  const emit = args.length === 2 && args[0] === '--emit' && isAbsolute(args[1]);
  requireArt(check || emit, 'use --check or --emit /absolute/existing-empty-directory');
  if (emit) requireArt(lstatSync(args[1]).isDirectory() && readdirSync(args[1]).length === 0, 'output must be an empty, real directory');
  const original = readFileSync(join(here, sourceName));
  const plan = inspectSource(original.toString('utf8'));
  const version = spawnSync('inkscape', ['--version'], { encoding: 'utf8', timeout: 10_000 });
  requireArt(version.status === 0 && version.stdout.trim() === engine, 'exact art export Inkscape build is required: ' + engine);
  const work = mkdtempSync(join(tmpdir(), 'r2-teen-atlas-'));
  try {
    const svg = join(work, sourceName), png = join(work, imageName);
    writeFileSync(svg, original, { flag: 'wx' });
    const render = spawnSync('inkscape', [svg, '--export-area-page', '--export-background-opacity=0', '--export-filename=' + png],
      { encoding: 'utf8', timeout: 30_000 });
    requireArt(render.status === 0, 'Inkscape export failed: ' + (render.stderr ?? '').trim());
    const bytes = readFileSync(png), pixels = inspectRaster(readPixels(bytes), plan);
    const info = {
      schema: 'r2.teen-neutral-rig-art.candidate@1',
      artifactStatus: 'offline-art-candidate-only',
      source: { file: sourceName, sha256: hash(original), authoring: 'original-editable-vector', exporter: 'build-teen-neutral-art.mjs', engine },
      rig: { artKey: 'r2.teen.neutral.d4.v1', stage: 'TEEN', pose: 'idle', sourceSize: { w: cell, h: cell }, footPx: foot,
        coordinates: 'top-left-pixels', directions, paletteSwatch: 'neutral-warm-study-v1',
        anatomyOnly: ['body', 'head', 'hair'], wardrobeOnly: ['coat'],
        face: 'unpainted skin; placement sockets only, no approved face components',
        layerOrder: ['body', 'head', 'future-TEEN-face-only-when-authored', 'hair', 'coat'],
        compatibility: 'only these exact TEEN art parts; common canvas/foot convention is not cross-stage or runtime compatibility' },
      page: { file: imageName, bytes: bytes.length, sha256: hash(bytes), format: 'RGBA8888', size: { w: size, h: size },
        layout: 'direction rows, layer columns, ' + cell + ' pixel cells',
        minimumAlphaGuardPx: rim, samplerProposal: { mag: 'nearest', min: 'nearest', generateMipmaps: false, srgb: true, flipY: true, alpha: 'straight' } },
      directions: Object.fromEntries(directions.map(d => [d, {
        facing: d, view: ({S:'front', E:'profile-facing-screen-right', N:'back', W:'profile-facing-screen-left'})[d],
        mirrorOf: d === 'W' ? 'E' : null, anchor: anchorsFor(d),
      }])),
      frames: pixels.map(f => ({
        key: 'r2.teenNeutral.v1.' + f.direction + '.' + f.layer,
        stage: 'TEEN', direction: f.direction, action: 'idle', sourceGroup: f.sourceGroup, svgShapes: f.shapeCount, layer: f.layer,
        bindTo: ({ body: 'foot.center', head: 'neck', hair: 'hairline', coat: 'wardrobe.chest' })[f.layer],
        footPx: foot, frame: f.frame, alphaBoundsPxInFrame: f.alphaBoundsPxInFrame,
      })),
    };
    const manifest = Buffer.from(JSON.stringify(info, null, 2) + '\n');
    if (check) {
      requireArt(readFileSync(join(here, imageName)).equals(bytes), 'versioned PNG reproduction mismatch');
      requireArt(readFileSync(join(here, manifestName)).equals(manifest), 'versioned manifest reproduction mismatch');
    } else {
      writeFileSync(join(args[1], imageName), bytes, { flag: 'wx' });
      writeFileSync(join(args[1], manifestName), manifest, { flag: 'wx' });
    }
    console.log('TEEN idle candidate: ' + pixels.length + ' guarded alpha layers, ' + bytes.length + ' bytes, PNG sha256 ' + hash(bytes));
  } finally {
    // This exact directory was made by mkdtemp above and is not user data.
    for (const name of [sourceName, imageName]) rmSync(join(work, name), { force: true });
    rmdirSync(work);
  }
}

try { main(); } catch (issue) { console.error(String(issue)); process.exitCode = 1; }
