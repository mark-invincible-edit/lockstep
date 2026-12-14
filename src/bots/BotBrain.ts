// Bot AI. Bots plan exactly like humans: they produce a PlannedAction (pose + heading
// + lunge + jump) using the same presets and inverse kinematics, and it is executed
// by the same physics controller. They never touch opponents directly.
//
// Bots decide when the planning phase locks, using only the physical state everyone
// can see (positions after the last resolution) - never other players' plans.

import { Quaternion, Vector3 } from 'three';
import { edgeDistance, type ArenaDef } from '../arenas/arenas';
import { PLAN_LIMITS } from '../shared/constants';
import { noise, type Rng } from '../shared/rng';
import type { BotConfig, BotDifficulty, PlannedAction } from '../shared/types';
import { computeFK, readPartPos, readPartQuat } from '../pose/fk';
import { solveLimbIK, toLimbFrame } from '../pose/ik';
import { makeQuatArray, poseToLocalQuats, presetPose, yawOf, yawQuat } from '../pose/pose';
import { J, P, PLAYER_FLOATS, type LimbId } from '../pose/skeleton';

export interface FighterView {
  slot: number;
  alive: boolean;
  pelvis: Vector3;
  head: Vector3;
  chest: Vector3;
  abdomen: Vector3;
  yaw: number;
}

export interface WorldView {
  arena: ArenaDef;
  fighters: FighterView[];
}

const _q = new Quaternion();

export function fighterView(slot: number, alive: boolean, data: ArrayLike<number>, offset: number): FighterView {
  readPartQuat(data, offset, P.pelvis, _q);
  return {
    slot,
    alive,
    pelvis: readPartPos(data, offset, P.pelvis, new Vector3()),
    head: readPartPos(data, offset, P.head, new Vector3()),
    chest: readPartPos(data, offset, P.chest, new Vector3()),
    abdomen: readPartPos(data, offset, P.abdomen, new Vector3()),
    yaw: yawOf(_q),
  };
}

interface Skill {
  aimNoise: number;
  rangeError: number;
  idleChance: number;
  attackChance: number;
  jumpChance: number;
}

const SKILL: Record<BotDifficulty, Skill> = {
  easy: { aimNoise: 0.28, rangeError: 0.35, idleChance: 0.22, attackChance: 0.55, jumpChance: 0.05 },
  normal: { aimNoise: 0.13, rangeError: 0.18, idleChance: 0.06, attackChance: 0.8, jumpChance: 0.12 },
  hard: { aimNoise: 0.05, rangeError: 0.07, idleChance: 0, attackChance: 0.93, jumpChance: 0.18 },
};

const PUNCH_RANGE = 0.85;
const KICK_RANGE = 1.05;

const _root = new Vector3();
const _target = new Vector3();
const _local = new Vector3();
const _dir = new Vector3();
const fkBuf = new Float32Array(PLAYER_FLOATS);
const localQuats = makeQuatArray();

type AttackKind = 'jabL' | 'jabR' | 'kickL' | 'kickR' | 'upperL' | 'double';

export class BotBrain {
  private lastAttack: AttackKind | null = null;
  private readonly skill: Skill;

  constructor(readonly config: BotConfig, private readonly rng: Rng) {
    this.skill = SKILL[config.difficulty];
  }

  decide(selfSlot: number, view: WorldView): PlannedAction {
    const self = view.fighters.find((f) => f.slot === selfSlot);
    const fallback: PlannedAction = { pose: presetPose('guard'), heading: self?.yaw ?? 0, hip: 0, move: [0, 0] };
    if (!self || !self.alive) return fallback;

    const foes = view.fighters.filter((f) => f.alive && f.slot !== selfSlot);
    if (foes.length === 0) return fallback;

    const rng = this.rng;
    const sk = this.skill;
    const personality = this.config.personality;

    // Target selection: nearest, or random for wildcards.
    foes.sort((a, b) => a.pelvis.distanceTo(self.pelvis) - b.pelvis.distanceTo(self.pelvis));
    const target = personality === 'wildcard' && rng() < 0.4 ? foes[Math.floor(rng() * foes.length)]! : foes[0]!;

    _dir.copy(target.pelvis).sub(self.pelvis).setY(0);
    const dist = Math.max(0.01, _dir.length());
    _dir.normalize();
    const heading = Math.atan2(_dir.x, _dir.z) + noise(rng) * sk.aimNoise * 0.6;

    if (rng() < sk.idleChance) {
      this.lastAttack = null;
      return { pose: presetPose(rng() < 0.5 ? 'guard' : 'stance'), heading, hip: 0, move: [0, 0] };
    }

    let attack: AttackKind | null = null;
    let wantRange = PUNCH_RANGE;
    let jump = 0;

    switch (personality) {
      case 'puncher': {
        attack = this.pickLimb(['jabL', 'jabR', 'double', 'upperL']);
        wantRange = PUNCH_RANGE;
        break;
      }
      case 'kicker': {
        attack = rng() < 0.7 ? this.pickLimb(['kickL', 'kickR']) : this.pickLimb(['jabL', 'jabR']);
        wantRange = attack.startsWith('kick') ? KICK_RANGE : PUNCH_RANGE;
        if (attack.startsWith('kick') && dist > 1.5 && rng() < sk.jumpChance * 2) jump = 0.3 + 0.2 * rng();
        break;
      }
      case 'defender': {
        if (dist < 1.35) {
          attack = this.pickLimb(['jabL', 'jabR']);
          wantRange = PUNCH_RANGE + 0.1;
        } else {
          attack = null;
          wantRange = dist; // hold ground
        }
        break;
      }
      case 'wildcard': {
        const all: AttackKind[] = ['jabL', 'jabR', 'kickL', 'kickR', 'upperL', 'double'];
        attack = all[Math.floor(rng() * all.length)]!;
        wantRange = attack.startsWith('kick') ? KICK_RANGE : PUNCH_RANGE;
        if (rng() < sk.jumpChance * 2.5) jump = 0.2 + 0.3 * rng();
        break;
      }
    }

    if (attack && rng() > sk.attackChance) attack = null;

    // Lunge: close (or open) the distance to the desired range, with skill-based error.
    let moveDist = dist - wantRange + noise(rng) * sk.rangeError;
    if (!attack && personality !== 'defender') moveDist = Math.min(moveDist, dist - 1.4);
    moveDist = Math.max(-0.6, Math.min(PLAN_LIMITS.maxMove, moveDist));
    let mx = _dir.x * moveDist;
    let mz = _dir.z * moveDist;

    // Stay away from the edge.
    const px = self.pelvis.x + mx;
    const pz = self.pelvis.z + mz;
    const edge = edgeDistance(view.arena, px, pz);
    const safe = personality === 'defender' ? 1.6 : 1.0;
    if (edge < safe) {
      const toCenter = Math.hypot(px, pz) || 1;
      const push = safe - edge;
      mx -= (px / toCenter) * push;
      mz -= (pz / toCenter) * push;
    }
    const ml = Math.hypot(mx, mz);
    if (ml > PLAN_LIMITS.maxMove) {
      mx *= PLAN_LIMITS.maxMove / ml;
      mz *= PLAN_LIMITS.maxMove / ml;
    }

    const pose = attack ? presetPose(attack) : presetPose(personality === 'defender' ? 'brace' : 'guard');
    if (attack) this.aim(pose, attack, self, target, heading, mx, mz);
    this.lastAttack = attack;

    return { pose, heading, hip: jump, move: [mx, mz] };
  }

  /** Never repeat the same limb twice in a row: an already-extended limb would not move. */
  private pickLimb(options: AttackKind[]): AttackKind {
    const pool = options.filter((o) => o !== this.lastAttack);
    const list = pool.length ? pool : options;
    return list[Math.floor(this.rng() * list.length)]!;
  }

  /** Refines a preset attack with IK so the striking limb passes through the target. */
  private aim(pose: number[], attack: AttackKind, self: FighterView, target: FighterView, heading: number, mx: number, mz: number) {
    const sk = this.skill;
    const rng = this.rng;
    _root.set(self.pelvis.x + mx, Math.max(0.8, Math.min(1.05, self.pelvis.y)), self.pelvis.z + mz);
    computeFK(_root, yawQuat(heading, _q), poseToLocalQuats(pose, localQuats), fkBuf, 0);

    const aimAt = (limb: LimbId, point: Vector3, overshoot: number) => {
      _target.copy(point).addScaledVector(_dir, overshoot);
      _target.x += noise(rng) * sk.aimNoise;
      _target.y += noise(rng) * sk.aimNoise * 0.6;
      _target.z += noise(rng) * sk.aimNoise;
      toLimbFrame(fkBuf, 0, limb, _target, _local);
      solveLimbIK(pose, limb, _local);
    };

    switch (attack) {
      case 'jabL': aimAt('armL', target.head, 0.3); break;
      case 'jabR': aimAt('armR', target.head, 0.3); break;
      case 'upperL': aimAt('armL', target.head, 0.15); break;
      case 'double': aimAt('armL', target.chest, 0.3); aimAt('armR', target.chest, 0.3); break;
      case 'kickL': aimAt('legL', target.abdomen, 0.25); break;
      case 'kickR': aimAt('legR', target.abdomen, 0.25); break;
    }
    // Keep the guard hand's elbow tucked for punches.
    if (attack === 'jabL' || attack === 'upperL') pose[J.elbowR * 3] = Math.max(pose[J.elbowR * 3]!, 1.8);
    if (attack === 'jabR') pose[J.elbowL * 3] = Math.max(pose[J.elbowL * 3]!, 1.8);
  }
}
