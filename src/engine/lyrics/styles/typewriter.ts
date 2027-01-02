import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {
  bakeTextSurface,
  computeActiveLineIndex,
  createSurfaceMesh,
  type TextSurface,
} from '../textCanvas.ts';

export function createTypewriterStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
    surface: TextSurface;
    dispose: () => void;
  }> = [];

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          strokeWidthRatio: 0.14,
          zoomBoost: 1.9,
        });
        const entry = createSurfaceMesh(surface, 1.1);
        entry.mesh.name = `typewriter-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return {...entry, surface};
      });
    },

    renderAt(_frameIndex, timeSec: number, _audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) item.mesh.visible = false;

      const idx = computeActiveLineIndex(ctx.lyrics, timeSec);
      if (idx < 0) return;
      const line = ctx.lyrics[idx];
      const item = items[idx];

      const typingSpan = Math.max(0.25, (line.end - line.start) * 0.78);
      const revealProgress = Math.max(0, Math.min(1, (timeSec - line.start) / typingSpan));
      const cursorBlink = Math.floor(timeSec / 0.45) % 2 === 0;
      const showCursor = revealProgress < 1 || cursorBlink;
      const fadeOut = Math.min(1, Math.max(0, (line.end - timeSec) / 0.16));

      item.surface.redraw({revealProgress, showCursor});
      item.mesh.visible = true;
      item.mesh.position.set(0, -0.15, 1.1);
      item.mesh.scale.set(1, 1, 1);
      item.material.opacity = fadeOut;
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
