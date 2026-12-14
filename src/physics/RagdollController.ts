// Drives a ragdoll toward a locked-in action during the resolution phase, purely
// through forces and torques (never by teleporting limbs):
//  - joint "muscles": PD torques between parent/child bodies toward the target pose
//  - upright/heading balance assist: a whole-body rotation impulse about the center
//    of mass (weakened while staggered, airborne or already falling)
//  - lunge drive: whole-body acceleration toward the planned displacement, with
//    feet sliding while it is active
//  - jump: crouch, then a take-off velocity change when the feet are planted

import { Quaternion, Vector3 } from 'three';
import type { StyleStats } from '../shared/catalog';
import type { PlannedAction } from '../shared/types';
import { PLAN_LIMITS, PHYSICS } from '../shared/constants';
import { makeQuatArray, poseToLocalQuats, presetPose } from '../pose/pose';
import { J, JOINTS, JOINT_COUNT, P, PARTS, PART_COUNT, partInertia, subtree, type JointGroup } from '../pose/skeleton';
import { BALANCE, FRICTION, JOINT_PD, JUMP, MOVE, SAFETY } from './tuning';
import type { Ragdoll } from './Ragdoll';

const UP = new Vector3(0, 1, 0);

/** Smallest principal inertia of a part about its own center of mass. */
function minPrincipalInertia(i: number): number {
  const p = PARTS[i]!;
  if (p.shape === 'sphere') return partInertia(p);
  const s = [...p.size].map((x) => x * x).sort((a, b) => a - b);
  return (p.mass * (s[0]! + s[1]!)) / 12;
}

/**
 * Distal-chain inertia about each joint anchor (sets the damping ratio), and the
 * reduced center-of-mass inertia of the parent/child pair. Rapier applies torque
 * impulses about each body's center of mass, so explicit damping must be capped
 * by that (much smaller) inertia or light parts such as hands overshoot and the
 * whole ragdoll starts to vibrate.
 */
const CHAIN_INERTIA: number[] = [];
const PAIR_INERTIA: number[] = [];
for (let j = 0; j < JOINT_COUNT; j++) {
  const d = JOINTS[j]!;
  const ax = d.anchor;
  const anchorInertia = (i: number) => {
    const p = PARTS[i]!;
    const dx = p.center[0] - ax[0], dy = p.center[1] - ax[1], dz = p.center[2] - ax[2];
    return partInertia(p) + p.mass * (dx * dx + dy * dy + dz * dz);
  };
  CHAIN_INERTIA.push(subtree(d.child).reduce((s, i) => s + anchorInertia(i), 0));
  const ic = minPrincipalInertia(d.child);
  const ip = minPrincipalInertia(d.parent);
  PAIR_INERTIA.push((ic * ip) / (ic + ip));
}

const CORE_PARTS = [0, 1, 2];
const UPPER_PARTS = [P.pelvis, P.abdomen, P.chest, P.head];

/** Joint rotations of the neutral stance (legs return to it after a strike). */
const STANCE_LOCAL = makeQuatArray();
poseToLocalQuats(presetPose('stance'), STANCE_LOCAL);

function groupStrength(style: StyleStats, g: JointGroup): number {
  switch (g) {
    case 'arm': return style.armStrength;
    case 'leg': return style.legStrength;
    case 'core':
    case 'neck': return style.coreStrength;
    default: return 1;
  }
}

// scratch
const _qp = new Quaternion();
const _qc = new Quaternion();
const _qd = new Quaternion();
const _qe = new Quaternion();
const _e = new Vector3();
const _w = new Vector3();
const _t = new Vector3();
const _com = new Vector3();
const _vel = new Vector3();
const _r = new Vector3();
const _dw = new Vector3();
const _lin = new Vector3();
const _up = new Vector3();

export class RagdollController {
  private readonly targets = makeQuatArray();
  private readonly starts = makeQuatArray();
  private readonly ramped = makeQuatArray();
  private readonly crouchHip = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), JUMP.crouchHip);
  private readonly crouchKnee = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), JUMP.crouchKnee);
  private readonly stiffness: number[] = [];
  private readonly damping: number[] = [];
  private readonly maxTorque: number[] = [];

  heading = 0;
  private jumpCharge = 0;
  private jumped = false;
  private kickReturn = false;
  private moveX = 0;
  private moveZ = 0;
  private sliding = false;
  /** Seconds of stagger left (reduced balance and strength after a hit). */
  stagger = 0;
  limp = false;

  constructor(readonly ragdoll: Ragdoll, readonly style: StyleStats) {
    const dt = PHYSICS.dt;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const d = JOINTS[j]!;
      const g = groupStrength(style, d.group) * style.massScale;
      const k = d.stiffness * g;
      const ieff = CHAIN_INERTIA[j]! * style.massScale;
      const ipair = PAIR_INERTIA[j]! * style.massScale;
      const c = Math.min(2 * JOINT_PD.dampingRatio * Math.sqrt(k * ieff), (JOINT_PD.dampingSafety * ipair) / dt);
      this.stiffness.push(k);
      this.damping.push(c);
      this.maxTorque.push(d.maxTorque * g);
    }
    for (const q of this.targets) q.identity();
  }

  /** Arms the controller with a new locked-in action at the start of a resolution. */
  setAction(a: PlannedAction): void {
    poseToLocalQuats(a.pose, this.targets);
    // One leg raised well above the other = a kick: that leg comes back down afterwards.
    this.kickReturn = Math.abs((a.pose[J.hipL * 3] ?? 0) - (a.pose[J.hipR * 3] ?? 0)) > 0.5;
    // Remember the current joint rotations so targets ramp in instead of snapping.
    const bodies = this.ragdoll.bodies;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const d = JOINTS[j]!;
      const rp = bodies[d.parent]!.rotation();
      const rc = bodies[d.child]!.rotation();
      _qp.set(rp.x, rp.y, rp.z, rp.w).invert();
      this.starts[j]!.set(rc.x, rc.y, rc.z, rc.w).premultiply(_qp);
    }
    this.heading = a.heading;
    this.jumpCharge = a.hip > 0 ? Math.min(1, a.hip / PLAN_LIMITS.hipMax) : 0;
    this.jumped = false;
    this.moveX = a.move[0];
    this.moveZ = a.move[1];
  }

  setLimp(): void {
    this.limp = true;
    this.setSliding(false);
  }

  private setSliding(on: boolean) {
    if (on === this.sliding) return;
    this.sliding = on;
    this.ragdoll.setFootFriction(on ? FRICTION.footSliding : FRICTION.foot);
  }

  /** Called once per physics step before world.step(). t = seconds since resolution start. */
  update(t: number, grounded: boolean): void {
    const dt = PHYSICS.dt;
    if (this.stagger > 0) this.stagger = Math.max(0, this.stagger - dt);
    if (this.limp) return;
    this.applyMuscles(t, dt);
    this.applyBalance(dt, grounded);
    this.applyLocomotion(t, dt, grounded);
  }

  /** Ends the resolution: stop sliding so the fighter is planted while frozen. */
  endResolution(): void {
    this.setSliding(false);
  }

  private targetFor(j: number, t: number): Quaternion {
    if (this.jumpCharge > 0 && t < JUMP.crouchTime) {
      if (j === J.hipL || j === J.hipR) return this.crouchHip;
      if (j === J.kneeL || j === J.kneeR) return this.crouchKnee;
    }
    const target = this.targets[j]!;
    const isLeg = JOINTS[j]!.group === 'leg';
    // Legs strike, then come back down to a planted stance (holding a kick on one
    // leg for the whole resolution topples every fighter). Recovery stat scales it.
    const hold = JOINT_PD.legHold * (0.6 / Math.max(0.3, this.style.recovery));
    if (isLeg && this.kickReturn && this.jumpCharge === 0 && t > hold) {
      const u = Math.min(1, (t - hold) / JOINT_PD.legReturn);
      return this.ramped[j]!.copy(target).slerp(STANCE_LOCAL[j]!, u * u * (3 - 2 * u));
    }
    const ramp = isLeg ? JOINT_PD.legRamp : JOINT_PD.ramp;
    if (t >= ramp) return target;
    // Smoothstep ease from the pose at lock-in toward the planned pose.
    const u = t / ramp;
    return this.ramped[j]!.copy(this.starts[j]!).slerp(target, u * u * (3 - 2 * u));
  }

  private applyMuscles(t: number, dt: number) {
    const bodies = this.ragdoll.bodies;
    const strength = this.stagger > 0 ? JOINT_PD.staggerStrength : 1;
    for (let j = 0; j < JOINT_COUNT; j++) {
      const d = JOINTS[j]!;
      const parent = bodies[d.parent]!;
      const child = bodies[d.child]!;
      const rp = parent.rotation();
      const rc = child.rotation();
      _qp.set(rp.x, rp.y, rp.z, rp.w);
      _qc.set(rc.x, rc.y, rc.z, rc.w);
      _qd.copy(_qp).multiply(this.targetFor(j, t));
      _qe.copy(_qd).multiply(_qc.invert());
      if (_qe.w < 0) _qe.set(-_qe.x, -_qe.y, -_qe.z, -_qe.w);
      const w = Math.min(1, _qe.w);
      const angle = 2 * Math.acos(w);
      const s = Math.sqrt(Math.max(0, 1 - w * w));
      if (s > 1e-6) _e.set(_qe.x / s, _qe.y / s, _qe.z / s).multiplyScalar(angle);
      else _e.set(0, 0, 0);

      const wc = child.angvel();
      const wp = parent.angvel();
      _w.set(wc.x - wp.x, wc.y - wp.y, wc.z - wp.z);

      _t.copy(_e).multiplyScalar(this.stiffness[j]! * strength).addScaledVector(_w, -this.damping[j]!);
      const maxT = this.maxTorque[j]! * strength;
      const mag = _t.length();
      if (mag > maxT) _t.multiplyScalar(maxT / mag);
      _t.multiplyScalar(dt);
      child.applyTorqueImpulse({ x: _t.x, y: _t.y, z: _t.z }, true);
      parent.applyTorqueImpulse({ x: -_t.x, y: -_t.y, z: -_t.z }, true);
    }
  }

  private applyBalance(dt: number, grounded: boolean) {
    const r = this.ragdoll;
    const pr = r.pelvis.rotation();
    _qc.set(pr.x, pr.y, pr.z, pr.w);
    _up.copy(UP).applyQuaternion(_qc);
    const cosTilt = _up.y;
    const fade = Math.min(1, Math.max(0, (cosTilt - BALANCE.fadeCosLow) / (BALANCE.fadeCosHigh - BALANCE.fadeCosLow)));
    // Stability scales how much assist is available (limits), but the feedback gains
    // are capped at 1: higher gains make the explicit controller vibrate.
    let lim = this.style.stability * fade * (grounded ? 1 : BALANCE.airborneFactor);
    if (this.stagger > 0) lim *= BALANCE.staggerFactor;
    if (lim <= 0.001) return;
    const f = Math.min(1, lim);

    // Orientation error toward upright + heading.
    _qd.setFromAxisAngle(UP, this.heading);
    _qe.copy(_qd).multiply(_qc.invert());
    if (_qe.w < 0) _qe.set(-_qe.x, -_qe.y, -_qe.z, -_qe.w);
    const w = Math.min(1, _qe.w);
    const angle = 2 * Math.acos(w);
    const s = Math.sqrt(Math.max(0, 1 - w * w));
    if (s > 1e-6) _e.set(_qe.x / s, _qe.y / s, _qe.z / s).multiplyScalar(angle);
    else _e.set(0, 0, 0);

    // Mass-weighted core angular velocity.
    _w.set(0, 0, 0);
    let mc = 0;
    for (const i of CORE_PARTS) {
      const av = r.bodies[i]!.angvel();
      const m = r.masses[i]!;
      _w.x += av.x * m; _w.y += av.y * m; _w.z += av.z * m;
      mc += m;
    }
    _w.multiplyScalar(1 / mc);

    const eYaw = _e.y;
    const wYaw = _w.y;
    // alpha = f * (kp * tilt - kd * w_horizontal) + yaw terms
    _dw.set(
      f * (BALANCE.kp * _e.x - BALANCE.kd * _w.x),
      f * (BALANCE.kpYaw * eYaw - BALANCE.kdYaw * wYaw),
      f * (BALANCE.kp * _e.z - BALANCE.kd * _w.z),
    );
    const maxA = BALANCE.maxAlpha * lim;
    const a = _dw.length();
    if (a > maxA) _dw.multiplyScalar(maxA / a);
    _dw.multiplyScalar(dt);

    // Standing assist ("ankle strategy"): while planted and not lunging, push the
    // upper body so the center of mass stays above the feet. Uses the same fade and
    // stagger scaling, so hits and falls still win.
    r.centerOfMass(_com, _vel);
    if (grounded && !this.sliding) {
      const fl = r.bodies[P.footL]!.translation();
      const fr = r.bodies[P.footR]!.translation();
      // Only the part of the offset outside a foot-sized dead zone is corrected, so
      // a pose that is merely leaning (but still supported) is not pushed around.
      const dz0 = BALANCE.comDeadZone;
      const ox = (fl.x + fr.x) / 2 - _com.x;
      const oz = (fl.z + fr.z) / 2 - _com.z;
      const ol = Math.hypot(ox, oz);
      const k0 = ol > dz0 ? (ol - dz0) / ol : 0;
      const ex = ox * k0;
      const ez = oz * k0;
      let ax = f * (BALANCE.comKp * ex - BALANCE.comKd * _vel.x);
      let az = f * (BALANCE.comKp * ez - BALANCE.comKd * _vel.z);
      const am = Math.hypot(ax, az);
      const cap = BALANCE.comMaxAccel * lim;
      if (am > cap) { ax *= cap / am; az *= cap / am; }
      const total = r.masses.reduce((s, m) => s + m, 0);
      let upper = 0;
      for (const i of UPPER_PARTS) upper += r.masses[i]!;
      const k = (total / upper) * dt;
      for (const i of UPPER_PARTS) {
        const m = r.masses[i]!;
        r.bodies[i]!.applyImpulse({ x: ax * m * k, y: 0, z: az * m * k }, true);
      }
    }

    // Rigid whole-body rotation impulse about the center of mass.
    for (let i = 0; i < PART_COUNT; i++) {
      const b = r.bodies[i]!;
      const tr = b.translation();
      _r.set(tr.x - _com.x, tr.y - _com.y, tr.z - _com.z);
      _lin.crossVectors(_dw, _r).multiplyScalar(r.masses[i]!);
      const I = r.inertias[i]!;
      b.applyTorqueImpulse({ x: _dw.x * I, y: _dw.y * I, z: _dw.z * I }, true);
      b.applyImpulse({ x: _lin.x, y: _lin.y, z: _lin.z }, true);
    }
  }

  private applyLocomotion(t: number, dt: number, grounded: boolean) {
    const r = this.ragdoll;
    const st = this.style;

    if (this.jumpCharge > 0) {
      if (!this.jumped && t >= JUMP.crouchTime) {
        this.jumped = true;
        if (grounded) {
          const vy = (JUMP.baseVel + JUMP.extraVel * this.jumpCharge) * st.jumpPower;
          const carry = JUMP.carryPerMeter * st.movePower;
          this.addVelocityAll(this.moveX * carry, vy, this.moveZ * carry);
        }
      }
      this.setSliding(false);
      return;
    }

    const len = Math.hypot(this.moveX, this.moveZ);
    const active = t < MOVE.duration + MOVE.brake && len > 0.02 && grounded;
    this.setSliding(active);
    if (!active) {
      // Planted: gently bleed off slow drift (feet "shuffling" under muscle torques).
      // Capped low so knockback still carries fighters across the arena.
      if (grounded && this.stagger <= 0) {
        r.centerOfMass(_com, _vel);
        let ax = -_vel.x * MOVE.holdGain;
        let az = -_vel.z * MOVE.holdGain;
        const am = Math.hypot(ax, az);
        if (am > MOVE.holdMaxAccel) { ax *= MOVE.holdMaxAccel / am; az *= MOVE.holdMaxAccel / am; }
        this.addVelocityAll(ax * dt, 0, az * dt);
      }
      return;
    }

    let vx = 0, vz = 0;
    if (t < MOVE.duration) {
      const speed = Math.min(MOVE.maxSpeed, (len / MOVE.duration) * st.movePower);
      vx = (this.moveX / len) * speed;
      vz = (this.moveZ / len) * speed;
    }
    r.centerOfMass(_com, _vel);
    let ax = (vx - _vel.x) * MOVE.gain;
    let az = (vz - _vel.z) * MOVE.gain;
    const maxA = MOVE.maxAccel * st.movePower;
    const am = Math.hypot(ax, az);
    if (am > maxA) { ax *= maxA / am; az *= maxA / am; }
    this.addVelocityAll(ax * dt, 0, az * dt);
  }

  private addVelocityAll(dx: number, dy: number, dz: number) {
    const r = this.ragdoll;
    for (let i = 0; i < PART_COUNT; i++) {
      const m = r.masses[i]!;
      r.bodies[i]!.applyImpulse({ x: dx * m, y: dy * m, z: dz * m }, true);
    }
  }

  /** Clamps runaway velocities (solver safety net). */
  clampVelocities(): void {
    for (const b of this.ragdoll.bodies) {
      const v = b.linvel();
      const s = Math.hypot(v.x, v.y, v.z);
      if (s > SAFETY.maxLinearSpeed) {
        const k = SAFETY.maxLinearSpeed / s;
        b.setLinvel({ x: v.x * k, y: v.y * k, z: v.z * k }, true);
      }
      const w = b.angvel();
      const ws = Math.hypot(w.x, w.y, w.z);
      if (ws > SAFETY.maxAngularSpeed) {
        const k = SAFETY.maxAngularSpeed / ws;
        b.setAngvel({ x: w.x * k, y: w.y * k, z: w.z * k }, true);
      }
    }
  }
}
