// The character's rest skeleton: the single source of truth for body part shapes,
// masses, joint anchors, joint limits and joint strength. Physics (ragdoll
// construction), rendering (meshes), forward/inverse kinematics and the pose editor
// all read from here.
//
// Rest pose: standing, feet on y = 0, facing +Z, character's LEFT side on +X.
// All rest rotations are identity, so a joint's local anchor in a body is simply
// (anchor - bodyCenter).

import { Vector3 } from 'three';

export type Vec3 = [number, number, number];
export type Side = 'L' | 'R' | null;
export type PartRole =
  | 'pelvis' | 'abdomen' | 'chest' | 'head'
  | 'upperArm' | 'lowerArm' | 'hand'
  | 'thigh' | 'shin' | 'foot';

export interface PartDef {
  name: string;
  role: PartRole;
  side: Side;
  shape: 'box' | 'sphere';
  /** Full extents for boxes; [d, d, d] (diameter) for spheres. */
  size: Vec3;
  center: Vec3;
  mass: number;
  parent: number;
  /** Hits delivered by this part count as this attack type. */
  attack: 'punch' | 'kick' | null;
  /** Touching the floor with this part eliminates (head / torso). */
  vital: 'head' | 'torso' | null;
}

/** Part indices. Parents always come before children. */
export const P = {
  pelvis: 0, abdomen: 1, chest: 2, head: 3,
  upperArmL: 4, lowerArmL: 5, handL: 6,
  upperArmR: 7, lowerArmR: 8, handR: 9,
  thighL: 10, shinL: 11, footL: 12,
  thighR: 13, shinR: 14, footR: 15,
} as const;

export const PART_COUNT = 16;
/** Floats per body transform in snapshots / FK buffers: px py pz qx qy qz qw. */
export const PART_FLOATS = 7;
export const PLAYER_FLOATS = PART_COUNT * PART_FLOATS;

const mx = (x: number, side: Side) => (side === 'R' ? -x : x);

function arm(side: 'L' | 'R', base: number): PartDef[] {
  return [
    { name: `upperArm${side}`, role: 'upperArm', side, shape: 'box', size: [0.13, 0.28, 0.13], center: [mx(0.37, side), 1.5, 0], mass: 2, parent: P.chest, attack: null, vital: null },
    { name: `lowerArm${side}`, role: 'lowerArm', side, shape: 'box', size: [0.12, 0.24, 0.12], center: [mx(0.37, side), 1.19, 0], mass: 1.4, parent: base, attack: 'punch', vital: null },
    { name: `hand${side}`, role: 'hand', side, shape: 'box', size: [0.15, 0.15, 0.15], center: [mx(0.37, side), 0.96, 0], mass: 0.6, parent: base + 1, attack: 'punch', vital: null },
  ];
}

function leg(side: 'L' | 'R', base: number): PartDef[] {
  return [
    { name: `thigh${side}`, role: 'thigh', side, shape: 'box', size: [0.16, 0.36, 0.17], center: [mx(0.11, side), 0.68, 0], mass: 6, parent: P.pelvis, attack: null, vital: null },
    { name: `shin${side}`, role: 'shin', side, shape: 'box', size: [0.15, 0.34, 0.16], center: [mx(0.11, side), 0.29, 0], mass: 4, parent: base, attack: 'kick', vital: null },
    { name: `foot${side}`, role: 'foot', side, shape: 'box', size: [0.17, 0.09, 0.28], center: [mx(0.11, side), 0.045, 0.05], mass: 1.2, parent: base + 1, attack: 'kick', vital: null },
  ];
}

export const PARTS: PartDef[] = [
  { name: 'pelvis', role: 'pelvis', side: null, shape: 'box', size: [0.4, 0.2, 0.24], center: [0, 0.99, 0], mass: 8, parent: -1, attack: null, vital: null },
  { name: 'abdomen', role: 'abdomen', side: null, shape: 'box', size: [0.36, 0.22, 0.22], center: [0, 1.23, 0], mass: 6, parent: P.pelvis, attack: null, vital: 'torso' },
  { name: 'chest', role: 'chest', side: null, shape: 'box', size: [0.58, 0.32, 0.28], center: [0, 1.53, 0], mass: 12, parent: P.abdomen, attack: null, vital: 'torso' },
  { name: 'head', role: 'head', side: null, shape: 'sphere', size: [0.34, 0.34, 0.34], center: [0, 1.89, 0], mass: 5, parent: P.chest, attack: null, vital: 'head' },
  ...arm('L', P.upperArmL),
  ...arm('R', P.upperArmR),
  ...leg('L', P.thighL),
  ...leg('R', P.thighR),
];

export const HEAD_RADIUS = 0.17;

// ---------------------------------------------------------------- joints

export type JointGroup = 'core' | 'neck' | 'arm' | 'leg' | 'extremity';

export interface JointDef {
  name: string;
  /** Joint j always connects PARTS[j + 1] (child) to its parent. */
  child: number;
  parent: number;
  anchor: Vec3;
  type: 'ball' | 'hinge';
  /** Hinge axis in both bodies' local frames (positive angle = flex). */
  axis: Vec3;
  /** Euler XYZ limits (hinges use component 0). */
  min: Vec3;
  max: Vec3;
  group: JointGroup;
  /** PD spring stiffness (N*m/rad) before style multipliers. */
  stiffness: number;
  /** Torque clamp (N*m) before style multipliers. */
  maxTorque: number;
  /** Editable in the pose editor; wrist/ankle targets are derived automatically. */
  editable: boolean;
  auto: 'wrist' | 'ankle' | null;
  side: Side;
  /** Black joint ball/cylinder drawn at the anchor (visual only). */
  visual: { kind: 'ball' | 'disc' | 'none'; radius: number };
}

/** Joint indices (joint j's child is part j + 1). */
export const J = {
  waist: 0, spine: 1, neck: 2,
  shoulderL: 3, elbowL: 4, wristL: 5,
  shoulderR: 6, elbowR: 7, wristR: 8,
  hipL: 9, kneeL: 10, ankleL: 11,
  hipR: 12, kneeR: 13, ankleR: 14,
} as const;

export const JOINT_COUNT = 15;

/** Mirrors left-side euler limits to the right side (negate Y and Z). */
function mirrorLimits(min: Vec3, max: Vec3, side: Side): { min: Vec3; max: Vec3 } {
  if (side !== 'R') return { min, max };
  return { min: [min[0], -max[1], -max[2]], max: [max[0], -min[1], -min[2]] };
}

function armJoints(side: 'L' | 'R', upper: number): JointDef[] {
  const sh = mirrorLimits([-3.0, -1.3, -0.5], [1.0, 1.3, 2.9], side);
  const wr = mirrorLimits([-0.6, -0.3, -0.4], [0.6, 0.3, 0.4], side);
  return [
    { name: `shoulder${side}`, child: upper, parent: P.chest, anchor: [mx(0.37, side), 1.66, 0], type: 'ball', axis: [0, 0, 0], ...sh, group: 'arm', stiffness: 240, maxTorque: 170, editable: true, auto: null, side, visual: { kind: 'ball', radius: 0.085 } },
    { name: `elbow${side}`, child: upper + 1, parent: upper, anchor: [mx(0.37, side), 1.33, 0], type: 'hinge', axis: [-1, 0, 0], min: [0, 0, 0], max: [2.5, 0, 0], group: 'arm', stiffness: 150, maxTorque: 110, editable: true, auto: null, side, visual: { kind: 'ball', radius: 0.068 } },
    { name: `wrist${side}`, child: upper + 2, parent: upper + 1, anchor: [mx(0.37, side), 1.05, 0], type: 'ball', axis: [0, 0, 0], ...wr, group: 'extremity', stiffness: 25, maxTorque: 18, editable: false, auto: 'wrist', side, visual: { kind: 'ball', radius: 0.055 } },
  ];
}

function legJoints(side: 'L' | 'R', thigh: number): JointDef[] {
  const hip = mirrorLimits([-2.2, -0.7, -0.35], [0.7, 0.7, 1.4], side);
  const an = mirrorLimits([-0.8, -0.3, -0.3], [0.8, 0.3, 0.3], side);
  return [
    { name: `hip${side}`, child: thigh, parent: P.pelvis, anchor: [mx(0.11, side), 0.88, 0], type: 'ball', axis: [0, 0, 0], ...hip, group: 'leg', stiffness: 850, maxTorque: 480, editable: true, auto: null, side, visual: { kind: 'ball', radius: 0.088 } },
    { name: `knee${side}`, child: thigh + 1, parent: thigh, anchor: [mx(0.11, side), 0.48, 0], type: 'hinge', axis: [1, 0, 0], min: [0, 0, 0], max: [2.5, 0, 0], group: 'leg', stiffness: 850, maxTorque: 420, editable: true, auto: null, side, visual: { kind: 'ball', radius: 0.078 } },
    { name: `ankle${side}`, child: thigh + 2, parent: thigh + 1, anchor: [mx(0.11, side), 0.105, 0], type: 'ball', axis: [0, 0, 0], ...an, group: 'extremity', stiffness: 120, maxTorque: 80, editable: false, auto: 'ankle', side, visual: { kind: 'ball', radius: 0.068 } },
  ];
}

export const JOINTS: JointDef[] = [
  { name: 'waist', child: P.abdomen, parent: P.pelvis, anchor: [0, 1.105, 0], type: 'ball', axis: [0, 0, 0], min: [-0.35, -0.5, -0.35], max: [0.6, 0.5, 0.35], group: 'core', stiffness: 700, maxTorque: 420, editable: true, auto: null, side: null, visual: { kind: 'disc', radius: 0.15 } },
  { name: 'spine', child: P.chest, parent: P.abdomen, anchor: [0, 1.355, 0], type: 'ball', axis: [0, 0, 0], min: [-0.25, -0.45, -0.3], max: [0.45, 0.45, 0.3], group: 'core', stiffness: 600, maxTorque: 360, editable: true, auto: null, side: null, visual: { kind: 'none', radius: 0 } },
  { name: 'neck', child: P.head, parent: P.chest, anchor: [0, 1.71, 0], type: 'ball', axis: [0, 0, 0], min: [-0.5, -0.9, -0.4], max: [0.6, 0.9, 0.4], group: 'neck', stiffness: 140, maxTorque: 70, editable: true, auto: null, side: null, visual: { kind: 'disc', radius: 0.075 } },
  ...armJoints('L', P.upperArmL),
  ...armJoints('R', P.upperArmR),
  ...legJoints('L', P.thighL),
  ...legJoints('R', P.thighR),
];

// Sanity: joint j must connect child j + 1.
for (let j = 0; j < JOINT_COUNT; j++) {
  if (JOINTS[j]!.child !== j + 1) throw new Error(`Skeleton joint ${j} has wrong child`);
}

const v = (a: Vec3) => new Vector3(a[0], a[1], a[2]);

/** Joint anchor expressed in the parent body's local (rest) frame. */
export const ANCHOR_IN_PARENT: Vector3[] = JOINTS.map((jd) => v(jd.anchor).sub(v(PARTS[jd.parent]!.center)));
/** Joint anchor expressed in the child body's local (rest) frame. */
export const ANCHOR_IN_CHILD: Vector3[] = JOINTS.map((jd) => v(jd.anchor).sub(v(PARTS[jd.child]!.center)));
export const HINGE_AXIS: Vector3[] = JOINTS.map((jd) => v(jd.axis));

/** For each part, the joint whose child it is (-1 for the pelvis). */
export const JOINT_OF_PART: number[] = PARTS.map((_, i) => i - 1);

/** Children lists for subtree walks. */
export const CHILDREN: number[][] = PARTS.map((_, i) => PARTS.map((p, k) => (p.parent === i ? k : -1)).filter((k) => k >= 0));

export function subtree(part: number): number[] {
  const out = [part];
  for (let i = 0; i < out.length; i++) out.push(...CHILDREN[out[i]!]!);
  return out;
}

export function partVolume(p: PartDef): number {
  if (p.shape === 'sphere') return (4 / 3) * Math.PI * (p.size[0] / 2) ** 3;
  return p.size[0] * p.size[1] * p.size[2];
}

/** Scalar (averaged principal) moment of inertia about the part's center. */
export function partInertia(p: PartDef, mass = p.mass): number {
  if (p.shape === 'sphere') return 0.4 * mass * (p.size[0] / 2) ** 2;
  const [a, b, c] = p.size;
  return (mass * (a * a + b * b + c * c)) / 18;
}

export const TOTAL_MASS = PARTS.reduce((s, p) => s + p.mass, 0);

/** Limb chains used by IK: root joint, hinge joint, end part. */
export type LimbId = 'armL' | 'armR' | 'legL' | 'legR';
export const LIMBS: Record<LimbId, { root: number; hinge: number; end: number; frame: number }> = {
  armL: { root: J.shoulderL, hinge: J.elbowL, end: P.handL, frame: P.chest },
  armR: { root: J.shoulderR, hinge: J.elbowR, end: P.handR, frame: P.chest },
  legL: { root: J.hipL, hinge: J.kneeL, end: P.footL, frame: P.pelvis },
  legR: { root: J.hipR, hinge: J.kneeR, end: P.footR, frame: P.pelvis },
};
