/**
 * exporter.mjs — Single-page RGBA rawvideo pipe into ffmpeg (zero temp frame files).
 * Delegates browser discovery, asset serving, and Playwright lifecycle to Engine Host.
 */
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {dirname} from 'node:path';
import {openEngineSession} from '../server/engineHost.mjs';

export function buildFfmpegArgs({
  width,
  height,
  fps,
  frameCount,
  durationSec,
  crf = 24,
  audioPath,
  outputPath,
  videoClips = [],
}) {
  const clips = videoClips.filter(Boolean);
  const rawInput = [
    '-f', 'rawvideo',
    '-pix_fmt', 'rgba',
    '-s', `${width}x${height}`,
    '-r', String(fps),
    '-i', 'pipe:0',
  ];

  const commonOutput = [
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'medium',
    '-crf', String(crf),
    '-movflags', '+faststart',
    '-c:a', 'aac',
    '-b:a', '128k',
    '-frames:v', String(frameCount),
    '-shortest',
    outputPath,
  ];

  if (clips.length === 0) {
    return [
      '-v', 'error',
      '-y',
      ...rawInput,
      '-i', audioPath,
      '-vf', 'vflip',
      '-map', '0:v:0',
      '-map', '1:a:0',
      ...commonOutput,
    ];
  }

  const audioIdx = clips.length + 1;
  const durStr = Number.isFinite(durationSec) && durationSec > 0
    ? durationSec.toFixed(6)
    : (frameCount / fps).toFixed(6);

  if (clips.length === 1) {
    const filter = [
      `[1:v]setpts=PTS-STARTPTS,fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[bg]`,
      '[0:v]vflip,format=rgba[fg]',
      '[bg][fg]overlay=shortest=1:alpha=premultiplied:format=rgb[v]',
    ].join(';');
    return [
      '-v', 'error',
      '-y',
      ...rawInput,
      '-stream_loop', '-1', '-i', clips[0],
      '-i', audioPath,
      '-filter_complex', filter,
      '-map', '[v]',
      '-map', `${audioIdx}:a:0`,
      ...commonOutput,
    ];
  }

  const clipInputs = clips.flatMap((c) => ['-i', c]);
  const scaleChains = clips.map(
    (_, idx) =>
      `[${idx + 1}:v]setpts=PTS-STARTPTS,fps=${fps},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1[v${idx}]`,
  );
  const concatInputs = clips.map((_, idx) => `[v${idx}]`).join('');
  const filter = [
    ...scaleChains,
    `${concatInputs}concat=n=${clips.length}:v=1:a=0,tpad=stop_mode=clone:stop_duration=${durStr},fps=${fps}[bg]`,
    '[0:v]vflip,format=rgba[fg]',
    '[bg][fg]overlay=shortest=1:alpha=premultiplied:format=rgb[v]',
  ].join(';');

  return [
    '-v', 'error',
    '-y',
    ...rawInput,
    ...clipInputs,
    '-i', audioPath,
    '-filter_complex', filter,
    '-map', '[v]',
    '-map', `${audioIdx}:a:0`,
    ...commonOutput,
  ];
}

function assertFfmpegAvailable() {
  const ck = spawnSync('ffmpeg', ['-version'], {stdio: 'ignore'});
  if (ck.error || ck.status !== 0) {
    throw new Error('ffmpeg is required for export but not found in PATH. Install ffmpeg (e.g. apt install ffmpeg / brew install ffmpeg).');
  }
}

export async function exportVideo({job, distDir, onProgress}) {
  assertFfmpegAvailable();
  mkdirSync(dirname(job.output), {recursive: true});

  const session = await openEngineSession({job, distDir});
  let ffmpeg;
  try {
    if (session.meta.bloomDegraded) {
      console.warn(`Warning: software WebGL detected (${session.meta.renderer}); downgraded post effect bloom -> none. Pass --no-gpu-fallback to keep bloom.`);
    }

    const args = buildFfmpegArgs({
      width: job.width,
      height: job.height,
      fps: job.fps,
      frameCount: job.analysis.frameCount,
      durationSec: job.analysis.durationSec,
      crf: job.crf,
      audioPath: job.audioPath,
      outputPath: job.output,
      videoClips: job.videoClips.length > 0 ? job.videoClips : (job.bgVideoPath ? [job.bgVideoPath] : []),
    });

    ffmpeg = spawn('ffmpeg', args, {stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = '';
    ffmpeg.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf-8');
    });
    const ffmpegExit = once(ffmpeg, 'close');
    let spawnOrPipeErr = null;
    const ffmpegErr = new Promise((_, reject) => {
      ffmpeg.once('error', (err) => {
        spawnOrPipeErr = err;
        reject(err);
      });
      ffmpeg.stdin.once('error', (err) => {
        if (err.code !== 'EPIPE') {
          spawnOrPipeErr = err;
          reject(err);
        }
      });
    });
    const ffmpegClosedEarly = ffmpegExit.then(([code]) => {
      throw new Error(`ffmpeg exited early with code ${code}:\n${stderr.trim()}`);
    });

    const expectedBytes = job.width * job.height * 4;
    let exitedEarly = false;
    for (let i = 0; i < job.analysis.frameCount; i++) {
      if (ffmpeg.exitCode !== null || ffmpeg.stdin.destroyed) {
        exitedEarly = true;
        break;
      }
      const buf = await session.renderFrameRGBA(i);
      if (ffmpeg.exitCode !== null || ffmpeg.stdin.destroyed) {
        exitedEarly = true;
        break;
      }
      if (buf.length !== expectedBytes) {
        throw new Error(`Frame ${i} byte length mismatch: expected ${expectedBytes}, got ${buf.length}`);
      }
      if (!ffmpeg.stdin.write(buf)) {
        await Promise.race([once(ffmpeg.stdin, 'drain'), ffmpegClosedEarly, ffmpegErr]);
      }
      onProgress?.(i + 1, job.analysis.frameCount);
    }

    if (!exitedEarly && !ffmpeg.stdin.destroyed) {
      ffmpeg.stdin.end();
    }
    const [exitCode] = await ffmpegExit;
    if (spawnOrPipeErr) throw spawnOrPipeErr;
    if (exitCode !== 0 || exitedEarly) {
      throw new Error(`ffmpeg exited with code ${exitCode}:\n${stderr.trim()}`);
    }

    return {output: job.output, frameCount: job.analysis.frameCount, meta: session.meta};
  } finally {
    if (ffmpeg && ffmpeg.exitCode === null) {
      ffmpeg.kill('SIGTERM');
    }
    await session.close();
  }
}
