import * as THREE from 'three';
import type {AudioAnalysis, AudioFrame, ThemePalette} from './types.ts';

export const DEFAULT_CAMERA_FOV_DEG = 50;
export const DEFAULT_CAMERA_Z = 10;
export const SPECTRUM_TEX_WIDTH = 64;

export const NEUTRAL_FRAME: AudioFrame = {
  bass: 1,
  mid: 1,
  treb: 1,
  energy: 1,
  beat: 0,
  spectrum: [],
};

export const FULLSCREEN_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export function getAudioFrame(ctx: {analysis: AudioAnalysis}, frameIndex: number): AudioFrame {
  const frames = ctx.analysis.frames;
  if (frames.length === 0) return NEUTRAL_FRAME;
  const idx = Math.max(0, Math.min(frames.length - 1, Math.floor(frameIndex)));
  return frames[idx] ?? NEUTRAL_FRAME;
}

export function getAspect(ctx: {width: number; height: number}): number {
  return ctx.width / Math.max(1, ctx.height);
}

export function sampleSpectrum(spectrum: number[], normPos: number): number {
  if (spectrum.length === 0) return 0;
  const clamped = Math.max(0, Math.min(1, normPos));
  const scaled = clamped * (spectrum.length - 1);
  const lo = Math.floor(scaled);
  const hi = Math.min(spectrum.length - 1, lo + 1);
  const frac = scaled - lo;
  const v = (spectrum[lo] ?? 0) * (1 - frac) + (spectrum[hi] ?? 0) * frac;
  return Math.max(0, Math.min(1, v));
}

export function paletteColors(palette: ThemePalette): {
  a: THREE.Color;
  b: THREE.Color;
  c: THREE.Color;
  stroke: THREE.Color;
  fill: THREE.Color;
} {
  const accents = palette.accents;
  const c0 = accents[0] ?? '#00f0ff';
  const c1 = accents[1] ?? c0;
  const c2 = accents[2] ?? c1;
  return {
    a: new THREE.Color(c0),
    b: new THREE.Color(c1),
    c: new THREE.Color(c2),
    stroke: new THREE.Color(palette.stroke || '#0b1026'),
    fill: new THREE.Color(palette.fill || '#f5fbff'),
  };
}

export function frustumAtZ(
  ctx: {width: number; height: number; camera?: THREE.PerspectiveCamera},
  worldZ: number,
): {width: number; height: number} {
  const fovDeg = ctx.camera ? ctx.camera.fov : DEFAULT_CAMERA_FOV_DEG;
  const camZ = ctx.camera ? ctx.camera.position.z : DEFAULT_CAMERA_Z;
  const dist = Math.max(0.5, camZ - worldZ);
  const height = 2 * dist * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2);
  return {width: height * getAspect(ctx), height};
}

export function createFullScreenQuad(
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  renderOrder = -100,
): THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const material = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX_SHADER,
    fragmentShader,
    uniforms,
    depthWrite: false,
    depthTest: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = renderOrder;
  mesh.frustumCulled = false;
  return mesh;
}

export function createSpectrumTexture(): {texture: THREE.DataTexture; data: Uint8Array} {
  const data = new Uint8Array(SPECTRUM_TEX_WIDTH * 4);
  const texture = new THREE.DataTexture(data, SPECTRUM_TEX_WIDTH, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return {texture, data};
}

export function updateSpectrumTexture(texture: THREE.DataTexture, data: Uint8Array, spectrum: number[]): void {
  for (let i = 0; i < SPECTRUM_TEX_WIDTH; i++) {
    const val = Math.round(sampleSpectrum(spectrum, i / (SPECTRUM_TEX_WIDTH - 1)) * 255);
    const off = i * 4;
    data[off] = val;
    data[off + 1] = val;
    data[off + 2] = val;
    data[off + 3] = 255;
  }
  texture.needsUpdate = true;
}

export function applyAdditiveBlending(mat: THREE.Material, transparentBackdrop: boolean): void {
  if (transparentBackdrop) {
    mat.blending = THREE.CustomBlending;
    mat.blendEquation = THREE.AddEquation;
    mat.blendSrc = THREE.SrcAlphaFactor;
    mat.blendDst = THREE.OneFactor;
    mat.blendEquationAlpha = THREE.AddEquation;
    mat.blendSrcAlpha = THREE.OneFactor;
    mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  } else {
    mat.blending = THREE.AdditiveBlending;
  }
}

export function disposeGroup(group: THREE.Group): void {
  const disposables = new Set<{dispose(): void}>();
  group.traverse((obj) => {
    const anyObj = obj as unknown as {
      isInstancedMesh?: boolean;
      dispose?: () => void;
      geometry?: {dispose(): void};
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.isInstancedMesh && typeof anyObj.dispose === 'function') {
      disposables.add(anyObj as {dispose(): void});
    }
    if (anyObj.geometry) disposables.add(anyObj.geometry);
    const mats = Array.isArray(anyObj.material)
      ? anyObj.material
      : anyObj.material
        ? [anyObj.material]
        : [];
    for (const mat of mats) {
      disposables.add(mat);
      const shaderMat = mat as THREE.ShaderMaterial;
      if (shaderMat.uniforms) {
        for (const u of Object.values(shaderMat.uniforms)) {
          if (u?.value && (u.value as THREE.Texture).isTexture) {
            disposables.add(u.value as THREE.Texture);
          }
        }
      }
      const stdMat = mat as THREE.MeshStandardMaterial;
      if (stdMat.map) disposables.add(stdMat.map);
      if (stdMat.alphaMap) disposables.add(stdMat.alphaMap);
      if (stdMat.emissiveMap) disposables.add(stdMat.emissiveMap);
    }
  });
  while (group.children.length > 0) {
    group.remove(group.children[0]);
  }
  for (const item of disposables) {
    item.dispose();
  }
}
