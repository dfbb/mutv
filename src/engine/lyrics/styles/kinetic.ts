import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {bakeTextSurface, computeActiveLineIndex, createSurfaceMesh} from '../textCanvas.ts';

function springOvershoot(elapsed: number): number {
  if (elapsed <= 0) return 0.35;
  return 1 - Math.exp(-elapsed * 10) * Math.cos(elapsed * 20) * 0.65;
}

export function createKineticStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; dispose: () => void}> = [];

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
          fontWeight: 800,
          strokeWidthRatio: 0.16,
          zoomBoost: 2.1,
        });
        const entry = createSurfaceMesh(surface, 1.1);
        entry.mesh.name = `kinetic-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return entry;
      });
    },

    renderAt(_frameIndex, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) item.mesh.visible = false;

      const idx = computeActiveLineIndex(ctx.lyrics, timeSec);
      if (idx < 0) return;
      const line = ctx.lyrics[idx];
      const item = items[idx];

      const elapsed = timeSec - line.start;
      const remain = line.end - timeSec;
      const pop = springOvershoot(elapsed);
      const scale = Math.max(0.2, pop * (1 + audioFrame.beat * 0.085));
      const tiltSign = idx % 2 === 0 ? 1 : -1;
      const tilt = tiltSign * (0.06 * Math.exp(-elapsed * 5) + 0.015);
      const slideY = -0.1 + Math.exp(-elapsed * 8) * -0.45;
      const fadeOut = Math.min(1, Math.max(0, remain / 0.14));

      item.mesh.visible = true;
      item.mesh.position.set(0, slideY, 1.1);
      item.mesh.rotation.set(0, 0, tilt);
      item.mesh.scale.set(scale, scale, 1);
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
