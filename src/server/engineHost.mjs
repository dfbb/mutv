/**
 * engineHost.mjs — Deep Browser Engine Host module.
 * Owns local asset URL registration, browser discovery, WebGL2/SwiftShader fallback probing,
 * engine payload construction, and Playwright session lifecycle for preview, export, and tests.
 */
import {existsSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {ENGINE_SEED} from '../engine/prng.ts';
import {startAssetServer} from './assetServer.mjs';

const DEFAULT_DIST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

export const SOFTWARE_WEBGL_ARGS = [
  '--use-gl=angle',
  '--use-angle=swiftshader',
  '--enable-unsafe-swiftshader',
  '--ignore-gpu-blocklist',
];

function systemBrowserPaths(platform) {
  if (platform === 'win32') {
    return [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    ];
  }
  if (platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/usr/bin/microsoft-edge-stable',
  ];
}

export function discoverBrowser({
  envBrowser = process.env.BROWSER_EXECUTABLE,
  cliBrowser,
  platform = process.platform,
  exists = existsSync,
} = {}) {
  if (envBrowser) {
    if (!exists(envBrowser)) {
      throw new Error(`BROWSER_EXECUTABLE path does not exist: ${envBrowser}`);
    }
    return envBrowser;
  }
  if (cliBrowser) {
    if (!exists(cliBrowser)) {
      throw new Error(`--browser path does not exist: ${cliBrowser}`);
    }
    return cliBrowser;
  }
  for (const candidate of systemBrowserPaths(platform)) {
    if (exists(candidate)) return candidate;
  }
  throw new Error(
    'No Chrome, Edge, or Chromium executable found. Install a browser or pass --browser / BROWSER_EXECUTABLE.',
  );
}

async function launchWithWebGL2Probe({executablePath}) {
  const probe = async (extraArgs) => {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', ...extraArgs],
    });
    const page = await browser.newPage();
    const hasWebGL2 = await page.evaluate(() => {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2');
      if (!gl) return false;
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return true;
    });
    await page.close();
    return {browser, hasWebGL2};
  };

  const first = await probe([]);
  if (first.hasWebGL2) {
    return {browser: first.browser, softwareWebGL: false};
  }
  await first.browser.close();

  const second = await probe(SOFTWARE_WEBGL_ARGS);
  if (!second.hasWebGL2) {
    await second.browser.close();
    throw new Error('Failed to create a WebGL2 context even after retrying with SwiftShader software WebGL.');
  }
  return {browser: second.browser, softwareWebGL: true};
}

/**
 * Deduplicates local filesystem paths for HTTP allowlisting while preserving
 * exact ordered clip sequences (e.g. repeated Pexels videoClips) in the browser payload.
 */
function registerJobAssets(job) {
  const allowlist = [];
  const pathToId = new Map();
  const register = (prefix, filePath) => {
    if (!filePath) return undefined;
    const abs = resolve(filePath);
    const existing = pathToId.get(abs);
    if (existing) return existing;
    const id = `${prefix}-${allowlist.length}`;
    pathToId.set(abs, id);
    allowlist.push({id, path: abs});
    return id;
  };

  const audioId = register('audio', job.audioPath);
  const fontId = register('font', job.fontPath);
  const imageIds = (job.bgImagePaths ?? []).map((p) => register('bgimg', p)).filter(Boolean);
  const rawClips = job.videoClips && job.videoClips.length > 0
    ? job.videoClips
    : job.bgVideoPath
      ? [job.bgVideoPath]
      : [];
  const videoIds = rawClips.map((p) => register('bgvideo', p)).filter(Boolean);

  return {allowlist, audioId, fontId, imageIds, videoIds};
}

function buildEnginePayload(job, assetIds, assetUrls, {previewMode = false, previewMeta = null, configOverrides = null} = {}) {
  const analysis = job.analysis;
  const videoUrls = assetIds.videoIds.map((id) => assetUrls[id]).filter(Boolean);
  const base = {
    width: job.width,
    height: job.height,
    fps: job.fps,
    durationSec: analysis.durationSec,
    frameCount: analysis.frameCount,
    themeName: job.themeName,
    backdropMode: job.backdropMode,
    backdrop: job.backdrop,
    visualizer: job.visualizer,
    lyricStyle: job.lyricStyle,
    transition: job.transition,
    post: job.post,
    palette: {
      fill: job.palette.fill,
      stroke: job.palette.stroke,
      accents: [...job.palette.accents],
    },
    beatReactive: job.beatReactive,
    // Live preview renders video backdrops via THREE.VideoTexture (ADR 0004).
    transparentBackdrop: previewMode ? false : job.transparentBackdrop,
    noGpuFallback: job.noGpuFallback,
    title: job.title,
    subtitle: job.subtitle,
    credit: job.credit,
    attribution: job.attribution ?? null,
    lyrics: job.lyrics ?? [],
    lyricOffset: job.lyricOffset,
    textStyle: {
      ...job.textStyle,
      fontUrl: assetIds.fontId ? assetUrls[assetIds.fontId] : job.textStyle.fontUrl,
    },
    bgImages: assetIds.imageIds.map((id) => assetUrls[id]).filter(Boolean),
    bgImageIntvl: job.bgImageIntvl,
    bgVideo: videoUrls[0],
    videoClips: videoUrls,
    audioUrl: assetIds.audioId ? assetUrls[assetIds.audioId] : undefined,
    analysis,
    seed: ENGINE_SEED,
  };
  if (previewMode) {
    base.previewMode = true;
    base.previewMeta = previewMeta ?? {
      explicitOverrides: [...(job.explicitOverrides ?? [])],
      audioPath: job.audioPath,
      lyricsPath: job.lyricsPath,
      lyricsJsonPath: job.lyricsJsonPath,
      bgImageArg: job.bgImageArg,
      bgVideoPath: job.bgVideoPath,
      pexelsMode: job.pexelsMode,
      output: job.output,
      crf: job.crf,
    };
  }
  if (configOverrides) {
    Object.assign(base, configOverrides);
    if (configOverrides.textStyle) {
      base.textStyle = {...base.textStyle, ...configOverrides.textStyle};
    }
  }
  return base;
}

/**
 * Starts a local 127.0.0.1 HTTP server hosting the live preview UI for a Render Job.
 */
export async function startPreviewHost({job, distDir = DEFAULT_DIST_DIR, cliPath}) {
  if (!existsSync(distDir)) {
    throw new Error(`Engine bundle not found at ${distDir}. Run "npm run build" in src/ first.`);
  }
  const assets = registerJobAssets(job);
  const server = await startAssetServer({distDir, allowlist: assets.allowlist});
  const payload = buildEnginePayload(job, assets, server.assetUrls, {
    previewMode: true,
    previewMeta: {
      cliPath,
      explicitOverrides: [...(job.explicitOverrides ?? [])],
      audioPath: job.audioPath,
      lyricsPath: job.lyricsPath,
      lyricsJsonPath: job.lyricsJsonPath,
      bgImageArg: job.bgImageArg,
      bgVideoPath: job.bgVideoPath,
      pexelsMode: job.pexelsMode,
      output: job.output,
      crf: job.crf,
    },
  });
  server.setConfig(payload);
  return {
    url: `${server.url}/?preview=1`,
    serverUrl: server.url,
    assetUrls: server.assetUrls,
    async close() {
      await server.close();
    },
  };
}

/**
 * Opens an initialized headless Chromium engine session for export or automated tests.
 */
export async function openEngineSession({
  job,
  distDir = DEFAULT_DIST_DIR,
  cliBrowser = job.browser,
  previewMode = false,
  previewMeta = null,
  viewport = null,
}) {
  if (!existsSync(distDir)) {
    throw new Error(`Engine bundle not found at ${distDir}. Run "npm run build" in src/ first.`);
  }
  const executablePath = discoverBrowser({cliBrowser});
  const assets = registerJobAssets(job);
  const server = await startAssetServer({distDir, allowlist: assets.allowlist});
  server.setConfig(buildEnginePayload(job, assets, server.assetUrls, {previewMode, previewMeta}));

  let browser;
  try {
    const launched = await launchWithWebGL2Probe({executablePath});
    browser = launched.browser;
    const page = await browser.newPage({
      viewport: viewport ?? {width: job.width, height: job.height},
      deviceScaleFactor: 1,
    });
    let pageError = null;
    page.on('pageerror', (err) => {
      pageError = err;
    });

    const pageUrl = () => {
      const qs = [];
      if (previewMode) qs.push('preview=1');
      if (launched.softwareWebGL) qs.push('softwareWebGL=1');
      return qs.length ? `${server.url}/?${qs.join('&')}` : `${server.url}/`;
    };

    const bootPage = async () => {
      pageError = null;
      await page.goto(pageUrl(), {waitUntil: 'domcontentloaded'});
      const meta = await page.evaluate(async () => {
        if (!window.__mutvReady) {
          throw new Error('Engine page did not initialize window.__mutvReady.');
        }
        return await window.__mutvReady;
      });
      if (pageError) throw pageError;
      return meta;
    };

    const meta = await bootPage();

    return {
      meta,
      page,
      softwareWebGL: launched.softwareWebGL,
      serverUrl: server.url,
      assetUrls: server.assetUrls,
      async renderFrameRGBA(frameIndex) {
        const b64 = await page.evaluate((i) => window.__mutv.renderFrameBase64(i), frameIndex);
        if (pageError) throw pageError;
        return Buffer.from(b64, 'base64');
      },
      async updateConfig(patch) {
        const nextMeta = await page.evaluate((p) => window.__mutv.updateConfig(p), patch);
        if (pageError) throw pageError;
        return nextMeta;
      },
      async reload(configOverrides = null) {
        server.setConfig(buildEnginePayload(job, assets, server.assetUrls, {previewMode, previewMeta, configOverrides}));
        return await bootPage();
      },
      async close() {
        await browser.close();
        await server.close();
      },
    };
  } catch (err) {
    await browser?.close();
    await server.close();
    throw err;
  }
}
