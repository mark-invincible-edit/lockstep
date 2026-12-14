// WebSocket to the MatchRoom Durable Object with automatic reconnection. The same
// sessionId is re-sent on reconnect so the room re-attaches us to our slot.

import { safeParse, type RoomClientMsg, type RoomServerMsg } from '../shared/protocol';

export type SignalingStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

export class SignalingClient {
  onMessage: ((m: RoomServerMsg) => void) | null = null;
  onStatus: ((s: SignalingStatus) => void) | null = null;
  private ws: WebSocket | null = null;
  private queue: string[] = [];
  private attempts = 0;
  private closedByUs = false;
  private keepAlive: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly url: string, private readonly hello: { sessionId: string; token: string }) {
    this.open();
  }

  private open() {
    this.onStatus?.(this.attempts === 0 ? 'connecting' : 'reconnecting');
    const ws = new WebSocket(this.url);
    this.ws = ws;
    ws.onopen = () => {
      this.attempts = 0;
      ws.send(JSON.stringify({ t: 'hello', sessionId: this.hello.sessionId, token: this.hello.token } satisfies RoomClientMsg));
      for (const m of this.queue.splice(0)) ws.send(m);
      this.onStatus?.('open');
      if (this.keepAlive) clearInterval(this.keepAlive);
      this.keepAlive = setInterval(() => this.send({ t: 'ping' }), 20_000);
    };
    ws.onmessage = (e) => {
      const msg = safeParse<RoomServerMsg>(e.data);
      if (msg) this.onMessage?.(msg);
    };
    ws.onclose = () => {
      if (this.keepAlive) clearInterval(this.keepAlive);
      this.keepAlive = null;
      if (this.closedByUs) return;
      if (this.attempts >= 6) {
        this.onStatus?.('closed');
        return;
      }
      const delay = Math.min(4000, 400 * 2 ** this.attempts++);
      this.onStatus?.('reconnecting');
      setTimeout(() => !this.closedByUs && this.open(), delay);
    };
    ws.onerror = () => {
      // onclose follows and handles retries.
    };
  }

  send(msg: RoomClientMsg) {
    const raw = JSON.stringify(msg);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(raw);
    else if (msg.t !== 'ping' && this.queue.length < 200) this.queue.push(raw);
  }

  close() {
    this.closedByUs = true;
    if (this.keepAlive) clearInterval(this.keepAlive);
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'leave' }));
      this.ws?.close(1000, 'bye');
    } catch {
      /* ignore */
    }
    this.ws = null;
  }
}
