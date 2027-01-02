import * as THREE from 'three';
import type {AttributionCredits} from './types.ts';

const EPS = 1e-9;
const ATTRIBUTION_FONT_FAMILY = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const ATTRIBUTION_FG = '#ffffff';
const ATTRIBUTION_BG = 'rgba(0, 0, 0, 0.72)';
const ATTRIBUTION_BORDER = 'rgba(255, 255, 255, 0.25)';

/** Single source of truth for the final-1-second attribution visibility window. */
export function isAttributionVisible(timeSec: number, durationSec: number): boolean {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return false;
  const winStart = Math.max(0, durationSec - 1);
  return timeSec + EPS >= winStart && timeSec < durationSec;
}

/**
 * Formats structured provider + authors to fit maxTextWidth without string re-parsing.
 * Always preserves the required provider label ("Backgrounds: <provider>").
 */
export function formatAttributionText(
  attribution: AttributionCredits,
  maxTextWidth: number,
  measureWidth: (text: string) => number,
): string {
  const prefix = `Backgrounds: ${attribution.provider}`;
  const uniqueAuthors = [...new Set(attribution.authors.map((a) => a.trim()).filter(Boolean))];
  if (uniqueAuthors.length === 0) return prefix;

  const capped = uniqueAuthors.slice(0, 4);
  const fullSuffix = uniqueAuthors.length > 4 ? ' ...' : '';
  const initial = `${prefix} — ${capped.join(', ')}${fullSuffix}`;
  if (Math.ceil(measureWidth(initial)) <= maxTextWidth) return initial;

  const kept = [...capped];
  while (kept.length > 0) {
    const candidate = `${prefix} — ${kept.join(', ')} ...`;
    if (Math.ceil(measureWidth(candidate)) <= maxTextWidth) return candidate;
    kept.pop();
  }
  return prefix;
}

export type AttributionOverlay = {
  mesh: THREE.Mesh;
  update(timeSec: number, durationSec: number): void;
  dispose(): void;
};

/**
 * Fixed-style post-post attribution badge owned by MutvEngine.
 * Intentionally ignores user TextStyle (fgColor, bgColor, fontFamily, fontScale).
 */
export function createAttributionOverlay(
  attribution: AttributionCredits,
  width: number,
  height: number,
): AttributionOverlay {
  const fontSize = Math.max(11, Math.min(16, Math.round(Math.min(width, height) * 0.02)));
  const dpr = Math.min(2, Math.max(1, width >= 1280 ? 2 : 1.5));
  const padX = 12;
  const padY = 6;
  const margin = 18;

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) throw new Error('Failed to create Canvas2D context for attribution.');
  const fontSpec = `600 ${fontSize}px ${ATTRIBUTION_FONT_FAMILY}`;
  measureCtx.font = fontSpec;
  const maxBadgeWidth = Math.max(80, width - margin * 2);
  const displayText = formatAttributionText(
    attribution,
    Math.max(20, maxBadgeWidth - padX * 2),
    (s) => measureCtx.measureText(s).width,
  );
  const textWidth = Math.ceil(measureCtx.measureText(displayText).width);

  const cssWidth = Math.max(40, Math.min(maxBadgeWidth, textWidth + padX * 2));
  const cssHeight = Math.max(20, Math.ceil(fontSize * 1.35 + padY * 2));

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(cssWidth * dpr);
  canvas.height = Math.ceil(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to create Canvas2D context for attribution.');

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const radius = Math.min(8, cssHeight * 0.5);
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(0.5, 0.5, cssWidth - 1, cssHeight - 1, radius);
  } else {
    ctx.rect(0.5, 0.5, cssWidth - 1, cssHeight - 1);
  }
  ctx.fillStyle = ATTRIBUTION_BG;
  ctx.fill();
  ctx.strokeStyle = ATTRIBUTION_BORDER;
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = fontSpec;
  ctx.direction = 'ltr';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = ATTRIBUTION_FG;
  ctx.fillText(displayText, cssWidth * 0.5, cssHeight * 0.5);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const geometry = new THREE.PlaneGeometry(cssWidth, cssHeight);
  const material = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'asset-provider-attribution';
  mesh.position.set(
    width * 0.5 - cssWidth * 0.5 - margin,
    -height * 0.5 + cssHeight * 0.5 + margin,
    10,
  );
  mesh.visible = false;

  return {
    mesh,
    update(timeSec: number, durationSec: number) {
      mesh.visible = isAttributionVisible(timeSec, durationSec);
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      texture.dispose();
    },
  };
}
