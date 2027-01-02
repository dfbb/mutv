import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {bakeTextSurface, computeAnchorLineIndex, createSurfaceMesh, worldScaleForCamera} from '../textCanvas.ts';

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function createScrollStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; dispose: () => void}> = [];
  let lineSpacing = 1.25;

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const {worldHeight} = worldScaleForCamera(layerCtx.width, layerCtx.height, layerCtx.camera);
      const scaleBoost = Math.max(0.65, Math.min(1.6, layerCtx.textStyle.fontScale || 1));
      lineSpacing = worldHeight * 0.13 * scaleBoost;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          zoomBoost: 1.75,
          maxAnimScale: 1.12,
          worldZ: 1.0,
        });
        lineSpacing = Math.max(lineSpacing, surface.worldHeight * 1.12);
        const entry = createSurfaceMesh(surface, 1);
        entry.mesh.name = `scroll-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return entry;
      });
    },

    renderAt(_frameIndex, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      const anchorIdx = computeAnchorLineIndex(ctx.lyrics, timeSec);
      const anchorLine = ctx.lyrics[anchorIdx];
      const prevIdx = Math.max(0, anchorIdx - 1);
      const transitionT = anchorIdx > 0 ? smoothstep((timeSec - anchorLine.start) / 0.45) : 1;
      const scrollFloat = prevIdx + (anchorIdx - prevIdx) * transitionT;
      const beatPulse = 1 + audioFrame.beat * 0.04;

      for (let i = 0; i < items.length; i++) {
        const dist = i - scrollFloat;
        const absDist = Math.abs(dist);
        const item = items[i];
        if (absDist > 2.35) {
          item.mesh.visible = false;
          continue;
        }
        item.mesh.visible = true;
        item.mesh.position.set(0, -dist * lineSpacing - 0.15, 1 - absDist * 0.1);
        const emphasis = Math.max(0, 1 - absDist);
        const s = (0.78 + 0.28 * emphasis) * (emphasis > 0.5 ? beatPulse : 1);
        item.mesh.scale.set(s, s, 1);
        item.material.opacity = Math.max(0, Math.min(1, 0.96 - absDist * 0.42));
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
