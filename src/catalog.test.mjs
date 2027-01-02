import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  PROCEDURAL_BACKDROPS,
  MEDIA_BACKDROPS,
  VISUALIZERS,
  LYRIC_STYLES,
  POST_EFFECTS,
  TRANSITION_GROUPS,
  TRANSITIONS,
  THEMES,
  THEME_NAMES,
  DEFAULT_THEME,
  isTransitionGroup,
  isValidTransition,
} from './catalog.mjs';
import {proceduralBackdrops} from './engine/registries/proceduralBackdrops.ts';
import {mediaBackdrops} from './engine/registries/mediaBackdrops.ts';
import {visualizers} from './engine/registries/visualizers.ts';
import {lyricStyles} from './engine/registries/lyricStyles.ts';
import {postEffects} from './engine/registries/postEffects.ts';

function sortedKeys(obj) {
  return Object.keys(obj).sort();
}

test('catalog defines exact v2 effect lists and 6 themes', () => {
  assert.deepEqual(PROCEDURAL_BACKDROPS, [
    'nebula', 'cyber-grid', 'starfield', 'fluid-mesh',
    'bokeh', 'tunnel', 'aurora', 'gradient',
  ]);
  assert.deepEqual(MEDIA_BACKDROPS, ['image', 'video']);
  assert.deepEqual(VISUALIZERS, ['bars', 'ring', 'wave', 'particles', 'orb', 'none']);
  assert.deepEqual(LYRIC_STYLES, [
    'scroll', 'karaoke', 'cinema', 'neon',
    'float-3d', 'glitch', 'kinetic', 'typewriter',
  ]);
  assert.deepEqual(POST_EFFECTS, ['none', 'bloom', 'film', 'crt']);
  assert.deepEqual(TRANSITION_GROUPS, {
    soft: ['fade', 'zoom-fade', 'blur-dissolve', 'wipe'],
    cool: ['swirl', 'ripple', 'cube-flip', 'radial'],
    hard: ['glitch-cut', 'pixelize', 'burn', 'flash'],
  });
  assert.equal(TRANSITIONS.length, 12);
  assert.equal(DEFAULT_THEME, 'neon');
  assert.deepEqual(THEME_NAMES, ['neon', 'cyberpunk', 'cinema', 'dreamy', 'minimal', 'ktv']);

  assert.equal(isTransitionGroup('soft'), true);
  assert.equal(isTransitionGroup('fade'), false);
  assert.equal(isValidTransition('soft'), true);
  assert.equal(isValidTransition('cube-flip'), true);
  assert.equal(isValidTransition('nonexistent'), false);
});

test('all 6 themes specify spec-aligned layer defaults and valid palette', () => {
  const expected = {
    neon: ['nebula', 'bars', 'neon', 'cool', 'bloom'],
    cyberpunk: ['cyber-grid', 'ring', 'glitch', 'hard', 'crt'],
    cinema: ['bokeh', 'none', 'cinema', 'soft', 'film'],
    dreamy: ['aurora', 'particles', 'float-3d', 'soft', 'bloom'],
    minimal: ['gradient', 'wave', 'scroll', 'soft', 'none'],
    ktv: ['starfield', 'orb', 'karaoke', 'soft', 'none'],
  };
  for (const [name, [backdrop, visualizer, lyricStyle, transition, post]] of Object.entries(expected)) {
    const t = THEMES[name];
    assert.ok(t, `missing theme ${name}`);
    assert.equal(t.backdrop, backdrop);
    assert.equal(t.visualizer, visualizer);
    assert.equal(t.lyricStyle, lyricStyle);
    assert.equal(t.transition, transition);
    assert.equal(t.post, post);
    assert.equal(typeof t.palette.fill, 'string');
    assert.equal(typeof t.palette.stroke, 'string');
    assert.ok(Array.isArray(t.palette.accents) && t.palette.accents.length >= 2);
  }
});

test('browser registries align 1:1 with pure-data catalog manifest', () => {
  assert.deepEqual(sortedKeys(proceduralBackdrops), [...PROCEDURAL_BACKDROPS].sort());
  assert.deepEqual(sortedKeys(mediaBackdrops), [...MEDIA_BACKDROPS].sort());
  assert.deepEqual(sortedKeys(visualizers), [...VISUALIZERS].sort());
  assert.deepEqual(sortedKeys(lyricStyles), [...LYRIC_STYLES].sort());
  assert.deepEqual(sortedKeys(postEffects), [...POST_EFFECTS].sort());
});
