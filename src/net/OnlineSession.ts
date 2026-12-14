// Orchestrates one online match for this browser:
//   matchmaking (REST) -> room socket (Durable Object) -> lobby -> WebRTC star
//   topology around the elected host -> match -> result report -> rewards.
// Handles peer disconnects, link retries and host migration (the room elects the
// next human as host; that browser spawns a new host worker resumed from the last
// snapshot and everyone reconnects to it).

import type { Renderer } from '../render/Renderer';
import type { Sfx } from '../audio/Sfx';
import { HostBridge } from '../game/host/HostBridge';
import type { ResumeData } from '../game/host/MatchHost';
import { MatchClient } from '../game/client/MatchClient';
import type { ClientLink } from '../game/client/ClientLink';
import type { LobbyPlayer, RoomServerMsg, RoomStatus, SignalData } from '../shared/protocol';
import { randomId } from '../shared/rng';
import type { GameMode, MatchResult, MatchSetup, Phase, PlayerProfile } from '../shared/types';
import type { Api } from './api';
import { PeerLink, RemoteHostLink } from './PeerLink';
import { SignalingClient } from './SignalingClient';

export interface LobbyView {
  mode: GameMode;
  roomId: string;
  status: RoomStatus;
  capacity: number;
  players: LobbyPlayer[];
  /** Local ms timestamp when bots fill the room, if counting down. */
  fillAt: number | null;
  you: string;
  note: string;
}

export interface OnlineSessionEvents {
  lobby(view: LobbyView): void;
  setup(setup: MatchSetup, you: string): void;
  /** The match left its "waiting for peers" phase: switch to the game screen. */
  started(client: MatchClient): void;
  ended(result: MatchResult, setup: MatchSetup, mySlot: number): void;
  rewards(coins: number, won: boolean, profile: PlayerProfile | null, note?: string): void;
  error(message: string): void;
  /** The player pressed Leave inside the match. */
  leave(): void;
}

export interface SessionDeps {
  api: Api;
  renderer: Renderer;
  sfx: Sfx;
  uiRoot: HTMLElement;
}

export class OnlineSession {
  readonly sessionId = randomId(16);
  private signaling: SignalingClient | null = null;
  private roomId = '';
  private iceServers: RTCIceServer[] = [];
  private setup: MatchSetup | null = null;
  private hostId = '';
  private hostEpoch = 0;
  private bridge: HostBridge | null = null;
  private hostLinks = new Map<string, PeerLink>();
  private clientPeer: PeerLink | null = null;
  private client: MatchClient | null = null;
  private retries = 0;
  private roomAttempts = 0;
  private startedNotified = false;
  private reported = false;
  private disposed = false;
  private lobbyView: LobbyView;

  constructor(private readonly deps: SessionDeps, readonly mode: GameMode, private readonly events: OnlineSessionEvents) {
    this.lobbyView = { mode, roomId: '', status: 'waiting', capacity: mode === 'duel' ? 2 : 4, players: [], fillAt: null, you: this.sessionId, note: 'Finding a room…' };
  }

  async start(avoid?: string) {
    try {
      if (this.iceServers.length === 0) this.iceServers = await this.deps.api.ice();
      const { roomId } = await this.deps.api.matchmake(this.mode, avoid);
      if (this.disposed) return;
      this.roomId = roomId;
      this.lobbyView = { ...this.lobbyView, roomId, note: 'Connecting to lobby…' };
      this.events.lobby(this.lobbyView);
      const token = this.deps.api.token ?? '';
      this.signaling = new SignalingClient(this.deps.api.roomSocketUrl(roomId), { sessionId: this.sessionId, token });
      this.signaling.onMessage = (m) => this.onRoom(m);
      this.signaling.onStatus = (s) => {
        if (s === 'closed') this.events.error('Lost connection to the lobby server.');
        this.client?.setNetStatus(s === 'reconnecting' ? 'Lobby reconnecting !' : null);
      };
    } catch (err) {
      this.events.error((err as Error).message || 'Matchmaking failed');
    }
  }

  // ------------------------------------------------------------------ room messages

  private onRoom(m: RoomServerMsg) {
    if (this.disposed) return;
    switch (m.t) {
      case 'welcome':
      case 'lobby': {
        const fillAt = m.fillInMs !== null ? performance.now() + m.fillInMs : null;
        this.lobbyView = {
          ...this.lobbyView,
          status: m.status,
          players: m.players,
          fillAt,
          capacity: m.t === 'welcome' ? m.capacity : this.lobbyView.capacity,
          note: m.status === 'waiting' ? 'Waiting for players' : 'Match found',
        };
        this.events.lobby(this.lobbyView);
        break;
      }
      case 'setup': {
        if (this.setup) break;
        this.setup = m.setup;
        this.hostId = m.setup.hostSessionId;
        this.hostEpoch = m.epoch;
        this.events.setup(m.setup, this.sessionId);
        if (this.hostId === this.sessionId) this.becomeHost(null);
        else this.connectToHost();
        break;
      }
      case 'signal':
        this.onSignal(m.from, m.data);
        break;
      case 'host': {
        if (m.epoch <= this.hostEpoch || !this.setup) break;
        const departed = this.hostId;
        this.hostEpoch = m.epoch;
        this.hostId = m.hostSessionId;
        console.info('[session] host migrated to', m.hostSessionId);
        this.client?.setNetStatus('Host changed !');
        this.clientPeer?.close();
        this.clientPeer = null;
        if (m.hostSessionId === this.sessionId) {
          const resume = this.client?.resumeData() ?? null;
          this.becomeHost(resume ? { ...resume, departedSessionId: departed } : null);
        } else {
          this.retries = 0;
          this.connectToHost();
        }
        break;
      }
      case 'peer': {
        if (!m.connected) {
          this.bridge?.peerStatus(m.sessionId, false);
          const link = this.hostLinks.get(m.sessionId);
          link?.close();
          this.hostLinks.delete(m.sessionId);
        }
        break;
      }
      case 'rewards':
        this.events.rewards(m.coins, m.won, m.profile, m.note);
        break;
      case 'error': {
        if (m.code === 'room_locked' && this.roomAttempts < 3 && !this.setup) {
          this.roomAttempts++;
          this.signaling?.close();
          this.signaling = null;
          void this.start(this.roomId);
        } else this.events.error(m.message);
        break;
      }
      case 'pong':
        break;
    }
  }

  // ------------------------------------------------------------------ host side

  private becomeHost(resume: ResumeData | null) {
    const setup = this.setup!;
    this.bridge?.dispose();
    this.bridge = new HostBridge(setup, this.sessionId, resume, {
      remoteSend: (to, data, reliable) => {
        if (to === '*') for (const l of this.hostLinks.values()) l.send(data, reliable);
        else this.hostLinks.get(to)?.send(data, reliable);
      },
      started: () => this.signaling?.send({ t: 'started' }),
      error: (msg) => console.error('[host]', msg),
    });
    this.useLink(this.bridge.localLink);
    this.signaling?.send({ t: 'ready' });
  }

  private onSignal(from: string, data: SignalData) {
    if (this.bridge && this.hostId === this.sessionId) {
      // We are the host: clients offer to us.
      if (data.kind === 'offer') {
        this.hostLinks.get(from)?.close();
        const link = new PeerLink({
          role: 'answerer',
          remoteId: from,
          linkId: data.linkId,
          epoch: data.epoch,
          iceServers: this.iceServers,
          sendSignal: (d) => this.signaling?.send({ t: 'signal', to: from, data: d }),
        });
        link.onMessage = (d) => this.bridge?.fromPeer(from, d);
        link.onClose = () => {
          if (this.hostLinks.get(from) === link) {
            this.hostLinks.delete(from);
            this.bridge?.peerStatus(from, false);
          }
        };
        this.hostLinks.set(from, link);
        void link.handleSignal(data);
      } else {
        void this.hostLinks.get(from)?.handleSignal(data);
      }
      return;
    }
    if (from === this.hostId) void this.clientPeer?.handleSignal(data);
  }

  // ------------------------------------------------------------------ client side

  private connectToHost() {
    if (this.disposed || !this.setup) return;
    const hostId = this.hostId;
    const link = new PeerLink({
      role: 'offerer',
      remoteId: hostId,
      linkId: randomId(8),
      epoch: this.hostEpoch,
      iceServers: this.iceServers,
      sendSignal: (d) => this.signaling?.send({ t: 'signal', to: hostId, data: d }),
    });
    this.clientPeer = link;
    link.onOpen = () => {
      this.retries = 0;
      this.useLink(new RemoteHostLink(link));
      this.client?.setNetStatus(null);
      this.signaling?.send({ t: 'ready' });
    };
    link.onClose = () => {
      if (this.disposed || this.clientPeer !== link) return;
      this.clientPeer = null;
      this.client?.setNetStatus('Reconnecting to host !');
      this.retries++;
      if (this.retries >= 3) this.signaling?.send({ t: 'hostUnreachable', epoch: this.hostEpoch });
      setTimeout(() => {
        if (!this.disposed && this.hostId === hostId && !this.clientPeer) this.connectToHost();
      }, Math.min(4000, 600 * this.retries));
    };
    void link.start().catch((err) => {
      console.warn('[webrtc] offer failed', err);
      link.close();
    });
  }

  private useLink(link: ClientLink) {
    if (!this.client) {
      this.client = new MatchClient(this.deps, link, this.sessionId, {
        ended: (result, setup, mySlot) => this.onEnded(result, setup, mySlot),
        leave: () => this.events.leave(),
        phase: (p) => this.onPhase(p),
      });
    } else {
      this.client.attach(link, this.hostEpoch);
    }
  }

  private onPhase(p: Phase) {
    if (!this.startedNotified && p !== 'waiting' && this.client) {
      this.startedNotified = true;
      this.events.started(this.client);
    }
  }

  private onEnded(result: MatchResult, setup: MatchSetup, mySlot: number) {
    if (!this.reported) {
      this.reported = true;
      this.signaling?.send({ t: 'report', matchId: setup.matchId, result });
    }
    this.events.ended(result, setup, mySlot);
  }

  /** Leaves the match/lobby and frees everything. Rewards may still arrive briefly. */
  dispose(keepSignalingMs = 0) {
    if (this.disposed) return;
    this.disposed = true;
    this.client?.dispose();
    this.client = null;
    this.clientPeer?.close();
    for (const l of this.hostLinks.values()) l.close();
    this.hostLinks.clear();
    this.bridge?.dispose();
    this.bridge = null;
    const sig = this.signaling;
    if (keepSignalingMs > 0 && sig) {
      sig.onMessage = (m) => {
        if (m.t === 'rewards') this.events.rewards(m.coins, m.won, m.profile, m.note);
      };
      setTimeout(() => sig.close(), keepSignalingMs);
    } else sig?.close();
    this.signaling = null;
  }
}
