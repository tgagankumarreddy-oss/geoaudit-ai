from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query

from app.api.agents import _lookup_parcel_row, _require_pool
from app.schemas.patrol import (
    PatrolRunRequest,
    PatrolRunResponse,
    PatrolSummaryResponse,
    PatrolTriageItem,
    WebhookTestRequest,
    WebhookTestResponse,
)
from app.services.patrol_service import (
    dispatch_webhook_alert,
    get_patrol_summary,
    is_valid_http_webhook_url,
    list_patrol_runs,
    run_patrol_sweep,
)

router = APIRouter(prefix="/api/patrol", tags=["patrol"])


@router.post("/run", response_model=PatrolRunResponse)
async def execute_patrol_run(payload: PatrolRunRequest) -> PatrolRunResponse:
    """Execute a multi-parcel FinOps patrol sweep and persist results to Neon."""
    pool = await _require_pool()
    async with pool.acquire(timeout=15.0) as conn:
        return await run_patrol_sweep(conn, payload)


@router.get("/runs", response_model=list[PatrolRunResponse])
async def get_recent_patrol_runs(
    limit: int = Query(10, ge=1, le=50),
) -> list[PatrolRunResponse]:
    """List recent persisted autonomous patrol sweeps from Neon."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        return await list_patrol_runs(conn, limit=limit)


@router.get("/summary", response_model=PatrolSummaryResponse)
async def fetch_patrol_summary() -> PatrolSummaryResponse:
    """Return cumulative FinOps telemetry across all persisted patrol sweeps."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        return await get_patrol_summary(conn)


@router.post("/webhook/test", response_model=WebhookTestResponse)
async def test_outbound_webhook(payload: WebhookTestRequest) -> WebhookTestResponse:
    """Validate an http(s) webhook URL and send a sample GeoAudit alert card."""
    if not is_valid_http_webhook_url(payload.webhook_url):
        raise HTTPException(
            status_code=400,
            detail="Invalid webhook_url: must start with http:// or https:// and include a valid host.",
        )

    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await _lookup_parcel_row(conn, None, payload.parcel_code)

    sample_item = PatrolTriageItem(
        parcel_code=str(parcel_row["parcel_code"]),
        parcel_name=str(parcel_row["name"]),
        jurisdiction=str(parcel_row["jurisdiction"]),
        zone_type=str(parcel_row["zone_type"]),
        priority_tier="CRITICAL",
        risk_score=94.2,
        visual_delta_pct=22.86,
        finops_skipped_ai=False,
        latest_decision="issue_enforcement_notice",
        overlap_sq_meters=8298.04,
        recommended_action="Sample GeoAudit AI webhook test alert.",
    )

    delivered, status_code, target_format, detail = await dispatch_webhook_alert(
        payload.webhook_url,
        title=f"GeoAudit AI Test Alert — {sample_item.parcel_code}",
        summary=f"Connectivity test for {sample_item.parcel_name} ({sample_item.jurisdiction}).",
        highlights=[sample_item],
    )

    return WebhookTestResponse(
        delivered=delivered,
        status_code=status_code,
        target_format=target_format,
        detail=detail,
    )
