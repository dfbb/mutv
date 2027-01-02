# Render Three.js lyrics via offscreen Canvas2D textures

Lyrics must support local `.woff2` font libraries across CJK, Latin, Japanese, Korean, and Arabic (RTL) scripts with exact metrics, strokes, gradients, and runtime color overrides while participating in 3D transforms and WebGL shaders. We decided to rasterize lyric lines and segments on high-DPI offscreen Canvas2D surfaces into `THREE.CanvasTexture` meshes rather than rendering vector glyph geometry on the GPU.

## Considered Options

- **`troika-three-text` (GPU MSDF)**: Produces resolution-independent sharp text, but lacks native `.woff2` support, has weaker Arabic shaping/RTL handling, and incurs heavy front-end parsing overhead for large CJK font files.
- **Three.js `TextGeometry`**: Extruded 3D meshes are impractical for dynamic multilingual CJK glyph sets and arbitrary `.woff2` fonts.

## Consequences

- Relies on Chromium's native text shaping and `@font-face` loader, guaranteeing 100% compatibility with existing `font/<lang>/*.woff2` assets.
- Eliminates the legacy PostCSS AST color-override hack: foreground fill, stroke color, and font scale become direct `TextStyle` parameters applied uniformly across all lyric styles.
- Canvas textures must be rasterized at high DPI scaled to the target output resolution to stay crisp under 3D perspective and zoom effects.
