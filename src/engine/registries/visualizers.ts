import type {LayerFactory} from '../types.ts';
import {createBarsVisualizer} from '../visualizers/bars.ts';
import {createNoneVisualizer} from '../visualizers/none.ts';
import {createOrbVisualizer} from '../visualizers/orb.ts';
import {createParticlesVisualizer} from '../visualizers/particles.ts';
import {createRingVisualizer} from '../visualizers/ring.ts';
import {createWaveVisualizer} from '../visualizers/wave.ts';

export const visualizers: Record<string, LayerFactory> = {
  bars: createBarsVisualizer,
  ring: createRingVisualizer,
  wave: createWaveVisualizer,
  particles: createParticlesVisualizer,
  orb: createOrbVisualizer,
  none: createNoneVisualizer,
};
