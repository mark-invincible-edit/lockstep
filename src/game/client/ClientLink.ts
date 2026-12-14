// A client's connection to the match host: either an in-memory loopback (when this
// browser is the host) or a WebRTC DataChannel pair to a remote host.

import type { ClientMsg } from '../../shared/protocol';

export interface ClientLink {
  readonly isLocal: boolean;
  send(msg: ClientMsg): void;
  /** Receives host messages: JSON strings or binary snapshots. */
  setHandler(handler: ((data: string | ArrayBuffer) => void) | null): void;
  close(): void;
}

/** Buffers messages until a handler is attached, so nothing is lost during setup. */
export class BufferedReceiver {
  private handler: ((data: string | ArrayBuffer) => void) | null = null;
  private buffer: (string | ArrayBuffer)[] = [];

  setHandler(h: ((data: string | ArrayBuffer) => void) | null) {
    this.handler = h;
    if (h && this.buffer.length) {
      const pending = this.buffer;
      this.buffer = [];
      for (const d of pending) h(d);
    }
  }

  deliver(data: string | ArrayBuffer) {
    if (this.handler) this.handler(data);
    else if (this.buffer.length < 512) this.buffer.push(data);
  }
}
