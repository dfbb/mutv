/**
 * parseLyrics.mjs — Pure-Node lyrics parser and timing normalizer.
 */
import {readFileSync} from 'node:fs';
import {CJK_SCRIPT_RE, splitGraphemes} from '../langDetect.mjs';

const LRC_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const ENHANCED_TAG_RE = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;
const SRT_RANGE_RE = /^(\d{2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{2}):(\d{2}):(\d{2})[,.](\d{1,3})/;
const LAST_LINE_DURATION_SEC = 5;

function tokenizeLine(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const spaceTokens = trimmed.split(/\s+/);
  if (!CJK_SCRIPT_RE.test(trimmed)) return spaceTokens;

  const tokens = [];
  for (const chunk of spaceTokens) {
    let buffer = '';
    for (const g of splitGraphemes(chunk)) {
      if (CJK_SCRIPT_RE.test(g)) {
        if (buffer) {
          tokens.push(buffer);
          buffer = '';
        }
        tokens.push(g);
      } else {
        buffer += g;
      }
    }
    if (buffer) tokens.push(buffer);
  }
  return tokens;
}

function interpolateWords(line) {
  if (Array.isArray(line.words) && line.words.length > 0) return line.words;
  const tokens = tokenizeLine(line.text);
  if (tokens.length === 0 || line.end <= line.start) return [];
  const weights = tokens.map((tok) => Math.max(1, splitGraphemes(tok).length));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const span = line.end - line.start;
  let cursor = line.start;
  return tokens.map((text, idx) => {
    const start = cursor;
    const end = idx === tokens.length - 1 ? line.end : cursor + (weights[idx] / totalWeight) * span;
    cursor = end;
    return {start, end, text};
  });
}

function applyOffsetAndClip(rawLines, offset, durationSec) {
  const hasBound = Number.isFinite(durationSec) && durationSec > 0;
  const out = [];
  for (const rawLine of rawLines) {
    const interpolatedWords = interpolateWords(rawLine);
    const shiftedStart = rawLine.start + offset;
    const shiftedEnd = rawLine.end + offset;
    const lineStart = Math.max(0, shiftedStart);
    const lineEnd = hasBound ? Math.min(durationSec, shiftedEnd) : shiftedEnd;
    if (lineEnd <= lineStart) continue;

    const words = [];
    for (const w of interpolatedWords) {
      const ws = Math.max(lineStart, w.start + offset);
      const we = Math.min(lineEnd, w.end + offset);
      if (we > ws) {
        words.push({start: ws, end: we, text: w.text});
      }
    }
    out.push({start: lineStart, end: lineEnd, text: rawLine.text, words});
  }
  return out;
}

function parseMinSecFrac(minStr, secStr, fracStr) {
  const min = Number(minStr);
  const sec = Number(secStr);
  const frac = fracStr ? Number(fracStr) / Math.pow(10, fracStr.length) : 0;
  return min * 60 + sec + frac;
}

function parseHmsFrac(h, m, s, fracStr) {
  const frac = fracStr ? Number(fracStr) / Math.pow(10, fracStr.length) : 0;
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + frac;
}

function parseEnhancedLrcLine(rawText, lineStart, lineEnd) {
  ENHANCED_TAG_RE.lastIndex = 0;
  const matches = [];
  let match;
  while ((match = ENHANCED_TAG_RE.exec(rawText)) !== null) {
    matches.push({
      index: match.index,
      endIndex: ENHANCED_TAG_RE.lastIndex,
      time: parseMinSecFrac(match[1], match[2], match[3]),
    });
  }
  if (matches.length === 0) {
    return {text: rawText.trim(), words: undefined};
  }

  const displayText = rawText.replace(ENHANCED_TAG_RE, '').replace(/\s+/g, ' ').trim();
  const segments = [];
  const leadText = rawText.slice(0, matches[0].index).trim();
  if (leadText) {
    segments.push({start: lineStart, text: leadText});
  }
  for (let i = 0; i < matches.length; i++) {
    const startIdx = matches[i].endIndex;
    const endIdx = i + 1 < matches.length ? matches[i + 1].index : rawText.length;
    const segText = rawText.slice(startIdx, endIdx).trim();
    if (segText) {
      segments.push({start: matches[i].time, text: segText});
    }
  }

  const words = [];
  for (let i = 0; i < segments.length; i++) {
    const cur = segments[i];
    const end = i + 1 < segments.length ? segments[i + 1].start : lineEnd;
    if (end > cur.start) {
      words.push({start: cur.start, end, text: cur.text});
    }
  }
  return {text: displayText, words: words.length > 0 ? words : undefined};
}

function parseLrc(raw) {
  const entries = [];
  for (const rawLine of String(raw ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    LRC_TAG_RE.lastIndex = 0;
    const tags = [];
    let match;
    let lastEnd = 0;
    while ((match = LRC_TAG_RE.exec(line)) !== null) {
      if (match.index !== lastEnd) break;
      tags.push(parseMinSecFrac(match[1], match[2], match[3]));
      lastEnd = LRC_TAG_RE.lastIndex;
    }
    if (tags.length === 0) continue;
    const rawText = line.slice(lastEnd).trim();
    for (const start of tags) {
      entries.push({start, rawText});
    }
  }
  entries.sort((a, b) => a.start - b.start);

  const lines = [];
  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i];
    if (!cur.rawText) continue;
    const nextStart = i + 1 < entries.length ? entries[i + 1].start : cur.start + LAST_LINE_DURATION_SEC;
    if (nextStart <= cur.start) continue;
    const parsed = parseEnhancedLrcLine(cur.rawText, cur.start, nextStart);
    if (!parsed.text) continue;
    lines.push({
      start: cur.start,
      end: nextStart,
      text: parsed.text,
      ...(parsed.words ? {words: parsed.words} : {}),
    });
  }
  return lines;
}

function parseSrt(raw) {
  const blocks = String(raw ?? '').trim().split(/\r?\n\s*\r?\n/);
  const lines = [];
  for (const block of blocks) {
    const rows = block.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    const rangeIdx = rows.findIndex((r) => SRT_RANGE_RE.test(r));
    if (rangeIdx < 0) continue;
    const m = rows[rangeIdx].match(SRT_RANGE_RE);
    if (!m) continue;
    const start = parseHmsFrac(m[1], m[2], m[3], m[4]);
    const end = parseHmsFrac(m[5], m[6], m[7], m[8]);
    if (end <= start) continue;
    const text = rows.slice(rangeIdx + 1).join(' ').trim();
    if (!text) continue;
    lines.push({start, end, text});
  }
  return lines;
}

function parseJsonLyrics(raw) {
  const data = JSON.parse(String(raw ?? ''));
  if (!Array.isArray(data)) {
    throw new Error('Invalid --lyrics-json: expected top-level LyricLine[] array.');
  }
  return data.map((item, i) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid --lyrics-json item at index ${i}: expected object.`);
    }
    const {start, end, text, words} = item;
    if (!Number.isFinite(start) || !Number.isFinite(end) || typeof text !== 'string') {
      throw new Error(`Invalid --lyrics-json item at index ${i}: requires finite start, end, and string text.`);
    }
    const line = {start, end, text: text.trim()};
    if (words !== undefined) {
      if (!Array.isArray(words)) {
        throw new Error(`Invalid --lyrics-json item at index ${i}: words must be an array.`);
      }
      line.words = words.map((w, j) => {
        if (!w || !Number.isFinite(w.start) || !Number.isFinite(w.end) || typeof w.text !== 'string') {
          throw new Error(`Invalid --lyrics-json word at line ${i}, index ${j}.`);
        }
        return {start: w.start, end: w.end, text: w.text};
      });
    }
    return line;
  });
}

/**
 * Parse LRC/SRT/JSON lyrics text into normalized LyricLine[].
 */
export function parseLyricsText(text, options = {}) {
  const {format, offset = 0, durationSec} = options;
  const rawLines = format === 'json'
    ? parseJsonLyrics(text)
    : (() => {
        const lrc = parseLrc(text);
        return lrc.length > 0 ? lrc : parseSrt(text);
      })();
  return applyOffsetAndClip(rawLines, offset, durationSec);
}

/**
 * Load and normalize lyrics from disk. --lyrics (lyricsPath) wins if both are supplied.
 */
export function parseLyricsFile({lyricsPath, lyricsJsonPath, offset = 0, durationSec, readFile = (p) => readFileSync(p, 'utf-8')} = {}) {
  if (lyricsPath) {
    return parseLyricsText(readFile(lyricsPath), {format: 'auto', offset, durationSec});
  }
  if (lyricsJsonPath) {
    return parseLyricsText(readFile(lyricsJsonPath), {format: 'json', offset, durationSec});
  }
  return [];
}
