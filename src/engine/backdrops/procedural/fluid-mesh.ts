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
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float band = smoothstep(0.0, 0.9, vUv.y);
    vec3 top = uStroke * 0.36 + uColorC * 0.16;
    vec3 mid = mix(uColorA, uColorB, 0.5 + 0.5 * sin(uTime * 0.3 + p.x)) * 0.42;
    vec3 col = mix(mid, top, band);
    float horizonGlow = exp(-abs(vUv.y - 0.44) * 5.2);
    col += mix(uColorA, uColorC, 0.45) * horizonGlow * (0.4 + 0.28 * uBeat);
    gl_FragColor = vec4(col, 1.0);
  }
`;

const MESH_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreb;
  uniform float uBeat;

  varying vec2 vUv;
  varying float vHeight;
  varying float vDist;
  varying vec3 vNormalView;

  float waveHeight(vec2 p, float t, float amp) {
    float w1 = sin(p.x * 0.31 + t * 0.95 + uSeed) * cos(p.y * 0.27 - t * 0.72);
    float w2 = sin(p.x * 0.59 - p.y * 0.44 + t * 1.25) * 0.55;
    float w3 = cos(p.x * 1.07 + p.y * 0.89 - t * 1.65) * 0.28 * (1.0 + 0.35 * clamp(uTreb - 1.0, 0.0, 1.5));
    return (w1 + w2 + w3) * amp;
  }

  void main() {
    vUv = uv;
    float bassPulse = clamp(uBass - 1.0, 0.0, 1.5);
    float midPulse = clamp(uMid - 1.0, 0.0, 1.5);
    float amp = 1.45 + 0.72 * bassPulse + 0.36 * midPulse + 0.45 * uBeat;

    vec3 pos = position;
    float h = waveHeight(pos.xy, uTime, amp);
    float eps = 0.35;
    float hx = waveHeight(pos.xy + vec2(eps, 0.0), uTime, amp);
    float hy = waveHeight(pos.xy + vec2(0.0, eps), uTime, amp);
    vec3 n = normalize(vec3(h - hx, h - hy, eps));

    pos.z += h;
    vHeight = h;
    vNormalView = normalize(normalMatrix * n);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vDist = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const MESH_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uStroke;
  uniform float uBeat;
  uniform float uEnergy;

  varying vec2 vUv;
  varying float vHeight;
  varying float vDist;
  varying vec3 vNormalView;

  float wireLine(float coord, float w) {
    float f = abs(fract(coord - 0.5) - 0.5);
    return 1.0 - smoothstep(0.0, w, f);
  }

  void main() {
    float hNorm = clamp(vHeight * 0.28 + 0.5, 0.0, 1.0);
    vec3 baseTint = mix(uStroke * 0.32 + uColorA * 0.2, uColorB * 0.65, hNorm);
    baseTint = mix(baseTint, uColorC, smoothstep(0.62, 1.0, hNorm) * 0.7);

    // Pseudo-lighting & Fresnel sheen.
    vec3 lightDir = normalize(vec3(0.35, 0.78, 0.55));
    float diff = clamp(dot(vNormalView, lightDir), 0.0, 1.0);
    float fresnel = pow(max(0.0001, 1.0 - abs(vNormalView.z)), 2.2);

    float wx = wireLine(vUv.x * 48.0, 0.055);
    float wy = wireLine(vUv.y * 34.0, 0.055);
    float wire = max(wx, wy);

    vec3 wireCol = mix(uColorA, uColorC, hNorm) * (1.25 + 0.45 * uBeat + 0.22 * clamp(uEnergy - 1.0, 0.0, 1.5));
    vec3 col = baseTint * (0.45 + 0.75 * diff) + mix(uColorA, uColorB, hNorm) * fresnel * 0.55;
    col = mix(col, wireCol, wire * 0.85);

    float fog = smoothstep(42.0, 6.0, vDist);
    float edgeFade = smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x)
      * smoothstep(0.0, 0.12, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
    float alpha = clamp((0.68 + 0.32 * wire) * fog * edgeFade, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createFluidMeshBackdrop(): SceneLayer {
  let ctx: LayerContext | null = null;
  let skyMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let terrainMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const rng = mulberry32(hashSeed(layerCtx.seed, 'fluid-mesh'));
      const {a, b, c, stroke} = paletteColors(layerCtx.palette);

      skyMesh = createFullScreenQuad(SKY_FRAGMENT, {
        uColorA: {value: a},
        uColorB: {value: b},
        uColorC: {value: c},
        uStroke: {value: stroke},
        uAspect: {value: getAspect(layerCtx)},
        uTime: {value: 0},
        uBeat: {value: 0},
      }, -100);

      const terrainGeo = new THREE.PlaneGeometry(46, 34, 72, 48);
      const terrainMat = new THREE.ShaderMaterial({
        vertexShader: MESH_VERTEX,
        fragmentShader: MESH_FRAGMENT,
        uniforms: {
          uColorA: {value: a.clone()},
          uColorB: {value: b.clone()},
          uColorC: {value: c.clone()},
          uStroke: {value: stroke.clone()},
          uSeed: {value: rng() * 62.8},
          uTime: {value: 0},
          uBass: {value: 1},
          uMid: {value: 1},
          uTreb: {value: 1},
          uBeat: {value: 0},
          uEnergy: {value: 1},
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
      terrainMesh.rotation.x = -1.16;
      terrainMesh.position.set(0, -1.7, -11);
      terrainMesh.renderOrder = -50;

      layerCtx.group.add(skyMesh);
      layerCtx.group.add(terrainMesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !skyMesh || !terrainMesh) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;

      skyMesh.material.uniforms.uTime.value = t;
      skyMesh.material.uniforms.uBeat.value = frame.beat;

      const u = terrainMesh.material.uniforms;
      u.uTime.value = t;
      u.uBass.value = frame.bass;
      u.uMid.value = frame.mid;
      u.uTreb.value = frame.treb;
      u.uBeat.value = frame.beat;
      u.uEnergy.value = frame.energy;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      skyMesh = null;
      terrainMesh = null;
      ctx = null;
    },
  };
}
