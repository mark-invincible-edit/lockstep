// Records the snapshots of one resolution phase and plays them back during the next
// planning phase, so players can study exactly what each opponent did last round.
// Built only from already-public snapshot data - it never reveals current plans.

import type { SnapshotFrame } from '../snapshot';
import { interpolateTransforms } from './SnapshotBuffer';

interface ReplayFrame {
  t: number;
  data: Float32Array;
}

export class ReplayRecorder {
  private frames: ReplayFrame[] = [];
  private start = 0;
  private round = -1;

  begin(round: number) {
    this.frames = [];
    this.round = round;
    this.start = 0;
  }

  add(f: SnapshotFrame) {
    if (f.round !== this.round) return;
    if (this.frames.length === 0) this.start = f.hostTime;
    this.frames.push({ t: f.hostTime - this.start, data: f.data });
    if (this.frames.length > 600) this.frames.shift();
  }

  finish(): ReplayTrack | null {
    if (this.frames.length < 2) return null;
    const track = new ReplayTrack(this.frames, this.round);
    this.frames = [];
    return track;
  }
}

export class ReplayTrack {
  readonly duration: number;

  constructor(private readonly frames: ReplayFrame[], readonly round: number) {
    this.duration = frames[frames.length - 1]!.t;
  }

  /** Interpolated transforms at time t (ms from the start of the recorded resolution). */
  sample(t: number, out: Float32Array) {
    const f = this.frames;
    if (t <= 0) return void out.set(f[0]!.data.subarray(0, out.length));
    if (t >= this.duration) return void out.set(f[f.length - 1]!.data.subarray(0, out.length));
    let lo = 0;
    let hi = f.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (f[mid]!.t <= t) lo = mid;
      else hi = mid;
    }
    const a = f[lo]!;
    const b = f[hi]!;
    interpolateTransforms(a.data, b.data, (t - a.t) / Math.max(1e-3, b.t - a.t), out);
  }
}
