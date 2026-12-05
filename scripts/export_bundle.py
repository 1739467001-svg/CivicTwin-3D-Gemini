#!/usr/bin/env python3
"""从 data/civictwin.db 导出前端 Three.js 3D 沙盘所需的真实全库数据包 frontend/data/bundle.json。"""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DATA_DIR = BASE_DIR / "frontend" / "data"
sys.path.insert(0, str(BASE_DIR / "scripts"))
from db_schema import DB_PATH, get_conn  # noqa: E402

REGION_COORDS: dict[str, tuple[float, float, str]] = {
    "浙江省": (-0.6, -2.1, "省级数据总枢（厅局直供）"),
    "杭州市": (-2.4, -1.0, "省会 · 数字经济核心（100% A类）"),
    "湖州市": (-2.1, -3.5, "浙北生态节点（100% A类）"),
    "嘉兴市": (0.7, -3.3, "环沪科创走廊（100% A类）"),
    "绍兴市": (0.4, -0.8, "浙东交通枢纽（100% A类）"),
    "宁波市": (3.1, -0.6, "港口商贸枢纽（100% A类）"),
    "舟山市": (5.0, -1.6, "海洋经济群岛（100% A类）"),
    "金华市": (-1.5, 1.5, "浙中商贸物流（100% A类）"),
    "衢州市": (-4.4, 1.9, "浙西四省边际（100% A类）"),
    "台州市": (2.5, 2.1, "先进制造湾区（100% A类）"),
    "丽水市": (-2.2, 4.0, "生态绿水青山（100% A类）"),
    "温州市": (1.2, 4.4, "民营经济高地（100% A类）"),
}

PRESETS = [
    {
        "id": "traffic",
        "label": "杭州出行与高速桥梁安全",
        "question": "杭州网约车出行与高速桥梁通行安全监测有哪些高可靠数据源？",
        "focus_region": "杭州市",
        "a_codes": [
            "jumMV/2023081410045641959",
            "jumMV/2023081020114447629",
            "S330000TAB0220200424000030",
        ],
        "b_codes": ["S330000TAB0320230117000001"],
        "join_keys": ["行政区划编码", "路段/桩号", "时间戳/日期"],
        "insight": "杭州市 3,686 张本地表 100% 为 A 类无条件开放，可直接调用富阳网约车亿级运行数据与省交通厅高速桥梁表做 3D 空间联动；涉及放射物品道路运输通行证（省级 B 类）时，守卫自动拦截 16 个敏感字段。",
    },
    {
        "id": "compliance",
        "label": "建筑/基金会 AI 信用尽调（B类熔断）",
        "question": "面向杭州建筑企业与公益基金会的 AI 信用尽调助手如何避免泄露隐私？",
        "focus_region": "浙江省",
        "a_codes": ["S330000TAB0220200424000030"],
        "b_codes": [
            "S330000TAB0320250727000002",
            "S330000TAB0320210619000008",
            "S330000TAB0320210520000002",
        ],
        "join_keys": ["统一社会信用代码", "行政区划编码", "企业/机构名称"],
        "insight": "省级 B 类受限表包含大量个人证件号、联系人手机、数字签名公钥证书及 ODS 备用字段；DataPipe 守卫在入模前强制剥离噪声字段并执行 Block/Mask 熔断，仅向 Agent 放行合规脱敏视图。",
    },
    {
        "id": "ecology",
        "label": "杭州生态水文与气象选品",
        "question": "想做杭州生态环保与防汛气象 OPC 小程序，有哪些亿级免授权 A 类表？",
        "focus_region": "杭州市",
        "a_codes": [
            "F7zme/20221205103039394244",
            "3iMbU/20210906165335366897",
            "9fagh/2024072416362171569",
            "S330000TAB0220210128000007",
        ],
        "b_codes": [],
        "join_keys": ["监测站点ID", "行政区划编码", "监测时间"],
        "insight": "西湖、临安、淳安等区县已开放数十亿行高频降雨、水库水情与空气水质监测数据，洁净度均达 100 分且 100% 无条件开放（A类），是 OPC 团队零合规阻力冷启动的黄金数据源。",
    },
]


def main() -> None:
    conn = get_conn(DB_PATH)

    total = conn.execute("SELECT COUNT(*) FROM raw_tables").fetchone()[0]
    open_a = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE open_type='A'").fetchone()[0]
    open_b = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE open_type='B'").fetchone()[0]
    spatial_cnt = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE spatial_flag=1").fetchone()[0]
    avg_hyg = conn.execute("SELECT ROUND(AVG(hygiene_score), 1) FROM raw_tables").fetchone()[0] or 0.0
    total_cols = conn.execute("SELECT COUNT(*) FROM table_columns").fetchone()[0]
    noise_cols = conn.execute("SELECT COUNT(*) FROM table_columns WHERE is_noise=1").fetchone()[0]
    block_cols = conn.execute("SELECT COUNT(*) FROM table_columns WHERE guard_action='Block'").fetchone()[0]
    mask_cols = conn.execute("SELECT COUNT(*) FROM table_columns WHERE guard_action='Mask'").fetchone()[0]
    high_risk = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE risk_level='HIGH'").fetchone()[0]

    regions_3d = []
    for r in conn.execute(
        """
        SELECT region_name, COUNT(*) AS total_tables,
               SUM(CASE WHEN open_type='A' THEN 1 ELSE 0 END) AS open_a,
               SUM(CASE WHEN open_type='B' THEN 1 ELSE 0 END) AS open_b,
               SUM(CASE WHEN risk_level='HIGH' THEN 1 ELSE 0 END) AS high_risk,
               SUM(CASE WHEN spatial_flag=1 THEN 1 ELSE 0 END) AS spatial_count,
               ROUND(AVG(hygiene_score), 1) AS avg_hygiene,
               SUM(COALESCE(noise_col_count, 0)) AS noise_cols,
               SUM(COALESCE(pii_col_count, 0)) AS pii_cols
        FROM raw_tables
        GROUP BY region_name
        ORDER BY total_tables DESC
        """
    ).fetchall():
        name = r["region_name"] or ""
        if name not in REGION_COORDS:
            continue
        x, z, tag = REGION_COORDS[name]
        regions_3d.append(
            {
                "name": name,
                "x": x,
                "z": z,
                "tag": tag,
                "total_tables": r["total_tables"],
                "open_a": r["open_a"],
                "open_b": r["open_b"],
                "open_a_pct": round(r["open_a"] / max(1, r["total_tables"]) * 100, 1),
                "high_risk": r["high_risk"],
                "spatial_count": r["spatial_count"],
                "avg_hygiene": r["avg_hygiene"],
                "noise_cols": r["noise_cols"],
                "pii_cols": r["pii_cols"],
            }
        )

    # 收集所有预设标杆表 + 120 张高代表性可搜索表（覆盖杭州 A 类、各领域 A 类、高敏 B 类）
    preset_codes = set()
    for p in PRESETS:
        preset_codes.update(p["a_codes"])
        preset_codes.update(p["b_codes"])

    extra_rows = conn.execute(
        """
        SELECT source_code FROM (
            SELECT source_code, data_count FROM raw_tables WHERE open_type='A' AND spatial_flag=1 ORDER BY data_count DESC LIMIT 60
        )
        UNION
        SELECT source_code FROM (
            SELECT source_code, pii_col_count FROM raw_tables WHERE open_type='B' AND pii_col_count>0 ORDER BY pii_col_count DESC LIMIT 40
        )
        UNION
        SELECT source_code FROM (
            SELECT source_code, data_count FROM raw_tables WHERE region_name='杭州市' ORDER BY data_count DESC LIMIT 40
        )
        """
    ).fetchall()
    all_codes = sorted(preset_codes | {r["source_code"] for r in extra_rows})

    placeholders = ",".join("?" for _ in all_codes)
    table_rows = conn.execute(
        f"""
        SELECT source_code, title, provider, domain_tag, open_type, region_name, data_type,
               data_count, hygiene_score, risk_level, spatial_flag,
               col_count, noise_col_count, pii_col_count
        FROM raw_tables
        WHERE source_code IN ({placeholders})
        """,
        all_codes,
    ).fetchall()
    tables_index = {r["source_code"]: dict(r) for r in table_rows}

    audits: dict[str, Any] = {}
    for sc in all_codes:
        cols = [
            dict(c)
            for c in conn.execute(
                """
                SELECT col_name, is_noise, noise_type, pii_level, pii_category, guard_action, policy_ref
                FROM table_columns
                WHERE source_code = ?
                ORDER BY pii_level DESC, is_noise DESC, id ASC
                """,
                (sc,),
            ).fetchall()
        ]
        audits[sc] = {
            "total_columns": len(cols),
            "blocked_cols": [c for c in cols if c["guard_action"] == "Block"][:20],
            "masked_cols": [c for c in cols if c["guard_action"] == "Mask"][:15],
            "safe_cols": [c for c in cols if c["guard_action"] in ("Allow", "Require Citation")][:18],
        }

    region_domains: dict[str, dict[str, int]] = {}
    for r in conn.execute(
        "SELECT region_name, domain_tag, COUNT(*) AS cnt FROM raw_tables GROUP BY region_name, domain_tag"
    ).fetchall():
        rn = r["region_name"] or ""
        if rn not in REGION_COORDS:
            continue
        region_domains.setdefault(rn, {})[r["domain_tag"]] = r["cnt"]

    domains_list = [
        dict(r)
        for r in conn.execute(
            """
            SELECT domain_tag, COUNT(*) AS total_tables,
                   SUM(CASE WHEN open_type='A' THEN 1 ELSE 0 END) AS open_a,
                   SUM(CASE WHEN risk_level='HIGH' THEN 1 ELSE 0 END) AS high_risk
            FROM raw_tables
            GROUP BY domain_tag
            ORDER BY total_tables DESC
            """
        ).fetchall()
    ]

    rel_file = BASE_DIR / "data" / "relations_summary.json"
    relations_summary = json.loads(rel_file.read_text(encoding="utf-8")) if rel_file.exists() else {}

    bundle = {
        "kpis": {
            "total_tables": total,
            "open_a": open_a,
            "open_b": open_b,
            "open_a_pct": round(open_a / max(1, total) * 100, 1),
            "spatial_tables": spatial_cnt,
            "avg_hygiene": avg_hyg,
            "total_columns": total_cols,
            "noise_columns": noise_cols,
            "blocked_columns": block_cols,
            "masked_columns": mask_cols,
            "high_risk_tables": high_risk,
        },
        "regions_3d": regions_3d,
        "region_domains": region_domains,
        "domains": domains_list,
        "relations_summary": relations_summary,
        "presets": PRESETS,
        "tables_index": tables_index,
        "audits": audits,
    }

    FRONTEND_DATA_DIR.mkdir(parents=True, exist_ok=True)
    out_file = FRONTEND_DATA_DIR / "bundle.json"
    out_file.write_text(json.dumps(bundle, ensure_ascii=False), encoding="utf-8")
    conn.close()
    print(f"[OK] Exported {out_file} ({out_file.stat().st_size / 1024:.1f} KB, {len(tables_index)} indexed tables)")


if __name__ == "__main__":
    main()
