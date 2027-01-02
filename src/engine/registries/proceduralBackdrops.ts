import type {LayerFactory} from '../types.ts';
import {createAuroraBackdrop} from '../backdrops/procedural/aurora.ts';
import {createBokehBackdrop} from '../backdrops/procedural/bokeh.ts';
import {createCyberGridBackdrop} from '../backdrops/procedural/cyber-grid.ts';
import {createFluidMeshBackdrop} from '../backdrops/procedural/fluid-mesh.ts';
import {createGradientBackdrop} from '../backdrops/procedural/gradient.ts';
import {createNebulaBackdrop} from '../backdrops/procedural/nebula.ts';
import {createStarfieldBackdrop} from '../backdrops/procedural/starfield.ts';
import {createTunnelBackdrop} from '../backdrops/procedural/tunnel.ts';

export const proceduralBackdrops: Record<string, LayerFactory> = {
  nebula: createNebulaBackdrop,
  'cyber-grid': createCyberGridBackdrop,
  starfield: createStarfieldBackdrop,
  'fluid-mesh': createFluidMeshBackdrop,
  bokeh: createBokehBackdrop,
  tunnel: createTunnelBackdrop,
  aurora: createAuroraBackdrop,
  gradient: createGradientBackdrop,
};
