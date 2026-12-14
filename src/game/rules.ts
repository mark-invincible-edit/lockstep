// Pure match-outcome rules (no physics), shared by the host and unit-testable.

import { RULES } from '../shared/constants';
import type { MatchResult, ResultReason } from '../shared/types';

export interface OutcomePlayer {
  slot: number;
  alive: boolean;
  score: number;
  /** Physics step of elimination, or -1. */
  elimStep: number;
}

/** Highest score wins; a tie between the best is a draw (never an arbitrary winner). */
export function bestByScore(candidates: OutcomePlayer[]): { winner: number | null; draw: boolean } {
  if (candidates.length === 0) return { winner: null, draw: true };
  const best = Math.max(...candidates.map((p) => p.score));
  const top = candidates.filter((p) => p.score === best);
  return top.length === 1 ? { winner: top[0]!.slot, draw: false } : { winner: null, draw: true };
}

/**
 * Decides the match once it is over.
 * - one fighter left: they win
 * - nobody left: the fighters eliminated within the simultaneous window of the final
 *   elimination are compared by score; tie = draw
 * - round limit reached with several alive: compare the living by score; tie = draw
 */
export function decideOutcome(
  players: OutcomePlayer[],
  rounds: number,
  durationMs: number,
  windowSteps: number = RULES.simultaneousElimWindowSteps,
): MatchResult {
  const alive = players.filter((p) => p.alive);
  const scores = players.map((p) => p.score);
  let reason: ResultReason;
  let decision: { winner: number | null; draw: boolean };

  if (alive.length === 1) {
    reason = 'last-standing';
    decision = { winner: alive[0]!.slot, draw: false };
  } else if (alive.length === 0) {
    reason = 'simultaneous';
    const last = Math.max(...players.map((p) => p.elimStep));
    const group = players.filter((p) => p.elimStep >= 0 && p.elimStep >= last - windowSteps);
    decision = bestByScore(group);
  } else {
    reason = 'round-limit';
    decision = bestByScore(alive);
  }
  return { winner: decision.winner, draw: decision.draw, reason, scores, rounds, durationMs };
}
