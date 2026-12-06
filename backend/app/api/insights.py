from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter

from app.api.agents import _require_pool
from app.schemas.audit import InsightsSummaryResponse

router = APIRouter(prefix="/api/insights", tags=["insights"])


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg."""
    if isinstance(value, str):
        return json.loads(value)
    return value


@router.get("/summary", response_model=InsightsSummaryResponse)
async def get_insights_summary() -> InsightsSummaryResponse:
    """Aggregate live PostGIS grounding, enforcement, officer dispatch, and FinOps metrics."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        total_parcels = int(
            await conn.fetchval("SELECT COUNT(*)::int FROM parcels;") or 0
        )
        audit_rows = await conn.fetch(
            """
            SELECT
                status,
                overlap_sq_meters,
                spatial_result,
                compliance_result,
                trace_steps,
                officer_review
            FROM audit_logs;
            """
        )
        patrol_row = await conn.fetchrow(
            """
            SELECT
                COALESCE(SUM(zero_cost_skips), 0)::int AS zero_cost_skips,
                COALESCE(SUM(gemini_calls_saved), 0)::int AS gemini_calls_saved
            FROM patrol_runs;
            """
        )

    total_audits = len(audit_rows)
    grounded_count = 0
    latencies: list[int] = []
    st_union_count = 0
    enforcement_count = 0
    disaster_count = 0
    cleared_count = 0
    dispatched_count = 0
    total_overlap = 0.0

    for row in audit_rows:
        status = str(row["status"])
        overlap = float(row["overlap_sq_meters"] or 0.0)
        total_overlap += overlap

        spatial = _parse_json_field(row["spatial_result"]) or {}
        compliance = _parse_json_field(row["compliance_result"]) or {}
        trace_steps = _parse_json_field(row["trace_steps"]) or []
        review = _parse_json_field(row["officer_review"]) or {}

        if compliance.get("grounded_in_postgis", True):
            grounded_count += 1

        if spatial.get("used_st_union") or int(spatial.get("detection_count") or 1) >= 2:
            st_union_count += 1

        if status == "issue_enforcement_notice":
            enforcement_count += 1
        elif status == "dispatch_disaster_relief":
            disaster_count += 1
        else:
            cleared_count += 1

        review_status = str(review.get("status") or "pending_review")
        completed_actions = review.get("completed_actions") or []
        if review_status in ("dispatched", "closed") or len(completed_actions) > 0:
            dispatched_count += 1

        if isinstance(trace_steps, list) and trace_steps:
            first = trace_steps[0]
            if isinstance(first, dict) and isinstance(first.get("total_latency_ms"), int):
                latencies.append(first["total_latency_ms"])
            else:
                step_sum = sum(
                    int(s.get("latency_ms", 0) or 0)
                    for s in trace_steps
                    if isinstance(s, dict)
                )
                if step_sum > 0:
                    latencies.append(step_sum)

    grounded_pct = (
        round((grounded_count / total_audits) * 100.0, 1) if total_audits > 0 else 100.0
    )
    avg_latency_ms = int(round(sum(latencies) / len(latencies))) if latencies else 0

    finops_skips = int(patrol_row["zero_cost_skips"] or 0) if patrol_row else 0
    finops_saved = int(patrol_row["gemini_calls_saved"] or 0) if patrol_row else 0

    return InsightsSummaryResponse(
        total_parcels=total_parcels,
        total_audits=total_audits,
        postgis_grounded_pct=grounded_pct,
        avg_pipeline_latency_ms=avg_latency_ms,
        st_union_audits_count=st_union_count,
        enforcement_notices_count=enforcement_count,
        disaster_relief_count=disaster_count,
        cleared_audits_count=cleared_count,
        dispatched_cases_count=dispatched_count,
        total_verified_overlap_sq_m=round(total_overlap, 2),
        finops_zero_cost_skips=finops_skips,
        finops_gemini_calls_saved=finops_saved,
        finops_cost_saved_usd=round(finops_saved * 0.0025, 4),
    )
