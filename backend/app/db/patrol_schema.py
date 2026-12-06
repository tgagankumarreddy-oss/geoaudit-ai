from __future__ import annotations

import asyncpg


async def ensure_patrol_tables(conn: asyncpg.Connection) -> None:
    """Create Neon PostgreSQL patrol_runs ledger and index idempotently."""
    await conn.execute(
        """
        CREATE TABLE IF NOT EXISTS patrol_runs (
            id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            mode VARCHAR(24) NOT NULL,
            total_parcels INT NOT NULL,
            critical_count INT NOT NULL DEFAULT 0,
            high_count INT NOT NULL DEFAULT 0,
            cleared_count INT NOT NULL DEFAULT 0,
            zero_cost_skips INT NOT NULL DEFAULT 0,
            gemini_calls_saved INT NOT NULL DEFAULT 0,
            webhook_dispatched BOOLEAN NOT NULL DEFAULT FALSE,
            webhook_status VARCHAR(64) DEFAULT 'not_configured',
            triage_items JSONB NOT NULL DEFAULT '[]'::jsonb,
            duration_ms INT NOT NULL DEFAULT 0,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        """
    )
    await conn.execute(
        """
        CREATE INDEX IF NOT EXISTS idx_patrol_runs_created
            ON patrol_runs (created_at DESC);
        """
    )
