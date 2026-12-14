// Offline practice against bots. Uses exactly the same host worker, physics, bots
// and client as online play - only the transport is a local loopback. No rewards:
// coins are only granted for server-verified online matches.

import { arenasForMode } from '../arenas/arenas';
import { HostBridge } from '../game/host/HostBridge';
import { MatchClient } from '../game/client/MatchClient';
import { makeBots } from '../shared/botFill';
import { MODE_CAPACITY } from '../shared/constants';
import { mulberry32, pick, randomId } from '../shared/rng';
import type { GameMode, Loadout, MatchResult, MatchSetup } from '../shared/types';
import type { SessionDeps } from './OnlineSession';

export interface PracticeEvents {
  started(client: MatchClient): void;
  ended(result: MatchResult, setup: MatchSetup, mySlot: number): void;
  leave(): void;
}

export class PracticeSession {
  readonly sessionId = randomId(16);
  readonly setup: MatchSetup;
  private readonly bridge: HostBridge;
  private client: MatchClient | null = null;
  private notified = false;

  constructor(deps: Omit<SessionDeps, 'api'>, mode: GameMode, name: string, loadout: Loadout, events: PracticeEvents) {
    const seed = (Math.random() * 2 ** 31) | 0;
    const rng = mulberry32(seed);
    const capacity = MODE_CAPACITY[mode];
    this.setup = {
      matchId: `practice-${randomId(10)}`,
      mode,
      arenaId: pick(rng, arenasForMode(mode)).id,
      seed,
      hostSessionId: this.sessionId,
      online: false,
      players: [
        { slot: 0, sessionId: this.sessionId, playerId: null, name, isBot: false, bot: null, loadout },
        ...makeBots(rng, 1, capacity - 1, [name]),
      ],
    };
    this.bridge = new HostBridge(this.setup, this.sessionId, null, { remoteSend: () => undefined });
    this.client = new MatchClient(deps, this.bridge.localLink, this.sessionId, {
      ended: (r, s, slot) => events.ended(r, s, slot),
      leave: () => events.leave(),
      phase: (p) => {
        if (!this.notified && p !== 'waiting' && this.client) {
          this.notified = true;
          events.started(this.client);
        }
      },
    });
  }

  dispose() {
    this.client?.dispose();
    this.client = null;
    this.bridge.dispose();
  }
}
