// Physics feel. All numbers are deliberately in one place for playtesting.
// Per-joint stiffness/torque live in src/pose/skeleton.ts, per-style multipliers in
// src/shared/catalog.ts.

export const JOINT_PD = {
  /** Damping ratio target for each joint's PD controller. */
  dampingRatio: 0.75,
  /**
   * Explicit-integration safety: damping is capped at this * (reduced parent/child
   * center-of-mass inertia) / dt. Bodies take part in several joints, so keep it low.
   */
  dampingSafety: 0.3,
  /** Joint strength multiplier while staggered. */
  staggerStrength: 0.6,
  /** Seconds over which joint targets ease from the lock-in pose to the plan. */
  ramp: 0.12,
  /** Legs ramp slower: snapping a leg up launches the whole body. */
  legRamp: 0.3,
  /** Legs hold the planned pose this long, then return to a planted stance. */
  legHold: 0.75,
  /** Seconds to blend the legs back to the stance. */
  legReturn: 0.35,
};

export const BALANCE = {
  /** Upright assist: angular acceleration (rad/s^2) per radian of tilt. */
  kp: 70,
  kd: 14,
  /** Heading (yaw) assist. */
  kpYaw: 26,
  kdYaw: 9,
  /** Max assist angular acceleration (rad/s^2) at stability 1. */
  maxAlpha: 24,
  /** Multiplier while staggered after taking a hit. */
  staggerFactor: 0.15,
  /** Multiplier while no foot touches the floor. */
  airborneFactor: 0.6,
  /** Assist fades out between these pelvis-up cosines (fully down = no magic stand-up). */
  fadeCosLow: 0.25,
  fadeCosHigh: 0.7,
  /** Standing assist: horizontal accel (m/s^2) per meter the COM is off the feet. */
  comKp: 30,
  comKd: 9,
  comMaxAccel: 7,
  /** Center-of-mass offsets smaller than this (m) count as supported. */
  comDeadZone: 0.1,
};

export const MOVE = {
  /** Seconds the lunge drive is active at the start of the resolution. */
  duration: 0.5,
  /** Then the drive brakes back to zero over this long. */
  brake: 0.2,
  /** Velocity tracking gain (1/s). */
  gain: 10,
  /** Max drive acceleration (m/s^2) at movePower 1. */
  maxAccel: 14,
  maxSpeed: 3.2,
  /** Planted drift damping (1/s) and its acceleration cap (m/s^2). */
  holdGain: 4,
  holdMaxAccel: 2.5,
};

export const JUMP = {
  crouchTime: 0.14,
  /** Vertical take-off speed = (base + extra * charge) * jumpPower. */
  baseVel: 1.1,
  extraVel: 1.3,
  /** Horizontal take-off speed per meter of planned move. */
  carryPerMeter: 1.4,
  crouchHip: -0.95,
  crouchKnee: 1.7,
};

export const FRICTION = {
  floor: 0.9,
  body: 0.7,
  foot: 1.2,
  /** Feet slide while the lunge drive is active. */
  footSliding: 0.1,
};

export const COMBAT = {
  /** Knockback speed change (m/s) applied to the victim at threshold speed. */
  punchKnockback: 0.95,
  kickKnockback: 1.4,
  /** Closing speed / threshold is clamped to this range to scale points and knockback. */
  maxPowerRatio: 2.5,
  /** Share of the knockback impulse applied at the struck part (rest goes to the pelvis). */
  partShare: 0.55,
  upward: 0.18,
  /** Non-hit body collisions above this closing speed play a bump sound. */
  bumpSpeed: 1.6,
};

export const SAFETY = {
  maxLinearSpeed: 28,
  maxAngularSpeed: 60,
};
