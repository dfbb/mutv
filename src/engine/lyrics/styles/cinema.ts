import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {
  bakeTextSurface,
  computeActiveLineIndex,
  computeSafeArea,
  createSurfaceMesh,
  worldScaleForCamera,
} from '../textCanvas.ts';

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function createCinemaStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; dispose: () => void}> = [];
  let baseY = -2;

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const safe = computeSafeArea(layerCtx.width, layerCtx.height);
      const {worldHeight} = worldScaleForCamera(layerCtx.width, layerCtx.height, layerCtx.camera);
      baseY = -worldHeight * 0.24;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          fontSizePx: safe.baseFontPx * 0.88,
          fontWeight: 500,
          strokeWidthRatio: 0.12,
          zoomBoost: 1.8,
        });
        const entry = createSurfaceMesh(surface, 1);
        entry.mesh.name = `cinema-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return entry;
      });
    },

    renderAt(_frameIndex, timeSec: number, _audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) item.mesh.visible = false;

      const idx = computeActiveLineIndex(ctx.lyrics, timeSec);
      if (idx < 0) return;
      const line = ctx.lyrics[idx];
      const item = items[idx];
      const fadeDur = Math.min(0.35, Math.max(0.08, (line.end - line.start) * 0.25));
      const fadeIn = smooth01((timeSec - line.start) / fadeDur);
      const fadeOut = smooth01((line.end - timeSec) / fadeDur);
      const alpha = Math.min(fadeIn, fadeOut);

      item.mesh.visible = alpha > 0.01;
      item.mesh.position.set(0, baseY - (1 - fadeIn) * 0.12, 1);
      item.mesh.scale.set(1, 1, 1);
      item.material.opacity = alpha;
    },

    dispose() {
      if (stage) {
        for (const item of items) stage.remove(item.mesh);
      }
      for (const item of items) item.dispose();
      items = [];
      stage = null;
      ctx = null;
    },
  };
}
