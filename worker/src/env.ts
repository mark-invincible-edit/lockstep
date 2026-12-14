export interface Env {
  DB: D1Database;
  MATCHMAKER: DurableObjectNamespace;
  ROOMS: DurableObjectNamespace;
  ASSETS: Fetcher;
  STUN_URLS?: string;
  // Secrets (wrangler secret put ...). Never exposed to the browser directly.
  TURN_KEY_ID?: string;
  TURN_KEY_API_TOKEN?: string;
  TURN_URLS?: string;
  TURN_USERNAME?: string;
  TURN_CREDENTIAL?: string;
}
