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

const BOKEH_COUNT = 96;

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uAspect;
  uniform float uTime;
  uniform float uBeat;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float d = length(p);
    float warm = 0.5 + 0.5 * sin(uTime * 0.2 + p.x * 1.3 - p.y * 1.1);
    vec3 base = mix(uStroke * 0.45 + uColorB * 0.16, uColorA * 0.42 + uColorC * 0.12, warm);
    float vig = 1.0 - smoothstep(0.18, max(1.0, 0.72 * uAspect), d);
    vec3 col = mix(uStroke * 0.35 + uColorB * 0.10, base, 0.35 + 0.65 * vig);
    col += uColorA * exp(-d * 2.1) * (0.14 + 0.16 * uBeat);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const BOKEH_VERTEX = /* glsl */ `
  attribute vec2 aBase;
  attribute float aDepth;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uWidth;
  uniform float uHeight;
  uniform float uBeat;
  uniform float uMid;

  varying vec3 vColor;
  varying float vSoft;
  varying float vAlpha;

  void main() {
    float midPulse = clamp(uMid - 1.0, 0.0, 1.5);
    float driftX = sin(uTime * aSpeed + aPhase) * (0.12 + 0.08 * aDepth);
    float driftY = cos(uTime * aSpeed * 0.78 + aPhase * 1.3) * (0.10 + 0.07 * aDepth);

    vec2 wrapped = vec2(
      fract(aBase.x + uTime * aSpeed * 0.02 + driftX * 0.25) - 0.5,
      fract(aBase.y + uTime * aSpeed * 0.032 + driftY * 0.25) - 0.5
    );

    float z = mix(-12.0, -2.0, aDepth);
    vec3 pos = vec3(wrapped.x * uWidth * 1.18, wrapped.y * uHeight * 1.18, z);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float breathe = 0.88 + 0.12 * sin(uTime * 1.6 + aPhase * 2.1) + 0.14 * uBeat + 0.08 * midPulse;
    float basePx = min(uWidth, uHeight) * 14.0;
    gl_PointSize = clamp(aSize * basePx * breathe / max(2.5, -mvPos.z), 12.0, 220.0);

    vColor = aColor;
    vSoft = 0.12 + (1.0 - aDepth) * 0.34;
    vAlpha = (0.14 + 0.24 * aDepth) * (0.85 + 0.22 * uBeat);
  }
`;

const BOKEH_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vSoft;
  varying float vAlpha;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;

    // Soft camera-aperture bokeh disc with bright thin inner rim.
    float disc = smoothstep(1.0, 1.0 - vSoft, d);
    float rim = smoothstep(0.68, 0.90, d) * smoothstep(1.0, 0.88, d) * 0.45;
    float centerGlow = exp(-d * d * 2.8) * 0.35;
    float alpha = (disc * 0.65 + rim + centerGlow) * vAlpha;
    vec3 col = vColor * (0.95 + rim * 0.85 + centerGlow * 0.4);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

export function createBokehBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'bokeh'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);
      const colorsList = [a, b, c];
      const view = frustumAtZ(layerCtx, -6);

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uTime: {value: 0},
        uBeat: {value: 0},
      }, -100);

      const positions = new Float32Array(BOKEH_COUNT * 3);
      const bases = new Float32Array(BOKEH_COUNT * 2);
      const depths = new Float32Array(BOKEH_COUNT);
      const phases = new Float32Array(BOKEH_COUNT);
      const speeds = new Float32Array(BOKEH_COUNT);
      const sizes = new Float32Array(BOKEH_COUNT);
      const colors = new Float32Array(BOKEH_COUNT * 3);

      for (let i = 0; i < BOKEH_COUNT; i++) {
        bases[i * 2] = rng();
        bases[i * 2 + 1] = rng();
        depths[i] = rng();
        phases[i] = rng() * Math.PI * 2;
        speeds[i] = 0.25 + rng() * 0.65;
        sizes[i] = 0.35 + Math.pow(rng(), 1.35) * 1.45;
        const pick = colorsList[i % colorsList.length] ?? a;
        const tint = 0.8 + rng() * 0.3;
        colors[i * 3] = Math.min(1, pick.r * tint);
        colors[i * 3 + 1] = Math.min(1, pick.g * tint);
        colors[i * 3 + 2] = Math.min(1, pick.b * tint);
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aBase', new THREE.BufferAttribute(bases, 2));
      geo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
      geo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

      const mat = new THREE.ShaderMaterial({
        vertexShader: BOKEH_VERTEX,
        fragmentShader: BOKEH_FRAGMENT,
        uniforms: {
          uTime: {value: 0},
          uWidth: {value: view.width},
          uHeight: {value: view.height},
          uBeat: {value: 0},
          uMid: {value: 1},
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      points.renderOrder = -50;

      layerCtx.group.add(skyMesh);
      layerCtx.group.add(points);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh || !points) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      skyMesh.material.uniforms.uTime.value = t;
      skyMesh.material.uniforms.uBeat.value = frame.beat;

      const u = points.material.uniforms;
      u.uTime.value = t;
      u.uBeat.value = frame.beat;
      u.uMid.value = frame.mid;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      skyMesh = null;
      points = null;
      ctx = null;
    },
  };
}
