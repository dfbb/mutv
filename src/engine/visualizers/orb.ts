import * as THREE from 'three';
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

const ORB_VERTEX = /* glsl */ `
  uniform sampler2D uSpectrumTex;
  uniform float uTime;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreb;
  uniform float uBeat;

  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vDisp;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    vec3 dir = normalize(position);
    float freqCoord = clamp(abs(dir.y), 0.0, 1.0);
    float spec = texture2D(uSpectrumTex, vec2(freqCoord, 0.5)).r;

    float bassBoost = clamp(uBass - 1.0, 0.0, 1.5);
    float midBoost = clamp(uMid - 1.0, 0.0, 1.5);
    float trebBoost = clamp(uTreb - 1.0, 0.0, 1.5);

    float wave = sin(dir.x * 5.0 + uTime * 2.1) * cos(dir.y * 5.0 - uTime * 1.7)
      + 0.5 * sin(dir.z * 8.0 + uTime * 2.8);
    float disp = spec * 0.42
      + wave * (0.08 + 0.14 * spec + 0.09 * midBoost + 0.06 * trebBoost)
      + 0.09 * bassBoost + 0.11 * uBeat;

    vec3 displaced = position + normal * disp;
    vDisp = disp;
    vNormalView = normalize(normalMatrix * normal);
    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewPos = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const ORB_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uFill;
  uniform float uTime;
  uniform float uBeat;

  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying float vDisp;
  varying vec2 vUv;

  void main() {
    vec3 viewDir = normalize(vViewPos);
    float fresnel = pow(max(0.0001, 1.0 - max(0.0, dot(vNormalView, viewDir))), 2.2);
    float grad = 0.5 + 0.5 * sin(vUv.y * 6.283 + uTime * 0.9 + vDisp * 3.5);

    vec3 coreCol = mix(uColorA, uColorB, grad);
    coreCol = mix(coreCol, uColorC, clamp(vDisp * 1.4, 0.0, 1.0));
    vec3 rimCol = mix(uColorB, uFill, 0.52);

    vec3 col = coreCol * (0.34 + 0.45 * vDisp) + rimCol * fresnel * (1.2 + 0.55 * uBeat);
    float alpha = clamp(0.24 + fresnel * 0.72 + vDisp * 0.35, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createOrbVisualizer(): SceneLayer {
  let ctx: LayerContext | null = null;
  let core: THREE.Mesh<THREE.IcosahedronGeometry, THREE.ShaderMaterial> | null = null;
  let halo: THREE.Mesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial> | null = null;
  let specTex: THREE.DataTexture | null = null;
  let specData: Uint8Array | null = null;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const {a, b, c, fill} = paletteColors(layerCtx.palette);
      const view = frustumAtZ(layerCtx, -0.4);
      const radius = Math.min(view.width, view.height) * 0.22;

      const created = createSpectrumTexture();
      specTex = created.texture;
      specData = created.data;

      const coreGeo = new THREE.IcosahedronGeometry(radius, 5);
      const coreMat = new THREE.ShaderMaterial({
        vertexShader: ORB_VERTEX,
        fragmentShader: ORB_FRAGMENT,
        uniforms: {
          uSpectrumTex: {value: specTex},
          uColorA: {value: a},
          uColorB: {value: b},
          uColorC: {value: c},
          uFill: {value: fill},
          uTime: {value: 0},
          uBass: {value: 1},
          uMid: {value: 1},
          uTreb: {value: 1},
          uBeat: {value: 0},
        },
        transparent: true,
        depthWrite: false,
      });
      applyAdditiveBlending(coreMat, layerCtx.transparentBackdrop);

      core = new THREE.Mesh(coreGeo, coreMat);
      core.position.set(0, 0, -0.4);
      core.renderOrder = 10;

      const haloGeo = new THREE.IcosahedronGeometry(radius * 1.24, 2);
      const haloMat = new THREE.MeshBasicMaterial({
        color: c.clone(),
        wireframe: true,
        transparent: true,
        opacity: 0.26,
        depthWrite: false,
      });
      applyAdditiveBlending(haloMat, layerCtx.transparentBackdrop);
      halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.set(0, 0, -0.4);
      halo.renderOrder = 9;

      layerCtx.group.add(halo);
      layerCtx.group.add(core);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !core || !halo || !specTex || !specData) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;
      updateSpectrumTexture(specTex, specData, frame.spectrum);

      core.rotation.set(t * 0.14, t * 0.24, 0);
      const u = core.material.uniforms;
      u.uTime.value = t;
      u.uBass.value = frame.bass;
      u.uMid.value = frame.mid;
      u.uTreb.value = frame.treb;
      u.uBeat.value = frame.beat;

      const avgSpec = frame.spectrum.length > 0
        ? frame.spectrum.reduce((acc, v) => acc + v, 0) / frame.spectrum.length
        : 0;
      const haloScale = 1 + avgSpec * 0.22 + frame.beat * 0.08;
      halo.scale.setScalar(haloScale);
      halo.rotation.set(-t * 0.11, -t * 0.18, t * 0.06);
      halo.material.opacity = 0.2 + avgSpec * 0.26 + frame.beat * 0.14;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      core = null;
      halo = null;
      specTex = null;
      specData = null;
      ctx = null;
    },
  };
}
