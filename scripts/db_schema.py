"""SQLite schema and connection helpers for CivicTwin 3D (数图)."""
from __future__ import annotations

import os
import sqlite3
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
DB_PATH = DATA_DIR / "civictwin.db"


def get_conn(db_path: Path | str = DB_PATH) -> sqlite3.Connection:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


def init_db(db_path: Path | str = DB_PATH) -> sqlite3.Connection:
    conn = get_conn(db_path)
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS raw_tables (
            source_code     TEXT PRIMARY KEY,
            resource_id     TEXT,
            title           TEXT,
            provider        TEXT,
            description     TEXT,
            instruction     TEXT,
            source_type     TEXT,
            data_type       TEXT,
            open_type       TEXT,
            region_name     TEXT,
            update_cycle    TEXT,
            data_count      INTEGER DEFAULT 0,
            raw_json_file   TEXT,
            crawl_status    TEXT,
            error_message   TEXT,
            domain_tag      TEXT DEFAULT '未分类',
            hygiene_score   REAL DEFAULT 0,
            risk_level      TEXT DEFAULT 'UNKNOWN',
            spatial_flag    INTEGER DEFAULT 0,
            col_count       INTEGER DEFAULT 0,
            noise_col_count INTEGER DEFAULT 0,
            pii_col_count   INTEGER DEFAULT 0,
            ingested_at     TEXT DEFAULT (datetime('now', 'localtime'))
        );

        CREATE TABLE IF NOT EXISTS table_columns (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            source_code     TEXT NOT NULL,
            col_name        TEXT NOT NULL,
            is_noise        INTEGER DEFAULT 0,
            noise_type      TEXT DEFAULT '',
            pii_level       INTEGER DEFAULT 0,
            pii_category    TEXT DEFAULT 'public_safe',
            guard_action    TEXT DEFAULT 'Allow',
            policy_ref      TEXT DEFAULT '',
            FOREIGN KEY (source_code) REFERENCES raw_tables(source_code) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS table_relations (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            source_a        TEXT NOT NULL,
            source_b        TEXT NOT NULL,
            join_key        TEXT NOT NULL,
            confidence      REAL DEFAULT 0.8
        );

        CREATE TABLE IF NOT EXISTS run_manifests (
            run_id               TEXT PRIMARY KEY,
            query_text           TEXT NOT NULL,
            matched_codes_json   TEXT NOT NULL,
            guard_logs_json      TEXT NOT NULL,
            input_hash           TEXT NOT NULL,
            output_hash          TEXT NOT NULL,
            created_at           TEXT DEFAULT (datetime('now', 'localtime')),
            result_snapshot_json TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ingest_progress (
            page            INTEGER PRIMARY KEY,
            status          TEXT NOT NULL,
            record_count    INTEGER DEFAULT 0,
            updated_at      TEXT DEFAULT (datetime('now', 'localtime'))
        );

        CREATE INDEX IF NOT EXISTS idx_raw_open_type   ON raw_tables(open_type);
        CREATE INDEX IF NOT EXISTS idx_raw_domain      ON raw_tables(domain_tag);
        CREATE INDEX IF NOT EXISTS idx_raw_risk        ON raw_tables(risk_level);
        CREATE INDEX IF NOT EXISTS idx_raw_spatial     ON raw_tables(spatial_flag);
        CREATE INDEX IF NOT EXISTS idx_raw_provider    ON raw_tables(provider);
        CREATE INDEX IF NOT EXISTS idx_raw_data_count  ON raw_tables(data_count);
        CREATE INDEX IF NOT EXISTS idx_cols_source     ON table_columns(source_code);
        CREATE INDEX IF NOT EXISTS idx_cols_pii        ON table_columns(pii_level);
        CREATE INDEX IF NOT EXISTS idx_cols_guard      ON table_columns(guard_action);
        """
    )
    conn.commit()
    return conn


if __name__ == "__main__":
    c = init_db()
    c.close()
    print(f"[OK] Database initialized at {DB_PATH}")
