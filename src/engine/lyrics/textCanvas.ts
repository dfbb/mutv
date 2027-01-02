import * as THREE from 'three';
import {
  ARABIC_SCRIPT_RE,
  CJK_SCRIPT_RE,
  detectLang,
  splitGraphemes,
} from '../../langDetect.mjs';
import {frustumAtZ} from '../sceneToolkit.ts';
import type {LyricLine, TextStyle, ThemePalette, Word} from '../types.ts';

const MAX_CANVAS_DIM = 2048;

const SYSTEM_FONTS: Record<string, string> = {
  ja: '"Hiragino Sans", "Yu Gothic", "Noto Sans CJK JP", "Noto Sans JP", sans-serif',
  kr: '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans CJK KR", "Noto Sans KR", sans-serif',
  zh_TW: '"PingFang TC", "Microsoft JhengHei", "Noto Sans CJK TC", "Noto Sans TC", sans-serif',
  zh_CN: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Noto Sans SC", sans-serif',
  ar: '"Geeza Pro", "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif',
  en: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans", sans-serif',
};

export const graphemes = splitGraphemes;

export function resolveTextColors(
  textStyle: TextStyle,
  palette: ThemePalette,
): {fgColor: string; bgColor: string} {
  return {
    fgColor: textStyle.fgColor ?? palette.fill,
    bgColor: textStyle.bgColor ?? palette.stroke,
  };
}

export function detectTextDirection(text: string): 'ltr' | 'rtl' {
  return ARABIC_SCRIPT_RE.test(text) ? 'rtl' : 'ltr';
}

export function resolveFontFamily(textStyle: TextStyle, sampleText: string): string {
  const lang = detectLang(sampleText);
  const fallback = SYSTEM_FONTS[lang] ?? SYSTEM_FONTS.en;
  const explicit = textStyle.fontFamily.trim();
  if (explicit) {
    const escaped = explicit.replace(/"/g, '\\"');
    return `"${escaped}", ${fallback}`;
  }
  return fallback;
}

export type SafeArea = {
  baseUnit: number;
  safeWidth: number;
  safeHeight: number;
  baseFontPx: number;
  padX: number;
  padY: number;
};

export function computeSafeArea(width: number, height: number): SafeArea {
  const baseUnit = Math.min(width, height);
  const padX = Math.max(24, Math.round(width * 0.08));
  const padY = Math.max(20, Math.round(height * 0.08));
  return {
    baseUnit,
    safeWidth: Math.max(120, width - padX * 2),
    safeHeight: Math.max(120, height - padY * 2),
    baseFontPx: Math.max(18, Math.round(baseUnit * 0.068)),
    padX,
    padY,
  };
}

export function worldScaleForCamera(
  width: number,
  height: number,
  camera?: THREE.PerspectiveCamera,
  worldZ = 0,
): {worldWidth: number; worldHeight: number; pxToWorld: number} {
  const {width: worldWidth, height: worldHeight} = frustumAtZ({width, height, camera}, worldZ);
  const pxToWorld = worldHeight / Math.max(1, height);
  return {
    worldWidth,
    worldHeight,
    pxToWorld,
  };
}

function pushGraphemeWrapped(
  token: string,
  maxWidth: number,
  measure: (s: string) => number,
  out: string[],
): string {
  let current = '';
  for (const g of graphemes(token)) {
    const next = current + g;
    if (current && measure(next) > maxWidth) {
      out.push(current);
      current = g;
    } else {
      current = next;
    }
  }
  return current;
}

function wrapSingleParagraph(
  paragraph: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const trimmed = paragraph.trim();
  if (!trimmed) return [];
  if (measure(trimmed) <= maxWidth) return [trimmed];

  if (CJK_SCRIPT_RE.test(trimmed) && !/\s/.test(trimmed)) {
    const lines: string[] = [];
    const tail = pushGraphemeWrapped(trimmed, maxWidth, measure, lines);
    if (tail) lines.push(tail);
    return lines;
  }

  const words = trimmed.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (CJK_SCRIPT_RE.test(word) && measure(word) > maxWidth) {
      if (current) {
        lines.push(current);
        current = '';
      }
      current = pushGraphemeWrapped(word, maxWidth, measure, lines);
      continue;
    }

    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) {
      lines.push(current);
      current = '';
    }
    if (measure(word) <= maxWidth) {
      current = word;
    } else {
      current = pushGraphemeWrapped(word, maxWidth, measure, lines);
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function wrapTextLines(
  text: string,
  maxWidth: number,
  measure: (s: string) => number,
): string[] {
  const paragraphs = String(text ?? '').split(/\r?\n/);
  const result: string[] = [];
  for (const p of paragraphs) {
    result.push(...wrapSingleParagraph(p, maxWidth, measure));
  }
  return result;
}

export function computeActiveLineIndex(lyrics: LyricLine[], timeSec: number): number {
  for (let i = 0; i < lyrics.length; i++) {
    if (timeSec >= lyrics[i].start && timeSec < lyrics[i].end) return i;
  }
  return -1;
}

export function computeAnchorLineIndex(lyrics: LyricLine[], timeSec: number): number {
  if (lyrics.length === 0) return -1;
  const active = computeActiveLineIndex(lyrics, timeSec);
  if (active >= 0) return active;
  for (let i = lyrics.length - 1; i >= 0; i--) {
    if (timeSec >= lyrics[i].end) return i;
  }
  return 0;
}

export type TextSurfaceOptions = {
  text: string;
  width: number;
  height: number;
  textStyle: TextStyle;
  palette: ThemePalette;
  fontSizePx?: number;
  fontWeight?: number | string;
  maxWidthPx?: number;
  maxHeightPx?: number;
  maxAnimScale?: number;
  worldZ?: number;
  words?: Word[];
  lineStart?: number;
  lineEnd?: number;
  lineHeightRatio?: number;
  zoomBoost?: number;
  strokeWidthRatio?: number;
  glowColor?: string;
  glowBlurRatio?: number;
  highlightColor?: string;
  baseAlpha?: number;
  underlineHighlight?: boolean;
  align?: CanvasTextAlign;
  textDirection?: 'ltr' | 'rtl';
  camera?: THREE.PerspectiveCamera;
};

export type LineRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
  text: string;
};

export type TextSurfaceDrawState = {
  highlightProgress?: number;
  revealProgress?: number;
  showCursor?: boolean;
};

export type TextSurface = {
  texture: THREE.CanvasTexture;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cssWidth: number;
  cssHeight: number;
  worldWidth: number;
  worldHeight: number;
  direction: 'ltr' | 'rtl';
  lines: string[];
  lineRects: LineRect[];
  redraw: (state?: TextSurfaceDrawState) => void;
  progressAtTime: (timeSec: number) => number;
  dispose: () => void;
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function drawLinesPass(
  ctx: CanvasRenderingContext2D,
  lineRects: LineRect[],
  opts: {
    fgColor: string;
    bgColor: string;
    strokeWidth: number;
    glowColor?: string;
    glowBlur: number;
    alpha: number;
  },
): void {
  ctx.save();
  ctx.globalAlpha = opts.alpha;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.miterLimit = 2;

  if (opts.glowColor && opts.glowBlur > 0) {
    ctx.shadowColor = opts.glowColor;
    ctx.shadowBlur = opts.glowBlur;
  } else {
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
  }

  ctx.strokeStyle = opts.bgColor;
  ctx.lineWidth = opts.strokeWidth;
  ctx.fillStyle = opts.fgColor;

  for (const rect of lineRects) {
    ctx.strokeText(rect.text, rect.centerX, rect.centerY);
  }
  for (const rect of lineRects) {
    ctx.fillText(rect.text, rect.centerX, rect.centerY);
  }
  ctx.restore();
}

export function bakeTextSurface(options: TextSurfaceOptions): TextSurface {
  const safe = computeSafeArea(options.width, options.height);
  const {fgColor, bgColor} = resolveTextColors(options.textStyle, options.palette);
  const fontScale = Math.max(0.1, Math.min(10, options.textStyle.fontScale || 1));
  const fontSize = Math.max(10, (options.fontSizePx ?? safe.baseFontPx) * fontScale);
  const fontWeight = options.fontWeight ?? 700;
  const fontFamily = resolveFontFamily(options.textStyle, options.text);
  const fontSpec = `${fontWeight} ${fontSize}px ${fontFamily}`;
  const direction = options.textDirection ?? detectTextDirection(options.text);
  const animScale = Math.max(1, options.maxAnimScale ?? 1);
  const maxWidth = Math.max(80, (options.maxWidthPx ?? safe.safeWidth) / animScale);
  const lineHeightRatio = options.lineHeightRatio ?? 1.28;
  const lineHeight = fontSize * lineHeightRatio;
  const strokeWidth = Math.max(2, fontSize * (options.strokeWidthRatio ?? 0.14));
  const glowBlur = options.glowColor ? fontSize * (options.glowBlurRatio ?? 0.35) : 0;

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) {
    throw new Error('Failed to create Canvas2D context for text measurement.');
  }
  measureCtx.font = fontSpec;
  measureCtx.direction = direction;

  const lines = wrapTextLines(options.text, maxWidth, (s) => measureCtx.measureText(s).width);
  const safeLines = lines.length > 0 ? lines : [''];
  const lineWidths = safeLines.map((l) => Math.max(1, measureCtx.measureText(l).width));
  const maxLineWidth = Math.max(...lineWidths);

  const padX = Math.ceil(strokeWidth * 1.4 + glowBlur * 1.1 + fontSize * 0.32);
  const padY = Math.ceil(strokeWidth * 1.4 + glowBlur * 1.1 + fontSize * 0.32);
  const cssWidth = Math.max(4, Math.ceil(maxLineWidth + padX * 2));
  const cssHeight = Math.max(4, Math.ceil(safeLines.length * lineHeight + padY * 2));

  const targetDpr = Math.min(2.5, Math.max(1.5, options.zoomBoost ?? 1.75));
  const dpr = Math.max(
    1,
    Math.min(targetDpr, MAX_CANVAS_DIM / cssWidth, MAX_CANVAS_DIM / cssHeight),
  );

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(4, Math.ceil(cssWidth * dpr));
  canvas.height = Math.max(4, Math.ceil(cssHeight * dpr));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create Canvas2D context for text surface.');
  }

  const align: CanvasTextAlign = options.align ?? 'center';
  const lineRects: LineRect[] = safeLines.map((lineText, idx) => {
    const w = lineWidths[idx];
    const centerY = padY + idx * lineHeight + lineHeight * 0.5;
    const anchorX = align === 'left' ? padX : align === 'right' ? cssWidth - padX : cssWidth * 0.5;
    const x = align === 'left' ? padX : align === 'right' ? cssWidth - padX - w : (cssWidth - w) * 0.5;
    return {
      x,
      y: centerY - fontSize * 0.55,
      width: w,
      height: fontSize * 1.15,
      centerX: anchorX,
      centerY,
      text: lineText,
    };
  });

  const totalLineWidth = lineWidths.reduce((sum, w) => sum + w, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const worldZ = options.worldZ ?? 0;
  const {pxToWorld} = worldScaleForCamera(options.width, options.height, options.camera, worldZ);
  const accentColor = options.highlightColor ?? options.palette.accents[0] ?? fgColor;
  let lastDrawKey = '';

  // Pre-measure visual word weights from the loaded font so variable-width Latin & RTL align accurately.
  const spaceW = Math.max(0, measureCtx.measureText(' ').width);
  const wordWidths = (options.words ?? []).map((w, idx, arr) => {
    const baseW = Math.max(1, measureCtx.measureText(w.text).width);
    const trailingSpace = idx < arr.length - 1 && /\s/.test(options.text) ? spaceW * 0.5 : 0;
    return baseW + trailingSpace;
  });
  const totalWordWidth = wordWidths.reduce((sum, w) => sum + w, 0);

  const progressAtTime = (timeSec: number): number => {
    const words = options.words;
    const start = options.lineStart ?? 0;
    const end = options.lineEnd ?? start;
    if (timeSec <= start) return 0;
    if (end > start && timeSec >= end) return 1;
    if (!words || words.length === 0 || totalWordWidth <= 0) {
      return end > start ? clamp01((timeSec - start) / (end - start)) : 0;
    }
    let consumed = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (timeSec >= w.end) {
        consumed += wordWidths[i];
        continue;
      }
      if (timeSec > w.start) {
        consumed += wordWidths[i] * ((timeSec - w.start) / Math.max(1e-6, w.end - w.start));
      }
      break;
    }
    return clamp01(consumed / totalWordWidth);
  };

  const redraw = (state: TextSurfaceDrawState = {}) => {
    const revealQ = state.revealProgress === undefined ? undefined : Number(clamp01(state.revealProgress).toFixed(3));
    const highlightQ = state.highlightProgress === undefined ? undefined : Number(clamp01(state.highlightProgress).toFixed(3));
    const showCursor = Boolean(state.showCursor);
    const key = `${revealQ?.toFixed(3) ?? 'full'}|${highlightQ?.toFixed(3) ?? 'none'}|${showCursor ? 1 : 0}`;
    if (key === lastDrawKey) return;
    lastDrawKey = key;
    const reveal = revealQ;
    const highlight = highlightQ;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssWidth, cssHeight);
    ctx.font = fontSpec;
    ctx.direction = direction;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';

    const buildLineClips = (progress: number) => {
      const dist = progress * totalLineWidth;
      let consumed = 0;
      return lineRects.map((rect) => {
        const local = clamp01((dist - consumed) / Math.max(1, rect.width));
        consumed += rect.width;
        const clipW = rect.width * local;
        const clipX = direction === 'rtl' ? rect.x + rect.width - clipW : rect.x;
        return {rect, local, clipX, clipW};
      });
    };

    if (reveal !== undefined) {
      const clips = buildLineClips(reveal);
      const padClip = strokeWidth + glowBlur + 4;
      ctx.save();
      ctx.beginPath();
      for (const c of clips) {
        if (c.clipW <= 0.5) continue;
        const left = direction === 'ltr'
          ? c.rect.x - padClip
          : c.local >= 0.999
            ? c.rect.x - padClip
            : c.clipX;
        const right = direction === 'rtl'
          ? c.rect.x + c.rect.width + padClip
          : c.local >= 0.999
            ? c.rect.x + c.rect.width + padClip
            : c.rect.x + c.clipW;
        ctx.rect(left, c.rect.y - padClip, Math.max(0, right - left), c.rect.height + padClip * 2);
      }
      ctx.clip();
      drawLinesPass(ctx, lineRects, {
        fgColor,
        bgColor,
        strokeWidth,
        glowColor: options.glowColor,
        glowBlur,
        alpha: 1,
      });
      ctx.restore();

      if (showCursor) {
        let cursorClip = clips[0];
        for (const c of clips) {
          cursorClip = c;
          if (c.local < 1) break;
        }
        const cursorX = direction === 'rtl' ? cursorClip.clipX : cursorClip.clipX + cursorClip.clipW;
        const cursorW = Math.max(2, fontSize * 0.08);
        ctx.save();
        ctx.fillStyle = fgColor;
        ctx.strokeStyle = bgColor;
        ctx.lineWidth = Math.max(1, cursorW * 0.45);
        ctx.fillRect(cursorX - cursorW * 0.5, cursorClip.rect.y, cursorW, cursorClip.rect.height);
        ctx.restore();
      }
    } else if (highlight !== undefined) {
      drawLinesPass(ctx, lineRects, {
        fgColor,
        bgColor,
        strokeWidth,
        glowColor: undefined,
        glowBlur: 0,
        alpha: options.baseAlpha ?? 0.56,
      });

      if (highlight > 0.001) {
        const clips = buildLineClips(highlight);
        const padClip = strokeWidth + glowBlur + 4;
        ctx.save();
        ctx.beginPath();
        for (const c of clips) {
          if (c.clipW <= 0.5) continue;
          ctx.rect(c.clipX, c.rect.y - padClip, c.clipW, c.rect.height + padClip * 2);
        }
        ctx.clip();
        drawLinesPass(ctx, lineRects, {
          fgColor,
          bgColor,
          strokeWidth,
          glowColor: accentColor,
          glowBlur: Math.max(glowBlur, fontSize * 0.32),
          alpha: 1,
        });
        ctx.restore();

        if (options.underlineHighlight) {
          ctx.save();
          ctx.fillStyle = accentColor;
          const barH = Math.max(3, fontSize * 0.09);
          for (const c of clips) {
            if (c.clipW <= 0.5) continue;
            ctx.fillRect(c.clipX, c.rect.y + c.rect.height * 0.98, c.clipW, barH);
          }
          ctx.restore();
        }
      }
    } else {
      drawLinesPass(ctx, lineRects, {
        fgColor,
        bgColor,
        strokeWidth,
        glowColor: options.glowColor,
        glowBlur,
        alpha: options.baseAlpha ?? 1,
      });
    }

    texture.needsUpdate = true;
  };

  redraw();

  const maxWorldH = (options.maxHeightPx ?? safe.safeHeight) * pxToWorld;
  const rawWorldW = cssWidth * pxToWorld;
  const rawWorldH = cssHeight * pxToWorld;
  const fitScale = rawWorldH > maxWorldH && rawWorldH > 0 ? maxWorldH / rawWorldH : 1;

  return {
    texture,
    canvas,
    ctx,
    cssWidth,
    cssHeight,
    worldWidth: rawWorldW * fitScale,
    worldHeight: rawWorldH * fitScale,
    direction,
    lines: safeLines,
    lineRects,
    redraw,
    progressAtTime,
    dispose() {
      texture.dispose();
    },
  };
}

export function createSurfaceMesh(surface: TextSurface, z = 0): {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  geometry: THREE.PlaneGeometry;
  material: THREE.MeshBasicMaterial;
  dispose: () => void;
} {
  const geometry = new THREE.PlaneGeometry(surface.worldWidth, surface.worldHeight);
  const material = new THREE.MeshBasicMaterial({
    map: surface.texture,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(0, 0, z);
  mesh.renderOrder = 20;
  return {
    mesh,
    geometry,
    material,
    dispose() {
      geometry.dispose();
      material.dispose();
      surface.dispose();
    },
  };
}
