/**
 * previewApp.ts — Zero-React pure TypeScript live preview controller (--html).
 * Shares the exact same Engine, AudioAnalysis, and 127.0.0.1 assetServer as export.
 */
import {
  LYRIC_STYLES,
  POST_EFFECTS,
  PROCEDURAL_BACKDROPS,
  THEMES,
  THEME_NAMES,
  TRANSITION_GROUP_NAMES,
  TRANSITIONS,
  VISUALIZERS,
} from '../catalog.mjs';
import type {MutvEngine} from '../engine/Engine.ts';
import type {EngineConfig} from '../engine/types.ts';
import {parseFontColor} from '../color.mjs';
import {
  ASPECT_PRESETS,
  applyThemeChange,
  formatCliCommand,
  timeToFrameIndex,
  type CliCommandState,
} from './previewState.ts';

export type PreviewMeta = {
  cliPath?: string;
  explicitOverrides?: string[];
  audioPath: string;
  lyricsPath?: string;
  lyricsJsonPath?: string;
  bgImageArg?: string;
  bgVideoPath?: string;
  pexelsMode?: 'image' | 'video' | null;
  output?: string;
  crf?: number;
};

type MountOptions = {
  engine: MutvEngine;
  canvas: HTMLCanvasElement;
  config: EngineConfig;
  previewMeta: PreviewMeta;
};

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

function makeSelect(labelText: string, options: string[], value: string, onChange: (v: string) => void) {
  const wrap = document.createElement('label');
  wrap.className = 'mutv-field';
  const span = document.createElement('span');
  span.textContent = labelText;
  const sel = document.createElement('select');
  for (const opt of options) {
    const el = document.createElement('option');
    el.value = opt;
    el.textContent = opt;
    if (opt === value) el.selected = true;
    sel.appendChild(el);
  }
  sel.addEventListener('change', () => onChange(sel.value));
  wrap.append(span, sel);
  return {wrap, sel};
}

export function mountPreviewApp({engine, canvas, config, previewMeta}: MountOptions): void {
  document.body.classList.add('mutv-preview-body');

  const stage = document.createElement('div');
  stage.className = 'mutv-stage';
  canvas.replaceWith(stage);
  stage.appendChild(canvas);

  const bar = document.createElement('div');
  bar.className = 'mutv-controls';
  document.body.appendChild(bar);

  const overrides = new Set<string>(previewMeta.explicitOverrides ?? []);
  let state: EngineConfig = {...config, textStyle: {...config.textStyle}, palette: {...config.palette, accents: [...config.palette.accents]}};

  // Audio playback element
  const audio = document.createElement('audio');
  audio.preload = 'auto';
  if (state.audioUrl) audio.src = state.audioUrl;

  const bindFirstFrameRedraw = () => {
    engine.getVideoTransport()?.onFirstFrame(() => {
      const f = timeToFrameIndex(audio.currentTime, state.fps, state.frameCount);
      engine.renderAt(f);
    });
  };

  const syncVideoAndRender = (timeSec: number, frameIndex: number, waitSeek: boolean) => {
    const transport = engine.getVideoTransport();
    if (!transport) {
      engine.renderAt(frameIndex);
      return;
    }
    transport.seekTo(timeSec, {
      playing: !audio.paused,
      waitSeek,
      onReady: () => engine.renderAt(frameIndex),
    });
  };

  // Play / Pause + Scrubber row
  const transport = document.createElement('div');
  transport.className = 'mutv-row';
  const playBtn = document.createElement('button');
  playBtn.textContent = 'Play';
  const scrubber = document.createElement('input');
  scrubber.type = 'range';
  scrubber.min = '0';
  scrubber.max = String(Math.max(0, state.frameCount - 1));
  scrubber.value = '0';
  scrubber.className = 'mutv-scrubber';
  const timeLabel = document.createElement('span');
  timeLabel.className = 'mutv-time';
  timeLabel.textContent = `${fmtTime(0)} / ${fmtTime(state.durationSec)}`;
  const statusLabel = document.createElement('span');
  statusLabel.className = 'mutv-status';
  transport.append(playBtn, scrubber, timeLabel, statusLabel);
  bar.appendChild(transport);

  let rafId = 0;
  const tick = () => {
    if (!audio.paused) {
      const frame = timeToFrameIndex(audio.currentTime, state.fps, state.frameCount);
      scrubber.value = String(frame);
      timeLabel.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(state.durationSec)}`;
      syncVideoAndRender(audio.currentTime, frame, false);
      rafId = requestAnimationFrame(tick);
    }
  };

  playBtn.addEventListener('click', () => {
    const transport = engine.getVideoTransport();
    if (audio.paused) {
      void audio.play();
      transport?.setPlaying(true);
      playBtn.textContent = 'Pause';
      rafId = requestAnimationFrame(tick);
    } else {
      audio.pause();
      transport?.setPlaying(false);
      playBtn.textContent = 'Play';
      cancelAnimationFrame(rafId);
    }
  });

  audio.addEventListener('ended', () => {
    playBtn.textContent = 'Play';
    engine.getVideoTransport()?.setPlaying(false);
    cancelAnimationFrame(rafId);
  });

  scrubber.addEventListener('input', () => {
    const frame = Number.parseInt(scrubber.value, 10) || 0;
    const t = frame / state.fps;
    audio.currentTime = Math.min(t, state.durationSec);
    timeLabel.textContent = `${fmtTime(t)} / ${fmtTime(state.durationSec)}`;
    syncVideoAndRender(t, frame, true);
  });

  // Layer & Theme controls
  const layersRow = document.createElement('div');
  layersRow.className = 'mutv-row';
  const applyUpdate = async (patch: Partial<EngineConfig>) => {
    state = {...state, ...patch};
    await engine.updateConfig(patch);
    bindFirstFrameRedraw();
    const frame = timeToFrameIndex(audio.currentTime, state.fps, state.frameCount);
    syncVideoAndRender(audio.currentTime, frame, true);
  };

  const backdropSel = makeSelect('Backdrop', PROCEDURAL_BACKDROPS, state.backdrop, (v) => {
    overrides.add('backdrop');
    void applyUpdate({backdropMode: 'procedural', backdrop: v});
  });
  if (state.backdropMode !== 'procedural') backdropSel.sel.disabled = true;

  const vizSel = makeSelect('Visualizer', VISUALIZERS, state.visualizer, (v) => {
    overrides.add('visualizer');
    void applyUpdate({visualizer: v});
  });
  const lyricSel = makeSelect('Lyrics', LYRIC_STYLES, state.lyricStyle, (v) => {
    overrides.add('lyricStyle');
    void applyUpdate({lyricStyle: v});
  });
  const transSel = makeSelect(
    'Transition',
    [...TRANSITION_GROUP_NAMES, ...TRANSITIONS],
    state.transition,
    (v) => {
      overrides.add('transition');
      void applyUpdate({transition: v});
    },
  );
  const postSel = makeSelect('Post', POST_EFFECTS, state.post, (v) => {
    overrides.add('post');
    void applyUpdate({post: v});
  });
  const themeSel = makeSelect('Theme', THEME_NAMES, state.themeName, (nextTheme) => {
    const merged = applyThemeChange(state, nextTheme, overrides);
    if (merged.backdropMode === 'procedural') backdropSel.sel.value = merged.backdrop;
    vizSel.sel.value = merged.visualizer;
    lyricSel.sel.value = merged.lyricStyle;
    transSel.sel.value = merged.transition;
    postSel.sel.value = merged.post;
    void applyUpdate({
      themeName: merged.themeName,
      backdrop: merged.backdrop,
      visualizer: merged.visualizer,
      lyricStyle: merged.lyricStyle,
      transition: merged.transition,
      post: merged.post,
      palette: merged.palette,
    });
  });

  const aspectSel = makeSelect('Aspect', Object.keys(ASPECT_PRESETS), '3:2', (ratio) => {
    const [w, h] = ASPECT_PRESETS[ratio];
    canvas.width = w;
    canvas.height = h;
    void applyUpdate({width: w, height: h});
  });

  layersRow.append(
    themeSel.wrap,
    backdropSel.wrap,
    vizSel.wrap,
    lyricSel.wrap,
    transSel.wrap,
    postSel.wrap,
    aspectSel.wrap,
  );
  bar.appendChild(layersRow);

  // Typography & CLI Copy row
  const styleRow = document.createElement('div');
  styleRow.className = 'mutv-row';

  const scaleWrap = document.createElement('label');
  scaleWrap.className = 'mutv-field';
  scaleWrap.textContent = 'Font Scale ';
  const scaleInput = document.createElement('input');
  scaleInput.type = 'number';
  scaleInput.min = '0.1';
  scaleInput.max = '10';
  scaleInput.step = '0.1';
  scaleInput.value = String(state.textStyle.fontScale);
  scaleInput.style.width = '4.5rem';
  scaleInput.addEventListener('change', () => {
    const v = Math.min(10, Math.max(0.1, Number.parseFloat(scaleInput.value) || 1));
    scaleInput.value = String(v);
    void applyUpdate({textStyle: {...state.textStyle, fontScale: v}});
  });
  scaleWrap.appendChild(scaleInput);

  const fgWrap = document.createElement('label');
  fgWrap.className = 'mutv-field';
  fgWrap.textContent = 'FG ';
  const fgInput = document.createElement('input');
  fgInput.type = 'text';
  fgInput.placeholder = state.palette.fill;
  fgInput.value = state.textStyle.fgColor ?? '';
  fgInput.style.width = '6.5rem';
  fgInput.addEventListener('change', () => {
    const raw = fgInput.value.trim();
    const parsed = raw ? parseFontColor(raw) : undefined;
    if (raw && !parsed) {
      statusLabel.textContent = `Invalid FG color: ${raw}`;
      return;
    }
    statusLabel.textContent = '';
    void applyUpdate({textStyle: {...state.textStyle, fgColor: parsed}});
  });
  fgWrap.appendChild(fgInput);

  const bgWrap = document.createElement('label');
  bgWrap.className = 'mutv-field';
  bgWrap.textContent = 'BG ';
  const bgInput = document.createElement('input');
  bgInput.type = 'text';
  bgInput.placeholder = state.palette.stroke;
  bgInput.value = state.textStyle.bgColor ?? '';
  bgInput.style.width = '6.5rem';
  bgInput.addEventListener('change', () => {
    const raw = bgInput.value.trim();
    const parsed = raw ? parseFontColor(raw) : undefined;
    if (raw && !parsed) {
      statusLabel.textContent = `Invalid BG color: ${raw}`;
      return;
    }
    statusLabel.textContent = '';
    void applyUpdate({textStyle: {...state.textStyle, bgColor: parsed}});
  });
  bgWrap.appendChild(bgInput);

  const copyBtn = document.createElement('button');
  copyBtn.textContent = 'Copy CLI Command';
  copyBtn.addEventListener('click', async () => {
    const cliState: CliCommandState = {
      cliPath: previewMeta.cliPath,
      audioPath: previewMeta.audioPath,
      lyricsPath: previewMeta.lyricsPath,
      lyricsJsonPath: previewMeta.lyricsJsonPath,
      title: state.title,
      subtitle: state.subtitle,
      credit: state.credit,
      lyricOffset: state.lyricOffset,
      output: previewMeta.output,
      crf: previewMeta.crf,
      width: state.width,
      height: state.height,
      fps: state.fps,
      themeName: state.themeName,
      backdropMode: state.backdropMode,
      backdrop: state.backdrop,
      bgImageArg: previewMeta.bgImageArg,
      bgImageIntvl: state.bgImageIntvl,
      bgVideoPath: previewMeta.bgVideoPath,
      pexelsMode: previewMeta.pexelsMode,
      visualizer: state.visualizer,
      lyricStyle: state.lyricStyle,
      transition: state.transition,
      post: state.post,
      beatReactive: state.beatReactive,
      noGpuFallback: state.noGpuFallback,
      fontFamily: state.textStyle.fontFamily || undefined,
      fontScale: state.textStyle.fontScale,
      fgColor: state.textStyle.fgColor,
      bgColor: state.textStyle.bgColor,
    };
    const cmd = formatCliCommand(cliState);
    try {
      await navigator.clipboard.writeText(cmd);
      statusLabel.textContent = 'Copied CLI command!';
    } catch {
      statusLabel.textContent = cmd;
    }
  });

  // Ensure initial theme preset aligns if theme is unknown.
  if (!THEMES[state.themeName as keyof typeof THEMES]) themeSel.sel.value = 'neon';

  styleRow.append(scaleWrap, fgWrap, bgWrap, copyBtn);
  bar.appendChild(styleRow);

  // Render initial frame immediately and redraw once first video frame decodes.
  bindFirstFrameRedraw();
  engine.renderAt(0);
}
