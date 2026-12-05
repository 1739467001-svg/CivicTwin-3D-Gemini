#!/bin/bash
set -euo pipefail

# 自动定位到当前 .command 脚本所在目录（civictwin-3d）
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================="
echo "  数图 CivicTwin 3D · 抽样验证 (前 500 张表)"
echo "  目录: $SCRIPT_DIR"
echo "=========================================="
echo ""

mkdir -p data

{
  echo "[Step 1/3] 抽样拉取前 5 页 (500 张表) 入 SQLite..."
  python3 scripts/ingest_catalog.py --max-pages 5

  echo ""
  echo "[Step 2/3] 执行字段清洗、8 大领域分类与洁净度评分..."
  python3 scripts/clean_and_classify.py

  echo ""
  echo "[Step 3/3] 执行 PII 敏感扫描并导出 3D 沙盘聚合快照..."
  python3 scripts/pii_scanner.py
} 2>&1 | tee data/sample_run.log

echo ""
echo "✅ 抽样验证全部完成！日志已保存至 data/sample_run.log"
echo "👉 下一步可双击运行：02_全量拉取与体检_23897张表.command"
echo ""
read -n 1 -s -r -p "按任意键关闭此窗口..."
echo ""
