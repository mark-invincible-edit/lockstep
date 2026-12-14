// Matchmaker Durable Object (one instance per game mode). It hands out the room
// that is currently forming for that mode, so players who search at about the same
// time land in the same MatchRoom. Rooms lock themselves (full, or 5 s after the
// first player joins, then bots fill); late arrivals are sent to a fresh room.

import { MODE_CAPACITY, TIMING } from '../../src/shared/constants';
import { randomId } from '../../src/shared/rng';
import type { GameMode } from '../../src/shared/types';
import type { Env } from './env';
import { json } from './http';

interface Forming {
  roomId: string;
  assigned: number;
  createdAt: number;
}

export class Matchmaker implements DurableObject {
  private forming: Forming | null = null;

  constructor(private readonly state: DurableObjectState, private readonly env: Env) {
    void this.state;
    void this.env;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const mode = (url.searchParams.get('mode') === 'ffa' ? 'ffa' : 'duel') as GameMode;
    const avoid = url.searchParams.get('avoid');
    const capacity = MODE_CAPACITY[mode];
    const now = Date.now();

    const f = this.forming;
    // Stop handing out a room shortly before its bot-fill deadline, when it is full,
    // or when the client just bounced off it.
    const usable = f && f.assigned < capacity && now - f.createdAt < TIMING.botFillWaitMs - 800 && f.roomId !== avoid;
    if (!usable) {
      this.forming = { roomId: `${mode}-${randomId(12)}`, assigned: 0, createdAt: now };
    }
    this.forming!.assigned++;
    return json({ roomId: this.forming!.roomId, mode });
  }
}
