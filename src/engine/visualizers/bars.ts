import * as THREE from 'three';
import type {LayerContext, SceneLayer} from '../types.ts';
import {applyAdditiveBlending, disposeGroup, frustumAtZ, getAudioFrame, paletteColors, sampleSpectrum} from '../sceneToolkit.ts';

const BAR_COUNT = 64;

const BAR_VERTEX = /* glsl */ `
  attribute float aLevel;
  attribute float aNormX;
  varying float vY;
  varying float vLevel;
  varying float vNormX;

  void main() {
    vY = uv.y;
    vLevel = aLevel;
    vNormX = aNormX;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const BAR_FRAGMENT = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform vec3 uFill;
  uniform float uBeat;

  varying float vY;
  varying float vLevel;
  varying float vNormX;

  void main() {
    vec3 baseCol = mix(uColorA, uColorB, vNormX);
    vec3 tipCol = mix(uColorC, uFill, 0.32 + 0.28 * vLevel);
    vec3 col = mix(baseCol, tipCol, smoothstep(0.15, 0.96, vY));
    float tipGlow = smoothstep(0.72, 1.0, vY) * (0.45 + 0.45 * vLevel);
    col += tipCol * tipGlow * (0.6 + 0.4 * uBeat);

    float alpha = (0.35 + 0.65 * smoothstep(0.0, 0.2, vY)) * (0.58 + 0.42 * vLevel);
    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`;

export function createBarsVisualizer(): SceneLayer {
  let ctx: LayerContext | null = null;
  let mesh: THREE.InstancedMesh<THREE.BoxGeometry, THREE.ShaderMaterial> | null = null;
  let levelAttr: THREE.InstancedBufferAttribute | null = null;
  let baseY = 0;
  let maxBarHeight = 1;
  let barWidth = 0.1;
  let spanWidth = 1;
  const dummy = new THREE.Object3D();

  return {
    async init(layerCtx: LayerContext) {
      ctx = layerCtx;
      const {a, b, c, fill} = paletteColors(layerCtx.palette);
      const view = frustumAtZ(layerCtx, 0);

      spanWidth = view.width * 0.84;
      const step = spanWidth / BAR_COUNT;
      barWidth = step * 0.66;
      maxBarHeight = view.height * 0.34;
      baseY = -view.height * 0.38;

      const geo = new THREE.BoxGeometry(1, 1, 0.28);
      geo.translate(0, 0.5, 0);

      const levels = new Float32Array(BAR_COUNT);
      const normXs = new Float32Array(BAR_COUNT);
      for (let i = 0; i < BAR_COUNT; i++) {
        normXs[i] = Math.abs((i + 0.5) / BAR_COUNT - 0.5) * 2;
      }
      levelAttr = new THREE.InstancedBufferAttribute(levels, 1);
      geo.setAttribute('aLevel', levelAttr);
      geo.setAttribute('aNormX', new THREE.InstancedBufferAttribute(normXs, 1));

      const mat = new THREE.ShaderMaterial({
        vertexShader: BAR_VERTEX,
        fragmentShader: BAR_FRAGMENT,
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
      applyAdditiveBlending(mat, layerCtx.transparentBackdrop);

      mesh = new THREE.InstancedMesh(geo, mat, BAR_COUNT);
      mesh.renderOrder = 10;
      mesh.frustumCulled = false;
      layerCtx.group.add(mesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !mesh || !levelAttr) return;
      const frame = getAudioFrame(ctx, frameIndex);
      const t = frameIndex / ctx.fps;
      const step = spanWidth / BAR_COUNT;
      const half = BAR_COUNT / 2;
      const energyLift = 0.88 + 0.16 * Math.min(2, Math.max(0, frame.energy - 1));
      const beatLift = 1 + 0.22 * frame.beat;

      for (let i = 0; i < BAR_COUNT; i++) {
        // Mirror around center so bass bins pulse from the middle outward, using all 64 bins.
        const distFromCenter = i < half ? half - 1 - i : i - half;
        const binOffset = i < half ? 0 : 1;
        const normPos = Math.min(1, (distFromCenter * 2 + binOffset) / (BAR_COUNT - 1));
        const spec = sampleSpectrum(frame.spectrum, normPos);
        const ripple = 0.04 + 0.025 * Math.sin(t * 2.2 + i * 0.35);
        const level = Math.max(0.03, Math.min(1, spec * energyLift * beatLift + ripple));

        levelAttr.setX(i, level);
        const x = -spanWidth / 2 + (i + 0.5) * step;
        dummy.position.set(x, baseY, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(barWidth, Math.max(0.06, level * maxBarHeight), 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      }

      levelAttr.needsUpdate = true;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.material.uniforms.uBeat.value = frame.beat;
    },
    dispose() {
      if (ctx) disposeGroup(ctx.group);
      mesh = null;
      levelAttr = null;
      ctx = null;
    },
  };
}
