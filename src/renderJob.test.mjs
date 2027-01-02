import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {prepareRenderJob, formatHelp, parseCliArgs} from './renderJob.mjs';
import {formatCliCommand} from './cliGrammar.mjs';
import {startPreviewHost} from './server/engineHost.mjs';
import {THEMES} from './catalog.mjs';

function makeTmp() {
  return mkdtempSync(join(tmpdir(), 'mutv-job-'));
}

function fakeAnalyzeAudio(durationSec = 2.0) {
  return (_audioPath, fps) => ({
    sampleRate: 44100,
    totalSamples: Math.round(durationSec * 44100),
    durationSec,
    fps,
    frameCount: Math.ceil(durationSec * fps),
    frames: [],
  });
}

function tokenizeShell(cmd) {
  const tokens = [];
  let cur = '';
  let inSingle = false;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      else cur += ch;
      continue;
    }
    if (ch === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i];
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur.length > 0 || cmd[i - 1] === "'") {
        tokens.push(cur);
        cur = '';
      }
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0 || cmd.endsWith("''")) tokens.push(cur);
  return tokens;
}

test('prepareRenderJob returns help immediately without invoking I/O ports', async () => {
  let analyzed = false;
  const res = await prepareRenderJob(['--help'], {
    analyzeAudio() { analyzed = true; throw new Error('should not run'); },
  });
  assert.equal(res.help, true);
  assert.equal(analyzed, false);
  assert.match(res.helpText, /--theme/);
  assert.match(formatHelp(), /--bg-pexels-video/);
});

test('prepareRenderJob resolves defaults, overrides, negative --offset, and --theme random once', async () => {
  const dir = makeTmp();
  try {
    const audio = join(dir, 'song.wav');
    writeFileSync(audio, 'RIFF');
    const job = await prepareRenderJob(['--audio', audio], {
      srcDir: dir,
      analyzeAudio: fakeAnalyzeAudio(3),
    });

    assert.equal(job.help, false);
    assert.equal(job.themeName, 'neon');
    assert.equal(job.backdropMode, 'procedural');
    assert.equal(job.backdrop, THEMES.neon.backdrop);
    assert.equal(job.visualizer, THEMES.neon.visualizer);
    assert.equal(job.lyricStyle, THEMES.neon.lyricStyle);
    assert.equal(job.transition, THEMES.neon.transition);
    assert.equal(job.post, THEMES.neon.post);
    assert.equal(job.width, 1080);
    assert.equal(job.height, 720);
    assert.equal(job.fps, 24);
    assert.equal(job.lyricOffset, -0.5);
    assert.equal(job.crf, 24);
    assert.equal(job.beatReactive, true);
    assert.equal(job.transparentBackdrop, false);
    assert.equal(Object.isFrozen(job), true, 'Render Job must be immutable');

    const logs = [];
    const custom = await prepareRenderJob([
      '--audio', audio,
      '--theme', 'random',
      '--visualizer', 'orb',
      '--post', 'crt',
      '--offset', '-1.25',
      '--res', '720x1280',
      '--no-bg-anim-beat',
    ], {
      srcDir: dir,
      rng: () => 0.3,
      log: (m) => logs.push(m),
      analyzeAudio: fakeAnalyzeAudio(3),
    });
    assert.equal(custom.visualizer, 'orb');
    assert.equal(custom.post, 'crt');
    assert.equal(custom.lyricOffset, -1.25);
    assert.equal(custom.beatReactive, false);
    assert.deepEqual([...custom.explicitOverrides], ['visualizer', 'post']);
    assert.ok(logs.some((l) => l.includes('random')));
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('prepareRenderJob parses lyrics once so LRC header tags cannot skew font or provider language', async () => {
  const dir = makeTmp();
  try {
    const audio = join(dir, 'song.wav');
    const lrc = join(dir, 'song.lrc');
    writeFileSync(audio, 'RIFF');
    // Header has Chinese metadata, but actual lyrics are English.
    writeFileSync(lrc, '[by:制作人张三]\n[00:00.00]Hello world tonight\n[00:02.00]\n');

    const fontBase = join(dir, 'font');
    mkdirSync(join(fontBase, 'en'), {recursive: true});
    mkdirSync(join(fontBase, 'zh_CN'), {recursive: true});
    writeFileSync(join(fontBase, 'en', 'Inter.woff2'), 'WOF2');
    writeFileSync(join(fontBase, 'zh_CN', 'NotoSC.woff2'), 'WOF2');

    let providerLang = null;
    const job = await prepareRenderJob([
      '--audio', audio,
      '--lyrics', lrc,
      '--font', 'Inter',
      '--bg-pexels-image',
      '--offset', '0',
    ], {
      srcDir: dir,
      fontBase,
      analyzeAudio: fakeAnalyzeAudio(2),
      assetProvider: {
        async resolve(args) {
          providerLang = args.lang;
          const img = join(dir, 'p1.jpg');
          writeFileSync(img, 'JPG');
          return {
            kind: 'image',
            imagePaths: [img],
            attribution: {provider: 'Pexels.com', authors: ['Alice']},
            writeCredits: (out) => `${out}.credits.md`,
          };
        },
      },
    });

    assert.equal(job.lang, 'en');
    assert.equal(providerLang, 'en', 'font selection and Asset Provider receive identical parsed-lyrics lang');
    assert.equal(job.textStyle.fontFamily, 'Inter');
    assert.equal(job.backdropMode, 'image');
    assert.deepEqual(job.attribution, {provider: 'Pexels.com', authors: ['Alice']});
    assert.equal(job.bgImageArg, undefined, 'pexels image mode must not forge a --bg-image arg');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('prepareRenderJob validates media paths, mutual exclusion, removed flags, colors, and font-scale', async () => {
  const dir = makeTmp();
  try {
    const audio = join(dir, 'a.wav');
    const imgDir = join(dir, 'imgs');
    const emptyDir = join(dir, 'empty');
    writeFileSync(audio, 'RIFF');
    mkdirSync(imgDir);
    mkdirSync(emptyDir);
    writeFileSync(join(imgDir, '02.png'), 'P');
    writeFileSync(join(imgDir, '01.jpg'), 'J');

    const imgJob = await prepareRenderJob(['--audio', audio, '--bg-image', imgDir], {
      srcDir: dir,
      analyzeAudio: fakeAnalyzeAudio(2),
    });
    assert.equal(imgJob.backdropMode, 'image');
    assert.equal(imgJob.bgImageArg, imgDir);
    assert.deepEqual([...imgJob.bgImagePaths], [join(imgDir, '01.jpg'), join(imgDir, '02.png')]);

    await assert.rejects(
      () => prepareRenderJob(['--audio', audio, '--bg-image', emptyDir], {srcDir: dir, analyzeAudio: fakeAnalyzeAudio(2)}),
      /No images/,
    );
    await assert.rejects(
      () => prepareRenderJob(['--audio', audio, '--backdrop', 'nebula', '--bg-image', imgDir], {srcDir: dir, analyzeAudio: fakeAnalyzeAudio(2)}),
      /mutually exclusive/i,
    );
    await assert.rejects(
      () => prepareRenderJob(['--audio', audio, '--preset', 'fx-001'], {srcDir: dir, analyzeAudio: fakeAnalyzeAudio(2)}),
      /Removed in v2/,
    );
    await assert.rejects(
      () => prepareRenderJob(['--audio', audio, '--backdrop', 'nope'], {srcDir: dir, analyzeAudio: fakeAnalyzeAudio(2)}),
      /Invalid --backdrop/,
    );

    const warnings = [];
    const styled = await prepareRenderJob([
      '--audio', audio,
      '--font-scale', '99',
      '--font-fg-color', '255:128:0',
      '--font-bg-color', 'not-a-color',
    ], {
      srcDir: dir,
      warn: (m) => warnings.push(m),
      analyzeAudio: fakeAnalyzeAudio(2),
    });
    assert.equal(styled.textStyle.fontScale, 10);
    assert.equal(styled.textStyle.fgColor, 'rgb(255, 128, 0)');
    assert.equal(styled.textStyle.bgColor, undefined);
    assert.equal(warnings.length, 1);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Engine Host preserves ordered repeated Pexels videoClips in preview while deduplicating HTTP allowlist', async () => {
  const dir = makeTmp();
  try {
    const distDir = join(dir, 'dist');
    mkdirSync(distDir);
    writeFileSync(join(distDir, 'index.html'), '<html></html>');
    const audio = join(dir, 'a.wav');
    const clipA = join(dir, 'clipA.mp4');
    const clipB = join(dir, 'clipB.mp4');
    writeFileSync(audio, 'RIFF');
    writeFileSync(clipA, 'MP4A');
    writeFileSync(clipB, 'MP4B');

    const job = await prepareRenderJob(['--audio', audio, '--bg-pexels-video', '--html'], {
      srcDir: dir,
      analyzeAudio: fakeAnalyzeAudio(15),
      assetProvider: {
        async resolve() {
          return {
            kind: 'video',
            videoClips: [clipA, clipB, clipA],
            attribution: {provider: 'Pexels.com', authors: ['Bob']},
            writeCredits: (o) => `${o}.credits.md`,
          };
        },
      },
    });
    assert.deepEqual([...job.videoClips], [clipA, clipB, clipA]);

    const host = await startPreviewHost({job, distDir, cliPath: '/app/cli.mjs'});
    try {
      const cfg = await fetch(`${host.serverUrl}/__mutv/config.json`).then((r) => r.json());
      assert.equal(cfg.transparentBackdrop, false, 'preview mode renders video via VideoTexture');
      assert.equal(cfg.videoClips.length, 3, 'preview payload must keep full ordered repeated clip sequence');
      assert.equal(cfg.videoClips[0], cfg.videoClips[2], 'repeated clip reuses same deduplicated HTTP asset URL');
      assert.notEqual(cfg.videoClips[0], cfg.videoClips[1]);
    } finally {
      await host.close();
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('formatCliCommand round-trips cleanly through parseCliArgs', () => {
  const cmd = formatCliCommand({
    cliPath: '/app/src/cli.mjs',
    audioPath: "/tmp/my song's.wav",
    lyricsPath: '/tmp/my lyrics.lrc',
    title: "Don't Stop Now",
    subtitle: 'Live Cut',
    credit: 'Studio A',
    lyricOffset: -1.25,
    output: '/tmp/out file.mp4',
    crf: 20,
    width: 720,
    height: 1280,
    fps: 30,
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
  const tokens = tokenizeShell(cmd);
  assert.equal(tokens[0], 'node');
  assert.equal(tokens[1], '/app/src/cli.mjs');
  const parsed = parseCliArgs(tokens.slice(2));
  assert.equal(parsed.audio, "/tmp/my song's.wav");
  assert.equal(parsed.lyrics, '/tmp/my lyrics.lrc');
  assert.equal(parsed.title, "Don't Stop Now");
  assert.equal(parsed.subtitle, 'Live Cut');
  assert.equal(parsed.credit, 'Studio A');
  assert.equal(parsed.offset, '-1.25');
  assert.equal(parsed.output, '/tmp/out file.mp4');
  assert.equal(parsed.crf, '20');
  assert.equal(parsed.theme, 'cyberpunk');
  assert.equal(parsed.backdrop, 'aurora');
  assert.equal(parsed.visualizer, 'bars');
  assert.equal(parsed['lyric-style'], 'glitch');
  assert.equal(parsed.transition, 'hard');
  assert.equal(parsed.post, 'crt');
  assert.equal(parsed.res, '720x1280');
  assert.equal(parsed.fps, '30');
  assert.equal(parsed.font, 'Orbitron');
  assert.equal(parsed['font-scale'], '1.5');
  assert.equal(parsed['font-fg-color'], '255:240:120');
  assert.equal(parsed['font-bg-color'], 'black');
  assert.equal(parsed['no-beat'], true);
  assert.equal(parsed['no-gpu-fallback'], true);
});
