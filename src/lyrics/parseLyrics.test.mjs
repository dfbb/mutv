import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseLyricsFile, parseLyricsText} from './parseLyrics.mjs';

test('LRC: next timestamp as end, 5s last line, empty text terminator, metadata ignored', () => {
  const lrc = [
    '[ti:Test Song]',
    '[ar:Artist]',
    '[00:01.00]First line',
    '[00:04.50]Second line',
    '[00:06.00]',
    '[00:10.00]Last line',
  ].join('\n');

  const lines = parseLyricsText(lrc, {offset: 0, durationSec: 20});
  assert.equal(lines.length, 3);
  assert.equal(lines[0].start, 1);
  assert.equal(lines[0].end, 4.5);
  assert.equal(lines[0].text, 'First line');
  assert.equal(lines[1].start, 4.5);
  assert.equal(lines[1].end, 6);
  assert.equal(lines[1].text, 'Second line');
  assert.equal(lines[2].start, 10);
  assert.equal(lines[2].end, 15);
  assert.equal(lines[2].text, 'Last line');
});

test('Enhanced LRC: parses <mm:ss.xx> word timings and strips tags from display text', () => {
  const lrc = [
    '[00:01.00]<00:01.00>Hello <00:01.50>world <00:02.25>today',
    '[00:04.00]Plain line',
  ].join('\n');

  const lines = parseLyricsText(lrc, {offset: 0, durationSec: 20});
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'Hello world today');
  assert.deepEqual(lines[0].words, [
    {start: 1.0, end: 1.5, text: 'Hello'},
    {start: 1.5, end: 2.25, text: 'world'},
    {start: 2.25, end: 4.0, text: 'today'},
  ]);
  assert.equal(lines[1].text, 'Plain line');
});

test('SRT fallback: parses cues when LRC yields no entries', () => {
  const srt = [
    '1',
    '00:00:01,250 --> 00:00:03,500',
    'Line one',
    'continued',
    '',
    '2',
    '00:00:05.000 --> 00:00:07.200',
    'Line two',
  ].join('\n');

  const lines = parseLyricsText(srt, {offset: 0, durationSec: 20});
  assert.equal(lines.length, 2);
  assert.deepEqual(
    lines.map((l) => ({start: l.start, end: l.end, text: l.text})),
    [
      {start: 1.25, end: 3.5, text: 'Line one continued'},
      {start: 5, end: 7.2, text: 'Line two'},
    ],
  );
});

test('JSON lyrics: accepts LyricLine[] absolute seconds and rejects invalid schema', () => {
  const json = JSON.stringify([
    {
      start: 2,
      end: 5,
      text: 'Exact words',
      words: [
        {start: 2, end: 3.2, text: 'Exact'},
        {start: 3.2, end: 5, text: 'words'},
      ],
    },
    {start: 6, end: 8, text: 'Auto line'},
  ]);

  const lines = parseLyricsText(json, {format: 'json', offset: 0, durationSec: 20});
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].words, [
    {start: 2, end: 3.2, text: 'Exact'},
    {start: 3.2, end: 5, text: 'words'},
  ]);
  assert.equal(lines[1].text, 'Auto line');
  assert.throws(() => parseLyricsText('{"lines":[]}', {format: 'json'}), /LyricLine\[\]/);
  assert.throws(() => parseLyricsText('[{bad', {format: 'json'}));
});

test('Auto-interpolation: CJK per grapheme, English/Arabic per word weighted by grapheme length', () => {
  const cjk = parseLyricsText('[00:00.00]你好世界\n[00:04.00]', {offset: 0, durationSec: 10});
  assert.deepEqual(cjk[0].words, [
    {start: 0, end: 1, text: '你'},
    {start: 1, end: 2, text: '好'},
    {start: 2, end: 3, text: '世'},
    {start: 3, end: 4, text: '界'},
  ]);

  // Combining accent e\u0301 is 1 grapheme cluster (so "cafe\u0301" has length 4, "hi" has length 2 -> 2:4 = 1/3 : 2/3)
  const combining = parseLyricsText(
    JSON.stringify([{start: 0, end: 6, text: 'hi cafe\u0301'}]),
    {format: 'json', offset: 0, durationSec: 10},
  );
  assert.deepEqual(combining[0].words, [
    {start: 0, end: 2, text: 'hi'},
    {start: 2, end: 6, text: 'cafe\u0301'},
  ]);

  // Arabic per word weighted by grapheme length: "مرحبا" (5) + "بك" (2) => 5/7 and 2/7 of 7s
  const arabic = parseLyricsText(
    JSON.stringify([{start: 0, end: 7, text: 'مرحبا بك'}]),
    {format: 'json', offset: 0, durationSec: 10},
  );
  assert.equal(arabic[0].words.length, 2);
  assert.equal(arabic[0].words[0].text, 'مرحبا');
  assert.ok(Math.abs(arabic[0].words[0].end - 5) < 1e-6);
  assert.equal(arabic[0].words[1].text, 'بك');
  assert.ok(Math.abs(arabic[0].words[1].end - 7) < 1e-6);

  // Hangul splits per grapheme cluster just like CJK.
  const hangul = parseLyricsText('[00:00.00]안녕하세요\n[00:05.00]', {offset: 0, durationSec: 10});
  assert.equal(hangul[0].words.length, 5);
  assert.equal(hangul[0].words[0].text, '안');
  assert.equal(hangul[0].words[4].text, '요');
});

test('Mixed word-level JSON preserves explicit words and interpolates omitted ones', () => {
  const json = JSON.stringify([
    {
      start: 0,
      end: 4,
      text: 'One two',
      words: [
        {start: 0, end: 3, text: 'One'},
        {start: 3, end: 4, text: 'two'},
      ],
    },
    {start: 4, end: 8, text: 'ab cd'},
  ]);
  const lines = parseLyricsText(json, {format: 'json', offset: 0, durationSec: 10});
  assert.deepEqual(lines[0].words, [
    {start: 0, end: 3, text: 'One'},
    {start: 3, end: 4, text: 'two'},
  ]);
  assert.deepEqual(lines[1].words, [
    {start: 4, end: 6, text: 'ab'},
    {start: 6, end: 8, text: 'cd'},
  ]);
});

test('Offset applied once after interpolation and out-of-range items clipped to [0, D)', () => {
  const json = JSON.stringify([
    {start: 0, end: 0.4, text: 'dropped early'},
    {start: 0, end: 2, text: '你我'}, // interpolated [0,1],[1,2] -> offset -0.5 => [-0.5,0.5],[0.5,1.5] -> clip [0,0.5],[0.5,1.5]
    {start: 4, end: 6, text: '他她'}, // offset -0.5 => [3.5,5.5], clipped to [3.5,5.0)
    {start: 6, end: 8, text: 'dropped late'},
  ]);
  const lines = parseLyricsText(json, {format: 'json', offset: -0.5, durationSec: 5});
  assert.equal(lines.length, 2);
  assert.equal(lines[0].start, 0);
  assert.equal(lines[0].end, 1.5);
  assert.deepEqual(lines[0].words, [
    {start: 0, end: 0.5, text: '你'},
    {start: 0.5, end: 1.5, text: '我'},
  ]);
  assert.equal(lines[1].start, 3.5);
  assert.equal(lines[1].end, 5);
  assert.deepEqual(lines[1].words, [
    {start: 3.5, end: 4.5, text: '他'},
    {start: 4.5, end: 5, text: '她'},
  ]);

  assert.deepEqual(parseLyricsText('   \n\n  ', {offset: -0.5, durationSec: 10}), []);
});

test('parseLyricsFile: --lyrics wins when both lyricsPath and lyricsJsonPath are given', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mutv-lyrics-'));
  try {
    const lrcPath = join(dir, 'a.lrc');
    const jsonPath = join(dir, 'b.json');
    writeFileSync(lrcPath, '[00:01.00]From LRC\n');
    writeFileSync(jsonPath, JSON.stringify([{start: 1, end: 3, text: 'From JSON'}]));
    const winner = parseLyricsFile({lyricsPath: lrcPath, lyricsJsonPath: jsonPath, offset: 0, durationSec: 10});
    assert.equal(winner[0].text, 'From LRC');
    const fromJson = parseLyricsFile({lyricsJsonPath: jsonPath, offset: 0, durationSec: 10});
    assert.equal(fromJson[0].text, 'From JSON');
    const none = parseLyricsFile({offset: 0, durationSec: 10});
    assert.deepEqual(none, []);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
