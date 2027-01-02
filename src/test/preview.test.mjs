import {test} from 'node:test';
import assert from 'node:assert/strict';
import {
  timeToFrameIndex,
  shellQuote,
  formatCliCommand,
  applyThemeChange,
  ASPECT_PRESETS,
} from '../preview/previewState.ts';
import {diffEngineConfig} from '../engine/Engine.ts';
import {THEMES} from '../catalog.mjs';
import {parseFontColor} from '../color.mjs';

test('timeToFrameIndex converts audio time to clamped frame index', () => {
  assert.equal(timeToFrameIndex(0, 24, 100), 0);
  assert.equal(timeToFrameIndex(1.0, 24, 100), 24);
  assert.equal(timeToFrameIndex(1.99, 24, 100), 47);
  assert.equal(timeToFrameIndex(99.0, 24, 100), 99);
  assert.equal(timeToFrameIndex(-2.0, 24, 100), 0);
  assert.equal(timeToFrameIndex(0.5, 24, 0), 0);
});

test('shellQuote escapes spaces and single quotes safely', () => {
  assert.equal(shellQuote('song.mp3'), 'song.mp3');
  assert.equal(shellQuote('/tmp/my song.mp3'), "'/tmp/my song.mp3'");
  assert.equal(shellQuote("Rock'n'Roll"), "'Rock'\\''n'\\''Roll'");
});

test('buildCliCommand outputs resolved concrete flags and safely escaped paths/text', () => {
  const cmd = formatCliCommand({
    cliPath: '/app/src/cli.mjs',
    audioPath: "/tmp/my song's.wav",
    lyricsPath: '/tmp/my lyrics.lrc',
    title: "Don't Stop Now",
    subtitle: 'Live Cut',
    credit: 'Studio A',
    lyricOffset: -0.5,
    crf: 22,
    width: 720,
    height: 1280,
    fps: 24,
    themeName: 'cyberpunk',
    backdropMode: 'procedural',
    backdrop: 'aurora',
    visualizer: 'bars',
    lyricStyle: 'glitch',
    transition: 'hard',
    post: 'crt',
    beatReactive: false,
    noGpuFallback: true,
    fontFamily: 'Orbitron',
    fontScale: 1.5,
    fgColor: '#fff078',
    bgColor: 'black',
  });
  assert.ok(cmd.startsWith('node /app/src/cli.mjs '));
  assert.ok(cmd.includes("--audio '/tmp/my song'\\''s.wav'"));
  assert.ok(cmd.includes("--lyrics '/tmp/my lyrics.lrc'"));
  assert.ok(cmd.includes("--title 'Don'\\''t Stop Now'"));
  assert.ok(cmd.includes('--theme cyberpunk'));
  assert.ok(cmd.includes('--backdrop aurora'));
  assert.ok(cmd.includes('--visualizer bars'));
  assert.ok(cmd.includes('--lyric-style glitch'));
  assert.ok(cmd.includes('--transition hard'));
  assert.ok(cmd.includes('--post crt'));
  assert.ok(cmd.includes('--res 720x1280'));
  assert.ok(cmd.includes('--font Orbitron'));
  assert.ok(cmd.includes('--font-scale 1.5'));
  assert.ok(cmd.includes('--font-fg-color 255:240:120'));
  assert.ok(cmd.includes('--font-bg-color black'));
  assert.ok(cmd.includes('--no-beat'));
  assert.ok(cmd.includes('--no-gpu-fallback'));
  assert.equal(cmd.includes('random'), false);

  const emptyTitleCmd = formatCliCommand({
    audioPath: '/tmp/a.wav',
    title: '',
    width: 1080,
    height: 720,
    fps: 24,
    themeName: 'neon',
    backdropMode: 'procedural',
    backdrop: 'nebula',
    visualizer: 'bars',
    lyricStyle: 'neon',
    transition: 'cool',
    post: 'bloom',
    beatReactive: true,
    noGpuFallback: false,
  });
  assert.ok(emptyTitleCmd.includes("--title ''"));
  assert.equal(parseFontColor('blurple'), undefined);
  assert.equal(parseFontColor('#ff0000'), 'rgb(255, 0, 0)');
});

test('applyThemeChange updates theme defaults while preserving manually overridden layers', () => {
  const initial = {
    themeName: 'neon',
    backdropMode: 'procedural',
    backdrop: THEMES.neon.backdrop,
    visualizer: THEMES.neon.visualizer,
    lyricStyle: THEMES.neon.lyricStyle,
    transition: THEMES.neon.transition,
    post: THEMES.neon.post,
    palette: THEMES.neon.palette,
  };
  const next = applyThemeChange(initial, 'cinema', new Set(['visualizer', 'lyricStyle']));
  assert.equal(next.themeName, 'cinema');
  assert.equal(next.backdrop, THEMES.cinema.backdrop);
  assert.equal(next.transition, THEMES.cinema.transition);
  assert.equal(next.post, THEMES.cinema.post);
  assert.equal(next.visualizer, THEMES.neon.visualizer); // preserved
  assert.equal(next.lyricStyle, THEMES.neon.lyricStyle); // preserved
  assert.deepEqual(next.palette, THEMES.cinema.palette);
});

test('ASPECT_PRESETS provide positive even dimensions', () => {
  for (const [label, [w, h]] of Object.entries(ASPECT_PRESETS)) {
    assert.ok(w > 0 && h > 0 && w % 2 === 0 && h % 2 === 0, `invalid preset ${label}`);
  }
});

test('diffEngineConfig invalidates every EngineConfig field accurately', () => {
  const analysis = {sampleRate: 44100, totalSamples: 44100, durationSec: 1, fps: 24, frameCount: 24, frames: []};
  const base = {
    width: 1080,
    height: 720,
    fps: 24,
    durationSec: 1,
    frameCount: 24,
    themeName: 'neon',
    backdropMode: 'procedural',
    backdrop: 'nebula',
    visualizer: 'bars',
    lyricStyle: 'neon',
    transition: 'cool',
    post: 'bloom',
    beatReactive: true,
    transparentBackdrop: false,
    noGpuFallback: false,
    title: 'Song',
    subtitle: '',
    credit: '',
    attribution: null,
    lyrics: [],
    lyricOffset: 0,
    bgImages: [],
    bgImageIntvl: 5,
    bgVideo: undefined,
    videoClips: [],
    analysis,
    seed: 1,
    palette: {fill: '#fff', stroke: '#000', accents: ['#0ff', '#f0f']},
    textStyle: {fontFamily: '', fontScale: 1},
  };

  assert.deepEqual(
    diffEngineConfig(base, {...base, post: 'crt'}),
    {resized: false, rebuildBackdrop: false, rebuildVisualizer: false, rebuildLyrics: false, rebuildAttribution: false, rebuildPost: true},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, visualizer: 'orb'}),
    {resized: false, rebuildBackdrop: false, rebuildVisualizer: true, rebuildLyrics: false, rebuildAttribution: false, rebuildPost: false},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, title: 'Updated Title'}),
    {resized: false, rebuildBackdrop: false, rebuildVisualizer: false, rebuildLyrics: true, rebuildAttribution: false, rebuildPost: false},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, attribution: {provider: 'Pexels.com', authors: ['Alice']}}),
    {resized: false, rebuildBackdrop: false, rebuildVisualizer: false, rebuildLyrics: false, rebuildAttribution: true, rebuildPost: false},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, bgImages: ['/a.jpg']}),
    {resized: false, rebuildBackdrop: true, rebuildVisualizer: false, rebuildLyrics: false, rebuildAttribution: false, rebuildPost: false},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, videoClips: ['/v1.mp4', '/v2.mp4']}),
    {resized: false, rebuildBackdrop: true, rebuildVisualizer: false, rebuildLyrics: false, rebuildAttribution: false, rebuildPost: false},
  );
  assert.deepEqual(
    diffEngineConfig(base, {...base, width: 720, height: 1280}),
    {resized: true, rebuildBackdrop: true, rebuildVisualizer: true, rebuildLyrics: true, rebuildAttribution: true, rebuildPost: true},
  );
});
