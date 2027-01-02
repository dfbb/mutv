import * as THREE from 'three';
import {hashSeed, mulberry32} from '../prng.ts';
import type {LayerContext, SceneLayer} from '../types.ts';
import {
  applyAdditiveBlending,
  createSpectrumTexture,
  disposeGroup,
  frustumAtZ,
  getAudioFrame,
  paletteColors,
  updateSpectrumTexture,
} from '../sceneToolkit.ts';

const PARTICLE_COUNT = 420;

const PARTICLE_VERTEX = /* glsl */ `
  attribute float aAngle;
  attribute float aRadius;
  attribute float aBinNorm;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  attribute vec3 aColor;

  uniform sampler2D uSpectrumTex;
  uniform float uTime;
  uniform float uScale;
  uniform float uBeat;
  uniform float uEnergy;
  uniform float uTreb;

  varying vec3 vColor;
  varying float vAlpha;
  varying float vSpec;

  void main() {
    float spec = texture2D(uSpectrumTex, vec2(aBinNorm, 0.5)).r;
    float energyBoost = clamp(uEnergy - 1.0, 0.0, 1.5);
    float trebBoost = clamp(uTreb - 1.0, 0.0, 1.5);

    float angle = aAngle + uTime * aSpeed * 0.25 + sin(uTime * 0.7 + aPhase) * 0.14;
    float burst = spec * 1.15 + 0.35 * uBeat + 0.22 * energyBoost;
    float r = aRadius * uScale * (1.0 + burst * 0.72 + 0.08 * sin(uTime * 1.9 + aPhase));
    float z = sin(uTime * 0.9 + aPhase * 1.7) * 1.4 + (spec - 0.3) * 1.2;

    vec3 pos = vec3(cos(angle) * r, sin(angle) * r, z);
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float sizePulse = 1.0 + spec * 1.4 + 0.5 * uBeat + 0.25 * trebBoost;
    gl_PointSize = clamp(aSize * sizePulse * (220.0 / max(2.0, -mvPos.z)), 2.5, 48.0);

    vColor = aColor;
    vSpec = spec;
    vAlpha = clamp(0.45 + spec * 0.45 + 0.2 * uBeat, 0.0, 1.0);
  }
`;

const PARTICLE_FRAGMENT = /* glsl */ `
  uniform vec3 uFill;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vSpec;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;

    // Soft starburst cross + glowing core.
    float core = exp(-d * d * 5.0);
    float starCross = exp(-abs(c.x) * 14.0) * exp(-abs(c.y) * 3.8)
      + exp(-abs(c.y) * 14.0) * exp(-abs(c.x) * 3.8);
    float glow = core + starCross * 0.38 * (0.4 + 0.6 * vSpec);
    vec3 col = mix(vColor, uFill, core * 0.45);
    gl_FragColor = vec4(col * (0.95 + 0.55 * vSpec), clamp(glow * vAlpha, 0.0, 1.0));
  }
`;

export function createParticlesVisualizer(): SceneLayer {
  let ctx: LayerContext | null = null;
  let points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  let specTex: THREE.DataTexture | null = null;
  let specData: Uint8Array | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'particles'));
      const {a, b, c, fill} = paletteColors(layerCtx.palette);
      const colorsList = [a, b, c];
      const view = frustumAtZ(layerCtx, 0);
      const ringScale = Math.min(view.width, view.height) * 0.28;

      const created = createSpectrumTexture();
      specTex = created.texture;
      specData = created.data;

      const positions = new Float32Array(PARTICLE_COUNT * 3);
      const angles = new Float32Array(PARTICLE_COUNT);
      const radii = new Float32Array(PARTICLE_COUNT);
      const binNorms = new Float32Array(PARTICLE_COUNT);
      const phases = new Float32Array(PARTICLE_COUNT);
      const speeds = new Float32Array(PARTICLE_COUNT);
      const sizes = new Float32Array(PARTICLE_COUNT);
      const colors = new Float32Array(PARTICLE_COUNT * 3);

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        angles[i] = (i / PARTICLE_COUNT) * Math.PI * 2 + (rng() - 0.5) * 0.12;
        radii[i] = 0.72 + Math.pow(rng(), 1.1) * 0.88;
        binNorms[i] = rng();
        phases[i] = rng() * Math.PI * 2;
        speeds[i] = (rng() > 0.5 ? 1 : -1) * (0.35 + rng() * 0.95);
        sizes[i] = 0.7 + Math.pow(rng(), 1.7) * 2.1;

        const pick = colorsList[i % colorsList.length] ?? a;
        const brighten = 0.75 + rng() * 0.25;
        colors[i * 3] = Math.min(1, pick.r * brighten);
        colors[i * 3 + 1] = Math.min(1, pick.g * brighten);
        colors[i * 3 + 2] = Math.min(1, pick.b * brighten);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
      geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
      geo.setAttribute('aBinNorm', new THREE.BufferAttribute(binNorms, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.ShaderMaterial({
        vertexShader: PARTICLE_VERTEX,
        fragmentShader: PARTICLE_FRAGMENT,
        uniforms: {
          uSpectrumTex: {value: specTex},
          uTime: {value: 0},
          uScale: {value: ringScale},
          uBeat: {value: 0},
          uEnergy: {value: 1},
          uTreb: {value: 1},
          uFill: {value: fill},
        },
        transparent: true,
        depthWrite: false,
      });
      applyAdditiveBlending(mat, layerCtx.transparentBackdrop);

      points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = 10;
      layerCtx.group.add(points);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !points || !specTex || !specData) return;
      const frame = getAudioFrame(ctx, frameIndex);
      updateSpectrumTexture(specTex, specData, frame.spectrum);

      const u = points.material.uniforms;
      u.uTime.value = frameIndex / ctx.fps;
      u.uBeat.value = frame.beat;
      u.uEnergy.value = frame.energy;
      u.uTreb.value = frame.treb;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      points = null;
      specTex = null;
      specData = null;
      ctx = null;
    },
  };
}
