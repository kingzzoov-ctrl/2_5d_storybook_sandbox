/**
 * WLD-07: optional ordinary-play packed terrain generation lane.
 *
 * v2 is adjacent to, not a replacement for, the existing v1 terrain lane.
 * The negotiated current connection and accepted room are caller concerns.
 * Neither a valid control nor successfully decoded bytes grant game authority.
 */
import { BaseFluid, CHUNK_CELLS, CHUNK_SIZE, Elevation, packTile } from '../types/tile.ts';
import { MAX_U32, assertU32 } from './delta.ts';
import {
  CHUNK_CELL_BYTES,
  CHUNK_HEAD_BYTES,
  TERRAIN_CHUNK_BYTES,
  TERRAIN_FRAME_TAG,
} from './terrain.ts';
import type { TerrainChunk, TerrainChunkInput } from './terrain.ts';

export const ORDINARY_TERRAIN_GENERATION = 'ordinary-terrain-generation@1';
export const ORDINARY_TERRAIN_SIDE = 512;
export const ORDINARY_TERRAIN_CHUNKS_SIDE = 32;
export const ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME = 8;
const WIRE_VERSION = 2;
const HEADER_BYTES = 32;
const CHUNK_COUNT = ORDINARY_TERRAIN_CHUNKS_SIDE * ORDINARY_TERRAIN_CHUNKS_SIDE;
const MASK_BYTES = CHUNK_COUNT / 8;
const MASK_HEX_CHARS = MASK_BYTES * 2;
const G_HEX_CHARS = 32;
const HEX = '0123456789abcdef';
const G_NONZERO = /[1-9a-f]/;
const NON_LOWER_HEX = /[^0-9a-f]/;

// Validation only. Emptiness comes from the native source; this value is
// never substituted for the source's proof or minted as a native chunk.
const CANONICAL_EMPTY_PACKED = packTile({
  elev: Elevation.GROUND,
  base: BaseFluid.VOID,
  floor: 0,
  wire: 0,
  obj: 0,
  meta: 0,
});

export interface OrdinaryTerrainStamp {
  generation: string;
  revision: number;
  stream: number;
  seq: number;
}

export interface OrdinaryTerrainManifest extends OrdinaryTerrainStamp {
  t: 'terrainMapManifest';
  roomId: string;
  minX: 0;
  minY: 0;
  width: typeof ORDINARY_TERRAIN_SIDE;
  height: typeof ORDINARY_TERRAIN_SIDE;
  chunkSize: typeof CHUNK_SIZE;
  /** 128 bytes of lower-case hex: bit (cy * 32 + cx) % 8, low bit first. */
  mask: string;
  presentCount: number;
  emptyPacked: number;
}

export interface OrdinaryTerrainComplete extends OrdinaryTerrainStamp {
  t: 'terrainMapComplete';
  roomId: string;
  presentCount: number;
}

export interface OrdinaryTerrainUnavailable {
  t: 'terrainMapUnavailable';
  roomId: string;
  generation: string | null;
  stream: number;
  seq: number;
  reason: 'no-source' | 'unknown-scope' | 'changed-root';
}

export type OrdinaryTerrainControl =
  | OrdinaryTerrainManifest
  | OrdinaryTerrainComplete
  | OrdinaryTerrainUnavailable;

const STAMP_KEYS = ['generation', 'revision', 'stream', 'seq'] as const;
const MANIFEST_KEYS = [
  't', 'roomId', ...STAMP_KEYS, 'minX', 'minY', 'width', 'height',
  'chunkSize', 'mask', 'presentCount', 'emptyPacked',
] as const;
const COMPLETE_KEYS = ['t', 'roomId', ...STAMP_KEYS, 'presentCount'] as const;
const UNAVAILABLE_KEYS = ['t', 'roomId', 'generation', 'stream', 'seq', 'reason'] as const;

function positiveU32(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= MAX_U32;
}

function isGeneration(value: unknown): value is string {
  return typeof value === 'string'
    && value.length === G_HEX_CHARS && !NON_LOWER_HEX.test(value) && G_NONZERO.test(value);
}

function presentCountInRange(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= CHUNK_COUNT;
}

function ownsExactly(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

function hexByte(text: string, charOffset: number): number {
  if (charOffset < 0 || charOffset + 1 >= text.length) return -1;
  const high = HEX.indexOf(text.charAt(charOffset));
  const low = HEX.indexOf(text.charAt(charOffset + 1));
  return high < 0 || low < 0 ? -1 : (high << 4) | low;
}

function byteHex(value: number): string {
  return HEX.charAt(value >>> 4) + HEX.charAt(value & 15);
}

function indexOfChunk(cx: number, cy: number): number {
  if (!Number.isInteger(cx) || !Number.isInteger(cy)
    || cx < 0 || cy < 0 || cx >= ORDINARY_TERRAIN_CHUNKS_SIDE || cy >= ORDINARY_TERRAIN_CHUNKS_SIDE) {
    return -1;
  }
  return cy * ORDINARY_TERRAIN_CHUNKS_SIDE + cx;
}

function popcountMask(mask: string): number {
  let count = 0;
  for (let offset = 0; offset < MASK_HEX_CHARS; offset += 2) {
    let bits = hexByte(mask, offset);
    while (bits > 0) {
      count++;
      bits &= bits - 1;
    }
  }
  return count;
}

/** Controls are parsed only on the already-accepted, negotiated connection. */
export function parseOrdinaryTerrainControl(input: unknown): OrdinaryTerrainControl | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const v = input as Record<string, unknown>;
  const { t, roomId, generation, revision, stream, seq } = v;
  if (typeof roomId !== 'string' || roomId.length === 0 || !positiveU32(stream) || !positiveU32(seq)) return null;
  if (t === 'terrainMapUnavailable') {
    const { reason } = v;
    if (!ownsExactly(v, UNAVAILABLE_KEYS) || (generation !== null && !isGeneration(generation))
      || (reason !== 'no-source' && reason !== 'unknown-scope' && reason !== 'changed-root')) {
      return null;
    }
    return { t, roomId, generation, stream, seq, reason };
  }
  if (!isGeneration(generation) || !positiveU32(revision)) return null;
  const { presentCount } = v;
  if (!presentCountInRange(presentCount)) return null;
  if (t === 'terrainMapComplete') {
    if (!ownsExactly(v, COMPLETE_KEYS)) return null;
    return { t, roomId, generation, revision, stream, seq, presentCount };
  }
  const { mask, emptyPacked } = v;
  if (t !== 'terrainMapManifest' || !ownsExactly(v, MANIFEST_KEYS)
    || v.minX !== 0 || v.minY !== 0 || v.width !== ORDINARY_TERRAIN_SIDE || v.height !== ORDINARY_TERRAIN_SIDE
    || v.chunkSize !== CHUNK_SIZE || emptyPacked !== CANONICAL_EMPTY_PACKED
    || typeof mask !== 'string' || mask.length !== MASK_HEX_CHARS || NON_LOWER_HEX.test(mask)
    || popcountMask(mask) !== presentCount) {
    return null;
  }
  return {
    t, roomId, generation, revision, stream, seq, minX: 0, minY: 0,
    width: ORDINARY_TERRAIN_SIDE, height: ORDINARY_TERRAIN_SIDE,
    chunkSize: CHUNK_SIZE, mask, presentCount, emptyPacked,
  };
}

/** This is membership, not a client receipt or an action/collision proof. */
export function ordinaryTerrainHasChunk(manifest: OrdinaryTerrainManifest, cx: number, cy: number): boolean {
  const index = indexOfChunk(cx, cy);
  if (index < 0 || manifest.mask.length !== MASK_HEX_CHARS) return false;
  const byte = hexByte(manifest.mask, (index >>> 3) * 2);
  return byte >= 0 && (byte & (1 << (index & 7))) !== 0;
}

/** Build a manifest only after a source-owned synchronous membership capture. */
export function makeOrdinaryTerrainManifest(
  scope: OrdinaryTerrainStamp & { roomId: string; emptyPacked: number },
  present: readonly { cx: number; cy: number }[],
): OrdinaryTerrainManifest {
  if (!presentCountInRange(present.length)) throw new Error('ordinary terrain membership count');
  const bytes = new Uint8Array(MASK_BYTES);
  for (const { cx, cy } of present) {
    const index = indexOfChunk(cx, cy);
    if (index < 0) throw new Error('ordinary terrain membership coordinate');
    const offset = index >>> 3;
    const bits = bytes[offset]!;
    const occupied = 1 << (index & 7);
    if ((bits & occupied) !== 0) throw new Error('ordinary terrain duplicate membership coordinate');
    bytes[offset] = bits | occupied;
  }
  let mask = '';
  for (const value of bytes) mask += byteHex(value);
  const manifest = parseOrdinaryTerrainControl({
    t: 'terrainMapManifest',
    roomId: scope.roomId, generation: scope.generation, revision: scope.revision, stream: scope.stream, seq: scope.seq,
    minX: 0, minY: 0, width: ORDINARY_TERRAIN_SIDE, height: ORDINARY_TERRAIN_SIDE, chunkSize: CHUNK_SIZE,
    mask, presentCount: present.length, emptyPacked: scope.emptyPacked,
  });
  if (manifest?.t !== 'terrainMapManifest') throw new Error('ordinary terrain manifest');
  return manifest;
}

/** Dispatch only. Full validation includes manifest identity and exact length. */
export function isOrdinaryTerrainFrame(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === TERRAIN_FRAME_TAG && bytes[1] === WIRE_VERSION;
}

function checkCount(count: number): void {
  if (!Number.isInteger(count) || count < 1 || count > ORDINARY_TERRAIN_MAX_CHUNKS_PER_FRAME) {
    throw new Error('ordinary terrain frame count');
  }
}

function liveManifest(manifest: OrdinaryTerrainManifest): OrdinaryTerrainManifest {
  const parsed = parseOrdinaryTerrainControl(manifest);
  if (parsed?.t !== 'terrainMapManifest') throw new Error('ordinary terrain invalid manifest');
  return parsed;
}

function checkFrameChunk(manifest: OrdinaryTerrainManifest, seen: Set<number>, cx: number, cy: number): void {
  const index = indexOfChunk(cx, cy);
  if (index < 0 || !ordinaryTerrainHasChunk(manifest, cx, cy) || seen.has(index)) {
    throw new Error('ordinary terrain frame coordinate');
  }
  seen.add(index);
}

/** tag / ver / 16B generation / revision / stream / seq / count; then v1 chunk records. */
export function encodeOrdinaryTerrainFrame(
  manifest: OrdinaryTerrainManifest,
  seq: number,
  chunks: readonly TerrainChunkInput[],
): Uint8Array {
  checkCount(chunks.length);
  const current = liveManifest(manifest);
  if (!positiveU32(seq) || seq <= current.seq) throw new Error('ordinary terrain frame sequence');
  const bytes = new Uint8Array(HEADER_BYTES + chunks.length * TERRAIN_CHUNK_BYTES);
  const view = new DataView(bytes.buffer);
  bytes[0] = TERRAIN_FRAME_TAG;
  bytes[1] = WIRE_VERSION;
  for (let i = 0; i < G_HEX_CHARS / 2; i++) bytes[2 + i] = hexByte(current.generation, i * 2);
  view.setUint32(18, current.revision, true);
  view.setUint32(22, current.stream, true);
  view.setUint32(26, seq, true);
  view.setUint16(30, chunks.length, true);

  const seen = new Set<number>();
  let offset = HEADER_BYTES;
  for (const { cx, cy, version, tiles } of chunks) {
    checkFrameChunk(current, seen, cx, cy);
    if (tiles.length !== CHUNK_CELLS) throw new Error('ordinary terrain chunk tiles length');
    view.setInt16(offset, cx, true);
    view.setInt16(offset + 2, cy, true);
    view.setUint32(offset + 4, assertU32('ordinary terrain chunk version', version), true);
    for (let i = 0; i < CHUNK_CELLS; i++) {
      view.setUint32(offset + CHUNK_HEAD_BYTES + i * CHUNK_CELL_BYTES, assertU32('ordinary terrain tile', tiles[i]), true);
    }
    offset += TERRAIN_CHUNK_BYTES;
  }
  return bytes;
}

/**
 * Validates one frame as a whole before returning any chunks. The receiver
 * must additionally enforce its current connection/room and sequence cursor.
 */
export function decodeOrdinaryTerrainFrame(
  bytes: Uint8Array,
  manifest: OrdinaryTerrainManifest,
): OrdinaryTerrainStamp & { chunks: TerrainChunk[] } {
  if (bytes.byteLength < HEADER_BYTES || !isOrdinaryTerrainFrame(bytes)) {
    throw new Error('ordinary terrain frame header');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(30, true);
  checkCount(count);
  if (bytes.byteLength !== HEADER_BYTES + count * TERRAIN_CHUNK_BYTES) {
    throw new Error('ordinary terrain frame length');
  }
  const current = liveManifest(manifest);
  let generation = '';
  for (let i = 0; i < G_HEX_CHARS / 2; i++) generation += byteHex(bytes[2 + i]!);
  const revision = view.getUint32(18, true);
  const stream = view.getUint32(22, true);
  const seq = view.getUint32(26, true);
  if (generation !== current.generation || revision !== current.revision
    || stream !== current.stream || seq <= current.seq) {
    throw new Error('ordinary terrain frame stamp');
  }

  const chunks: TerrainChunk[] = [];
  const seen = new Set<number>();
  let offset = HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    const cx = view.getInt16(offset, true);
    const cy = view.getInt16(offset + 2, true);
    checkFrameChunk(current, seen, cx, cy);
    const version = view.getUint32(offset + 4, true);
    const tiles = new Uint32Array(CHUNK_CELLS);
    for (let j = 0; j < CHUNK_CELLS; j++) {
      tiles[j] = view.getUint32(offset + CHUNK_HEAD_BYTES + j * CHUNK_CELL_BYTES, true);
    }
    chunks.push({ cx, cy, version, tiles });
    offset += TERRAIN_CHUNK_BYTES;
  }
  return { generation, revision, stream, seq, chunks };
}
