// Offline authoring only. No registered IDs, runtime loaders or network fetches.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, inflateSync } from 'node:zlib';

const dir = fileURLToPath(new URL('.', import.meta.url));
const source = 'creek-waterworks-originals-v1.svg';
const image = 'r2-creek-waterworks-alpha-v1.png';
const manifest = 'r2-creek-waterworks-art-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const keys = ['gate-seated', 'gate-flowing', 'meter-dry', 'meter-supplied'];
const cell = 256, size = cell * 2, stride = size * 4, rim = 12;

// Read the exact, locally generated RGBA page. Check alpha after reversing PNG row filters.
function decodePage(png) {
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
  assert.deepEqual([...png.subarray(24, 29)], [8, 6, 0, 0, 0]);
  const chunks = [];
  for (let i = 8; i < png.length;) {
    const end = i + 8 + png.readUInt32BE(i);
    assert.equal(crc32(png.subarray(i + 4, end)), png.readUInt32BE(end));
    if (png.toString('ascii', i + 4, i + 8) === 'IDAT') chunks.push(png.subarray(i + 8, end));
    i = end + 4;
  }
  const rows = inflateSync(Buffer.concat(chunks), { maxOutputLength: (stride + 1) * size });
  assert.equal(rows.length, (stride + 1) * size);
  const pixels = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    const offset = y * (stride + 1), filter = rows[offset];
    assert.ok(filter <= 4);
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x;
      const a = x >= 4 ? pixels[i - 4] : 0;
      const b = y ? pixels[i - stride] : 0;
      const c = x >= 4 && y ? pixels[i - stride - 4] : 0;
      const da = Math.abs(b - c), db = Math.abs(a - c), dc = Math.abs(a + b - 2 * c);
      const paeth = da <= db && da <= dc ? a : db <= dc ? b : c;
      const prediction = [0, a, b, (a + b) >> 1, paeth][filter];
      pixels[i] = rows[offset + 1 + x] + prediction;
    }
  }
  return pixels;
}

function describe(pixels, id, index) {
  const rect = { x: (index % 2) * cell, y: Math.floor(index / 2) * cell, w: cell, h: cell };
  const color = (x, y) => pixels.readUInt32BE(((rect.y + y) * size + rect.x + x) * 4);
  let left = cell, top = cell, right = -1, bottom = -1;
  for (let y = 0; y < cell; y++) {
    for (let x = 0; x < cell; x++) {
      if (!(color(x, y) & 255)) continue;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
    }
  }
  assert.ok(left >= rim && top >= rim && right < cell - rim && bottom < cell - rim, id + ' bleeds');
  assert.equal(color(128, 208) & 255, 255, id + ' missing footing');
  // Bind the four labels to the painted blade, moving water and actual float position.
  if (id === 'gate-seated') assert.equal(color(115, 160), 0xbb7746ff);
  if (id === 'gate-flowing') assert.equal(color(125, 167), 0x57b7bdff);
  if (id.startsWith('meter-')) {
    const high = id === 'meter-supplied';
    assert.equal(color(153, high ? 97 : 159), 0xffc25aff);
    if (high) assert.equal(color(179, 162), 0x437988ff); // Water behind the raised float.
    else assert.equal(color(179, 100) & 255, 0);
  }
  return {
    key: 'r2.creekWaterworks.art.v1.' + id, rect,
    visualAnchorPx: { x: 128, y: 208 },
    alphaBoundsPxInFrame: { x: left, y: top, w: right - left + 1, h: bottom - top + 1 },
  };
}

function build(work) {
  const bytes = readFileSync(join(dir, source));
  const svg = bytes.toString('utf8');
  assert.doesNotMatch(svg, /<!DOCTYPE|<!ENTITY|<\?|<(?:image|script|foreignObject|style)\b|url\(|href="(?!#[a-z-]+")/i);
  for (const key of keys) assert.equal(svg.split('id="' + key + '"').length, 2);
  const input = join(work, source), output = join(work, image);
  writeFileSync(input, bytes, { flag: 'wx' });
  const run = args => execFileSync('inkscape', args, {
    timeout: 30000, encoding: 'utf8', stdio: 'pipe',
    env: { ...process.env, XDG_CONFIG_HOME: join(work, 'config'), XDG_CACHE_HOME: join(work, 'cache') },
  });
  assert.equal(run(['--version']).trim(), engine);
  run([input, '--export-area-page', '--export-background-opacity=0', '--export-filename=' + output]);
  const png = readFileSync(output);
  const pixels = decodePage(png);
  const data = {
    schema: 'r2.creek-waterworks-art.candidate@1', status: 'original-region-art-candidate-only',
    source: { file: source, sha256: sha256(bytes), engine, provenance: 'Project-original vectors. No external inputs.' },
    page: {
      file: image, size: { w: size, h: size }, format: 'RGBA8888', coordinates: 'top-left-pixels',
      bytes: png.length, baseDecodeBytes: pixels.length, sha256: sha256(png), alphaTransparentRimMinPx: rim,
    },
    constraints: 'Static endpoints only. Hide on unknown or stale state. No placement, collision, action, water simulation, receipt or reward.',
    frames: keys.map((id, index) => describe(pixels, id, index)),
  };
  return [[image, png], [manifest, Buffer.from(JSON.stringify(data, null, 2) + '\n')]];
}

const args = process.argv.slice(2);
const check = args.length === 1 && args[0] === '--check';
if (!check) {
  assert.ok(args.length === 2 && args[0] === '--emit' && isAbsolute(args[1]), 'use --check or --emit /absolute/empty/directory');
  assert.ok(lstatSync(args[1]).isDirectory() && !readdirSync(args[1]).length, 'output directory must be empty');
}
const work = mkdtempSync(join(tmpdir(), 'r2-waterworks-'));
try {
  for (const [name, bytes] of build(work)) {
    if (check) assert.ok(readFileSync(join(dir, name)).equals(bytes), name + ' differs from source');
    else writeFileSync(join(args[1], name), bytes, { flag: 'wx' });
    console.log(name, bytes.length, sha256(bytes));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
