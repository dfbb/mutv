# Mutv v2 Rewrite Plan

Tracer-bullet ticket breakdown derived from [docs/spec.md](spec.md), [GLOSSARY.md](../GLOSSARY.md), and [ADRs 0001–0004](adr/). Individual tickets live under `.scratch/threejs-rewrite/issues/01..08-*.md`.

## Dependency Graph

```mermaid
flowchart LR
  T01["01: Tag v1-remotion, ESM Scaffold & Tracer Bullet"]
  T02["02: Audio Analysis, CLI Contract & 6 Themes"]
  T03["03: Lyrics, Multilingual Fonts & 8 Lyric Styles"]
  T04["04: 8 Procedural Backdrops & 5 Visualizers"]
  T05["05: Image/Slideshow Backdrops & 12 GLSL Transitions"]
  T06["06: 4 Post Effects & Video Alpha-Pipe Export"]
  T07["07: Pexels Asset Provider & Attribution"]
  T08["08: Vite Live Preview, Cleanup & Full Verification"]

  T01 --> T02
  T02 --> T03
  T02 --> T04
  T02 --> T05
  T03 --> T06
  T04 --> T06
  T03 --> T07
  T05 --> T07
  T06 --> T07
  T03 --> T08
  T04 --> T08
  T05 --> T08
  T06 --> T08
  T07 --> T08
```

## Tickets

| # | Title | Blocked by | Primary verification |
| --- | --- | --- | --- |
| 01 | Tag `v1-remotion`, ESM/Vite/Three.js Scaffold & First Procedural MP4 Tracer Bullet | None | `v1-remotion` tag, manifest/factory 1:1 test, playable tracer MP4 via `ffprobe` |
| 02 | Audio Analysis Pipeline, Full CLI Contract & 6 Curated Themes | 01 | `node --test` FFT/beat/determinism & CLI/Theme parser suites |
| 03 | Lyrics Parsing, Multilingual Font Loading & 8 Lyric Stage Styles | 02 | `node --test` lyrics/enhanced-LRC/RTL `langDetect` + 8-style headless TextStyle pixel diffs |
| 04 | Complete Procedural Backdrops (8) & Audio-Reactive Visualizers (5 + `none`) | 02 | Headless determinism, seek-order, non-black tests + procedural smoke MP4 |
| 05 | Media Backdrops (Image/Slideshow) & 12 GLSL Transitions | 02 | Headless determinism/seek tests + multi-image slideshow smoke MP4 |
| 06 | Alpha-Preserving Post Effects (4) & Single-Pass Video Backdrop Export | 03, 04 | Headless `alpha === 0` tests for all 4 Post Effects + video alpha-pipe smoke MP4 |
| 07 | Decoupled Pexels Asset Provider, Direct Video Concat & Mandatory Attribution | 03, 05, 06 | `node --test` DI suite (no concat file) + headless last-1s boundary test |
| 08 | Zero-React Vite Live Preview (`--html`), Legacy Cleanup & Full E2E Verification | 03, 04, 05, 06, 07 | Preview smoke + cleanup audit + full `node --test`, headless & 3-MP4 matrix |

## Parallel Frontiers

1. Start with **01** (which splits browser registries into 5 per-family stubbed files, reserves Engine font-gate/post-overlay hooks, and adds one shared headless pixel-readback helper), then **02** (which owns full CLI parsing including `--post`, `--bg-image` scanning, `--font` resolution, `--no-beat`, and HTTP allowlist building).
2. Fan out **03**, **04**, and **05** in parallel with conflict-free ownership (`03` lyric-style factory & text entrypoint, `04` procedural-backdrop & visualizer factories, `05` media-backdrop factory with GLSL **Transitions** encapsulated inside `SlideshowBackdrop`).
3. Run **06** once **03** + **04** finish (can overlap tail of **05**).
4. Run **07** once **03** + **05** + **06** finish (unifying video input as `videoClips: string[]` with `>= D` coverage).
5. Finish with **08** (live preview supporting `videoClips: string[]`, legacy deletion, docs update, full green verification).
