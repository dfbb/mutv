import * as THREE from 'three';
import {proceduralBackdrops} from './registries/proceduralBackdrops.ts';
import {mediaBackdrops} from './registries/mediaBackdrops.ts';
import {visualizers} from './registries/visualizers.ts';
import {lyricStyles} from './registries/lyricStyles.ts';
import {postEffects} from './registries/postEffects.ts';
import {PostPipeline} from './post/passes.ts';
import {createAttributionOverlay, type AttributionOverlay} from './attribution.ts';
import {DEFAULT_CAMERA_FOV_DEG, DEFAULT_CAMERA_Z, getAudioFrame} from './sceneToolkit.ts';
import type {
  AttributionCredits,
  AudioAnalysis,
  BaseLayerContext,
  EngineConfig,
  EngineMeta,
  EngineOptions,
  LyricStageContext,
  MediaBackdropContext,
  PreviewVideoTransport,
  SceneLayer,
} from './types.ts';

export type EngineInvalidationPlan = {
  resized: boolean;
  rebuildBackdrop: boolean;
  rebuildVisualizer: boolean;
  rebuildLyrics: boolean;
  rebuildAttribution: boolean;
  rebuildPost: boolean;
};

function sameStringList(a?: string[], b?: string[]): boolean {
  const aa = a ?? [];
  const bb = b ?? [];
  if (aa.length !== bb.length) return false;
  for (let i = 0; i < aa.length; i++) {
    if (aa[i] !== bb[i]) return false;
  }
  return true;
}

function sameAttribution(a?: AttributionCredits | null, b?: AttributionCredits | null): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.provider === b.provider && sameStringList(a.authors, b.authors);
}

/**
 * Complete config diff owned directly beside MutvEngine's mount* methods.
 * Covers every EngineConfig field consumed by backdrops, visualizers, lyrics,
 * attribution, and post effects so updateConfig never leaves stale GPU state.
 */
export function diffEngineConfig(prev: EngineConfig, next: EngineConfig): EngineInvalidationPlan {
  const resized = prev.width !== next.width || prev.height !== next.height;
  const paletteChanged =
    prev.palette.fill !== next.palette.fill ||
    prev.palette.stroke !== next.palette.stroke ||
    !sameStringList(prev.palette.accents, next.palette.accents);
  const textChanged =
    prev.textStyle.fontFamily !== next.textStyle.fontFamily ||
    prev.textStyle.fontUrl !== next.textStyle.fontUrl ||
    prev.textStyle.fontScale !== next.textStyle.fontScale ||
    prev.textStyle.fgColor !== next.textStyle.fgColor ||
    prev.textStyle.bgColor !== next.textStyle.bgColor;
  const seedChanged = prev.seed !== next.seed;
  const timingChanged =
    prev.fps !== next.fps ||
    prev.durationSec !== next.durationSec ||
    prev.frameCount !== next.frameCount ||
    prev.analysis !== next.analysis;

  return {
    resized,
    rebuildBackdrop:
      resized ||
      paletteChanged ||
      seedChanged ||
      timingChanged ||
      prev.backdropMode !== next.backdropMode ||
      prev.backdrop !== next.backdrop ||
      prev.transition !== next.transition ||
      prev.bgImageIntvl !== next.bgImageIntvl ||
      prev.bgVideo !== next.bgVideo ||
      !sameStringList(prev.bgImages, next.bgImages) ||
      !sameStringList(prev.videoClips, next.videoClips) ||
      prev.beatReactive !== next.beatReactive ||
      prev.transparentBackdrop !== next.transparentBackdrop,
    rebuildVisualizer:
      resized ||
      paletteChanged ||
      seedChanged ||
      timingChanged ||
      prev.visualizer !== next.visualizer ||
      prev.transparentBackdrop !== next.transparentBackdrop,
    rebuildLyrics:
      resized ||
      paletteChanged ||
      textChanged ||
      seedChanged ||
      timingChanged ||
      prev.lyricStyle !== next.lyricStyle ||
      prev.title !== next.title ||
      prev.subtitle !== next.subtitle ||
      prev.credit !== next.credit ||
      prev.lyricOffset !== next.lyricOffset ||
      prev.lyrics !== next.lyrics ||
      prev.beatReactive !== next.beatReactive ||
      prev.transparentBackdrop !== next.transparentBackdrop,
    rebuildAttribution:
      resized ||
      !sameAttribution(prev.attribution, next.attribution),
    rebuildPost:
      resized ||
      paletteChanged ||
      seedChanged ||
      prev.post !== next.post ||
      prev.beatReactive !== next.beatReactive ||
      prev.transparentBackdrop !== next.transparentBackdrop ||
      prev.noGpuFallback !== next.noGpuFallback,
  };
}

function neutralizeAnalysis(analysis: AudioAnalysis): AudioAnalysis {
  return {
    ...analysis,
    frames: analysis.frames.map((f) => ({
      ...f,
      bass: 1,
      mid: 1,
      treb: 1,
      energy: 1,
      beat: 0,
    })),
  };
}

function detectSoftwareRenderer(gl: WebGLRenderingContext | WebGL2RenderingContext, forcedFlag: boolean) {
  let rendererName = 'unknown';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) {
      rendererName = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? 'unknown');
    } else {
      rendererName = String(gl.getParameter(gl.RENDERER) ?? 'unknown');
    }
  } catch {
    rendererName = 'unknown';
  }
  const isSoftware = forcedFlag || /swiftshader|llvmpipe|software/i.test(rendererName);
  return {rendererName, isSoftware};
}

async function loadExplicitFont(config: EngineConfig): Promise<void> {
  const {fontUrl, fontFamily} = config.textStyle;
  if (!fontUrl || !fontFamily) return;
  const face = new FontFace(fontFamily, `url("${fontUrl}")`);
  const loaded = await face.load();
  (document.fonts as unknown as {add(fontFace: FontFace): void}).add(loaded);
  await document.fonts.ready;
}

export class MutvEngine {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly attributionScene = new THREE.Scene();
  private readonly attributionCamera: THREE.OrthographicCamera;
  private readonly backdropGroup = new THREE.Group();
  private readonly visualizerGroup = new THREE.Group();
  private readonly lyricGroup = new THREE.Group();
  private readonly attributionGroup = new THREE.Group();
  private readonly postPipeline: PostPipeline;
  private pixels: Uint8Array;
  private config: EngineConfig;
  private readonly beforeInit?: (config: EngineConfig) => Promise<void>;
  private readonly forcedSoftware: boolean;

  private backdropLayer: SceneLayer<BaseLayerContext> | SceneLayer<MediaBackdropContext> | null = null;
  private visualizerLayer: SceneLayer<BaseLayerContext> | null = null;
  private lyricLayer: SceneLayer<LyricStageContext> | null = null;
  private attributionOverlay: AttributionOverlay | null = null;
  private videoTransport: PreviewVideoTransport | null = null;
  private meta: EngineMeta | null = null;
  private updateGen = 0;
  private updateQueue: Promise<unknown> = Promise.resolve();

  constructor(options: EngineOptions) {
    this.config = options.config;
    this.beforeInit = options.beforeInit;
    this.forcedSoftware = Boolean(options.softwareWebGL);

    THREE.ColorManagement.enabled = true;

    const {width, height, transparentBackdrop} = this.config;
    this.renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
    });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x000000, transparentBackdrop ? 0 : 1);

    this.camera = new THREE.PerspectiveCamera(DEFAULT_CAMERA_FOV_DEG, width / height, 0.1, 1000);
    this.camera.position.set(0, 0, DEFAULT_CAMERA_Z);

    this.attributionCamera = new THREE.OrthographicCamera(
      -width / 2, width / 2, height / 2, -height / 2, -100, 100,
    );

    this.scene.add(this.backdropGroup);
    this.scene.add(this.visualizerGroup);
    this.scene.add(this.lyricGroup);
    this.attributionScene.add(this.attributionGroup);

    this.postPipeline = new PostPipeline(this.renderer, width, height);
    this.pixels = new Uint8Array(width * height * 4);
  }

  private makeBaseCtx(group: THREE.Group, analysis: AudioAnalysis): BaseLayerContext {
    return {
      width: this.config.width,
      height: this.config.height,
      fps: this.config.fps,
      durationSec: this.config.durationSec,
      frameCount: this.config.frameCount,
      camera: this.camera,
      group,
      palette: this.config.palette,
      analysis,
      beatReactive: this.config.beatReactive,
      transparentBackdrop: this.config.transparentBackdrop,
      seed: this.config.seed,
    };
  }

  private makeMediaBackdropCtx(
    group: THREE.Group,
    analysis: AudioAnalysis,
    onVideoTransport: (transport: PreviewVideoTransport) => void,
  ): MediaBackdropContext {
    return {
      ...this.makeBaseCtx(group, analysis),
      bgImages: this.config.bgImages,
      bgImageIntvl: this.config.bgImageIntvl,
      bgVideo: this.config.bgVideo,
      videoClips: this.config.videoClips,
      transition: this.config.transition,
      onVideoTransport,
    };
  }

  private makeLyricCtx(group: THREE.Group, analysis: AudioAnalysis): LyricStageContext {
    return {
      ...this.makeBaseCtx(group, analysis),
      lyrics: this.config.lyrics,
      title: this.config.title,
      subtitle: this.config.subtitle,
      credit: this.config.credit,
      textStyle: this.config.textStyle,
    };
  }

  private async mountBackdrop(modulatedAnalysis: AudioAnalysis, gen: number): Promise<void> {
    this.backdropLayer?.dispose();
    this.backdropGroup.clear();
    this.backdropLayer = null;
    this.videoTransport = null;
    if (this.config.transparentBackdrop) return;

    const stagingGroup = new THREE.Group();
    let capturedTransport: PreviewVideoTransport | null = null;
    let layer: SceneLayer<BaseLayerContext> | SceneLayer<MediaBackdropContext>;

    if (this.config.backdropMode === 'procedural') {
      const factory = proceduralBackdrops[this.config.backdrop];
      if (!factory) {
        throw new Error(`Unknown backdrop "${this.config.backdrop}" (mode: procedural)`);
      }
      const procLayer = factory();
      await procLayer.init(this.makeBaseCtx(stagingGroup, modulatedAnalysis));
      layer = procLayer;
    } else {
      const factory = mediaBackdrops[this.config.backdropMode];
      if (!factory) {
        throw new Error(`Unknown backdrop "${this.config.backdrop}" (mode: ${this.config.backdropMode})`);
      }
      const mediaLayer = factory();
      await mediaLayer.init(
        this.makeMediaBackdropCtx(stagingGroup, modulatedAnalysis, (t) => {
          capturedTransport = t;
        }),
      );
      layer = mediaLayer;
    }

    if (gen !== this.updateGen) {
      layer.dispose();
      stagingGroup.clear();
      return;
    }
    while (stagingGroup.children.length > 0) this.backdropGroup.add(stagingGroup.children[0]);
    this.backdropLayer = layer;
    this.videoTransport = capturedTransport;
  }

  private async mountVisualizer(reactiveAnalysis: AudioAnalysis, gen: number): Promise<void> {
    this.visualizerLayer?.dispose();
    this.visualizerGroup.clear();
    this.visualizerLayer = null;
    const visualizerFactory = visualizers[this.config.visualizer];
    if (!visualizerFactory) throw new Error(`Unknown visualizer "${this.config.visualizer}"`);
    const stagingGroup = new THREE.Group();
    const layer = visualizerFactory();
    await layer.init(this.makeBaseCtx(stagingGroup, reactiveAnalysis));
    if (gen !== this.updateGen) {
      layer.dispose();
      stagingGroup.clear();
      return;
    }
    while (stagingGroup.children.length > 0) this.visualizerGroup.add(stagingGroup.children[0]);
    this.visualizerLayer = layer;
  }

  private async mountLyrics(modulatedAnalysis: AudioAnalysis, gen: number): Promise<void> {
    this.lyricLayer?.dispose();
    this.lyricGroup.clear();
    this.lyricLayer = null;
    const lyricFactory = lyricStyles[this.config.lyricStyle];
    if (!lyricFactory) throw new Error(`Unknown lyric style "${this.config.lyricStyle}"`);
    const stagingGroup = new THREE.Group();
    const layer = lyricFactory();
    await layer.init(this.makeLyricCtx(stagingGroup, modulatedAnalysis));
    if (gen !== this.updateGen) {
      layer.dispose();
      stagingGroup.clear();
      return;
    }
    while (stagingGroup.children.length > 0) this.lyricGroup.add(stagingGroup.children[0]);
    this.lyricLayer = layer;
  }

  private mountAttribution(): void {
    this.attributionOverlay?.dispose();
    this.attributionGroup.clear();
    this.attributionOverlay = null;
    const attr = this.config.attribution;
    if (!attr || !attr.provider.trim()) return;
    this.attributionOverlay = createAttributionOverlay(attr, this.config.width, this.config.height);
    this.attributionGroup.add(this.attributionOverlay.mesh);
  }

  private async mountPost(isSoftware: boolean, rendererName: string, gen: number): Promise<{effectivePost: string; bloomDegraded: boolean}> {
    this.postPipeline.clearPass();
    let effectivePost = this.config.post;
    let bloomDegraded = false;
    if (isSoftware && effectivePost === 'bloom' && !this.config.noGpuFallback) {
      effectivePost = 'none';
      bloomDegraded = true;
      console.warn(`Software WebGL detected (${rendererName}); downgraded post effect bloom -> none. Pass --no-gpu-fallback to keep bloom.`);
    }
    const postFactory = postEffects[effectivePost];
    if (!postFactory) throw new Error(`Unknown post effect "${effectivePost}"`);
    const pass = postFactory();
    await this.postPipeline.setPass(pass, {
      width: this.config.width,
      height: this.config.height,
      palette: this.config.palette,
      transparentBackdrop: this.config.transparentBackdrop,
      beatReactive: this.config.beatReactive,
      seed: this.config.seed,
    });
    if (gen !== this.updateGen) {
      this.postPipeline.clearPass();
      return {effectivePost, bloomDegraded};
    }
    return {effectivePost, bloomDegraded};
  }

  async init(): Promise<EngineMeta> {
    const gen = ++this.updateGen;
    const gl = this.renderer.getContext();
    const {rendererName, isSoftware} = detectSoftwareRenderer(gl, this.forcedSoftware);

    // Strict font gate before any layer init(), Canvas2D measurement, or texture baking.
    await loadExplicitFont(this.config);
    if (this.beforeInit) {
      await this.beforeInit(this.config);
    }

    const reactiveAnalysis = this.config.analysis;
    const modulatedAnalysis = this.config.beatReactive
      ? reactiveAnalysis
      : neutralizeAnalysis(reactiveAnalysis);

    await this.mountBackdrop(modulatedAnalysis, gen);
    await this.mountVisualizer(reactiveAnalysis, gen);
    await this.mountLyrics(modulatedAnalysis, gen);
    this.mountAttribution();
    const {effectivePost, bloomDegraded} = await this.mountPost(isSoftware, rendererName, gen);

    this.meta = {
      width: this.config.width,
      height: this.config.height,
      fps: this.config.fps,
      frameCount: this.config.frameCount,
      renderer: rendererName,
      isSoftware,
      effectivePost,
      bloomDegraded,
    };
    return this.meta;
  }

  updateConfig(patch: Partial<EngineConfig>): Promise<EngineMeta> {
    const gen = ++this.updateGen;
    const task = this.updateQueue.then(async () => {
      if (gen !== this.updateGen && this.meta) return this.meta;
      const prev = this.config;
      const next: EngineConfig = {
        ...prev,
        ...patch,
        palette: patch.palette
          ? {fill: patch.palette.fill, stroke: patch.palette.stroke, accents: [...patch.palette.accents]}
          : prev.palette,
        textStyle: patch.textStyle ? {...prev.textStyle, ...patch.textStyle} : prev.textStyle,
      };
      const plan = diffEngineConfig(prev, next);
      this.config = next;

      if (plan.resized) {
        this.renderer.setSize(next.width, next.height, false);
        this.camera.aspect = next.width / next.height;
        this.camera.updateProjectionMatrix();
        this.attributionCamera.left = -next.width / 2;
        this.attributionCamera.right = next.width / 2;
        this.attributionCamera.top = next.height / 2;
        this.attributionCamera.bottom = -next.height / 2;
        this.attributionCamera.updateProjectionMatrix();
        this.postPipeline.resize(next.width, next.height);
        this.pixels = new Uint8Array(next.width * next.height * 4);
      }
      this.renderer.setClearColor(0x000000, next.transparentBackdrop ? 0 : 1);

      if (
        plan.rebuildLyrics &&
        (prev.textStyle.fontUrl !== next.textStyle.fontUrl || prev.textStyle.fontFamily !== next.textStyle.fontFamily)
      ) {
        await loadExplicitFont(next);
      }

      const reactiveAnalysis = next.analysis;
      const modulatedAnalysis = next.beatReactive
        ? reactiveAnalysis
        : neutralizeAnalysis(reactiveAnalysis);

      if (plan.rebuildBackdrop) await this.mountBackdrop(modulatedAnalysis, gen);
      if (plan.rebuildVisualizer) await this.mountVisualizer(reactiveAnalysis, gen);
      if (plan.rebuildLyrics) await this.mountLyrics(modulatedAnalysis, gen);
      if (plan.rebuildAttribution) this.mountAttribution();

      const gl = this.renderer.getContext();
      const {rendererName, isSoftware} = detectSoftwareRenderer(gl, this.forcedSoftware);
      let effectivePost = this.meta?.effectivePost ?? next.post;
      let bloomDegraded = this.meta?.bloomDegraded ?? false;
      if (plan.rebuildPost) {
        ({effectivePost, bloomDegraded} = await this.mountPost(isSoftware, rendererName, gen));
      }

      this.meta = {
        width: next.width,
        height: next.height,
        fps: next.fps,
        frameCount: next.frameCount,
        renderer: rendererName,
        isSoftware,
        effectivePost,
        bloomDegraded,
      };
      return this.meta;
    });
    this.updateQueue = task.catch(() => {});
    return task;
  }

  getVideoTransport(): PreviewVideoTransport | null {
    return this.videoTransport;
  }

  renderAt(frameIndex: number): void {
    const clamped = Math.max(0, Math.min(this.config.frameCount - 1, Math.floor(frameIndex)));
    this.backdropLayer?.renderAt(clamped);
    this.visualizerLayer?.renderAt(clamped);
    this.lyricLayer?.renderAt(clamped);

    const frame = getAudioFrame({analysis: this.config.analysis}, clamped);
    const effectiveFrame = this.config.beatReactive
      ? frame
      : {...frame, bass: 1, mid: 1, treb: 1, energy: 1, beat: 0};

    this.postPipeline.render({
      scene: this.scene,
      camera: this.camera,
      frameIndex: clamped,
      frame: effectiveFrame,
      width: this.config.width,
      height: this.config.height,
      fps: this.config.fps,
      transparentBackdrop: this.config.transparentBackdrop,
    });

    if (this.attributionOverlay) {
      const timeSec = clamped / Math.max(1, this.config.fps);
      this.attributionOverlay.update(timeSec, this.config.durationSec);
      const prevAutoClear = this.renderer.autoClear;
      this.renderer.autoClear = false;
      this.renderer.setRenderTarget(null);
      this.renderer.clearDepth();
      this.renderer.render(this.attributionScene, this.attributionCamera);
      this.renderer.autoClear = prevAutoClear;
    }
  }

  renderFrameRGBA(frameIndex: number): Uint8Array {
    this.renderAt(frameIndex);
    const gl = this.renderer.getContext();
    this.renderer.setRenderTarget(null);
    gl.readPixels(
      0,
      0,
      this.config.width,
      this.config.height,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      this.pixels,
    );
    return this.pixels;
  }

  getMeta(): EngineMeta | null {
    return this.meta;
  }

  dispose(): void {
    this.backdropLayer?.dispose();
    this.visualizerLayer?.dispose();
    this.lyricLayer?.dispose();
    this.attributionOverlay?.dispose();
    this.postPipeline.dispose();
    this.renderer.dispose();
    this.backdropLayer = null;
    this.visualizerLayer = null;
    this.lyricLayer = null;
    this.attributionOverlay = null;
    this.videoTransport = null;
  }
}
