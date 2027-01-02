import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {PROCEDURAL_BACKDROPS, VISUALIZERS, THEMES} from '../catalog.mjs';
import {proceduralBackdrops} from '../engine/registries/proceduralBackdrops.ts';
import {visualizers} from '../engine/registries/visualizers.ts';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const SEED = 0x51a7c3e9;

function makeSpectrum(frameIndex, amplitude = 1) {
  return Array.from({length: 64}, (_, bin) => {
    const wave = 0.5 + 0.5 * Math.sin(frameIndex * 0.37 + bin * 0.23);
    return Math.min(1, wave * amplitude);
  });
}

function makeAnalysis({frameCount = 48, fps = 24, neutral = false, silent = false} = {}) {
  const frames = Array.from({length: frameCount}, (_, i) => {
    const beatPulse = i % 8 === 0 ? 0.95 : 0.15 * Math.abs(Math.sin(i * 0.4));
    const spectrum = silent ? new Array(64).fill(0) : makeSpectrum(i, 0.35 + 0.65 * Math.abs(Math.sin(i * 0.29)));
    return {
      bass: neutral ? 1 : 0.8 + beatPulse * 1.4,
      mid: neutral ? 1 : 0.85 + 0.6 * Math.abs(Math.cos(i * 0.21)),
      treb: neutral ? 1 : 0.9 + 0.7 * Math.abs(Math.sin(i * 0.53)),
      energy: neutral ? 1 : 0.85 + beatPulse * 0.9,
      beat: neutral ? 0 : beatPulse,
      spectrum,
    };
  });
  return {
    sampleRate: 44100,
    totalSamples: Math.ceil((frameCount / fps) * 44100),
    durationSec: frameCount / fps,
    fps,
    frameCount,
    frames,
  };
}

function makeCtx({width = 1080, height = 720, palette = THEMES.neon.palette, analysis = makeAnalysis(), beatReactive = true} = {}) {
  return {
    width,
    height,
    fps: 24,
    durationSec: analysis.durationSec,
    frameCount: analysis.frameCount,
    group: new THREE.Group(),
    palette,
    analysis,
    beatReactive,
    transparentBackdrop: false,
    seed: SEED,
  };
}

function collectDisposables(group) {
  const disposables = new Set();
  group.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      disposables.add(obj.geometry);
    }
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (typeof mat.dispose === 'function') disposables.add(mat);
      if (mat.uniforms) {
        for (const u of Object.values(mat.uniforms)) {
          if (u?.value && typeof u.value.isTexture === 'boolean' && u.value.isTexture) {
            disposables.add(u.value);
          }
        }
      }
      for (const key of ['map', 'alphaMap', 'emissiveMap']) {
        if (mat[key]?.isTexture) disposables.add(mat[key]);
      }
    }
  });
  return [...disposables];
}

function snapshotGroupState(group) {
  const entries = [];
  group.traverse((obj) => {
    const uniforms = {};
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (let m = 0; m < mats.length; m++) {
      const mat = mats[m];
      if (!mat.uniforms) continue;
      for (const [k, u] of Object.entries(mat.uniforms)) {
        const v = u?.value;
        if (typeof v === 'number') uniforms[`${m}:${k}`] = Number(v.toFixed(6));
        else if (v?.isColor) uniforms[`${m}:${k}`] = v.getHexString();
        else if (v?.isVector2) uniforms[`${m}:${k}`] = [Number(v.x.toFixed(6)), Number(v.y.toFixed(6))];
        else if (v?.isVector3) uniforms[`${m}:${k}`] = [Number(v.x.toFixed(6)), Number(v.y.toFixed(6)), Number(v.z.toFixed(6))];
        else if (v?.isDataTexture && v.image?.data) uniforms[`${m}:${k}`] = Array.from(v.image.data);
        else if (ArrayBuffer.isView(v)) uniforms[`${m}:${k}`] = Array.from(v);
      }
    }
    const entry = {
      type: obj.type,
      visible: obj.visible,
      pos: obj.position.toArray().map((n) => Number(n.toFixed(6))),
      rot: [obj.rotation.x, obj.rotation.y, obj.rotation.z].map((n) => Number(n.toFixed(6))),
      scale: obj.scale.toArray().map((n) => Number(n.toFixed(6))),
      uniforms,
    };
    if (obj.isInstancedMesh && obj.instanceMatrix?.array) {
      entry.instanceMatrix = Array.from(obj.instanceMatrix.array, (n) => Number(n.toFixed(5)));
    }
    if (obj.geometry?.attributes?.position?.array) {
      const arr = obj.geometry.attributes.position.array;
      const step = Math.max(1, Math.floor(arr.length / 24));
      const sampled = [];
      for (let i = 0; i < arr.length; i += step) sampled.push(Number(arr[i].toFixed(5)));
      entry.posSample = sampled;
    }
    entries.push(entry);
  });
  return entries;
}

function assertCleanDispose(layer, group, label) {
  const disposables = collectDisposables(group);
  assert.ok(disposables.length > 0, `${label}: expected GPU resources to track`);
  const counts = new Map();
  for (const d of disposables) {
    counts.set(d, 0);
    const orig = d.dispose.bind(d);
    d.dispose = () => {
      counts.set(d, counts.get(d) + 1);
      orig();
    };
  }
  layer.dispose();
  assert.equal(group.children.length, 0, `${label}: group must be empty after dispose()`);
  for (const [d, count] of counts.entries()) {
    assert.ok(count >= 1, `${label}: resource ${d.type ?? d.constructor?.name} was not disposed`);
  }
}

async function assertLayerContract({name, factory, palette, isVisualizer = false}) {
  // Active audio, landscape
  const activeCtx = makeCtx({palette, analysis: makeAnalysis({neutral: false}), width: 1080, height: 720});
  const layer = factory();
  await layer.init(activeCtx);
  assert.ok(activeCtx.group.children.length > 0, `${name}: init() must mount into ctx.group`);

  layer.renderAt(0);
  const s0 = snapshotGroupState(activeCtx.group);

  layer.renderAt(16);
  const s16 = snapshotGroupState(activeCtx.group);
  assert.notDeepEqual(s0, s16, `${name}: state must evolve between frame 0 and frame 16`);

  // Out-of-order seek determinism
  layer.renderAt(40);
  layer.renderAt(0);
  const s0Seeked = snapshotGroupState(activeCtx.group);
  assert.deepEqual(s0, s0Seeked, `${name}: out-of-order seek back to frame 0 must match direct render`);

  // Beat / audio reactivity check on frame 8 (beatPulse = 0.95)
  layer.renderAt(8);
  const s8Active = snapshotGroupState(activeCtx.group);

  const neutralCtx = makeCtx({
    palette,
    analysis: makeAnalysis({neutral: true, silent: isVisualizer}),
    width: 1080,
    height: 720,
    beatReactive: false,
  });
  const neutralLayer = factory();
  await neutralLayer.init(neutralCtx);
  neutralLayer.renderAt(8);
  const s8Neutral = snapshotGroupState(neutralCtx.group);
  assert.notDeepEqual(s8Active, s8Neutral, `${name}: must react to audio/beat state vs neutral baseline`);

  // Portrait check
  const portraitCtx = makeCtx({palette, analysis: makeAnalysis({neutral: false}), width: 720, height: 1280});
  const portraitLayer = factory();
  await portraitLayer.init(portraitCtx);
  portraitLayer.renderAt(8);
  const sPortrait = snapshotGroupState(portraitCtx.group);
  assert.notDeepEqual(s8Active, sPortrait, `${name}: must adapt layout/uniforms to portrait aspect ratio`);

  // No NaN/Infinity anywhere
  const serialized = JSON.stringify({s0, s8Active, s16, sPortrait});
  assert.ok(!serialized.includes('null'), `${name}: unexpected null in numeric state (possible NaN/Infinity)`);

  // Palette color check: at least one accent hex appears in uniforms or vertex/instance colors
  const accentHexes = palette.accents.map((hex) => new THREE.Color(hex).getHexString());
  const stateJson = JSON.stringify(s8Active);
  let usesPalette = accentHexes.some((h) => stateJson.includes(h));
  if (!usesPalette) {
    activeCtx.group.traverse((obj) => {
      if (obj.material?.color?.isColor && accentHexes.includes(obj.material.color.getHexString())) {
        usesPalette = true;
      }
      if (obj.geometry?.attributes?.aColor || obj.geometry?.attributes?.color || obj.instanceColor) {
        usesPalette = true;
      }
    });
  }
  assert.ok(usesPalette, `${name}: must consume ctx.palette colors`);

  // Dispose contract
  assertCleanDispose(layer, activeCtx.group, name);
  assertCleanDispose(neutralLayer, neutralCtx.group, `${name}(neutral)`);
  assertCleanDispose(portraitLayer, portraitCtx.group, `${name}(portrait)`);
}

test('catalog registries expose all expected procedural backdrops and visualizers', () => {
  assert.deepEqual(Object.keys(proceduralBackdrops).sort(), [...PROCEDURAL_BACKDROPS].sort());
  assert.deepEqual(Object.keys(visualizers).sort(), [...VISUALIZERS].sort());
});

test('slice 1: gradient and nebula satisfy backdrop layer contract', async () => {
  await assertLayerContract({name: 'gradient', factory: proceduralBackdrops.gradient, palette: THEMES.minimal.palette});
  await assertLayerContract({name: 'nebula', factory: proceduralBackdrops.nebula, palette: THEMES.neon.palette});
});

test('slice 2: cyber-grid and starfield satisfy backdrop layer contract', async () => {
  await assertLayerContract({name: 'cyber-grid', factory: proceduralBackdrops['cyber-grid'], palette: THEMES.cyberpunk.palette});
  await assertLayerContract({name: 'starfield', factory: proceduralBackdrops.starfield, palette: THEMES.ktv.palette});
});

test('slice 3: fluid-mesh and bokeh satisfy backdrop layer contract', async () => {
  await assertLayerContract({name: 'fluid-mesh', factory: proceduralBackdrops['fluid-mesh'], palette: THEMES.neon.palette});
  await assertLayerContract({name: 'bokeh', factory: proceduralBackdrops.bokeh, palette: THEMES.cinema.palette});
});

test('slice 4: tunnel and aurora satisfy backdrop layer contract', async () => {
  await assertLayerContract({name: 'tunnel', factory: proceduralBackdrops.tunnel, palette: THEMES.cyberpunk.palette});
  await assertLayerContract({name: 'aurora', factory: proceduralBackdrops.aurora, palette: THEMES.dreamy.palette});
});

async function assertVisualizerSpectrumReactivity(name, factory, palette) {
  const silentAnalysis = makeAnalysis({neutral: true, silent: true});
  const liveSpectrumAnalysis = makeAnalysis({neutral: true, silent: false});

  const silentCtx = makeCtx({palette, analysis: silentAnalysis, beatReactive: false});
  const liveCtx = makeCtx({palette, analysis: liveSpectrumAnalysis, beatReactive: false});

  const silentLayer = factory();
  const liveLayer = factory();
  await silentLayer.init(silentCtx);
  await liveLayer.init(liveCtx);

  silentLayer.renderAt(10);
  liveLayer.renderAt(10);
  assert.notDeepEqual(
    snapshotGroupState(silentCtx.group),
    snapshotGroupState(liveCtx.group),
    `${name}: visualizer must still react to spectrum when beat is neutralized`,
  );

  assertCleanDispose(silentLayer, silentCtx.group, `${name}(silent)`);
  assertCleanDispose(liveLayer, liveCtx.group, `${name}(live)`);
}

test('slice 5: bars, ring, and wave satisfy visualizer contract and spectrum reactivity', async () => {
  for (const [name, palette] of [
    ['bars', THEMES.neon.palette],
    ['ring', THEMES.cyberpunk.palette],
    ['wave', THEMES.minimal.palette],
  ]) {
    await assertLayerContract({name, factory: visualizers[name], palette, isVisualizer: true});
    await assertVisualizerSpectrumReactivity(name, visualizers[name], palette);
  }
});

test('slice 6: particles, orb, and none satisfy visualizer contract and spectrum reactivity', async () => {
  for (const [name, palette] of [
    ['particles', THEMES.dreamy.palette],
    ['orb', THEMES.ktv.palette],
  ]) {
    await assertLayerContract({name, factory: visualizers[name], palette, isVisualizer: true});
    await assertVisualizerSpectrumReactivity(name, visualizers[name], palette);
  }

  const noneCtx = makeCtx({palette: THEMES.cinema.palette});
  const noneLayer = visualizers.none();
  await noneLayer.init(noneCtx);
  noneLayer.renderAt(0);
  noneLayer.renderAt(10);
  assert.equal(noneCtx.group.children.length, 0, 'none visualizer must leave ctx.group empty');
  noneLayer.dispose();
});

test('slice 7: zero Math.random/wall-clock, fresh-instance determinism, and distinctness', async () => {
  const dirs = [
    join(SRC_DIR, 'engine', 'backdrops', 'procedural'),
    join(SRC_DIR, 'engine', 'visualizers'),
  ];
  const files = [
    join(SRC_DIR, 'engine', 'registries', 'proceduralBackdrops.ts'),
    join(SRC_DIR, 'engine', 'registries', 'visualizers.ts'),
    ...dirs.flatMap((dir) => readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => join(dir, f))),
  ];
  const forbidden = /\b(?:Math\.random|Date\.now|performance\.now|requestAnimationFrame)\s*\(/;
  for (const file of files) {
    const src = readFileSync(file, 'utf-8');
    assert.ok(!forbidden.test(src), `forbidden nondeterministic call found in ${file}`);
  }

  // Distinct factories and shader/scene fingerprints across all 8 backdrops and 5 active visualizers.
  const backdropFactories = new Set(Object.values(proceduralBackdrops));
  assert.equal(backdropFactories.size, PROCEDURAL_BACKDROPS.length, 'backdrop factories must be distinct');

  const visFactories = new Set(Object.values(visualizers));
  assert.equal(visFactories.size, VISUALIZERS.length, 'visualizer factories must be distinct');

  const backdropFingerprints = new Set();
  for (const name of PROCEDURAL_BACKDROPS) {
    const ctxA = makeCtx({palette: THEMES.neon.palette});
    const ctxB = makeCtx({palette: THEMES.neon.palette});
    const a = proceduralBackdrops[name]();
    const b = proceduralBackdrops[name]();
    await a.init(ctxA);
    await b.init(ctxB);
    a.renderAt(12);
    b.renderAt(12);
    assert.deepEqual(snapshotGroupState(ctxA.group), snapshotGroupState(ctxB.group), `${name}: fresh instances must match`);

    const shaders = [];
    ctxA.group.traverse((obj) => {
      if (obj.material?.fragmentShader) shaders.push(obj.material.fragmentShader);
      shaders.push(obj.type);
    });
    backdropFingerprints.add(shaders.join('\n---\n'));
    a.dispose();
    b.dispose();
  }
  assert.equal(backdropFingerprints.size, PROCEDURAL_BACKDROPS.length, 'all 8 backdrops must have distinct scenes/shaders');

  const visFingerprints = new Set();
  for (const name of VISUALIZERS.filter((v) => v !== 'none')) {
    const ctxA = makeCtx({palette: THEMES.neon.palette});
    const ctxB = makeCtx({palette: THEMES.neon.palette});
    const a = visualizers[name]();
    const b = visualizers[name]();
    await a.init(ctxA);
    await b.init(ctxB);
    a.renderAt(12);
    b.renderAt(12);
    assert.deepEqual(snapshotGroupState(ctxA.group), snapshotGroupState(ctxB.group), `${name}: fresh instances must match`);

    const shaders = [];
    ctxA.group.traverse((obj) => {
      if (obj.material?.fragmentShader) shaders.push(obj.material.fragmentShader);
      shaders.push(obj.type);
    });
    visFingerprints.add(shaders.join('\n---\n'));
    a.dispose();
    b.dispose();
  }
  assert.equal(visFingerprints.size, VISUALIZERS.length - 1, 'all 5 active visualizers must have distinct scenes/shaders');
});
