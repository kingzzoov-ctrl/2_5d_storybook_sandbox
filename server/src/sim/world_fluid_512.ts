/** Ordinary 512² world saves only. FLV1 chapter images and archive records stay separate. */
import { crc32 } from 'node:zlib';

const SIDE = 512;
const CELLS = SIDE * SIDE;
const HEADER = 12;
const TRAILER = HEADER + CELLS * 2;
const BYTES = TRAILER + 4;
const MAGIC = 0x32564c46; // ASCII FLV2, little endian

type Levels = { width: number; height: number; amount: Int32Array };

/** A fixed dense page stays within the SQLite cap even when every cell is wet. */
export function packWorldFluid512(field: Levels, capacity: number): Uint8Array {
  if (field.width !== SIDE || field.height !== SIDE || field.amount.length !== CELLS ||
      !Number.isInteger(capacity) || capacity <= 0 || capacity > 0xffff) {
    throw new RangeError('FLV2 水场尺寸或容量不符');
  }
  const page = new Uint8Array(BYTES);
  const view = new DataView(page.buffer);
  view.setUint32(0, MAGIC, true);
  view.setUint32(4, SIDE, true);
  view.setUint32(8, SIDE, true);
  for (let i = 0; i < CELLS; i++) {
    const level = field.amount[i];
    if (level < 0 || level > capacity) throw new RangeError('FLV2 水量越界，拒绝截断');
    view.setUint16(HEADER + 2 * i, level, true);
  }
  view.setUint32(TRAILER, crc32(page.subarray(0, TRAILER)), true);
  return page;
}

/** Validate the complete record before allocating or touching a live world. */
export function readWorldFluid512(page: Uint8Array, capacity: number): Levels {
  if (page.byteLength !== BYTES || !Number.isInteger(capacity) || capacity <= 0 || capacity > 0xffff) {
    throw new Error('FLV2 水表长度或容量不符');
  }
  const view = new DataView(page.buffer, page.byteOffset, page.byteLength);
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== SIDE ||
      view.getUint32(8, true) !== SIDE || view.getUint32(TRAILER, true) !== crc32(page.subarray(0, TRAILER))) {
    throw new Error('FLV2 水表标识、尺寸或校验不符');
  }
  const amount = new Int32Array(CELLS);
  for (let i = 0; i < CELLS; i++) {
    const level = view.getUint16(HEADER + 2 * i, true);
    if (level > capacity) throw new RangeError('FLV2 存档水量越界');
    amount[i] = level;
  }
  return { width: SIDE, height: SIDE, amount };
}
