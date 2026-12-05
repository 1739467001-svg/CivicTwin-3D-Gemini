#!/usr/bin/env python3
"""
L3: PII 敏感字段扫描、协议驱动合规守卫规则生成，以及 3D 数字孪生沙盘聚合快照导出。

纯 Python 标准库。运行前提：已依次执行 ingest_catalog.py 和 clean_and_classify.py。
输出：
- 更新 table_columns 表的 pii_level / pii_category / guard_action / policy_ref
- 更新 raw_tables 表的 risk_level (HIGH / MEDIUM / LOW) 与 pii_col_count
- 导出 data/3d_map_snapshot.json（前端 Three.js 3D 沙盘直接消费）

用法：
  python3 scripts/pii_scanner.py
"""
from __future__ import annotations

import collections
import json
import re
from typing import Any

from db_schema import DATA_DIR, DB_PATH, init_db

# 三级敏感字段规则库（结合《浙江省数据开放平台数据开放授权许可使用协议》与实测表结构）
PII_RULES: list[tuple[int, str, re.Pattern[str], str]] = [
    (
        3,
        "security_cred",
        re.compile(r"公钥证书|签名值|签名hash|签名时间戳|oss地址|私钥|密钥|password|密码|token", re.I),
        "安全红线：禁止将加密证书、签名凭证或内部存储路径暴露给大模型或外部接口",
    ),
    (
        2,
        "personal_pii",
        re.compile(
            r"身份证|证件号码|证件号|手机号|联系人手机|联系人电话|联系电话|联系方式|住所电话|"
            r"家庭住址|居住地址|银行卡|银行账号|个人姓名|法人_证件|法人_联系方式",
            re.I,
        ),
        "隐私红线：个人/联系人敏感信息（PII）在受限开放(B类)表中禁止明文出库，必须拦截或不可逆脱敏",
    ),
    (
        1,
        "corp_sensitive",
        re.compile(
            r"法人_姓名|法定代表人|统一社会信用代码|统一信用代码|营业执照|组织机构代码|注册资本|税务|验资",
            re.I,
        ),
        "商密合规：法人与企业登记敏感字段须遵循开放分级边界，B类表需脱敏并强制标注数据出处",
    ),
]


def evaluate_column(col_name: str, open_type: str, is_noise: int) -> tuple[int, str, str, str]:
    if is_noise:
        return 0, "noise_filtered", "Block", "数据清洗规则：自动剔除无语义备用字段或 ODS/CDS 同步噪声"

    for level, category, pattern, policy in PII_RULES:
        if pattern.search(col_name):
            if level == 3:
                return level, category, "Block", policy
            if level == 2:
                action = "Block" if open_type == "B" else "Mask"
                return level, category, action, policy
            if level == 1:
                action = "Mask" if open_type == "B" else "Require Citation"
                return level, category, action, policy

    if open_type == "A":
        return 0, "public_safe", "Allow", "无条件开放(A类)：可安全调用，输出强制附带 sourceCode 溯源署名"
    return 0, "restricted_general", "Require Citation", "受限开放(B类)：允许在合规沙箱内聚合分析，严禁二次分发与篡改"


def main() -> None:
    conn = init_db(DB_PATH)

    tables_open = dict(conn.execute("SELECT source_code, open_type FROM raw_tables").fetchall())
    cols = conn.execute("SELECT id, source_code, col_name, is_noise FROM table_columns").fetchall()

    if not tables_open:
        print("[WARN] raw_tables 为空，请先运行 ingest_catalog.py 和 clean_and_classify.py")
        conn.close()
        return

    print(f"[L3] 正在扫描 {len(cols):,} 个字段（覆盖 {len(tables_open):,} 张表）的 PII 与合规守卫策略...")

    col_updates: list[tuple[Any, ...]] = []
    table_pii_counts: dict[str, int] = collections.defaultdict(int)
    table_max_level: dict[str, int] = collections.defaultdict(int)
    action_counter = collections.Counter()
    category_counter = collections.Counter()

    for row in cols:
        sc = row["source_code"]
        ot = (tables_open.get(sc) or "B").upper()
        level, cat, action, policy = evaluate_column(row["col_name"], ot, row["is_noise"])
        col_updates.append((level, cat, action, policy, row["id"]))
        action_counter[action] += 1
        category_counter[cat] += 1
        if level > 0:
            table_pii_counts[sc] += 1
            if level > table_max_level[sc]:
                table_max_level[sc] = level

    conn.executemany(
        """
        UPDATE table_columns
        SET pii_level = ?, pii_category = ?, guard_action = ?, policy_ref = ?
        WHERE id = ?
        """,
        col_updates,
    )

    table_updates: list[tuple[Any, ...]] = []
    risk_counter = collections.Counter()
    for sc, ot in tables_open.items():
        pii_cnt = table_pii_counts.get(sc, 0)
        max_lvl = table_max_level.get(sc, 0)
        if max_lvl >= 2 or (ot == "B" and pii_cnt >= 3):
            risk = "HIGH"
        elif max_lvl == 1 or ot == "B":
            risk = "MEDIUM"
        else:
            risk = "LOW"
        risk_counter[risk] += 1
        table_updates.append((risk, pii_cnt, sc))

    conn.executemany(
        "UPDATE raw_tables SET risk_level = ?, pii_col_count = ? WHERE source_code = ?",
        table_updates,
    )
    conn.commit()

    # 导出前端 3D 数字孪生沙盘聚合快照
    domain_3d = [
        dict(r)
        for r in conn.execute(
            """
            SELECT
                domain_tag,
                COUNT(*) AS total_tables,
                SUM(CASE WHEN open_type='A' THEN 1 ELSE 0 END) AS open_a_count,
                SUM(CASE WHEN open_type='B' THEN 1 ELSE 0 END) AS open_b_count,
                SUM(CASE WHEN risk_level='HIGH' THEN 1 ELSE 0 END) AS high_risk_count,
                SUM(CASE WHEN spatial_flag=1 THEN 1 ELSE 0 END) AS spatial_count,
                ROUND(AVG(hygiene_score), 1) AS avg_hygiene,
                SUM(COALESCE(data_count, 0)) AS total_rows
            FROM raw_tables
            GROUP BY domain_tag
            ORDER BY total_tables DESC
            """
        ).fetchall()
    ]

    top_b_compliance_demos = [
        dict(r)
        for r in conn.execute(
            """
            SELECT source_code, title, provider, domain_tag, data_count, hygiene_score,
                   noise_col_count, pii_col_count, risk_level
            FROM raw_tables
            WHERE open_type = 'B' AND pii_col_count > 0
            ORDER BY pii_col_count DESC, noise_col_count DESC, data_count DESC
            LIMIT 15
            """
        ).fetchall()
    ]

    top_a_spatial_demos = [
        dict(r)
        for r in conn.execute(
            """
            SELECT source_code, title, provider, domain_tag, region_name, data_count,
                   hygiene_score, col_count
            FROM raw_tables
            WHERE open_type = 'A' AND spatial_flag = 1 AND data_count > 0
            ORDER BY hygiene_score DESC, data_count DESC
            LIMIT 15
            """
        ).fetchall()
    ]

    snapshot = {
        "global_stats": {
            "total_tables": len(tables_open),
            "total_columns_scanned": len(cols),
            "risk_distribution": dict(risk_counter),
            "guard_action_distribution": dict(action_counter),
            "pii_category_distribution": dict(category_counter),
        },
        "domains_3d": domain_3d,
        "demo_benchmarks": {
            "a_class_spatial": top_a_spatial_demos,
            "b_class_compliance": top_b_compliance_demos,
        },
    }
    snap_path = DATA_DIR / "3d_map_snapshot.json"
    snap_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=2), encoding="utf-8")
    conn.close()

    print("\n========== L3 PII 扫描与合规守卫完成 ==========")
    print(f"表级风险分布: {dict(risk_counter)}")
    print(f"字段级守卫动作: {dict(action_counter)}")
    print(f"敏感类型命中: {dict(category_counter)}")
    print("\n[Top 5 高敏 B 类合规熔断演示标杆表]")
    for r in top_b_compliance_demos[:5]:
        print(
            f"  - {r['title']} ({r['source_code']}) | PII字段={r['pii_col_count']} | "
            f"噪声字段={r['noise_col_count']} | 洁净度={r['hygiene_score']}"
        )
    print(f"\n3D 沙盘聚合快照已导出: {snap_path}")


if __name__ == "__main__":
    main()
