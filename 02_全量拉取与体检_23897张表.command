#!/bin/bash
set -euo pipefail

# 自动定位到当前 .command 脚本所在目录（civictwin-3d）
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "=========================================="
echo "  数图 CivicTwin 3D · 全量拉取与体检 (23,897 张表)"
echo "  支持断点续传：如中途网络波动，直接再次双击即可续跑"
echo "  目录: $SCRIPT_DIR"
echo "=========================================="
echo ""

mkdir -p data

{
  echo "[Step 1/3] 全量分页拉取官方目录 (size=100, 共约 239 页)..."
  python3 scripts/ingest_catalog.py --size 100 --workers 4 --delay 0.12

  echo ""
  echo "[Step 2/3] 全库字段清洗、8 大领域分类、洁净度评分与 3D 空间标记..."
  python3 scripts/clean_and_classify.py

  echo ""
  echo "[Step 3/3] 全库 PII 敏感扫描、合规守卫规则生成与 3D 快照导出..."
  python3 scripts/pii_scanner.py
} 2>&1 | tee data/full_run.log

echo ""
echo "✅ 全量拉取与 L1-L3 体检全部完成！"
echo "📊 产出文件："
echo "   - data/civictwin.db          (全量 SQLite 数据库)"
echo "   - data/catalog_summary.json  (全库基础统计画像)"
echo "   - data/l2_clean_report.json  (8 大领域与 A 类 3D 标杆表)"
echo "   - data/3d_map_snapshot.json  (前端 3D 沙盘直接消费快照)"
echo "   - data/full_run.log          (完整运行日志)"
echo ""
read -n 1 -s -r -p "按任意键关闭此窗口..."
echo ""
