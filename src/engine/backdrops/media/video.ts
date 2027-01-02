import * as THREE from 'three';
import type {MediaBackdropContext, PreviewVideoTransport, SceneLayer} from '../../types.ts';
import {FULLSCREEN_VERTEX_SHADER} from '../../sceneToolkit.ts';
import {computeCoverUv, resolveClipAtTime} from './mediaMath.ts';

// VideoTexture uploads raw sRGB bytes into linear space without auto-decode;
// convert to linear here so the unified output pass applies sRGB encoding once.
const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uVideo;
  uniform vec2 uCoverScale;
  varying vec2 vUv;

  vec3 srgbToLinear(vec3 c) {
    vec3 lo = c / 12.92;
    vec3 hi = pow(max(vec3(0.0), (c + 0.055) / 1.055), vec3(2.4));
    return mix(lo, hi, step(vec3(0.04045), c));
  }

  void main() {
    vec2 uv = (vUv - 0.5) * uCoverScale + 0.5;
    vec3 srgb = texture2D(uVideo, uv).rgb;
    gl_FragColor = vec4(srgbToLinear(srgb), 1.0);
  }
`;

/** Minimal DOM-compatible video element interface so preview transport can be tested with a fake adapter. */
export type VideoElementLike = {
  src: string;
  muted: boolean;
  playsInline: boolean;
  crossOrigin: string | null;
  loop: boolean;
  preload?: string;
  paused: boolean;
  currentTime: number;
  readonly duration: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  play(): Promise<void> | void;
  pause(): void;
  load(): void;
  removeAttribute(name: string): void;
  addEventListener(type: string, listener: () => void, options?: {once?: boolean}): void;
  removeEventListener(type: string, listener: () => void): void;
};

export type VideoAdapter = {
  createElement(): VideoElementLike;
  createTexture?(videoEl: VideoElementLike): THREE.Texture;
};

const domVideoAdapter: VideoAdapter = {
  createElement: () => document.createElement('video') as unknown as VideoElementLike,
  createTexture: (videoEl) => new THREE.VideoTexture(videoEl as unknown as HTMLVideoElement),
};

/**
 * Creates a self-contained multi-clip preview video transport behind the PreviewVideoTransport seam.
 * Owns clip duration probing, clip switching, seek race gating, and first-frame notification.
 */
export function createPreviewVideoTransport(
  clipUrls: string[],
  videoEl: VideoElementLike,
  adapter: VideoAdapter = domVideoAdapter,
): PreviewVideoTransport {
  const clips = [...clipUrls];
  let clipIndex = 0;
  let seekSeq = 0;
  let disposed = false;
  let firstFrameFired = false;
  const firstFrameCallbacks: Array<() => void> = [];
  const clipDurations: number[] = new Array(clips.length).fill(0);
  const probeElements: VideoElementLike[] = [];

  const handleFirstFrame = () => {
    if (disposed || firstFrameFired) return;
    firstFrameFired = true;
    for (const cb of firstFrameCallbacks.splice(0)) cb();
  };
  videoEl.addEventListener('loadeddata', handleFirstFrame, {once: true});

  if (clips.length > 1) {
    clips.forEach((url, idx) => {
      const probe = adapter.createElement();
      probe.preload = 'metadata';
      probe.muted = true;
      probe.src = url;
      probeElements.push(probe);
      probe.addEventListener('loadedmetadata', () => {
        if (disposed) return;
        clipDurations[idx] = Number.isFinite(probe.duration) ? probe.duration : 0;
        probe.removeAttribute('src');
        probe.load();
      }, {once: true});
    });
  }

  return {
    seekTo(timeSec, options = {}) {
      if (disposed || clips.length === 0) {
        options.onReady?.();
        return;
      }
      if (clips.length === 1 && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        clipDurations[0] = videoEl.duration;
      }
      const target = resolveClipAtTime(timeSec, clipDurations);
      let swapped = false;
      if (target.clipIndex !== clipIndex) {
        clipIndex = target.clipIndex;
        videoEl.src = clips[clipIndex];
        swapped = true;
      }

      const playing = Boolean(options.playing);
      const waitSeek = Boolean(options.waitSeek);
      const needsSeek = swapped || Math.abs(videoEl.currentTime - target.clipTime) > 0.04;

      if (waitSeek || (swapped && playing) || needsSeek) {
        const mySeq = ++seekSeq;
        const finish = () => {
          if (disposed || mySeq !== seekSeq) return;
          if (playing && videoEl.paused) void videoEl.play();
          options.onReady?.();
        };
        if (needsSeek) {
          videoEl.addEventListener('seeked', finish, {once: true});
          const applyTime = () => {
            if (disposed || mySeq !== seekSeq) return;
            try {
              videoEl.currentTime = target.clipTime;
            } catch {
              videoEl.removeEventListener('seeked', finish);
              finish();
            }
          };
          if (swapped) {
            videoEl.addEventListener('loadedmetadata', applyTime, {once: true});
          } else {
            applyTime();
          }
          return;
        }
        if (playing && videoEl.paused) void videoEl.play();
      }
      options.onReady?.();
    },

    setPlaying(playing: boolean) {
      if (disposed) return;
      if (playing) void videoEl.play();
      else videoEl.pause();
    },

    onFirstFrame(cb: () => void) {
      if (disposed) return;
      if (firstFrameFired) cb();
      else firstFrameCallbacks.push(cb);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      seekSeq++;
      firstFrameCallbacks.length = 0;
      videoEl.removeEventListener('loadeddata', handleFirstFrame);
      for (const probe of probeElements) {
        probe.removeAttribute('src');
        probe.load();
      }
      probeElements.length = 0;
    },
  };
}

/**
 * Preview-only VideoTexture backdrop adapter.
 * Offline export bypasses this layer in transparentBackdrop mode (ADR 0004).
 */
export function createVideoBackdrop(adapter: VideoAdapter = domVideoAdapter): SceneLayer<MediaBackdropContext> {
  let ctx: MediaBackdropContext | null = null;
  let videoEl: VideoElementLike | null = null;
  let transport: PreviewVideoTransport | null = null;
  let texture: THREE.Texture | null = null;
  let geometry: THREE.PlaneGeometry | null = null;
  let material: THREE.ShaderMaterial | null = null;
  let mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial> | null = null;

  const updateCoverUniform = () => {
    if (!ctx || !videoEl || !material) return;
    if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      const uv = computeCoverUv(videoEl.videoWidth / videoEl.videoHeight, ctx.width / ctx.height);
      material.uniforms.uCoverScale.value.set(uv.scaleX, uv.scaleY);
    }
  };

  return {
    async init(layerCtx: MediaBackdropContext) {
      ctx = layerCtx;
      const clipUrls = layerCtx.videoClips && layerCtx.videoClips.length > 0
        ? layerCtx.videoClips
        : layerCtx.bgVideo
          ? [layerCtx.bgVideo]
          : [];
      if (clipUrls.length === 0) return;

      videoEl = adapter.createElement();
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.crossOrigin = 'anonymous';
      videoEl.loop = clipUrls.length === 1;
      videoEl.src = clipUrls[0];
      videoEl.addEventListener('loadedmetadata', updateCoverUniform);

      texture = adapter.createTexture
        ? adapter.createTexture(videoEl)
        : new THREE.DataTexture(new Uint8Array(4), 1, 1);
      texture.colorSpace = THREE.NoColorSpace;
      texture.minFilter = THREE.LinearFilter;
      texture.magFilter = THREE.LinearFilter;

      geometry = new THREE.PlaneGeometry(2, 2);
      material = new THREE.ShaderMaterial({
        vertexShader: FULLSCREEN_VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        depthWrite: false,
        depthTest: false,
        uniforms: {
          uVideo: {value: texture},
          uCoverScale: {value: new THREE.Vector2(1, 1)},
        },
      });
      mesh = new THREE.Mesh(geometry, material);
      mesh.renderOrder = -100;
      layerCtx.group.add(mesh);

      transport = createPreviewVideoTransport(clipUrls, videoEl, adapter);
      layerCtx.onVideoTransport?.(transport);
    },
    renderAt() {
      if (texture) texture.needsUpdate = true;
    },
    dispose() {
      transport?.dispose();
      transport = null;
      if (ctx && mesh) ctx.group.remove(mesh);
      if (videoEl) {
        videoEl.removeEventListener('loadedmetadata', updateCoverUniform);
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      }
      texture?.dispose();
      geometry?.dispose();
      material?.dispose();
      videoEl = null;
      texture = null;
      geometry = null;
      material = null;
      mesh = null;
      ctx = null;
    },
  };
}
