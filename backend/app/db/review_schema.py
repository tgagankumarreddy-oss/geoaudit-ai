from __future__ import annotations

import asyncpg


async def ensure_review_columns(conn: asyncpg.Connection) -> None:
    """Idempotently add officer_review JSONB ledger column to Neon audit_logs."""
    await conn.execute(
        """
        ALTER TABLE audit_logs
        ADD COLUMN IF NOT EXISTS officer_review JSONB
        NOT NULL DEFAULT '{"status":"pending_review","completed_actions":[],"notes":"","updated_at":null}'::jsonb;
        """
    )
