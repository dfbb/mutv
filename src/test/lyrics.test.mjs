import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import * as THREE from 'three';
import {LYRIC_STYLES} from '../catalog.mjs';
import {
  bakeTextSurface,
  computeSafeArea,
  detectTextDirection,
  resolveFontFamily,
  resolveTextColors,
  wrapTextLines,
} from '../engine/lyrics/textCanvas.ts';
import {
  createAttributionOverlay,
  formatAttributionText,
  isAttributionVisible,
} from '../engine/attribution.ts';
import {lyricStyles} from '../engine/registries/lyricStyles.ts';

test('resolveTextColors prefers CLI textStyle colors over theme palette', () => {
  const palette = {fill: '#f5fbff', stroke: '#0b1026', accents: ['#00f0ff']};
  assert.deepEqual(
    resolveTextColors({fontFamily: '', fontScale: 1}, palette),
    {fgColor: '#f5fbff', bgColor: '#0b1026'},
  );
  assert.deepEqual(
    resolveTextColors({fontFamily: '', fontScale: 1, fgColor: '#112233', bgColor: '#445566'}, palette),
    {fgColor: '#112233', bgColor: '#445566'},
  );
});

test('detectTextDirection and resolveFontFamily handle Arabic RTL, CJK, and explicit font', () => {
  assert.equal(detectTextDirection('مرحبا بالعالم'), 'rtl');
  assert.equal(detectTextDirection('Hello world'), 'ltr');
  assert.equal(detectTextDirection('你好世界'), 'ltr');

  assert.match(resolveFontFamily({fontFamily: '', fontScale: 1}, 'مرحبا'), /Arabic/i);
  assert.match(resolveFontFamily({fontFamily: '', fontScale: 1}, 'こんにちは'), /JP/i);
  assert.match(resolveFontFamily({fontFamily: 'MyCustomFont', fontScale: 1}, 'مرحبا'), /^"MyCustomFont"/);
});

test('computeSafeArea scales by min(width, height) for landscape and portrait', () => {
  const land = computeSafeArea(1080, 720);
  const port = computeSafeArea(720, 1280);
  assert.equal(land.baseUnit, 720);
  assert.equal(port.baseUnit, 720);
  assert.ok(land.safeWidth < 1080 && land.safeWidth > 700);
  assert.ok(port.safeWidth < 720 && port.safeWidth > 500);
  assert.equal(land.baseFontPx, port.baseFontPx);
});

test('wrapTextLines wraps CJK by grapheme and English/Arabic by word', () => {
  const charMeasure = (s) => [...s].length * 10;

  assert.deepEqual(wrapTextLines('你好世界测试', 30, charMeasure), ['你好世', '界测试']);
  assert.deepEqual(wrapTextLines('one two three four', 90, charMeasure), ['one two', 'three', 'four']);
  assert.deepEqual(wrapTextLines('مرحبا بالعالم الجميل', 130, charMeasure), ['مرحبا بالعالم', 'الجميل']);
  assert.deepEqual(wrapTextLines('superlongword', 50, charMeasure), ['super', 'longw', 'ord']);
});

test('bakeTextSurface.progressAtTime weights karaoke progress by measured pixel widths', async () => {
  await withFakeCanvas(async () => {
    // Override measureText on created canvases to simulate proportional glyphs: 'i'=4px, 'W'=20px, ' '=6px.
    const origCreate = globalThis.document.createElement;
    globalThis.document.createElement = (tag) => {
      const c = origCreate(tag);
      const ctx = c.getContext();
      ctx.measureText = (s) => {
        let w = 0;
        for (const ch of String(s)) w += ch === 'i' ? 4 : ch === 'W' ? 20 : ch === ' ' ? 6 : 10;
        return {width: w};
      };
      return c;
    };
    const surface = bakeTextSurface({
      text: 'ii WW',
      width: 1080,
      height: 720,
      textStyle: {fontFamily: '', fontScale: 1},
      palette: {fill: '#ffffff', stroke: '#000000', accents: ['#00f0ff']},
      lineStart: 2,
      lineEnd: 6,
      words: [
        {start: 2, end: 4, text: 'ii'},
        {start: 4, end: 6, text: 'WW'},
      ],
    });
    assert.equal(surface.progressAtTime(1.5), 0);
    assert.equal(surface.progressAtTime(6.0), 1);
    // 'ii' (8px + 3px half-space = 11px) vs 'WW' (40px) => total 51px, NOT 50% grapheme split!
    const atBoundary = surface.progressAtTime(4.0);
    assert.ok(Math.abs(atBoundary - 11 / 51) < 1e-6, `expected pixel-weighted 11/51, got ${atBoundary}`);
    const midSecond = surface.progressAtTime(5.0);
    assert.ok(Math.abs(midSecond - (11 + 20) / 51) < 1e-6, `expected (11+20)/51, got ${midSecond}`);
    surface.dispose();
  });
});

function withFakeCanvas(fn) {
  const prevDoc = globalThis.document;
  const canvases = [];
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      const calls = [];
      const ctx = {
        font: '',
        direction: 'ltr',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineJoin: 'miter',
        lineCap: 'butt',
        miterLimit: 10,
        globalAlpha: 1,
        shadowColor: '',
        shadowBlur: 0,
        measureText(s) {
          const pxMatch = /(\d+(?:\.\d+)?)px/.exec(this.font);
          const size = pxMatch ? Number(pxMatch[1]) : 16;
          return {width: [...String(s)].length * size * 0.6};
        },
        setTransform() {},
        clearRect() {},
        save() {},
        restore() {},
        beginPath() {},
        rect() {},
        clip() {},
        roundRect() {},
        fill() {},
        stroke() {},
        fillRect(...args) { calls.push({op: 'fillRect', fillStyle: this.fillStyle, font: this.font, args}); },
        fillText(text) { calls.push({op: 'fillText', text, fillStyle: this.fillStyle, font: this.font, direction: this.direction}); },
        strokeText(text) { calls.push({op: 'strokeText', text, strokeStyle: this.strokeStyle, font: this.font, direction: this.direction}); },
      };
      const canvas = {width: 0, height: 0, calls, getContext: () => ctx};
      canvases.push(canvas);
      return canvas;
    },
  };
  return Promise.resolve()
    .then(() => fn(canvases))
    .finally(() => {
      globalThis.document = prevDoc;
    });
}

function makeTestCtx(overrides = {}) {
  const fps = 24;
  const durationSec = 4;
  const frameCount = fps * durationSec;
  const frames = Array.from({length: frameCount}, (_, i) => ({
    bass: 1 + 0.3 * Math.sin(i * 0.3),
    mid: 1,
    treb: 1,
    energy: 1 + 0.2 * Math.cos(i * 0.2),
    beat: i % 12 === 0 ? 0.9 : 0.1,
    spectrum: Array.from({length: 16}, () => 0.5),
  }));
  return {
    width: 1080,
    height: 720,
    fps,
    durationSec,
    frameCount,
    group: new THREE.Group(),
    palette: {fill: '#f5fbff', stroke: '#0b1026', accents: ['#00f0ff', '#ff2bd6', '#7b61ff']},
    lyrics: [
      {
        start: 0.2,
        end: 1.8,
        text: 'Hello lyric one',
        words: [
          {start: 0.2, end: 0.7, text: 'Hello'},
          {start: 0.7, end: 1.2, text: 'lyric'},
          {start: 1.2, end: 1.8, text: 'one'},
        ],
      },
      {
        start: 2.0,
        end: 3.6,
        text: 'مرحبا بالعالم',
        words: [
          {start: 2.0, end: 2.8, text: 'مرحبا'},
          {start: 2.8, end: 3.6, text: 'بالعالم'},
        ],
      },
    ],
    title: 'My Title',
    subtitle: 'My Subtitle',
    credit: 'My Credit',
    textStyle: {fontFamily: 'TestFont', fontScale: 1.25, fgColor: '#abcdef', bgColor: '#123456'},
    analysis: {
      sampleRate: 22050,
      totalSamples: 22050 * durationSec,
      durationSec,
      fps,
      frameCount,
      frames,
    },
    beatReactive: true,
    transparentBackdrop: false,
    seed: 12345,
    ...overrides,
  };
}

function collectDisposables(root) {
  const set = new Set();
  root.traverse((obj) => {
    if (obj.geometry) set.add(obj.geometry);
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        set.add(m);
        if (m.map) set.add(m.map);
      }
    }
  });
  return [...set];
}

function snapshotGroup(group) {
  const snap = [];
  group.traverse((obj) => {
    snap.push(obj.visible
      ? {
          name: obj.name,
          visible: true,
          pos: obj.position.toArray(),
          rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z],
          scale: obj.scale.toArray(),
          opacity: obj.material?.opacity ?? null,
        }
      : {name: obj.name, visible: false});
  });
  return snap;
}

test('isAttributionVisible, formatAttributionText, and createAttributionOverlay own structured credits', async () => {
  assert.equal(isAttributionVisible(2.95, 4), false);
  assert.equal(isAttributionVisible(3.0, 4), true);
  assert.equal(isAttributionVisible(3.99, 4), true);
  assert.equal(isAttributionVisible(4.0, 4), false);
  assert.equal(isAttributionVisible(0, 0.5), true);
  assert.equal(isAttributionVisible(0.5, 0.5), false);

  const measure10 = (s) => s.length * 10;
  assert.equal(
    formatAttributionText({provider: 'Pexels.com', authors: ['Alice', 'Alice', 'Bob']}, 500, measure10),
    'Backgrounds: Pexels.com — Alice, Bob',
  );
  assert.equal(
    formatAttributionText({provider: 'Pexels.com', authors: ['Alice', 'Bob', 'Charlie']}, 360, measure10),
    'Backgrounds: Pexels.com — Alice ...',
  );
  assert.equal(
    formatAttributionText({provider: 'Pexels.com', authors: ['VeryLongAuthorName']}, 240, measure10),
    'Backgrounds: Pexels.com',
  );

  await withFakeCanvas(async (canvases) => {
    const overlay = createAttributionOverlay({provider: 'Pexels.com', authors: ['Alice']}, 1080, 720);
    const attrCalls = canvases.flatMap((c) => c.calls).filter((c) => c.op === 'fillText' && String(c.text).includes('Pexels.com'));
    assert.ok(attrCalls.length >= 1);
    assert.equal(overlay.mesh.visible, false);
    overlay.update(2.95, 4);
    assert.equal(overlay.mesh.visible, false);
    overlay.update(3.0, 4);
    assert.equal(overlay.mesh.visible, true);
    overlay.dispose();
  });
});

test('lyricStyles registry matches catalog 1:1 with zero Math.random or hardcoded style colors', () => {
  assert.deepEqual(Object.keys(lyricStyles).sort(), [...LYRIC_STYLES].sort());

  const lyricsDir = join(import.meta.dirname, '..', 'engine', 'lyrics');
  const stylesDir = join(lyricsDir, 'styles');
  const checkFiles = [
    join(import.meta.dirname, '..', 'engine', 'registries', 'lyricStyles.ts'),
    ...readdirSync(lyricsDir).filter((f) => f.endsWith('.ts')).map((f) => join(lyricsDir, f)),
    ...readdirSync(stylesDir).filter((f) => f.endsWith('.ts')).map((f) => join(stylesDir, f)),
  ];
  for (const file of checkFiles) {
    const src = readFileSync(file, 'utf-8');
    assert.equal(/Math\.random\s*\(/.test(src), false, `Math.random found in ${file}`);
  }
  for (const f of readdirSync(stylesDir).filter((x) => x.endsWith('.ts'))) {
    const src = readFileSync(join(stylesDir, f), 'utf-8');
    assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(src), false, `Hardcoded color found in styles/${f}`);
  }
});

test('all 8 Lyric Stage styles honor TextStyle, RTL, determinism, and dispose()', async () => {
  for (const styleName of LYRIC_STYLES) {
    await withFakeCanvas(async (canvases) => {
      const ctx = makeTestCtx();
      const layer = lyricStyles[styleName]();
      await layer.init(ctx);

      assert.ok(ctx.group.children.length > 0, `${styleName}: mounted into ctx.group`);

      // Arabic line rendered with ctx.direction === 'rtl'
      const arabicDraws = canvases.flatMap((c) => c.calls).filter((c) => c.op === 'fillText' && String(c.text).includes('مرحبا'));
      assert.ok(arabicDraws.some((d) => d.direction === 'rtl'), `${styleName}: Arabic drawn with RTL direction`);

      // Determinism across out-of-order seek.
      layer.renderAt(20);
      const firstSnap = snapshotGroup(ctx.group);
      layer.renderAt(85);
      layer.renderAt(20);
      const secondSnap = snapshotGroup(ctx.group);
      assert.deepEqual(secondSnap, firstSnap, `${styleName}: deterministic on out-of-order renderAt`);

      // Full dispose() frees every geometry/material/texture and empties groups.
      const disposables = collectDisposables(ctx.group);
      assert.ok(disposables.length > 0, `${styleName}: created disposable resources`);
      const counts = disposables.map((d) => {
        let n = 0;
        const orig = d.dispose.bind(d);
        d.dispose = () => { n++; orig(); };
        return () => n;
      });
      layer.dispose();
      layer.dispose(); // idempotent
      assert.equal(ctx.group.children.length, 0, `${styleName}: ctx.group emptied`);
      for (let i = 0; i < counts.length; i++) {
        assert.ok(counts[i]() >= 1, `${styleName}: resource ${i} disposed`);
      }
    });
  }
});
