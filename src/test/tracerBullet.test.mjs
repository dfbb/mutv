import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {openEngineSession} from '../server/engineHost.mjs';
import {prepareRenderJob} from '../renderJob.mjs';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_DIR = resolve(SRC_DIR, 'dist');

function makeToneWav(dir, durationSec = 1.5) {
  const wav = join(dir, 'fixture.wav');
  const res = spawnSync('ffmpeg', [
    '-v', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=220:duration=${durationSec}`,
    '-ar', '44100', '-ac', '1',
    wav,
  ], {encoding: 'utf-8'});
  assert.equal(res.status, 0, res.stderr);
  return wav;
}

function hasFaststartMoovBeforeMdat(mp4Path) {
  const buf = readFileSync(mp4Path);
  const moov = buf.indexOf(Buffer.from('moov'));
  const mdat = buf.indexOf(Buffer.from('mdat'));
  return moov !== -1 && mdat !== -1 && moov < mdat;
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

test('headless engine: gradient determinism, out-of-order seek, non-black variance, and neon boot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-headless-'));
  try {
    const wav = makeToneWav(dir, 1.0);
    const gradJob = await prepareRenderJob([
      '--audio', wav,
      '--backdrop', 'gradient',
      '--visualizer', 'none',
      '--post', 'none',
      '--res', '320x240',
      '--fps', '24',
    ], {srcDir: SRC_DIR});

    const pageA = await openEngineSession({job: gradJob, distDir: DIST_DIR});
    const pageB = await openEngineSession({job: gradJob, distDir: DIST_DIR});
    try {
      const a0 = await pageA.renderFrameRGBA(0);
      const b0 = await pageB.renderFrameRGBA(0);
      assert.equal(Buffer.compare(a0, b0), 0, 'frame 0 must be byte-identical across fresh pages');

      const a12 = await pageA.renderFrameRGBA(12);
      const b12 = await pageB.renderFrameRGBA(12);
      assert.equal(Buffer.compare(a12, b12), 0, 'frame 12 must be byte-identical across fresh pages');

      await pageA.renderFrameRGBA(20);
      const a0Seeked = await pageA.renderFrameRGBA(0);
      assert.equal(Buffer.compare(a0, a0Seeked), 0, 'out-of-order seek must match direct render');

      const stats = computeLumaStats(a0, gradJob.width, gradJob.height);
      assert.ok(stats.nonBlackRatio > 0.5, `expected nonBlackRatio > 0.5, got ${stats.nonBlackRatio}`);
      assert.ok(stats.variance > 50, `expected luminance variance > 50, got ${stats.variance}`);
      assert.notEqual(Buffer.compare(a0, a12), 0, 'gradient should animate over time');
    } finally {
      await pageA.close();
      await pageB.close();
    }

    const neonJob = await prepareRenderJob([
      '--audio', wav,
      '--res', '160x120',
      '--fps', '24',
    ], {srcDir: SRC_DIR});
    const neonPage = await openEngineSession({job: neonJob, distDir: DIST_DIR});
    try {
      const frame = await neonPage.renderFrameRGBA(0);
      assert.equal(frame.length, 160 * 120 * 4);
    } finally {
      await neonPage.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('CLI tracer bullet exports playable H.264 yuv420p faststart MP4 with AAC audio and zero temp frames', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-tracer-'));
  try {
    const wav = makeToneWav(dir, 1.5);
    const outMp4 = join(dir, 'tracer.mp4');

    const run = spawnSync(process.execPath, [
      join(SRC_DIR, 'cli.mjs'),
      '--audio', wav,
      '--backdrop', 'gradient',
      '--visualizer', 'none',
      '--post', 'none',
      '--res', '320x240',
      '--fps', '24',
      '--output', outMp4,
    ], {encoding: 'utf-8', cwd: SRC_DIR});
    assert.equal(run.status, 0, `stdout:\n${run.stdout}\nstderr:\n${run.stderr}`);

    assert.deepEqual(readdirSync(dir).sort(), ['fixture.wav', 'tracer.mp4']);
    assert.ok(hasFaststartMoovBeforeMdat(outMp4), 'MP4 must place moov atom before mdat (faststart)');

    const probe = spawnSync('ffprobe', [
      '-v', 'error',
      '-count_frames',
      '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames,duration',
      '-of', 'json',
      outMp4,
    ], {encoding: 'utf-8'});
    assert.equal(probe.status, 0, probe.stderr);
    const info = JSON.parse(probe.stdout);
    const video = info.streams.find((s) => s.codec_type === 'video');
    const audio = info.streams.find((s) => s.codec_type === 'audio');
    assert.ok(video, 'missing video stream');
    assert.ok(audio, 'missing audio stream');

    assert.equal(video.codec_name, 'h264');
    assert.equal(video.pix_fmt, 'yuv420p');
    assert.equal(video.width, 320);
    assert.equal(video.height, 240);
    assert.equal(video.r_frame_rate, '24/1');
    assert.equal(Number.parseInt(video.nb_read_frames, 10), Math.ceil(1.5 * 24));

    assert.equal(audio.codec_name, 'aac');
    const vDur = Number.parseFloat(video.duration);
    const aDur = Number.parseFloat(audio.duration);
    assert.ok(Math.abs(vDur - aDur) <= 1 / 24 + 0.1, `A/V mismatch: v=${vDur}, a=${aDur}`);

    const bad = spawnSync(process.execPath, [join(SRC_DIR, 'cli.mjs'), '--preset', 'fx-orig'], {encoding: 'utf-8'});
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /--theme|--lyric-style/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
