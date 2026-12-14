// Forward kinematics: root transform + local joint rotations -> world transforms of
// all 16 parts, written in the same flat layout as physics snapshots
// (px py pz qx qy qz qw per part). Used for the planning ghost, the menu
// showcase, bots, and spawning ragdolls in a pose.

import { Quaternion, Vector3 } from 'three';
import { ANCHOR_IN_CHILD, ANCHOR_IN_PARENT, PARTS, PART_COUNT, PART_FLOATS } from './skeleton';

const pos: Vector3[] = Array.from({ length: PART_COUNT }, () => new Vector3());
const rot: Quaternion[] = Array.from({ length: PART_COUNT }, () => new Quaternion());
const _a = new Vector3();
const _b = new Vector3();

/**
 * @param rootPos  world position of the pelvis center
 * @param rootQuat world rotation of the pelvis
 * @param local    15 local joint rotations (see poseToLocalQuats)
 */
export function computeFK(
  rootPos: Vector3,
  rootQuat: Quaternion,
  local: Quaternion[],
  out: Float32Array,
  offset = 0,
): Float32Array {
  pos[0]!.copy(rootPos);
  rot[0]!.copy(rootQuat);
  for (let i = 1; i < PART_COUNT; i++) {
    const j = i - 1;
    const p = PARTS[i]!.parent;
    rot[i]!.copy(rot[p]!).multiply(local[j]!);
    _a.copy(ANCHOR_IN_PARENT[j]!).applyQuaternion(rot[p]!);
    _b.copy(ANCHOR_IN_CHILD[j]!).applyQuaternion(rot[i]!);
    pos[i]!.copy(pos[p]!).add(_a).sub(_b);
  }
  for (let i = 0; i < PART_COUNT; i++) {
    const o = offset + i * PART_FLOATS;
    const pp = pos[i]!;
    const q = rot[i]!;
    out[o] = pp.x;
    out[o + 1] = pp.y;
    out[o + 2] = pp.z;
    out[o + 3] = q.x;
    out[o + 4] = q.y;
    out[o + 5] = q.z;
    out[o + 6] = q.w;
  }
  return out;
}

export function readPartPos(data: ArrayLike<number>, offset: number, part: number, out: Vector3): Vector3 {
  const o = offset + part * PART_FLOATS;
  return out.set(data[o]!, data[o + 1]!, data[o + 2]!);
}

export function readPartQuat(data: ArrayLike<number>, offset: number, part: number, out: Quaternion): Quaternion {
  const o = offset + part * PART_FLOATS;
  return out.set(data[o + 3]!, data[o + 4]!, data[o + 5]!, data[o + 6]!);
}

const _qp = new Quaternion();
const _qc = new Quaternion();

/** Inverse of FK for rotations: local joint rotations from world part rotations. */
export function localQuatsFromTransforms(data: ArrayLike<number>, offset: number, out: Quaternion[]): Quaternion[] {
  for (let i = 1; i < PART_COUNT; i++) {
    readPartQuat(data, offset, PARTS[i]!.parent, _qp);
    readPartQuat(data, offset, i, _qc);
    out[i - 1]!.copy(_qp.invert()).multiply(_qc);
  }
  return out;
}

/** Transforms a world point into a part's local frame. */
export function worldToPartLocal(data: ArrayLike<number>, offset: number, part: number, world: Vector3, out: Vector3): Vector3 {
  readPartPos(data, offset, part, _a);
  readPartQuat(data, offset, part, _qp);
  return out.copy(world).sub(_a).applyQuaternion(_qp.invert());
}
