// One WebRTC connection between a client (offerer) and the match host (answerer),
// with two DataChannels:
//   ctrl - reliable, ordered: JSON control messages + keyframe snapshots
//   snap - unordered, no retransmits: 30 Hz physics snapshots (latest wins)
// Signaling (offer/answer/ICE) travels through the MatchRoom Durable Object.

import type { ClientMsg, SignalData } from '../shared/protocol';
import { BufferedReceiver, type ClientLink } from '../game/client/ClientLink';

export interface PeerLinkOptions {
  role: 'offerer' | 'answerer';
  remoteId: string;
  linkId: string;
  epoch: number;
  iceServers: RTCIceServer[];
  sendSignal(data: SignalData): void;
}

export class PeerLink {
  readonly pc: RTCPeerConnection;
  private ctrl: RTCDataChannel | null = null;
  private snap: RTCDataChannel | null = null;
  private pendingIce: RTCIceCandidateInit[] = [];
  private remoteSet = false;
  private opened = false;
  private closed = false;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private openTimer: ReturnType<typeof setTimeout> | null = null;

  onOpen: (() => void) | null = null;
  onClose: (() => void) | null = null;
  onMessage: ((data: string | ArrayBuffer) => void) | null = null;

  constructor(readonly opts: PeerLinkOptions) {
    this.pc = new RTCPeerConnection({ iceServers: opts.iceServers });
    this.pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      opts.sendSignal({
        kind: 'ice',
        epoch: opts.epoch,
        linkId: opts.linkId,
        candidate: { candidate: c.candidate ?? '', sdpMid: c.sdpMid ?? null, sdpMLineIndex: c.sdpMLineIndex ?? null, usernameFragment: c.usernameFragment ?? null },
      });
    };
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === 'failed' || s === 'closed') this.close();
      else if (s === 'disconnected') {
        // Often recovers by itself; give it a moment.
        if (!this.disconnectTimer) this.disconnectTimer = setTimeout(() => {
          if (this.pc.connectionState !== 'connected') this.close();
        }, 5000);
      } else if (s === 'connected' && this.disconnectTimer) {
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = null;
      }
    };
    this.pc.ondatachannel = (e) => this.adopt(e.channel);
    this.openTimer = setTimeout(() => {
      if (!this.opened) this.close();
    }, 12_000);
  }

  get isOpen() {
    return this.opened && !this.closed;
  }

  /** Offerer: create channels and send the offer. */
  async start() {
    if (this.opts.role !== 'offerer') return;
    this.adopt(this.pc.createDataChannel('ctrl', { ordered: true }));
    this.adopt(this.pc.createDataChannel('snap', { ordered: false, maxRetransmits: 0 }));
    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.opts.sendSignal({ kind: 'offer', sdp: offer.sdp ?? '', epoch: this.opts.epoch, linkId: this.opts.linkId });
  }

  async handleSignal(data: SignalData) {
    if (this.closed || data.linkId !== this.opts.linkId) return;
    try {
      if (data.kind === 'offer' && this.opts.role === 'answerer') {
        await this.pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        this.remoteSet = true;
        await this.flushIce();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.opts.sendSignal({ kind: 'answer', sdp: answer.sdp ?? '', epoch: this.opts.epoch, linkId: this.opts.linkId });
      } else if (data.kind === 'answer' && this.opts.role === 'offerer') {
        await this.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
        this.remoteSet = true;
        await this.flushIce();
      } else if (data.kind === 'ice') {
        const c: RTCIceCandidateInit = {
          candidate: data.candidate.candidate,
          sdpMid: data.candidate.sdpMid ?? null,
          sdpMLineIndex: data.candidate.sdpMLineIndex ?? null,
          usernameFragment: data.candidate.usernameFragment ?? null,
        };
        if (this.remoteSet) await this.pc.addIceCandidate(c);
        else this.pendingIce.push(c);
      }
    } catch (err) {
      console.warn('[webrtc] signal handling failed', err);
    }
  }

  private async flushIce() {
    for (const c of this.pendingIce.splice(0)) {
      try {
        await this.pc.addIceCandidate(c);
      } catch (err) {
        console.warn('[webrtc] bad ICE candidate', err);
      }
    }
  }

  private adopt(ch: RTCDataChannel) {
    ch.binaryType = 'arraybuffer';
    if (ch.label === 'ctrl') this.ctrl = ch;
    else if (ch.label === 'snap') this.snap = ch;
    ch.onmessage = (e) => this.onMessage?.(e.data as string | ArrayBuffer);
    ch.onopen = () => this.checkOpen();
    ch.onclose = () => {
      if (ch.label === 'ctrl') this.close();
    };
  }

  private checkOpen() {
    if (this.opened || this.closed) return;
    if (this.ctrl?.readyState === 'open') {
      this.opened = true;
      if (this.openTimer) clearTimeout(this.openTimer);
      this.onOpen?.();
    }
  }

  send(data: string | ArrayBuffer, reliable: boolean) {
    if (this.closed) return;
    const ch = !reliable && this.snap?.readyState === 'open' ? this.snap : this.ctrl;
    if (!ch || ch.readyState !== 'open') return;
    // Drop unreliable traffic if the reliable buffer is congested.
    if (!reliable && ch.bufferedAmount > 256 * 1024) return;
    try {
      if (typeof data === 'string') ch.send(data);
      else ch.send(data);
    } catch (err) {
      console.warn('[webrtc] send failed', err);
    }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    if (this.disconnectTimer) clearTimeout(this.disconnectTimer);
    if (this.openTimer) clearTimeout(this.openTimer);
    try {
      this.ctrl?.close();
      this.snap?.close();
      this.pc.close();
    } catch {
      /* ignore */
    }
    this.onClose?.();
  }
}

/** ClientLink over a PeerLink to a remote host. */
export class RemoteHostLink implements ClientLink {
  readonly isLocal = false;
  private readonly rx = new BufferedReceiver();

  constructor(private readonly peer: PeerLink) {
    peer.onMessage = (d) => this.rx.deliver(d);
  }

  send(msg: ClientMsg) {
    this.peer.send(JSON.stringify(msg), true);
  }

  setHandler(h: ((data: string | ArrayBuffer) => void) | null) {
    this.rx.setHandler(h);
  }

  close() {
    this.rx.setHandler(null);
    this.peer.close();
  }
}
