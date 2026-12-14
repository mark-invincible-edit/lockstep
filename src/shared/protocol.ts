// Wire protocol.
//
// 1) Room signaling (browser <-> Cloudflare MatchRoom Durable Object, WebSocket JSON):
//    lobby status, match setup, WebRTC offer/answer/ICE relay, host election and
//    match result reports for reward validation.
// 2) Peer protocol (client <-> peer host, WebRTC DataChannels):
//    "ctrl" channel  - reliable+ordered JSON messages (HostMsg / ClientMsg) and keyframe snapshots
//    "snap" channel  - unordered, no retransmits, binary physics snapshots (see game/snapshot.ts)

import type {
  ElimReason,
  GameMode,
  Loadout,
  MatchResult,
  MatchSetup,
  PlannedAction,
  PlayerProfile,
  PublicMatchState,
} from './types';

// ------------------------------------------------------------------ signaling

export type RoomStatus = 'waiting' | 'locked' | 'finished';

export interface LobbyPlayer {
  sessionId: string;
  name: string;
  loadout: Loadout;
  connected: boolean;
  ready: boolean;
}

export interface IceCandidateData {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
  usernameFragment?: string | null;
}

export type SignalData =
  | { kind: 'offer' | 'answer'; sdp: string; epoch: number; linkId: string }
  | { kind: 'ice'; candidate: IceCandidateData; epoch: number; linkId: string };

export type RoomClientMsg =
  | { t: 'hello'; sessionId: string; token: string }
  | { t: 'signal'; to: string; data: SignalData }
  /** Peer link to the host is up (lobby ready indicator). */
  | { t: 'ready' }
  /** Sent by the host once the match leaves the lobby. */
  | { t: 'started' }
  /** Every human reports the result it observed; the room cross-checks before paying out. */
  | { t: 'report'; matchId: string; result: MatchResult }
  /** A client lost its link to the host and asks the room to re-elect if the host is gone. */
  | { t: 'hostUnreachable'; epoch: number }
  | { t: 'leave' }
  | { t: 'ping' };

export type RoomServerMsg =
  | {
      t: 'welcome';
      roomId: string;
      mode: GameMode;
      you: string;
      capacity: number;
      status: RoomStatus;
      fillInMs: number | null;
      players: LobbyPlayer[];
    }
  | { t: 'lobby'; status: RoomStatus; fillInMs: number | null; players: LobbyPlayer[] }
  | { t: 'setup'; setup: MatchSetup; epoch: number }
  | { t: 'signal'; from: string; data: SignalData }
  | { t: 'host'; hostSessionId: string; epoch: number }
  | { t: 'peer'; sessionId: string; connected: boolean }
  | { t: 'rewards'; matchId: string; coins: number; won: boolean; profile: PlayerProfile | null; note?: string }
  | { t: 'error'; code: string; message: string }
  | { t: 'pong' };

// ------------------------------------------------------------------ peer protocol

export interface HitEvent {
  attacker: number;
  victim: number;
  kind: 'punch' | 'kick';
  points: number;
  head: boolean;
  /** 1..2.5 strength factor, drives effect size and sound. */
  power: number;
  pos: [number, number, number];
}

export type HostMsg =
  | { t: 'welcome'; epoch: number; slot: number; setup: MatchSetup; state: PublicMatchState }
  | { t: 'state'; state: PublicMatchState }
  | { t: 'lock'; round: number; epoch: number }
  | { t: 'skip'; round: number; votes: number; needed: number }
  | { t: 'hit'; hit: HitEvent }
  | { t: 'bump'; pos: [number, number, number]; power: number }
  | { t: 'elim'; slot: number; reason: ElimReason; by: number | null }
  | { t: 'end'; result: MatchResult }
  | { t: 'pong'; c: number; h: number };

export type ClientMsg =
  | { t: 'hello'; sessionId: string; epoch: number }
  | { t: 'action'; round: number; action: PlannedAction }
  | { t: 'vote'; round: number; on: boolean }
  | { t: 'ping'; c: number };

export function safeParse<T>(raw: unknown): T | null {
  if (typeof raw !== 'string') return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === 'object' && typeof (v as { t?: unknown }).t === 'string' ? (v as T) : null;
  } catch {
    return null;
  }
}
