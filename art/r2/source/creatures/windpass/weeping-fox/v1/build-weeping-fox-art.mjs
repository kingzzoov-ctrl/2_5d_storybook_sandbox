#!/usr/bin/env node
// Standalone exporter and offline composition proof for original vector art.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const dir = fileURLToPath(new URL('.', import.meta.url));
const sourceName = 'weeping-fox-originals-v1.svg';
const imageName = 'r2-windpass-weeping-fox-alpha-v1.png';
const manifestName = 'r2-windpass-weeping-fox-v1.json';
const engine = 'Inkscape 1.4 (e7c3feb100, 2024-10-09)';
const size = 512, cell = 256, rim = 8;
const placement = { x: 128, y: 216 };
const socket = { x: 105, y: 124 };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const bodyParts = ['tail-bloom', 'stance', 'head-and-ears', 'trim'];
const plan = [
  ['idle-art', 'pose-idle', 0, 0, bodyParts, true],
  ['p1-windup-body-art', 'pose-p1-body', 256, 0, bodyParts, true],
  ['settle-study-art', 'pose-settle-study', 0, 256, bodyParts, true],
  ['p1-paper-fan-art', 'pose-p1-fan', 256, 256, ['paper-leaf', 'ribs-and-handle'], false],
];

function requireArt(ok, why) {
  if (!ok) throw new Error(why);
}
function verifyVectors(svg) {
  const root = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">\n';
  requireArt(svg.startsWith(root) && svg.endsWith('</svg>\n') && svg.length <= 32_000, 'foreign SVG root or source size');
  const rows = svg.slice(root.length, -'</svg>\n'.length).trimEnd().split('\n');
  let cursor = 0;
  const paints = new Set();
  function verifyShape(row) {
    const fit = /^    <(path|ellipse)((?: [a-z-]+="[^"<>&\r\n]*")+)\/>$/.exec(row);
    requireArt(fit, 'non-vector or foreign SVG shape');
    const attrs = new Map();
    for (const [, k, v] of fit[2].matchAll(/ ([a-z-]+)="([^"]*)"/g)) {
      requireArt(!attrs.has(k), 'duplicate SVG attribute');
      attrs.set(k, v);
    }
    const path = fit[1] === 'path';
    const allow = path ? ['d','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin'] : ['cx','cy','rx','ry','fill'];
    requireArt([...attrs.keys()].every(k => allow.includes(k)), 'foreign SVG attribute');
    const paint = k => {
      const val = attrs.get(k);
      requireArt(val === 'none' || /^#[0-9a-f]{6}$/.test(val ?? ''), 'SVG paint is not a closed literal');
      if (val !== 'none') paints.add(val);
    };
    const numeric = (k, low, high) => {
      const val = attrs.get(k);
      requireArt(/^\d+(?:\.\d+)?$/.test(val ?? '') && Number(val) >= low && Number(val) <= high, 'bad SVG ' + k);
    };
    paint('fill');
    if (path) {
      requireArt(/^M[MmLlHhVvCcSsQqTtAaZz0-9 .,+-]{6,950}$/.test(attrs.get('d') ?? ''), 'unsupported SVG path data');
      if (attrs.has('stroke')) {
        paint('stroke'); numeric('stroke-width', 0.6, 4.0);
        requireArt(attrs.get('stroke-linecap') === 'round' && attrs.get('stroke-linejoin') === 'round', 'unknown stroke policy');
      } else requireArt(![...attrs.keys()].some(k => k.startsWith('stroke')), 'orphan SVG stroke attribute');
    } else {
      for (const k of ['cx','cy']) numeric(k, 8, 248);
      for (const k of ['rx','ry']) numeric(k, 0.4, 8);
    }
  }
  const frames = plan.map(([key, group, x, y, roles, body]) => {
    requireArt(rows[cursor++] === '<g id="' + group + '" transform="translate(' + x + ' ' + y + ')">', 'missing or shifted atlas group: ' + group);
    const components = roles.map(role => {
      const id = group + '-' + role;
      requireArt(rows[cursor++] === '  <g id="' + id + '">', 'absent or unrelated editable layer: ' + id);
      let shapes = 0;
      while (cursor < rows.length && rows[cursor] !== '  </g>') { verifyShape(rows[cursor++]); shapes++; }
      requireArt(rows[cursor++] === '  </g>' && shapes >= 4 && shapes <= 20, 'incomplete editable layer: ' + id);
      return { role, sourceGroup: id, shapes };
    });
    requireArt(rows[cursor++] === '</g>', 'unbound SVG artwork');
    return { key, sourceGroup: group, frame: { x, y, w: cell, h: cell }, body, components };
  });
  requireArt(cursor === rows.length && paints.size >= 14, 'foreign SVG or missing original palette');
  return frames;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let b = 0; b < 8; b++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});
function crc32(bytes) {
  let acc = 0xffffffff;
  for (const b of bytes) acc = (acc >>> 8) ^ crcTable[(acc ^ b) & 255];
  return (acc ^ 0xffffffff) >>> 0;
}
function rasterPixels(bytes) {
  requireArt(bytes.length >= 2000 && bytes.length <= 205_000 &&
    bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])), 'invalid PNG header or encoded limit');
  const idat = [];
  let cursor = 8, ihdr = false, ended = false;
  while (cursor < bytes.length) {
    requireArt(cursor + 12 <= bytes.length && !ended, 'truncated or extra PNG chunks');
    const len = bytes.readUInt32BE(cursor), end = cursor + 12 + len;
    requireArt(end <= bytes.length, 'truncated PNG payload');
    const type = bytes.toString('ascii', cursor + 4, cursor + 8), c = bytes.subarray(cursor + 8, end - 4);
    requireArt(crc32(bytes.subarray(cursor + 4, end - 4)) === bytes.readUInt32BE(end - 4), 'PNG chunk CRC mismatch');
    if (type === 'IHDR' && cursor === 8) {
      requireArt(len === 13 && c.readUInt32BE() === size && c.readUInt32BE(4) === size &&
        c.subarray(8).equals(Buffer.from([8,6,0,0,0])), 'expected non-interlaced 8-bit RGBA');
      ihdr = true;
    } else {
      requireArt(ihdr, 'unexpected PNG chunk before IHDR');
      if (type === 'IDAT') idat.push(c);
      else if (type === 'pHYs') requireArt(len === 9, 'bad pixel density metadata');
      else if (type === 'tEXt') requireArt(c.equals(Buffer.from('Software\0www.inkscape.org')), 'unexpected PNG text');
      else if (type === 'IEND') { requireArt(len === 0 && idat.length, 'invalid PNG ending'); ended = true; }
      else requireArt(false, 'unreviewed metadata: ' + type);
    }
    cursor = end;
  }
  requireArt(ended && cursor === bytes.length, 'incomplete PNG');
  const stride = size * 4, length = size * (stride + 1);
  const rows = inflateSync(Buffer.concat(idat), { maxOutputLength: length });
  requireArt(rows.length === length, 'invalid RGBA scanlines');
  const rgba = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    const root = y * (stride + 1), kind = rows[root];
    requireArt(kind <= 4, 'unknown PNG filter');
    for (let x = 0; x < stride; x++) {
      const i = y * stride + x, a = x >= 4 ? rgba[i-4] : 0, b = y ? rgba[i-stride] : 0, c = y && x >= 4 ? rgba[i-stride-4] : 0;
      const p = a + b - c, pa = Math.abs(p-a), pb = Math.abs(p-b), pc = Math.abs(p-c);
      const guess = kind === 0 ? 0 : kind === 1 ? a : kind === 2 ? b : kind === 3 ? (a+b) >> 1 :
        pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      rgba[i] = (rows[root + x + 1] + guess) & 255;
    }
  }
  return rgba;
}
function inspectAlpha(pixels, frames) {
  const alpha = (p, x, y) => pixels[((p.frame.y + y) * size + p.frame.x + x) * 4 + 3];
  const threshold = 192;
  for (const p of frames) {
    let minX = cell, minY = cell, maxX = -1, maxY = -1, nonzero = 0, opaque = 0, floor = 0;
    for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const a = alpha(p,x,y);
      if (!a) continue;
      minX = Math.min(minX,x); minY = Math.min(minY,y);
      maxX = Math.max(maxX,x); maxY = Math.max(maxY,y);
      nonzero++; if (a === 255) opaque++;
      if (x >= 80 && x <= 164 && y === 215 && a >= threshold) floor++;
    }
    const margin = Math.min(minX, minY, cell-1-maxX, cell-1-maxY);
    requireArt(nonzero > (p.body ? 12_000 : 3000) && opaque < nonzero && opaque > (p.body ? 11_000 : 2600) && margin >= rim, 'missing or unguarded genuine transparency: ' + p.key);
    if (p.body) requireArt(maxY >= 215 && maxY <= 218 && floor > 25, 'ground pivot no longer corresponds to planted paws: ' + p.key);
    else requireArt(maxY <= 134 && alpha(p,socket.x,socket.y) >= threshold, 'detachable fan is not attached at the authored grip');
    p.alphaBoundsPxInFrame = { x: minX, y: minY, w: maxX-minX+1, h: maxY-minY+1, minimumRimPx: margin, nonzeroPixels: nonzero, opaquePixels: opaque };
  }
  const [idle, body, settle, fan] = frames;
  requireArt(alpha(body,socket.x,socket.y) >= threshold, 'forepaw missing at detachable fan binding');
  let shared = 0, added = 0, gripOverlap = 0, faceOverlap = 0;
  for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
    if (alpha(fan,x,y) < threshold) continue;
    if (alpha(body,x,y) < threshold) added++;
    else {
      shared++;
      if (x >= 96 && x <= 110 && y >= 115 && y <= 131) gripOverlap++;
      if (x >= 87 && x <= 135 && y >= 79 && y <= 110) faceOverlap++;
    }
  }
  requireArt(added >= 2600 && gripOverlap >= 35 && faceOverlap === 0 && shared <= 700, 'fan does not form a genuine distinct overlay or unnecessarily hides the fox face');
  const monoAt = (p,x,y) => alpha(p,x,y) >= threshold;
  const silhouetteProof = [60,90,120].map(framePixels => {
    let idleVsHoisted = 0, hoistedVsSettle = 0, visibleFanOnly = 0;
    for (let y = 0; y < framePixels; y++) for (let x = 0; x < framePixels; x++) {
      const sx = Math.floor((x + .5) * cell / framePixels), sy = Math.floor((y + .5) * cell / framePixels);
      const shape = monoAt(body,sx,sy), prop = monoAt(fan,sx,sy), hoisted = shape || prop;
      if (monoAt(idle,sx,sy) !== hoisted) idleVsHoisted++;
      if (monoAt(settle,sx,sy) !== hoisted) hoistedVsSettle++;
      if (prop && !shape) visibleFanOnly++;
    }
    requireArt(idleVsHoisted >= framePixels*framePixels*.055 && hoistedVsSettle >= framePixels*framePixels*.075 &&
      visibleFanOnly >= framePixels*framePixels*.036, 'color-independent folded fan or posture lost at size ' + framePixels);
    return { framePixels, idleVsHoisted, hoistedVsSettle, visibleFanOnly };
  });
  return { alphaThreshold: threshold, paperOverFigurePixels: shared, gripOverlapPixels: gripOverlap, fanAddsSilhouettePixels: added, faceOverlapPixels: faceOverlap, colorFreeNearestMask: silhouetteProof };
}
function run() {
  const args = process.argv.slice(2);
  const check = args.length === 1 && args[0] === '--check';
  const emit = args.length === 2 && args[0] === '--emit' && isAbsolute(args[1]);
  requireArt(check || emit, 'use --check or --emit /absolute/existing-empty-directory');
  if (emit) requireArt(lstatSync(args[1]).isDirectory() && readdirSync(args[1]).length === 0, 'output must be a genuinely empty directory');
  const original = readFileSync(join(dir,sourceName));
  const frames = verifyVectors(original.toString('utf8'));
  const version = spawnSync('inkscape',['--version'],{ encoding:'utf8',timeout:10_000 });
  requireArt(version.status === 0 && version.stdout.trim() === engine, 'exact offline art export required: ' + engine);
  const scratch = mkdtempSync(join(tmpdir(),'r2-weeping-fox-'));
  try {
    const svg = join(scratch,sourceName), png = join(scratch,imageName);
    writeFileSync(svg,original,{ flag:'wx' });
    const out = spawnSync('inkscape',[svg,'--export-area-page','--export-background-opacity=0','--export-filename='+png],
      { encoding:'utf8',timeout:30_000 });
    requireArt(out.status === 0, 'Inkscape export failed: ' + (out.stderr ?? '').trim());
    const bytes = readFileSync(png);
    const scaleProof = inspectAlpha(rasterPixels(bytes),frames);
    const manifest = Buffer.from(JSON.stringify({
      schema: 'r2.windpass-weeping-fox-art.candidate@1',
      status: 'offline-original-art-candidate-only',
      source: { file: sourceName, sha256: digest(original), exporter: 'build-weeping-fox-art.mjs', engine, provenance:'original editable project vector; no source bitmap dependencies' },
      page: { file: imageName, bytes: bytes.length, sha256: digest(bytes), size: { w:size,h:size }, format:'RGBA8888',
        baseDecodeBytes: size*size*4, coordinates:'top-left-pixels', minTransparentRimPx:rim,
        samplerProposal:{ mag:'nearest',min:'nearest',generateMipmaps:false,srgb:true,flipY:true,alpha:'straight' } },
      art: { version: 'r2.windpass.weepingFox.v1', frameSize:{w:cell,h:cell}, registrationPx:placement,
        gripForP1PaperFanPx:socket, view:'fixed editorial three-quarter portrait, not authoritative facing',
        studies:{ idle:['idle-art'], p1HoistedPaperFan:['p1-windup-body-art','p1-paper-fan-art'], settleEditorialOnly:['settle-study-art'] },
        compositing:{ p1HoistedPaperFan:'source-over in listed order; shared registration and no per-layer trimming' },
        limitations:'No facing, timing, impact, trajectories, damage, hit geometry, ground warnings, reveal, loot, encounter attachment, deploy or live ID.' },
      frames: frames.map(({ key, sourceGroup, frame, body, components, alphaBoundsPxInFrame }) => ({
        key: 'r2.weepingFox.v1.' + key, artRole:key, plane:body?'figure':'front-prop-only', sourceGroup,
        frame, registrationPx:placement, footPx:body ? placement : null, components, alphaBoundsPxInFrame
      })),
      offlineRasterProof: scaleProof,
    },null,2)+'\n');
    if (check) {
      requireArt(readFileSync(join(dir,imageName)).equals(bytes), 'sealed PNG reproduction mismatch');
      requireArt(readFileSync(join(dir,manifestName)).equals(manifest), 'sealed manifest reproduction mismatch');
    } else {
      writeFileSync(join(args[1],imageName),bytes,{flag:'wx'});
      writeFileSync(join(args[1],manifestName),manifest,{flag:'wx'});
    }
    console.log('Four independently guarded RGBA frames and color-free P1 render proof; ' + bytes.length + ' B sha256 ' + digest(bytes));
    console.log(JSON.stringify(scaleProof));
  } finally {
    for (const name of [sourceName,imageName]) rmSync(join(scratch,name),{force:true});
    rmdirSync(scratch);
  }
}
try { run(); } catch (error) { console.error(String(error)); process.exitCode=1; }
