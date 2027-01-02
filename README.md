# Mutv v2 — 音乐视频生成器

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

从 **音频 + 歌词 + 可选素材** 一条命令生成确定性的 H.264 音乐视频。v2 基于 **Three.js + TypeScript + Vite** 统一渲染引擎（无 Remotion / React），通过 `playwright-core` 逐帧管道直推 `ffmpeg`，**零临时帧文件**一次编码成型。

> 旧版 Remotion 实现完整保留在 Git 标签 `v1-remotion` 中：`git checkout v1-remotion`。

```bash
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --title "歌名"
# → src/out/song.mp4
```

## 核心特性

- **6 套 Curated Theme**：`neon`（默认）、`cyberpunk`、`cinema`、`dreamy`、`minimal`、`ktv`，支持 `--theme random` 并在日志打印选定名。
- **正交可组合 5 层效果**：
  - **Backdrop**（8 种程序化）：`nebula`、`cyber-grid`、`starfield`、`fluid-mesh`、`bokeh`、`tunnel`、`aurora`、`gradient`（另有媒体模式 `image` / `slideshow` / `video`）。
  - **Visualizer**（5 种 + `none`）：`bars`、`ring`、`wave`、`particles`、`orb`、`none`。
  - **Lyric Stage**（8 种）：`scroll`、`karaoke`、`cinema`、`neon`、`float-3d`、`glitch`、`kinetic`、`typewriter`。
  - **Transition**（12 种 GLSL，分 3 组）：`soft`（`fade` / `zoom-fade` / `blur-dissolve` / `wipe`）、`cool`（`swirl` / `ripple` / `cube-flip` / `radial`）、`hard`（`glitch-cut` / `pixelize` / `burn` / `flash`）。
  - **Post Effect**（4 种，均保留透明通道）：`none`、`bloom`、`film`、`crt`（软件 WebGL 下自动将 `bloom` 降为 `none`，可用 `--no-gpu-fallback` 关闭降级）。
- **确定性 Audio Analysis**：`ffmpeg` 解码为 44.1 kHz 单声道 f32le PCM + 2048 点 Hann Radix-2 FFT + 64 对数频段，与渲染共用同一时间基准（`D = totalSamples / 44100`，`N = Math.ceil(D * fps)`）。
- **多语言歌词与统一文字样式**：支持 LRC、增强 LRC `<mm:ss.xx>`、SRT 与 `LyricLine[]` JSON；自动识别 `ja` / `kr` / `zh_TW` / `zh_CN` / `ar`（RTL 连字） / `en`；`--font` / `--font-scale` / `--font-fg-color` / `--font-bg-color` 在全部 8 种样式下含义一致。
- **零中间文件视频背景叠加**：`--bg-video` 与 `--bg-pexels-video` 离线导出使用 `transparentBackdrop` 模式，由最终 `ffmpeg` 进程通过 `overlay=shortest=1:alpha=premultiplied` 单遍合成。
- **Pexels Asset Provider**：支持 `--bg-pexels-image` / `--bg-pexels-video`（需 `scripts/api.key`），本地缓存 + 最少使用优先，无中间拼接视频，末尾 1 秒固定样式署名并在成片旁输出 `<output>.credits.md`。
- **零 React 本地实时预览（`--html`）**：仅监听 `127.0.0.1`，与导出共用同一引擎、音频分析和本地素材白名单；支持实时切换 Theme/各层/字号/配色/画幅比例与一键复制 CLI 命令。

## 快速开始

```bash
cd src
npm install
npm run build
node cli.mjs --audio ../example/song.mp3 --lyrics ../example/song.lrc --title "My Song"
```

实时预览：

```bash
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --html
```

更多参数与目录说明见 [USAGE.md](USAGE.md) 与 [INSTALL.md](INSTALL.md)。

## 版权与许可

采用 [MITNC-1.1](LICENSE) 许可协议。
