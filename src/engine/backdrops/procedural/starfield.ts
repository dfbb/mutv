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

const STAR_COUNT = 1200;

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
    float swirl = 0.5 + 0.5 * sin(atan(p.y, p.x + 1e-6) * 2.0 + uTime * 0.25 + d * 3.0);

    vec3 edgeCol = uStroke * 0.45 + uColorA * 0.14;
    vec3 coreCol = mix(uColorA, uColorB, swirl * 0.55) * 0.42 + uColorC * 0.16;
    float glow = exp(-d * 1.45);
    vec3 col = mix(edgeCol, coreCol, clamp(glow * 1.15, 0.0, 1.0));
    col += uColorB * exp(-d * 3.4) * (0.16 + 0.22 * uBeat + 0.12 * energyBoost);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const STAR_VERTEX = /* glsl */ `
  attribute float aAngle;
  attribute float aRadius;
  attribute float aDepth;
  attribute float aSize;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uAspect;
  uniform float uBeat;
  uniform float uEnergy;
  uniform float uTreb;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    float energyBoost = clamp(uEnergy - 1.0, 0.0, 1.5);
    float trebBoost = clamp(uTreb - 1.0, 0.0, 1.5);

    float depthNorm = fract(aDepth + uTime * 0.24);
    float z = mix(-52.0, 4.0, depthNorm);
    float angle = aAngle + uTime * 0.045 * (0.5 + depthNorm);
    float spread = max(1.0, uAspect * 0.9);
    float r = aRadius * spread * (0.65 + 0.45 * depthNorm);

    vec3 pos = vec3(cos(angle) * r, sin(angle) * r, z);
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;

    float twinkle = 0.72 + 0.28 * sin(uTime * 4.2 + aDepth * 53.0);
    float sizeScale = 1.0 + 0.48 * uBeat + 0.28 * energyBoost + 0.2 * trebBoost;
    float dist = max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * (190.0 / dist) * sizeScale, 1.5, 42.0);

    vColor = aColor;
    vAlpha = smoothstep(0.0, 0.18, depthNorm) * smoothstep(1.0, 0.85, depthNorm) * twinkle;
  }
`;

const STAR_FRAGMENT = /* glsl */ `
  uniform float uBeat;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float core = exp(-d * d * 5.2);
    float halo = smoothstep(1.0, 0.0, d) * 0.48;
    float intensity = (core + halo) * (1.0 + 0.35 * uBeat);
    gl_FragColor = vec4(vColor * intensity, clamp(vAlpha * intensity, 0.0, 1.0));
  }
`;

export function createStarfieldBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let stars: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'starfield'));
      const {a, b, c, stroke, fill} = paletteColors(layerCtx.palette);
      const paletteSet = [a, b, c, fill];

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uTime: {value: 0},
        uBeat: {value: 0},
        uEnergy: {value: 1},
      }, -100);

      const positions = new Float32Array(STAR_COUNT * 3);
      const angles = new Float32Array(STAR_COUNT);
      const radii = new Float32Array(STAR_COUNT);
      const depths = new Float32Array(STAR_COUNT);
      const sizes = new Float32Array(STAR_COUNT);
      const colors = new Float32Array(STAR_COUNT * 3);

      for (let i = 0; i < STAR_COUNT; i++) {
        angles[i] = rng() * Math.PI * 2;
        radii[i] = 1.2 + Math.pow(rng(), 0.72) * 18.0;
        depths[i] = rng();
        sizes[i] = 1.0 + Math.pow(rng(), 2.2) * 3.8;
        const pick = paletteSet[Math.floor(rng() * paletteSet.length)] ?? fill;
        const mixWhite = 0.25 + rng() * 0.55;
        colors[i * 3] = pick.r + (1 - pick.r) * mixWhite;
        colors[i * 3 + 1] = pick.g + (1 - pick.g) * mixWhite;
        colors[i * 3 + 2] = pick.b + (1 - pick.b) * mixWhite;
      }

      const starGeo = new THREE.BufferGeometry();
      starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      starGeo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1));
      starGeo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1));
      starGeo.setAttribute('aDepth', new THREE.BufferAttribute(depths, 1));
      starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
      starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));

      const starMat = new THREE.ShaderMaterial({
        vertexShader: STAR_VERTEX,
        fragmentShader: STAR_FRAGMENT,
        uniforms: {
          uTime: {value: 0},
          uAspect: {value: getAspect(layerCtx)},
          uBeat: {value: 0},
          uEnergy: {value: 1},
          uTreb: {value: 1},
        },
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });

      stars = new THREE.Points(starGeo, starMat);
      stars.frustumCulled = false;
      stars.renderOrder = -50;

      layerCtx.group.add(skyMesh);
      layerCtx.group.add(stars);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh || !stars) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      const su = skyMesh.material.uniforms;
      su.uTime.value = t;
      su.uBeat.value = frame.beat;
      su.uEnergy.value = frame.energy;

      const pu = stars.material.uniforms;
      pu.uTime.value = t;
      pu.uBeat.value = frame.beat;
      pu.uEnergy.value = frame.energy;
      pu.uTreb.value = frame.treb;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      skyMesh = null;
      stars = null;
      ctx = null;
    },
  };
}
