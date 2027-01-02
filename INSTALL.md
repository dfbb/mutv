# INSTALL — 安装指南

Mutv v2 的 npm 工程根在 **`src/`**（`"type": "module"`，无 Remotion / React 依赖）。

## 1. 系统要求

- **操作系统**：macOS / Linux（Windows 建议 WSL2）
- **Node.js**：>= 22（推荐 Node 24 LTS，支持原生 TS 剥离测试）
- **ffmpeg / ffprobe**：必须在 `PATH` 中（用于 PCM 音频分析、H.264/AAC 编码与媒体探测）
- **浏览器**：本机已安装 Chrome、Edge 或 Chromium 即可（不自动下载浏览器；可用 `--browser` 或 `BROWSER_EXECUTABLE` 指定）

## 2. 安装依赖与构建

```bash
cd src
npm install
npm run build
```

- 核心依赖：`three`、`@types/three`、`vite`、`typescript`、`playwright-core`、`better-sqlite3`、`pexels`。
- 若 npm 12 提示拦截 `better-sqlite3` 原生安装脚本，可在 `src/` 下执行：

```bash
npm install-scripts approve better-sqlite3 && npm rebuild better-sqlite3
```

## 3. 可选配置

- **Pexels 智能背景**：仅在使用 `--bg-pexels-image` 或 `--bg-pexels-video` 时需要 `scripts/api.key`：
  ```env
  pexels=YOUR_PEXELS_API_KEY
  openrouter=YOUR_OPENROUTER_API_KEY
  ```
- **本地 `.woff2` 字体库**：放在仓库根 `font/<lang>/`（`en`、`zh_CN`、`zh_TW`、`kr`、`ja`、`ar`），未传 `--font` 时使用系统字体 stack。
- **Linux 中文字体**：未指定 `--font` 时 CLI 会检查并提示/尝试安装 `fonts-noto-cjk`。

## 4. 验证安装

```bash
cd src
npm run typecheck && npm run build && npm test
```

如需回退旧版 Remotion 代码：`git checkout v1-remotion`。
