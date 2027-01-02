/**
 * assetServer.mjs — Shared 127.0.0.1 HTTP server for Vite bundle, config JSON,
 * and allowlisted local media/font assets (supports HTTP Range for preview seeking).
 */
import http from 'node:http';
import {createReadStream, existsSync, statSync} from 'node:fs';
import {extname, join, resolve, sep} from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
};

function mimeFor(filePath) {
  return MIME_TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
}

function sendFileWithRange(req, res, filePath) {
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    res.writeHead(404).end('Not found');
    return;
  }
  if (!stat.isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  const contentType = mimeFor(filePath);
  const total = stat.size;
  const range = req.headers.range;

  if (range) {
    const match = String(range).match(/^bytes=(\d*)-(\d*)$/);
    if (!match) {
      res.writeHead(416, {'Content-Range': `bytes */${total}`}).end();
      return;
    }
    const start = match[1] ? Number.parseInt(match[1], 10) : 0;
    const end = match[2] ? Number.parseInt(match[2], 10) : total - 1;
    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
      res.writeHead(416, {'Content-Range': `bytes */${total}`}).end();
      return;
    }
    const clampedEnd = Math.min(end, total - 1);
    res.writeHead(206, {
      'Content-Type': contentType,
      'Content-Length': clampedEnd - start + 1,
      'Content-Range': `bytes ${start}-${clampedEnd}/${total}`,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
    });
    createReadStream(filePath, {start, end: clampedEnd}).pipe(res);
    return;
  }

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': total,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  });
  createReadStream(filePath).pipe(res);
}

export async function startAssetServer({distDir, allowlist = [], config = null}) {
  const rootDir = resolve(distDir);
  const allowedFiles = new Map();
  const assetUrls = {};

  for (const entry of allowlist) {
    const absPath = resolve(entry.path);
    allowedFiles.set(entry.id, absPath);
    assetUrls[entry.id] = `/__mutv/asset/${encodeURIComponent(entry.id)}`;
  }

  let currentConfig = config;
  const configBody = () => JSON.stringify(currentConfig ?? {});

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const pathname = decodeURIComponent(rawUrl.split('?')[0]);

    if (pathname === '/__mutv/config.json') {
      const body = configBody();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
      });
      res.end(body);
      return;
    }

    if (pathname.startsWith('/__mutv/asset/')) {
      const id = pathname.slice('/__mutv/asset/'.length);
      const target = allowedFiles.get(id);
      if (!target || !existsSync(target)) {
        res.writeHead(404).end('Asset not found');
        return;
      }
      sendFileWithRange(req, res, target);
      return;
    }

    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = resolve(join(rootDir, rel));
    if (candidate !== rootDir && !candidate.startsWith(rootDir + sep)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    sendFileWithRange(req, res, candidate);
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(0, '127.0.0.1', resolvePromise);
  });

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const url = `http://127.0.0.1:${port}`;

  return {
    url,
    port,
    assetUrls,
    setConfig(nextConfig) {
      currentConfig = nextConfig;
    },
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolvePromise, rejectPromise) => {
        server.close((err) => (err ? rejectPromise(err) : resolvePromise()));
      });
    },
  };
}
