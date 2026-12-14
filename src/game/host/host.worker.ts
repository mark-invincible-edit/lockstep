// Host simulation worker. Running the authoritative physics in a dedicated worker
// keeps it ticking at full rate even when the host's tab is in the background
// (where requestAnimationFrame stops and main-thread timers are throttled), and keeps
// physics off the rendering thread.

import { MatchHost } from './MatchHost';
import type { FromWorker, ToWorker } from './hostMessages';

interface WorkerScope {
  postMessage(msg: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
}

const ctx = self as unknown as WorkerScope;
let host: MatchHost | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
const queue: ToWorker[] = [];

function post(msg: FromWorker, transfer?: Transferable[]) {
  ctx.postMessage(msg, transfer);
}

function handle(msg: ToWorker) {
  if (!host) return;
  if (msg.k === 'msg') host.onPeerMessage(msg.from, msg.data);
  else if (msg.k === 'peer') host.onPeerStatus(msg.sessionId, msg.connected);
}

ctx.onmessage = (e: MessageEvent<ToWorker>) => {
  const msg = e.data;
  if (msg.k === 'init') {
    MatchHost.create(msg.setup, {
      send: (to, data, reliable) => post({ k: 'send', to, data, reliable }),
      log: (m) => post({ k: 'log', msg: m }),
      started: () => post({ k: 'started' }),
      ended: (result) => post({ k: 'ended', result }),
    }, msg.resume)
      .then((h) => {
        host = h;
        for (const q of queue.splice(0)) handle(q);
        timer = setInterval(() => {
          try {
            host?.tick();
          } catch (err) {
            post({ k: 'error', msg: String((err as Error)?.stack ?? err) });
          }
        }, 4);
        post({ k: 'ready' });
      })
      .catch((err: unknown) => post({ k: 'error', msg: String((err as Error)?.stack ?? err) }));
    return;
  }
  if (msg.k === 'dispose') {
    if (timer) clearInterval(timer);
    host?.dispose();
    host = null;
    return;
  }
  if (!host) queue.push(msg);
  else handle(msg);
};
