// Plain data types shared by client, peer host and backend. No runtime code here
// except tiny constant defaults, so the Worker can import it without pulling in three.js.

export type GameMode = 'duel' | 'ffa';
export type ItemKind = 'style' | 'face' | 'hat' | 'colors';

export interface Loadout {
  style: string;
  face: string;
  hat: string | null;
  colors: string | null;
}

export const DEFAULT_LOADOUT: Loadout = {
  style: 'style.balanced',
  face: 'face.determined',
  hat: null,
  colors: null,
};

export interface ProfileStats {
  matches: number;
  wins: number;
}

export interface PlayerProfile {
  id: string;
  name: string;
  coins: number;
  owned: string[];
  loadout: Loadout;
  stats: ProfileStats;
}

export type BotPersonality = 'puncher' | 'kicker' | 'defender' | 'wildcard';
export type BotDifficulty = 'easy' | 'normal' | 'hard';

export interface BotConfig {
  personality: BotPersonality;
  difficulty: BotDifficulty;
}

export interface MatchPlayer {
  slot: number;
  /** Connection id of the human in this slot; null for bots. */
  sessionId: string | null;
  /** Persistent profile id (rewards); null for bots and offline play. */
  playerId: string | null;
  name: string;
  isBot: boolean;
  bot: BotConfig | null;
  loadout: Loadout;
}

export interface MatchSetup {
  matchId: string;
  mode: GameMode;
  arenaId: string;
  seed: number;
  players: MatchPlayer[];
  hostSessionId: string;
  online: boolean;
}

export type Phase = 'waiting' | 'intro' | 'planning' | 'locking' | 'resolution' | 'ended';
export type ElimReason = 'head' | 'torso' | 'ringout';

export interface PublicPlayerState {
  slot: number;
  score: number;
  alive: boolean;
  elimReason: ElimReason | null;
  connected: boolean;
  botControlled: boolean;
}

export type ResultReason = 'last-standing' | 'simultaneous' | 'round-limit';

export interface MatchResult {
  /** Winning slot, or null on a draw. */
  winner: number | null;
  draw: boolean;
  reason: ResultReason;
  scores: number[];
  rounds: number;
  durationMs: number;
}

/** Host-authoritative match state broadcast to every peer. Never contains planning data. */
export interface PublicMatchState {
  /** Monotonic; clients drop states with a lower seq (per epoch). */
  seq: number;
  /** Host epoch; increases on host migration. */
  epoch: number;
  round: number;
  phase: Phase;
  phaseRemainingMs: number;
  phaseDurationMs: number;
  players: PublicPlayerState[];
  skipVotes: number;
  skipNeeded: number;
  result: MatchResult | null;
}

/**
 * The finalized move a player locks in. Only ever sent when the planning phase ends.
 * pose: 15 joints x 3 euler components (hinges use the first component).
 * heading: absolute world yaw in radians the character turns to face.
 * hip: <0 crouch preview (legs carry the real bend), >0 jump power (0..PLAN_LIMITS.hipMax).
 * move: world-space XZ lunge displacement (length <= PLAN_LIMITS.maxMove).
 */
export interface PlannedAction {
  pose: number[];
  heading: number;
  hip: number;
  move: [number, number];
}
