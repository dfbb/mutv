import * as THREE from 'three';
import {beatStyle} from '../../lib/beatLevels.mjs';
import {FULLSCREEN_VERTEX_SHADER} from '../sceneToolkit.ts';
import type {
  AudioFrame,
  PostEffectPass,
  PostEffectRenderArgs,
  ThemePalette,
} from '../types.ts';
import {
  BLOOM_BLUR_FRAGMENT,
  BLOOM_BRIGHT_FRAGMENT,
  BLOOM_COMPOSITE_FRAGMENT,
  CRT_FRAGMENT,
  FILM_FRAGMENT,
  PASSTHROUGH_FRAGMENT,
} from './postShaders.ts';

function makeQuadMaterial(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX_SHADER,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    transparent: false,
    blending: THREE.NoBlending,
  });
}

function makeTarget(width: number, height: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    colorSpace: THREE.LinearSRGBColorSpace,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
  });
}

/**
 * Deep Post Effect pipeline module owning primary scene-to-target rendering,
 * beat-driven grading, and fullscreen quad blitting for all Post Effect adapters.
 */
export class PostPipeline {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly quadMatPlaceholder = new THREE.MeshBasicMaterial();
  private readonly quad: THREE.Mesh<THREE.PlaneGeometry, THREE.Material>;
  private inputTarget: THREE.WebGLRenderTarget;
  private pass: PostEffectPass | null = null;

  constructor(renderer: THREE.WebGLRenderer, width: number, height: number) {
    this.renderer = renderer;
    this.inputTarget = makeTarget(width, height);
    this.quad = new THREE.Mesh(this.quadGeo, this.quadMatPlaceholder);
    this.quadScene.add(this.quad);
  }

  resize(width: number, height: number): void {
    this.inputTarget.setSize(Math.max(1, width), Math.max(1, height));
  }

  async setPass(
    pass: PostEffectPass,
    initArgs: {
      width: number;
      height: number;
      palette: ThemePalette;
      transparentBackdrop: boolean;
      beatReactive: boolean;
      seed: number;
    },
  ): Promise<void> {
    this.pass?.dispose();
    this.pass = null;
    await pass.init({renderer: this.renderer, ...initArgs});
    this.pass = pass;
  }

  clearPass(): void {
    this.pass?.dispose();
    this.pass = null;
  }

  render(args: {
    scene: THREE.Scene;
    camera: THREE.Camera;
    frameIndex: number;
    frame: AudioFrame;
    width: number;
    height: number;
    fps: number;
    transparentBackdrop: boolean;
  }): void {
    if (!this.pass) return;
    this.renderer.setRenderTarget(this.inputTarget);
    this.renderer.clear();
    this.renderer.render(args.scene, args.camera);

    const mod = beatStyle(args.frame);
    this.pass.render({
      inputTexture: this.inputTarget.texture,
      frameIndex: args.frameIndex,
      frame: args.frame,
      width: args.width,
      height: args.height,
      fps: args.fps,
      transparentBackdrop: args.transparentBackdrop,
      brightness: mod.brightness,
      saturate: mod.saturate,
      blit: (material: THREE.Material, target: THREE.WebGLRenderTarget | null = null, clear = true) => {
        this.quad.material = material;
        this.renderer.setRenderTarget(target);
        if (clear) this.renderer.clear();
        this.renderer.render(this.quadScene, this.quadCam);
      },
    });
  }

  dispose(): void {
    this.pass?.dispose();
    this.pass = null;
    this.quadScene.remove(this.quad);
    this.quadGeo.dispose();
    this.quadMatPlaceholder.dispose();
    this.inputTarget.dispose();
  }
}

export function createNonePass(): PostEffectPass {
  let material: THREE.ShaderMaterial | null = null;
  return {
    init({transparentBackdrop}) {
      material = makeQuadMaterial(PASSTHROUGH_FRAGMENT, {
        uInput: {value: null},
        uTransparent: {value: transparentBackdrop ? 1 : 0},
        uBrightness: {value: 1},
        uSaturate: {value: 1},
      });
    },
    render({inputTexture, transparentBackdrop, brightness, saturate, blit}: PostEffectRenderArgs) {
      if (!material) return;
      material.uniforms.uInput.value = inputTexture;
      material.uniforms.uTransparent.value = transparentBackdrop ? 1 : 0;
      material.uniforms.uBrightness.value = brightness;
      material.uniforms.uSaturate.value = saturate;
      blit(material, null, true);
    },
    dispose() {
      material?.dispose();
      material = null;
    },
  };
}

export function createBloomPass(): PostEffectPass {
  let brightMat: THREE.ShaderMaterial | null = null;
  let blurMat: THREE.ShaderMaterial | null = null;
  let compMat: THREE.ShaderMaterial | null = null;
  let brightTarget: THREE.WebGLRenderTarget | null = null;
  let blurA: THREE.WebGLRenderTarget | null = null;
  let blurB: THREE.WebGLRenderTarget | null = null;
  let halfW = 1;
  let halfH = 1;

  return {
    init({width, height, transparentBackdrop}) {
      halfW = Math.max(1, Math.floor(width / 2));
      halfH = Math.max(1, Math.floor(height / 2));
      brightMat = makeQuadMaterial(BLOOM_BRIGHT_FRAGMENT, {
        uInput: {value: null},
        uThreshold: {value: 0.62},
        uKnee: {value: 0.2},
      });
      blurMat = makeQuadMaterial(BLOOM_BLUR_FRAGMENT, {
        uInput: {value: null},
        uDirection: {value: new THREE.Vector2(1 / halfW, 0)},
      });
      compMat = makeQuadMaterial(BLOOM_COMPOSITE_FRAGMENT, {
        uBase: {value: null},
        uBloom: {value: null},
        uStrength: {value: 0.72},
        uTransparent: {value: transparentBackdrop ? 1 : 0},
        uBrightness: {value: 1},
        uSaturate: {value: 1},
      });
      brightTarget = makeTarget(halfW, halfH);
      blurA = makeTarget(halfW, halfH);
      blurB = makeTarget(halfW, halfH);
    },
    render({inputTexture, frame, transparentBackdrop, brightness, saturate, blit}: PostEffectRenderArgs) {
      if (!brightMat || !blurMat || !compMat || !brightTarget || !blurA || !blurB) return;

      brightMat.uniforms.uInput.value = inputTexture;
      blit(brightMat, brightTarget, true);

      blurMat.uniforms.uInput.value = brightTarget.texture;
      blurMat.uniforms.uDirection.value.set(1.5 / halfW, 0);
      blit(blurMat, blurA, false);

      blurMat.uniforms.uInput.value = blurA.texture;
      blurMat.uniforms.uDirection.value.set(0, 1.5 / halfH);
      blit(blurMat, blurB, false);

      compMat.uniforms.uBase.value = inputTexture;
      compMat.uniforms.uBloom.value = blurB.texture;
      compMat.uniforms.uStrength.value = 0.65 + 0.35 * frame.beat;
      compMat.uniforms.uTransparent.value = transparentBackdrop ? 1 : 0;
      compMat.uniforms.uBrightness.value = brightness;
      compMat.uniforms.uSaturate.value = saturate;
      blit(compMat, null, true);
    },
    dispose() {
      brightMat?.dispose();
      blurMat?.dispose();
      compMat?.dispose();
      brightTarget?.dispose();
      blurA?.dispose();
      blurB?.dispose();
      brightMat = null;
      blurMat = null;
      compMat = null;
      brightTarget = null;
      blurA = null;
      blurB = null;
    },
  };
}

export function createFilmPass(): PostEffectPass {
  let material: THREE.ShaderMaterial | null = null;
  return {
    init({transparentBackdrop, seed}) {
      material = makeQuadMaterial(FILM_FRAGMENT, {
        uInput: {value: null},
        uFrame: {value: 0},
        uSeed: {value: seed % 10000},
        uTransparent: {value: transparentBackdrop ? 1 : 0},
        uBrightness: {value: 1},
        uSaturate: {value: 1},
      });
    },
    render({inputTexture, frameIndex, transparentBackdrop, brightness, saturate, blit}: PostEffectRenderArgs) {
      if (!material) return;
      material.uniforms.uInput.value = inputTexture;
      material.uniforms.uFrame.value = frameIndex;
      material.uniforms.uTransparent.value = transparentBackdrop ? 1 : 0;
      material.uniforms.uBrightness.value = brightness;
      material.uniforms.uSaturate.value = saturate;
      blit(material, null, true);
    },
    dispose() {
      material?.dispose();
      material = null;
    },
  };
}

export function createCrtPass(): PostEffectPass {
  let material: THREE.ShaderMaterial | null = null;
  return {
    init({height, transparentBackdrop}) {
      material = makeQuadMaterial(CRT_FRAGMENT, {
        uInput: {value: null},
        uHeight: {value: height},
        uBeat: {value: 0},
        uTransparent: {value: transparentBackdrop ? 1 : 0},
        uBrightness: {value: 1},
        uSaturate: {value: 1},
      });
    },
    render({inputTexture, frame, height, transparentBackdrop, brightness, saturate, blit}: PostEffectRenderArgs) {
      if (!material) return;
      material.uniforms.uInput.value = inputTexture;
      material.uniforms.uHeight.value = height;
      material.uniforms.uBeat.value = frame.beat;
      material.uniforms.uTransparent.value = transparentBackdrop ? 1 : 0;
      material.uniforms.uBrightness.value = brightness;
      material.uniforms.uSaturate.value = saturate;
      blit(material, null, true);
    },
    dispose() {
      material?.dispose();
      material = null;
    },
  };
}
