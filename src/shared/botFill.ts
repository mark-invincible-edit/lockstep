// Bot slot generation, shared by the matchmaking room (backend) and offline practice.

import { BOT_NAMES, itemsOfKind } from './catalog';
import { pick, type Rng } from './rng';
import type { BotDifficulty, BotPersonality, MatchPlayer } from './types';

const PERSONALITIES: BotPersonality[] = ['puncher', 'kicker', 'defender', 'wildcard'];
const DIFFICULTY_WEIGHTS: [BotDifficulty, number][] = [['easy', 0.3], ['normal', 0.5], ['hard', 0.2]];

function weighted<T>(rng: Rng, list: [T, number][]): T {
  let r = rng();
  for (const [v, w] of list) {
    if ((r -= w) <= 0) return v;
  }
  return list[list.length - 1]![0];
}

/** Bots that fit their personality's fighting style, with random cosmetics. */
const STYLE_FOR: Record<BotPersonality, string[]> = {
  puncher: ['style.boxer', 'style.brawler', 'style.balanced'],
  kicker: ['style.kickboxer', 'style.acrobat', 'style.balanced'],
  defender: ['style.wrestler', 'style.juggernaut', 'style.balanced'],
  wildcard: ['style.acrobat', 'style.brawler', 'style.balanced', 'style.kickboxer'],
};

export function makeBots(rng: Rng, firstSlot: number, count: number, takenNames: string[] = []): MatchPlayer[] {
  const faces = itemsOfKind('face').map((f) => f.id);
  const hats = itemsOfKind('hat').map((h) => h.id);
  const names = BOT_NAMES.filter((n) => !takenNames.includes(n));
  const out: MatchPlayer[] = [];
  for (let i = 0; i < count; i++) {
    const personality = pick(rng, PERSONALITIES);
    const nameIdx = Math.floor(rng() * names.length);
    const name = names.splice(nameIdx, 1)[0] ?? `Bot ${i + 1}`;
    out.push({
      slot: firstSlot + i,
      sessionId: null,
      playerId: null,
      name,
      isBot: true,
      bot: { personality, difficulty: weighted(rng, DIFFICULTY_WEIGHTS) },
      loadout: {
        style: pick(rng, STYLE_FOR[personality]),
        face: pick(rng, faces),
        hat: rng() < 0.45 ? pick(rng, hats) : null,
        colors: null,
      },
    });
  }
  return out;
}
