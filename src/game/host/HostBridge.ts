// Main-thread side of the peer host. Spawns the simulation worker and routes:
//   worker -> local player (loopback ClientLink) and remote peers (via onRemoteSend)
//   remote peers / local player -> worker
// Networking (WebRTC) stays outside: the bridge only sees sessionIds and payloads.

import type { ClientMsg } from '../../shared/protocol';
import type { MatchResult, MatchSetup } from '../../shared/types';
import { BufferedReceiver, type ClientLink } from '../client/ClientLink';
import type { FromWorker, ToWorker } from './hostMessages';
import type { ResumeData } from './MatchHost';

class LoopbackLink implements ClientLink {
  readonly isLocal = true;
  readonly rx = new BufferedReceiver();
  constructor(private readonly bridge: HostBridge, private readonly sessionId: string) {}
  send(msg: ClientMsg) {
    this.bridge.fromPeer(this.sessionId, JSON.stringify(msg));
  }
  setHandler(h: ((data: string | ArrayBuffer) => void) | null) {
    this.rx.setHandler(h);
  }
  close() {
    this.rx.setHandler(null);
  }
}

export interface HostBridgeEvents {
  /** Deliver to a remote peer ('*' = every remote peer). */
  remoteSend(to: string, data: string | ArrayBuffer, reliable: boolean): void;
  started?(): void;
  ended?(result: MatchResult): void;
  error?(msg: string): void;
}

export class HostBridge {
  private readonly worker: Worker;
  readonly localLink: LoopbackLink;
  private disposed = false;

  constructor(
    readonly setup: MatchSetup,
    readonly localSessionId: string,
    resume: ResumeData | null,
    private readonly events: HostBridgeEvents,
  ) {
    this.localLink = new LoopbackLink(this, localSessionId);
    this.worker = new Worker(new URL('./host.worker.ts', import.meta.url), { type: 'module', name: 'lockstep-host' });
    this.worker.onmessage = (e: MessageEvent<FromWorker>) => this.onWorker(e.data);
    this.worker.onerror = (e) => this.events.error?.(`Host worker error: ${e.message}`);
    this.post({ k: 'init', setup, resume });
  }

  private post(msg: ToWorker) {
    if (!this.disposed) this.worker.postMessage(msg);
  }

  private onWorker(msg: FromWorker) {
    switch (msg.k) {
      case 'send': {
        if (msg.to === '*' || msg.to === this.localSessionId) this.localLink.rx.deliver(msg.data);
        if (msg.to !== this.localSessionId) this.events.remoteSend(msg.to, msg.data, msg.reliable);
        break;
      }
      case 'log':
        console.info('[host]', msg.msg);
        break;
      case 'started':
        this.events.started?.();
        break;
      case 'ended':
        this.events.ended?.(msg.result);
        break;
      case 'error':
        console.error('[host]', msg.msg);
        this.events.error?.(msg.msg);
        break;
      case 'ready':
        break;
    }
  }

  fromPeer(sessionId: string, data: string | ArrayBuffer) {
    this.post({ k: 'msg', from: sessionId, data });
  }

  peerStatus(sessionId: string, connected: boolean) {
    this.post({ k: 'peer', sessionId, connected });
  }

  dispose() {
    if (this.disposed) return;
    this.post({ k: 'dispose' });
    this.disposed = true;
    setTimeout(() => this.worker.terminate(), 50);
    this.localLink.close();
  }
}
