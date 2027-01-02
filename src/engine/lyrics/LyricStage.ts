import * as THREE from 'three';
import {getAudioFrame} from '../sceneToolkit.ts';
import type {AudioFrame, LyricStageContext, SceneLayer} from '../types.ts';
import {bakeTextSurface, computeSafeArea, createSurfaceMesh, worldScaleForCamera} from './textCanvas.ts';

export interface LyricStyleAdapter {
  init(ctx: LyricStageContext, stageGroup: THREE.Group): Promise<void> | void;
  renderAt(frameIndex: number, timeSec: number, audioFrame: AudioFrame): void;
  dispose(): void;
}

export function createLyricStage(createAdapter: () => LyricStyleAdapter): SceneLayer<LyricStageContext> {
  let ctx: LyricStageContext | null = null;
  let adapter: LyricStyleAdapter | null = null;
  let styleGroup: THREE.Group | null = null;
  let chromeDisposers: Array<() => void> = [];
  let chromeMeshes: THREE.Object3D[] = [];

  const applyFrame = (frameIndex: number) => {
    if (!ctx) return;
    const clamped = Math.max(0, Math.min(Math.max(0, ctx.frameCount - 1), Math.floor(frameIndex)));
    const timeSec = clamped / Math.max(1, ctx.fps);
    const frame = getAudioFrame(ctx, clamped);
    adapter?.renderAt(clamped, timeSec, frame);
  };

  return {
    async init(layerCtx: LyricStageContext) {
      ctx = layerCtx;
      const safe = computeSafeArea(layerCtx.width, layerCtx.height);
      const chromeZ = 2;
      const {worldHeight: chromeWorldHeight} = worldScaleForCamera(layerCtx.width, layerCtx.height, layerCtx.camera, chromeZ);

      const mountChrome = (
        name: string,
        text: string,
        fontSizePx: number,
        fontWeight: number,
        yNorm: number,
      ) => {
        const clean = text.trim();
        if (!clean) return;
        const surface = bakeTextSurface({
          text: clean,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          fontSizePx,
          fontWeight,
          maxWidthPx: safe.safeWidth,
          strokeWidthRatio: 0.12,
          zoomBoost: 1.75,
          worldZ: chromeZ,
          camera: layerCtx.camera,
        });
        const entry = createSurfaceMesh(surface, chromeZ);
        entry.mesh.name = name;
        entry.mesh.renderOrder = 22;
        const halfH = chromeWorldHeight * 0.5;
        const padWorld = chromeWorldHeight * 0.04;
        const rawY = chromeWorldHeight * yNorm;
        const maxY = halfH - padWorld - surface.worldHeight * 0.5;
        const minY = -halfH + padWorld + surface.worldHeight * 0.5;
        entry.mesh.position.set(0, Math.max(minY, Math.min(maxY, rawY)), chromeZ);
        layerCtx.group.add(entry.mesh);
        chromeMeshes.push(entry.mesh);
        chromeDisposers.push(entry.dispose);
      };

      mountChrome('lyric-title', layerCtx.title, safe.baseFontPx * 0.62, 700, 0.36);
      mountChrome('lyric-subtitle', layerCtx.subtitle, safe.baseFontPx * 0.38, 500, 0.27);
      mountChrome('lyric-credit', layerCtx.credit, safe.baseFontPx * 0.30, 500, -0.39);

      styleGroup = new THREE.Group();
      styleGroup.name = 'lyric-style-root';
      layerCtx.group.add(styleGroup);

      adapter = createAdapter();
      await adapter.init(layerCtx, styleGroup);
      // Ensure every lyric mesh renders strictly above visualizers (renderOrder 9-10).
      styleGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.renderOrder = Math.max(20, obj.renderOrder);
        }
      });

      applyFrame(0);
    },

    renderAt(frameIndex: number) {
      applyFrame(frameIndex);
    },

    dispose() {
      adapter?.dispose();
      adapter = null;

      if (ctx) {
        for (const m of chromeMeshes) ctx.group.remove(m);
        if (styleGroup) ctx.group.remove(styleGroup);
      }
      for (const d of chromeDisposers) d();
      chromeDisposers = [];
      chromeMeshes = [];

      styleGroup = null;
      ctx = null;
    },
  };
}
