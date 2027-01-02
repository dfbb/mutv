# Replace 236 legacy templates with orthogonal composable effect families

The repository previously accumulated 105 lyric preset directories (86 scraped from CodePen CSS, several with known visual degradation) and 131 animated background directories (57 HTML files + 74 Butterchurn Milkdrop presets), creating high maintenance overhead and fragile color/timing patches. We decided not to port those 236 directories 1:1 or preserve legacy `fx-001`..`fx-097` CLI names; instead, we organize effects into small, parameterized, orthogonal layers (**Backdrop**, **Visualizer**, **Lyric Stage**, **Transition**, **Post Effect**) bundled into curated **Themes**.

## Considered Options

- **1:1 Three.js port of all 236 legacy effects**: Preserves full CLI backward compatibility, but recreates massive template sprawl and carries over degraded CodePen quirks.
- **Hybrid port with legacy alias mapping**: Reduces immediate churn, but keeps two naming mental models and encourages legacy coupling.

## Consequences

- Breaking change to CLI effect names (`--preset` / `--bg-anim` replaced by `--theme` and per-layer flags).
- The previous Remotion version is preserved via a Git tag before clearing legacy directories in place.
- New effects can be added as self-contained modules per layer and immediately combined with every other layer.
