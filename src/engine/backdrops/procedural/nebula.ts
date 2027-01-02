import type * as THREE from 'three';
import {hashSeed, mulberry32} from '../../prng.ts';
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
  uniform float uSeed;
  uniform float uTime;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreb;
  uniform float uBeat;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash(i);
    float b = hash(i + vec2(1.0, 0.0));
    float c = hash(i + vec2(0.0, 1.0));
    float d = hash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * noise(p);
      p = rot * p * 2.02 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    float bassPulse = clamp(uBass - 1.0, 0.0, 1.6);
    float midPulse = clamp(uMid - 1.0, 0.0, 1.6);
    float trebPulse = clamp(uTreb - 1.0, 0.0, 1.6);

    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.7;
    float t = uTime * 0.14;

    vec2 q = vec2(
      fbm(p + vec2(t * 0.8, -t * 0.4)),
      fbm(p + vec2(5.2, 1.3) - vec2(t * 0.5, t * 0.7))
    );
    vec2 r = vec2(
      fbm(p + 2.4 * q + vec2(1.7, 9.2) + t * 0.35),
      fbm(p + 2.2 * q + vec2(8.3, 2.8) - t * 0.25)
    );
    float f = fbm(p + 2.0 * r);

    vec3 col = mix(uStroke * 0.28 + uColorC * 0.10, uColorA, smoothstep(0.18, 0.72, f));
    col = mix(col, uColorB, smoothstep(0.32, 0.88, length(q) * 0.82));
    col = mix(col, uColorC * 1.15, smoothstep(0.55, 0.96, r.x * 0.7 + r.y * 0.45));

    float ridge = pow(max(0.0001, smoothstep(0.42, 0.92, f)), 2.0);
    col += (uColorA * 0.35 + uColorB * 0.25) * ridge * (0.45 + 0.55 * uBeat + 0.4 * bassPulse);
    col *= 0.72 + 0.22 * midPulse + 0.20 * uBeat;

    // Subtle deterministic stardust layer embedded in nebula shader.
    vec2 grid = floor(p * 18.0);
    vec2 local = fract(p * 18.0) - 0.5;
    float h = hash(grid + 13.7);
    if (h > 0.92) {
      float starDist = length(local);
      float twinkle = 0.65 + 0.35 * sin(uTime * 3.0 + h * 40.0);
      float star = smoothstep(0.18, 0.0, starDist) * twinkle * (0.7 + 0.5 * trebPulse);
      col += mix(uColorA, vec3(1.0), 0.7) * star;
    }

    float vig = 1.0 - smoothstep(0.4, max(1.65, 1.05 * uAspect), length((vUv - 0.5) * vec2(uAspect, 1.0)) * 1.25);
    col *= 0.52 + 0.58 * vig;
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createNebulaBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'nebula'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);
      mesh = createFullScreenQuad(FRAGMENT_SHADER, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uSeed: {value: rng() * 100.0},
        uTime: {value: 0},
        uBass: {value: 1},
        uMid: {value: 1},
        uTreb: {value: 1},
        uBeat: {value: 0},
      });
      layerCtx.group.add(mesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !mesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const u = mesh.material.uniforms;
      u.uTime.value = frameIndex / ctx.fps;
      u.uBass.value = frame.bass;
      u.uMid.value = frame.mid;
      u.uTreb.value = frame.treb;
      u.uBeat.value = frame.beat;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      mesh = null;
      ctx = null;
    },
  };
}
