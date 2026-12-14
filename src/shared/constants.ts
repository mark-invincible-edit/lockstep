// Game-wide tunables shared by the client, the peer host and the Cloudflare backend.
// Everything gameplay-relevant that a designer may want to tweak lives here or in
// src/physics/tuning.ts (physics feel) and src/shared/catalog.ts (styles & items).

export const GAME_NAME = 'LOCKSTEP';

export const MODE_CAPACITY = { duel: 2, ffa: 4 } as const;

export const TIMING = {
  /** Length of the private planning phase. */
  planningMs: 15_000,
  /** Planning length when no living human is left to plan (bots only). */
  planningNoHumansMs: 1_400,
  /** How long the host waits for locked-in actions after requesting them. */
  lockTimeoutMs: 1_500,
  introMs: 2_600,
  resolutionMinMs: 1_700,
  resolutionMaxMs: 4_500,
  /** Resolution may end early once every body is slower than this (m/s)... */
  settleSpeed: 0.35,
  /** ...for at least this long. */
  settleHoldMs: 400,
  /** Matchmaking waits this long for more humans before filling with bots. */
  botFillWaitMs: 5_000,
  /** Lobby: how long the host waits for peers to connect before bots take over their slots. */
  lobbyConnectTimeoutMs: 12_000,
  /** A dropped signaling socket is kept this long before the player counts as gone. */
  reconnectGraceMs: 4_000,
} as const;

export const PHYSICS = {
  hz: 120,
  dt: 1 / 120,
  /** Send a snapshot every N physics steps (120 / 4 = 30 Hz). */
  snapshotEverySteps: 4,
  /** Catch-up cap so a stalled tab cannot spiral. */
  maxStepsPerTick: 12,
} as const;

export const RULES = {
  maxRounds: 20,
  /** A head/torso must touch the floor for this many consecutive steps to count. */
  elimGraceSteps: 8,
  /** Ring-outs must persist this many steps. */
  ringoutGraceSteps: 6,
  /** Eliminations this close together (in steps) are treated as simultaneous. */
  simultaneousElimWindowSteps: 12,
  /** Same limb on the same victim cannot score again within this time. */
  hitCooldownMs: 350,
  /** Any hit attacker->victim cannot score again within this time (hand + forearm double hits). */
  pairCooldownMs: 160,
  /** Last attacker within this window gets KO credit. */
  koCreditMs: 3_000,
  koBonus: 25,
  punchBasePoints: 10,
  kickBasePoints: 15,
  headMultiplier: 1.5,
} as const;

export const NET = {
  interpDelayMs: 110,
  pingIntervalMs: 2_000,
} as const;

export const REWARDS = {
  winDuel: 100,
  winFfa: 150,
  participation: 15,
  /** One coin per this many points scored... */
  scorePerCoin: 10,
  /** ...capped at this many coins. */
  scoreCoinCap: 40,
  /** Matches shorter than this are never rewarded. */
  minMatchMs: 20_000,
  startingCoins: 250,
} as const;

/** Planning limits. */
export const PLAN_LIMITS = {
  maxMove: 1.3,
  hipMin: -0.45,
  hipMax: 0.5,
} as const;

/** Player 1..4 default colors: red, blue, yellow, green. */
export const SLOT_COLORS = ['#ff2a4f', '#2f7bff', '#ffcc1f', '#25d366'] as const;
export const SLOT_NAMES = ['Red', 'Blue', 'Yellow', 'Green'] as const;
