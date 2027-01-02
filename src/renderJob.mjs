/**
 * renderJob.mjs — Deep Render Job preparation module.
 * Resolves CLI flags, Theme defaults, Audio Analysis, parse-once lyrics + language detection,
 * local font selection, and optional Asset Provider media into one complete immutable Render Job.
 */
import {existsSync, readdirSync, statSync} from 'node:fs';
import {basename, dirname, extname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {
  DEFAULT_BG_IMAGE_INTVL,
  DEFAULT_CRF,
  DEFAULT_FPS,
  DEFAULT_OFFSET,
  DEFAULT_RES,
  DEFAULT_THEME,
  DEFAULT_TITLE,
  LYRIC_STYLES,
  POST_EFFECTS,
  PROCEDURAL_BACKDROPS,
  THEMES,
  THEME_NAMES,
  TRANSITION_GROUP_NAMES,
  TRANSITIONS,
  VISUALIZERS,
  isTransitionGroup,
  isValidTransition,
} from './catalog.mjs';
import {formatHelp, parseCliArgs} from './cliGrammar.mjs';
import {parseFontColor} from './color.mjs';
import {detectLang} from './langDetect.mjs';
import {analyzeAudio as defaultAnalyzeAudio} from './audio/analyze.mjs';
import {parseLyricsFile as defaultParseLyricsFile} from './lyrics/parseLyrics.mjs';
import {createPexelsAssetProvider} from './pexelsBg.mjs';

const DEFAULT_SRC_DIR = dirname(fileURLToPath(import.meta.url));
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif)$/i;
const BG_SOURCE_FLAGS = [
  'backdrop',
  'bg-image',
  'bg-video',
  'bg-pexels-image',
  'bg-pexels-video',
];

export {formatHelp, parseCliArgs};

function parseColor(raw, flag, warn) {
  const parsed = parseFontColor(raw);
  if (parsed) return parsed;
  warn(`Warning: invalid ${flag} "${raw}" (expected R:G:B, #hex, or CSS color name); falling back to theme palette.`);
  return undefined;
}

function parseFontScale(raw, warn) {
  if (raw === undefined) return 1;
  const val = Number.parseFloat(String(raw));
  if (!Number.isFinite(val) || val <= 0) {
    warn(`Warning: invalid --font-scale "${raw}" (must be positive); falling back to 1.`);
    return 1;
  }
  return Math.min(10, Math.max(0.1, val));
}

function normalizeTitle(raw) {
  const text = raw === undefined ? DEFAULT_TITLE : String(raw);
  return text.replace(/\s+/g, ' ').trim().slice(0, 50);
}

function assertEnum(value, valid, flag) {
  if (!valid.includes(value)) {
    throw new Error(`Invalid ${flag} "${value}". Valid values: ${valid.join(', ')}`);
  }
}

function pickOnce(items, rng) {
  const idx = Math.floor(rng() * items.length);
  return items[Math.max(0, Math.min(items.length - 1, idx))];
}

function resolveFontSelection({fontArg, lang, fontBase, rng, log, exists, readdir}) {
  if (!fontArg) return {fontFamily: '', fontPath: undefined};
  const langDir = exists(join(fontBase, lang)) ? lang : 'en';
  const fontDir = join(fontBase, langDir);
  if (!exists(fontDir)) {
    throw new Error(`Font library directory not found: ${fontDir}`);
  }
  const avail = readdir(fontDir).filter((f) => f.endsWith('.woff2')).sort();
  if (avail.length === 0) {
    throw new Error(`No .woff2 fonts found in ${fontDir}`);
  }
  let file;
  if (fontArg === 'random') {
    file = pickOnce(avail, rng);
    log(`Selected font (${langDir}, random): ${file.replace(/\.woff2$/, '')}`);
  } else {
    file = fontArg.endsWith('.woff2') ? fontArg : `${fontArg}.woff2`;
    if (!avail.includes(file)) {
      const names = avail.map((f) => f.replace(/\.woff2$/, '')).join(', ');
      throw new Error(`Font "${fontArg}" not found in font/${langDir}. Available: ${names}`);
    }
    log(`Selected font (${langDir}): ${file.replace(/\.woff2$/, '')}`);
  }
  return {
    fontFamily: file.replace(/\.woff2$/, ''),
    fontPath: join(fontDir, file),
  };
}

/**
 * Resolves a complete, immutable Render Job from CLI arguments plus injectable I/O ports.
 * Returns `{help: true, helpText}` immediately on `--help` without running any I/O.
 */
export async function prepareRenderJob(argv, ports = {}) {
  const srcDir = ports.srcDir ?? DEFAULT_SRC_DIR;
  const fontBase = ports.fontBase ?? resolve(srcDir, '..', 'font');
  const rng = ports.rng ?? Math.random;
  const log = ports.log ?? ((msg) => console.log(msg));
  const warn = ports.warn ?? ((msg) => console.warn(msg));
  const exists = ports.exists ?? existsSync;
  const stat = ports.stat ?? statSync;
  const readdir = ports.readdir ?? readdirSync;
  const analyzeAudio = ports.analyzeAudio ?? defaultAnalyzeAudio;
  const parseLyricsFile = ports.parseLyricsFile ?? defaultParseLyricsFile;
  const assetProvider = ports.assetProvider ?? createPexelsAssetProvider({
    keyFile: resolve(srcDir, '..', 'scripts', 'api.key'),
    cacheDir: resolve(srcDir, '..', 'cache'),
  });

  const opts = parseCliArgs(argv);
  if (opts.help) {
    return Object.freeze({help: true, helpText: formatHelp()});
  }

  if (!opts.audio) {
    throw new Error('--audio is required. Run with --help for usage.');
  }
  const audioPath = resolve(opts.audio);
  if (!exists(audioPath)) {
    throw new Error(`Audio file not found: ${audioPath}`);
  }

  let width = DEFAULT_RES.width;
  let height = DEFAULT_RES.height;
  if (opts.res !== undefined) {
    const m = String(opts.res).match(/^(\d+)x(\d+)$/i);
    if (!m) {
      throw new Error(`Invalid --res "${opts.res}". Expected positive even WxH (e.g. 1080x720).`);
    }
    width = Number.parseInt(m[1], 10);
    height = Number.parseInt(m[2], 10);
    if (width <= 0 || height <= 0 || width % 2 !== 0 || height % 2 !== 0) {
      throw new Error(`Invalid --res "${opts.res}". Width and height must be positive even integers.`);
    }
  }

  let fps = DEFAULT_FPS;
  if (opts.fps !== undefined) {
    if (!/^\d+$/.test(String(opts.fps))) {
      throw new Error(`Invalid --fps "${opts.fps}". Must be a positive integer.`);
    }
    fps = Number.parseInt(opts.fps, 10);
    if (fps <= 0) {
      throw new Error(`Invalid --fps "${opts.fps}". Must be a positive integer.`);
    }
  }

  let lyricOffset = DEFAULT_OFFSET;
  if (opts.offset !== undefined) {
    lyricOffset = Number.parseFloat(opts.offset);
    if (!Number.isFinite(lyricOffset)) {
      throw new Error(`Invalid --offset "${opts.offset}". Must be a finite number.`);
    }
  }

  let crf = DEFAULT_CRF;
  if (opts.crf !== undefined) {
    crf = Number.parseFloat(opts.crf);
    if (!Number.isFinite(crf) || crf < 0 || crf > 51) {
      throw new Error(`Invalid --crf "${opts.crf}". Must be between 0 and 51.`);
    }
  }

  const rawTheme = opts.theme ?? DEFAULT_THEME;
  let themeName = rawTheme;
  if (rawTheme === 'random') {
    themeName = pickOnce(THEME_NAMES, rng);
    log(`Selected theme (random): ${themeName}`);
  } else {
    assertEnum(rawTheme, THEME_NAMES, '--theme');
  }
  const theme = THEMES[themeName];

  const activeBgFlags = BG_SOURCE_FLAGS.filter((f) => opts[f]);
  if (activeBgFlags.length > 1) {
    throw new Error(
      `Backdrop sources are mutually exclusive (got: ${activeBgFlags.map((f) => `--${f}`).join(', ')}).`,
    );
  }

  if (opts.backdrop !== undefined) assertEnum(opts.backdrop, PROCEDURAL_BACKDROPS, '--backdrop');
  if (opts.visualizer !== undefined) assertEnum(opts.visualizer, VISUALIZERS, '--visualizer');
  if (opts['lyric-style'] !== undefined) assertEnum(opts['lyric-style'], LYRIC_STYLES, '--lyric-style');
  if (opts.post !== undefined) assertEnum(opts.post, POST_EFFECTS, '--post');
  if (opts['bg-image-trans'] !== undefined && !isTransitionGroup(opts['bg-image-trans'])) {
    throw new Error(
      `Invalid --bg-image-trans "${opts['bg-image-trans']}". Valid groups: ${TRANSITION_GROUP_NAMES.join(', ')}`,
    );
  }
  if (opts.transition !== undefined && !isValidTransition(opts.transition)) {
    throw new Error(
      `Invalid --transition "${opts.transition}". Valid values: ${[...TRANSITION_GROUP_NAMES, ...TRANSITIONS].join(', ')}`,
    );
  }

  let bgImageIntvl = DEFAULT_BG_IMAGE_INTVL;
  if (opts['bg-image-intvl'] !== undefined) {
    bgImageIntvl = Number.parseFloat(opts['bg-image-intvl']);
    if (!Number.isFinite(bgImageIntvl) || bgImageIntvl <= 0) {
      throw new Error(`Invalid --bg-image-intvl "${opts['bg-image-intvl']}". Must be a positive number.`);
    }
  }

  let backdropMode = 'procedural';
  let backdrop = opts.backdrop ?? theme.backdrop;
  let bgImageArg;
  let bgImagePaths = [];
  let bgVideoPath;
  let videoClips = [];
  let pexelsMode = null;

  if (opts['bg-image']) {
    const resolvedBg = resolve(opts['bg-image']);
    if (!exists(resolvedBg)) {
      throw new Error(`Background image path not found: ${resolvedBg}`);
    }
    bgImageArg = resolvedBg;
    if (stat(resolvedBg).isDirectory()) {
      const files = readdir(resolvedBg).filter((f) => IMAGE_EXT_RE.test(f)).sort();
      if (files.length === 0) {
        throw new Error(`No images (jpg/jpeg/png/webp/gif) found in directory: ${resolvedBg}`);
      }
      bgImagePaths = files.map((f) => join(resolvedBg, f));
    } else {
      bgImagePaths = [resolvedBg];
    }
    backdropMode = 'image';
    backdrop = 'image';
  } else if (opts['bg-video']) {
    const resolvedVideo = resolve(opts['bg-video']);
    if (!exists(resolvedVideo) || stat(resolvedVideo).isDirectory()) {
      throw new Error(`Background video file not found: ${resolvedVideo}`);
    }
    bgVideoPath = resolvedVideo;
    videoClips = [resolvedVideo];
    backdropMode = 'video';
    backdrop = 'video';
  } else if (opts['bg-pexels-image']) {
    pexelsMode = 'image';
    backdropMode = 'image';
    backdrop = 'image';
  } else if (opts['bg-pexels-video']) {
    pexelsMode = 'video';
    backdropMode = 'video';
    backdrop = 'video';
  }

  let lyricsPath;
  let lyricsJsonPath;
  if (opts.lyrics) {
    lyricsPath = resolve(opts.lyrics);
    if (!exists(lyricsPath)) throw new Error(`Lyrics file not found: ${lyricsPath}`);
  } else if (opts['lyrics-json']) {
    lyricsJsonPath = resolve(opts['lyrics-json']);
    if (!exists(lyricsJsonPath)) throw new Error(`Lyrics JSON file not found: ${lyricsJsonPath}`);
  }

  // Run Audio Analysis once, then parse lyrics once and derive canonical language once.
  const analysis = await analyzeAudio(audioPath, fps);
  const lyrics = parseLyricsFile({
    lyricsPath,
    lyricsJsonPath,
    offset: lyricOffset,
    durationSec: analysis.durationSec,
  });
  const lyricsText = lyrics.map((l) => l.text).join('\n');
  const lang = detectLang(lyricsText);

  const {fontFamily, fontPath} = resolveFontSelection({
    fontArg: opts.font,
    lang,
    fontBase,
    rng,
    log,
    exists,
    readdir,
  });
  const fontScale = parseFontScale(opts['font-scale'], warn);
  const fgColor = opts['font-fg-color'] !== undefined ? parseColor(opts['font-fg-color'], '--font-fg-color', warn) : undefined;
  const bgColor = opts['font-bg-color'] !== undefined ? parseColor(opts['font-bg-color'], '--font-bg-color', warn) : undefined;

  let attribution = null;
  let writeCredits = null;
  if (pexelsMode) {
    const media = await assetProvider.resolve({
      kind: pexelsMode,
      lyricsText,
      lang,
      durationSec: analysis.durationSec,
      width,
      height,
      intvl: bgImageIntvl,
    });
    attribution = media.attribution ?? null;
    writeCredits = media.writeCredits ?? null;
    if (pexelsMode === 'image') {
      bgImagePaths = [...(media.imagePaths ?? [])];
      backdropMode = 'image';
      backdrop = 'image';
    } else {
      videoClips = [...(media.videoClips ?? [])];
      bgVideoPath = videoClips[0];
      backdropMode = 'video';
      backdrop = 'video';
    }
  }

  const output = opts.output
    ? resolve(opts.output)
    : resolve(srcDir, 'out', `${basename(audioPath, extname(audioPath))}.mp4`);

  const explicitOverrides = [];
  if (opts.backdrop !== undefined) explicitOverrides.push('backdrop');
  if (opts.visualizer !== undefined) explicitOverrides.push('visualizer');
  if (opts['lyric-style'] !== undefined) explicitOverrides.push('lyricStyle');
  if (opts.transition !== undefined || opts['bg-image-trans'] !== undefined) explicitOverrides.push('transition');
  if (opts.post !== undefined) explicitOverrides.push('post');

  return Object.freeze({
    help: false,
    html: Boolean(opts.html),
    explicitOverrides: Object.freeze(explicitOverrides),
    audioPath,
    lyricsPath,
    lyricsJsonPath,
    output,
    crf,
    width,
    height,
    fps,
    lyricOffset,
    title: normalizeTitle(opts.title),
    subtitle: opts.subtitle ? String(opts.subtitle) : '',
    credit: opts.credit ? String(opts.credit) : '',
    themeName,
    backdropMode,
    backdrop,
    visualizer: opts.visualizer ?? theme.visualizer,
    lyricStyle: opts['lyric-style'] ?? theme.lyricStyle,
    transition: opts.transition ?? opts['bg-image-trans'] ?? theme.transition,
    post: opts.post ?? theme.post,
    palette: Object.freeze({
      fill: theme.palette.fill,
      stroke: theme.palette.stroke,
      accents: Object.freeze([...theme.palette.accents]),
    }),
    beatReactive: !opts['no-beat'] && !opts['no-bg-anim-beat'],
    transparentBackdrop: backdropMode === 'video',
    noGpuFallback: Boolean(opts['no-gpu-fallback']),
    bgImageArg,
    bgImagePaths: Object.freeze(bgImagePaths),
    bgImageIntvl,
    bgVideoPath,
    videoClips: Object.freeze(videoClips),
    pexelsMode,
    attribution,
    writeCredits,
    lyrics,
    lang,
    analysis,
    fontPath,
    textStyle: Object.freeze({
      fontFamily,
      fontScale,
      fgColor,
      bgColor,
    }),
    browser: opts.browser,
  });
}
