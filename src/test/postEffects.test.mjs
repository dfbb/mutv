import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {POST_EFFECTS} from '../catalog.mjs';
import {postEffects} from '../engine/registries/postEffects.ts';
import {
  PASSTHROUGH_FRAGMENT,
  BLOOM_BRIGHT_FRAGMENT,
  BLOOM_BLUR_FRAGMENT,
  BLOOM_COMPOSITE_FRAGMENT,
  FILM_FRAGMENT,
  CRT_FRAGMENT,
} from '../engine/post/postShaders.ts';
import {buildFfmpegArgs} from '../export/exporter.mjs';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('postEffects registry matches catalog 1:1 and exposes safe lifecycle methods', () => {
  assert.deepEqual(Object.keys(postEffects).sort(), [...POST_EFFECTS].sort());
  for (const factory of Object.values(postEffects)) {
    const pass = factory();
    assert.equal(typeof pass.init, 'function');
    assert.equal(typeof pass.render, 'function');
    assert.equal(typeof pass.dispose, 'function');
    assert.doesNotThrow(() => pass.dispose());
  }
});

test('post shaders preserve transparent premultiplied alpha and contain zero Math.random/wall-clock', () => {
  // Verify alpha-preserving premultiplied logic in every non-trivial shader.
  assert.ok(BLOOM_BRIGHT_FRAGMENT.includes('c.a'), 'bloom bright pass must scale alpha');
  assert.ok(BLOOM_BLUR_FRAGMENT.includes('vec4'), 'bloom blur pass must blur RGBA premultiplied channels');
  assert.ok(BLOOM_COMPOSITE_FRAGMENT.includes('0.0001'), 'bloom composite must preserve zero alpha');
  assert.ok(FILM_FRAGMENT.includes('base.a'), 'film pass must mask by foreground alpha');
  assert.ok(CRT_FRAGMENT.includes('0.0001'), 'crt pass must preserve zero alpha');

  for (const shader of [PASSTHROUGH_FRAGMENT, BLOOM_COMPOSITE_FRAGMENT, FILM_FRAGMENT, CRT_FRAGMENT]) {
    assert.ok(shader.includes('#include <colorspace_fragment>'), 'composite shader must output sRGB');
    assert.ok(shader.includes('gl_FragColor.rgb *= gl_FragColor.a'), 'transparent path must repremultiply after sRGB transfer');
  }

  const postDir = join(SRC_DIR, 'engine', 'post');
  for (const file of readdirSync(postDir).filter((f) => f.endsWith('.ts'))) {
    const src = readFileSync(join(postDir, file), 'utf-8');
    assert.equal(/Math\.random\s*\(|Date\.now\s*\(|performance\.now\s*\(|UnrealBloomPass/.test(src), false, `forbidden API in ${file}`);
  }
});

test('buildFfmpegArgs builds single-pass premultiplied alpha overlay for single and multi videoClips', () => {
  const single = buildFfmpegArgs({
    width: 1280,
    height: 720,
    fps: 24,
    frameCount: 72,
    durationSec: 3.0,
    crf: 24,
    audioPath: '/tmp/a.wav',
    outputPath: '/tmp/out.mp4',
    videoClips: ['/tmp/bg.mp4'],
  });
  const singleStr = single.join(' ');
  assert.ok(single.includes('-stream_loop') && single.includes('-1'));
  assert.ok(singleStr.includes('setpts=PTS-STARTPTS'));
  assert.ok(singleStr.includes('fps=24'));
  assert.ok(singleStr.includes('scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720'));
  assert.ok(singleStr.includes('vflip'));
  assert.ok(singleStr.includes('overlay=shortest=1:alpha=premultiplied:format=rgb'));
  assert.ok(singleStr.includes('2:a:0'));
  assert.equal(single[single.indexOf('-frames:v') + 1], '72');

  const multi = buildFfmpegArgs({
    width: 720,
    height: 1280,
    fps: 30,
    frameCount: 150,
    durationSec: 5.0,
    crf: 22,
    audioPath: '/tmp/a.wav',
    outputPath: '/tmp/out.mp4',
    videoClips: ['/tmp/c1.mp4', '/tmp/c2.mp4'],
  });
  const multiStr = multi.join(' ');
  assert.ok(multiStr.includes('-i /tmp/c1.mp4') && multiStr.includes('-i /tmp/c2.mp4'));
  assert.ok(multiStr.includes('concat=n=2:v=1:a=0'));
  assert.ok(multiStr.includes('tpad=stop_mode=clone'));
  assert.ok(multiStr.includes(',fps=30[bg]'), 'multi-clip concat must normalize fps after tpad');
  assert.ok(multiStr.includes('overlay=shortest=1:alpha=premultiplied:format=rgb'));
  assert.ok(multiStr.includes('3:a:0'));
  assert.equal(multi[multi.indexOf('-frames:v') + 1], '150');
});
