"""CivicTwin 3D (数图) FastAPI Backend Starter."""
from __future__ import annotations

import hashlib
import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

import sys

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR / "scripts"))
from db_schema import DATA_DIR, DB_PATH, get_conn  # noqa: E402

app = FastAPI(title="CivicTwin 3D · 数图可信数据网关 API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class MatchRequest(BaseModel):
    question: str
    track_mode: str = "03"
    limit: int = 6


@app.get("/api/overview/3d-map")
def get_3d_map() -> dict[str, Any]:
    snap = DATA_DIR / "3d_map_snapshot.json"
    if not snap.exists():
        raise HTTPException(status_code=404, detail="请先依次运行 scripts/ingest_catalog.py -> clean_and_classify.py -> pii_scanner.py")
    return json.loads(snap.read_text(encoding="utf-8"))


@app.get("/api/tables/{source_code}/audit")
def audit_table(source_code: str) -> dict[str, Any]:
    conn = get_conn(DB_PATH)
    tbl = conn.execute("SELECT * FROM raw_tables WHERE source_code = ?", (source_code,)).fetchone()
    if not tbl:
        conn.close()
        raise HTTPException(status_code=404, detail=f"未找到表 {source_code}")
    cols = [
        dict(r)
        for r in conn.execute(
            "SELECT col_name, is_noise, noise_type, pii_level, pii_category, guard_action, policy_ref "
            "FROM table_columns WHERE source_code = ?",
            (source_code,),
        ).fetchall()
    ]
    conn.close()
    return {
        "table": dict(tbl),
        "columns": cols,
        "blocked_or_masked": [c for c in cols if c["guard_action"] in ("Block", "Mask")],
    }


@app.post("/api/match")
def match_question(req: MatchRequest) -> dict[str, Any]:
    q = req.question.strip()
    if not q:
        raise HTTPException(status_code=400, detail="问题不能为空")

    conn = get_conn(DB_PATH)
    # 轻量关键词召回（后续可扩展语义向量与跨表关联）
    tokens = [t for t in q.replace("，", " ").replace("、", " ").split() if len(t) >= 2]
    if not tokens:
        tokens = [q[:4]]

    like_clauses = " OR ".join(["title LIKE ? OR description LIKE ? OR domain_tag LIKE ?" for _ in tokens])
    params: list[Any] = []
    for tok in tokens:
        pat = f"%{tok}%"
        params.extend([pat, pat, pat])

    rows = [
        dict(r)
        for r in conn.execute(
            f"""
            SELECT source_code, title, provider, domain_tag, open_type, data_count,
                   hygiene_score, risk_level, spatial_flag, noise_col_count, pii_col_count
            FROM raw_tables
            WHERE {like_clauses}
            ORDER BY CASE WHEN open_type='A' THEN 0 ELSE 1 END, hygiene_score DESC, data_count DESC
            LIMIT ?
            """,
            params + [req.limit],
        ).fetchall()
    ]

    a_tables = [r for r in rows if r["open_type"] == "A"]
    b_tables = [r for r in rows if r["open_type"] != "A"]

    run_id = f"run_{uuid.uuid4().hex[:10]}"
    input_hash = hashlib.sha256(f"{q}|{req.track_mode}".encode("utf-8")).hexdigest()[:16]
    result_payload = {
        "run_id": run_id,
        "question": q,
        "recommended_a_tables": a_tables,
        "compliance_warning_b_tables": b_tables,
        "citation_required": True,
    }
    output_hash = hashlib.sha256(
        json.dumps(result_payload, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()[:16]

    conn.execute(
        """
        INSERT INTO run_manifests (run_id, query_text, matched_codes_json, guard_logs_json,
                                   input_hash, output_hash, result_snapshot_json)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """,
        (
            run_id,
            q,
            json.dumps([r["source_code"] for r in rows], ensure_ascii=False),
            json.dumps({"b_warnings": len(b_tables)}, ensure_ascii=False),
            input_hash,
            output_hash,
            json.dumps(result_payload, ensure_ascii=False),
        ),
    )
    conn.commit()
    conn.close()

    result_payload["input_hash"] = input_hash
    result_payload["output_hash"] = output_hash
    return result_payload
