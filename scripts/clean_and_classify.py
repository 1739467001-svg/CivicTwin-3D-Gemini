#!/usr/bin/env python3
"""
L2: 字段抽取、脏数据噪声识别、8 大城市治理领域分类、表级洁净度评分(0-100)与空间属性标记。

纯 Python 标准库，直接读取 data/civictwin.db 中的 raw_tables，
写入 table_columns 并更新 raw_tables 的 domain_tag / hygiene_score / spatial_flag 等字段。

用法：
  python3 scripts/clean_and_classify.py
"""
from __future__ import annotations

import collections
import json
import re
from typing import Any

from db_schema import DATA_DIR, DB_PATH, init_db

# 1. 噪声字段识别规则（ODS/CDS 同步技术字段 + 无语义备用字段）
BACKUP_PATTERNS = [
    re.compile(r"备用字段", re.I),
    re.compile(r"预留字段", re.I),
    re.compile(r"扩展字段", re.I),
    re.compile(r"^(ext|reserve|backup|tmp|temp)_?\d*$", re.I),
]

ODS_SYNC_PATTERNS = [
    re.compile(r"I\s*插入\s*U\s*更新\s*D\s*删除"),
    re.compile(r"(CDS|ODS)源表", re.I),
    re.compile(r"是否更新(前|后)数据"),
    re.compile(r"数据仓数据记录时间|数据入仓时间|数据记录时间|同步时间"),
    re.compile(r"唯一自增序列号|删除标记|操作标记|转登记标记"),
]

# 2. 8 大城市治理与民生主题关键词词典
DOMAIN_KEYWORDS: dict[str, list[str]] = {
    "交通基建": [
        "交通", "高速", "公路", "桥梁", "隧道", "道路", "公交", "地铁", "轨交", "港口",
        "航运", "水运", "客运", "货运", "物流", "车辆", "驾驶", "停车", "充电桩", "民航", "铁路",
    ],
    "商贸流通": [
        "商贸", "商务", "出口", "进口", "通关", "海关", "外贸", "跨境", "消费", "市场",
        "批发", "零售", "电商", "金融", "银行", "税务", "财政", "价格", "供应链", "大宗",
    ],
    "生态环保": [
        "环保", "生态", "环境", "空气", "水质", "气象", "天气", "水库", "河道", "水利",
        "污染", "排放", "固废", "垃圾", "森林", "林业", "绿化", "自然资源", "地质", "海洋", "碳",
    ],
    "医疗健康": [
        "医疗", "卫生", "健康", "医院", "诊所", "药品", "药监", "医保", "疾控", "疫苗",
        "医师", "护士", "病历", "门诊", "住院", "卫健", "食品药品", "体检", "急救",
    ],
    "基层治理": [
        "行政处罚", "执法", "司法", "公安", "消防", "应急", "安全", "信访", "政务", "办案",
        "证据", "社区", "街道", "网格", "民政", "社会组织", "基金会", "婚姻", "户籍", "信用", "监管",
    ],
    "企服资质": [
        "企业", "公司", "法人", "工商", "市场监管", "资质", "许可", "审批", "建筑", "施工",
        "房地产", "园区", "科创", "高企", "专利", "商标", "知识产权", "招投标", "采购", "工业", "制造",
    ],
    "文体旅游": [
        "文旅", "旅游", "景区", "公园", "博物馆", "图书馆", "文化", "体育", "场馆", "非遗",
        "文物", "酒店", "民宿", "演出", "电影", "广电", "景点", "书店", "艺术",
    ],
    "民生保障": [
        "教育", "学校", "幼儿园", "高校", "学生", "教师", "就业", "社保", "养老", "公积金",
        "住房", "保障房", "救助", "低保", "残联", "慈善", "公益", "水电", "燃气", "便民", "人口", "农业", "农村",
    ],
}

# 3. 强空间/物理实体属性关键词（用于筛选适合做 3D 数字孪生沙盘的标杆表）
SPATIAL_KEYWORDS = [
    "经度", "纬度", "坐标", "地理", "空间", "桥梁", "道路", "隧道", "路段", "桩号",
    "公园", "景区", "场馆", "医院", "学校", "充电", "停车场", "站点", "水库", "河道",
    "监测点", "地址", "位置", "楼宇", "园区", "网格", "行政区划", "杭州",
]

DESC_COL_RE = re.compile(r"涵盖了(.+?)等核心业务字段")
INST_COL_RE = re.compile(r"包含(.+?)等信息")


def extract_columns(description: str, instruction: str) -> list[str]:
    text = ""
    m = DESC_COL_RE.search(description or "")
    if m:
        text = m.group(1)
    else:
        m2 = INST_COL_RE.search(instruction or "")
        if m2:
            text = m2.group(1)
    if not text:
        return []
    raw_parts = re.split(r"[,，、;；]+", text)
    cols = [p.strip() for p in raw_parts if p and p.strip()]
    return cols


def detect_noise(col_name: str) -> tuple[int, str]:
    for pat in BACKUP_PATTERNS:
        if pat.search(col_name):
            return 1, "backup_field"
    for pat in ODS_SYNC_PATTERNS:
        if pat.search(col_name):
            return 1, "ods_sync"
    return 0, ""


def classify_domain(title: str, provider: str, description: str) -> str:
    scores: dict[str, int] = {}
    t = title or ""
    p = provider or ""
    d = (description or "")[:300]
    for domain, kws in DOMAIN_KEYWORDS.items():
        score = 0
        for kw in kws:
            if kw in t:
                score += 4
            if kw in p:
                score += 3
            if kw in d:
                score += 1
        if score > 0:
            scores[domain] = score
    if not scores:
        return "综合政务"
    return max(scores.items(), key=lambda x: x[1])[0]


def compute_hygiene_score(
    total_cols: int,
    backup_cols: int,
    ods_cols: int,
    data_count: int,
    crawl_status: str,
) -> float:
    score = 100.0
    if total_cols == 0:
        score -= 20.0
    else:
        backup_ratio = backup_cols / total_cols
        ods_ratio = ods_cols / total_cols
        score -= min(40.0, backup_ratio * 120.0)
        score -= min(30.0, ods_ratio * 90.0)
    if data_count <= 0:
        score -= 20.0
    if crawl_status and crawl_status != "success":
        score -= 15.0
    return round(max(0.0, min(100.0, score)), 1)


def detect_spatial_flag(title: str, cols: list[str], region_name: str) -> int:
    blob = (title or "") + " " + " ".join(cols)
    hits = sum(1 for kw in SPATIAL_KEYWORDS if kw in blob)
    if hits >= 2 or any(k in blob for k in ("经度", "纬度", "坐标", "桥梁", "停车场", "充电", "监测点")):
        return 1
    return 0


def main() -> None:
    conn = init_db(DB_PATH)
    rows = conn.execute(
        "SELECT source_code, title, provider, description, instruction, data_count, crawl_status, region_name FROM raw_tables"
    ).fetchall()

    if not rows:
        print("[WARN] raw_tables 为空，请先运行 python3 scripts/ingest_catalog.py")
        conn.close()
        return

    print(f"[L2] 开始处理 {len(rows):,} 张表的字段抽取、噪声识别、8大领域分类与洁净度打分...")
    conn.execute("DELETE FROM table_columns")

    col_batch: list[tuple[Any, ...]] = []
    update_batch: list[tuple[Any, ...]] = []

    domain_counter = collections.Counter()
    total_cols_all = 0
    total_noise_all = 0
    spatial_tables = 0

    for row in rows:
        sc = row["source_code"]
        cols = extract_columns(row["description"], row["instruction"])
        backup_cnt = 0
        ods_cnt = 0
        for c_name in cols:
            is_noise, noise_type = detect_noise(c_name)
            if noise_type == "backup_field":
                backup_cnt += 1
            elif noise_type == "ods_sync":
                ods_cnt += 1
            col_batch.append((sc, c_name, is_noise, noise_type))

        noise_cnt = backup_cnt + ods_cnt
        total_cols_all += len(cols)
        total_noise_all += noise_cnt

        domain = classify_domain(row["title"], row["provider"], row["description"])
        domain_counter[domain] += 1

        hygiene = compute_hygiene_score(
            total_cols=len(cols),
            backup_cols=backup_cnt,
            ods_cols=ods_cnt,
            data_count=row["data_count"] or 0,
            crawl_status=row["crawl_status"] or "",
        )
        sp_flag = detect_spatial_flag(row["title"], cols, row["region_name"] or "")
        spatial_tables += sp_flag

        update_batch.append((domain, hygiene, sp_flag, len(cols), noise_cnt, sc))

    conn.executemany(
        "INSERT INTO table_columns (source_code, col_name, is_noise, noise_type) VALUES (?, ?, ?, ?)",
        col_batch,
    )
    conn.executemany(
        """
        UPDATE raw_tables
        SET domain_tag = ?, hygiene_score = ?, spatial_flag = ?, col_count = ?, noise_col_count = ?
        WHERE source_code = ?
        """,
        update_batch,
    )
    conn.commit()

    avg_hygiene = conn.execute("SELECT ROUND(AVG(hygiene_score), 1) FROM raw_tables").fetchone()[0]
    top_spatial_a = conn.execute(
        """
        SELECT source_code, title, provider, region_name, data_count, hygiene_score, domain_tag
        FROM raw_tables
        WHERE open_type = 'A' AND spatial_flag = 1 AND data_count > 0
        ORDER BY hygiene_score DESC, data_count DESC
        LIMIT 15
        """
    ).fetchall()

    print("\n========== L2 清洗与 8 大领域分类完成 ==========")
    print(f"累计抽取字段总数: {total_cols_all:,} | 识别噪声字段(备用/ODS): {total_noise_all:,}")
    print(f"全库平均洁净度分: {avg_hygiene} / 100 | 强空间/3D 候选表: {spatial_tables:,} 张")
    print("\n[8 大城市治理领域分布]")
    for dom, cnt in domain_counter.most_common():
        print(f"  - {dom}: {cnt:,} 张")

    print("\n[Top 10 A 类无条件开放 · 3D 空间孪生标杆候选表]")
    for r in top_spatial_a[:10]:
        print(
            f"  - [{r['domain_tag']}] {r['title']} ({r['source_code']}) | "
            f"{r['provider']} | 行数={r['data_count']:,} | 洁净度={r['hygiene_score']}"
        )

    out = {
        "total_tables": len(rows),
        "total_columns": total_cols_all,
        "total_noise_columns": total_noise_all,
        "avg_hygiene_score": avg_hygiene,
        "spatial_tables_count": spatial_tables,
        "domain_distribution": dict(domain_counter.most_common()),
        "top_spatial_a_candidates": [dict(r) for r in top_spatial_a],
    }
    (DATA_DIR / "l2_clean_report.json").write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    conn.close()
    print(f"\n报告已导出: {DATA_DIR / 'l2_clean_report.json'}")


if __name__ == "__main__":
    main()
