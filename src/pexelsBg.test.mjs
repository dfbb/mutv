import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, existsSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createPexelsAssetProvider} from './pexelsBg.mjs';

const mkTmp = () => mkdtempSync(join(tmpdir(), 'mutv-pexels-'));

function mockFetchKeywords(kwList, status = 200, body = null) {
  return async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => ({choices: [{message: {content: kwList.join('\n')}}]}),
    text: async () => body ?? '',
  });
}

function makePhoto(id, {w = 1920, h = 1080, photographer = `Auth${id}`} = {}) {
  return {
    id,
    width: w,
    height: h,
    photographer,
    photographer_url: `https://pexels.com/@${photographer}`,
    url: `https://pexels.com/photo/${id}`,
    src: {original: `https://img/${id}.jpg`},
  };
}

function makeVideo(id, {w = 1920, h = 1080, duration = 6, author = `Vid${id}`, files} = {}) {
  return {
    id,
    width: w,
    height: h,
    duration,
    url: `https://pexels.com/video/${id}`,
    user: {name: author, url: `https://pexels.com/@${author}`},
    video_files: files ?? [{id: id * 10, width: w, height: h, link: `https://vid/${id}.mp4`}],
  };
}

function makeProvider(cacheDir, overrides = {}) {
  return createPexelsAssetProvider({
    apiKeys: {pexels: 'pk', openrouter: 'ok'},
    cacheDir,
    fetchImpl: mockFetchKeywords(['# Mood', '1. night city', '- ocean wave', 'night city']),
    downloadImpl: async () => Buffer.from('FAKE_MEDIA'),
    probeDurationImpl: () => 6,
    ...overrides,
  });
}

test('Asset Provider rejects missing or incomplete key files and OpenRouter HTTP errors', async () => {
  const dir = mkTmp();
  try {
    const missingKey = createPexelsAssetProvider({keyFile: join(dir, 'nope.key'), cacheDir: dir});
    await assert.rejects(
      () => missingKey.resolve({kind: 'image', lyricsText: 'hi', durationSec: 5, width: 1080, height: 720}),
      /Missing scripts\/api\.key/,
    );

    const keyFile = join(dir, 'api.key');
    writeFileSync(keyFile, '# comment\npexels = only-pexels\n', 'utf-8');
    const partialKey = createPexelsAssetProvider({keyFile, cacheDir: dir});
    await assert.rejects(
      () => partialKey.resolve({kind: 'image', lyricsText: 'hi', durationSec: 5, width: 1080, height: 720}),
      /pexels= and openrouter=/,
    );

    for (const [status, re] of [[401, /401|鉴权/], [402, /402|余额/], [429, /429|速率/]]) {
      const p = makeProvider(dir, {fetchImpl: mockFetchKeywords([], status, 'err')});
      await assert.rejects(
        () => p.resolve({kind: 'image', lyricsText: 'hi', durationSec: 5, width: 1080, height: 720}),
        re,
      );
    }

    const emptyKw = makeProvider(dir, {fetchImpl: mockFetchKeywords(['# only comments'])});
    await assert.rejects(
      () => emptyKw.resolve({kind: 'image', lyricsText: 'hi', durationSec: 5, width: 1080, height: 720}),
      /空关键词/,
    );
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Asset Provider image mode filters resolution/aspect, requests crop URLs, returns structured attribution, and writes sidecar', async () => {
  const dir = mkTmp();
  try {
    const downloadedUrls = [];
    const searchArgs = [];
    const keyFile = join(dir, 'api.key');
    writeFileSync(keyFile, 'pexels = pk=123\nopenrouter = ok-456\n', 'utf-8');

    const pexelsClient = {
      photos: {
        search: async (args) => {
          searchArgs.push(args);
          return {
            photos: [
              makePhoto(10, {w: 400, h: 300, photographer: 'TooSmall'}), // rejected: < target res
              makePhoto(11, {w: 1920, h: 1080, photographer: 'Alice'}),
              makePhoto(12, {w: 1920, h: 1080, photographer: 'Alice'}), // duplicate author deduplicated
              makePhoto(13, {w: 1920, h: 1080, photographer: 'Bob'}),
            ],
          };
        },
      },
    };
    const provider = createPexelsAssetProvider({
      keyFile,
      cacheDir: dir,
      pexelsClient,
      fetchImpl: mockFetchKeywords(['1. neon rain']),
      downloadImpl: async (url) => {
        downloadedUrls.push(url);
        return Buffer.from('IMG');
      },
    });

    const res = await provider.resolve({
      kind: 'image',
      lyricsText: '雨夜霓虹',
      lang: 'zh_CN',
      durationSec: 12,
      width: 1080,
      height: 720,
      intvl: 5,
    });

    assert.equal(res.kind, 'image');
    assert.equal(res.imagePaths.length, 3);
    assert.equal(searchArgs.length, 1, 'single keyword candidate index serves all 3 slots in 1 search');
    assert.equal(searchArgs[0].locale, 'zh-CN');
    assert.equal(searchArgs[0].orientation, 'landscape');
    assert.ok(downloadedUrls.every((u) => u.includes('w=1080&h=720&fit=crop')));
    for (const p of res.imagePaths) {
      assert.ok(existsSync(p));
      assert.ok(p.startsWith(join(dir, 'pexels', 'photos', 'neon-rain')));
    }
    assert.deepEqual(res.attribution, {provider: 'Pexels.com', authors: ['Alice', 'Bob']});

    const sidecar = res.writeCredits(join(dir, 'out.mp4'));
    assert.equal(sidecar, join(dir, 'out.mp4.credits.md'));
    const md = readFileSync(sidecar, 'utf-8');
    assert.match(md, /Pexels \(https:\/\/www\.pexels\.com\)/);
    assert.match(md, /Photo by Alice/);
    assert.match(md, /Photo by Bob/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Asset Provider caches candidates across runs with zero API calls on second run and rotates least-used first', async () => {
  const dir = mkTmp();
  try {
    let calls1 = 0;
    const p1 = makeProvider(dir, {
      fetchImpl: mockFetchKeywords(['night city']),
      pexelsClient: {
        photos: {
          search: async () => {
            calls1++;
            return {photos: [makePhoto(101), makePhoto(102)]};
          },
        },
      },
    });
    const r1 = await p1.resolve({kind: 'image', lyricsText: 'night', durationSec: 5, width: 1080, height: 720, intvl: 5});
    assert.equal(calls1, 1);
    assert.match(r1.imagePaths[0], /101-1080x720-crop\.jpg$/);

    let calls2 = 0;
    const p2 = makeProvider(dir, {
      fetchImpl: mockFetchKeywords(['night city']),
      pexelsClient: {
        photos: {
          search: async () => {
            calls2++;
            return {photos: []};
          },
        },
      },
    });
    const r2 = await p2.resolve({kind: 'image', lyricsText: 'night', durationSec: 5, width: 1080, height: 720, intvl: 5});
    assert.equal(calls2, 0, 'second run served from SQLite candidate index with 0 Pexels calls');
    assert.match(r2.imagePaths[0], /102-1080x720-crop\.jpg$/, 'rotates to least-used candidate #102');
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});

test('Asset Provider video mode selects direct mp4 files, loops short pools to cover duration, and fails on empty search', async () => {
  const dir = mkTmp();
  try {
    const emptyProvider = makeProvider(dir, {
      pexelsClient: {videos: {search: async () => ({videos: []})}},
    });
    await assert.rejects(
      () => emptyProvider.resolve({kind: 'video', lyricsText: 'hi', durationSec: 10, width: 1080, height: 720}),
      /一段视频都没拿到/,
    );

    const downloaded = [];
    const videoProvider = makeProvider(dir, {
      fetchImpl: mockFetchKeywords(['ocean']),
      pexelsClient: {
        videos: {
          search: async () => ({
            videos: [
              makeVideo(501, {
                duration: 6,
                author: 'OceanUser',
                files: [
                  {id: 1, width: 1920, height: 1080, link: 'https://vid/hls.m3u8'}, // ignored
                  {id: 2, width: 3840, height: 2160, link: 'https://vid/4k.mp4'},
                  {id: 3, width: 1280, height: 720, link: 'https://vid/720.mp4'}, // smallest >= 1080x720
                ],
              }),
            ],
          }),
        },
      },
      downloadImpl: async (url) => {
        downloaded.push(url);
        return Buffer.from('MP4');
      },
      probeDurationImpl: () => 5,
    });

    const res = await videoProvider.resolve({
      kind: 'video',
      lyricsText: 'ocean',
      durationSec: 12,
      width: 1080,
      height: 720,
    });
    assert.equal(res.kind, 'video');
    assert.deepEqual(downloaded, ['https://vid/720.mp4']);
    assert.equal(res.videoClips.length, 3, '5s clip looped 3x to cover 12s');
    assert.equal(new Set(res.videoClips).size, 1);
    assert.deepEqual(res.attribution, {provider: 'Pexels.com', authors: ['OceanUser']});
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
