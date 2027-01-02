/**
 * previewState.ts — Preview viewport & timeline helpers.
 * CLI command formatting and Theme merge live in the shared cliGrammar module.
 */
export {applyThemeChange, formatCliCommand, shellQuote} from '../cliGrammar.mjs';

export const ASPECT_PRESETS: Record<string, [number, number]> = {
  '16:9': [1280, 720],
  '3:2': [1080, 720],
  '9:16': [720, 1280],
  '1:1': [720, 720],
};

export function timeToFrameIndex(timeSec: number, fps: number, frameCount: number): number {
  if (frameCount <= 0) return 0;
  const clampedTime = Math.max(0, timeSec);
  return Math.min(Math.floor(clampedTime * fps), frameCount - 1);
}

export type CliCommandState = {
  cliPath?: string;
  audioPath: string;
  lyricsPath?: string;
  lyricsJsonPath?: string;
  title?: string;
  subtitle?: string;
  credit?: string;
  lyricOffset?: number;
  output?: string;
  crf?: number;
  width: number;
  height: number;
  fps: number;
  themeName: string;
  backdropMode: string;
  backdrop: string;
  bgImageArg?: string;
  bgImageIntvl?: number;
  bgVideoPath?: string;
  pexelsMode?: 'image' | 'video' | null;
  visualizer: string;
  lyricStyle: string;
  transition: string;
  post: string;
  beatReactive: boolean;
  noGpuFallback: boolean;
  fontFamily?: string;
  fontScale?: number;
  fgColor?: string;
  bgColor?: string;
};
