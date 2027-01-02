# USAGE — Mutv v2 使用手册

## 目录结构

```text
src/
  catalog.mjs              零依赖纯数据效果目录与 6 套 Theme 定义
  config.mjs               CLI 纯函数参数解析、校验与本地素材白名单构建
  cli.mjs                  CLI 入口（--html 实时预览 / 离线导出）
  langDetect.mjs           语言检测（ja / kr / zh_TW / zh_CN / ar / en）
  pexelsBg.mjs             Pexels Asset Provider（缓存索引 + 署名，零中间视频）
  audio/analyze.mjs        ffmpeg PCM 解码 + 2048 Hann Radix-2 FFT + 节拍归一化
  lyrics/parseLyrics.mjs   LRC / 增强 LRC / SRT / JSON 解析、插值与偏移裁剪
  server/assetServer.mjs   共享 127.0.0.1 HTTP 静态与白名单素材服务（支持 Range）
  export/exporter.mjs      playwright-core 探测 + RGBA 管道直推 ffmpeg 单遍编码
  preview/                 零 React 纯 TypeScript 实时预览（--html）
  engine/
    Engine.ts              核心 Three.js 引擎（renderAt / updateConfig / dispose）
    prng.ts                编译期常量种子确定性 PRNG
    registries/            5 个独立效果注册表（与 catalog.mjs 1:1 对齐）
    backdrops/procedural/  8 种程序化 Backdrop
    backdrops/media/       单图 / Slideshow（含 12 种 GLSL Transition） / Video 预览适配
    visualizers/           5 种音频 Visualizer + none
    lyrics/                共享 Canvas2D 文字渲染、LyricStage 容器与 8 种样式
    post/                  4 种保留透明通道的 Post Effect
```

## 常用命令

```bash
# 默认 neon Theme + 程序化背景
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --title "Song"

# 指定 Theme 并单独覆盖部分层
node src/cli.mjs --audio song.mp3 --theme cinema --visualizer bars --post bloom

# 图片目录轮播（12 种 GLSL Transition，支持单名或分组 soft/cool/hard）
node src/cli.mjs --audio song.mp3 --bg-image ./photos --bg-image-intvl 4 --transition cool

# 视频背景（离线导出透明前景单遍叠加）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --bg-video loop.mp4 --post crt

# Pexels 智能背景（生成成片与 <output>.credits.md）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --bg-pexels-video

# 启动本地实时预览（127.0.0.1，即时切换层 + 一键复制命令）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --html
```

## Theme 初始搭配

| Theme | Backdrop | Visualizer | Lyric Stage | Transition | Post Effect |
| --- | --- | --- | --- | --- | --- |
| `neon` | `nebula` | `bars` | `neon` | `cool` | `bloom` |
| `cyberpunk` | `cyber-grid` | `ring` | `glitch` | `hard` | `crt` |
| `cinema` | `bokeh` | `none` | `cinema` | `soft` | `film` |
| `dreamy` | `aurora` | `particles` | `float-3d` | `soft` | `bloom` |
| `minimal` | `gradient` | `wave` | `scroll` | `soft` | `none` |
| `ktv` | `starfield` | `orb` | `karaoke` | `soft` | `none` |

## 主要参数

- `--audio <file>`：必填音频路径。
- `--lyrics <file>` / `--lyrics-json <file>`：LRC/SRT 或 `LyricLine[]` JSON（`--lyrics` 优先）。
- `--title` / `--subtitle` / `--credit`：画面文字（标题截断至 50 字符）。
- `--offset <sec>`：歌词时间偏移（默认 `-0.5`，仅作用于歌词）。
- `--output <file>` / `--crf <num>`：输出 MP4 路径与 H.264 CRF（默认 `24`）。
- `--res <WxH>` / `--fps <int>`：分辨率（正偶数，默认 `1080x720`）与帧率（默认 `24`）。
- `--theme <name|random>`、`--backdrop`、`--visualizer`、`--lyric-style`、`--transition`、`--post`。
- `--bg-image <file|dir>`、`--bg-image-intvl <sec>`、`--bg-image-trans <soft|cool|hard>`、`--bg-video <file>`、`--bg-pexels-image`、`--bg-pexels-video`（与 `--backdrop` 互斥）。
- `--no-beat`（兼容别名 `--no-bg-anim-beat`）：关闭背景/歌词/后处理的节拍调制，Visualizer 仍响应音频。
- `--font <name|random>`、`--font-scale <0.1..10>`、`--font-fg-color <R:G:B|name>`、`--font-bg-color <R:G:B|name>`。
- `--browser <path>`、`--no-gpu-fallback`、`--html`、`--help`。

查看完整参数与枚举值：`node src/cli.mjs --help`。

已移除的 v1 参数（`--preset`、`--bg-anim`、`--debug-bg-anim`、`--debug-preset`）会立即报错并提示替代参数。
