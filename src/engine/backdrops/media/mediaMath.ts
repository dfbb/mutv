/**
 * mediaMath.ts — Pure zero-DOM framing, Ken Burns, slideshow timeline,
 * and deterministic transition selection helpers.
 */
import {
  TRANSITION_GROUPS,
  TRANSITIONS,
  isTransitionGroup,
} from '../../../catalog.mjs';
import {hashSeed} from '../../prng.ts';

function kenBurnsConfig(imgAR: number, screenAR: number) {
  const R = imgAR / screenAR;
  if (R < 0.55) {
    return {bucket: 5, mode: 'blur-contain' as const, zoomFrom: 1.0, zoomTo: 1.04, panAxis: 'none' as const, panAmount: 0};
  }
  if (R < 0.8) {
    return {bucket: 3, mode: 'cover' as const, zoomFrom: 1.05, zoomTo: 1.05, panAxis: 'y' as const, panAmount: 0.18};
  }
  if (R < 1.25) {
    return {bucket: 1, mode: 'cover' as const, zoomFrom: 1.0, zoomTo: 1.08, panAxis: 'none' as const, panAmount: 0};
  }
  if (R < 1.8) {
    return {bucket: 2, mode: 'cover' as const, zoomFrom: 1.05, zoomTo: 1.05, panAxis: 'x' as const, panAmount: 0.18};
  }
  return {bucket: 4, mode: 'cover' as const, zoomFrom: 1.0, zoomTo: 1.03, panAxis: 'x' as const, panAmount: 0.4};
}

export const TRANSITION_DURATION_SEC = 1;

export type UvScale = {
  scaleX: number;
  scaleY: number;
};

export type KenBurnsFrame = {
  mode: 'cover' | 'blur-contain';
  scaleX: number;
  scaleY: number;
  offsetX: number;
  offsetY: number;
  containScaleX: number;
  containScaleY: number;
};

export type SlideshowState = {
  fromIndex: number;
  toIndex: number;
  transitionIndex: number;
  inTransition: boolean;
  progress: number;
  fromLocalProgress: number;
  toLocalProgress: number;
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function computeCoverUv(imgAR: number, screenAR: number): UvScale {
  if (imgAR > screenAR) {
    return {scaleX: screenAR / imgAR, scaleY: 1};
  }
  return {scaleX: 1, scaleY: imgAR / screenAR};
}

export function computeContainUv(imgAR: number, screenAR: number): UvScale {
  if (imgAR > screenAR) {
    return {scaleX: 1, scaleY: imgAR / screenAR};
  }
  return {scaleX: screenAR / imgAR, scaleY: 1};
}

export function computeKenBurnsTransform(
  imgAR: number,
  screenAR: number,
  localProgress: number,
  slideIndex: number,
): KenBurnsFrame {
  const cfg = kenBurnsConfig(imgAR, screenAR);
  const p = clamp01(localProgress);
  const zoom = cfg.zoomFrom + (cfg.zoomTo - cfg.zoomFrom) * p;
  const cover = computeCoverUv(imgAR, screenAR);
  const contain = computeContainUv(imgAR, screenAR);

  const scaleX = cover.scaleX / zoom;
  const scaleY = cover.scaleY / zoom;
  const dir = slideIndex % 2 === 0 ? 1 : -1;

  let offsetX = 0;
  let offsetY = 0;
  if (cfg.panAxis === 'x') {
    offsetX = (p - 0.5) * dir * (1 - scaleX) * cfg.panAmount;
  } else if (cfg.panAxis === 'y') {
    offsetY = (p - 0.5) * dir * (1 - scaleY) * cfg.panAmount;
  }

  return {
    mode: cfg.mode === 'blur-contain' ? 'blur-contain' : 'cover',
    scaleX,
    scaleY,
    offsetX,
    offsetY,
    containScaleX: contain.scaleX,
    containScaleY: contain.scaleY,
  };
}

export function computeSlideshowState(
  timeSec: number,
  imageCount: number,
  intvlSec: number,
  transDurSec: number = TRANSITION_DURATION_SEC,
): SlideshowState {
  if (imageCount <= 1) {
    return {
      fromIndex: 0,
      toIndex: 0,
      transitionIndex: 0,
      inTransition: false,
      progress: 0,
      fromLocalProgress: 0,
      toLocalProgress: 0,
    };
  }
  const t = Math.max(0, timeSec);
  const hold = Math.max(0.01, intvlSec);
  const trans = Math.max(0.01, transDurSec);
  const slot = hold + trans;
  const slideStep = Math.floor(t / slot);
  const slotTime = t - slideStep * slot;
  const fromIndex = slideStep % imageCount;
  const toIndex = (slideStep + 1) % imageCount;
  const inTransition = slotTime >= hold;
  const progress = inTransition ? clamp01((slotTime - hold) / trans) : 0;

  const life = hold + 2 * trans;
  return {
    fromIndex,
    toIndex,
    transitionIndex: slideStep,
    inTransition,
    progress,
    fromLocalProgress: clamp01((trans + slotTime) / life),
    toLocalProgress: inTransition ? clamp01((slotTime - hold) / life) : 0,
  };
}

export function resolveClipAtTime(
  timeSec: number,
  clipDurations: number[],
): {clipIndex: number; clipTime: number} {
  const positive = clipDurations.filter((d) => Number.isFinite(d) && d > 0);
  if (positive.length === 0) return {clipIndex: 0, clipTime: Math.max(0, timeSec)};
  const total = clipDurations.reduce((sum, d) => sum + (d > 0 ? d : 0), 0);
  if (total <= 0) return {clipIndex: 0, clipTime: 0};
  let t = ((timeSec % total) + total) % total;
  for (let i = 0; i < clipDurations.length; i++) {
    const d = clipDurations[i] > 0 ? clipDurations[i] : 0;
    if (d <= 0) continue;
    if (t < d || i === clipDurations.length - 1) {
      return {clipIndex: i, clipTime: Math.min(t, Math.max(0, d - 0.001))};
    }
    t -= d;
  }
  return {clipIndex: 0, clipTime: 0};
}

export function selectTransition(spec: string, transitionIndex: number, seed: number): string {
  if (TRANSITIONS.includes(spec)) {
    return spec;
  }
  if (isTransitionGroup(spec)) {
    const group = (TRANSITION_GROUPS as Record<string, string[]>)[spec];
    const idx = hashSeed(seed, 'transition', spec, transitionIndex) % group.length;
    return group[idx];
  }
  return 'fade';
}
