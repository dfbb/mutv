/**
 * prng.ts — Compile-time constant seed PRNG for deterministic rendering.
 * Never call Math.random() inside any rendering layer.
 */

export const ENGINE_SEED = 0x51a7c3e9;

export function hashSeed(base: number, ...parts: Array<number | string>): number {
  let h = base >>> 0;
  for (const part of parts) {
    if (typeof part === 'number') {
      h = Math.imul(h ^ (part | 0), 0x9e3779b1) >>> 0;
      h = (h ^ (h >>> 15)) >>> 0;
    } else {
      for (let i = 0; i < part.length; i++) {
        h = Math.imul(h ^ part.charCodeAt(i), 0x01000193) >>> 0;
      }
    }
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createRng(...parts: Array<number | string>): () => number {
  return mulberry32(hashSeed(ENGINE_SEED, ...parts));
}
