/**
 * pexelsBg.mjs — Deep Asset Provider module for Pexels photos and videos.
 * Hides API key loading, OpenRouter keyword generation, SQLite LRU candidate caching,
 * media filtering/download, structured attribution, and sidecar writing behind one narrow seam.
 */
import {join, dirname} from 'node:path';
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import Database from 'better-sqlite3';

const LOCALES = {en: 'en-US', zh_CN: 'zh-CN', zh_TW: 'zh-TW', kr: 'ko-KR', ja: 'ja-JP'};
const ASPECT_TOL = 1.25;
const ASPECT_TOL_RELAXED = 1.5;

function parseApiKeys(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(/^\s*([^=#\s]+)\s*=\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function langToLocale(lang) {
  return LOCALES[lang] || 'en-US';
}

function orientationOf(w, h) {
  return w > h ? 'landscape' : h > w ? 'portrait' : 'square';
}

function aspectOk(cw, ch, w, h, tol) {
  const r = cw / ch;
  const R = w / h;
  return Math.max(r, R) / Math.min(r, R) <= tol;
}

function meetsMinRes(cw, ch, w, h) {
  return cw >= w && ch >= h;
}

function pickPhotoCropUrl(originalUrl, w, h) {
  const sep = originalUrl.includes('?') ? '&' : '?';
  return `${originalUrl}${sep}auto=compress&cs=tinysrgb&w=${w}&h=${h}&fit=crop&dpr=1`;
}

function pickVideoFile(files, w, h) {
  const legal = (files || []).filter((f) =>
    Number.isFinite(f.width) && Number.isFinite(f.height) &&
    typeof f.link === 'string' && !f.link.includes('.m3u8') && /\.mp4($|\?)/.test(f.link));
  if (!legal.length) return null;
  const ge = legal.filter((f) => f.width >= w && f.height >= h)
    .sort((a, b) => a.width * a.height - b.width * b.height);
  if (ge.length) return ge[0];
  return legal.sort((a, b) => b.width * b.height - a.width * a.height)[0];
}

function pickLeastUsed(cands, counts, usedThisRun) {
  const avail = cands.filter((c) => !usedThisRun.has(c.id));
  if (!avail.length) return null;
  let best = null;
  let bestCount = Infinity;
  for (const c of avail) {
    const n = counts.get(c.id) ?? 0;
    if (n < bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}

function parseKeywords(text) {
  const seen = new Set();
  const out = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const kw = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim().toLowerCase();
    if (kw && !seen.has(kw)) {
      seen.add(kw);
      out.push(kw);
    }
  }
  return out.slice(0, 40);
}

function sanitizeTag(keyword) {
  const t = String(keyword).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return t || '_';
}

function photoCachePath(cacheDir, tag, photoId, w, h) {
  return join(cacheDir, 'pexels', 'photos', tag, `${photoId}-${w}x${h}-crop.jpg`);
}

function videoCachePath(cacheDir, tag, videoId, fileId, durationSec) {
  return join(cacheDir, 'pexels', 'videos', tag, `${videoId}-${fileId}-${durationSec}s.mp4`);
}

function probeVideoDuration(filePath, execImpl = spawnSync) {
  const r = execImpl('ffprobe', [
    '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', filePath,
  ], {encoding: 'utf-8'});
  if (!r || r.status !== 0 || r.error) return null;
  const val = Number.parseFloat(String(r.stdout ?? '').trim());
  return Number.isFinite(val) && val > 0 ? val : null;
}

function renderCreditsMd(credits) {
  const lines = ['Photos/Videos provided by Pexels (https://www.pexels.com)', ''];
  for (const c of credits) {
    lines.push(`- ${c.type === 'video' ? 'Video' : 'Photo'} by ${c.author} (${c.authorUrl}) — ${c.pexelsUrl}`);
  }
  return lines.join('\n') + '\n';
}

function buildAttribution(credits) {
  const authors = [...new Set(credits.map((c) => c.author).filter(Boolean))];
  return {provider: 'Pexels.com', authors};
}

function openCacheDb(cacheDir) {
  mkdirSync(cacheDir, {recursive: true});
  const db = new Database(join(cacheDir, 'usage.sqlite'));
  const cols = db.prepare('PRAGMA table_info(usage)').all();
  if (cols.length && !cols.some((c) => c.name === 'tag')) db.exec('DROP TABLE usage');
  db.exec(`CREATE TABLE IF NOT EXISTS usage (
      type TEXT NOT NULL, tag TEXT NOT NULL, id INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (type, tag, id));
    CREATE TABLE IF NOT EXISTS attribution (
      type TEXT NOT NULL, id INTEGER NOT NULL,
      author TEXT, author_url TEXT, pexels_url TEXT,
      PRIMARY KEY (type, id));
    CREATE TABLE IF NOT EXISTS candidate (
      type TEXT NOT NULL, tag TEXT NOT NULL, id INTEGER NOT NULL,
      url TEXT NOT NULL, file_id INTEGER, duration INTEGER,
      PRIMARY KEY (type, tag, id));`);
  const bump = db.prepare(
    'INSERT INTO usage(type,tag,id,count) VALUES(?,?,?,1) ON CONFLICT(type,tag,id) DO UPDATE SET count=count+1');
  const putAttr = db.prepare(
    'INSERT INTO attribution(type,id,author,author_url,pexels_url) VALUES(?,?,?,?,?) ' +
    'ON CONFLICT(type,id) DO UPDATE SET author=excluded.author,author_url=excluded.author_url,pexels_url=excluded.pexels_url');
  const getAttr = db.prepare('SELECT * FROM attribution WHERE type=? AND id=?');
  const putCand = db.prepare(
    'INSERT INTO candidate(type,tag,id,url,file_id,duration) VALUES(?,?,?,?,?,?) ' +
    'ON CONFLICT(type,tag,id) DO UPDATE SET url=excluded.url,file_id=excluded.file_id,duration=excluded.duration');
  const getCands = db.prepare('SELECT id,url,file_id AS fileId,duration FROM candidate WHERE type=? AND tag=?');
  return {
    getCounts(type, tag, ids) {
      const map = new Map(ids.map((i) => [i, 0]));
      if (ids.length) {
        const rows = db.prepare(
          `SELECT id,count FROM usage WHERE type=? AND tag=? AND id IN (${ids.map(() => '?').join(',')})`)
          .all(type, tag, ...ids);
        for (const r of rows) map.set(r.id, r.count);
      }
      return map;
    },
    bumpUsage(type, tag, id) { bump.run(type, tag, id); },
    putAttribution(c) { putAttr.run(c.type, c.id, c.author, c.authorUrl, c.pexelsUrl); },
    getAttribution(type, id) {
      const r = getAttr.get(type, id);
      return r ? {type: r.type, id: r.id, author: r.author, authorUrl: r.author_url, pexelsUrl: r.pexels_url} : null;
    },
    putCandidate(c) { putCand.run(c.type, c.tag, c.id, c.url, c.fileId ?? null, c.duration ?? null); },
    getCandidates(type, tag) { return getCands.all(type, tag); },
    close() { db.close(); },
  };
}

const KEYWORD_PROMPT = `You are a keyword generator for searching free stock videos on Pexels.
Your task is to read song lyrics and generate search keywords for finding visual
background videos suitable for a music video or lyric video.
Goal: Generate keywords that describe mood, scene, atmosphere, color, motion, and
visual style. The keywords should be useful for searching on Pexels.
Rules:
1. Do not summarize the lyrics.
2. Do not translate the lyrics line by line.
3. Do not generate abstract concepts that cannot be searched visually.
4. Prefer concrete visual keywords.
5. Use simple English keywords.
6. Each keyword should be 1 to 4 words.
7. Avoid names of people, brands, songs, artists, copyrighted characters, or specific places unless clearly needed.
8. Avoid violent, sexual, political, or unsafe keywords.
9. If the lyrics are sad, generate moody, lonely, rainy, night, slow-motion, cinematic keywords.
10. If the lyrics are romantic, generate warm, soft, sunset, couple, flowers, dreamy keywords.
11. If the lyrics are energetic, generate neon, city night, dancing, stage lights, motion, party keywords.
12. If the lyrics are nostalgic, generate vintage, film grain, old room, sunset road, memory, retro keywords.
13. If the lyrics mention nature, generate ocean, waves, forest, mountains, clouds, moon, stars, wind, rain keywords.
14. Include both general keywords and specific search phrases.
15. Output only keywords, one per line. No explanation.
Keyword categories to consider:
* mood: dreamy, lonely, romantic, emotional, peaceful, mysterious
* scene: ocean, beach, city night, forest, road, bedroom, cafe, train station
* weather: rain, fog, snow, wind, storm clouds, sunset, sunrise
* light: neon lights, bokeh lights, soft light, golden hour, moonlight, stage lights
* motion: slow motion, waves, dancing, walking alone, moving clouds, light trails
* texture: film grain, light leak, water reflection, rain window, abstract texture
* music video style: cinematic background, lyric video background, abstract background, visualizer background
Input lyrics:
{{LYRICS}}
Output:
Generate 20 to 40 Pexels search keywords.`;

async function generateKeywords({lyricsText, apiKey, fetchImpl}) {
  const resp = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({
      model: 'mistralai/mistral-nemo',
      messages: [{role: 'user', content: KEYWORD_PROMPT.replace('{{LYRICS}}', lyricsText)}],
    }),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    if (resp.status === 402) throw new Error(`OpenRouter 余额不足/欠费（HTTP 402）。请充值后重试。\n${body}`);
    if (resp.status === 429) throw new Error(`OpenRouter 速率限制（HTTP 429）。请稍后重试。\n${body}`);
    if (resp.status === 401) throw new Error(`OpenRouter 鉴权失败（HTTP 401）。检查 scripts/api.key。\n${body}`);
    throw new Error(`OpenRouter HTTP ${resp.status}\n${body}`);
  }
  const data = await resp.json();
  const kws = parseKeywords(data.choices?.[0]?.message?.content ?? '');
  if (!kws.length) throw new Error('OpenRouter 返回空关键词，无法继续。');
  return kws;
}

async function downloadToFile(url, dest, downloadImpl) {
  const buf = await downloadImpl(url);
  mkdirSync(dirname(dest), {recursive: true});
  writeFileSync(dest, buf);
}

async function defaultDownload(url) {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`下载失败 HTTP ${resp.status}: ${url}`);
  return Buffer.from(await resp.arrayBuffer());
}

function resolveKeys({apiKeys, keyFile}) {
  if (apiKeys) {
    if (!apiKeys.pexels || !apiKeys.openrouter) {
      throw new Error('scripts/api.key must define both pexels= and openrouter=.');
    }
    return apiKeys;
  }
  if (!keyFile || !existsSync(keyFile)) {
    throw new Error(`Missing scripts/api.key (${keyFile ?? 'unspecified'}). Configure pexels=... and openrouter=... keys.`);
  }
  const parsed = parseApiKeys(readFileSync(keyFile, 'utf-8'));
  if (!parsed.pexels || !parsed.openrouter) {
    throw new Error('scripts/api.key must define both pexels= and openrouter=.');
  }
  return parsed;
}

/**
 * Factory for the Pexels Asset Provider adapter.
 * External HTTP/SDK/probe ports are injectable for testing while cache DB and sidecar
 * writing stay encapsulated behind the single resolve() interface.
 */
export function createPexelsAssetProvider({
  apiKeys = null,
  keyFile = null,
  cacheDir,
  limits = {},
  pexelsClient = null,
  fetchImpl = fetch,
  downloadImpl = defaultDownload,
  probeDurationImpl = probeVideoDuration,
} = {}) {
  return {
    async resolve({kind, lyricsText, lang = 'en', durationSec, width, height, intvl = 5}) {
      const keys = resolveKeys({apiKeys, keyFile});
      const locale = langToLocale(lang);
      const {maxPagesPerKeyword = 3, maxAttemptsPerSlot = 8} = limits;
      const slots = kind === 'image' ? Math.ceil(durationSec / intvl) : Infinity;
      const requestBudget = limits.requestBudget ??
        Math.min(150, (kind === 'image' ? Math.ceil(durationSec / intvl) : Math.ceil(durationSec / 15)) * 4);

      const keywords = await generateKeywords({lyricsText, apiKey: keys.openrouter, fetchImpl});
      console.log(`Pexels 关键词（${keywords.length}）：${keywords.slice(0, 8).join(', ')}…`);

      let client = pexelsClient;
      if (!client) {
        const {createClient} = await import('pexels');
        client = createClient(keys.pexels);
      }

      const orientation = orientationOf(width, height);
      const type = kind === 'image' ? 'photo' : 'video';
      const db = openCacheDb(cacheDir);
      const usedThisRun = new Set();
      const credits = [];
      let requests = 0;
      let kwIdx = 0;
      const kwPage = new Map();

      async function searchPage(kw) {
        if (requests >= requestBudget) return [];
        const page = kwPage.get(kw) ?? 1;
        if (page > maxPagesPerKeyword) return [];
        kwPage.set(kw, page + 1);
        requests++;
        let res;
        try {
          res = kind === 'image'
            ? await client.photos.search({query: kw, orientation, locale, per_page: 15, page, size: 'large'})
            : await client.videos.search({query: kw, orientation, locale, per_page: 10, page});
        } catch (e) {
          const msg = String(e?.message || e);
          if (/429|Too Many Requests/i.test(msg)) throw new Error(`Pexels 次数限制（疑似 429）。请稍后再试。\n${msg}`);
          if (/401|Unauthorized/i.test(msg)) throw new Error(`Pexels 鉴权失败。检查 scripts/api.key 的 pexels key。\n${msg}`);
          console.warn(`  搜索失败（跳过 "${kw}" p${page}）：${msg}`);
          return [];
        }
        if (res?.error) {
          console.warn(`  搜索返回 error（跳过 "${kw}"）：${res.error}`);
          return [];
        }
        const items = kind === 'image' ? (res.photos || []) : (res.videos || []);
        const filt = (tol) => items.filter((it) => aspectOk(it.width, it.height, width, height, tol))
          .filter((it) => kind === 'video' || meetsMinRes(it.width, it.height, width, height));
        let cands = filt(ASPECT_TOL);
        if (!cands.length) cands = filt(ASPECT_TOL_RELAXED);
        return cands;
      }

      async function searchAndIndex(kw, tag) {
        const items = await searchPage(kw);
        if (!items.length) return false;
        const known = new Set(db.getCandidates(type, tag).map((c) => c.id));
        let added = 0;
        for (const it of items) {
          if (kind === 'image') {
            if (!known.has(it.id)) added++;
            db.putCandidate({type: 'photo', tag, id: it.id, url: it.src.original, fileId: null, duration: null});
            db.putAttribution({type: 'photo', id: it.id, author: it.photographer, authorUrl: it.photographer_url, pexelsUrl: it.url});
          } else {
            const file = pickVideoFile(it.video_files, width, height);
            if (!file) continue;
            if (!known.has(it.id)) added++;
            db.putCandidate({type: 'video', tag, id: it.id, url: file.link, fileId: file.id, duration: Math.max(1, Math.round(it.duration || 0))});
            db.putAttribution({type: 'video', id: it.id, author: it.user?.name, authorUrl: it.user?.url, pexelsUrl: it.url});
          }
        }
        return added > 0;
      }

      async function ensureDownloaded(tag, cand) {
        try {
          if (kind === 'image') {
            const dest = photoCachePath(cacheDir, tag, cand.id, width, height);
            if (!existsSync(dest)) await downloadToFile(pickPhotoCropUrl(cand.url, width, height), dest, downloadImpl);
            return {cachePath: dest, id: cand.id};
          }
          const dur = Math.max(1, Math.round(cand.duration || 0));
          const dest = videoCachePath(cacheDir, tag, cand.id, cand.fileId, dur);
          if (!existsSync(dest)) await downloadToFile(cand.url, dest, downloadImpl);
          return {cachePath: dest, id: cand.id, duration: dur};
        } catch (e) {
          console.warn(`  下载失败（跳过 #${cand.id}）：${e.message}`);
          return null;
        }
      }

      async function serveFromIndex(tag) {
        while (true) {
          const pool = db.getCandidates(type, tag).filter((c) => !usedThisRun.has(c.id));
          if (!pool.length) return null;
          const counts = db.getCounts(type, tag, pool.map((c) => c.id));
          const pick = pickLeastUsed(pool, counts, usedThisRun);
          if (!pick) return null;
          const got = await ensureDownloaded(tag, pick);
          if (got) {
            db.bumpUsage(type, tag, pick.id);
            usedThisRun.add(pick.id);
            credits.push(db.getAttribution(type, pick.id) || {type, id: pick.id, author: '', authorUrl: '', pexelsUrl: ''});
            return got;
          }
          usedThisRun.add(pick.id);
        }
      }

      async function acquireOne() {
        for (let attempt = 0; attempt < maxAttemptsPerSlot; attempt++) {
          const kw = keywords[kwIdx % keywords.length];
          kwIdx++;
          const tag = sanitizeTag(kw);

          let got = await serveFromIndex(tag);
          if (got) return got;

          if (await searchAndIndex(kw, tag)) {
            got = await serveFromIndex(tag);
            if (got) return got;
          }
        }
        return null;
      }

      const writeCredits = (outputPath) => {
        const sidecarPath = `${outputPath}.credits.md`;
        writeFileSync(sidecarPath, renderCreditsMd(credits), 'utf-8');
        return sidecarPath;
      };

      try {
        if (kind === 'image') {
          const imagePaths = [];
          for (let i = 0; i < slots; i++) {
            const got = await acquireOne();
            if (!got) break;
            imagePaths.push(got.cachePath);
            console.log(`  [${i + 1}/${slots}] photo #${got.id}`);
          }
          if (!imagePaths.length) throw new Error('Pexels 一张图都没拿到（检查网络/关键词/key）。');
          return {
            kind: 'image',
            imagePaths,
            credits,
            attribution: buildAttribution(credits),
            writeCredits,
          };
        }

        const clips = [];
        let total = 0;
        while (total < durationSec) {
          const got = await acquireOne();
          if (!got) break;
          const realDur = probeDurationImpl(got.cachePath) ?? got.duration ?? 1;
          const dur = realDur > 0 ? realDur : 1;
          clips.push({...got, duration: dur});
          total += dur;
          console.log(`  clip #${got.id} ${dur.toFixed(1)}s（累计 ${total.toFixed(1)}/${durationSec}s）`);
        }
        if (!clips.length) throw new Error('Pexels 一段视频都没拿到（检查网络/关键词/key）。');
        const videoClips = [];
        let t = 0;
        for (let i = 0; t < durationSec; i++) {
          const c = clips[i % clips.length];
          videoClips.push(c.cachePath);
          t += c.duration;
        }
        return {
          kind: 'video',
          videoClips,
          credits,
          attribution: buildAttribution(credits),
          writeCredits,
        };
      } finally {
        db.close();
      }
    },
  };
}
