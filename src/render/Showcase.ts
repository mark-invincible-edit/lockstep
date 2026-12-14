// Menu / lobby / shop character previews: fighters posed with forward kinematics
// (no physics) standing on the arena with a gentle idle sway.

import { Quaternion, Vector3 } from 'three';
import { computeFK } from '../pose/fk';
import { makeQuatArray, poseToLocalQuats, presetPose, yawQuat } from '../pose/pose';
import { J, PLAYER_FLOATS } from '../pose/skeleton';
import type { Renderer } from './Renderer';
import { RagdollView, type RagdollLook } from './RagdollView';

interface Entry {
  view: RagdollView;
  base: Vector3;
  yaw: number;
  pose: number[];
  phase: number;
}

export class Showcase {
  private entries: Entry[] = [];
  private readonly buf = new Float32Array(PLAYER_FLOATS);
  private readonly local = makeQuatArray();
  private readonly q = new Quaternion();
  private t = 0;
  private unsub: (() => void) | null = null;

  constructor(private readonly renderer: Renderer) {}

  /** Shows fighters side by side (1 = centered hero). */
  show(looks: RagdollLook[], opts: { pose?: string; spin?: number } = {}) {
    this.clear();
    const n = looks.length;
    const spacing = 1.3;
    looks.forEach((look, i) => {
      const view = new RagdollView(look, { marker: n > 1 });
      this.renderer.scene.add(view.root);
      const x = (i - (n - 1) / 2) * spacing;
      this.entries.push({ view, base: new Vector3(x, 1.0, 0), yaw: 0, pose: presetPose(opts.pose ?? (i % 2 ? 'guard' : 'stance')), phase: i * 1.7 });
    });
    const rig = this.renderer.rig;
    rig.focus(this.entries.map((e) => e.base), n > 1 ? 5.5 : 4.2);
    rig.setView(0.25, 0.22);
    rig.setAutoSpin(opts.spin ?? 0.12);
    this.unsub = this.renderer.onFrame((dt) => this.update(dt));
    this.update(0);
  }

  setLook(index: number, look: RagdollLook) {
    this.entries[index]?.view.setLook(look);
  }

  setPose(index: number, presetId: string) {
    const e = this.entries[index];
    if (e) e.pose = presetPose(presetId);
  }

  private update(dt: number) {
    this.t += dt;
    for (const e of this.entries) {
      const s = Math.sin(this.t * 1.4 + e.phase);
      const pose = e.pose.slice();
      pose[J.waist * 3 + 1] = pose[J.waist * 3 + 1]! + s * 0.06;
      pose[J.neck * 3] = pose[J.neck * 3]! + Math.sin(this.t * 0.9 + e.phase) * 0.06;
      pose[J.shoulderL * 3] = pose[J.shoulderL * 3]! + s * 0.05;
      pose[J.shoulderR * 3] = pose[J.shoulderR * 3]! - s * 0.05;
      poseToLocalQuats(pose, this.local);
      const base = e.base.clone();
      base.y += Math.sin(this.t * 2.8 + e.phase) * 0.006;
      computeFK(base, yawQuat(e.yaw, this.q), this.local, this.buf, 0);
      e.view.setTransforms(this.buf, 0);
      e.view.update(dt);
    }
  }

  clear() {
    this.unsub?.();
    this.unsub = null;
    for (const e of this.entries) e.view.dispose();
    this.entries = [];
    this.renderer.rig.setAutoSpin(0);
  }
}
