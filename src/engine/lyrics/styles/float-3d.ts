import type * as THREE from 'three';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {bakeTextSurface, computeAnchorLineIndex, createSurfaceMesh, worldScaleForCamera} from '../textCanvas.ts';

function smooth01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

export function createFloat3dStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{mesh: THREE.Mesh; material: THREE.MeshBasicMaterial; dispose: () => void}> = [];
  let lineSpacing = 1.4;

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const {worldHeight} = worldScaleForCamera(layerCtx.width, layerCtx.height, layerCtx.camera);
      const scaleBoost = Math.max(0.7, Math.min(1.5, layerCtx.textStyle.fontScale || 1));
      lineSpacing = worldHeight * 0.14 * scaleBoost;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          glowColor: layerCtx.palette.accents[idx % Math.max(1, layerCtx.palette.accents.length)],
          glowBlurRatio: 0.28,
          zoomBoost: 2.0,
          maxAnimScale: 1.15,
          worldZ: 1.4,
        });
        lineSpacing = Math.max(lineSpacing, surface.worldHeight * 1.18);
        const entry = createSurfaceMesh(surface, 1);
        entry.mesh.name = `float3d-line-${idx}`;
        entry.mesh.visible = false;
        stageGroup.add(entry.mesh);
        return entry;
      });
    },

    renderAt(_frameIndex, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      const anchorIdx = computeAnchorLineIndex(ctx.lyrics, timeSec);
      const prevIdx = Math.max(0, anchorIdx - 1);
      const t = anchorIdx > 0 ? smooth01((timeSec - ctx.lyrics[anchorIdx].start) / 0.55) : 1;
      const anchorFloat = prevIdx + (anchorIdx - prevIdx) * t;
      const seedPhase = ((ctx.seed >>> 0) % 97) * 0.1;

      for (let i = 0; i < items.length; i++) {
        const dist = i - anchorFloat;
        const absDist = Math.abs(dist);
        const item = items[i];
        if (absDist > 2.4) {
          item.mesh.visible = false;
          continue;
        }
        const bob = Math.sin(timeSec * 1.15 + i * 0.9 + seedPhase) * 0.09;
        const swayX = Math.sin(timeSec * 0.55 + i * 1.3 + seedPhase) * 0.16;
        const z = 1.4 - absDist * 1.45;
        item.mesh.visible = true;
        item.mesh.position.set(swayX * absDist * 0.6, -dist * lineSpacing * 0.85 + bob - 0.1, z);
        item.mesh.rotation.set(
          Math.cos(timeSec * 0.45 + i * 0.7 + seedPhase) * 0.06,
          Math.sin(timeSec * 0.62 + i * 1.1 + seedPhase) * 0.16,
          0,
        );
        const s = (1.0 - Math.min(0.32, absDist * 0.14)) * (1 + audioFrame.beat * 0.03 * Math.max(0, 1 - absDist));
        item.mesh.scale.set(s, s, 1);
        item.material.opacity = Math.max(0, Math.min(1, 0.98 - absDist * 0.4));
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
