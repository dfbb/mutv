import type * as THREE from 'three';
import type {LayerContext, SceneLayer} from '../../types.ts';
import {
  createFullScreenQuad,
  disposeGroup,
  getAspect,
  getAudioFrame,
  paletteColors,
} from '../../sceneToolkit.ts';

const FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uAspect;
  uniform float uTime;
  uniform float uBeat;
  uniform float uBass;
  uniform float uEnergy;
  varying vec2 vUv;

  void main() {
    float bassBoost = clamp(uBass - 1.0, 0.0, 1.5);
    float energyBoost = clamp(uEnergy - 1.0, 0.0, 1.5);
    vec2 centered = (vUv - 0.5) * vec2(uAspect, 1.0);
    float dist = length(centered);

    float waveA = 0.5 + 0.5 * sin(uTime * 0.45 + centered.x * 2.1 + centered.y * 1.9);
    float waveB = 0.5 + 0.5 * cos(uTime * 0.35 - centered.y * 2.6 + centered.x * 1.4);
    float sheen = 0.5 + 0.5 * sin(uTime * 0.28 + dist * 3.0);

    vec3 base = mix(uColorA, uColorB, clamp(waveA, 0.0, 1.0));
    vec3 col = mix(base, uColorC, clamp(waveB * 0.65 + sheen * 0.15, 0.0, 1.0));

    float vignette = 1.0 - smoothstep(0.15, max(0.95, 0.65 * uAspect), dist);
    col = mix(uStroke * 0.35 + col * 0.25, col, 0.42 + 0.58 * vignette);
    col *= 0.85 + 0.16 * uBeat + 0.1 * bassBoost + 0.06 * energyBoost;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createGradientBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);
      mesh = createFullScreenQuad(FRAGMENT_SHADER, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uTime: {value: 0},
        uBeat: {value: 0},
        uBass: {value: 1},
        uEnergy: {value: 1},
      });
      layerCtx.group.add(mesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !mesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const u = mesh.material.uniforms;
      u.uTime.value = frameIndex / ctx.fps;
      u.uBeat.value = frame.beat;
      u.uBass.value = frame.bass;
      u.uEnergy.value = frame.energy;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      mesh = null;
      ctx = null;
    },
  };
}
