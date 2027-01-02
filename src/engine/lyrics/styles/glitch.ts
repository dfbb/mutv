import * as THREE from 'three';
import {hashSeed} from '../../prng.ts';
import {applyAdditiveBlending} from '../../sceneToolkit.ts';
import type {AudioFrame, LyricStageContext} from '../../types.ts';
import type {LyricStyleAdapter} from '../LyricStage.ts';
import {bakeTextSurface, computeActiveLineIndex, createSurfaceMesh} from '../textCanvas.ts';

function signedJitter(seed: number, key: number): number {
  return (hashSeed(seed, key) / 0xffffffff) * 2 - 1;
}

export function createGlitchStyle(): LyricStyleAdapter {
  let ctx: LyricStageContext | null = null;
  let stage: THREE.Group | null = null;
  let items: Array<{
    main: THREE.Mesh;
    mainMat: THREE.MeshBasicMaterial;
    ghostA: THREE.Mesh;
    ghostAMat: THREE.MeshBasicMaterial;
    ghostB: THREE.Mesh;
    ghostBMat: THREE.MeshBasicMaterial;
    dispose: () => void;
  }> = [];

  return {
    init(layerCtx, stageGroup) {
      ctx = layerCtx;
      stage = stageGroup;
      const accents = layerCtx.palette.accents;
      const accentA = accents[0] ?? layerCtx.palette.fill;
      const accentB = accents[1] ?? accents[0] ?? layerCtx.palette.stroke;

      items = layerCtx.lyrics.map((line, idx) => {
        const surface = bakeTextSurface({
          text: line.text,
          width: layerCtx.width,
          height: layerCtx.height,
          textStyle: layerCtx.textStyle,
          palette: layerCtx.palette,
          strokeWidthRatio: 0.15,
          zoomBoost: 1.9,
          camera: layerCtx.camera,
        });
        const mainEntry = createSurfaceMesh(surface, 1.2);
        mainEntry.mesh.name = `glitch-main-${idx}`;
        mainEntry.mesh.visible = false;

        const ghostGeom = new THREE.PlaneGeometry(surface.worldWidth, surface.worldHeight);
        const ghostAMat = new THREE.MeshBasicMaterial({
          map: surface.texture,
          color: new THREE.Color(accentA),
          transparent: true,
          depthWrite: false,
          depthTest: false,
          toneMapped: false,
        });
        applyAdditiveBlending(ghostAMat, layerCtx.transparentBackdrop);
        const ghostBMat = new THREE.MeshBasicMaterial({
          map: surface.texture,
          color: new THREE.Color(accentB),
          transparent: true,
          depthWrite: false,
          depthTest: false,
          toneMapped: false,
        });
        applyAdditiveBlending(ghostBMat, layerCtx.transparentBackdrop);
        const ghostA = new THREE.Mesh(ghostGeom, ghostAMat);
        const ghostB = new THREE.Mesh(ghostGeom, ghostBMat);
        ghostA.name = `glitch-ghost-a-${idx}`;
        ghostB.name = `glitch-ghost-b-${idx}`;
        ghostA.visible = false;
        ghostB.visible = false;

        stageGroup.add(ghostA);
        stageGroup.add(ghostB);
        stageGroup.add(mainEntry.mesh);

        return {
          main: mainEntry.mesh,
          mainMat: mainEntry.material,
          ghostA,
          ghostAMat,
          ghostB,
          ghostBMat,
          dispose() {
            ghostGeom.dispose();
            ghostAMat.dispose();
            ghostBMat.dispose();
            mainEntry.dispose();
          },
        };
      });
    },

    renderAt(frameIndex: number, timeSec: number, audioFrame: AudioFrame) {
      if (!ctx || items.length === 0) return;
      for (const item of items) {
        item.main.visible = false;
        item.ghostA.visible = false;
        item.ghostB.visible = false;
      }

      const idx = computeActiveLineIndex(ctx.lyrics, timeSec);
      if (idx < 0) return;
      const line = ctx.lyrics[idx];
      const item = items[idx];

      const bucket = Math.floor(frameIndex / 2);
      const jitterX = signedJitter(ctx.seed, bucket * 7 + idx * 31);
      const jitterY = signedJitter(ctx.seed, bucket * 13 + idx * 17);
      const entryBurst = timeSec - line.start < 0.28 ? 1 : 0;
      const beatBurst = audioFrame.beat > 0.65 ? 1 : 0;
      const strength = entryBurst ? 1.0 : beatBurst ? 0.6 : 0.16;

      const splitX = (0.04 + 0.16 * strength) * (0.6 + Math.abs(jitterX) * 0.7);
      const baseX = jitterX * 0.08 * strength;
      const baseY = -0.12 + jitterY * 0.04 * strength;

      item.main.visible = true;
      item.main.position.set(baseX, baseY, 1.2);
      item.mainMat.opacity = 1;

      item.ghostA.visible = true;
      item.ghostA.position.set(baseX - splitX, baseY + jitterY * 0.02, 1.05);
      item.ghostAMat.opacity = 0.28 + 0.36 * strength;

      item.ghostB.visible = true;
      item.ghostB.position.set(baseX + splitX, baseY - jitterY * 0.02, 1.0);
      item.ghostBMat.opacity = 0.28 + 0.36 * strength;
    },

    dispose() {
      if (stage) {
        for (const item of items) {
          stage.remove(item.ghostA);
          stage.remove(item.ghostB);
          stage.remove(item.main);
        }
      }
      for (const item of items) item.dispose();
      items = [];
      stage = null;
      ctx = null;
    },
  };
}
