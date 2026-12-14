export type Rng = () => number;

/** Small, fast, seedable PRNG (mulberry32). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length) % arr.length] as T;
}

export function randRange(rng: Rng, a: number, b: number): number {
  return a + (b - a) * rng();
}

/** Roughly normal noise in [-1, 1]. */
export function noise(rng: Rng): number {
  return (rng() + rng() + rng() - 1.5) / 1.5;
}

const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

/** Crypto-random id (works in browsers, workers and Cloudflare Workers). */
export function randomId(length = 16): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) out += ID_ALPHABET[bytes[i]! % ID_ALPHABET.length];
  return out;
}
