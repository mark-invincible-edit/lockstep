// Hit detection and knockback. A hit is a *physical* contact between an attacking
// part (forearm/hand = punch, shin/foot = kick) of one fighter and any part of
// another, whose closing speed (measured from the velocities *before* the contact
// step, since the solver has already absorbed the impact afterwards) exceeds the
// attacker style's threshold. Each hit applies extra directional knockback, scores
// points, staggers the victim and is rate-limited per limb and per attacker/victim
// pair, so one long contact can never farm points.

import { Vector3 } from 'three';
import { COMBAT } from '../../physics/tuning';
import { RULES } from '../../shared/constants';
import type { HitEvent } from '../../shared/protocol';
import { PARTS, PART_COUNT, P } from '../../pose/skeleton';
import type { ContactEvent } from '../../physics/PhysicsWorld';
import type { Ragdoll } from '../../physics/Ragdoll';
import type { RagdollController } from '../../physics/RagdollController';
import type { StyleStats } from '../../shared/catalog';

export interface CombatFighter {
  slot: number;
  alive: boolean;
  ragdoll: Ragdoll | null;
  controller: RagdollController | null;
  style: StyleStats;
}

const _va = new Vector3();
const _vb = new Vector3();
const _pa = new Vector3();
const _pb = new Vector3();
const _rel = new Vector3();
const _dir = new Vector3();
const _kb = new Vector3();

export class CombatSystem {
  /** Pre-step linear velocity of every body: [slot][part*3]. */
  private readonly prevVel: Float32Array[];
  private readonly limbCooldown = new Map<string, number>();
  private readonly pairCooldown = new Map<string, number>();
  private lastBumpMs = -1e9;

  constructor(private readonly fighters: CombatFighter[]) {
    this.prevVel = fighters.map(() => new Float32Array(PART_COUNT * 3));
  }

  /** Must be called right before world.step(). */
  recordVelocities(): void {
    for (const f of this.fighters) {
      if (!f.ragdoll) continue;
      const arr = this.prevVel[f.slot]!;
      const bodies = f.ragdoll.bodies;
      for (let i = 0; i < PART_COUNT; i++) {
        const v = bodies[i]!.linvel();
        arr[i * 3] = v.x;
        arr[i * 3 + 1] = v.y;
        arr[i * 3 + 2] = v.z;
      }
    }
  }

  /**
   * Evaluates a contact-start event between two fighters' parts.
   * Returns any scoring hits (0, 1 or 2 when both limbs connect) and an optional bump.
   */
  onContact(e: ContactEvent, nowMs: number): { hits: HitEvent[]; bump: { pos: [number, number, number]; power: number } | null } {
    const hits: HitEvent[] = [];
    if (!e.started || e.a.kind !== 'part' || e.b.kind !== 'part' || e.a.slot === e.b.slot) return { hits, bump: null };
    const A = this.fighters[e.a.slot];
    const B = this.fighters[e.b.slot];
    if (!A || !B || !A.ragdoll || !B.ragdoll || !A.alive || !B.alive) return { hits, bump: null };

    const h1 = this.tryHit(A, e.a.part, B, e.b.part, nowMs);
    if (h1) hits.push(h1);
    const h2 = this.tryHit(B, e.b.part, A, e.a.part, nowMs);
    if (h2) hits.push(h2);

    let bump: { pos: [number, number, number]; power: number } | null = null;
    if (hits.length === 0 && nowMs - this.lastBumpMs > 120) {
      this.velocity(A.slot, e.a.part, _va);
      this.velocity(B.slot, e.b.part, _vb);
      const speed = _rel.copy(_va).sub(_vb).length();
      if (speed > COMBAT.bumpSpeed) {
        this.lastBumpMs = nowMs;
        this.partPos(A, e.a.part, _pa);
        this.partPos(B, e.b.part, _pb);
        _pa.add(_pb).multiplyScalar(0.5);
        bump = { pos: [_pa.x, _pa.y, _pa.z], power: Math.min(1, speed / 6) };
      }
    }
    return { hits, bump };
  }

  private velocity(slot: number, part: number, out: Vector3): Vector3 {
    const arr = this.prevVel[slot]!;
    return out.set(arr[part * 3]!, arr[part * 3 + 1]!, arr[part * 3 + 2]!);
  }

  private partPos(f: CombatFighter, part: number, out: Vector3): Vector3 {
    const t = f.ragdoll!.bodies[part]!.translation();
    return out.set(t.x, t.y, t.z);
  }

  private tryHit(att: CombatFighter, ap: number, vic: CombatFighter, vp: number, nowMs: number): HitEvent | null {
    const kind = PARTS[ap]!.attack;
    if (!kind) return null;

    this.velocity(att.slot, ap, _va);
    this.velocity(vic.slot, vp, _vb);
    _rel.copy(_va).sub(_vb);
    this.partPos(att, ap, _pa);
    this.partPos(vic, vp, _pb);
    _dir.copy(_pb).sub(_pa);
    if (_dir.lengthSq() < 1e-8) return null;
    _dir.normalize();
    const closing = _rel.dot(_dir);
    const threshold = kind === 'punch' ? att.style.punchThreshold : att.style.kickThreshold;
    if (closing < threshold) return null;

    const limbKey = `${att.slot}:${ap}:${vic.slot}`;
    const pairKey = `${att.slot}:${vic.slot}`;
    if (nowMs - (this.limbCooldown.get(limbKey) ?? -1e9) < RULES.hitCooldownMs) return null;
    if (nowMs - (this.pairCooldown.get(pairKey) ?? -1e9) < RULES.pairCooldownMs) return null;
    this.limbCooldown.set(limbKey, nowMs);
    this.pairCooldown.set(pairKey, nowMs);

    const power = Math.min(COMBAT.maxPowerRatio, closing / threshold);
    const head = vp === P.head;
    const base = kind === 'punch' ? RULES.punchBasePoints : RULES.kickBasePoints;
    const points = Math.round(base * power * (head ? RULES.headMultiplier : 1));

    // Knockback: mostly along the strike, partly away from the attacker, slightly up.
    const relLen = _rel.length();
    _kb.copy(_rel).multiplyScalar(0.7 / Math.max(relLen, 1e-6));
    _dir.y = 0;
    if (_dir.lengthSq() > 1e-8) _dir.normalize().multiplyScalar(0.3);
    _kb.add(_dir);
    _kb.y += COMBAT.upward;
    _kb.normalize();
    const style = att.style;
    const kbSpeed = (kind === 'punch' ? COMBAT.punchKnockback * style.punchPower : COMBAT.kickKnockback * style.kickPower)
      * power * vic.style.knockbackTaken;
    const J = vic.ragdoll!.totalMass * kbSpeed;
    const partJ = J * COMBAT.partShare;
    const pelvisJ = J - partJ;
    vic.ragdoll!.bodies[vp]!.applyImpulse({ x: _kb.x * partJ, y: _kb.y * partJ, z: _kb.z * partJ }, true);
    vic.ragdoll!.bodies[P.pelvis]!.applyImpulse({ x: _kb.x * pelvisJ, y: _kb.y * pelvisJ, z: _kb.z * pelvisJ }, true);

    if (vic.controller) {
      vic.controller.stagger = Math.max(vic.controller.stagger, vic.style.recovery * (0.5 + 0.5 * power));
    }

    _pa.add(_pb).multiplyScalar(0.5);
    return {
      attacker: att.slot,
      victim: vic.slot,
      kind,
      points,
      head,
      power,
      pos: [_pa.x, _pa.y, _pa.z],
    };
  }
}
