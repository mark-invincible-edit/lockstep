// ICE server configuration for browsers. STUN is public; TURN credentials come
// from Worker secrets and are only ever handed out short-lived (Cloudflare Realtime
// TURN) or as configured by the operator for another TURN provider.

import type { Env } from './env';

interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

const split = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

export async function iceServers(env: Env): Promise<IceServer[]> {
  const out: IceServer[] = [];
  const stun = split(env.STUN_URLS);
  if (stun.length) out.push({ urls: stun });

  if (env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN) {
    try {
      const res = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 4 * 3600 }),
      });
      if (res.ok) {
        const data = (await res.json()) as { iceServers?: IceServer[] | IceServer };
        const list = Array.isArray(data.iceServers) ? data.iceServers : data.iceServers ? [data.iceServers] : [];
        out.push(...list);
      } else {
        console.warn('TURN credential request failed', res.status);
      }
    } catch (err) {
      console.warn('TURN credential request error', err);
    }
  } else if (env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
    out.push({ urls: split(env.TURN_URLS), username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL });
  }

  if (out.length === 0) out.push({ urls: 'stun:stun.l.google.com:19302' });
  return out;
}
