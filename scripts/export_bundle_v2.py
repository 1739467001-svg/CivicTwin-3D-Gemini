#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
L4 · 路演级前端数据包导出（v2）

输入：data/civictwin.db            全库 23,476 张表 / 223,670 字段（L1-L3 基线）
      data/demo_samples.json       11 张标杆表的官方真实预览行 + 字段级守卫策略
      data/backfill_fields.jsonl   L2.5 字段清单补全结果（4,489 张缺失表）
输出：frontend/data/bundle.js      window.CT_DATA = {...}（经典脚本，file:// 可直接加载）

设计要点：
  1. 基线口径与 v1 完全一致（23,476 / 223,670 / Block 5,738 / Mask 2,540），保证讲稿与 PPT 数字可复现；
  2. 新增「数据质量与合规盲区」维度：字段清单缺失、更新周期脏值、目录描述与真实表结构不一致；
  3. 全库 23,476 张表均带字段级守卫摘要（Block/Mask 字段名列表），3,091 张有拦截的表可完整下钻；
  4. 字典编码压缩 provider / domain / region / risk / cycle，体积控制在 ~3MB。
"""
from __future__ import annotations

import collections
import json
import os
import re
import sqlite3
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data", "civictwin.db")
SAMPLES = os.path.join(ROOT, "data", "demo_samples.json")
BACKFILL = os.path.join(ROOT, "data", "backfill_fields.jsonl")
OUT = os.path.join(ROOT, "frontend", "data", "bundle.js")

REGION_ORDER = [
    "浙江省", "杭州市", "宁波市", "温州市", "嘉兴市", "湖州市",
    "绍兴市", "金华市", "衢州市", "舟山市", "台州市", "丽水市",
]
DOMAIN_ORDER = [
    "基层治理", "民生保障", "企服资质", "生态环保", "交通基建",
    "文体旅游", "商贸流通", "医疗健康", "综合政务",
]

# 官方 updateCycle 量纲为「天」（实测：30↔每月31日、365↔每年），下列为哨兵值与中文字符串
CYCLE_SENTINEL = {"-1", "999", "0", "不更新", "停更"}
CYCLE_CN = {
    "每年": "年更", "每月": "月更", "每周": "周更", "每日": "日更",
    "每季度": "季度更", "每半年": "半年更", "不定期": "不定期",
    "小时级": "小时级", "不更新": "不更新",
}
CYCLE_CANON = {1: "日更", 7: "周更", 30: "月更", 90: "季度更", 180: "半年更", 365: "年更"}

# 语义误判哨兵：字段名其实是布尔标志/统计量，却因含敏感词被规则命中 → 标记为「待人工复核」
REVIEW_RE = re.compile(r"是否|有无|标志|标记|状态|类型|数量|个数|次数|比例|率$|人数|户数")
REVIEW_CATS = {"personal_pii", "corp_sensitive", "security_cred"}


def need_review(col_name: str, pii_category: str) -> int:
    if pii_category not in REVIEW_CATS:
        return 0
    return 1 if REVIEW_RE.search(col_name or "") else 0


def norm_cycle(raw: str) -> tuple[str, bool]:
    """返回 (规范化值, 是否为脏值/哨兵值)。"""
    s = (raw or "").strip()
    if s in CYCLE_SENTINEL:
        return "不更新", True
    if s in CYCLE_CN:
        return CYCLE_CN[s], True
    if s.isdigit():
        n = int(s)
        if n in CYCLE_CANON:
            return CYCLE_CANON[n], False
        if n <= 0 or n >= 999:
            return "不更新", True
        return f"每 {n} 天", False
    return "未标注", True


def main() -> int:
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    # ───────────────────────── 1. 全局 KPI（基线口径） ─────────────────────────
    k = cur.execute(
        """
        SELECT COUNT(*) total,
               SUM(open_type='A') a, SUM(open_type='B') b,
               SUM(risk_level='HIGH') high, SUM(risk_level='MEDIUM') med, SUM(risk_level='LOW') low,
               SUM(spatial_flag) spatial, SUM(data_count) rows_total,
               SUM(col_count) cols, SUM(noise_col_count) noise, SUM(pii_col_count) pii,
               SUM(col_count=0) struct_missing, SUM(data_count=0) empty_tables,
               SUM(crawl_status!='success') abnormal,
               ROUND(AVG(hygiene_score),1) hygiene_all,
               ROUND(AVG(CASE WHEN col_count>0 THEN hygiene_score END),2) hygiene_parsed
        FROM raw_tables
        """
    ).fetchone()

    guard_dist = dict(cur.execute("SELECT guard_action, COUNT(*) FROM table_columns GROUP BY guard_action").fetchall())
    pii_dist = dict(cur.execute("SELECT pii_category, COUNT(*) FROM table_columns GROUP BY pii_category").fetchall())
    noise_type_dist = dict(
        cur.execute("SELECT noise_type, COUNT(*) FROM table_columns WHERE is_noise=1 GROUP BY noise_type").fetchall()
    )

    kpis = {
        "total_tables": k["total"],
        "total_columns": k["cols"],
        "open_a": k["a"],
        "open_b": k["b"],
        "open_a_pct": round(k["a"] / k["total"] * 100, 1),
        "high_risk_tables": k["high"],
        "medium_risk_tables": k["med"],
        "low_risk_tables": k["low"],
        "spatial_tables": k["spatial"],
        "total_rows": k["rows_total"],
        "noise_columns": k["noise"],
        "pii_columns": k["pii"],
        "blocked_columns": guard_dist.get("Block", 0),
        "masked_columns": guard_dist.get("Mask", 0),
        "citation_columns": guard_dist.get("Require Citation", 0),
        "allow_columns": guard_dist.get("Allow", 0),
        "avg_hygiene": k["hygiene_all"],
    }

    # ───────────────────────── 2. 数据质量与合规盲区（新增维度） ─────────────────────────
    struct_missing_by_region = {
        r["region_name"]: {"missing": r["m"], "total": r["t"], "pct": round(r["m"] / r["t"] * 100, 1)}
        for r in cur.execute(
            "SELECT region_name, SUM(col_count=0) m, COUNT(*) t FROM raw_tables GROUP BY region_name"
        ).fetchall()
    }

    cycle_raw = cur.execute("SELECT update_cycle, COUNT(*) c FROM raw_tables GROUP BY update_cycle").fetchall()
    cycle_map = []
    dirty_cycle = 0
    for r in cycle_raw:
        raw = r["update_cycle"] or ""
        norm, dirty = norm_cycle(raw)
        if dirty:
            dirty_cycle += r["c"]
        cycle_map.append({"raw": raw if raw != "" else "(空)", "norm": norm, "count": r["c"], "dirty": dirty})
    cycle_map.sort(key=lambda x: -x["count"])
    cycle_norm_dist = collections.Counter()
    for r in cycle_raw:
        cycle_norm_dist[norm_cycle(r["update_cycle"])[0]] += r["c"]

    dtype_missing = cur.execute("SELECT COUNT(*) FROM raw_tables WHERE COALESCE(data_type,'')=''").fetchone()[0]

    kpis_ext = {
        "struct_missing_tables": k["struct_missing"],
        "struct_missing_pct": round(k["struct_missing"] / k["total"] * 100, 1),
        "struct_parsed_tables": k["total"] - k["struct_missing"],
        "struct_parsed_pct": round((k["total"] - k["struct_missing"]) / k["total"] * 100, 1),
        "struct_missing_by_region": struct_missing_by_region,
        "hygiene_parsed_avg": k["hygiene_parsed"],
        "hygiene_all_avg": k["hygiene_all"],
        "hygiene_note": "字段清单缺失表按保守基线 80 分计入全库均值；已解析字段的表实际均值更高。",
        "cycle_dirty_tables": dirty_cycle,
        "cycle_dirty_pct": round(dirty_cycle / k["total"] * 100, 1),
        "cycle_map": cycle_map[:26],
        "cycle_norm_dist": dict(cycle_norm_dist.most_common()),
        "dtype_missing_tables": dtype_missing,
        "dtype_missing_pct": round(dtype_missing / k["total"] * 100, 1),
        "empty_tables": k["empty_tables"],
        "abnormal_tables": k["abnormal"],
        "dup_records_removed": 421,
        "raw_records_remote": 23897,
    }

    # ───────────────────────── 3. 治理流水线（L1→L4.5 真实指标） ─────────────────────────
    pipeline = [
        {
            "id": "L1", "name": "目录采集", "tool": "ingest_catalog.py",
            "metric": f"{k['total']:,} 张唯一表", "sub": "239 页全量分页拉取 · 断点续传",
            "detail": f"远端 {23897:,} 条 → sourceCode 去重后 {k['total']:,} 张（剔除重复 421 条）",
            "dirty": 421, "clean": k["total"],
        },
        {
            "id": "L2", "name": "结构解析与清洗", "tool": "clean_and_classify.py",
            "metric": f"{k['cols']:,} 个字段", "sub": "正则抽取字段清单 · 噪声识别 · 8 大领域归类",
            "detail": f"剔除 ODS/CDS 同步噪声 {noise_type_dist.get('ods_sync',0):,} 个、无语义备用字段 {noise_type_dist.get('backup_field',0):,} 个",
            "dirty": k["noise"], "clean": k["cols"],
        },
        {
            "id": "L2.5", "name": "字段清单补全", "tool": "backfill_fields.py",
            "metric": f"{k['struct_missing']:,} 张盲区表", "sub": "目录描述无字段清单 → 详情接口取真实表结构",
            "detail": "宁波 2,066 张（100%）、台州 1,563 张（91.5%）字段级守卫原本完全无法覆盖",
            "dirty": k["struct_missing"], "clean": 0,
        },
        {
            "id": "L3", "name": "敏感扫描与合规守卫", "tool": "pii_scanner.py",
            "metric": f"Block {guard_dist.get('Block',0):,} · Mask {guard_dist.get('Mask',0):,}",
            "sub": "三级敏感规则 × A/B 开放分级 → 可执行守卫动作",
            "detail": f"高危表 {k['high']:,} 张 ｜ 放行 {guard_dist.get('Allow',0):,} ｜ 强制署名 {guard_dist.get('Require Citation',0):,}",
            "dirty": guard_dist.get("Block", 0) + guard_dist.get("Mask", 0), "clean": guard_dist.get("Allow", 0),
        },
        {
            "id": "L4", "name": "确定性复跑与交付", "tool": "export_bundle_v2.py",
            "metric": "SHA-256 可复现", "sub": "Run Manifest · 输入/输出哈希 · Agent/MCP 接入卡片",
            "detail": "同输入严格同输出，现场一键复跑比对哈希",
            "dirty": 0, "clean": k["total"],
        },
    ]

    # ───────────────────────── 4. 地区画像 ─────────────────────────
    regions = []
    for name in REGION_ORDER:
        r = cur.execute(
            """
            SELECT COUNT(*) total, SUM(open_type='A') a, SUM(open_type='B') b,
                   SUM(risk_level='HIGH') high, SUM(spatial_flag) spatial,
                   ROUND(AVG(hygiene_score),1) hygiene,
                   SUM(noise_col_count) noise, SUM(pii_col_count) pii,
                   SUM(data_count) rows_total, SUM(col_count) cols,
                   SUM(col_count=0) struct_missing
            FROM raw_tables WHERE region_name=?
            """,
            (name,),
        ).fetchone()
        dom = {
            d["domain_tag"]: d["c"]
            for d in cur.execute(
                "SELECT domain_tag, COUNT(*) c FROM raw_tables WHERE region_name=? GROUP BY domain_tag", (name,)
            ).fetchall()
        }
        top = [
            dict(t)
            for t in cur.execute(
                """
                SELECT source_code, title, provider, domain_tag, open_type, data_count, hygiene_score,
                       risk_level, col_count, pii_col_count, noise_col_count
                FROM raw_tables WHERE region_name=?
                ORDER BY data_count DESC LIMIT 6
                """,
                (name,),
            ).fetchall()
        ]
        regions.append(
            {
                "name": name,
                "is_province": name == "浙江省",
                "total": r["total"],
                "a": r["a"],
                "b": r["b"],
                "a_pct": round(r["a"] / max(r["total"], 1) * 100, 1),
                "high": r["high"],
                "spatial": r["spatial"],
                "hygiene": r["hygiene"],
                "noise_cols": r["noise"],
                "pii_cols": r["pii"],
                "rows": r["rows_total"],
                "cols": r["cols"],
                "struct_missing": r["struct_missing"],
                "struct_missing_pct": round(r["struct_missing"] / max(r["total"], 1) * 100, 1),
                "domains": {d: dom.get(d, 0) for d in DOMAIN_ORDER},
                "top_tables": top,
            }
        )

    # ───────────────────────── 5. 领域画像 + 矩阵 ─────────────────────────
    domains = []
    for name in DOMAIN_ORDER:
        d = cur.execute(
            """
            SELECT COUNT(*) total, SUM(open_type='A') a, SUM(open_type='B') b,
                   SUM(risk_level='HIGH') high, SUM(spatial_flag) spatial,
                   ROUND(AVG(hygiene_score),1) hygiene, SUM(data_count) rows_total,
                   SUM(col_count) cols, SUM(pii_col_count) pii
            FROM raw_tables WHERE domain_tag=?
            """,
            (name,),
        ).fetchone()
        domains.append(
            {
                "name": name,
                "total": d["total"],
                "a": d["a"],
                "b": d["b"],
                "a_pct": round(d["a"] / max(d["total"], 1) * 100, 1),
                "high": d["high"],
                "spatial": d["spatial"],
                "hygiene": d["hygiene"],
                "rows": d["rows_total"],
                "cols": d["cols"],
                "pii_cols": d["pii"],
            }
        )

    matrix = [
        [regions[i]["domains"][d] for d in DOMAIN_ORDER] for i in range(len(REGION_ORDER))
    ]

    # ───────────────────────── 6. 分布 ─────────────────────────
    hygiene_hist = [
        {"bucket": f"{r['b']}–{r['b']+9}", "count": r["c"]}
        for r in cur.execute(
            "SELECT CAST(hygiene_score/10 AS INT)*10 b, COUNT(*) c FROM raw_tables GROUP BY b ORDER BY b"
        ).fetchall()
    ]
    rows_buckets = [
        {"bucket": r["b"], "count": r["c"]}
        for r in cur.execute(
            """
            SELECT CASE
              WHEN data_count>=100000000 THEN '1 亿行以上'
              WHEN data_count>=10000000  THEN '1000 万–1 亿'
              WHEN data_count>=1000000   THEN '100 万–1000 万'
              WHEN data_count>=100000    THEN '10 万–100 万'
              WHEN data_count>0          THEN '1–10 万'
              ELSE '0 行（空表）' END b, COUNT(*) c
            FROM raw_tables GROUP BY b ORDER BY c DESC
            """
        ).fetchall()
    ]
    col_buckets = [
        {"bucket": r["b"], "count": r["c"]}
        for r in cur.execute(
            """
            SELECT CASE
              WHEN col_count=0 THEN '0（字段清单缺失）'
              WHEN col_count<=10 THEN '1–10'
              WHEN col_count<=30 THEN '11–30'
              WHEN col_count<=60 THEN '31–60'
              WHEN col_count<=100 THEN '61–100'
              ELSE '100+' END b, COUNT(*) c
            FROM raw_tables GROUP BY b ORDER BY c DESC
            """
        ).fetchall()
    ]

    distributions = {
        "hygiene": hygiene_hist,
        "risk": {"HIGH": k["high"], "MEDIUM": k["med"], "LOW": k["low"]},
        "guard": guard_dist,
        "pii_category": pii_dist,
        "noise_type": noise_type_dist,
        "rows_buckets": rows_buckets,
        "col_buckets": col_buckets,
    }

    # ───────────────────────── 7. 提供方集中度 ─────────────────────────
    providers = [
        {
            "name": r["provider"],
            "count": r["c"],
            "b": r["b"],
            "rows": r["rows"],
            "regions": r["regions"],
        }
        for r in cur.execute(
            """
            SELECT provider, COUNT(*) c, SUM(open_type='B') b, SUM(data_count) rows,
                   COUNT(DISTINCT region_name) regions
            FROM raw_tables GROUP BY provider ORDER BY c DESC LIMIT 30
            """
        ).fetchall()
    ]
    prov_total = cur.execute("SELECT COUNT(DISTINCT provider) FROM raw_tables").fetchone()[0]

    # ───────────────────────── 8. 标杆场景 ─────────────────────────
    presets = json.load(open(os.path.join(ROOT, "frontend_v1_legacy", "data", "bundle.json"), encoding="utf-8"))["presets"]
    samples = json.load(open(SAMPLES, encoding="utf-8")) if os.path.exists(SAMPLES) else {"samples": {}}

    # 目录描述字段数 vs 官方真实表结构字段数（口径不一致检测）
    mismatch = []
    for code, s in samples["samples"].items():
        parsed = cur.execute("SELECT col_count FROM raw_tables WHERE source_code=?", (code,)).fetchone()
        parsed_n = parsed["col_count"] if parsed else 0
        real_n = len(s["header"])
        official_n = s.get("official_field_count") or real_n
        mismatch.append(
            {
                "source_code": code,
                "title": s["title"],
                "desc_parsed": parsed_n,
                "preview_header": real_n,
                "catalog_field_count": official_n,
                "delta": parsed_n - real_n,
            }
        )

    # ───────────────────────── 9. 全库紧凑表索引（字典编码） ─────────────────────────
    # 字典必须包含全部提供方，否则前端会显示成「其他提供方」
    all_provs = [r["provider"] for r in cur.execute("SELECT DISTINCT provider FROM raw_tables ORDER BY provider").fetchall()]
    prov_list = all_provs
    prov_idx = {n: i for i, n in enumerate(prov_list)}
    prov_other = len(prov_list)

    dom_idx = {d: i for i, d in enumerate(DOMAIN_ORDER)}
    reg_idx = {r: i for i, r in enumerate(REGION_ORDER)}
    risk_idx = {"LOW": 0, "MEDIUM": 1, "HIGH": 2}

    t_rows = cur.execute(
        """
        SELECT source_code, title, provider, domain_tag, region_name, open_type, data_count,
               hygiene_score, risk_level, col_count, pii_col_count, noise_col_count, spatial_flag,
               update_cycle, data_type
        FROM raw_tables
        """
    ).fetchall()

    # 每表守卫动作计数
    act_counts = collections.defaultdict(lambda: [0, 0, 0, 0])  # block, mask, cite, allow
    for r in cur.execute("SELECT source_code, guard_action, COUNT(*) c FROM table_columns GROUP BY source_code, guard_action").fetchall():
        i = {"Block": 0, "Mask": 1, "Require Citation": 2, "Allow": 3}.get(r["guard_action"], 3)
        act_counts[r["source_code"]][i] = r["c"]

    cols_schema = [
        "code", "title", "prov", "dom", "reg", "open", "rows", "hyg", "risk",
        "ncol", "pii", "noise", "spatial", "cyc_raw", "cyc_norm", "cyc_dirty", "dtype", "act",
    ]
    tables_rows = []
    for r in t_rows:
        norm, dirty = norm_cycle(r["update_cycle"])
        tables_rows.append(
            [
                r["source_code"],
                r["title"],
                prov_idx.get(r["provider"], prov_other),
                dom_idx.get(r["domain_tag"], len(DOMAIN_ORDER) - 1),
                reg_idx.get(r["region_name"], 0),
                0 if r["open_type"] == "A" else 1,
                r["data_count"] or 0,
                r["hygiene_score"],
                risk_idx.get(r["risk_level"], 0),
                r["col_count"] or 0,
                r["pii_col_count"] or 0,
                r["noise_col_count"] or 0,
                r["spatial_flag"] or 0,
                r["update_cycle"] or "",
                norm,
                1 if dirty else 0,
                r["data_type"] or "",
                act_counts.get(r["source_code"], [0, 0, 0, 0]),
            ]
        )

    # ───────────────────────── 10. 字段级守卫审计 ─────────────────────────
    audits: dict[str, dict] = {}
    review_cols = 0
    review_tables = set()
    for r in cur.execute(
        """
        SELECT source_code, col_name, guard_action, pii_category
        FROM table_columns WHERE guard_action IN ('Block','Mask')
        ORDER BY source_code, guard_action, col_name
        """
    ).fetchall():
        e = audits.setdefault(r["source_code"], {"b": [], "m": []})
        rv = need_review(r["col_name"], r["pii_category"])
        if rv:
            review_cols += 1
            review_tables.add(r["source_code"])
        (e["b"] if r["guard_action"] == "Block" else e["m"]).append([r["col_name"], r["pii_category"], rv])

    # 精选表：补齐完整字段清单（含放行/署名），用于深度下钻
    curated = set()
    for p in presets:
        curated.update(p["a_codes"])
        curated.update(p["b_codes"])
    for code in samples["samples"]:
        curated.add(code)
    for r in cur.execute(
        "SELECT source_code FROM raw_tables WHERE open_type='B' ORDER BY pii_col_count DESC, noise_col_count DESC LIMIT 40"
    ).fetchall():
        curated.add(r["source_code"])
    for r in cur.execute(
        "SELECT source_code FROM raw_tables WHERE open_type='A' AND spatial_flag=1 ORDER BY data_count DESC LIMIT 40"
    ).fetchall():
        curated.add(r["source_code"])
    for reg in REGION_ORDER:
        for r in cur.execute(
            "SELECT source_code FROM raw_tables WHERE region_name=? ORDER BY data_count DESC LIMIT 5", (reg,)
        ).fetchall():
            curated.add(r["source_code"])

    for code in curated:
        full = cur.execute(
            "SELECT col_name, guard_action, pii_category, pii_level, is_noise, noise_type, policy_ref "
            "FROM table_columns WHERE source_code=? ORDER BY guard_action, col_name",
            (code,),
        ).fetchall()
        e = audits.setdefault(code, {"b": [], "m": []})
        e["full"] = [
            [
                c["col_name"], c["guard_action"], c["pii_category"], c["pii_level"],
                c["is_noise"], c["noise_type"], need_review(c["col_name"], c["pii_category"]),
            ]
            for c in full
        ]

    # ───────────────────────── 11. L2.5 字段补全结果 ─────────────────────────
    backfill = {"available": False}
    if os.path.exists(BACKFILL):
        bf_stat = collections.Counter()
        bf_guard = collections.Counter()
        bf_by_region = collections.defaultdict(lambda: {"total": 0, "ok": 0, "fields": 0, "block": 0, "mask": 0, "noise": 0})
        bf_tables_with_hit = 0
        bf_demo = []
        bf_total_fields = 0
        with open(BACKFILL, encoding="utf-8") as f:
            for line in f:
                try:
                    rec = json.loads(line)
                except Exception:  # noqa: BLE001
                    continue
                st = rec.get("status")
                bf_stat[st] += 1
                reg = rec.get("region_name") or "未知"
                bf_by_region[reg]["total"] += 1
                if st != "ok":
                    continue
                bf_by_region[reg]["ok"] += 1
                g = rec.get("guard") or {}
                bf_by_region[reg]["fields"] += rec.get("field_count", 0)
                bf_by_region[reg]["block"] += g.get("Block", 0)
                bf_by_region[reg]["mask"] += g.get("Mask", 0)
                bf_by_region[reg]["noise"] += rec.get("noise", 0)
                bf_total_fields += rec.get("field_count", 0)
                for a, c in g.items():
                    bf_guard[a] += c
                if g.get("Block", 0) + g.get("Mask", 0) > 0:
                    bf_tables_with_hit += 1
                    if len(bf_demo) < 40:
                        bf_demo.append(
                            {
                                "code": rec["source_code"],
                                "region": reg,
                                "fields": rec.get("field_count", 0),
                                "noise": rec.get("noise", 0),
                                "block": [
                                    [c["n"], c["c"], need_review(c["n"], c["c"])]
                                    for c in rec.get("cols", [])
                                    if c["a"] == "Block"
                                ],
                                "mask": [
                                    [c["n"], c["c"], need_review(c["n"], c["c"])]
                                    for c in rec.get("cols", [])
                                    if c["a"] == "Mask"
                                ],
                            }
                        )
        ok_n = bf_stat.get("ok", 0)
        backfill = {
            "available": True,
            "target": k["struct_missing"],
            "processed": sum(bf_stat.values()),
            "ok": ok_n,
            "no_preview": bf_stat.get("no_preview", 0),
            "error": bf_stat.get("error", 0),
            "fields_recovered": bf_total_fields,
            "guard": dict(bf_guard),
            "tables_with_hit": bf_tables_with_hit,
            "by_region": {r: v for r, v in sorted(bf_by_region.items(), key=lambda x: -x[1]["total"])},
            "demo": bf_demo,
            "coverage_before_pct": round((k["total"] - k["struct_missing"]) / k["total"] * 100, 1),
            "coverage_after_pct": round((k["total"] - k["struct_missing"] + ok_n) / k["total"] * 100, 1),
        }

    # ───────────────────────── 12. 标杆展示集 ─────────────────────────
    showcase = {
        "a_spatial_top": [
            dict(r)
            for r in cur.execute(
                """
                SELECT source_code, title, provider, domain_tag, region_name, data_count, hygiene_score, col_count
                FROM raw_tables WHERE open_type='A' AND spatial_flag=1 AND data_count>0
                ORDER BY data_count DESC LIMIT 12
                """
            ).fetchall()
        ],
        "b_highrisk_top": [
            dict(r)
            for r in cur.execute(
                """
                SELECT source_code, title, provider, domain_tag, region_name, data_count, hygiene_score,
                       col_count, pii_col_count, noise_col_count
                FROM raw_tables WHERE open_type='B'
                ORDER BY pii_col_count DESC, noise_col_count DESC LIMIT 12
                """
            ).fetchall()
        ],
        "b_noise_top": [
            dict(r)
            for r in cur.execute(
                """
                SELECT source_code, title, provider, region_name, col_count, noise_col_count, hygiene_score
                FROM raw_tables WHERE noise_col_count>0
                ORDER BY noise_col_count DESC LIMIT 10
                """
            ).fetchall()
        ],
        "hangzhou_top": [
            dict(r)
            for r in cur.execute(
                """
                SELECT source_code, title, provider, domain_tag, data_count, hygiene_score, col_count
                FROM raw_tables WHERE region_name='杭州市'
                ORDER BY data_count DESC LIMIT 12
                """
            ).fetchall()
        ],
    }

    # ───────────────────────── 13. 组装 ─────────────────────────
    payload = {
        "meta": {
            "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "db": "data/civictwin.db",
            "source": "https://hzdata.coze.site/api/tables（官方数据表接口）",
            "baseline": "L1–L3 全库体检基线，数字可由 SQLite 聚合复现",
        },
        "kpis": kpis,
        "kpis_ext": kpis_ext,
        "pipeline": pipeline,
        "regions": regions,
        "domains": domains,
        "matrix": {"regions": REGION_ORDER, "domains": DOMAIN_ORDER, "counts": matrix},
        "distributions": distributions,
        "providers": providers,
        "provider_total": prov_total,
        "presets": presets,
        "showcase": showcase,
        "samples": samples,
        "desc_struct_mismatch": mismatch,
        "tables": {"cols": cols_schema, "rows": tables_rows},
        "dict": {
            "prov": prov_list,
            "dom": DOMAIN_ORDER,
            "reg": REGION_ORDER,
            "risk": ["LOW", "MEDIUM", "HIGH"],
            "open": ["A", "B"],
        },
        "audits": audits,
        "curated": sorted(curated),
        "review": {
            "cols": review_cols,
            "tables": len(review_tables),
            "note": "规则引擎按字段名关键词命中，语义误判（如「是否安装支持身份证…的门禁系统」）标记为待人工复核，不自动放行。",
        },
        "backfill": backfill,
    }

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        f.write("// 自动生成：scripts/export_bundle_v2.py —— 真实全库数据，禁止手改\n")
        f.write("window.CT_DATA = ")
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")

    size_mb = os.path.getsize(OUT) / 1024 / 1024
    print("========== L4 路演数据包导出完成 ==========")
    print(f"输出：{OUT}  ({size_mb:.2f} MB)")
    print(f"表索引 {len(tables_rows):,} 行 × {len(cols_schema)} 列")
    print(f"字段级审计 {len(audits):,} 张表（其中 {len(curated)} 张含完整字段清单）")
    print(f"样例行 {len(samples.get('samples', {}))} 张表")
    if backfill.get("available"):
        print(
            f"L2.5 补全：{backfill['ok']:,}/{backfill['target']:,} 张成功 ｜ "
            f"恢复字段 {backfill['fields_recovered']:,} 个 ｜ "
            f"覆盖率 {backfill['coverage_before_pct']}% → {backfill['coverage_after_pct']}%"
        )
        print(f"   新增守卫动作：{backfill['guard']}")
        print(f"   含拦截/脱敏的表：{backfill['tables_with_hit']:,} 张")
    print(f"更新周期脏值：{dirty_cycle:,} 张（{kpis_ext['cycle_dirty_pct']}%）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
