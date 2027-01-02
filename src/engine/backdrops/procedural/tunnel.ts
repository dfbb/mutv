import * as THREE from 'three';
import {hashSeed, mulberry32} from '../../prng.ts';
import type {LayerContext, SceneLayer} from '../../types.ts';
import {
  createFullScreenQuad,
  disposeGroup,
  getAspect,
  getAudioFrame,
  paletteColors,
} from '../../sceneToolkit.ts';

const RING_COUNT = 30;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uAspect;
  uniform float uTime;
  uniform float uBeat;
  uniform float uEnergy;
  varying vec2 vUv;

  void main() {
    float energyBoost = clamp(uEnergy - 1.0, 0.0, 1.5);
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float d = length(p);
    float ang = atan(p.y, p.x + 1e-6);

    float rays = 0.5 + 0.5 * sin(ang * 12.0 + uTime * 0.7 - d * 5.0);
    float radialPulse = 0.5 + 0.5 * sin(d * 14.0 - uTime * 4.5);

    vec3 base = mix(uStroke * 0.36 + uColorB * 0.14, uColorA * 0.45, exp(-d * 1.6));
    vec3 rayCol = mix(uColorB, uColorC, rays) * rays * radialPulse * smoothstep(0.04, 0.75, d) * 0.45;
    float core = exp(-d * 4.5) * (0.65 + 0.55 * uBeat + 0.25 * energyBoost);
    vec3 col = base + rayCol + mix(uColorA, vec3(1.0), 0.35) * core;
    gl_FragColor = vec4(col, 1.0);
  }
`;

const RING_VERTEX = /* glsl */ `
  attribute float aPhase;
  attribute float aIndex;

  uniform float uTime;
  uniform float uScale;
  uniform float uBass;
  uniform float uMid;
  uniform float uBeat;
  uniform float uSeed;

  varying vec2 vUv;
  varying float vDepthNorm;
  varying float vIndex;

  void main() {
    float bassPulse = clamp(uBass - 1.0, 0.0, 1.5);
    float midPulse = clamp(uMid - 1.0, 0.0, 1.5);

    float depthNorm = fract(aPhase + uTime * 0.24);
    float z = mix(-66.0, 6.0, depthNorm);

    float ringScale = uScale * (1.0 + 0.11 * bassPulse + 0.09 * uBeat + 0.08 * sin(uTime * 1.8 + aIndex * 0.6));
    float spin = uTime * 0.32 + aIndex * 0.19 + depthNorm * 1.2 + uSeed;
    float cs = cos(spin);
    float sn = sin(spin);
    vec2 spun = vec2(
      position.x * cs - position.y * sn,
      position.x * sn + position.y * cs
    ) * ringScale;

    vec2 bend = vec2(
      sin(depthNorm * 3.14159 + uTime * 0.75) * 0.85 * (1.0 - depthNorm),
      cos(depthNorm * 3.14159 + uTime * 0.55) * 0.55 * (1.0 - depthNorm)
    ) * (1.0 + 0.3 * midPulse);

    vec3 worldPos = vec3(spun + bend, position.z * ringScale + z);
    vUv = uv;
    vDepthNorm = depthNorm;
    vIndex = aIndex;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uBeat;
  uniform float uTreb;

  varying vec2 vUv;
  varying float vDepthNorm;
  varying float vIndex;

  void main() {
    float trebPulse = clamp(uTreb - 1.0, 0.0, 1.5);
    float cycle = fract(vIndex * 0.17);
    vec3 tint = cycle < 0.5
      ? mix(uColorA, uColorB, cycle * 2.0)
      : mix(uColorB, uColorC, (cycle - 0.5) * 2.0);

    float seg = 0.72 + 0.28 * sin(vUv.x * 37.699 + vIndex * 1.4);
    float fade = smoothstep(0.0, 0.24, vDepthNorm) * smoothstep(1.0, 0.82, vDepthNorm);
    float glow = (1.15 + 0.65 * uBeat + 0.3 * trebPulse) * seg * fade;
    gl_FragColor = vec4(tint * glow, clamp(glow, 0.0, 1.0));
  }
`;

export function createTunnelBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let ringMesh: THREE.InstancedMesh<THREE.TorusGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'tunnel'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);
      const aspect = getAspect(layerCtx);
      const scale = aspect >= 1 ? 1.0 : Math.max(0.62, aspect * 1.15);

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: aspect},
        uTime: {value: 0},
        uBeat: {value: 0},
        uEnergy: {value: 1},
      }, -100);

      const baseGeo = new THREE.TorusGeometry(4.6, 0.11, 8, 6);
      const phases = new Float32Array(RING_COUNT);
      const indices = new Float32Array(RING_COUNT);
      const identity = new THREE.Matrix4();

      for (let i = 0; i < RING_COUNT; i++) {
        phases[i] = i / RING_COUNT;
        indices[i] = i;
      }
      baseGeo.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
      baseGeo.setAttribute('aIndex', new THREE.InstancedBufferAttribute(indices, 1));

      const mat = new THREE.ShaderMaterial({
        vertexShader: RING_VERTEX,
        fragmentShader: RING_FRAGMENT,
        uniforms: {
          uColorA: {value: a.clone()},
          uColorB: {value: b.clone()},
          uColorC: {value: c.clone()},
          uTime: {value: 0},
          uScale: {value: scale},
          uBass: {value: 1},
          uMid: {value: 1},
          uTreb: {value: 1},
          uBeat: {value: 0},
          uSeed: {value: rng() * 6.283},
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      ringMesh = new THREE.InstancedMesh(baseGeo, mat, RING_COUNT);
      for (let i = 0; i < RING_COUNT; i++) {
        ringMesh.setMatrixAt(i, identity);
      }
      ringMesh.instanceMatrix.needsUpdate = true;
      ringMesh.frustumCulled = false;
      ringMesh.renderOrder = -50;

      layerCtx.group.add(skyMesh);
      layerCtx.group.add(ringMesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh || !ringMesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      const su = skyMesh.material.uniforms;
      su.uTime.value = t;
      su.uBeat.value = frame.beat;
      su.uEnergy.value = frame.energy;

      const ru = ringMesh.material.uniforms;
      ru.uTime.value = t;
      ru.uBass.value = frame.bass;
      ru.uMid.value = frame.mid;
      ru.uTreb.value = frame.treb;
      ru.uBeat.value = frame.beat;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      skyMesh = null;
      ringMesh = null;
      ctx = null;
    },
  };
}
