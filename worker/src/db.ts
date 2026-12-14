// D1 data access: profiles, inventory, purchases, equipment and match rewards.
// All coin changes happen here, server-side, inside single D1 batches (transactions).

import { CATALOG, getItem, isFreeItem, KIND_TO_SLOT, NULLABLE_KINDS } from '../../src/shared/catalog';
import { REWARDS } from '../../src/shared/constants';
import { randomId } from '../../src/shared/rng';
import { DEFAULT_LOADOUT, type ItemKind, type Loadout, type MatchResult, type PlayerProfile } from '../../src/shared/types';
import { HttpError } from './http';

interface PlayerRow {
  id: string;
  name: string;
  coins: number;
  loadout: string;
  matches: number;
  wins: number;
}

export async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function cleanName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  const name = s.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 16);
  return name.length >= 2 ? name : `Fighter${Math.floor(Math.random() * 9000 + 1000)}`;
}

function parseLoadout(raw: string): Loadout {
  try {
    const v = JSON.parse(raw) as Partial<Loadout>;
    return {
      style: typeof v.style === 'string' ? v.style : DEFAULT_LOADOUT.style,
      face: typeof v.face === 'string' ? v.face : DEFAULT_LOADOUT.face,
      hat: typeof v.hat === 'string' ? v.hat : null,
      colors: typeof v.colors === 'string' ? v.colors : null,
    };
  } catch {
    return { ...DEFAULT_LOADOUT };
  }
}

async function ownedItems(db: D1Database, playerId: string): Promise<string[]> {
  const rows = await db.prepare('SELECT item_id FROM inventory WHERE player_id = ?').bind(playerId).all<{ item_id: string }>();
  const owned = new Set(rows.results.map((r) => r.item_id));
  for (const it of CATALOG) if (it.price === 0) owned.add(it.id);
  return [...owned];
}

export async function loadProfile(db: D1Database, playerId: string): Promise<PlayerProfile | null> {
  const row = await db.prepare('SELECT id, name, coins, loadout, matches, wins FROM players WHERE id = ?').bind(playerId).first<PlayerRow>();
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    coins: row.coins,
    loadout: parseLoadout(row.loadout),
    owned: await ownedItems(db, row.id),
    stats: { matches: row.matches, wins: row.wins },
  };
}

export async function playerIdForToken(db: D1Database, token: string | null): Promise<string | null> {
  if (!token) return null;
  const hash = await sha256Hex(token);
  const row = await db.prepare('SELECT id FROM players WHERE token_hash = ?').bind(hash).first<{ id: string }>();
  return row?.id ?? null;
}

export async function requirePlayer(db: D1Database, token: string | null): Promise<string> {
  const id = await playerIdForToken(db, token);
  if (!id) throw new HttpError(401, 'unauthorized', 'Unknown or missing player token');
  return id;
}

export async function createProfile(db: D1Database, rawName: unknown): Promise<{ token: string; profile: PlayerProfile }> {
  const id = `p_${randomId(14)}`;
  const token = randomId(40);
  const now = Date.now();
  await db
    .prepare('INSERT INTO players (id, token_hash, name, coins, loadout, matches, wins, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)')
    .bind(id, await sha256Hex(token), cleanName(rawName), REWARDS.startingCoins, JSON.stringify(DEFAULT_LOADOUT), now, now)
    .run();
  const profile = await loadProfile(db, id);
  if (!profile) throw new HttpError(500, 'internal', 'Profile creation failed');
  return { token, profile };
}

export async function renameProfile(db: D1Database, playerId: string, rawName: unknown): Promise<PlayerProfile> {
  await db.prepare('UPDATE players SET name = ?, updated_at = ? WHERE id = ?').bind(cleanName(rawName), Date.now(), playerId).run();
  return (await loadProfile(db, playerId))!;
}

/** Atomic purchase: debit only if affordable and not already owned, then grant. */
export async function buyItem(db: D1Database, playerId: string, itemId: unknown): Promise<PlayerProfile> {
  const item = typeof itemId === 'string' ? getItem(itemId) : undefined;
  if (!item) throw new HttpError(404, 'unknown_item', 'That item does not exist');
  if (item.price === 0) throw new HttpError(400, 'free_item', 'That item is free and already yours');
  const now = Date.now();
  const [debit] = await db.batch([
    db.prepare(
      `UPDATE players SET coins = coins - ?1, updated_at = ?2
       WHERE id = ?3 AND coins >= ?1
       AND NOT EXISTS (SELECT 1 FROM inventory WHERE player_id = ?3 AND item_id = ?4)`,
    ).bind(item.price, now, playerId, item.id),
    db.prepare('INSERT OR IGNORE INTO inventory (player_id, item_id, acquired_at) SELECT ?1, ?2, ?3 WHERE changes() = 1')
      .bind(playerId, item.id, now),
  ]);
  if (!debit || (debit.meta.changes ?? 0) !== 1) {
    const owned = await db.prepare('SELECT 1 AS x FROM inventory WHERE player_id = ? AND item_id = ?').bind(playerId, item.id).first();
    if (owned) throw new HttpError(409, 'owned', 'You already own this item');
    throw new HttpError(402, 'insufficient_coins', 'Not enough coins');
  }
  return (await loadProfile(db, playerId))!;
}

/** Equip an owned (or free) item, or unequip a hat / color scheme. */
export async function equipItem(db: D1Database, playerId: string, kind: unknown, itemId: unknown): Promise<PlayerProfile> {
  const k = kind as ItemKind;
  if (!['style', 'face', 'hat', 'colors'].includes(k)) throw new HttpError(400, 'bad_kind', 'Unknown item slot');
  const profile = await loadProfile(db, playerId);
  if (!profile) throw new HttpError(404, 'no_profile', 'Profile not found');
  const slot = KIND_TO_SLOT[k];
  const loadout: Loadout = { ...profile.loadout };
  if (itemId === null) {
    if (!NULLABLE_KINDS.includes(k)) throw new HttpError(400, 'required_slot', 'This slot cannot be empty');
    (loadout as unknown as Record<string, string | null>)[slot] = null;
  } else {
    const item = typeof itemId === 'string' ? getItem(itemId) : undefined;
    if (!item || item.kind !== k) throw new HttpError(404, 'unknown_item', 'That item does not fit this slot');
    if (!isFreeItem(item.id) && !profile.owned.includes(item.id)) throw new HttpError(403, 'not_owned', 'You do not own this item');
    (loadout as unknown as Record<string, string | null>)[slot] = item.id;
  }
  await db.prepare('UPDATE players SET loadout = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(loadout), Date.now(), playerId).run();
  return { ...profile, loadout };
}

/** Loadout a player may actually use (drops anything not owned). */
export function validatedLoadout(profile: PlayerProfile): Loadout {
  const owned = new Set(profile.owned);
  const ok = (id: string | null, kind: ItemKind) => {
    if (!id) return false;
    const it = getItem(id);
    return !!it && it.kind === kind && (it.price === 0 || owned.has(id));
  };
  return {
    style: ok(profile.loadout.style, 'style') ? profile.loadout.style : DEFAULT_LOADOUT.style,
    face: ok(profile.loadout.face, 'face') ? profile.loadout.face : DEFAULT_LOADOUT.face,
    hat: ok(profile.loadout.hat, 'hat') ? profile.loadout.hat : null,
    colors: ok(profile.loadout.colors, 'colors') ? profile.loadout.colors : null,
  };
}

/** Coins earned by a player in a finished match (computed server-side only). */
export function rewardFor(result: MatchResult, slot: number, mode: 'duel' | 'ffa'): { coins: number; won: boolean } {
  const won = result.winner === slot && !result.draw;
  const score = result.scores[slot] ?? 0;
  let coins = REWARDS.participation + Math.min(REWARDS.scoreCoinCap, Math.floor(Math.max(0, score) / REWARDS.scorePerCoin));
  if (won) coins += mode === 'duel' ? REWARDS.winDuel : REWARDS.winFfa;
  return { coins, won };
}

/** Idempotent reward grant: the (match, player) primary key prevents double payouts. */
export async function grantReward(db: D1Database, matchId: string, playerId: string, coins: number, won: boolean): Promise<boolean> {
  const now = Date.now();
  const [ins] = await db.batch([
    db.prepare('INSERT OR IGNORE INTO match_rewards (match_id, player_id, coins, won, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(matchId, playerId, coins, won ? 1 : 0, now),
    db.prepare('UPDATE players SET coins = coins + ?1, matches = matches + 1, wins = wins + ?2, updated_at = ?3 WHERE id = ?4 AND changes() = 1')
      .bind(coins, won ? 1 : 0, now, playerId),
  ]);
  return !!ins && (ins.meta.changes ?? 0) === 1;
}

export async function recordMatch(db: D1Database, matchId: string, mode: string, startedAt: number, result: MatchResult) {
  await db
    .prepare('INSERT OR IGNORE INTO matches (id, mode, started_at, ended_at, result) VALUES (?, ?, ?, ?, ?)')
    .bind(matchId, mode, startedAt, Date.now(), JSON.stringify(result))
    .run();
}
