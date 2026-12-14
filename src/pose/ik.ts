// Analytic two-bone inverse kinematics for arms and legs.
//
// Arms are solved in the chest's local frame (root = shoulder, effector = hand
// center); legs in the pelvis frame (root = hip, effector = ankle). The solver picks
// an elbow/knee position using a pole vector (elbows point back/out, knees point
// forward), builds the upper segment's orientation from that, and stores the result
// in the pose as a clamped shoulder/hip rotation plus a hinge flex angle.

import { Matrix4, Quaternion, Vector3 } from 'three';
import { setJointFromQuat } from './pose';
import { readPartPos, readPartQuat } from './fk';
import { ANCHOR_IN_CHILD, ANCHOR_IN_PARENT, JOINTS, LIMBS, PARTS, type LimbId } from './skeleton';

interface LimbSpec {
  root: Vector3;
  L1: number;
  L2: number;
  pole: Vector3;
  /** +1: child segment bends toward the segment's local +Z (elbow); -1: toward -Z (knee). */
  bend: 1 | -1;
}

const anchorWorldRest = (j: number) => {
  const a = JOINTS[j]!.anchor;
  return new Vector3(a[0], a[1], a[2]);
};

function spec(limb: LimbId): LimbSpec {
  const l = LIMBS[limb];
  const rootA = anchorWorldRest(l.root);
  const hingeA = anchorWorldRest(l.hinge);
  const isArm = limb.startsWith('arm');
  const left = limb.endsWith('L');
  const end = isArm
    ? new Vector3(...PARTS[l.end]!.center)
    : anchorWorldRest(l.hinge + 1); // ankle
  return {
    root: ANCHOR_IN_PARENT[l.root]!.clone(),
    L1: rootA.distanceTo(hingeA),
    L2: hingeA.distanceTo(end),
    pole: isArm
      ? new Vector3(left ? 0.6 : -0.6, -0.35, -1).normalize()
      : new Vector3(left ? 0.15 : -0.15, 0, 1).normalize(),
    bend: isArm ? 1 : -1,
  };
}

export const LIMB_SPECS: Record<LimbId, LimbSpec> = {
  armL: spec('armL'),
  armR: spec('armR'),
  legL: spec('legL'),
  legR: spec('legR'),
};

const MAX_LEG_RAISE = 1.3;
const _dir = new Vector3();
const _pp = new Vector3();
const _E = new Vector3();
const _T = new Vector3();
const _u = new Vector3();
const _f = new Vector3();
const _b = new Vector3();
const _x = new Vector3();
const _y = new Vector3();
const _z = new Vector3();
const _m = new Matrix4();
const _q = new Quaternion();

/**
 * Solves one limb so its effector reaches `target` (expressed in the limb's frame
 * part: chest for arms, pelvis for legs). Writes clamped joint values into `pose`.
 */
export function solveLimbIK(pose: number[], limb: LimbId, target: Vector3): void {
  const s = LIMB_SPECS[limb];
  const l = LIMBS[limb];
  _dir.copy(target).sub(s.root);
  let d = _dir.length();
  if (d < 1e-5) _dir.set(0, -1, 0);
  _dir.normalize();
  if (limb.startsWith('leg')) {
    // A leg cannot be raised past ~75° from vertical: beyond that the hip's euler
    // limits fold the solution into a backward, twisted leg. Lower the aim instead.
    const fromDown = Math.acos(Math.max(-1, Math.min(1, -_dir.y)));
    if (fromDown > MAX_LEG_RAISE) {
      const horiz = Math.hypot(_dir.x, _dir.z) || 1;
      const s2 = Math.sin(MAX_LEG_RAISE);
      _dir.set((_dir.x / horiz) * s2, -Math.cos(MAX_LEG_RAISE), (_dir.z / horiz) * s2);
    }
  }
  d = Math.min(Math.max(d, Math.abs(s.L1 - s.L2) + 0.02), s.L1 + s.L2 - 0.002);

  const a = (s.L1 * s.L1 + d * d - s.L2 * s.L2) / (2 * d);
  const h = Math.sqrt(Math.max(0, s.L1 * s.L1 - a * a));

  // Pole direction perpendicular to the root->target line.
  _pp.copy(s.pole).addScaledVector(_dir, -s.pole.dot(_dir));
  if (_pp.lengthSq() < 1e-6) {
    _pp.set(0, 0, 1).addScaledVector(_dir, -_dir.z);
    if (_pp.lengthSq() < 1e-6) _pp.set(1, 0, 0).addScaledVector(_dir, -_dir.x);
  }
  _pp.normalize();

  _E.copy(s.root).addScaledVector(_dir, a).addScaledVector(_pp, h);
  _T.copy(s.root).addScaledVector(_dir, d);
  _u.copy(_E).sub(s.root).normalize();
  _f.copy(_T).sub(_E).normalize();

  // Bend direction: perpendicular to u, on the side away from the pole.
  _b.copy(_pp).negate();
  _b.addScaledVector(_u, -_b.dot(_u)).normalize();

  _y.copy(_u).negate();
  _z.copy(_b).multiplyScalar(s.bend);
  _x.crossVectors(_y, _z).normalize();
  _z.crossVectors(_x, _y).normalize();
  _m.makeBasis(_x, _y, _z);
  _q.setFromRotationMatrix(_m);

  setJointFromQuat(pose, l.root, _q);
  const theta = Math.acos(Math.min(1, Math.max(-1, _u.dot(_f))));
  const hd = JOINTS[l.hinge]!;
  pose[l.hinge * 3] = Math.min(Math.max(theta, hd.min[0]), hd.max[0]);
}

const _p = new Vector3();
const _r = new Quaternion();

/** World position of a limb's IK effector (hand center or ankle) from FK/snapshot data. */
export function effectorWorld(data: ArrayLike<number>, offset: number, limb: LimbId, out: Vector3): Vector3 {
  const l = LIMBS[limb];
  if (limb.startsWith('arm')) return readPartPos(data, offset, l.end, out);
  // ankle: foot center + foot rotation * ankle anchor in foot frame
  readPartPos(data, offset, l.end, _p);
  readPartQuat(data, offset, l.end, _r);
  return out.copy(ANCHOR_IN_CHILD[l.hinge + 1]!).applyQuaternion(_r).add(_p);
}

/** Transforms a world point into the limb's IK frame using FK/snapshot data. */
export function toLimbFrame(data: ArrayLike<number>, offset: number, limb: LimbId, world: Vector3, out: Vector3): Vector3 {
  const frame = LIMBS[limb].frame;
  readPartPos(data, offset, frame, _p);
  readPartQuat(data, offset, frame, _r);
  return out.copy(world).sub(_p).applyQuaternion(_r.invert());
}
