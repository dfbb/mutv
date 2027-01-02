import type {PostEffectFactory} from '../types.ts';
import {
  createBloomPass,
  createCrtPass,
  createFilmPass,
  createNonePass,
} from '../post/passes.ts';

/**
 * Ticket 06 owns this registry and src/engine/post/*.
 */
export const postEffects: Record<string, PostEffectFactory> = {
  none: createNonePass,
  bloom: createBloomPass,
  film: createFilmPass,
  crt: createCrtPass,
};
