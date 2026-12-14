// Binary physics snapshots (host -> peers).
//
// Layout (little endian):
//   0  u8   magic 0x5A
//   1  u8   flags (bit0 = keyframe, sent reliably at phase boundaries)
//   2  u16  round
//   4  u32  seq (monotonic per host epoch)
//   8  f64  hostTime (ms, host clock)
//   16 u8   player count n
//   17 u8   epoch (mod 256)
//   18 u16  reserved
//   20 u8[4] alive flags
//   24 f32[n * 112] body transforms (16 parts x px py pz qx qy qz qw)

import { PLAYER_FLOATS } from '../pose/skeleton';

const MAGIC = 0x5a;
const HEADER = 24;

export interface SnapshotFrame {
  seq: number;
  epoch: number;
  hostTime: number;
  round: number;
  keyframe: boolean;
  alive: boolean[];
  data: Float32Array;
}

export function encodeSnapshot(f: SnapshotFrame): ArrayBuffer {
  const n = f.alive.length;
  const buf = new ArrayBuffer(HEADER + n * PLAYER_FLOATS * 4);
  const dv = new DataView(buf);
  dv.setUint8(0, MAGIC);
  dv.setUint8(1, f.keyframe ? 1 : 0);
  dv.setUint16(2, f.round & 0xffff, true);
  dv.setUint32(4, f.seq >>> 0, true);
  dv.setFloat64(8, f.hostTime, true);
  dv.setUint8(16, n);
  dv.setUint8(17, f.epoch & 0xff);
  for (let i = 0; i < 4; i++) dv.setUint8(20 + i, i < n && f.alive[i] ? 1 : 0);
  new Float32Array(buf, HEADER, n * PLAYER_FLOATS).set(f.data.subarray(0, n * PLAYER_FLOATS));
  return buf;
}

export function decodeSnapshot(buf: ArrayBuffer): SnapshotFrame | null {
  if (buf.byteLength < HEADER) return null;
  const dv = new DataView(buf);
  if (dv.getUint8(0) !== MAGIC) return null;
  const n = dv.getUint8(16);
  if (n < 1 || n > 4 || buf.byteLength < HEADER + n * PLAYER_FLOATS * 4) return null;
  const alive: boolean[] = [];
  for (let i = 0; i < n; i++) alive.push(dv.getUint8(20 + i) === 1);
  const data = new Float32Array(n * PLAYER_FLOATS);
  data.set(new Float32Array(buf, HEADER, n * PLAYER_FLOATS));
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i]!)) return null;
  return {
    keyframe: (dv.getUint8(1) & 1) === 1,
    round: dv.getUint16(2, true),
    seq: dv.getUint32(4, true),
    hostTime: dv.getFloat64(8, true),
    epoch: dv.getUint8(17),
    alive,
    data,
  };
}
