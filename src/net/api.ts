// REST client for the Cloudflare Worker. Only an opaque bearer token is stored in
// the browser; coins and inventory live server-side and every change is validated
// by the backend.

import type { GameMode, ItemKind, PlayerProfile } from '../shared/types';

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

interface StoredAuth {
  playerId: string;
  token: string;
}

/**
 * Credentials live in localStorage. Add `?profile=2` (any label) to the URL to use
 * a separate identity, e.g. to test multiplayer with several tabs of one browser.
 */
export class AuthStore {
  private readonly key: string;

  constructor() {
    const label = new URLSearchParams(location.search).get('profile');
    this.key = `lockstep.auth${label ? `.${label.replace(/[^a-z0-9_-]/gi, '').slice(0, 24)}` : ''}`;
  }

  get(): StoredAuth | null {
    try {
      const raw = localStorage.getItem(this.key);
      if (!raw) return null;
      const v = JSON.parse(raw) as StoredAuth;
      return typeof v.token === 'string' && typeof v.playerId === 'string' ? v : null;
    } catch {
      return null;
    }
  }

  set(a: StoredAuth) {
    localStorage.setItem(this.key, JSON.stringify(a));
  }

  clear() {
    localStorage.removeItem(this.key);
  }
}

export class Api {
  constructor(readonly auth: AuthStore, private readonly base = '/api') {}

  get token(): string | null {
    return this.auth.get()?.token ?? null;
  }

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    const tok = this.token;
    if (tok) headers.authorization = `Bearer ${tok}`;
    let res: Response;
    try {
      res = await fetch(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (err) {
      throw new ApiError(0, 'network', 'Cannot reach the game server');
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const e = (data ?? {}) as { error?: string; message?: string };
      throw new ApiError(res.status, e.error ?? 'error', e.message ?? `Request failed (${res.status})`);
    }
    if (data === null) throw new ApiError(res.status, 'bad_response', 'Unexpected server response');
    return data as T;
  }

  async health(): Promise<boolean> {
    try {
      const r = await this.req<{ ok: boolean }>('GET', '/health');
      return !!r.ok;
    } catch {
      return false;
    }
  }

  async createProfile(name: string): Promise<PlayerProfile> {
    const r = await this.req<{ token: string; profile: PlayerProfile }>('POST', '/profile', { name });
    this.auth.set({ playerId: r.profile.id, token: r.token });
    return r.profile;
  }

  getProfile(): Promise<PlayerProfile> {
    return this.req<{ profile: PlayerProfile }>('GET', '/profile').then((r) => r.profile);
  }

  rename(name: string): Promise<PlayerProfile> {
    return this.req<{ profile: PlayerProfile }>('PATCH', '/profile', { name }).then((r) => r.profile);
  }

  buy(itemId: string): Promise<PlayerProfile> {
    return this.req<{ profile: PlayerProfile }>('POST', '/shop/buy', { itemId }).then((r) => r.profile);
  }

  equip(kind: ItemKind, itemId: string | null): Promise<PlayerProfile> {
    return this.req<{ profile: PlayerProfile }>('POST', '/profile/equip', { kind, itemId }).then((r) => r.profile);
  }

  matchmake(mode: GameMode, avoid?: string): Promise<{ roomId: string }> {
    return this.req<{ roomId: string }>('POST', '/matchmake', { mode, avoid });
  }

  async ice(): Promise<RTCIceServer[]> {
    try {
      const r = await this.req<{ iceServers: RTCIceServer[] }>('GET', '/ice');
      return r.iceServers;
    } catch {
      return [{ urls: 'stun:stun.l.google.com:19302' }];
    }
  }

  roomSocketUrl(roomId: string): string {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}${this.base}/room/${encodeURIComponent(roomId)}/ws`;
  }
}
