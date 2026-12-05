#!/usr/bin/env python3
"""
L4: 跨表关联键挖掘脚本 (scripts/mine_relations.py)
基于 table_columns 中已抽取的 223,670 个真实字段，识别可跨部门关联的标准关联键
（如 统一社会信用代码、行政区划编码、经度/纬度、企业名称、监测站点等），
写入 SQLite 的 table_relations 表并输出跨表知识图谱摘要 data/relations_summary.json。

纯 Python 3 标准库。
"""
from __future__ import annotations

import collections
import json
import re
from typing import Any

from db_schema import DATA_DIR, DB_PATH, init_db

STANDARD_JOIN_KEYS: list[tuple[str, re.Pattern[str], float]] = [
    ("统一社会信用代码", re.compile(r"统一社会信用代码|统一信用代码"), 0.96),
    ("行政区划编码", re.compile(r"行政区划编码|行政区划代码|地区编码|区划代码"), 0.92),
    ("经纬度空间坐标", re.compile(r"经度|纬度|空间坐标|GPS"), 0.94),
    ("企业/机构主体名称", re.compile(r"企业名称|单位名称|机构名称|基金会名称"), 0.85),
    ("时间区间/日期", re.compile(r"时间区间|统计日期|监测时间|采集时间|发布日期"), 0.78),
]


def main() -> None:
    conn = init_db(DB_PATH)
    rows = conn.execute(
        """
        SELECT tc.source_code, tc.col_name, rt.open_type, rt.domain_tag, rt.data_count, rt.hygiene_score
        FROM table_columns tc
        JOIN raw_tables rt ON rt.source_code = tc.source_code
        WHERE tc.is_noise = 0
        """
    ).fetchall()

    if not rows:
        print("[WARN] table_columns 为空，请先运行 L1-L3 脚本")
        conn.close()
        return

    # key_name -> list of (source_code, open_type, domain_tag, data_count, hygiene_score)
    buckets: dict[str, dict[str, tuple[str, str, int, float]]] = {k: {} for k, _, _ in STANDARD_JOIN_KEYS}

    for r in rows:
        col = r["col_name"]
        sc = r["source_code"]
        for key_name, pat, _ in STANDARD_JOIN_KEYS:
            if pat.search(col):
                buckets[key_name][sc] = (r["open_type"], r["domain_tag"], r["data_count"] or 0, r["hygiene_score"] or 0.0)

    conn.execute("DELETE FROM table_relations")
    rel_batch: list[tuple[Any, ...]] = []
    summary_stats: dict[str, Any] = {}

    for key_name, _, conf in STANDARD_JOIN_KEYS:
        tables = buckets[key_name]
        # 优先选取跨不同领域的高质量、高行数表构建代表性关联对（避免全排列爆炸）
        ranked = sorted(
            tables.items(),
            key=lambda kv: (0 if kv[1][0] == "A" else 1, -kv[1][3], -kv[1][2]),
        )[:40]

        pair_count = 0
        for i in range(len(ranked)):
            sc_a, meta_a = ranked[i]
            for j in range(i + 1, min(i + 8, len(ranked))):
                sc_b, meta_b = ranked[j]
                if meta_a[1] != meta_b[1]:  # 跨领域联结更有数据挖掘价值
                    rel_batch.append((sc_a, sc_b, key_name, conf))
                    pair_count += 1
                    if pair_count >= 120:
                        break
            if pair_count >= 120:
                break

        summary_stats[key_name] = {
            "tables_with_key": len(tables),
            "a_class_tables": sum(1 for v in tables.values() if v[0] == "A"),
            "cross_domain_pairs_mined": pair_count,
            "confidence": conf,
        }

    conn.executemany(
        "INSERT INTO table_relations (source_a, source_b, join_key, confidence) VALUES (?, ?, ?, ?)",
        rel_batch,
    )
    conn.commit()
    conn.close()

    out_path = DATA_DIR / "relations_summary.json"
    out_path.write_text(json.dumps(summary_stats, ensure_ascii=False, indent=2), encoding="utf-8")

    print("========== L4 跨表关联键挖掘完成 ==========")
    for k, st in summary_stats.items():
        print(
            f"  - [{k}] 命中 {st['tables_with_key']:,} 张表 (A类 {st['a_class_tables']:,}) "
            f"| 挖掘跨领域关联对 {st['cross_domain_pairs_mined']} 组"
        )
    print(f"结果已写入 table_relations 及 {out_path}")


if __name__ == "__main__":
    main()
