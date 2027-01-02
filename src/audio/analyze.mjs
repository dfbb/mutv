/**
 * analyze.mjs — Deterministic Node-side Audio Analysis.
 * Decodes audio via ffmpeg to 44.1 kHz mono f32le PCM, runs 2048-sample Hann
 * Radix-2 FFT centered on each frame, and reuses beatLevels bandSums/createBeatState.
 */
import {spawnSync} from 'node:child_process';
import {bandSums, createBeatState} from '../lib/beatLevels.mjs';

export {beatStyle} from '../lib/beatLevels.mjs';

export const SAMPLE_RATE = 44100;
export const FFT_SIZE = 2048;
export const SPECTRUM_BINS = 64;

const HALF_FFT = FFT_SIZE / 2;
const NYQUIST = SAMPLE_RATE / 2;
const BIN_HZ = NYQUIST / HALF_FFT;

const HANN_WINDOW = new Float32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  HANN_WINDOW[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (FFT_SIZE - 1)));
}

const LOG_MIN_HZ = 20;
const LOG_MAX_HZ = 20000;
const LOG_BIN_RANGES = Array.from({length: SPECTRUM_BINS}, (_, i) => {
  const f0 = LOG_MIN_HZ * (LOG_MAX_HZ / LOG_MIN_HZ) ** (i / SPECTRUM_BINS);
  const f1 = LOG_MIN_HZ * (LOG_MAX_HZ / LOG_MIN_HZ) ** ((i + 1) / SPECTRUM_BINS);
  const start = Math.max(0, Math.min(HALF_FFT - 1, Math.floor(f0 / BIN_HZ)));
  const end = Math.max(start + 1, Math.min(HALF_FFT, Math.ceil(f1 / BIN_HZ)));
  return [start, end];
});

function fftMagnitude(realInput) {
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  re.set(realInput);

  // Bit-reversal permutation
  let j = 0;
  for (let i = 0; i < FFT_SIZE; i++) {
    if (i < j) {
      const tmp = re[i];
      re[i] = re[j];
      re[j] = tmp;
    }
    let m = HALF_FFT;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  // Iterative Cooley-Tukey Radix-2 FFT
  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const angleStep = (-2 * Math.PI) / size;
    const wStepRe = Math.cos(angleStep);
    const wStepIm = Math.sin(angleStep);
    for (let start = 0; start < FFT_SIZE; start += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k++) {
        const even = start + k;
        const odd = even + half;
        const tRe = wRe * re[odd] - wIm * im[odd];
        const tIm = wRe * im[odd] + wIm * re[odd];
        re[odd] = re[even] - tRe;
        im[odd] = im[even] - tIm;
        re[even] += tRe;
        im[even] += tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }

  const mag = new Float32Array(HALF_FFT);
  for (let i = 0; i < HALF_FFT; i++) {
    mag[i] = Math.hypot(re[i], im[i]);
  }
  return mag;
}

function toLogSpectrum(mag) {
  const out = new Array(SPECTRUM_BINS);
  const normBase = FFT_SIZE / 4;
  const logDenom = Math.log1p(15);
  for (let i = 0; i < SPECTRUM_BINS; i++) {
    const [start, end] = LOG_BIN_RANGES[i];
    let peak = 0;
    for (let b = start; b < end; b++) {
      if (mag[b] > peak) peak = mag[b];
    }
    const norm = peak / normBase;
    out[i] = norm <= 0 ? 0 : Math.min(1, Math.log1p(norm * 15) / logDenom);
  }
  return out;
}

export function decodePcm(audioPath) {
  const res = spawnSync(
    'ffmpeg',
    [
      '-v', 'error',
      '-i', audioPath,
      '-map', '0:a:0',
      '-f', 'f32le',
      '-acodec', 'pcm_f32le',
      '-ac', '1',
      '-ar', String(SAMPLE_RATE),
      'pipe:1',
    ],
    {encoding: 'buffer', maxBuffer: 256 * 1024 * 1024},
  );
  if (res.error) {
    if (res.error.code === 'ENOENT') {
      throw new Error('ffmpeg is required but not found in PATH. Install ffmpeg (e.g. apt install ffmpeg / brew install ffmpeg).');
    }
    throw new Error(`Failed to decode audio with ffmpeg: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const stderr = res.stderr ? res.stderr.toString('utf-8').trim() : '';
    throw new Error(`ffmpeg failed to decode "${audioPath}" (exit ${res.status}): ${stderr}`);
  }
  const buf = res.stdout;
  const sampleCount = Math.floor(buf.byteLength / 4);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + sampleCount * 4);
  return new Float32Array(ab);
}

export function analyzePcm(samples, fps) {
  const totalSamples = samples.length;
  const durationSec = totalSamples / SAMPLE_RATE;
  const frameCount = Math.ceil(durationSec * fps);
  const beatState = createBeatState(fps);
  const windowed = new Float32Array(FFT_SIZE);
  const frames = new Array(frameCount);

  for (let i = 0; i < frameCount; i++) {
    const center = Math.round((i * SAMPLE_RATE) / fps);
    const start = center - HALF_FFT;
    for (let k = 0; k < FFT_SIZE; k++) {
      const idx = start + k;
      const sample = idx >= 0 && idx < totalSamples ? samples[idx] : 0;
      windowed[k] = sample * HANN_WINDOW[k];
    }

    const mag = fftMagnitude(windowed);
    const imm = bandSums(mag, SAMPLE_RATE);
    const {bass, mid, treb} = beatState.step(imm, i);
    const energy = (bass + mid + treb) / 3;
    const beat = Math.max(0, Math.min(1, (bass - 1) / 2));
    const spectrum = toLogSpectrum(mag);

    frames[i] = {bass, mid, treb, energy, beat, spectrum};
  }

  return {
    sampleRate: SAMPLE_RATE,
    totalSamples,
    durationSec,
    fps,
    frameCount,
    frames,
  };
}

export function analyzeAudio(audioPath, fps) {
  return analyzePcm(decodePcm(audioPath), fps);
}
