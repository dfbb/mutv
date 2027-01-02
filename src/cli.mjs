#!/usr/bin/env node
/**
 * cli.mjs — Thin Mutv v2 CLI entrypoint delegating to Render Job, Engine Host, and Exporter.
 */
import {spawnSync} from 'node:child_process';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {prepareRenderJob} from './renderJob.mjs';
import {startPreviewHost} from './server/engineHost.mjs';
import {exportVideo} from './export/exporter.mjs';

const SRC_DIR = dirname(fileURLToPath(import.meta.url));

function hasCmd(cmd) {
  return spawnSync('sh', ['-c', 'command -v "$1" >/dev/null 2>&1', 'sh', cmd], {stdio: 'ignore'}).status === 0;
}

function tryRun(cmd) {
  return spawnSync('sh', ['-c', cmd], {stdio: 'ignore'}).status === 0;
}

function checkAndInstallCjkFonts() {
  if (process.platform !== 'linux') return;
  if (hasCmd('fc-list')) {
    const zh = spawnSync('sh', ['-c', 'fc-list :lang=zh 2>/dev/null | head -1'], {encoding: 'utf-8'});
    const ja = spawnSync('sh', ['-c', 'fc-list :lang=ja 2>/dev/null | head -1'], {encoding: 'utf-8'});
    if ((zh.stdout && zh.stdout.trim()) || (ja.stdout && ja.stdout.trim())) return;
  }
  console.warn('Warning: no CJK fonts detected; non-ASCII lyrics may render as boxes.');
  if (hasCmd('apt-get')) {
    if (tryRun('apt-get update -qq && apt-get install -y -qq fonts-noto-cjk') ||
        tryRun('sudo apt-get update -qq && sudo apt-get install -y -qq fonts-noto-cjk')) {
      if (hasCmd('fc-cache')) tryRun('fc-cache -f');
    }
  }
}

async function main() {
  const job = await prepareRenderJob(process.argv.slice(2), {srcDir: SRC_DIR});
  if (job.help) {
    process.stdout.write(job.helpText);
    return;
  }
  if (!job.textStyle.fontFamily) {
    checkAndInstallCjkFonts();
  }

  console.log(
    `Theme: ${job.themeName} | Backdrop: ${job.backdrop} | Visualizer: ${job.visualizer} | Lyrics: ${job.lyricStyle} | Post: ${job.post} | Frames: ${job.analysis.frameCount} (${job.analysis.durationSec.toFixed(2)}s @ ${job.fps}fps)`,
  );

  const distDir = resolve(SRC_DIR, 'dist');
  if (job.html) {
    const preview = await startPreviewHost({
      job,
      distDir,
      cliPath: fileURLToPath(import.meta.url),
    });
    console.log(`Live preview: ${preview.url}`);
    console.log('Press Ctrl+C to stop.');
    await new Promise((resolvePromise) => {
      const stop = () => resolvePromise();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
    await preview.close();
    return;
  }

  const result = await exportVideo({
    job,
    distDir,
    onProgress(done, total) {
      if (done === total || done % Math.max(1, Math.floor(total / 4)) === 0) {
        console.log(`Rendered ${done}/${total} frames`);
      }
    },
  });

  if (job.writeCredits) {
    const sidecar = job.writeCredits(result.output);
    console.log(`Credits: ${sidecar}`);
  }
  console.log(`Output: ${result.output}`);
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
