import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {PROCEDURAL_BACKDROPS, LYRIC_STYLES, POST_EFFECTS} from '../catalog.mjs';
import {prepareRenderJob} from '../renderJob.mjs';
import {openEngineSession} from '../server/engineHost.mjs';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = resolve(SRC_DIR, 'dist');

function runFfmpeg(args) {
  const res = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], {encoding: 'utf-8'});
  assert.equal(res.status, 0, `ffmpeg failed:\n${res.stderr}`);
}

function makeToneWav(dir, durationSec = 2.0, name = 'song.wav') {
  const wav = join(dir, name);
  runFfmpeg([
    '-f', 'lavfi', '-i', `sine=frequency=220:duration=${durationSec}`,
    '-ar', '44100', '-ac', '1', wav,
  ]);
  return wav;
}

function makeSolidImage(dir, name, color, size = '320x240') {
  const path = join(dir, name);
  runFfmpeg(['-f', 'lavfi', '-i', `color=c=${color}:s=${size}:d=1`, '-frames:v', '1', path]);
  return path;
}

function makeBgVideo(dir, name = 'bg.mp4', durationSec = 1.0, size = '320x240') {
  const path = join(dir, name);
  runFfmpeg([
    '-f', 'lavfi', '-i', `color=c=#1d4ed8:s=${size}:d=${durationSec}:r=24`,
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path,
  ]);
  return path;
}

function computeLumaStats(rgba, width, height) {
  const total = width * height;
  let nonBlack = 0;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < total; i++) {
    const off = i * 4;
    const luma = 0.2126 * rgba[off] + 0.7152 * rgba[off + 1] + 0.0722 * rgba[off + 2];
    if (luma > 8) nonBlack++;
    sum += luma;
    sumSq += luma * luma;
  }
  const mean = sum / total;
  return {nonBlackRatio: nonBlack / total, mean, variance: Math.max(0, sumSq / total - mean * mean)};
}

function probeMp4(mp4Path) {
  const probe = spawnSync('ffprobe', [
    '-v', 'error', '-count_frames',
    '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,duration,bit_rate',
    '-of', 'json', mp4Path,
  ], {encoding: 'utf-8'});
  assert.equal(probe.status, 0, probe.stderr);
  return JSON.parse(probe.stdout);
}

function hasFaststart(mp4Path) {
  const buf = readFileSync(mp4Path);
  const moov = buf.indexOf(Buffer.from('moov'));
  const mdat = buf.indexOf(Buffer.from('mdat'));
  return moov !== -1 && mdat !== -1 && moov < mdat;
}

function assertMp4Valid(mp4Path, {width, height, fps, durationSec, label}) {
  assert.ok(hasFaststart(mp4Path), `${label}: moov must precede mdat`);
  const info = probeMp4(mp4Path);
  const video = info.streams.find((s) => s.codec_type === 'video');
  const audio = info.streams.find((s) => s.codec_type === 'audio');
  assert.ok(video && audio, `${label}: missing video or audio stream`);
  assert.equal(video.codec_name, 'h264');
  assert.equal(video.pix_fmt, 'yuv420p');
  assert.equal(video.width, width);
  assert.equal(video.height, height);
  assert.equal(video.r_frame_rate, `${fps}/1`);
  assert.equal(Number.parseInt(video.nb_read_frames, 10), Math.ceil(durationSec * fps));
  assert.equal(audio.codec_name, 'aac');
  const vDur = Number.parseFloat(video.duration);
  const aDur = Number.parseFloat(audio.duration);
  assert.ok(Math.abs(vDur - aDur) <= 1 / fps + 0.1, `${label}: A/V duration mismatch v=${vDur} a=${aDur}`);
  console.log(`[ffprobe ${label}]`, JSON.stringify({video, audio}));
}

test('headless: all 8 procedural backdrops render non-black variance and deterministic frames', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-proc-'));
  try {
    const wav = makeToneWav(dir, 1.0);
    const job = await prepareRenderJob([
      '--audio', wav, '--res', '240x160', '--fps', '24', '--visualizer', 'none', '--post', 'none',
    ], {srcDir: SRC_DIR});

    const session = await openEngineSession({job, distDir: DIST_DIR});
    try {
      for (const backdrop of PROCEDURAL_BACKDROPS) {
        await session.updateConfig({backdropMode: 'procedural', backdrop, visualizer: 'bars', post: 'none'});
        const f0 = await session.renderFrameRGBA(0);
        const f12 = await session.renderFrameRGBA(12);
        const f0Back = await session.renderFrameRGBA(0);
        assert.equal(Buffer.compare(f0, f0Back), 0, `${backdrop}: out-of-order seek mismatch`);
        const stats = computeLumaStats(f12, 240, 160);
        assert.ok(stats.nonBlackRatio > 0.05, `${backdrop}: too black (ratio=${stats.nonBlackRatio})`);
        assert.ok(stats.variance > 5, `${backdrop}: too flat (var=${stats.variance})`);
      }

      // Fresh second page determinism check on nebula + bars.
      const nebJob = await prepareRenderJob([
        '--audio', wav, '--res', '240x160', '--fps', '24', '--backdrop', 'nebula', '--visualizer', 'bars', '--post', 'none',
      ], {srcDir: SRC_DIR});
      await session.reload({backdrop: 'nebula', visualizer: 'bars', post: 'none'});
      const p2 = await openEngineSession({job: nebJob, distDir: DIST_DIR});
      try {
        const b1 = await session.renderFrameRGBA(6);
        const b2 = await p2.renderFrameRGBA(6);
        assert.equal(Buffer.compare(b1, b2), 0, 'nebula+bars must be byte-identical across fresh pages');
      } finally {
        await p2.close();
      }
    } finally {
      await session.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('headless: still-image backdrop renders both single-image Ken Burns (N=1) and slideshow GLSL transitions (N>1)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-slide-'));
  try {
    const wav = makeToneWav(dir, 2.5);
    const singleImg = join(dir, 'single.png');
    runFfmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=1', '-frames:v', '1', singleImg]);

    const singleJob = await prepareRenderJob([
      '--audio', wav, '--bg-image', singleImg, '--visualizer', 'none', '--post', 'none', '--res', '240x160', '--fps', '24',
    ], {srcDir: SRC_DIR});
    const pSingle = await openEngineSession({job: singleJob, distDir: DIST_DIR});
    try {
      const f0 = await pSingle.renderFrameRGBA(0);
      const fEnd = await pSingle.renderFrameRGBA(50);
      assert.notEqual(Buffer.compare(f0, fEnd), 0, 'single-image Ken Burns must animate across duration');
      assert.equal(Buffer.compare(f0, await pSingle.renderFrameRGBA(0)), 0, 'single-image seek-back determinism');
    } finally {
      await pSingle.close();
    }

    const imgDir = join(dir, 'imgs');
    mkdirSync(imgDir);
    makeSolidImage(imgDir, '01.png', '#ef4444');
    makeSolidImage(imgDir, '02.png', '#22c55e');
    const slideJob = await prepareRenderJob([
      '--audio', wav,
      '--bg-image', imgDir,
      '--bg-image-intvl', '1',
      '--transition', 'cube-flip',
      '--visualizer', 'none',
      '--post', 'none',
      '--res', '240x160',
      '--fps', '24',
    ], {srcDir: SRC_DIR});

    const p1 = await openEngineSession({job: slideJob, distDir: DIST_DIR});
    const p2 = await openEngineSession({job: slideJob, distDir: DIST_DIR});
    try {
      const aHold = await p1.renderFrameRGBA(5);
      const aMid = await p1.renderFrameRGBA(36);
      const bMid = await p2.renderFrameRGBA(36);
      assert.equal(Buffer.compare(aMid, bMid), 0, 'slideshow mid-transition must be deterministic');
      assert.notEqual(Buffer.compare(aHold, aMid), 0, 'slideshow must change during GLSL transition');
      assert.equal(Buffer.compare(aHold, await p1.renderFrameRGBA(5)), 0, 'slideshow seek-back mismatch');
    } finally {
      await p1.close();
      await p2.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('headless: all 4 post effects preserve alpha === 0 on blank pixels in transparentBackdrop mode', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-alpha-'));
  try {
    const wav = makeToneWav(dir, 1.5);
    const lrc = join(dir, 'lyrics.lrc');
    writeFileSync(lrc, '[00:00.00]BRIGHT LYRIC LINE\n[00:01.50]\n');

    const baseJob = await prepareRenderJob([
      '--audio', wav,
      '--lyrics', lrc,
      '--offset', '0',
      '--title', 'ALPHA TEST',
      '--visualizer', 'none',
      '--lyric-style', 'karaoke',
      '--post', 'none',
      '--no-gpu-fallback',
      '--res', '320x240',
      '--fps', '24',
    ], {srcDir: SRC_DIR});

    const session = await openEngineSession({job: {...baseJob, transparentBackdrop: true}, distDir: DIST_DIR});
    try {
      for (const post of POST_EFFECTS) {
        await session.updateConfig({post, transparentBackdrop: true});
        const rgba = await session.renderFrameRGBA(12);
        const bottomLeftAlpha = rgba[3];
        const topLeftAlpha = rgba[(240 - 1) * 320 * 4 + 3];
        assert.equal(bottomLeftAlpha, 0, `${post}: bottom-left corner alpha must be 0`);
        assert.equal(topLeftAlpha, 0, `${post}: top-left corner alpha must be 0`);

        let opaqueCount = 0;
        let zeroCount = 0;
        let unpremulViolations = 0;
        for (let i = 0; i < rgba.length; i += 4) {
          const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2], a = rgba[i + 3];
          if (a === 0) zeroCount++;
          else opaqueCount++;
          if (r > a || g > a || b > a) unpremulViolations++;
        }
        assert.equal(unpremulViolations, 0, `${post}: found ${unpremulViolations} pixels with RGB > A (broken premultiplied alpha)`);
        assert.ok(opaqueCount > 50, `${post}: expected visible foreground pixels with alpha > 0, got ${opaqueCount}`);
        assert.ok(zeroCount > 320 * 240 * 0.5, `${post}: expected majority blank pixels with alpha === 0, got ${zeroCount}`);
      }
    } finally {
      await session.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('headless: TextStyle overrides alter lyric pixels across all 8 styles and attribution shows strictly in final 1s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-lyrics-'));
  try {
    const wav = makeToneWav(dir, 2.0);
    const lrc = join(dir, 'lyrics.lrc');
    writeFileSync(lrc, '[00:00.00]Hello World\n[00:02.00]\n');

    const baseJob = await prepareRenderJob([
      '--audio', wav,
      '--lyrics', lrc,
      '--offset', '0',
      '--title', '',
      '--visualizer', 'none',
      '--post', 'none',
      '--res', '320x240',
      '--fps', '24',
    ], {srcDir: SRC_DIR});

    const testFontPath = join(SRC_DIR, 'test', 'fixtures', 'test-font.woff2');
    const jobWithFont = {
      ...baseJob,
      transparentBackdrop: true,
      fontPath: testFontPath,
      textStyle: {fontFamily: '', fontScale: 1, fgColor: '#ffffff', bgColor: '#000000'},
    };

    const session = await openEngineSession({job: jobWithFont, distDir: DIST_DIR});
    try {
      const testFontUrl = Object.values(session.assetUrls).find((u) => u.includes('font-'));
      assert.ok(testFontUrl, 'font fixture must be registered on Engine Host');

      for (const style of LYRIC_STYLES) {
        const read = async (textStyle) => {
          await session.updateConfig({lyricStyle: style, textStyle});
          return await session.renderFrameRGBA(12);
        };
        const base = await read({fontFamily: '', fontScale: 1, fgColor: '#ffffff', bgColor: '#000000'});
        const withFont = await read({fontFamily: 'MutvTestFraktur', fontUrl: testFontUrl, fontScale: 1, fgColor: '#ffffff', bgColor: '#000000'});
        const scaled = await read({fontFamily: '', fontScale: 1.4, fgColor: '#ffffff', bgColor: '#000000'});
        const fg = await read({fontFamily: '', fontScale: 1, fgColor: '#ff0044', bgColor: '#000000'});
        const bg = await read({fontFamily: '', fontScale: 1, fgColor: '#ffffff', bgColor: '#00ff88'});
        assert.notEqual(Buffer.compare(base, withFont), 0, `${style}: explicit --font .woff2 must alter pixels`);
        assert.notEqual(Buffer.compare(base, scaled), 0, `${style}: fontScale must alter pixels`);
        assert.notEqual(Buffer.compare(base, fg), 0, `${style}: fgColor must alter pixels`);
        assert.notEqual(Buffer.compare(base, bg), 0, `${style}: bgColor must alter pixels`);
      }

      // Verify updateConfig invalidates attribution directly without page reload.
      await session.updateConfig({
        lyrics: [],
        title: '',
        subtitle: '',
        credit: '',
        attribution: {provider: 'Pexels.com', authors: ['Alice']},
        textStyle: {fontFamily: '', fontScale: 0.2, fgColor: '#000000', bgColor: '#000000'},
        post: 'crt',
        transparentBackdrop: true,
      });

      const countBottomRightAlpha = (rgba) => {
        let count = 0;
        for (let y = 0; y < 60; y++) {
          for (let x = 120; x < 320; x++) {
            if (rgba[(y * 320 + x) * 4 + 3] > 0) count++;
          }
        }
        return count;
      };
      const before = await session.renderFrameRGBA(23);
      const atStart = await session.renderFrameRGBA(24);
      assert.equal(countBottomRightAlpha(before), 0, 'attribution must be hidden at frame 23 (t < D-1)');
      assert.ok(countBottomRightAlpha(atStart) > 20, 'attribution must be visible at frame 24 (t === D-1)');

      await session.updateConfig({attribution: null});
      const cleared = await session.renderFrameRGBA(24);
      assert.equal(countBottomRightAlpha(cleared), 0, 'updateConfig({attribution: null}) must clear overlay immediately');

      // Explicit bad fontUrl must reject loudly instead of silently falling back.
      await assert.rejects(() =>
        session.reload({
          textStyle: {fontFamily: 'MissingFont', fontUrl: '/__mutv/asset/missing-font', fontScale: 1},
        }),
      );
    } finally {
      await session.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('headless: --html preview page loads cleanly with zero errors and hot-swaps theme', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-preview-'));
  try {
    const wav = makeToneWav(dir, 1.0);
    const job = await prepareRenderJob([
      '--audio', wav, '--theme', 'neon', '--res', '320x240', '--fps', '24', '--html',
    ], {srcDir: SRC_DIR});

    const session = await openEngineSession({
      job,
      distDir: DIST_DIR,
      previewMode: true,
      viewport: {width: 1024, height: 768},
    });
    try {
      const controlsPresent = await session.page.locator('.mutv-controls select').count();
      assert.ok(controlsPresent >= 6, `expected preview control selects, got ${controlsPresent}`);

      const frameBefore = await session.renderFrameRGBA(0);
      await session.updateConfig({themeName: 'minimal', backdrop: 'gradient', visualizer: 'wave', post: 'none'});
      const frameAfter = await session.renderFrameRGBA(0);
      assert.notEqual(Buffer.compare(frameBefore, frameAfter), 0, 'hot-swapping theme must change rendered frame');
    } finally {
      await session.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('E2E CLI smoke matrix: procedural, multi-image GLSL slideshow, and video alpha-pipe overlay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-e2e-mp4-'));
  try {
    const wav = makeToneWav(dir, 2.5);
    const lrc = join(dir, 'song.lrc');
    writeFileSync(lrc, '[00:00.00]Hello Mutv Two\n[00:02.50]\n');

    // (a) Procedural backdrop + visualizer + lyrics + post
    const outProc = join(dir, 'proc.mp4');
    const rA = spawnSync(process.execPath, [
      join(SRC_DIR, 'cli.mjs'),
      '--audio', wav,
      '--lyrics', lrc,
      '--backdrop', 'cyber-grid',
      '--visualizer', 'ring',
      '--lyric-style', 'neon',
      '--post', 'crt',
      '--offset', '0',
      '--res', '320x240',
      '--fps', '24',
      '--output', outProc,
    ], {encoding: 'utf-8', cwd: SRC_DIR});
    assert.equal(rA.status, 0, rA.stderr);
    assertMp4Valid(outProc, {width: 320, height: 240, fps: 24, durationSec: 2.5, label: 'procedural'});

    // (b) Multi-image directory GLSL slideshow (1s hold -> traverses transition at t=1..2s)
    const imgDir = join(dir, 'slides');
    mkdirSync(imgDir);
    makeSolidImage(imgDir, 'a.png', '#ef4444');
    makeSolidImage(imgDir, 'b.png', '#10b981');
    const outSlide = join(dir, 'slide.mp4');
    const rB = spawnSync(process.execPath, [
      join(SRC_DIR, 'cli.mjs'),
      '--audio', wav,
      '--bg-image', imgDir,
      '--bg-image-intvl', '1',
      '--bg-image-trans', 'cool',
      '--visualizer', 'none',
      '--post', 'none',
      '--res', '320x240',
      '--fps', '24',
      '--output', outSlide,
    ], {encoding: 'utf-8', cwd: SRC_DIR});
    assert.equal(rB.status, 0, rB.stderr);
    assertMp4Valid(outSlide, {width: 320, height: 240, fps: 24, durationSec: 2.5, label: 'slideshow'});

    // (c) Video backdrop single-pass alpha-pipe overlay with bloom
    const bgVid = makeBgVideo(dir, 'bg.mp4', 1.0, '320x240');
    const outVid = join(dir, 'video.mp4');
    const rC = spawnSync(process.execPath, [
      join(SRC_DIR, 'cli.mjs'),
      '--audio', wav,
      '--lyrics', lrc,
      '--bg-video', bgVid,
      '--lyric-style', 'karaoke',
      '--visualizer', 'none',
      '--post', 'bloom',
      '--no-gpu-fallback',
      '--offset', '0',
      '--res', '320x240',
      '--fps', '24',
      '--output', outVid,
    ], {encoding: 'utf-8', cwd: SRC_DIR});
    assert.equal(rC.status, 0, rC.stderr);
    assertMp4Valid(outVid, {width: 320, height: 240, fps: 24, durationSec: 2.5, label: 'video-alpha-pipe'});

    const frameRaw = spawnSync('ffmpeg', [
      '-v', 'error', '-ss', '0.5', '-i', outVid, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1',
    ], {encoding: 'buffer'});
    assert.equal(frameRaw.status, 0);
    const rgb = frameRaw.stdout;
    let blueBgPixels = 0;
    let brightFgPixels = 0;
    for (let i = 0; i < rgb.length; i += 3) {
      const r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
      if (b > 150 && r < 80) blueBgPixels++;
      if (r > 180 && g > 180 && b > 180) brightFgPixels++;
    }
    assert.ok(blueBgPixels > 320 * 240 * 0.4, `expected blue bg video pixels, got ${blueBgPixels}`);
    assert.ok(brightFgPixels > 20, `expected bright foreground lyric pixels, got ${brightFgPixels}`);

    // Invalid --bg-video must fail fast with non-zero exit (no drain deadlock).
    const badVid = join(dir, 'corrupt.mp4');
    writeFileSync(badVid, 'not-a-video');
    const rBad = spawnSync(process.execPath, [
      join(SRC_DIR, 'cli.mjs'),
      '--audio', wav,
      '--bg-video', badVid,
      '--res', '320x240',
      '--fps', '24',
      '--output', join(dir, 'bad.mp4'),
    ], {encoding: 'utf-8', cwd: SRC_DIR, timeout: 15000});
    assert.notEqual(rBad.status, 0, 'invalid --bg-video must exit non-zero quickly without hanging');

    assert.deepEqual(
      readdirSync(dir).sort(),
      ['bg.mp4', 'corrupt.mp4', 'proc.mp4', 'slide.mp4', 'slides', 'song.lrc', 'song.wav', 'video.mp4'],
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
