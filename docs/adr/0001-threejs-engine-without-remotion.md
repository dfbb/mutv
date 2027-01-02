# Unify visual rendering in Three.js and remove Remotion/React

The previous architecture spread visuals across React/CSS lyric overlays, `<iframe>`-hosted HTML/Canvas/WebGL backgrounds, Butterchurn players, and CSS carousels orchestrated by Remotion (`delayRender` frame synchronization, 105 thin-shell preset entrypoints, and dual-port studio control proxies). We decided to remove Remotion and React entirely and rebuild around a single deterministic Three.js rendering engine with a Vite live preview and a headless-Chromium-to-ffmpeg export pipeline, targeting GPU-equipped desktops first with CPU software-rendering fallback.

## Considered Options

- **Keep Remotion with `@remotion/three`**: Keeps Remotion's timeline and encoder, but retains React/bundler overhead, Remotion's `public/` asset copying, and awkward synchronization for custom WebGL/audio pipelines.
- **Browser-only app (WebCodecs / MediaRecorder)**: Simplifies setup, but drops unattended Node CLI batch rendering required by the project.
- **Pure Node `headless-gl` without a browser**: Eliminates Chromium, but is restricted to WebGL1, has fragile native builds, and loses native browser CJK/Arabic/woff2 typography.

## Consequences

- All rendering becomes a pure deterministic `renderAt(frameIndex)` contract shared between live preview and offline video export.
- Audio analysis moves out of `@remotion/media-utils` into a Node-side `ffmpeg` PCM + JS FFT precomputation step.
- Offline export requires maintaining our own lightweight Playwright + `ffmpeg` frame-piping driver instead of delegating to `@remotion/cli`.
