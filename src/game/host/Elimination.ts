// Elimination rules, evaluated every physics step on the host:
//  1. head touching the arena floor
//  2. torso (chest/abdomen) touching the arena floor
//  3. pelvis outside the arena (ring-out) or fallen below it
// Each condition must persist for a short grace period so a single-frame collision
// glitch never eliminates anyone. Hands, arms, legs and feet may touch the floor.

import { isOutOfBounds, type ArenaDef } from '../../arenas/arenas';
import { RULES } from '../../shared/constants';
import type { ElimReason } from '../../shared/types';
import { PARTS, P } from '../../pose/skeleton';
import type { PhysicsWorld } from '../../physics/PhysicsWorld';
import type { Ragdoll } from '../../physics/Ragdoll';

const HEAD_PARTS = PARTS.map((p, i) => (p.vital === 'head' ? i : -1)).filter((i) => i >= 0);
const TORSO_PARTS = PARTS.map((p, i) => (p.vital === 'torso' ? i : -1)).filter((i) => i >= 0);

export class EliminationTracker {
  private readonly headSteps: number[];
  private readonly torsoSteps: number[];
  private readonly outSteps: number[];

  constructor(count: number, private readonly pw: PhysicsWorld, private readonly arena: ArenaDef) {
    this.headSteps = new Array(count).fill(0);
    this.torsoSteps = new Array(count).fill(0);
    this.outSteps = new Array(count).fill(0);
  }

  reset(slot: number) {
    this.headSteps[slot] = 0;
    this.torsoSteps[slot] = 0;
    this.outSteps[slot] = 0;
  }

  /** Returns the elimination reason for this step, or null. */
  check(slot: number, r: Ragdoll): ElimReason | null {
    const touching = (parts: number[]) => parts.some((i) => this.pw.touchingFloor(r.colliders[i]!.handle));
    this.headSteps[slot] = touching(HEAD_PARTS) ? this.headSteps[slot]! + 1 : 0;
    this.torsoSteps[slot] = touching(TORSO_PARTS) ? this.torsoSteps[slot]! + 1 : 0;

    const t = r.bodies[P.pelvis]!.translation();
    this.outSteps[slot] = isOutOfBounds(this.arena, t.x, t.y, t.z) ? this.outSteps[slot]! + 1 : 0;

    if (this.headSteps[slot]! >= RULES.elimGraceSteps) return 'head';
    if (this.torsoSteps[slot]! >= RULES.elimGraceSteps) return 'torso';
    if (this.outSteps[slot]! >= RULES.ringoutGraceSteps) return 'ringout';
    return null;
  }
}
