#!/bin/bash
set -euo pipefail

# 数图 · CivicTwin 3D —— 一键打开路演沙盘
# 优先用 file:// 直接打开（零依赖、断网可用）；失败则回退到本地静态服务器。

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

INDEX="$SCRIPT_DIR/frontend/index.html"

if [ ! -f "$INDEX" ]; then
  echo "❌ 未找到 $INDEX"
  exit 1
fi

echo "=========================================="
echo "  数图 · CivicTwin 3D —— 路演沙盘"
echo "=========================================="
echo ""
echo "正在用默认浏览器打开（file:// 模式，断网可用）…"
open "$INDEX" || true

echo ""
echo "若浏览器未自动打开，或想用本地服务器模式："
echo "  python3 -m http.server 8791 --bind 127.0.0.1 --directory frontend"
echo "  然后访问 http://127.0.0.1:8791/"
echo ""
echo "现场提示："
echo "  · 右上角「5 分钟路演导览」可自动播放 8 幕"
echo "  · 方向键 ← → 或空格可切换导览步骤，Esc 退出"
echo "  · 治理前/治理后切换是全场最强的视觉对比镜头"
