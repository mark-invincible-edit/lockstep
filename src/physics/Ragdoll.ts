// Builds one physical ragdoll: 16 rigid bodies (one per body part) connected by 15
// impulse joints (ball joints, revolute hinges at elbows/knees). The ragdoll is
// spawned directly in a pose computed by forward kinematics, so joint anchors match.

import RAPIER from '@dimforge/rapier3d-compat';
import type { Collider, ImpulseJoint, RigidBody } from '@dimforge/rapier3d-compat';
import {
  ANCHOR_IN_CHILD,
  ANCHOR_IN_PARENT,
  JOINTS,
  PARTS,
  PART_COUNT,
  PART_FLOATS,
  partInertia,
  partVolume,
} from '../pose/skeleton';
import { FRICTION } from './tuning';
import { PhysicsWorld, playerGroups } from './PhysicsWorld';

export class Ragdoll {
  readonly bodies: RigidBody[] = [];
  readonly colliders: Collider[] = [];
  readonly joints: ImpulseJoint[] = [];
  readonly masses: number[] = [];
  readonly inertias: number[] = [];
  readonly totalMass: number;
  private disposed = false;

  constructor(
    private readonly pw: PhysicsWorld,
    readonly slot: number,
    massScale: number,
    transforms: ArrayLike<number>,
    offset = 0,
  ) {
    const world = pw.world;
    const grp = playerGroups(slot);
    let total = 0;

    for (let i = 0; i < PART_COUNT; i++) {
      const p = PARTS[i]!;
      const o = offset + i * PART_FLOATS;
      const fast = p.role === 'hand' || p.role === 'foot' || p.role === 'lowerArm' || p.role === 'shin' || p.role === 'head';
      const bd = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(transforms[o]!, transforms[o + 1]!, transforms[o + 2]!)
        .setRotation({ x: transforms[o + 3]!, y: transforms[o + 4]!, z: transforms[o + 5]!, w: transforms[o + 6]! })
        .setLinearDamping(0.05)
        .setAngularDamping(p.role === 'hand' || p.role === 'foot' ? 1.5 : 0.8)
        .setCcdEnabled(fast);
      const body = world.createRigidBody(bd);

      const mass = p.mass * massScale;
      const density = mass / partVolume(p);
      const cd = p.shape === 'sphere'
        ? RAPIER.ColliderDesc.ball(p.size[0] / 2)
        : RAPIER.ColliderDesc.cuboid(p.size[0] / 2, p.size[1] / 2, p.size[2] / 2);
      cd.setDensity(density)
        .setFriction(p.role === 'foot' ? FRICTION.foot : FRICTION.body)
        .setRestitution(0.05)
        .setCollisionGroups(grp)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
      if (p.role === 'foot') cd.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min);
      const col = world.createCollider(cd, body);
      pw.tagCollider(col, { kind: 'part', slot, part: i });

      this.bodies.push(body);
      this.colliders.push(col);
      this.masses.push(mass);
      this.inertias.push(partInertia(p, mass));
      total += mass;
    }
    this.totalMass = total;

    for (let j = 0; j < JOINTS.length; j++) {
      const d = JOINTS[j]!;
      const a1 = ANCHOR_IN_PARENT[j]!;
      const a2 = ANCHOR_IN_CHILD[j]!;
      const params = d.type === 'hinge'
        ? RAPIER.JointData.revolute({ x: a1.x, y: a1.y, z: a1.z }, { x: a2.x, y: a2.y, z: a2.z }, { x: d.axis[0], y: d.axis[1], z: d.axis[2] })
        : RAPIER.JointData.spherical({ x: a1.x, y: a1.y, z: a1.z }, { x: a2.x, y: a2.y, z: a2.z });
      const joint = world.createImpulseJoint(params, this.bodies[d.parent]!, this.bodies[d.child]!, true);
      this.joints.push(joint);
    }
  }

  get pelvis(): RigidBody {
    return this.bodies[0]!;
  }

  /** Writes all body transforms (px py pz qx qy qz qw) into out at offset. */
  readTransforms(out: Float32Array, offset: number): void {
    for (let i = 0; i < PART_COUNT; i++) {
      const b = this.bodies[i]!;
      const t = b.translation();
      const r = b.rotation();
      const o = offset + i * PART_FLOATS;
      out[o] = t.x;
      out[o + 1] = t.y;
      out[o + 2] = t.z;
      out[o + 3] = r.x;
      out[o + 4] = r.y;
      out[o + 5] = r.z;
      out[o + 6] = r.w;
    }
  }

  /** Center of mass and linear velocity of the whole ragdoll. */
  centerOfMass(outPos: { x: number; y: number; z: number }, outVel?: { x: number; y: number; z: number }): void {
    let x = 0, y = 0, z = 0, vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < PART_COUNT; i++) {
      const b = this.bodies[i]!;
      const m = this.masses[i]!;
      const t = b.translation();
      x += t.x * m; y += t.y * m; z += t.z * m;
      if (outVel) {
        const v = b.linvel();
        vx += v.x * m; vy += v.y * m; vz += v.z * m;
      }
    }
    const M = this.totalMass;
    outPos.x = x / M; outPos.y = y / M; outPos.z = z / M;
    if (outVel) { outVel.x = vx / M; outVel.y = vy / M; outVel.z = vz / M; }
  }

  maxSpeed(): number {
    let m = 0;
    for (const b of this.bodies) {
      const v = b.linvel();
      const s = Math.hypot(v.x, v.y, v.z);
      if (s > m) m = s;
    }
    return m;
  }

  setFootFriction(f: number) {
    for (let i = 0; i < PART_COUNT; i++) {
      if (PARTS[i]!.role === 'foot') this.colliders[i]!.setFriction(f);
    }
  }

  /** True if any body went non-finite (solver blow-up). */
  isCorrupt(): boolean {
    for (const b of this.bodies) {
      const t = b.translation();
      if (!Number.isFinite(t.x) || !Number.isFinite(t.y) || !Number.isFinite(t.z)) return true;
    }
    return false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const c of this.colliders) this.pw.untagCollider(c.handle);
    // Removing a rigid body also removes its colliders and attached joints.
    for (const b of this.bodies) this.pw.world.removeRigidBody(b);
    this.bodies.length = 0;
    this.colliders.length = 0;
    this.joints.length = 0;
  }
}
