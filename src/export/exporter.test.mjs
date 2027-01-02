import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoverBrowser} from '../server/engineHost.mjs';
import {buildFfmpegArgs} from './exporter.mjs';

test('discoverBrowser honors BROWSER_EXECUTABLE > --browser > system browsers and rejects invalid explicit path', () => {
  const existing = new Set(['/env/chrome', '/cli/chrome', '/usr/bin/chromium']);
  const exists = (p) => existing.has(p);

  assert.equal(
    discoverBrowser({envBrowser: '/env/chrome', cliBrowser: '/cli/chrome', platform: 'linux', exists}),
    '/env/chrome',
  );
  assert.equal(
    discoverBrowser({envBrowser: undefined, cliBrowser: '/cli/chrome', platform: 'linux', exists}),
    '/cli/chrome',
  );
  assert.equal(
    discoverBrowser({envBrowser: undefined, cliBrowser: undefined, platform: 'linux', exists}),
    '/usr/bin/chromium',
  );
  assert.throws(
    () => discoverBrowser({envBrowser: '/missing/browser', platform: 'linux', exists}),
    /BROWSER_EXECUTABLE/,
  );
  assert.throws(
    () => discoverBrowser({cliBrowser: '/missing/cli', platform: 'linux', exists}),
    /--browser/,
  );
  assert.throws(
    () => discoverBrowser({platform: 'linux', exists: () => false}),
    /Chrome|Chromium|Edge/i,
  );
});

test('buildFfmpegArgs outputs rawvideo RGBA pipe with vflip, libx264 yuv420p faststart, AAC 128k, and exact frame count', () => {
  const args = buildFfmpegArgs({
    width: 640,
    height: 360,
    fps: 24,
    frameCount: 48,
    crf: 23,
    audioPath: '/tmp/song.wav',
    outputPath: '/tmp/out.mp4',
  });
  assert.ok(args.includes('rawvideo'));
  assert.ok(args.includes('rgba'));
  assert.ok(args.includes('640x360'));
  assert.ok(args.includes('pipe:0'));
  assert.ok(args.some((a) => a.includes('vflip')));
  assert.ok(args.includes('libx264'));
  assert.ok(args.includes('yuv420p'));
  assert.ok(args.includes('+faststart'));
  assert.ok(args.includes('aac'));
  assert.ok(args.includes('128k'));
  assert.equal(args[args.indexOf('-frames:v') + 1], '48');
  assert.equal(args[args.length - 1], '/tmp/out.mp4');
});
