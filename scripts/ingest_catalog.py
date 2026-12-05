#!/usr/bin/env python3
"""
L1: 全量拉取浙江省公共数据目录 (https://hzdata.coze.site/api/tables) 入 SQLite。

特性：
- 纯 Python 标准库（零第三方依赖），开箱即跑
- 支持 size=100（全库 23,897 张表约 239 页），内置并发与限流
- 支持页级断点续传（ingest_progress 表），中途中断重跑自动跳过已完成页
- 拉取完成后自动输出 data/catalog_summary.json 统计画像

用法示例：
  python3 scripts/ingest_catalog.py                  # 全量拉取（支持断点续传）
  python3 scripts/ingest_catalog.py --max-pages 5    # 快速抽样测试前 5 页（500张表）
  python3 scripts/ingest_catalog.py --reset          # 清空进度重新拉取
"""
from __future__ import annotations

import argparse
import concurrent.futures
import json
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from db_schema import DATA_DIR, DB_PATH, init_db

API_BASE = "https://hzdata.coze.site/api/tables"
USER_AGENT = "CivicTwin3D-Ingestor/1.0 (+No.5-Team)"


def fetch_page(page: int, size: int, retries: int = 3, timeout: float = 20.0) -> dict[str, Any]:
    url = f"{API_BASE}?page={page}&size={size}"
    ctx = ssl.create_default_context()
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                data = json.loads(raw)
                if not data.get("success"):
                    raise RuntimeError(f"API returned success=false on page {page}")
                return data
        except Exception as exc:
            last_err = exc
            wait_s = min(6.0, 0.8 * (2 ** (attempt - 1)))
            time.sleep(wait_s)
    raise RuntimeError(f"Failed page {page} after {retries} retries: {last_err}")


def upsert_records(conn, page: int, records: list[dict[str, Any]]) -> int:
    rows = []
    for r in records:
        sc = (r.get("sourceCode") or "").strip()
        if not sc:
            continue
        raw_count = r.get("dataCount")
        try:
            data_count = int(raw_count) if raw_count is not None else 0
        except (ValueError, TypeError):
            data_count = 0
        rows.append(
            (
                sc,
                r.get("resourceId") or "",
                r.get("title") or "",
                r.get("provider") or "",
                r.get("description") or "",
                r.get("instruction") or "",
                r.get("sourceType") or "",
                r.get("dataType") or "",
                (r.get("openType") or "").strip(),
                r.get("regionName") or "",
                str(r.get("updateCycle") if r.get("updateCycle") is not None else ""),
                data_count,
                r.get("rawJsonFile") or "",
                r.get("crawlStatus") or "",
                r.get("errorMessage"),
            )
        )
    conn.executemany(
        """
        INSERT INTO raw_tables (
            source_code, resource_id, title, provider, description, instruction,
            source_type, data_type, open_type, region_name, update_cycle,
            data_count, raw_json_file, crawl_status, error_message
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source_code) DO UPDATE SET
            resource_id   = excluded.resource_id,
            title         = excluded.title,
            provider      = excluded.provider,
            description   = excluded.description,
            instruction   = excluded.instruction,
            source_type   = excluded.source_type,
            data_type     = excluded.data_type,
            open_type     = excluded.open_type,
            region_name   = excluded.region_name,
            update_cycle  = excluded.update_cycle,
            data_count    = excluded.data_count,
            raw_json_file = excluded.raw_json_file,
            crawl_status  = excluded.crawl_status,
            error_message = excluded.error_message,
            ingested_at   = datetime('now', 'localtime')
        """,
        rows,
    )
    conn.execute(
        """
        INSERT INTO ingest_progress (page, status, record_count, updated_at)
        VALUES (?, 'done', ?, datetime('now', 'localtime'))
        ON CONFLICT(page) DO UPDATE SET
            status='done', record_count=excluded.record_count, updated_at=datetime('now', 'localtime')
        """,
        (page, len(rows)),
    )
    conn.commit()
    return len(rows)


def export_summary(conn) -> dict[str, Any]:
    total = conn.execute("SELECT COUNT(*) FROM raw_tables").fetchone()[0]
    open_types = dict(
        conn.execute(
            "SELECT COALESCE(NULLIF(open_type,''), 'UNKNOWN'), COUNT(*) FROM raw_tables GROUP BY open_type"
        ).fetchall()
    )
    data_types = dict(
        conn.execute(
            "SELECT COALESCE(NULLIF(data_type,''), '未知'), COUNT(*) FROM raw_tables GROUP BY data_type ORDER BY COUNT(*) DESC LIMIT 15"
        ).fetchall()
    )
    top_providers = [
        {"provider": row[0], "count": row[1]}
        for row in conn.execute(
            "SELECT provider, COUNT(*) AS c FROM raw_tables GROUP BY provider ORDER BY c DESC LIMIT 20"
        ).fetchall()
    ]
    regions = [
        {"region": row[0], "count": row[1]}
        for row in conn.execute(
            "SELECT region_name, COUNT(*) AS c FROM raw_tables GROUP BY region_name ORDER BY c DESC LIMIT 15"
        ).fetchall()
    ]
    empty_tables = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE data_count <= 0").fetchone()[0]
    failed_crawl = conn.execute("SELECT COUNT(*) FROM raw_tables WHERE crawl_status != 'success'").fetchone()[0]

    summary = {
        "total_ingested": total,
        "open_type_distribution": open_types,
        "data_type_top15": data_types,
        "top_providers": top_providers,
        "top_regions": regions,
        "empty_tables_count": empty_tables,
        "failed_crawl_count": failed_crawl,
    }
    out_path = DATA_DIR / "catalog_summary.json"
    out_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="L1: 拉取官方 23,897 张数据表目录入 SQLite")
    parser.add_argument("--size", type=int, default=100, help="每页拉取条数（官方最大 100）")
    parser.add_argument("--workers", type=int, default=4, help="并发线程数（建议 3-5 防限流）")
    parser.add_argument("--max-pages", type=int, default=0, help="限制最大拉取页数（0 表示全量）")
    parser.add_argument("--delay", type=float, default=0.12, help="单线程请求间隔秒数")
    parser.add_argument("--retries", type=int, default=3, help="单页失败重试次数")
    parser.add_argument("--reset", action="store_true", help="清空断点进度从第 1 页重跑")
    args = parser.parse_args()

    size = max(1, min(100, args.size))
    conn = init_db(DB_PATH)

    if args.reset:
        conn.execute("DELETE FROM ingest_progress")
        conn.commit()
        print("[INFO] 已清空断点续传记录")

    print(f"[L1] 探测第 1 页 (size={size})...")
    first_data = fetch_page(1, size=size, retries=args.retries)
    total_remote = int(first_data.get("total", 0))
    total_pages = int(first_data.get("pages", 1))
    target_pages = min(total_pages, args.max_pages) if args.max_pages > 0 else total_pages
    print(f"[L1] 远端全库共 {total_remote:,} 张表 / {total_pages} 页；本次计划拉取前 {target_pages} 页。")

    done_pages = {
        row[0] for row in conn.execute("SELECT page FROM ingest_progress WHERE status='done'").fetchall()
    }
    if 1 not in done_pages:
        upsert_records(conn, 1, first_data.get("records", []))
        done_pages.add(1)

    pending_pages = [p for p in range(1, target_pages + 1) if p not in done_pages]
    print(f"[L1] 已完成 {len(done_pages)} 页，待拉取 {len(pending_pages)} 页（并发={args.workers}）。")

    failed_pages: list[int] = []
    start_ts = time.time()
    completed = 0

    def _worker(p: int) -> tuple[int, list[dict[str, Any]]]:
        if args.delay > 0:
            time.sleep(args.delay)
        payload = fetch_page(p, size=size, retries=args.retries)
        return p, payload.get("records", [])

    if pending_pages:
        with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
            future_map = {pool.submit(_worker, p): p for p in pending_pages}
            for fut in concurrent.futures.as_completed(future_map):
                p = future_map[fut]
                try:
                    page_num, recs = fut.result()
                    upsert_records(conn, page_num, recs)
                    completed += 1
                    if completed % 10 == 0 or completed == len(pending_pages):
                        elapsed = time.time() - start_ts
                        rate = completed / max(elapsed, 0.01)
                        eta = (len(pending_pages) - completed) / max(rate, 0.01)
                        print(
                            f"  进度: {completed}/{len(pending_pages)} 页 | "
                            f"速率: {rate:.1f} 页/s | 预计剩余: {eta:.0f}s"
                        )
                except Exception as exc:
                    print(f"  [WARN] 第 {p} 页拉取失败: {exc}", file=sys.stderr)
                    failed_pages.append(p)

    summary = export_summary(conn)
    conn.close()

    print("\n========== L1 全量入库完成 ==========")
    print(f"数据库路径: {DB_PATH}")
    print(f"已入库总表数: {summary['total_ingested']:,}")
    print(f"开放等级分布: {summary['open_type_distribution']}")
    print(f"空表数(dataCount=0): {summary['empty_tables_count']:,} | 采集异常数: {summary['failed_crawl_count']:,}")
    if failed_pages:
        print(f"[WARN] 有 {len(failed_pages)} 页拉取失败，直接重跑本脚本即可自动断点补齐: {failed_pages[:10]}")
    print(f"统计画像已导出: {DATA_DIR / 'catalog_summary.json'}")


if __name__ == "__main__":
    main()
