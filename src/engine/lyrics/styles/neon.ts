import * as THREE from 'three';
import {applyAdditiveBlending} from '../../sceneToolkit.ts';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {bakeTextSurface, computeActiveLineIndex, createSurfaceMesh} from '../textCanvas.ts';

export function createNeonStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{
    core: THREE.Mesh;
    coreMat: THREE.MeshBasicMaterial;
    halo: THREE.Mesh;
    haloMat: THREE.MeshBasicMaterial;
    dispose: () => void;
  }> = [];

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const accents = layerCtx.palette.accents;

      items = layerCtx.lyrics.map((line, idx) => {
        const glowColor = accents[idx % Math.max(1, accents.length)] ?? layerCtx.palette.fill;
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          glowColor,
          glowBlurRatio: 0.55,
          strokeWidthRatio: 0.15,
          zoomBoost: 2.0,
          camera: layerCtx.camera,
        });
        const coreEntry = createSurfaceMesh(surface, 1.1);
        coreEntry.mesh.name = `neon-core-${idx}`;
        coreEntry.mesh.visible = false;

        const haloGeom = new THREE.PlaneGeometry(surface.worldWidth, surface.worldHeight);
        const haloMat = new THREE.MeshBasicMaterial({
          map: surface.texture,
          color: new THREE.Color(glowColor),
          transparent: true,
          depthWrite: false,
          depthTest: false,
          toneMapped: false,
        });
        applyAdditiveBlending(haloMat, layerCtx.transparentBackdrop);
        const halo = new THREE.Mesh(haloGeom, haloMat);
        halo.name = `neon-halo-${idx}`;
        halo.visible = false;

        stageGroup.add(halo);
        stageGroup.add(coreEntry.mesh);
        return {
          core: coreEntry.mesh,
          coreMat: coreEntry.material,
          halo,
          haloMat,
          dispose() {
            haloGeom.dispose();
            haloMat.dispose();
            coreEntry.dispose();
          },
        };
      });
    },

    renderAt(_frameIndex, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) {
        item.core.visible = false;
        item.halo.visible = false;
      }

      const idx = computeActiveLineIndex(ctx.lyrics, timeSec);
      if (idx < 0) return;
      const line = ctx.lyrics[idx];
      const item = items[idx];
      const enter = Math.min(1, (timeSec - line.start) / 0.18);
      const exit = Math.min(1, (line.end - timeSec) / 0.18);
      const fade = Math.max(0, Math.min(enter, exit));
      const hum = 0.88 + 0.12 * Math.sin(timeSec * 23 + idx * 1.7);
      const pulse = 1 + audioFrame.beat * 0.065;

      item.core.visible = true;
      item.core.position.set(0, -0.15, 1.1);
      item.core.scale.set(pulse, pulse, 1);
      item.coreMat.opacity = fade;

      item.halo.visible = true;
      item.halo.position.set(0, -0.15, 1.0);
      item.halo.scale.set(pulse * 1.045, pulse * 1.045, 1);
      item.haloMat.opacity = fade * (0.42 + 0.25 * audioFrame.beat) * hum;
    },

    dispose() {
      if (stage) {
        for (const item of items) {
          stage.remove(item.halo);
          stage.remove(item.core);
        }
      }
      for (const item of items) item.dispose();
      items = [];
      stage = null;
      ctx = null;
    },
  };
}
