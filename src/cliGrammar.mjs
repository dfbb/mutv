/**
 * cliGrammar.mjs — Zero-Node-dependency CLI grammar, Theme merge, and bidirectional
 * CLI command formatter shared by Node Render Job preparation and browser live preview.
 */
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
} from './catalog.mjs';
import {formatColorForCli} from './color.mjs';

export const BOOLEAN_FLAGS = new Set([
  'help',
  'html',
  'no-beat',
  'no-bg-anim-beat',
  'no-gpu-fallback',
  'bg-pexels-image',
  'bg-pexels-video',
]);

export const VALUE_FLAGS = new Set([
  'audio',
  'lyrics',
  'lyrics-json',
  'title',
  'subtitle',
  'credit',
  'offset',
  'output',
  'crf',
  'res',
  'fps',
  'theme',
  'backdrop',
  'visualizer',
  'lyric-style',
  'transition',
  'post',
  'bg-image',
  'bg-image-intvl',
  'bg-image-trans',
  'bg-video',
  'font',
  'font-scale',
  'font-fg-color',
  'font-bg-color',
  'browser',
]);

const REMOVED_FLAGS = {
  preset: 'Removed in v2: use --theme <name> or --lyric-style <name> instead.',
  'bg-anim': 'Removed in v2: use --theme <name> or --backdrop <name> instead.',
  'debug-bg-anim': 'Removed in v2: use --html (live preview includes layer switching).',
  'debug-preset': 'Removed in v2: use --html (live preview includes layer switching).',
};

export function formatHelp() {
  return [
    'Usage: node cli.mjs --audio <file> [options]',
    '',
    'Options:',
    '  --audio <file>            Audio file path (required)',
    '  --lyrics <file>           LRC or SRT lyrics file (wins over --lyrics-json)',
    '  --lyrics-json <file>      JSON lyrics file (LyricLine[], absolute seconds)',
    `  --title <text>            Video title (default: "${DEFAULT_TITLE}", max 50 chars)`,
    '  --subtitle <text>         Subtitle text',
    '  --credit <text>           Bottom credit text',
    `  --offset <sec>            Lyric timing offset in seconds (default: ${DEFAULT_OFFSET})`,
    '  --output <file>           Output MP4 path (default: out/<audio>.mp4)',
    `  --crf <num>               H.264 CRF quality 0-51 (default: ${DEFAULT_CRF})`,
    `  --res <WxH>               Positive even dimensions (default: ${DEFAULT_RES.width}x${DEFAULT_RES.height})`,
    `  --fps <int>               Positive integer FPS (default: ${DEFAULT_FPS})`,
    `  --theme <name|random>     Theme (${THEME_NAMES.join('|')}|random; default: ${DEFAULT_THEME})`,
    `  --backdrop <name>         Procedural backdrop (${PROCEDURAL_BACKDROPS.join('|')})`,
    `  --visualizer <name>       Visualizer (${VISUALIZERS.join('|')})`,
    `  --lyric-style <name>      Lyric style (${LYRIC_STYLES.join('|')})`,
    `  --transition <name>       Group (${TRANSITION_GROUP_NAMES.join('|')}) or transition (${TRANSITIONS.join('|')})`,
    `  --post <name>             Post effect (${POST_EFFECTS.join('|')})`,
    '  --bg-image <file|dir>     Single image or slideshow directory (jpg/jpeg/png/webp/gif)',
    `  --bg-image-intvl <sec>    Seconds per slideshow image (default: ${DEFAULT_BG_IMAGE_INTVL})`,
    `  --bg-image-trans <group>  Legacy alias for transition group (${TRANSITION_GROUP_NAMES.join('|')})`,
    '  --bg-video <file>         Background video file',
    '  --bg-pexels-image         Fetch slideshow images via Pexels Asset Provider',
    '  --bg-pexels-video         Fetch video clips via Pexels Asset Provider',
    '  --no-beat                 Disable beat modulation on backdrop/lyrics/post (--no-bg-anim-beat alias)',
    '  --font <name|random>      Local font name under font/<lang>/*.woff2 or random',
    '  --font-scale <num>        Font scale multiplier clamped to 0.1-10 (default: 1)',
    '  --font-fg-color <color>   Text fill color: R:G:B or CSS color name',
    '  --font-bg-color <color>   Text stroke color: R:G:B or CSS color name',
    '  --browser <path>          Browser executable path (overrides auto-detection)',
    '  --no-gpu-fallback         Keep bloom enabled even on software WebGL',
    '  --html                    Launch live preview instead of offline export',
    '  -h, --help                Show this help text',
    '',
    'Environment:',
    '  BROWSER_EXECUTABLE        Browser executable path (highest discovery priority)',
    '',
  ].join('\n');
}

export function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      opts.help = true;
      continue;
    }
    if (!token.startsWith('--')) {
      throw new Error(`Unknown argument: ${token}`);
    }
    const name = token.slice(2);
    if (Object.prototype.hasOwnProperty.call(REMOVED_FLAGS, name)) {
      throw new Error(`Flag --${name}: ${REMOVED_FLAGS[name]}`);
    }
    if (BOOLEAN_FLAGS.has(name)) {
      opts[name] = true;
      continue;
    }
    if (!VALUE_FLAGS.has(name)) {
      throw new Error(`Unknown flag: --${name}. Run with --help to see supported options.`);
    }
    const next = argv[i + 1];
    if (next === undefined || /^--[a-zA-Z]/.test(next)) {
      throw new Error(`Missing value for flag: --${name}`);
    }
    opts[name] = next;
    i++;
  }
  return opts;
}

export function shellQuote(value) {
  const s = String(value);
  if (/^[a-zA-Z0-9_./:-]+$/.test(s)) return s;
  return `'${s.replace(/'/g, "'\\''")}'`;
}

export function formatCliCommand(state) {
  const parts = ['node', shellQuote(state.cliPath ?? 'cli.mjs'), '--audio', shellQuote(state.audioPath)];
  if (state.lyricsPath) parts.push('--lyrics', shellQuote(state.lyricsPath));
  else if (state.lyricsJsonPath) parts.push('--lyrics-json', shellQuote(state.lyricsJsonPath));
  if (state.title !== undefined && state.title !== DEFAULT_TITLE) parts.push('--title', shellQuote(state.title));
  if (state.subtitle) parts.push('--subtitle', shellQuote(state.subtitle));
  if (state.credit) parts.push('--credit', shellQuote(state.credit));
  if (state.lyricOffset !== undefined && state.lyricOffset !== DEFAULT_OFFSET) {
    parts.push('--offset', String(state.lyricOffset));
  }
  if (state.output) parts.push('--output', shellQuote(state.output));
  if (state.crf !== undefined && state.crf !== DEFAULT_CRF) parts.push('--crf', String(state.crf));

  parts.push('--theme', shellQuote(state.themeName));

  if (state.pexelsMode === 'image') {
    parts.push('--bg-pexels-image');
  } else if (state.pexelsMode === 'video') {
    parts.push('--bg-pexels-video');
  } else if (state.backdropMode === 'video' && state.bgVideoPath) {
    parts.push('--bg-video', shellQuote(state.bgVideoPath));
  } else if (state.backdropMode === 'image' && state.bgImageArg) {
    parts.push('--bg-image', shellQuote(state.bgImageArg));
    if (state.bgImageIntvl !== undefined && state.bgImageIntvl !== DEFAULT_BG_IMAGE_INTVL) {
      parts.push('--bg-image-intvl', String(state.bgImageIntvl));
    }
  } else {
    parts.push('--backdrop', shellQuote(state.backdrop));
  }

  parts.push('--visualizer', shellQuote(state.visualizer));
  parts.push('--lyric-style', shellQuote(state.lyricStyle));
  parts.push('--transition', shellQuote(state.transition));
  parts.push('--post', shellQuote(state.post));
  parts.push('--res', `${state.width}x${state.height}`);
  if (state.fps !== DEFAULT_FPS) parts.push('--fps', String(state.fps));
  if (state.fontFamily) parts.push('--font', shellQuote(state.fontFamily));
  if (state.fontScale !== undefined && state.fontScale !== 1) parts.push('--font-scale', String(state.fontScale));
  if (state.fgColor) parts.push('--font-fg-color', shellQuote(formatColorForCli(state.fgColor)));
  if (state.bgColor) parts.push('--font-bg-color', shellQuote(formatColorForCli(state.bgColor)));
  if (!state.beatReactive) parts.push('--no-beat');
  if (state.noGpuFallback) parts.push('--no-gpu-fallback');

  return parts.join(' ');
}

export function applyThemeChange(current, nextThemeName, overrides) {
  const theme = THEMES[nextThemeName];
  if (!theme) return current;
  return {
    themeName: nextThemeName,
    backdropMode: current.backdropMode,
    backdrop: current.backdropMode === 'procedural' && !overrides.has('backdrop')
      ? theme.backdrop
      : current.backdrop,
    visualizer: overrides.has('visualizer') ? current.visualizer : theme.visualizer,
    lyricStyle: overrides.has('lyricStyle') ? current.lyricStyle : theme.lyricStyle,
    transition: overrides.has('transition') ? current.transition : theme.transition,
    post: overrides.has('post') ? current.post : theme.post,
    palette: {
      fill: theme.palette.fill,
      stroke: theme.palette.stroke,
      accents: [...theme.palette.accents],
    },
  };
}
