import * as THREE from 'three';
import {hashSeed, mulberry32} from '../../prng.ts';
import type {LayerContext, SceneLayer} from '../../types.ts';
import {
  createFullScreenQuad,
  disposeGroup,
  frustumAtZ,
  getAspect,
  getAudioFrame,
  paletteColors,
} from '../../sceneToolkit.ts';

const RIBBON_COUNT = 5;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uAspect;
  uniform float uTime;
  uniform float uBeat;
  uniform float uSeed;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453);
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec3 zenith = uStroke * 0.42 + uColorA * 0.16;
    vec3 horizon = mix(uColorA * 0.44, uColorC * 0.36, 0.5 + 0.5 * sin(uTime * 0.22 + p.x * 1.4));
    vec3 col = mix(horizon, zenith, smoothstep(0.0, 0.92, vUv.y));
    col += uColorB * exp(-abs(vUv.y - 0.45) * 3.8) * (0.18 + 0.14 * uBeat);

    vec2 sg = floor(p * 34.0);
    float sh = hash(sg);
    if (sh > 0.955) {
      vec2 sl = fract(p * 34.0) - 0.5;
      float tw = 0.65 + 0.35 * sin(uTime * 2.8 + sh * 45.0);
      col += vec3(1.0) * smoothstep(0.16, 0.0, length(sl)) * tw * smoothstep(0.15, 0.7, vUv.y) * 0.75;
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const RIBBON_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uPhase;
  uniform float uFreq;
  uniform float uAmp;
  uniform float uBass;
  uniform float uMid;

  varying vec2 vUv;

  void main() {
    vUv = uv;
    float bassPulse = clamp(uBass - 1.0, 0.0, 1.5);
    float midPulse = clamp(uMid - 1.0, 0.0, 1.5);

    vec3 pos = position;
    float wave = sin(uv.x * uFreq + uTime * 0.62 + uPhase)
      + 0.45 * cos(uv.x * uFreq * 1.75 - uTime * 0.44 + uPhase * 1.4);
    float swell = 1.0 + 0.25 * bassPulse + 0.22 * midPulse;

    pos.z += wave * uAmp * swell;
    pos.y += sin(uv.x * (uFreq * 0.55) + uTime * 0.38 + uPhase) * (0.65 + 0.25 * midPulse);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const RIBBON_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uTime;
  uniform float uPhase;
  uniform float uTreb;
  uniform float uBeat;

  varying vec2 vUv;

  void main() {
    float trebPulse = clamp(uTreb - 1.0, 0.0, 1.5);

    float ray1 = 0.5 + 0.5 * sin(vUv.x * 26.0 + uTime * 1.3 + uPhase);
    float ray2 = 0.5 + 0.5 * sin(vUv.x * 61.0 - uTime * 1.9 + uPhase * 2.1);
    float shimmer = mix(0.45, 1.0, ray1 * 0.65 + ray2 * 0.35);

    float vFade = smoothstep(0.0, 0.22, vUv.y) * smoothstep(1.0, 0.16, vUv.y);
    float hFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x);

    vec3 col = mix(uColorC, uColorA, smoothstep(0.05, 0.55, vUv.y));
    col = mix(col, uColorB, smoothstep(0.48, 0.92, vUv.y));

    float alpha = vFade * hFade * shimmer * (0.48 + 0.22 * uBeat + 0.16 * trebPulse);
    gl_FragColor = vec4(col * (1.25 + 0.35 * uBeat), clamp(alpha, 0.0, 1.0));
  }
`;

export function createAuroraBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  const ribbons: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>[] = [];

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'aurora'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uTime: {value: 0},
        uBeat: {value: 0},
        uSeed: {value: rng() * 100.0},
      }, -100);
      layerCtx.group.add(skyMesh);

      for (let i = 0; i < RIBBON_COUNT; i++) {
        const z = -12 + i * 2.0;
        const view = frustumAtZ(layerCtx, z);
        const geo = new THREE.PlaneGeometry(view.width * 1.45, view.height * 0.72, 64, 16);
        const mat = new THREE.ShaderMaterial({
          vertexShader: RIBBON_VERTEX,
          fragmentShader: RIBBON_FRAGMENT,
          uniforms: {
            uColorA: {value: (i % 2 === 0 ? a : c).clone()},
            uColorB: {value: b.clone()},
            uColorC: {value: (i % 2 === 0 ? c : a).clone()},
            uTime: {value: 0},
            uPhase: {value: rng() * Math.PI * 2},
            uFreq: {value: 3.2 + rng() * 2.8},
            uAmp: {value: 1.0 + rng() * 1.4},
            uBass: {value: 1},
            uMid: {value: 1},
            uTreb: {value: 1},
            uBeat: {value: 0},
          },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(0, (i - 2) * view.height * 0.08 + view.height * 0.08, z);
        mesh.rotation.z = (rng() - 0.5) * 0.14;
        mesh.renderOrder = -60 + i;
        ribbons.push(mesh);
        layerCtx.group.add(mesh);
      }
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      skyMesh.material.uniforms.uTime.value = t;
      skyMesh.material.uniforms.uBeat.value = frame.beat;

      for (const ribbon of ribbons) {
        const u = ribbon.material.uniforms;
        u.uTime.value = t;
        u.uBass.value = frame.bass;
        u.uMid.value = frame.mid;
        u.uTreb.value = frame.treb;
        u.uBeat.value = frame.beat;
      }
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      ribbons.length = 0;
      skyMesh = null;
      ctx = null;
    },
  };
}
