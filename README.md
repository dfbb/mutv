# Mutv v2 — 音乐视频生成器

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

从 **音频 + 歌词 + 可选素材** 一条命令生成确定性的 H.264 音乐视频。v2 使用 **Three.js + TypeScript + Vite** 统一渲染引擎彻底重写（移除 Remotion / React），通过 `playwright-core` 逐帧 RGBA 管道直推 `ffmpeg`，**零临时帧文件**一次编码成型。

> 旧版 Remotion v1 实现完整保留在 Git 标签 `v1-remotion` 中：`git checkout v1-remotion`。

```bash
# 离线渲染（默认 1080x720 @ 24fps，输出至 src/out/song.mp4）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --title "歌名"

# 本地实时预览（127.0.0.1，实时切换各层并一键复制 CLI 命令）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --html
```

## 核心特性

- **6 套 Curated Theme**：`neon`（默认）、`cyberpunk`、`cinema`、`dreamy`、`minimal`、`ktv`，支持 `--theme random` 并在日志打印选定名。
- **正交可组合 5 层视觉架构**：
  - **Backdrop**：8 种程序化背景（`nebula`、`cyber-grid`、`starfield`、`fluid-mesh`、`bokeh`、`tunnel`、`aurora`、`gradient`）与 2 种媒体背景模式：
    - `image`：统一静态图/图集背景，单图自动 Ken Burns 运镜，多图目录自动 GLSL 转场轮播（`--bg-image <file|dir>`）。
    - `video`：本地或 Pexels 视频背景（`--bg-video <file>` / `--bg-pexels-video`）。
  - **Visualizer**：5 种音频响应式可视化（`bars`、`ring`、`wave`、`particles`、`orb`）+ `none`。
  - **Lyric Stage**：8 种歌词样式（`scroll`、`karaoke`、`cinema`、`neon`、`float-3d`、`glitch`、`kinetic`、`typewriter`），统一由 Canvas2D 纹理渲染，保证中/日/韩/阿拉伯文（RTL 连字）与自定义 `.woff2` 清晰度一致。
  - **Transition**：12 种 GLSL 转场，分 3 组——`soft`（`fade` / `zoom-fade` / `blur-dissolve` / `wipe`）、`cool`（`swirl` / `ripple` / `cube-flip` / `radial`）、`hard`（`glitch-cut` / `pixelize` / `burn` / `flash`）。
  - **Post Effect**：4 种保留透明通道的后处理（`none`、`bloom`、`film`、`crt`），软件 WebGL 下自动将 `bloom` 降为 `none`（可用 `--no-gpu-fallback` 关闭降级）。
- **确定性 Audio Analysis 与单一时间基准**：`ffmpeg` 解码为 44.1 kHz 单声道 f32le PCM + 2048 点 Hann Radix-2 FFT + 64 对数频段，与渲染共用同一时间基准（`D = totalSamples / 44100`，`N = Math.ceil(D * fps)`），相同输入产出确定性帧序列。
- **多语言歌词与单次解析**：支持 LRC、增强 LRC（`<mm:ss.xx>`）、SRT 与 `LyricLine[]` JSON；在作业准备阶段单次解析歌词正文并识别语言（`ja` / `kr` / `zh_TW` / `zh_CN` / `ar` / `en`），同步驱动 `--font` 字体库与 Pexels 关键词生成；`--font` / `--font-scale` / `--font-fg-color` / `--font-bg-color` 在全部 8 种样式下语义一致。
- **零中间文件视频背景合成**：`--bg-video` 与 `--bg-pexels-video` 离线导出启用 `transparentBackdrop` 模式，由最终 `ffmpeg` 进程通过 `overlay=shortest=1:alpha=premultiplied` 单遍叠加，不落盘中间视频。
- **Pexels 智能素材（Asset Provider）**：支持 `--bg-pexels-image` / `--bg-pexels-video`（需 `scripts/api.key`，使用 OpenRouter `mistralai/mistral-nemo` 提取英文关键词），本地按关键词缓存于 `cache/pexels/` 并由 SQLite（`cache/usage.sqlite`）最少使用优先调度；引擎在末尾 1 秒统一绘制固定样式署名并在成片旁输出 `<output>.credits.md`。
- **零 React 本地实时预览（`--html`）**：仅监听 `127.0.0.1`，与离线导出共用同一 Three.js 引擎、CLI 语法（`cliGrammar.mjs`）、音频分析与本地素材白名单；支持实时热切换 Theme/各层/字体/配色/画幅，并一键复制等价 CLI 命令。

## Theme 初始搭配

| Theme | Backdrop | Visualizer | Lyric Stage | Transition | Post Effect |
| --- | --- | --- | --- | --- | --- |
| `neon`（默认） | `nebula` | `bars` | `neon` | `cool` | `bloom` |
| `cyberpunk` | `cyber-grid` | `ring` | `glitch` | `hard` | `crt` |
| `cinema` | `bokeh` | `none` | `cinema` | `soft` | `film` |
| `dreamy` | `aurora` | `particles` | `float-3d` | `soft` | `bloom` |
| `minimal` | `gradient` | `wave` | `scroll` | `soft` | `none` |
| `ktv` | `starfield` | `orb` | `karaoke` | `soft` | `none` |

## 前置条件

| 依赖 | 说明 | 必需 |
| --- | --- | --- |
| Node.js 22+ | 运行时（推荐 24 LTS，支持原生 TS 测试） | 是 |
| `ffmpeg` / `ffprobe` | PCM 音频解码、H.264/AAC 单遍编码与媒体探测 | 是 |
| 系统浏览器 | 本机 Chrome / Edge / Chromium（不自动下载；可用 `--browser` 或 `BROWSER_EXECUTABLE` 指定） | 是 |
| `scripts/api.key` | `pexels=` 与 `openrouter=` 密钥 | 仅 `--bg-pexels-*` |
| `font/` 目录 | 本地 `.woff2` 字体库（按语言分目录，未随仓库分发） | 仅 `--font` |

## 快速开始

### 1. 安装与构建

可直接运行一键安装脚本：

```bash
./install.sh
```

或手动安装（npm 工程根位于 `src/`）：

```bash
cd src
npm install
npm run build
```

### 2. 常用渲染命令

```bash
# 默认 neon Theme + 程序化背景
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --title "My Song"

# 指定 Theme 并单独覆盖部分层
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --theme cinema --visualizer bars --post bloom

# 单图（Ken Burns）或图片目录轮播（GLSL 转场）
node src/cli.mjs --audio song.mp3 --bg-image ./cover.jpg
node src/cli.mjs --audio song.mp3 --bg-image ./photos --bg-image-intvl 4 --transition cool

# 视频背景（透明前景单遍叠加）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --bg-video loop.mp4 --post crt

# Pexels 智能背景（输出成片与 <output>.credits.md）
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --bg-pexels-image

# 本地实时预览
node src/cli.mjs --audio song.mp3 --lyrics song.lrc --html
```

查看全部参数与枚举值：

```bash
node src/cli.mjs --help
```

> 已移除的 v1 参数（`--preset`、`--bg-anim`、`--debug-bg-anim`、`--debug-preset`）会立即报错并提示替代参数。

## 架构概览

核心代码集中在 `src/`（57 个核心源码文件 + 16 个测试文件，零 Remotion/React 依赖）：

```text
src/
  catalog.mjs               零依赖效果目录、6 套 Theme 与默认常量
  cliGrammar.mjs            前后端共享 CLI 语法解析、Theme 合并与双向命令格式化
  renderJob.mjs             不可变 Render Job 组装（音频分析、单次歌词解析、素材与字体解析）
  cli.mjs                   精简 CLI 入口（--html 实时预览 / 离线导出）
  langDetect.mjs            统一字符脚本与多语言检测（ja / kr / zh_TW / zh_CN / ar / en）
  pexelsBg.mjs              Pexels Asset Provider（OpenRouter 关键词、SQLite LRU 缓存与署名）
  audio/analyze.mjs         ffmpeg PCM 解码 + 2048 点 Hann Radix-2 FFT + 节拍特征
  lyrics/parseLyrics.mjs    LRC / 增强 LRC / SRT / JSON 解析、插值与时间偏移
  server/
    assetServer.mjs         127.0.0.1 HTTP 静态与本地素材白名单服务（支持 Range）
    engineHost.mjs          浏览器探测、WebGL2 校验、素材注册、预览宿主与 headless 会话
  export/exporter.mjs       Playwright 逐帧采集 + RGBA 管道直推 ffmpeg 单遍编码
  preview/                  零 React TypeScript 实时预览 UI 与状态管理
  engine/
    Engine.ts               Three.js 核心引擎（全量配置 diff 热更新、渲染循环与署名管理）
    attribution.ts          引擎内置末尾 1 秒结构化署名叠层
    sceneToolkit.ts         共享相机视锥、资源释放、混合模式与频谱工具集
    prng.ts                 确定性哈希与 PRNG
    registries/             5 个效果注册表（与 catalog.mjs 1:1 校验）
    backdrops/procedural/   8 种程序化 Backdrop
    backdrops/media/        统一 image（单图 Ken Burns + 12 种 GLSL 转场）与 video 预览传输层
    visualizers/            5 种音频 Visualizer + none
    lyrics/                 Canvas2D 文字烘焙、LyricStage 与 8 种歌词样式
    post/                   PostPipeline 与 4 种透明通道安全后处理
```

## 开发与验证

```bash
cd src
npm run typecheck   # TypeScript 严格类型检查
npm run build       # Vite 引擎与预览前端构建
npm test            # 单元、Headless WebGL2 渲染与 CLI E2E MP4 全量验证
```

## 相关文档

- **[INSTALL.md](INSTALL.md)**：系统依赖、安装细节、npm 脚本授权与密钥配置
- **[USAGE.md](USAGE.md)**：常用命令与完整参数说明
- **[docs/spec.md](docs/spec.md)**：Mutv v2 技术规格说明
- **[docs/adr/](docs/adr/)**：架构决策记录（ADR 0001–0004）

## 版权与许可

采用 [MITNC-1.1](LICENSE) 许可协议。底层依赖均为开源许可（Three.js、Vite、Playwright、better-sqlite3 等）；使用 `--bg-pexels-*` 获取的素材遵循 [Pexels 许可](https://www.pexels.com/license/)，项目已内置视频末尾署名与 `.credits.md` 作者清单。
