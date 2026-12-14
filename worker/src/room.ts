// MatchRoom Durable Object: one per match. Responsibilities:
//  - lobby membership, connection/disconnection tracking (with a reconnect grace)
//  - the 5 second bot-fill timer, then locking the room into a MatchSetup
//  - electing the peer host and re-electing on host loss (host migration)
//  - relaying WebRTC signaling between peers
//  - collecting result reports from every human and paying validated rewards
//
// It never sees gameplay traffic (poses, physics); that flows peer-to-peer.

import { arenasForMode } from '../../src/arenas/arenas';
import { makeBots } from '../../src/shared/botFill';
import { MODE_CAPACITY, REWARDS, TIMING } from '../../src/shared/constants';
import { safeParse, type LobbyPlayer, type RoomClientMsg, type RoomServerMsg, type RoomStatus } from '../../src/shared/protocol';
import { mulberry32, pick, randomId } from '../../src/shared/rng';
import type { GameMode, Loadout, MatchPlayer, MatchResult, MatchSetup } from '../../src/shared/types';
import { grantReward, loadProfile, playerIdForToken, recordMatch, rewardFor, validatedLoadout } from './db';
import type { Env } from './env';

interface Member {
  sessionId: string;
  playerId: string;
  name: string;
  loadout: Loadout;
  ws: WebSocket | null;
  connected: boolean;
  ready: boolean;
  joinedAt: number;
  left: boolean;
  graceTimer: ReturnType<typeof setTimeout> | null;
  report: MatchResult | null;
}

export class MatchRoom implements DurableObject {
  private roomId = '';
  private mode: GameMode = 'duel';
  private capacity = 2;
  private status: RoomStatus = 'waiting';
  private readonly members = new Map<string, Member>();
  private firstJoinAt: number | null = null;
  private setup: MatchSetup | null = null;
  private hostSessionId = '';
  private epoch = 0;
  private lockedAt = 0;
  private rewardsDone = false;
  private resolving = false;
  private reportTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly state: DurableObjectState, private readonly env: Env) {}

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected WebSocket', { status: 426 });
    const url = new URL(req.url);
    const m = url.pathname.match(/\/api\/room\/([^/]+)\/ws$/);
    if (!m) return new Response('Bad room path', { status: 400 });
    if (!this.roomId) {
      this.roomId = decodeURIComponent(m[1]!);
      this.mode = this.roomId.startsWith('ffa-') ? 'ffa' : 'duel';
      this.capacity = MODE_CAPACITY[this.mode];
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();
    this.handleSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  // ------------------------------------------------------------------ sockets

  private handleSocket(ws: WebSocket) {
    let sessionId: string | null = null;
    // Messages that arrive while the hello is still being verified are chained
    // behind it, so nothing a client sends right after hello is dropped.
    let joined: Promise<string | null> | null = null;
    ws.addEventListener('message', (ev) => {
      const msg = safeParse<RoomClientMsg>(typeof ev.data === 'string' ? ev.data : '');
      if (!msg) return;
      if (!joined) {
        if (msg.t !== 'hello') return;
        joined = this.onHello(ws, msg.sessionId, msg.token).then((ok) => {
          if (ok) sessionId = msg.sessionId;
          return ok ? msg.sessionId : null;
        });
        return;
      }
      void joined.then((id) => {
        if (id) void this.onMessage(id, msg);
      });
    });
    const closed = () => {
      if (sessionId) this.onSocketClosed(sessionId, ws);
    };
    ws.addEventListener('close', closed);
    ws.addEventListener('error', closed);
  }

  private send(ws: WebSocket | null, msg: RoomServerMsg) {
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* socket already gone */
    }
  }

  private sendTo(sessionId: string, msg: RoomServerMsg) {
    const m = this.members.get(sessionId);
    if (m?.connected) this.send(m.ws, msg);
  }

  private broadcast(msg: RoomServerMsg) {
    for (const m of this.members.values()) if (m.connected) this.send(m.ws, msg);
  }

  private lobbyPlayers(): LobbyPlayer[] {
    return [...this.members.values()]
      .filter((m) => !m.left)
      .sort((a, b) => a.joinedAt - b.joinedAt)
      .map((m) => ({ sessionId: m.sessionId, name: m.name, loadout: m.loadout, connected: m.connected, ready: m.ready }));
  }

  private fillInMs(): number | null {
    if (this.status !== 'waiting' || this.firstJoinAt === null) return null;
    return Math.max(0, this.firstJoinAt + TIMING.botFillWaitMs - Date.now());
  }

  private broadcastLobby() {
    this.broadcast({ t: 'lobby', status: this.status, fillInMs: this.fillInMs(), players: this.lobbyPlayers() });
  }

  private activeMembers(): Member[] {
    return [...this.members.values()].filter((m) => !m.left);
  }

  private async onHello(ws: WebSocket, sessionId: unknown, token: unknown): Promise<boolean> {
    if (typeof sessionId !== 'string' || sessionId.length < 8 || sessionId.length > 64) {
      this.send(ws, { t: 'error', code: 'bad_hello', message: 'Invalid session' });
      ws.close(1008, 'bad hello');
      return false;
    }
    const existing = this.members.get(sessionId);
    if (existing && !existing.left) {
      // Reconnect within the grace period (or after): re-attach.
      if (existing.graceTimer) clearTimeout(existing.graceTimer);
      existing.graceTimer = null;
      if (existing.ws && existing.ws !== ws) {
        try { existing.ws.close(1000, 'replaced'); } catch { /* ignore */ }
      }
      existing.ws = ws;
      const wasConnected = existing.connected;
      existing.connected = true;
      this.sendWelcome(existing);
      if (this.setup) {
        this.send(ws, { t: 'setup', setup: this.setup, epoch: this.epoch });
        this.send(ws, { t: 'host', hostSessionId: this.hostSessionId, epoch: this.epoch });
      }
      if (!wasConnected) this.broadcast({ t: 'peer', sessionId, connected: true });
      this.broadcastLobby();
      return true;
    }

    if (this.status !== 'waiting' || this.activeMembers().length >= this.capacity) {
      this.send(ws, { t: 'error', code: 'room_locked', message: 'This room already started' });
      ws.close(1000, 'locked');
      return false;
    }

    const playerId = await playerIdForToken(this.env.DB, typeof token === 'string' ? token : null);
    const profile = playerId ? await loadProfile(this.env.DB, playerId) : null;
    if (!profile) {
      this.send(ws, { t: 'error', code: 'unauthorized', message: 'Create a profile before playing online' });
      ws.close(1008, 'unauthorized');
      return false;
    }
    // Re-check after the awaits: the room may have locked meanwhile.
    if (this.status !== 'waiting' || this.activeMembers().length >= this.capacity) {
      this.send(ws, { t: 'error', code: 'room_locked', message: 'This room already started' });
      ws.close(1000, 'locked');
      return false;
    }

    const member: Member = {
      sessionId,
      playerId: profile.id,
      name: profile.name,
      loadout: validatedLoadout(profile), // only items the player really owns
      ws,
      connected: true,
      ready: false,
      joinedAt: Date.now(),
      left: false,
      graceTimer: null,
      report: null,
    };
    this.members.set(sessionId, member);
    if (this.firstJoinAt === null) {
      this.firstJoinAt = Date.now();
      await this.state.storage.setAlarm(this.firstJoinAt + TIMING.botFillWaitMs);
    }
    this.sendWelcome(member);
    this.broadcastLobby();
    if (this.activeMembers().filter((m) => m.connected).length >= this.capacity) this.lock();
    return true;
  }

  private sendWelcome(m: Member) {
    this.send(m.ws, {
      t: 'welcome',
      roomId: this.roomId,
      mode: this.mode,
      you: m.sessionId,
      capacity: this.capacity,
      status: this.status,
      fillInMs: this.fillInMs(),
      players: this.lobbyPlayers(),
    });
  }

  private async onMessage(sessionId: string, msg: RoomClientMsg) {
    const me = this.members.get(sessionId);
    if (!me) return;
    switch (msg.t) {
      case 'signal': {
        if (typeof msg.to !== 'string' || !this.members.has(msg.to)) return;
        this.sendTo(msg.to, { t: 'signal', from: sessionId, data: msg.data });
        break;
      }
      case 'ready':
        me.ready = true;
        this.broadcastLobby();
        break;
      case 'started':
        break;
      case 'report':
        if (this.setup && msg.matchId === this.setup.matchId) {
          me.report = msg.result;
          if (!this.reportTimer) this.reportTimer = setTimeout(() => void this.resolveReports(true), 8000);
          await this.resolveReports(false);
        }
        break;
      case 'hostUnreachable': {
        const host = this.members.get(this.hostSessionId);
        if (msg.epoch === this.epoch && (!host || !host.connected)) this.migrateHost();
        break;
      }
      case 'leave':
        this.markGone(me);
        break;
      case 'ping':
        this.send(me.ws, { t: 'pong' });
        break;
      case 'hello':
        break;
    }
  }

  private onSocketClosed(sessionId: string, ws: WebSocket) {
    const m = this.members.get(sessionId);
    if (!m || m.ws !== ws || m.left) return;
    m.ws = null;
    if (m.graceTimer) clearTimeout(m.graceTimer);
    // Short grace for reconnects; lobby rooms drop people faster.
    const grace = this.status === 'waiting' ? 1500 : TIMING.reconnectGraceMs;
    m.graceTimer = setTimeout(() => {
      m.graceTimer = null;
      if (!m.ws) this.markGone(m);
    }, grace);
  }

  /** A member is gone (left, or did not reconnect in time). */
  private markGone(m: Member) {
    if (m.left) return;
    m.connected = false;
    m.ready = false;
    if (m.ws) {
      try { m.ws.close(1000, 'bye'); } catch { /* ignore */ }
      m.ws = null;
    }
    if (this.status === 'waiting') {
      m.left = true;
      this.members.delete(m.sessionId);
      if (this.activeMembers().length === 0) {
        // Never start an empty match: reset the bot-fill timer.
        this.firstJoinAt = null;
        void this.state.storage.deleteAlarm();
      }
      this.broadcastLobby();
      return;
    }
    this.broadcast({ t: 'peer', sessionId: m.sessionId, connected: false });
    this.broadcastLobby();
    if (m.sessionId === this.hostSessionId && this.status === 'locked') this.migrateHost();
    void this.resolveReports(false);
  }

  // ------------------------------------------------------------------ lobby -> match

  async alarm() {
    if (this.status !== 'waiting') return;
    const humans = this.activeMembers().filter((m) => m.connected);
    if (humans.length === 0) {
      this.firstJoinAt = null;
      return;
    }
    this.lock();
  }

  private lock() {
    if (this.status !== 'waiting') return;
    const humans = this.activeMembers().filter((m) => m.connected).sort((a, b) => a.joinedAt - b.joinedAt).slice(0, this.capacity);
    if (humans.length === 0) return;
    this.status = 'locked';
    this.lockedAt = Date.now();
    void this.state.storage.deleteAlarm();

    const seed = (Math.random() * 2 ** 31) | 0;
    const rng = mulberry32(seed);
    const players: MatchPlayer[] = humans.map((m, slot) => ({
      slot,
      sessionId: m.sessionId,
      playerId: m.playerId,
      name: m.name,
      isBot: false,
      bot: null,
      loadout: m.loadout,
    }));
    players.push(...makeBots(rng, players.length, this.capacity - players.length, players.map((p) => p.name)));

    this.hostSessionId = humans[0]!.sessionId;
    this.epoch = 1;
    this.setup = {
      matchId: `${this.roomId}-${randomId(6)}`,
      mode: this.mode,
      arenaId: pick(rng, arenasForMode(this.mode)).id,
      seed,
      players,
      hostSessionId: this.hostSessionId,
      online: true,
    };
    // Members that never made it into the slots are told the room is locked.
    for (const m of this.activeMembers()) {
      if (!players.some((p) => p.sessionId === m.sessionId)) {
        this.send(m.ws, { t: 'error', code: 'room_locked', message: 'This room already started' });
        m.left = true;
      }
    }
    this.broadcast({ t: 'setup', setup: this.setup, epoch: this.epoch });
    this.broadcastLobby();
  }

  /** Elects the next connected human (by slot order) as host. */
  private migrateHost() {
    if (!this.setup) return;
    const next = this.setup.players
      .filter((p) => !p.isBot && p.sessionId && p.sessionId !== this.hostSessionId)
      .map((p) => this.members.get(p.sessionId!))
      .find((m): m is Member => !!m && m.connected && !m.left);
    if (!next) return; // nobody left to host; the match simply ends for everyone
    this.epoch++;
    this.hostSessionId = next.sessionId;
    this.broadcast({ t: 'host', hostSessionId: next.sessionId, epoch: this.epoch });
  }

  // ------------------------------------------------------------------ results & rewards

  /**
   * Rewards need agreement: every connected human reports the result their client
   * observed; the most common report wins (ties favour the host's view). With
   * several humans a single dishonest client cannot rewrite the outcome. With one
   * human vs bots the room has to trust that client - an accepted limitation of a
   * casual peer-hosted design, bounded by per-match idempotency and a minimum duration.
   */
  private async resolveReports(deadline: boolean) {
    if (!this.setup || this.rewardsDone || this.resolving) return;
    const humans = this.setup.players.filter((p) => !p.isBot && p.sessionId).map((p) => this.members.get(p.sessionId!)).filter((m): m is Member => !!m);
    const reporters = humans.filter((m) => m.report);
    if (reporters.length === 0) return;
    const waiting = humans.filter((m) => m.connected && !m.report);
    if (waiting.length > 0 && !deadline) return;

    this.resolving = true;
    try {
      const groups = new Map<string, { result: MatchResult; votes: number; host: boolean }>();
      for (const m of reporters) {
        const r = m.report!;
        const key = JSON.stringify({ w: r.winner, d: r.draw, s: r.scores });
        const g = groups.get(key) ?? { result: r, votes: 0, host: false };
        g.votes++;
        g.host ||= m.sessionId === this.hostSessionId;
        groups.set(key, g);
      }
      const best = [...groups.values()].sort((a, b) => b.votes - a.votes || Number(b.host) - Number(a.host))[0]!;
      const result = best.result;
      const valid = this.validResult(result);
      this.rewardsDone = true;
      if (this.reportTimer) clearTimeout(this.reportTimer);

      if (!valid.ok) {
        for (const m of humans) this.sendTo(m.sessionId, { t: 'rewards', matchId: this.setup.matchId, coins: 0, won: false, profile: null, note: valid.reason });
        return;
      }
      await recordMatch(this.env.DB, this.setup.matchId, this.mode, this.lockedAt, result);
      for (const p of this.setup.players) {
        if (p.isBot || !p.playerId || !p.sessionId) continue;
        const m = this.members.get(p.sessionId);
        const { coins, won } = rewardFor(result, p.slot, this.mode);
        const granted = await grantReward(this.env.DB, this.setup.matchId, p.playerId, coins, won);
        const profile = await loadProfile(this.env.DB, p.playerId);
        if (m) this.sendTo(m.sessionId, { t: 'rewards', matchId: this.setup.matchId, coins: granted ? coins : 0, won, profile, note: granted ? undefined : 'Already rewarded' });
      }
      this.status = 'finished';
    } finally {
      this.resolving = false;
    }
  }

  private validResult(r: MatchResult): { ok: true } | { ok: false; reason: string } {
    const n = this.setup!.players.length;
    if (!r || !Array.isArray(r.scores) || r.scores.length !== n) return { ok: false, reason: 'Invalid result' };
    if (r.scores.some((s) => typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s > 100_000)) return { ok: false, reason: 'Invalid scores' };
    if (r.winner !== null && (typeof r.winner !== 'number' || r.winner < 0 || r.winner >= n)) return { ok: false, reason: 'Invalid winner' };
    if (Date.now() - this.lockedAt < REWARDS.minMatchMs) return { ok: false, reason: 'Match too short for rewards' };
    return { ok: true };
  }
}
