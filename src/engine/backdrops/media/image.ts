import * as THREE from 'three';
import type {MediaBackdropContext, SceneLayer} from '../../types.ts';
import {FULLSCREEN_VERTEX_SHADER} from '../../sceneToolkit.ts';
import {
  TRANSITION_DURATION_SEC,
  computeKenBurnsTransform,
  computeSlideshowState,
  selectTransition,
} from './mediaMath.ts';
import {SLIDESHOW_FRAGMENT_SHADER, TRANSITION_IDS} from './transitions.ts';

type LoadedSlide = {
  texture: THREE.Texture;
  aspect: number;
};

function loadImageTexture(loader: THREE.TextureLoader, url: string): Promise<LoadedSlide> {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (texture) => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.wrapS = THREE.ClampToEdgeWrapping;
        texture.wrapT = THREE.ClampToEdgeWrapping;
        const img = texture.image as {width?: number; height?: number} | undefined;
        const aspect = img && img.width && img.height ? img.width / img.height : 1;
        resolve({texture, aspect});
      },
      undefined,
      () => reject(new Error(`Failed to load backdrop image: ${url}`)),
    );
  });
}

/**
 * Unified still-image Backdrop module.
 * Handles both single-image full-duration Ken Burns (N = 1) and multi-image
 * slideshows with deterministic GLSL transitions (N > 1).
 */
export function createImageBackdrop(): SceneLayer<MediaBackdropContext> {
  let ctx: MediaBackdropContext | null = null;
  let mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;
  let geometry: THREE.PlaneGeometry | null = null;
  let material: THREE.ShaderMaterial | null = null;
  let slides: LoadedSlide[] = [];

  return {
    async init(layerCtx: MediaBackdropContext) {
      ctx = layerCtx;
      if (layerCtx.bgImages.length === 0) {
        throw new Error('ImageBackdrop requires at least one image URL in ctx.bgImages.');
      }
      const loader = new THREE.TextureLoader();
      slides = await Promise.all(layerCtx.bgImages.map((url) => loadImageTexture(loader, url)));

      const screenAR = layerCtx.width / layerCtx.height;
      geometry = new THREE.PlaneGeometry(2, 2);
      material = new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERTEX_SHADER,
        fragmentShader: SLIDESHOW_FRAGMENT_SHADER,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          uTexA: {value: slides[0].texture},
          uTexB: {value: slides[Math.min(1, slides.length - 1)].texture},
          uFromTransform: {value: new THREE.Vector4(1, 1, 0, 0)},
          uToTransform: {value: new THREE.Vector4(1, 1, 0, 0)},
          uFromContain: {value: new THREE.Vector2(1, 1)},
          uToContain: {value: new THREE.Vector2(1, 1)},
          uFromBlurContain: {value: 0},
          uToBlurContain: {value: 0},
          uProgress: {value: 0},
          uTransId: {value: 0},
          uSeed: {value: layerCtx.seed % 10000},
          uAspect: {value: screenAR},
        },
      });
      mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = -100;
      layerCtx.group.add(mesh);
    },
    renderAt(frameIndex: number) {
      if (!ctx || !material || slides.length === 0) return;
      const screenAR = ctx.width / ctx.height;
      if (slides.length === 1) {
        const p = ctx.frameCount > 1 ? frameIndex / (ctx.frameCount - 1) : 0;
        const tf = computeKenBurnsTransform(slides[0].aspect, screenAR, p, 0);
        material.uniforms.uTexA.value = slides[0].texture;
        material.uniforms.uTexB.value = slides[0].texture;
        material.uniforms.uFromTransform.value.set(tf.scaleX, tf.scaleY, tf.offsetX, tf.offsetY);
        material.uniforms.uFromContain.value.set(tf.containScaleX, tf.containScaleY);
        material.uniforms.uFromBlurContain.value = tf.mode === 'blur-contain' ? 1 : 0;
        material.uniforms.uProgress.value = 0;
        material.uniforms.uTransId.value = 0;
        return;
      }

      const t = frameIndex / ctx.fps;
      const state = computeSlideshowState(t, slides.length, ctx.bgImageIntvl, TRANSITION_DURATION_SEC);
      const fromSlide = slides[state.fromIndex];
      const toSlide = slides[state.toIndex];
      const fromTf = computeKenBurnsTransform(fromSlide.aspect, screenAR, state.fromLocalProgress, state.transitionIndex);
      const toTf = computeKenBurnsTransform(toSlide.aspect, screenAR, state.toLocalProgress, state.transitionIndex + 1);
      const transName = selectTransition(ctx.transition, state.transitionIndex, ctx.seed);

      material.uniforms.uTexA.value = fromSlide.texture;
      material.uniforms.uTexB.value = toSlide.texture;
      material.uniforms.uFromTransform.value.set(fromTf.scaleX, fromTf.scaleY, fromTf.offsetX, fromTf.offsetY);
      material.uniforms.uToTransform.value.set(toTf.scaleX, toTf.scaleY, toTf.offsetX, toTf.offsetY);
      material.uniforms.uFromContain.value.set(fromTf.containScaleX, fromTf.containScaleY);
      material.uniforms.uToContain.value.set(toTf.containScaleX, toTf.containScaleY);
      material.uniforms.uFromBlurContain.value = fromTf.mode === 'blur-contain' ? 1 : 0;
      material.uniforms.uToBlurContain.value = toTf.mode === 'blur-contain' ? 1 : 0;
      material.uniforms.uProgress.value = state.progress;
      material.uniforms.uTransId.value = TRANSITION_IDS[transName] ?? 0;
    },
    dispose() {
      if (ctx && mesh) ctx.group.remove(mesh);
      geometry?.dispose();
      material?.dispose();
      for (const slide of slides) slide.texture.dispose();
      slides = [];
      mesh = null;
      geometry = null;
      material = null;
      ctx = null;
    },
  };
}
