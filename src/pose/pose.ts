// Pose representation, joint limits, presets and action sanitizing.
// A pose is a flat array of 15 joints x 3 euler angles (XYZ order). Hinge joints
// (elbows, knees) store their flex angle in component 0. Wrists and ankles are not
// edited directly: wrists stay neutral and ankles auto-level the feet.

import { Euler, Quaternion, Vector3 } from 'three';
import { PLAN_LIMITS } from '../shared/constants';
import type { PlannedAction } from '../shared/types';
import { HINGE_AXIS, J, JOINTS, JOINT_COUNT } from './skeleton';

export const POSE_LEN = JOINT_COUNT * 3;

const _e = new Euler(0, 0, 0, 'XYZ');
const _q = new Quaternion();
const _q2 = new Quaternion();
const _v = new Vector3();
const UP = new Vector3(0, 1, 0);

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);

export function clampJoint(pose: number[], j: number): void {
  const d = JOINTS[j]!;
  for (let k = 0; k < 3; k++) {
    const i = j * 3 + k;
    const val = Number.isFinite(pose[i]) ? pose[i]! : 0;
    pose[i] = d.type === 'hinge' && k > 0 ? 0 : clamp(val, d.min[k]!, d.max[k]!);
  }
}

export function clampPose(pose: number[]): number[] {
  for (let j = 0; j < JOINT_COUNT; j++) {
    if (JOINTS[j]!.auto) {
      pose[j * 3] = pose[j * 3 + 1] = pose[j * 3 + 2] = 0;
    } else clampJoint(pose, j);
  }
  return pose;
}

/** Local rotation of joint j (child relative to parent) for the stored pose values. */
export function jointQuat(pose: ArrayLike<number>, j: number, out: Quaternion): Quaternion {
  const d = JOINTS[j]!;
  if (d.type === 'hinge') return out.setFromAxisAngle(HINGE_AXIS[j]!, pose[j * 3]!);
  _e.set(pose[j * 3]!, pose[j * 3 + 1]!, pose[j * 3 + 2]!, 'XYZ');
  return out.setFromEuler(_e);
}

/** Writes a local rotation into the pose (clamped to the joint's limits). */
export function setJointFromQuat(pose: number[], j: number, q: Quaternion): void {
  const d = JOINTS[j]!;
  if (d.type === 'hinge') {
    // Twist angle about the hinge axis.
    const ax = HINGE_AXIS[j]!;
    const dot = q.x * ax.x + q.y * ax.y + q.z * ax.z;
    let angle = 2 * Math.atan2(dot, q.w);
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle < -Math.PI) angle += 2 * Math.PI;
    pose[j * 3] = angle;
    pose[j * 3 + 1] = 0;
    pose[j * 3 + 2] = 0;
  } else {
    _e.setFromQuaternion(q, 'XYZ');
    pose[j * 3] = _e.x;
    pose[j * 3 + 1] = _e.y;
    pose[j * 3 + 2] = _e.z;
  }
  clampJoint(pose, j);
}

/**
 * Converts a pose to 15 local joint quaternions, including the automatic joints:
 * wrists neutral, ankles counter-rotated so feet stay level with the pelvis.
 */
export function poseToLocalQuats(pose: ArrayLike<number>, out: Quaternion[]): Quaternion[] {
  for (let j = 0; j < JOINT_COUNT; j++) {
    const d = JOINTS[j]!;
    if (d.auto) continue;
    jointQuat(pose, j, out[j]!);
  }
  out[J.wristL]!.identity();
  out[J.wristR]!.identity();
  levelAnkle(out, J.hipL, J.kneeL, J.ankleL);
  levelAnkle(out, J.hipR, J.kneeR, J.ankleR);
  return out;
}

function levelAnkle(q: Quaternion[], hip: number, knee: number, ankle: number) {
  // Foot relative to pelvis should be identity: ankle = (hip * knee)^-1, clamped.
  _q.copy(q[hip]!).multiply(q[knee]!).invert();
  _e.setFromQuaternion(_q, 'XYZ');
  const d = JOINTS[ankle]!;
  _e.set(clamp(_e.x, d.min[0], d.max[0]), clamp(_e.y, d.min[1], d.max[1]), clamp(_e.z, d.min[2], d.max[2]), 'XYZ');
  q[ankle]!.setFromEuler(_e);
}

export function makeQuatArray(n = JOINT_COUNT): Quaternion[] {
  return Array.from({ length: n }, () => new Quaternion());
}

export function yawQuat(yaw: number, out = new Quaternion()): Quaternion {
  return out.setFromAxisAngle(UP, yaw);
}

/** Yaw (heading) of a world rotation: direction of its local +Z projected on the floor. */
export function yawOf(q: { x: number; y: number; z: number; w: number }): number {
  _q2.set(q.x, q.y, q.z, q.w);
  _v.set(0, 0, 1).applyQuaternion(_q2);
  return Math.atan2(_v.x, _v.z);
}

// ---------------------------------------------------------------- presets

type JointValues = Partial<Record<keyof typeof J, [number, number?, number?]>>;

function build(values: JointValues): number[] {
  const pose = new Array<number>(POSE_LEN).fill(0);
  for (const [name, val] of Object.entries(values)) {
    const j = J[name as keyof typeof J];
    if (j === undefined || !val) continue;
    pose[j * 3] = val[0];
    pose[j * 3 + 1] = val[1] ?? 0;
    pose[j * 3 + 2] = val[2] ?? 0;
  }
  return clampPose(pose);
}

const MIRROR_PAIRS: [number, number][] = [
  [J.shoulderL, J.shoulderR], [J.elbowL, J.elbowR], [J.wristL, J.wristR],
  [J.hipL, J.hipR], [J.kneeL, J.kneeR], [J.ankleL, J.ankleR],
];

/** Left/right mirror of a pose (swap limbs, negate Y/Z rotations). */
export function mirrorPose(pose: number[]): number[] {
  const out = pose.slice();
  const flip = (dst: number, src: number) => {
    const hinge = JOINTS[dst]!.type === 'hinge';
    out[dst * 3] = pose[src * 3]!;
    out[dst * 3 + 1] = hinge ? 0 : -pose[src * 3 + 1]!;
    out[dst * 3 + 2] = hinge ? 0 : -pose[src * 3 + 2]!;
  };
  for (const [a, b] of MIRROR_PAIRS) {
    flip(a, b);
    flip(b, a);
  }
  for (const j of [J.waist, J.spine, J.neck]) {
    out[j * 3 + 1] = -pose[j * 3 + 1]!;
    out[j * 3 + 2] = -pose[j * 3 + 2]!;
  }
  return clampPose(out);
}

const STANCE = build({
  waist: [0.05], shoulderL: [-0.15, 0, 0.12], shoulderR: [-0.15, 0, -0.12], elbowL: [0.35], elbowR: [0.35],
  hipL: [-0.08, 0, 0.05], hipR: [-0.08, 0, -0.05], kneeL: [0.16], kneeR: [0.16],
});

const GUARD_ARMS: JointValues = { shoulderL: [-1.05, 0, 0.35], shoulderR: [-1.05, 0, -0.35], elbowL: [2.1], elbowR: [2.1] };

const GUARD = build({
  ...GUARD_ARMS, waist: [0.12], hipL: [-0.35, 0, 0.12], hipR: [-0.35, 0, -0.12], kneeL: [0.6], kneeR: [0.6],
});

const JAB_L = build({
  waist: [0.12, -0.35, 0], shoulderL: [-1.55, 0, 0.05], elbowL: [0.08], shoulderR: [-1.05, 0, -0.35], elbowR: [2.1],
  hipL: [-0.3, 0, 0.1], kneeL: [0.4], hipR: [0.12, 0, -0.1], kneeR: [0.3],
});

const DOUBLE = build({
  waist: [0.22], spine: [0.1], shoulderL: [-1.5, 0, 0.15], shoulderR: [-1.5, 0, -0.15], elbowL: [0.1], elbowR: [0.1],
  hipL: [-0.3, 0, 0.08], hipR: [0.1, 0, -0.08], kneeL: [0.45], kneeR: [0.25],
});

const KICK_L = build({
  // Mid-height front kick: a higher target whips the whole body off the floor.
  waist: [-0.15], spine: [-0.05], ...GUARD_ARMS,
  hipL: [-1.15, 0, 0], kneeL: [0.2], hipR: [0.05, 0, 0], kneeR: [0.3],
});

const UPPERCUT_L = build({
  waist: [0.25, -0.25, 0], shoulderL: [-2.3, 0, 0.1], elbowL: [1.5], shoulderR: [-1.05, 0, -0.35], elbowR: [2.1],
  hipL: [-0.45, 0, 0.1], kneeL: [0.8], hipR: [-0.2, 0, -0.1], kneeR: [0.7],
});

const BRACE = build({
  // Wide, moderately low base. Deeper squats put the center of mass behind the feet.
  ...GUARD_ARMS, waist: [0.15], hipL: [-0.3, 0, 0.28], hipR: [-0.3, 0, -0.28], kneeL: [0.5], kneeR: [0.5],
});

export interface PosePreset {
  id: string;
  name: string;
  key: string;
  pose: number[];
}

export const PRESETS: PosePreset[] = [
  { id: 'stance', name: 'Stance', key: '1', pose: STANCE },
  { id: 'guard', name: 'Guard', key: '2', pose: GUARD },
  { id: 'jabL', name: 'Jab L', key: '3', pose: JAB_L },
  { id: 'jabR', name: 'Jab R', key: '4', pose: mirrorPose(JAB_L) },
  { id: 'double', name: 'Double', key: '5', pose: DOUBLE },
  { id: 'kickL', name: 'Kick L', key: '6', pose: KICK_L },
  { id: 'kickR', name: 'Kick R', key: '7', pose: mirrorPose(KICK_L) },
  { id: 'upperL', name: 'Upper L', key: '8', pose: UPPERCUT_L },
  { id: 'brace', name: 'Brace', key: '9', pose: BRACE },
];

export function presetPose(id: string): number[] {
  return (PRESETS.find((p) => p.id === id) ?? PRESETS[0]!).pose.slice();
}

export function defaultPose(): number[] {
  return STANCE.slice();
}

export function defaultAction(heading: number): PlannedAction {
  return { pose: defaultPose(), heading, hip: 0, move: [0, 0] };
}

/** Same pose, no movement: what a player who failed to lock in keeps doing. */
export function holdAction(prev: PlannedAction): PlannedAction {
  return { pose: prev.pose.slice(), heading: prev.heading, hip: 0, move: [0, 0] };
}

const finite = (x: unknown, fallback = 0): number => (typeof x === 'number' && Number.isFinite(x) ? x : fallback);

/** Never trust a peer: coerce anything into a valid, clamped action. */
export function sanitizeAction(raw: unknown, fallbackHeading: number): PlannedAction {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Partial<PlannedAction>;
  const pose = new Array<number>(POSE_LEN).fill(0);
  if (Array.isArray(a.pose)) for (let i = 0; i < POSE_LEN; i++) pose[i] = finite(a.pose[i]);
  clampPose(pose);
  let mx = 0;
  let mz = 0;
  if (Array.isArray(a.move)) {
    mx = finite(a.move[0]);
    mz = finite(a.move[1]);
  }
  const len = Math.hypot(mx, mz);
  if (len > PLAN_LIMITS.maxMove) {
    mx *= PLAN_LIMITS.maxMove / len;
    mz *= PLAN_LIMITS.maxMove / len;
  }
  return {
    pose,
    heading: finite(a.heading, fallbackHeading),
    hip: clamp(finite(a.hip), PLAN_LIMITS.hipMin, PLAN_LIMITS.hipMax),
    move: [mx, mz],
  };
}
