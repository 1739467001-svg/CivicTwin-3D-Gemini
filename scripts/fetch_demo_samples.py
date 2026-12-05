#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
L4.5 · 标杆表真实样例行抓取（官方 /api/tables/{sourceCode} 预览行）

用途：为「原始行 vs 守卫后行」字段级脱敏 Diff 演示提供真实数据底座。
原则：只抓官方预览接口已公开返回的样例行，不做任何额外抓取；离线落盘，演示时不联网。

输出：data/demo_samples.json
"""
import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data", "civictwin.db")
OUT = os.path.join(ROOT, "data", "demo_samples.json")
API = "https://hzdata.coze.site/api/tables/{code}"

# 三个标杆场景涉及的全部核心表（与 frontend bundle.presets 严格一致）
CURATED = [
    # 场景 1 · 杭州出行与高速桥梁安全
    ("traffic", "jumMV/2023081410045641959"),
    ("traffic", "jumMV/2023081020114447629"),
    ("traffic", "S330000TAB0220200424000030"),
    ("traffic", "S330000TAB0320230117000001"),
    # 场景 2 · 建筑/基金会 AI 信用尽调（B 类熔断王炸）
    ("compliance", "S330000TAB0320250727000002"),
    ("compliance", "S330000TAB0320210619000008"),
    ("compliance", "S330000TAB0320210520000002"),
    # 场景 3 · 杭州生态水文与气象选品
    ("ecology", "F7zme/20221205103039394244"),
    ("ecology", "3iMbU/20210906165335366897"),
    ("ecology", "9fagh/2024072416362171569"),
    ("ecology", "S330000TAB0220210128000007"),
]


def fetch(code, retries=3):
    url = API.format(code=code)
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "civictwin-3d/2.0 (competition demo)"})
            with urllib.request.urlopen(req, timeout=25) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.2 * (i + 1))
    raise RuntimeError(f"fetch failed: {code}: {last}")


def main():
    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    out = {
        "generated_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "source": "https://hzdata.coze.site/api/tables/{sourceCode}（官方预览行）",
        "note": "样例行取自官方预览接口已公开返回的内容；本项目不额外抓取、不落盘任何平台未公开的数据。",
        "samples": {},
    }

    for scene, code in CURATED:
        meta = cur.execute(
            "select source_code,title,provider,open_type,region_name,data_count,domain_tag,"
            "hygiene_score,risk_level,col_count,pii_col_count,noise_col_count,update_cycle,data_type "
            "from raw_tables where source_code=?",
            (code,),
        ).fetchone()
        if not meta:
            print(f"[skip] {code} 不在库中")
            continue

        # 字段级守卫策略（来自 L3 真实扫描结果）
        cols = cur.execute(
            "select col_name,is_noise,noise_type,pii_level,pii_category,guard_action,policy_ref "
            "from table_columns where source_code=?",
            (code,),
        ).fetchall()
        guard = {c["col_name"]: dict(c) for c in cols}

        try:
            payload = fetch(code)
        except Exception as e:  # noqa: BLE001
            print(f"[warn] {code} 抓取失败：{e}")
            continue

        res = payload.get("resource") or {}
        prev = ((res.get("preview") or {}).get("result") or {})
        data = prev.get("data") or []
        header = data[0] if data else []
        rows = data[1:] if len(data) > 1 else []

        cat = res.get("catalog") or {}
        out["samples"][code] = {
            "scene": scene,
            "source_code": code,
            "title": meta["title"],
            "provider": meta["provider"],
            "open_type": meta["open_type"],
            "region_name": meta["region_name"],
            "domain_tag": meta["domain_tag"],
            "data_count": meta["data_count"],
            "hygiene_score": meta["hygiene_score"],
            "risk_level": meta["risk_level"],
            "update_cycle": meta["update_cycle"],
            "data_type": meta["data_type"],
            "official_field_count": cat.get("catalogFieldCount") or len(header),
            "official_data_size": cat.get("dataSize"),
            "official_time_range": cat.get("dataTimeRange"),
            "official_update_detail": cat.get("updateCycleDetail"),
            "header": header,
            "rows": rows,
            "guard": {
                k: {
                    "action": v["guard_action"],
                    "pii_category": v["pii_category"],
                    "pii_level": v["pii_level"],
                    "is_noise": v["is_noise"],
                    "noise_type": v["noise_type"],
                    "policy_ref": v["policy_ref"],
                }
                for k, v in guard.items()
            },
            "fetched_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        }
        print(f"[ok] {code} · {meta['title'][:26]} · 字段 {len(header)} · 样例行 {len(rows)} · 守卫 {len(guard)}")

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=1)
    size = os.path.getsize(OUT) / 1024
    print(f"\n写入 {OUT}  ({size:.0f} KB, {len(out['samples'])} 张表)")


if __name__ == "__main__":
    sys.exit(main())
