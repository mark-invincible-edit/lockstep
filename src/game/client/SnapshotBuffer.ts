// Receives host snapshots, rejects stale/out-of-order ones (sequence numbers per
// host epoch) and interpolates between them ~110 ms in the past so remote motion
// stays smooth despite jitter and the 30 Hz send rate.

import { NET } from '../../shared/constants';
import { PART_COUNT, PART_FLOATS } from '../../pose/skeleton';
import type { SnapshotFrame } from '../snapshot';

const MAX_FRAMES = 64;

export class SnapshotBuffer {
  private frames: SnapshotFrame[] = [];
  private epoch = -1;
  private lastSeq = -1;
  /** Estimated (hostTime - localTime). */
  private offset: number | null = null;
  latest: SnapshotFrame | null = null;

  /** Returns false when the frame is stale and was dropped. */
  push(f: SnapshotFrame, localNow: number): boolean {
    if (f.epoch !== this.epoch) {
      // New host (migration): its clock and sequence numbers start over.
      if (this.epoch !== -1 && ((f.epoch - this.epoch + 256) % 256) > 128) return false;
      this.epoch = f.epoch;
      this.lastSeq = -1;
      this.frames = [];
      this.offset = null;
    }
    if (f.seq <= this.lastSeq) return false;
    this.lastSeq = f.seq;

    const sample = f.hostTime - localNow;
    if (this.offset === null || sample > this.offset) this.offset = sample;
    else this.offset += (sample - this.offset) * 0.02;

    this.frames.push(f);
    if (this.frames.length > MAX_FRAMES) this.frames.shift();
    this.latest = f;
    return true;
  }

  /** Host time corresponding to "now" minus the interpolation delay. */
  renderHostTime(localNow: number): number {
    return localNow + (this.offset ?? 0) - NET.interpDelayMs;
  }

  /**
   * Writes interpolated transforms for all players into out.
   * Returns the alive flags of the newer bracketing frame, or null without data.
   */
  sample(localNow: number, out: Float32Array): boolean[] | null {
    const frames = this.frames;
    if (frames.length === 0) return null;
    const t = this.renderHostTime(localNow);
    let a = frames[0]!;
    let b = frames[frames.length - 1]!;
    if (t <= a.hostTime) {
      out.set(a.data.subarray(0, out.length));
      return a.alive;
    }
    if (t >= b.hostTime) {
      out.set(b.data.subarray(0, out.length));
      return b.alive;
    }
    for (let i = frames.length - 1; i > 0; i--) {
      if (frames[i - 1]!.hostTime <= t) {
        a = frames[i - 1]!;
        b = frames[i]!;
        break;
      }
    }
    const span = b.hostTime - a.hostTime;
    const k = span > 0 ? (t - a.hostTime) / span : 1;
    interpolateTransforms(a.data, b.data, k, out);
    return b.alive;
  }

  reset() {
    this.frames = [];
    this.latest = null;
    this.lastSeq = -1;
    this.offset = null;
    this.epoch = -1;
  }
}

/** Lerp positions, normalized-lerp quaternions (shortest path). */
export function interpolateTransforms(a: Float32Array, b: Float32Array, k: number, out: Float32Array) {
  const bodies = Math.min(a.length, b.length, out.length) / PART_FLOATS;
  for (let i = 0; i < bodies; i++) {
    const o = i * PART_FLOATS;
    out[o] = a[o]! + (b[o]! - a[o]!) * k;
    out[o + 1] = a[o + 1]! + (b[o + 1]! - a[o + 1]!) * k;
    out[o + 2] = a[o + 2]! + (b[o + 2]! - a[o + 2]!) * k;
    let bx = b[o + 3]!, by = b[o + 4]!, bz = b[o + 5]!, bw = b[o + 6]!;
    const ax = a[o + 3]!, ay = a[o + 4]!, az = a[o + 5]!, aw = a[o + 6]!;
    if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
    let x = ax + (bx - ax) * k, y = ay + (by - ay) * k, z = az + (bz - az) * k, w = aw + (bw - aw) * k;
    const len = Math.hypot(x, y, z, w) || 1;
    x /= len; y /= len; z /= len; w /= len;
    out[o + 3] = x; out[o + 4] = y; out[o + 5] = z; out[o + 6] = w;
  }
}

export const FLOATS_PER_PLAYER = PART_COUNT * PART_FLOATS;
