import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {
  bakeTextSurface,
  computeActiveLineIndex,
  createSurfaceMesh,
  worldScaleForCamera,
  type TextSurface,
} from '../textCanvas.ts';

export function createKaraokeStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{
    mesh: THREE.Mesh;
    material: THREE.MeshBasicMaterial;
    surface: TextSurface;
    dispose: () => void;
  }> = [];
  let activeY = -0.3;
  let previewY = -1.6;

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const {worldHeight} = worldScaleForCamera(layerCtx.width, layerCtx.height, layerCtx.camera);
      activeY = -worldHeight * 0.04;
      previewY = -worldHeight * 0.20;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          highlightColor: layerCtx.palette.accents[0],
          baseAlpha: 0.56,
          underlineHighlight: true,
          zoomBoost: 1.9,
          maxAnimScale: 1.08,
          worldZ: 1.2,
          words: line.words,
          lineStart: line.start,
          lineEnd: line.end,
        });
        const entry = createSurfaceMesh(surface, 1);
        entry.mesh.name = `karaoke-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return {...entry, surface};
      });
    },

    renderAt(_frameIndex, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) item.mesh.visible = false;

      const activeIdx = computeActiveLineIndex(ctx.lyrics, timeSec);
      const upcomingIdx = activeIdx >= 0
        ? activeIdx + 1
        : ctx.lyrics.findIndex((l) => l.start > timeSec);

      if (activeIdx >= 0) {
        const line = ctx.lyrics[activeIdx];
        const activeItem = items[activeIdx];
        const progress = activeItem.surface.progressAtTime(timeSec);
        activeItem.surface.redraw({highlightProgress: progress});
        const pulse = 1.04 + audioFrame.beat * 0.04;
        activeItem.mesh.visible = true;
        activeItem.mesh.position.set(0, activeY, 1.2);
        activeItem.mesh.scale.set(pulse, pulse, 1);
        activeItem.material.opacity = 1;
      }

      if (upcomingIdx >= 0 && upcomingIdx < items.length) {
        const nextItem = items[upcomingIdx];
        nextItem.surface.redraw({highlightProgress: 0});
        nextItem.mesh.visible = true;
        nextItem.mesh.position.set(0, activeIdx >= 0 ? previewY : activeY, 0.8);
        nextItem.mesh.scale.set(0.84, 0.84, 1);
        nextItem.material.opacity = 0.62;
      }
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
