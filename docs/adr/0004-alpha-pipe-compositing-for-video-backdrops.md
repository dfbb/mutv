# Use alpha-pipe ffmpeg compositing for video backdrops during offline export

Deterministic frame-by-frame seeking of an HTML `<video>` element inside headless Chromium is slow and prone to frame jitter, while still decoding and re-encoding every background pixel through WebGL. We decided to split **Backdrop** rendering by mode: procedural scenes and image slideshows render single-pass inside Three.js (using GLSL transitions), live preview (`--html`) plays video backdrops via `THREE.VideoTexture`, and offline CLI export renders only transparent foreground layers (**Visualizer** + **Lyric Stage**) in Three.js and pipes RGBA frames directly to `ffmpeg` to overlay onto the background video in a single encoding pass.

## Considered Options

- **All-in-WebGL export (frame extraction or WebCodecs into `THREE.Texture`)**: Lets background video participate in full-screen WebGL distortion shaders, but adds heavy per-frame decode/upload overhead and export complexity for marginal visual gain.
- **Two-pass intermediate ProRes/WebM alpha files**: Works, but consumes large disk space for intermediate alpha videos before a second ffmpeg pass.

## Consequences

- Video background exports (including `--bg-pexels-video`) avoid Chromium video seeking entirely and write zero intermediate frame or video files.
- Three.js renderer and post-processing passes must preserve clean alpha output when `transparentBackdrop` mode is active.
- Full-screen **Post Effects** that distort background pixels apply only to foreground layers during video-backdrop export.
