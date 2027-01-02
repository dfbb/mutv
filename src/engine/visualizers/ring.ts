import * as THREE from 'three';
import type {LayerContext, SceneLayer} from '../types.ts';
import {applyAdditiveBlending, disposeGroup, frustumAtZ, getAudioFrame, paletteColors, sampleSpectrum} from '../sceneToolkit.ts';

const SEGMENT_COUNT = 64;

const SEG_VERTEX = /* glsl */ `
  attribute float aLevel;
  attribute float aAngleNorm;
  varying float vY;
  varying float vLevel;
  varying float vAngleNorm;

  void main() {
    vY = uv.y;
    vLevel = aLevel;
    vAngleNorm = aAngleNorm;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const SEG_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uFill;
  uniform float uBeat;

  varying float vY;
  varying float vLevel;
  varying float vAngleNorm;

  void main() {
    vec3 rim = vAngleNorm < 0.5
      ? mix(uColorA, uColorB, vAngleNorm * 2.0)
      : mix(uColorB, uColorC, (vAngleNorm - 0.5) * 2.0);
    vec3 col = mix(rim, uFill, smoothstep(0.65, 1.0, vY) * (0.35 + 0.4 * vLevel));
    float alpha = (0.42 + 0.58 * vLevel) * (0.72 + 0.28 * vY + 0.18 * uBeat);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

const HALO_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uTime;
  uniform float uBeat;
  uniform float uBass;
  varying vec2 vUv;

  void main() {
    vec2 p = vUv - 0.5;
    float ang = (atan(p.y, p.x + 1e-6) + 3.14159265) / 6.2831853;
    float swirl = fract(ang + uTime * 0.08);
    vec3 col = swirl < 0.5
      ? mix(uColorA, uColorB, swirl * 2.0)
      : mix(uColorB, uColorC, (swirl - 0.5) * 2.0);
    float pulse = 0.65 + 0.45 * uBeat + 0.25 * clamp(uBass - 1.0, 0.0, 1.5);
    gl_FragColor = vec4(col * pulse, clamp(0.45 + 0.35 * uBeat, 0.0, 1.0));
  }
`;

export function createRingVisualizer(): SceneLayer {
  let ctx: LayerContext | null = null;
  let bars: THREE.InstancedMesh<THREE.BoxGeometry, THREE.ShaderMaterial> | null = null;
  let halo: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial> | null = null;
  let levelAttr: THREE.InstancedBufferAttribute | null = null;
  let radius = 2;
  let maxLen = 1;
  let segWidth = 0.1;
  const dummy = new THREE.Object3D();

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const {a, b, c, fill} = paletteColors(layerCtx.palette);
      const view = frustumAtZ(layerCtx, 0);
      const minDim = Math.min(view.width, view.height);

      radius = minDim * 0.23;
      maxLen = minDim * 0.17;
      segWidth = (2 * Math.PI * radius) / SEGMENT_COUNT * 0.56;

      const segGeo = new THREE.BoxGeometry(1, 1, 0.18);
      segGeo.translate(0, 0.5, 0);
      const levels = new Float32Array(SEGMENT_COUNT);
      const angleNorms = new Float32Array(SEGMENT_COUNT);
      for (let i = 0; i < SEGMENT_COUNT; i++) {
        angleNorms[i] = i / SEGMENT_COUNT;
      }
      levelAttr = new THREE.InstancedBufferAttribute(levels, 1);
      segGeo.setAttribute('aLevel', levelAttr);
      segGeo.setAttribute('aAngleNorm', new THREE.InstancedBufferAttribute(angleNorms, 1));

      const segMat = new THREE.ShaderMaterial({
        vertexShader: SEG_VERTEX,
        fragmentShader: SEG_FRAGMENT,
        uniforms: {
          uColorA: {value: a},
          uColorB: {value: b},
          uColorC: {value: c},
          uFill: {value: fill},
          uBeat: {value: 0},
        },
        transparent: true,
        depthWrite: false,
      });
      applyAdditiveBlending(segMat, layerCtx.transparentBackdrop);

      bars = new THREE.InstancedMesh(segGeo, segMat, SEGMENT_COUNT);
      bars.renderOrder = 10;
      bars.frustumCulled = false;

      const haloGeo = new THREE.RingGeometry(radius * 0.89, radius * 0.99, 72);
      const haloMat = new THREE.ShaderMaterial({
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: HALO_FRAGMENT,
        uniforms: {
          uColorA: {value: a.clone()},
          uColorB: {value: b.clone()},
          uColorC: {value: c.clone()},
          uTime: {value: 0},
          uBeat: {value: 0},
          uBass: {value: 1},
        },
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      applyAdditiveBlending(haloMat, layerCtx.transparentBackdrop);
      halo = new THREE.Mesh(haloGeo, haloMat);
      halo.renderOrder = 9;

      layerCtx.group.add(halo);
      layerCtx.group.add(bars);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !bars || !halo || !levelAttr) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;
      const bassBoost = Math.max(0, Math.min(1.5, frame.bass - 1));
      const dynamicR = radius * (1 + 0.08 * bassBoost + 0.08 * frame.beat);
      const rotOffset = t * 0.16;

      for (let i = 0; i < SEGMENT_COUNT; i++) {
        const angle = (i / SEGMENT_COUNT) * Math.PI * 2 + rotOffset;
        const spec = sampleSpectrum(frame.spectrum, i / (SEGMENT_COUNT - 1));
        const level = Math.max(0.05, Math.min(1, spec * (1 + 0.25 * frame.beat) + 0.04));
        levelAttr.setX(i, level);

        dummy.position.set(Math.cos(angle) * dynamicR, Math.sin(angle) * dynamicR, 0);
        dummy.rotation.set(0, 0, angle - Math.PI / 2);
        dummy.scale.set(segWidth, Math.max(0.08, level * maxLen), 1);
        dummy.updateMatrix();
        bars.setMatrixAt(i, dummy.matrix);
      }
      levelAttr.needsUpdate = true;
      bars.instanceMatrix.needsUpdate = true;
      bars.material.uniforms.uBeat.value = frame.beat;

      const haloScale = 1 + 0.08 * bassBoost + 0.08 * frame.beat;
      halo.scale.set(haloScale, haloScale, 1);
      halo.material.uniforms.uTime.value = t;
      halo.material.uniforms.uBeat.value = frame.beat;
      halo.material.uniforms.uBass.value = frame.bass;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      bars = null;
      halo = null;
      levelAttr = null;
      ctx = null;
    },
  };
}
