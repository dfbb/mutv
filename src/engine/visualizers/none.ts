import type {SceneLayer} from '../types.ts';

export function createNoneVisualizer(): SceneLayer {
  return {
    async init() {},
    renderAt() {},
    dispose() {},
  };
}
