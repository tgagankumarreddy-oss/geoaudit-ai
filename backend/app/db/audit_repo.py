from __future__ import annotations

from datetime import datetime, timezone
import json
from typing import Any, Optional
from uuid import UUID

import asyncpg


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg when unparsed."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def _record_to_audit_dict(row: asyncpg.Record) -> dict[str, Any]:
    """Convert an audit_logs + parcels join record into a clean dictionary."""
    trace_steps = _parse_json_field(row["trace_steps"])
    if not isinstance(trace_steps, list):
        trace_steps = []

    source_mode = "curated_sample"
    computed_latency = 0
    for step in trace_steps:
        if isinstance(step, dict):
            computed_latency += int(step.get("latency_ms", step.get("duration_ms", 0)) or 0)

    total_latency_ms = computed_latency
    if trace_steps and isinstance(trace_steps[0], dict):
        if trace_steps[0].get("source_mode") in ("curated_sample", "custom_upload"):
            source_mode = trace_steps[0]["source_mode"]
        if isinstance(trace_steps[0].get("total_latency_ms"), int):
            total_latency_ms = trace_steps[0]["total_latency_ms"]

    imagery_bounds_raw = _parse_json_field(row["imagery_bounds"])
    imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}

    raw_review = _parse_json_field(row["officer_review"]) if "officer_review" in row else None
    if not isinstance(raw_review, dict):
        raw_review = {}
    officer_review = {
        "status": raw_review.get("status") or "pending_review",
        "completed_actions": [
            int(i) for i in (raw_review.get("completed_actions") or []) if isinstance(i, int)
        ],
        "notes": str(raw_review.get("notes") or ""),
        "updated_at": raw_review.get("updated_at"),
    }

    return {
        "audit_id": str(row["audit_id"]),
        "parcel_id": str(row["parcel_id"]),
        "parcel_code": row["parcel_code"],
        "parcel_name": row["parcel_name"],
        "zone_type": row["zone_type"],
        "jurisdiction": row["jurisdiction"],
        "source_mode": source_mode,
        "status": row["status"],
        "overlap_sq_meters": float(row["overlap_sq_meters"]),
        "total_latency_ms": total_latency_ms,
        "boundary_geojson": _parse_json_field(row["boundary_geojson"]),
        "imagery_bounds": imagery_bounds,
        "detected_geojson": (
            _parse_json_field(row["detected_geojson"])
            if row["detected_geojson"] is not None
            else None
        ),
        "vision_result": _parse_json_field(row["vision_result"]),
        "spatial_result": _parse_json_field(row["spatial_result"]),
        "compliance_result": _parse_json_field(row["compliance_result"]),
        "trace_steps": trace_steps,
        "officer_review": officer_review,
        "created_at": row["created_at"].isoformat(),
    }


async def fetch_zoning_rules_for_zone(
    conn: asyncpg.Connection, zone_type: str
) -> list[dict[str, Any]]:
    """Fetch all statutory zoning/relief rules matching a zone_type ordered by rule_code."""
    rows = await conn.fetch(
        """
        SELECT
            id,
            rule_code,
            zone_type,
            rule_category,
            title,
            regulation_text,
            max_allowed_overlap_sq_m,
            authority_name,
            recommended_actions
        FROM zoning_rules
        WHERE zone_type = $1
        ORDER BY rule_code ASC;
        """,
        zone_type,
    )
    return [
        {
            "id": str(row["id"]),
            "rule_code": row["rule_code"],
            "zone_type": row["zone_type"],
            "rule_category": row["rule_category"],
            "title": row["title"],
            "regulation_text": row["regulation_text"],
            "max_allowed_overlap_sq_m": float(row["max_allowed_overlap_sq_m"]),
            "authority_name": row["authority_name"],
            "recommended_actions": list(
                _parse_json_field(row["recommended_actions"])
            ),
        }
        for row in rows
    ]


async def insert_audit_log(
    conn: asyncpg.Connection,
    *,
    parcel_id: str,
    status: str,
    overlap_sq_meters: float,
    detected_geojson: Optional[dict[str, Any]],
    vision_result: dict[str, Any],
    spatial_result: dict[str, Any],
    compliance_result: dict[str, Any],
    trace_steps: list[dict[str, Any]],
) -> str:
    """Persist an audit run record with PostGIS geometry into audit_logs and return audit_id."""
    parcel_uuid = UUID(parcel_id)
    geojson_text = json.dumps(detected_geojson) if detected_geojson is not None else None

    audit_id = await conn.fetchval(
        """
        INSERT INTO audit_logs (
            parcel_id,
            status,
            overlap_sq_meters,
            detected_geom,
            vision_result,
            spatial_result,
            compliance_result,
            trace_steps
        )
        VALUES (
            $1,
            $2,
            $3,
            CASE
                WHEN $4::text IS NOT NULL
                THEN ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)
                ELSE NULL
            END,
            $5::jsonb,
            $6::jsonb,
            $7::jsonb,
            $8::jsonb
        )
        RETURNING audit_id::text;
        """,
        parcel_uuid,
        status,
        float(overlap_sq_meters),
        geojson_text,
        json.dumps(vision_result),
        json.dumps(spatial_result),
        json.dumps(compliance_result),
        json.dumps(trace_steps),
    )
    return str(audit_id)


async def get_audit_log_by_id(
    conn: asyncpg.Connection, audit_id: str
) -> Optional[dict[str, Any]]:
    """Fetch a single persisted audit row with detected GeoJSON and parcel metadata."""
    try:
        audit_uuid = UUID(audit_id)
    except ValueError:
        return None

    row = await conn.fetchrow(
        """
        SELECT
            a.audit_id,
            a.parcel_id,
            p.parcel_code,
            p.name AS parcel_name,
            p.zone_type,
            p.jurisdiction,
            ST_AsGeoJSON(p.boundary_geom)::json AS boundary_geojson,
            p.imagery_bounds,
            a.status,
            a.overlap_sq_meters,
            CASE
                WHEN a.detected_geom IS NOT NULL
                THEN ST_AsGeoJSON(a.detected_geom)::json
                ELSE NULL
            END AS detected_geojson,
            a.vision_result,
            a.spatial_result,
            a.compliance_result,
            a.trace_steps,
            a.officer_review,
            a.created_at
        FROM audit_logs a
        JOIN parcels p ON a.parcel_id = p.id
        WHERE a.audit_id = $1::uuid;
        """,
        audit_uuid,
    )
    return _record_to_audit_dict(row) if row is not None else None


async def count_audit_logs(
    conn: asyncpg.Connection, parcel_code: Optional[str] = None
) -> int:
    """Return total persisted audit count, optionally filtered by parcel_code."""
    clean_code = parcel_code.strip() if parcel_code else None
    if clean_code:
        count = await conn.fetchval(
            """
            SELECT COUNT(*)
            FROM audit_logs a
            JOIN parcels p ON a.parcel_id = p.id
            WHERE UPPER(p.parcel_code) = UPPER($1);
            """,
            clean_code,
        )
    else:
        count = await conn.fetchval("SELECT COUNT(*) FROM audit_logs;")
    return int(count or 0)


async def list_recent_audit_logs(
    conn: asyncpg.Connection,
    limit: int = 20,
    parcel_code: Optional[str] = None,
) -> list[dict[str, Any]]:
    """List recent persisted audits ordered by created_at DESC joined with parcels."""
    safe_limit = max(1, min(limit, 100))
    clean_code = parcel_code.strip() if parcel_code else None

    if clean_code:
        rows = await conn.fetch(
            """
            SELECT
                a.audit_id,
                a.parcel_id,
                p.parcel_code,
                p.name AS parcel_name,
                p.zone_type,
                p.jurisdiction,
                ST_AsGeoJSON(p.boundary_geom)::json AS boundary_geojson,
                p.imagery_bounds,
                a.status,
                a.overlap_sq_meters,
                CASE
                    WHEN a.detected_geom IS NOT NULL
                    THEN ST_AsGeoJSON(a.detected_geom)::json
                    ELSE NULL
                END AS detected_geojson,
                a.vision_result,
                a.spatial_result,
                a.compliance_result,
                a.trace_steps,
                a.officer_review,
                a.created_at
            FROM audit_logs a
            JOIN parcels p ON a.parcel_id = p.id
            WHERE UPPER(p.parcel_code) = UPPER($1)
            ORDER BY a.created_at DESC
            LIMIT $2;
            """,
            clean_code,
            safe_limit,
        )
    else:
        rows = await conn.fetch(
            """
            SELECT
                a.audit_id,
                a.parcel_id,
                p.parcel_code,
                p.name AS parcel_name,
                p.zone_type,
                p.jurisdiction,
                ST_AsGeoJSON(p.boundary_geom)::json AS boundary_geojson,
                p.imagery_bounds,
                a.status,
                a.overlap_sq_meters,
                CASE
                    WHEN a.detected_geom IS NOT NULL
                    THEN ST_AsGeoJSON(a.detected_geom)::json
                    ELSE NULL
                END AS detected_geojson,
                a.vision_result,
                a.spatial_result,
                a.compliance_result,
                a.trace_steps,
                a.officer_review,
                a.created_at
            FROM audit_logs a
            JOIN parcels p ON a.parcel_id = p.id
            ORDER BY a.created_at DESC
            LIMIT $1;
            """,
            safe_limit,
        )
    return [_record_to_audit_dict(row) for row in rows]


async def delete_audit_log_by_id(conn: asyncpg.Connection, audit_id: str) -> bool:
    """Delete a persisted audit record by UUID, returning True if a row was removed."""
    try:
        audit_uuid = UUID(audit_id)
    except ValueError:
        return False

    deleted = await conn.fetchval(
        "DELETE FROM audit_logs WHERE audit_id = $1 RETURNING audit_id;",
        audit_uuid,
    )
    return deleted is not None


async def update_audit_officer_review(
    conn: asyncpg.Connection,
    audit_id: str,
    *,
    status: Optional[str] = None,
    completed_actions: Optional[list[int]] = None,
    notes: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    """Persist officer operational dispatch checklist progress and notes into Neon audit_logs."""
    try:
        audit_uuid = UUID(audit_id)
    except ValueError:
        return None

    row = await conn.fetchrow(
        """
        SELECT compliance_result, officer_review
        FROM audit_logs
        WHERE audit_id = $1::uuid;
        """,
        audit_uuid,
    )
    if row is None:
        return None

    compliance = _parse_json_field(row["compliance_result"]) or {}
    actions = compliance.get("recommended_actions") or []
    total_actions = len(actions) if isinstance(actions, list) else 0

    current_review = _parse_json_field(row["officer_review"]) or {}
    if not isinstance(current_review, dict):
        current_review = {}

    if completed_actions is not None:
        filtered = sorted(
            {
                int(idx)
                for idx in completed_actions
                if isinstance(idx, int)
                and idx >= 0
                and (total_actions == 0 or idx < total_actions)
            }
        )
        next_actions = filtered
    else:
        next_actions = [
            int(i)
            for i in (current_review.get("completed_actions") or [])
            if isinstance(i, int)
        ]

    next_notes = (
        notes
        if notes is not None
        else str(current_review.get("notes") or "")
    )

    if status is not None:
        next_status = status
    else:
        if total_actions > 0 and len(next_actions) >= total_actions:
            next_status = "dispatched"
        elif len(next_actions) > 0:
            next_status = "in_progress"
        else:
            next_status = "pending_review"

    next_review = {
        "status": next_status,
        "completed_actions": next_actions,
        "notes": next_notes,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    await conn.execute(
        """
        UPDATE audit_logs
        SET officer_review = $2::jsonb
        WHERE audit_id = $1::uuid;
        """,
        audit_uuid,
        json.dumps(next_review),
    )
    return next_review
