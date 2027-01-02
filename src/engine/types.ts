import type * as THREE from 'three';

export type Word = {
  start: number;
  end: number;
  text: string;
};

export type LyricLine = {
  start: number;
  end: number;
  text: string;
  words?: Word[];
};

export type AudioFrame = {
  bass: number;
  mid: number;
  treb: number;
  energy: number;
  beat: number;
  spectrum: number[];
};

export type AudioAnalysis = {
  sampleRate: number;
  totalSamples: number;
  durationSec: number;
  fps: number;
  frameCount: number;
  frames: AudioFrame[];
};

export type TextStyle = {
  fontFamily: string;
  fontUrl?: string;
  fontScale: number;
  fgColor?: string;
  bgColor?: string;
};

export type ThemePalette = {
  fill: string;
  stroke: string;
  accents: string[];
};

export type Theme = {
  backdrop: string;
  visualizer: string;
  lyricStyle: string;
  transition: string;
  post: string;
  palette: ThemePalette;
};

export type AttributionCredits = {
  provider: string;
  authors: string[];
};

export type BackdropMode = 'procedural' | 'image' | 'video';

export interface PreviewVideoTransport {
  seekTo(timeSec: number, options?: {playing?: boolean; waitSeek?: boolean; onReady?: () => void}): void;
  setPlaying(playing: boolean): void;
  onFirstFrame(cb: () => void): void;
  dispose(): void;
}

export type EngineConfig = {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  frameCount: number;
  themeName: string;
  backdropMode: BackdropMode;
  backdrop: string;
  visualizer: string;
  lyricStyle: string;
  transition: string;
  post: string;
  palette: ThemePalette;
  beatReactive: boolean;
  transparentBackdrop: boolean;
  noGpuFallback: boolean;
  title: string;
  subtitle: string;
  credit: string;
  attribution?: AttributionCredits | null;
  lyrics: LyricLine[];
  lyricOffset: number;
  textStyle: TextStyle;
  bgImages: string[];
  bgImageIntvl: number;
  bgVideo?: string;
  videoClips?: string[];
  audioUrl?: string;
  analysis: AudioAnalysis;
  seed: number;
};

export type BaseLayerContext = {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  frameCount: number;
  camera?: THREE.PerspectiveCamera;
  group: THREE.Group;
  palette: ThemePalette;
  analysis: AudioAnalysis;
  beatReactive: boolean;
  transparentBackdrop: boolean;
  seed: number;
};

/** Default scoped context for procedural Backdrops and Visualizers. */
export type LayerContext = BaseLayerContext;

export type MediaBackdropContext = BaseLayerContext & {
  bgImages: string[];
  bgImageIntvl: number;
  bgVideo?: string;
  videoClips?: string[];
  transition: string;
  onVideoTransport?: (transport: PreviewVideoTransport) => void;
};

export type LyricStageContext = BaseLayerContext & {
  lyrics: LyricLine[];
  title: string;
  subtitle: string;
  credit: string;
  textStyle: TextStyle;
};

export interface SceneLayer<TCtx = BaseLayerContext> {
  init(ctx: TCtx): Promise<void>;
  renderAt(frameIndex: number): void;
  dispose(): void;
}

export type LayerFactory<TCtx = BaseLayerContext> = () => SceneLayer<TCtx>;

export type PostEffectRenderArgs = {
  inputTexture: THREE.Texture;
  frameIndex: number;
  frame: AudioFrame;
  width: number;
  height: number;
  fps: number;
  transparentBackdrop: boolean;
  brightness: number;
  saturate: number;
  blit: (material: THREE.Material, target?: THREE.WebGLRenderTarget | null, clear?: boolean) => void;
};

export interface PostEffectPass {
  init(args: {
    renderer: THREE.WebGLRenderer;
    width: number;
    height: number;
    palette: ThemePalette;
    transparentBackdrop: boolean;
    beatReactive: boolean;
    seed: number;
  }): Promise<void> | void;
  render(args: PostEffectRenderArgs): void;
  dispose(): void;
}

export type PostEffectFactory = () => PostEffectPass;

export type EngineOptions = {
  canvas: HTMLCanvasElement;
  config: EngineConfig;
  beforeInit?: (config: EngineConfig) => Promise<void>;
  softwareWebGL?: boolean;
};

export type EngineMeta = {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  renderer: string;
  isSoftware: boolean;
  effectivePost: string;
  bloomDegraded: boolean;
};
