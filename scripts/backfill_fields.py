#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
L2.5 · 字段清单补全（闭合「目录描述无可解析字段」合规盲区）

背景（实测发现）：
  L2 层从目录 description 的「涵盖了…等核心业务字段」句式抽取字段清单。
  但全库 4,489 张表（19.1%）的 description 不含该句式，导致 col_count=0、
  字段级守卫策略完全无法覆盖 —— 其中宁波市 2,066 张（100%）、台州市 1,563 张（91.5%）最严重。
  这是本项目识别出的最大合规盲区：这些表「看起来干净」，实际是「根本没被检查」。

本脚本做什么：
  对 col_count=0 的表逐张调用官方详情接口 /api/tables/{sourceCode}，
  从 resource.preview.result.data[0] 取得**真实表结构字段名**，
  再用与 L2/L3 完全一致的噪声识别与 PII 守卫规则做字段级扫描。

原则：
  - 只使用官方详情接口已公开返回的字段名与预览行，不抓取任何平台未公开内容；
  - 断点续跑（JSONL 追加），可随时中断；
  - 不修改 civictwin.db 基线，结果单独落盘，基线口径保持可复现。

用法：
  python3 scripts/backfill_fields.py            # 全量 4,489 张
  python3 scripts/backfill_fields.py --limit 50 # 先试跑
"""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from clean_and_classify import detect_noise  # noqa: E402
from pii_scanner import evaluate_column  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(ROOT, "data", "civictwin.db")
OUT = os.path.join(ROOT, "data", "backfill_fields.jsonl")
API = "https://hzdata.coze.site/api/tables/{code}"
UA = "civictwin-3d/2.0 (competition demo; field-structure backfill)"

_lock = threading.Lock()
_done = 0


def fetch_detail(code: str, retries: int = 3):
    url = API.format(code=code)
    last = None
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=25) as r:
                return json.load(r)
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(1.0 * (i + 1))
    raise RuntimeError(str(last))


def process(code: str, open_type: str) -> dict:
    """返回单表补全结果；失败时返回 status=error。"""
    try:
        payload = fetch_detail(code)
    except Exception as e:  # noqa: BLE001
        return {"source_code": code, "status": "error", "error": str(e)[:160]}

    res = payload.get("resource") or {}
    meta = payload.get("metadata") or {}
    cat = res.get("catalog") or {}
    prev = ((res.get("preview") or {}).get("result") or {})
    data = prev.get("data") or []
    header = [str(x) for x in data[0]] if data else []

    if not header:
        return {
            "source_code": code,
            "status": "no_preview",
            "official_field_count": cat.get("catalogFieldCount") or 0,
            "note": "详情接口未返回预览字段结构",
        }

    ot = (open_type or "B").upper()
    cols = []
    counters = {"Block": 0, "Mask": 0, "Require Citation": 0, "Allow": 0}
    noise = 0
    for name in header:
        is_noise, noise_type = detect_noise(name)
        level, cat_name, action, policy = evaluate_column(name, ot, is_noise)
        if is_noise:
            noise += 1
        counters[action] = counters.get(action, 0) + 1
        cols.append(
            {
                "n": name,
                "a": action,
                "c": cat_name,
                "l": level,
                "z": noise_type,
            }
        )

    return {
        "source_code": code,
        "status": "ok",
        "open_type": ot,
        "field_count": len(header),
        "official_field_count": cat.get("catalogFieldCount") or len(header),
        "noise": noise,
        "guard": counters,
        "cols": cols,
        "rows": data[1:6],
        "fetched_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
    }


def main() -> int:
    global _done
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="只处理前 N 张（0=全量）")
    ap.add_argument("--workers", type=int, default=6)
    args = ap.parse_args()

    conn = sqlite3.connect(DB)
    conn.row_factory = sqlite3.Row
    rows = conn.execute(
        """
        SELECT source_code, open_type, region_name, title
        FROM raw_tables
        WHERE col_count = 0
        ORDER BY CASE region_name
            WHEN '宁波市' THEN 0
            WHEN '台州市' THEN 1
            WHEN '金华市' THEN 2
            WHEN '嘉兴市' THEN 3
            ELSE 9 END, source_code
        """
    ).fetchall()
    conn.close()

    targets = [(r["source_code"], r["open_type"], r["region_name"]) for r in rows]

    # 断点续跑：跳过已完成的 source_code
    done_codes = set()
    if os.path.exists(OUT):
        with open(OUT, encoding="utf-8") as f:
            for line in f:
                try:
                    done_codes.add(json.loads(line)["source_code"])
                except Exception:  # noqa: BLE001
                    continue
    todo = [t for t in targets if t[0] not in done_codes]
    if args.limit:
        todo = todo[: args.limit]

    print(f"[L2.5] 字段清单缺失表 {len(targets):,} 张 ｜ 已完成 {len(done_codes):,} ｜ 本次待处理 {len(todo):,}")
    if not todo:
        print("[L2.5] 无需处理。")
        return 0

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    fout = open(OUT, "a", encoding="utf-8")
    t0 = time.time()
    total = len(todo)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(process, code, ot): (code, region) for code, ot, region in todo}
        for fut in as_completed(futs):
            code, region = futs[fut]
            try:
                rec = fut.result()
            except Exception as e:  # noqa: BLE001
                rec = {"source_code": code, "status": "error", "error": str(e)[:160]}
            rec["region_name"] = region
            with _lock:
                fout.write(json.dumps(rec, ensure_ascii=False) + "\n")
                fout.flush()
                _done += 1
                if _done % 100 == 0 or _done == total:
                    el = time.time() - t0
                    rate = _done / el if el else 0
                    eta = (total - _done) / rate if rate else 0
                    print(f"  [{_done:>5}/{total}] {region} · {rate:.1f} 张/秒 · 预计剩余 {eta/60:.1f} 分钟", flush=True)

    fout.close()
    print(f"[L2.5] 完成，耗时 {(time.time()-t0)/60:.1f} 分钟 → {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
