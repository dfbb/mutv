import * as THREE from 'three';
import type {LayerContext, SceneLayer} from '../types.ts';
import {applyAdditiveBlending, disposeGroup, frustumAtZ, getAudioFrame, paletteColors, sampleSpectrum} from '../sceneToolkit.ts';

const SEGMENTS = 128;

const WAVE_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uFill;
  uniform float uBeat;
  uniform float uEnergy;
  varying vec2 vUv;

  void main() {
    float edgeDist = abs(vUv.y - 0.5) * 2.0;
    float core = exp(-edgeDist * edgeDist * 6.5);
    float glow = smoothstep(1.0, 0.0, edgeDist) * 0.65;

    vec3 grad = vUv.x < 0.5
      ? mix(uColorA, uColorB, vUv.x * 2.0)
      : mix(uColorB, uColorC, (vUv.x - 0.5) * 2.0);
    vec3 col = mix(grad, uFill, core * 0.58);

    float hFade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
    float boost = 0.85 + 0.45 * uBeat + 0.22 * clamp(uEnergy - 1.0, 0.0, 1.5);
    gl_FragColor = vec4(col * boost, clamp((core + glow) * hFade, 0.0, 1.0));
  }
`;

export function createWaveVisualizer(): SceneLayer {
  let ctx: LayerContext | null = null;
  let ribbon: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> | null = null;
  let posAttr: THREE.BufferAttribute | null = null;
  let spanW = 1;
  let baseY = 0;
  let maxAmp = 1;

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const {a, b, c, fill} = paletteColors(layerCtx.palette);
      const view = frustumAtZ(layerCtx, 0);

      spanW = view.width * 0.88;
      baseY = -view.height * 0.24;
      maxAmp = view.height * 0.16;

      const vertCount = (SEGMENTS + 1) * 2;
      const positions = new Float32Array(vertCount * 3);
      const uvs = new Float32Array(vertCount * 2);
      const indices: number[] = [];

      for (let i = 0; i <= SEGMENTS; i++) {
        const u = i / SEGMENTS;
        const x = (u - 0.5) * spanW;
        positions[i * 6] = x;
        positions[i * 6 + 1] = baseY - 0.1;
        positions[i * 6 + 2] = 0;
        positions[i * 6 + 3] = x;
        positions[i * 6 + 4] = baseY + 0.1;
        positions[i * 6 + 5] = 0;

        uvs[i * 4] = u;
        uvs[i * 4 + 1] = 0;
        uvs[i * 4 + 2] = u;
        uvs[i * 4 + 3] = 1;

        if (i < SEGMENTS) {
          const v0 = i * 2;
          indices.push(v0, v0 + 1, v0 + 2, v0 + 1, v0 + 3, v0 + 2);
        }
      }

      const geo = new THREE.BufferGeometry();
      posAttr = new THREE.BufferAttribute(positions, 3);
      geo.setAttribute('position', posAttr);
      geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geo.setIndex(indices);

      const mat = new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: WAVE_FRAGMENT,
        uniforms: {
          uColorA: {value: a},
          uColorB: {value: b},
          uColorC: {value: c},
          uFill: {value: fill},
          uBeat: {value: 0},
          uEnergy: {value: 1},
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      applyAdditiveBlending(mat, layerCtx.transparentBackdrop);

      ribbon = new THREE.Mesh(geo, mat);
      ribbon.renderOrder = 10;
      ribbon.frustumCulled = false;
      layerCtx.group.add(ribbon);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !ribbon || !posAttr) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;
      const energyGain = 0.85 + 0.35 * Math.min(2, Math.max(0, frame.energy - 1));
      const baseHalf = 0.08 + 0.1 * frame.beat;

      for (let i = 0; i <= SEGMENTS; i++) {
        const u = i / SEGMENTS;
        const mirrorU = Math.abs(u - 0.5) * 2;
        const spec = sampleSpectrum(frame.spectrum, mirrorU);
        const envelope = Math.sin(u * Math.PI);
        const carrier = Math.sin(u * 26.0 + t * 4.4) * 0.65 + Math.cos(u * 48.0 - t * 6.2) * 0.35;
        const y = baseY + carrier * envelope * spec * maxAmp * energyGain * (1 + 0.25 * frame.beat);
        const halfThick = baseHalf + spec * maxAmp * 0.28 * envelope;
        const z = Math.sin(u * 8.0 + t * 1.4) * 0.25;

        posAttr.setY(i * 2, y - halfThick);
        posAttr.setZ(i * 2, z);
        posAttr.setY(i * 2 + 1, y + halfThick);
        posAttr.setZ(i * 2 + 1, z);
      }
      posAttr.needsUpdate = true;

      ribbon.material.uniforms.uBeat.value = frame.beat;
      ribbon.material.uniforms.uEnergy.value = frame.energy;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      ribbon = null;
      posAttr = null;
      ctx = null;
    },
  };
}
