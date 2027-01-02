import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {SAMPLE_RATE, SPECTRUM_BINS, analyzePcm, analyzeAudio, decodePcm} from './analyze.mjs';

function makeSine(freqHz, durationSec, amplitude = 0.5) {
  const count = Math.round(durationSec * SAMPLE_RATE);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / SAMPLE_RATE);
  }
  return samples;
}

function argmax(arr) {
  let idx = 0;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > arr[idx]) idx = i;
  }
  return idx;
}

test('analyzePcm: computes exact unified timebase', () => {
  const samples = new Float32Array(Math.round(2.1 * SAMPLE_RATE));
  const fps = 24;
  const out = analyzePcm(samples, fps);
  assert.equal(out.sampleRate, SAMPLE_RATE);
  assert.equal(out.totalSamples, samples.length);
  assert.equal(out.durationSec, samples.length / SAMPLE_RATE);
  assert.equal(out.frameCount, Math.ceil((samples.length / SAMPLE_RATE) * fps));
  assert.equal(out.frames.length, out.frameCount);
});

test('analyzePcm: silence produces finite baseline values with zero NaN', () => {
  const out = analyzePcm(new Float32Array(SAMPLE_RATE), 24);
  for (const f of out.frames) {
    assert.ok(Number.isFinite(f.bass) && f.bass >= 0 && f.bass <= 1);
    assert.ok(Number.isFinite(f.mid) && f.mid >= 0 && f.mid <= 1);
    assert.ok(Number.isFinite(f.treb) && f.treb >= 0 && f.treb <= 1);
    assert.ok(Number.isFinite(f.energy) && f.energy >= 0 && f.energy <= 1);
    assert.equal(f.beat, 0);
    assert.equal(f.spectrum.length, SPECTRUM_BINS);
    assert.ok(f.spectrum.every((v) => Number.isFinite(v) && v === 0));
  }
});

test('analyzePcm: known sine frequencies peak in ascending spectrum regions', () => {
  const low = analyzePcm(makeSine(100, 1.0), 24);
  const mid = analyzePcm(makeSine(1000, 1.0), 24);
  const high = analyzePcm(makeSine(6000, 1.0), 24);

  const lowPeak = argmax(low.frames[12].spectrum);
  const midPeak = argmax(mid.frames[12].spectrum);
  const highPeak = argmax(high.frames[12].spectrum);

  assert.ok(lowPeak < midPeak, `expected lowPeak (${lowPeak}) < midPeak (${midPeak})`);
  assert.ok(midPeak < highPeak, `expected midPeak (${midPeak}) < highPeak (${highPeak})`);
  assert.ok(low.frames[12].spectrum[lowPeak] > 0.5);
  assert.ok(mid.frames[12].spectrum[midPeak] > 0.5);
  assert.ok(high.frames[12].spectrum[highPeak] > 0.5);
  assert.ok(low.frames[12].spectrum.every((v) => v >= 0 && v <= 1));
});

test('analyzePcm: identical PCM yields bit-identical curves', () => {
  const samples = makeSine(220, 1.0, 0.4);
  const a = analyzePcm(samples, 24);
  const b = analyzePcm(samples, 24);
  assert.deepEqual(a, b);
});

test('decodePcm and analyzeAudio decode an ffmpeg-generated WAV fixture', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-audio-test-'));
  try {
    const wav = join(dir, 'tone.wav');
    const gen = spawnSync('ffmpeg', [
      '-v', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2',
      wav,
    ], {encoding: 'utf-8'});
    assert.equal(gen.status, 0, gen.stderr);

    const pcm = decodePcm(wav);
    assert.ok(pcm.length > SAMPLE_RATE);
    const analysis = analyzeAudio(wav, 24);
    assert.deepEqual(analysis, analyzePcm(pcm, 24));
    assert.equal(analysis.frameCount, Math.ceil((pcm.length / SAMPLE_RATE) * 24));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
