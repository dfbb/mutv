/**
 * catalog.mjs — Zero-dependency pure-data manifest for Mutv v2.
 *
 * Shared by Node CLI, config resolver, Vite preview, browser registries, and node --test.
 * Keep this file strictly free of DOM, Node fs, and Three.js imports.
 */

export const PROCEDURAL_BACKDROPS = [
  'nebula',
  'cyber-grid',
  'starfield',
  'fluid-mesh',
  'bokeh',
  'tunnel',
  'aurora',
  'gradient',
];

export const MEDIA_BACKDROPS = ['image', 'video'];

export const ALL_BACKDROPS = [...PROCEDURAL_BACKDROPS, ...MEDIA_BACKDROPS];

export const VISUALIZERS = ['bars', 'ring', 'wave', 'particles', 'orb', 'none'];

export const LYRIC_STYLES = [
  'scroll',
  'karaoke',
  'cinema',
  'neon',
  'float-3d',
  'glitch',
  'kinetic',
  'typewriter',
];

export const POST_EFFECTS = ['none', 'bloom', 'film', 'crt'];

export const TRANSITION_GROUPS = {
  soft: ['fade', 'zoom-fade', 'blur-dissolve', 'wipe'],
  cool: ['swirl', 'ripple', 'cube-flip', 'radial'],
  hard: ['glitch-cut', 'pixelize', 'burn', 'flash'],
};

export const TRANSITION_GROUP_NAMES = Object.keys(TRANSITION_GROUPS);

export const TRANSITIONS = Object.values(TRANSITION_GROUPS).flat();

export const THEMES = {
  neon: {
    backdrop: 'nebula',
    visualizer: 'bars',
    lyricStyle: 'neon',
    transition: 'cool',
    post: 'bloom',
    palette: {
      fill: '#f5fbff',
      stroke: '#0b1026',
      accents: ['#00f0ff', '#ff2bd6', '#7b61ff'],
    },
  },
  cyberpunk: {
    backdrop: 'cyber-grid',
    visualizer: 'ring',
    lyricStyle: 'glitch',
    transition: 'hard',
    post: 'crt',
    palette: {
      fill: '#fef08a',
      stroke: '#14051f',
      accents: ['#ff0055', '#00f6ff', '#facc15'],
    },
  },
  cinema: {
    backdrop: 'bokeh',
    visualizer: 'none',
    lyricStyle: 'cinema',
    transition: 'soft',
    post: 'film',
    palette: {
      fill: '#f5f0e6',
      stroke: '#111111',
      accents: ['#d4a853', '#6b7280', '#e5e0d5'],
    },
  },
  dreamy: {
    backdrop: 'aurora',
    visualizer: 'particles',
    lyricStyle: 'float-3d',
    transition: 'soft',
    post: 'bloom',
    palette: {
      fill: '#fff8fc',
      stroke: '#1e1b4b',
      accents: ['#a78bfa', '#f9a8d4', '#67e8f9'],
    },
  },
  minimal: {
    backdrop: 'gradient',
    visualizer: 'wave',
    lyricStyle: 'scroll',
    transition: 'soft',
    post: 'none',
    palette: {
      fill: '#ffffff',
      stroke: '#111827',
      accents: ['#60a5fa', '#cbd5e1', '#38bdf8'],
    },
  },
  ktv: {
    backdrop: 'starfield',
    visualizer: 'orb',
    lyricStyle: 'karaoke',
    transition: 'soft',
    post: 'none',
    palette: {
      fill: '#fef9c3',
      stroke: '#0f172a',
      accents: ['#38bdf8', '#f472b6', '#facc15'],
    },
  },
};

export const THEME_NAMES = Object.keys(THEMES);

export const DEFAULT_THEME = 'neon';
export const DEFAULT_RES = {width: 1080, height: 720};
export const DEFAULT_FPS = 24;
export const DEFAULT_OFFSET = -0.5;
export const DEFAULT_CRF = 24;
export const DEFAULT_BG_IMAGE_INTVL = 5;
export const DEFAULT_TITLE = 'Music Video';

export function isTransitionGroup(name) {
  return Object.prototype.hasOwnProperty.call(TRANSITION_GROUPS, name);
}

export function isValidTransition(name) {
  return isTransitionGroup(name) || TRANSITIONS.includes(name);
}
