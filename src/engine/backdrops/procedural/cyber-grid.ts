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

const SKY_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uAspect;
  uniform float uTime;
  uniform float uBeat;
  uniform float uBass;
  uniform float uSeed;
  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7)) + uSeed) * 43758.5453);
  }

  void main() {
    float bassPulse = clamp(uBass - 1.0, 0.0, 1.5);
    vec2 p = (vUv - vec2(0.5, 0.48)) * vec2(uAspect, 1.0);
    float horizon = clamp((vUv.y - 0.34) / 0.66, 0.0, 1.0);

    vec3 skyTop = uStroke * 0.35 + uColorB * 0.14;
    vec3 skyMid = mix(uColorA * 0.62, uColorB * 0.46, 0.5 + 0.5 * sin(uTime * 0.25));
    vec3 col = mix(skyMid, skyTop, pow(max(0.0001, horizon), 0.65));

    // Horizon neon band glow.
    float hBand = exp(-abs(vUv.y - 0.36) * 14.0);
    col += mix(uColorA, uColorC, 0.35) * hBand * (0.68 + 0.38 * uBeat + 0.25 * bassPulse);

    // Sliced retro synthwave sun.
    float sunScale = min(1.0, uAspect * 1.15);
    vec2 sunCenter = vec2(0.0, 0.08);
    float sunR = (0.21 + 0.015 * uBeat + 0.01 * bassPulse) * sunScale;
    float dSun = length(p - sunCenter);
    if (dSun < sunR) {
      float sy = (p.y - (sunCenter.y - sunR)) / (2.0 * sunR);
      float stripePhase = sin((sy - uTime * 0.03) * 44.0);
      float cut = smoothstep(0.18, 0.55, sy) + step(0.0, stripePhase);
      if (cut > 0.5) {
        vec3 sunCol = mix(uColorA, uColorC, clamp(sy, 0.0, 1.0));
        col = mix(col, sunCol * (1.15 + 0.25 * uBeat), smoothstep(sunR, sunR - 0.012, dSun));
      }
    }
    float sunHalo = exp(-dSun * 4.2 / max(0.35, sunScale));
    col += mix(uColorA, uColorC, 0.5) * sunHalo * (0.34 + 0.24 * uBeat);

    // Subtle stars above horizon.
    if (vUv.y > 0.46) {
      vec2 sg = floor(p * 32.0);
      float sh = hash(sg);
      if (sh > 0.965) {
        vec2 sl = fract(p * 32.0) - 0.5;
        float tw = 0.6 + 0.4 * sin(uTime * 2.5 + sh * 31.0);
        col += vec3(1.0) * smoothstep(0.18, 0.0, length(sl)) * tw * horizon * 0.7;
      }
    }

    gl_FragColor = vec4(col, 1.0);
  }
`;

const GRID_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uBass;
  uniform float uBeat;
  varying vec2 vUv;
  varying float vElev;
  varying float vDist;

  void main() {
    vUv = uv;
    vec3 pos = position;
    float edge = smoothstep(0.16, 0.48, abs(uv.x - 0.5));
    float scrollZ = pos.y - uTime * 9.0;
    float ridge = sin(pos.x * 0.22) * cos(scrollZ * 0.16)
      + 0.5 * sin(pos.x * 0.48 + scrollZ * 0.29);
    float bassBoost = clamp(uBass - 1.0, 0.0, 1.5);
    float elev = edge * edge * (2.6 + ridge * 2.4) * (1.0 + 0.18 * bassBoost + 0.12 * uBeat);
    pos.z += max(0.0, elev);
    vElev = max(0.0, elev);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const GRID_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uTime;
  uniform float uBeat;
  uniform float uEnergy;
  varying vec2 vUv;
  varying float vElev;
  varying float vDist;

  float gridLine(float coord, float width) {
    float f = abs(fract(coord - 0.5) - 0.5);
    return 1.0 - smoothstep(0.0, width, f);
  }

  void main() {
    float scroll = vUv.y * 28.0 - uTime * 2.2;
    float gridX = vUv.x * 28.0;
    float line = max(gridLine(gridX, 0.06), gridLine(scroll, 0.07));
    float fine = max(gridLine(gridX * 2.0, 0.03), gridLine(scroll * 2.0, 0.03)) * 0.25;

    float fog = smoothstep(56.0, 6.0, vDist);
    float ridgeTint = clamp(vElev / 4.2, 0.0, 1.0);
    vec3 lineCol = mix(uColorB, uColorA, ridgeTint);
    lineCol = mix(lineCol, uColorC, smoothstep(0.75, 1.0, ridgeTint));

    vec3 floorCol = uStroke * 0.26 + uColorB * 0.08;
    float energyGlow = 1.0 + 0.35 * uBeat + 0.2 * clamp(uEnergy - 1.0, 0.0, 1.5);
    vec3 col = floorCol + lineCol * (line + fine) * (1.25 * energyGlow);
    float alpha = clamp((0.68 + line * 0.32) * fog, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createCyberGridBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let gridMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'cyber-grid'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);
      const aspect = getAspect(layerCtx);

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: aspect},
        uSeed: {value: rng() * 100.0},
        uTime: {value: 0},
        uBeat: {value: 0},
        uBass: {value: 1},
      }, -100);

      const gridGeo = new THREE.PlaneGeometry(80, 72, 64, 48);
      const gridMat = new THREE.ShaderMaterial({
        vertexShader: GRID_VERTEX,
        fragmentShader: GRID_FRAGMENT,
        uniforms: {
          uColorA: {value: a.clone()},
          uColorB: {value: b.clone()},
          uColorC: {value: c.clone()},
          uStroke: {value: stroke.clone()},
          uTime: {value: 0},
          uBeat: {value: 0},
          uBass: {value: 1},
          uEnergy: {value: 1},
        },
        transparent: true,
        depthWrite: false,
      });

      gridMesh = new THREE.Mesh(gridGeo, gridMat);
      gridMesh.rotation.x = -Math.PI / 2;
      gridMesh.position.set(0, -2.5, -24);
      gridMesh.renderOrder = -50;

      layerCtx.group.add(skyMesh);
      layerCtx.group.add(gridMesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh || !gridMesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      const su = skyMesh.material.uniforms;
      su.uTime.value = t;
      su.uBeat.value = frame.beat;
      su.uBass.value = frame.bass;

      const gu = gridMesh.material.uniforms;
      gu.uTime.value = t;
      gu.uBeat.value = frame.beat;
      gu.uBass.value = frame.bass;
      gu.uEnergy.value = frame.energy;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      skyMesh = null;
      gridMesh = null;
      ctx = null;
    },
  };
}
