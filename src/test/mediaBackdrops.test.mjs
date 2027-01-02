import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import * as THREE from 'three';
import {MEDIA_BACKDROPS, TRANSITIONS, TRANSITION_GROUPS} from '../catalog.mjs';
import {
  computeCoverUv,
  computeContainUv,
  computeKenBurnsTransform,
  computeSlideshowState,
  resolveClipAtTime,
  selectTransition,
  TRANSITION_DURATION_SEC,
} from '../engine/backdrops/media/mediaMath.ts';
import {createVideoBackdrop} from '../engine/backdrops/media/video.ts';
import {TRANSITION_IDS, SLIDESHOW_FRAGMENT_SHADER} from '../engine/backdrops/media/transitions.ts';
import {mediaBackdrops} from '../engine/registries/mediaBackdrops.ts';

const SRC_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');

test('computeCoverUv and computeContainUv preserve aspect ratio without stretching', () => {
  const wideCover = computeCoverUv(2.0, 1.0);
  assert.equal(wideCover.scaleX, 0.5);
  assert.equal(wideCover.scaleY, 1.0);

  const tallCover = computeCoverUv(0.5, 1.0);
  assert.equal(tallCover.scaleX, 1.0);
  assert.equal(tallCover.scaleY, 0.5);

  const eqCover = computeCoverUv(1.5, 1.5);
  assert.equal(eqCover.scaleX, 1.0);
  assert.equal(eqCover.scaleY, 1.0);

  const tallContain = computeContainUv(0.5, 1.0);
  assert.equal(tallContain.scaleX, 2.0);
  assert.equal(tallContain.scaleY, 1.0);

  const wideContain = computeContainUv(2.0, 1.0);
  assert.equal(wideContain.scaleX, 1.0);
  assert.equal(wideContain.scaleY, 2.0);
});

test('computeKenBurnsTransform covers all 5 aspect buckets with zero UV bleed and alternating pan direction', () => {
  // Bucket 5: R < 0.55 -> blur-contain, no pan
  const b5 = computeKenBurnsTransform(0.4, 1.0, 0.5, 0);
  assert.equal(b5.mode, 'blur-contain');
  assert.equal(b5.offsetX, 0);
  assert.equal(b5.offsetY, 0);

  // Bucket 3: 0.55 <= R < 0.8 -> vertical pan
  const b3Even = computeKenBurnsTransform(0.7, 1.0, 1.0, 0);
  const b3Odd = computeKenBurnsTransform(0.7, 1.0, 1.0, 1);
  assert.equal(b3Even.mode, 'cover');
  assert.ok(Math.abs(b3Even.offsetY) > 0);
  assert.equal(b3Even.offsetY, -b3Odd.offsetY);
  assert.ok(Math.abs(b3Even.offsetY) + b3Even.scaleY / 2 <= 0.5 + 1e-9);

  // Bucket 1: 0.8 <= R < 1.25 -> centered zoom
  const b1Start = computeKenBurnsTransform(1.0, 1.0, 0.0, 0);
  const b1End = computeKenBurnsTransform(1.0, 1.0, 1.0, 0);
  assert.equal(b1Start.offsetX, 0);
  assert.ok(b1End.scaleX < b1Start.scaleX);

  // Bucket 2 & 4: wide -> horizontal pan staying inside [0, 1]
  const b4 = computeKenBurnsTransform(2.5, 1.0, 1.0, 2);
  assert.equal(b4.mode, 'cover');
  assert.ok(Math.abs(b4.offsetX) > 0);
  assert.ok(Math.abs(b4.offsetX) + b4.scaleX / 2 <= 0.5 + 1e-9);
});

test('computeSlideshowState handles single image, hold, 1s transition, and looping', () => {
  assert.equal(TRANSITION_DURATION_SEC, 1);

  const single = computeSlideshowState(9.5, 1, 5);
  assert.equal(single.fromIndex, 0);
  assert.equal(single.toIndex, 0);
  assert.equal(single.inTransition, false);
  assert.equal(single.progress, 0);

  // 3 images, intvl=5s, trans=1s -> slot=6s
  const hold = computeSlideshowState(2.5, 3, 5);
  assert.equal(hold.fromIndex, 0);
  assert.equal(hold.toIndex, 1);
  assert.equal(hold.transitionIndex, 0);
  assert.equal(hold.inTransition, false);
  assert.equal(hold.progress, 0);

  const midTrans = computeSlideshowState(5.5, 3, 5);
  assert.equal(midTrans.fromIndex, 0);
  assert.equal(midTrans.toIndex, 1);
  assert.equal(midTrans.transitionIndex, 0);
  assert.equal(midTrans.inTransition, true);
  assert.ok(Math.abs(midTrans.progress - 0.5) < 1e-9);

  // Loop wrap: t=17.25 -> slot 2 (2->0), slotTime 5.25 -> in transition at 0.25
  const wrap = computeSlideshowState(17.25, 3, 5);
  assert.equal(wrap.fromIndex, 2);
  assert.equal(wrap.toIndex, 0);
  assert.equal(wrap.transitionIndex, 2);
  assert.equal(wrap.inTransition, true);
  assert.ok(Math.abs(wrap.progress - 0.25) < 1e-9);

  // Seeking back produces identical result.
  assert.deepEqual(computeSlideshowState(5.5, 3, 5), midTrans);

  // Incoming image progress stays continuous across transition end -> next hold.
  const endTrans = computeSlideshowState(5.9999, 3, 5);
  const startHold = computeSlideshowState(6.0, 3, 5);
  assert.equal(endTrans.toIndex, startHold.fromIndex);
  assert.ok(Math.abs(endTrans.toLocalProgress - startHold.fromLocalProgress) < 1e-3);
});

test('selectTransition returns exact single transition or deterministic group member', () => {
  for (const name of TRANSITIONS) {
    assert.equal(selectTransition(name, 0, 12345), name);
    assert.equal(selectTransition(name, 7, 99999), name);
  }
  for (const [group, members] of Object.entries(TRANSITION_GROUPS)) {
    const picked = new Set();
    for (let i = 0; i < 40; i++) {
      const a = selectTransition(group, i, 0x51a7c3e9);
      const b = selectTransition(group, i, 0x51a7c3e9);
      assert.equal(a, b, 'selection must be deterministic for same index and seed');
      assert.ok(members.includes(a), `${a} must belong to group ${group}`);
      picked.add(a);
    }
    assert.ok(picked.size >= 2, `group ${group} should vary deterministically across indices`);
  }
});

test('all 12 GLSL transitions and media backdrop registry match catalog 1:1', () => {
  assert.deepEqual(Object.keys(TRANSITION_IDS).sort(), [...TRANSITIONS].sort());
  const ids = Object.values(TRANSITION_IDS).sort((a, b) => a - b);
  assert.deepEqual(ids, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  for (const id of ids) {
    assert.ok(SLIDESHOW_FRAGMENT_SHADER.includes(`uTransId == ${id}`), `shader missing branch for transition id ${id}`);
  }
  assert.deepEqual(Object.keys(mediaBackdrops).sort(), [...MEDIA_BACKDROPS].sort());
});

test('media backdrop modules contain zero Math.random/wall-clock calls and dispose safely', () => {
  const mediaDir = join(SRC_DIR, 'engine', 'backdrops', 'media');
  const files = readdirSync(mediaDir).filter((f) => f.endsWith('.ts'));
  assert.ok(files.length >= 4);
  for (const f of [...files.map((n) => join(mediaDir, n)), join(SRC_DIR, 'engine', 'registries', 'mediaBackdrops.ts')]) {
    const content = readFileSync(f, 'utf-8');
    assert.equal(/Math\.random\s*\(|Date\.now\s*\(|performance\.now\s*\(/.test(content), false, `non-deterministic call in ${f}`);
  }
  for (const factory of Object.values(mediaBackdrops)) {
    const layer = factory();
    assert.equal(typeof layer.init, 'function');
    assert.equal(typeof layer.renderAt, 'function');
    assert.equal(typeof layer.dispose, 'function');
    assert.doesNotThrow(() => layer.dispose());
  }
});

test('createVideoBackdrop exposes PreviewVideoTransport seam for multi-clip probing, clip switching, and race-safe seeks', async () => {
  const created = [];
  const makeFakeVideo = () => {
    const listeners = new Map();
    const el = {
      src: '',
      muted: false,
      playsInline: false,
      crossOrigin: null,
      loop: false,
      preload: '',
      paused: true,
      currentTime: 0,
      duration: 0,
      videoWidth: 1280,
      videoHeight: 720,
      playCount: 0,
      pauseCount: 0,
      play() { this.paused = false; this.playCount++; },
      pause() { this.paused = true; this.pauseCount++; },
      load() {},
      removeAttribute(name) { if (name === 'src') this.src = ''; },
      addEventListener(type, fn, opts) {
        const list = listeners.get(type) ?? [];
        list.push({fn, once: Boolean(opts?.once)});
        listeners.set(type, list);
      },
      removeEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        listeners.set(type, list.filter((e) => e.fn !== fn));
      },
      emit(type) {
        const list = [...(listeners.get(type) ?? [])];
        listeners.set(type, list.filter((e) => !e.once));
        for (const e of list) e.fn();
      },
    };
    created.push(el);
    return el;
  };

  let transport = null;
  const group = new THREE.Group();
  const layer = createVideoBackdrop({
    createElement: makeFakeVideo,
    createTexture: () => new THREE.DataTexture(new Uint8Array(4), 1, 1),
  });
  await layer.init({
    width: 1080,
    height: 720,
    fps: 24,
    durationSec: 12,
    frameCount: 288,
    group,
    palette: {fill: '#fff', stroke: '#000', accents: ['#0ff']},
    analysis: {sampleRate: 44100, totalSamples: 44100 * 12, durationSec: 12, fps: 24, frameCount: 288, frames: []},
    beatReactive: true,
    transparentBackdrop: false,
    bgImages: [],
    bgImageIntvl: 5,
    videoClips: ['/clip-a.mp4', '/clip-b.mp4'],
    transition: 'fade',
    seed: 1,
    onVideoTransport(t) { transport = t; },
  });

  assert.ok(transport, 'transport delivered via typed callback, not group.userData');
  assert.equal(group.userData.videoController, undefined);

  const [mainEl, probeA, probeB] = created;
  probeA.duration = 5;
  probeA.emit('loadedmetadata');
  probeB.duration = 7;
  probeB.emit('loadedmetadata');

  let firstFrames = 0;
  transport.onFirstFrame(() => { firstFrames++; });
  mainEl.emit('loadeddata');
  assert.equal(firstFrames, 1);

  // Seek into clip B (t=6.5 -> clip 1 @ 1.5s); stale earlier seek must be ignored.
  let staleReady = 0;
  let latestReady = 0;
  transport.seekTo(2.0, {waitSeek: true, onReady: () => { staleReady++; }});
  transport.seekTo(6.5, {playing: true, waitSeek: true, onReady: () => { latestReady++; }});
  assert.equal(mainEl.src, '/clip-b.mp4');
  mainEl.emit('loadedmetadata');
  assert.ok(Math.abs(mainEl.currentTime - 1.5) < 1e-6);
  mainEl.emit('seeked');
  assert.equal(staleReady, 0);
  assert.equal(latestReady, 1);
  assert.equal(mainEl.paused, false);

  transport.setPlaying(false);
  assert.equal(mainEl.paused, true);
  layer.dispose();
  assert.equal(group.children.length, 0);
});

test('resolveClipAtTime maps timeline position across multi-clip durations with looping', () => {
  assert.deepEqual(resolveClipAtTime(0, [5, 7, 4]), {clipIndex: 0, clipTime: 0});
  const r1 = resolveClipAtTime(6.2, [5, 7, 4]);
  assert.equal(r1.clipIndex, 1);
  assert.ok(Math.abs(r1.clipTime - 1.2) < 1e-9);
  assert.deepEqual(resolveClipAtTime(17.5, [5, 7, 4]), {clipIndex: 0, clipTime: 1.5});
  assert.deepEqual(resolveClipAtTime(3.0, []), {clipIndex: 0, clipTime: 3.0});
});
