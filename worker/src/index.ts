// Cloudflare Worker entry: REST API for profiles / shop / matchmaking, WebSocket
// upgrade into MatchRoom Durable Objects, and static assets for the game itself.

import { CATALOG } from '../../src/shared/catalog';
import type { GameMode } from '../../src/shared/types';
import { buyItem, createProfile, equipItem, loadProfile, renameProfile, requirePlayer } from './db';
import type { Env } from './env';
import { bearer, errorResponse, HttpError, json, readJson } from './http';
import { iceServers } from './ice';

export { Matchmaker } from './matchmaker';
export { MatchRoom } from './room';

async function handleApi(req: Request, env: Env, path: string): Promise<Response> {
  const method = req.method;

  if (path === '/api/health' && method === 'GET') return json({ ok: true, time: Date.now() });

  if (path === '/api/catalog' && method === 'GET') {
    return json({ items: CATALOG }, 200, { 'cache-control': 'public, max-age=300' });
  }

  if (path === '/api/profile') {
    if (method === 'POST') {
      const body = await readJson<{ name?: unknown }>(req);
      const { token, profile } = await createProfile(env.DB, body.name);
      return json({ token, profile }, 201);
    }
    const playerId = await requirePlayer(env.DB, bearer(req));
    if (method === 'GET') {
      const profile = await loadProfile(env.DB, playerId);
      if (!profile) throw new HttpError(404, 'no_profile', 'Profile not found');
      return json({ profile });
    }
    if (method === 'PATCH') {
      const body = await readJson<{ name?: unknown }>(req);
      return json({ profile: await renameProfile(env.DB, playerId, body.name) });
    }
  }

  if (path === '/api/profile/equip' && method === 'POST') {
    const playerId = await requirePlayer(env.DB, bearer(req));
    const body = await readJson<{ kind?: unknown; itemId?: unknown }>(req);
    return json({ profile: await equipItem(env.DB, playerId, body.kind, body.itemId ?? null) });
  }

  if (path === '/api/shop/buy' && method === 'POST') {
    const playerId = await requirePlayer(env.DB, bearer(req));
    const body = await readJson<{ itemId?: unknown }>(req);
    return json({ profile: await buyItem(env.DB, playerId, body.itemId) });
  }

  if (path === '/api/matchmake' && method === 'POST') {
    await requirePlayer(env.DB, bearer(req));
    const body = await readJson<{ mode?: unknown; avoid?: unknown }>(req);
    const mode: GameMode = body.mode === 'ffa' ? 'ffa' : 'duel';
    const params = new URLSearchParams({ mode });
    if (typeof body.avoid === 'string' && body.avoid.length < 64) params.set('avoid', body.avoid);
    const stub = env.MATCHMAKER.get(env.MATCHMAKER.idFromName(mode));
    return stub.fetch(`https://matchmaker/assign?${params}`);
  }

  if (path === '/api/ice' && method === 'GET') {
    // Only signed-in players receive TURN credentials.
    await requirePlayer(env.DB, bearer(req));
    return json({ iceServers: await iceServers(env) });
  }

  const room = path.match(/^\/api\/room\/((?:duel|ffa)-[A-Za-z0-9_-]{4,40})\/ws$/);
  if (room && method === 'GET') {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new HttpError(426, 'upgrade_required', 'WebSocket upgrade required');
    // Authentication happens inside the room on the first "hello" message
    // (browsers cannot attach headers to WebSocket requests).
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room[1]!));
    return stub.fetch(req);
  }

  throw new HttpError(404, 'not_found', 'Unknown API route');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(req, env, url.pathname);
      } catch (err) {
        return errorResponse(err);
      }
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
