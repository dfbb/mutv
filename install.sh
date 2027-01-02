#!/usr/bin/env bash
#
# install.sh — 一键安装 Mutv v2 依赖与构建渲染引擎
#
# 完成：
#   1. 检查 Node.js 版本（需 22+）
#   2. cd src && npm install && npm run build
#   3. 检查必需依赖 ffmpeg / ffprobe
#   4. 检查系统浏览器（Chrome / Edge / Chromium，不自动下载）
#   5. 若缺 scripts/api.key 则生成模板（仅 --bg-pexels-* 使用）
#
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

bold() { printf '\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '\033[32m✓\033[0m %s\n' "$1"; }
warn() { printf '\033[33m!\033[0m %s\n' "$1"; }
err()  { printf '\033[31m✗\033[0m %s\n' "$1" >&2; }

bold "[1/5] 检查 Node.js"
if ! command -v node >/dev/null 2>&1; then
  err "未找到 node。请先安装 Node.js 22+（推荐 24 LTS）。"
  exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 22 ]; then
  err "Node 版本过低（当前 $(node -v)），需要 22 或更高。"
  exit 1
fi
ok "Node $(node -v)"

bold "[2/5] 安装依赖并构建引擎（src/）"
( cd src && npm install && npm run build )
ok "依赖安装与 Vite 构建完成"

bold "[3/5] 检查必需依赖 ffmpeg / ffprobe"
MISSING_MEDIA=0
if command -v ffmpeg >/dev/null 2>&1; then
  ok "ffmpeg 已安装"
else
  err "未找到 ffmpeg。请先安装（macOS: brew install ffmpeg / Debian/Ubuntu: sudo apt install ffmpeg）。"
  MISSING_MEDIA=1
fi
if command -v ffprobe >/dev/null 2>&1; then
  ok "ffprobe 已安装"
else
  err "未找到 ffprobe。请先安装（随 ffmpeg 提供）。"
  MISSING_MEDIA=1
fi
if [ "$MISSING_MEDIA" -ne 0 ]; then
  exit 1
fi

bold "[4/5] 检查系统浏览器（Chrome / Edge / Chromium）"
BROWSER_FOUND=0
for bin in google-chrome google-chrome-stable chromium chromium-browser microsoft-edge microsoft-edge-stable; do
  if command -v "$bin" >/dev/null 2>&1; then
    ok "发现浏览器: $bin"
    BROWSER_FOUND=1
    break
  fi
done
if [ "$BROWSER_FOUND" -eq 0 ]; then
  for p in \
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" \
    "/Applications/Chromium.app/Contents/MacOS/Chromium"; do
    if [ -x "$p" ]; then
      ok "发现浏览器: $p"
      BROWSER_FOUND=1
      break
    fi
  done
fi
if [ "$BROWSER_FOUND" -eq 0 ]; then
  warn "未检测到系统 Chrome/Edge/Chromium。请安装浏览器，或运行时传 --browser / 设置 BROWSER_EXECUTABLE。"
fi

bold "[5/5] Pexels 密钥模板（可选）"
if [ -f scripts/api.key ]; then
  ok "scripts/api.key 已存在，跳过"
else
  mkdir -p scripts
  cat > scripts/api.key <<'EOF'
pexels=
openrouter=
EOF
  ok "已生成 scripts/api.key 模板（仅 --bg-pexels-* 使用）"
fi

echo
bold "安装完成"
echo "离线渲染："
echo "  node src/cli.mjs --audio song.mp3 --lyrics song.lrc --title \"歌名\""
echo "实时预览："
echo "  node src/cli.mjs --audio song.mp3 --lyrics song.lrc --html"
echo "更多见 README.md / INSTALL.md / USAGE.md"
