from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field

PatrolMode = Literal["dry_run", "live_ai"]
PatrolPriorityTier = Literal[
    "CRITICAL",
    "HIGH",
    "CLEARED",
    "ZERO_COST_SKIP",
    "PENDING_IMAGERY",
]


class PatrolRunRequest(BaseModel):
    """Request contract for executing an autonomous multi-parcel patrol sweep."""

    parcel_codes: Optional[list[str]] = None
    mode: PatrolMode = "dry_run"
    pixel_diff_threshold_pct: float = Field(default=1.5, ge=0.1, le=25.0)
    webhook_url: Optional[str] = None


class PatrolTriageItem(BaseModel):
    """Per-parcel risk triage output produced by the FinOps pre-filter and audit state."""

    parcel_code: str
    parcel_name: str
    jurisdiction: str
    zone_type: str
    priority_tier: PatrolPriorityTier
    risk_score: float = Field(..., ge=0.0, le=100.0)
    visual_delta_pct: Optional[float] = None
    finops_skipped_ai: bool = False
    latest_audit_id: Optional[str] = None
    latest_decision: Optional[str] = None
    overlap_sq_meters: float = 0.0
    recommended_action: str


class PatrolRunResponse(BaseModel):
    """Persisted autonomous patrol sweep summary and sorted triage queue."""

    id: str
    mode: PatrolMode
    total_parcels: int = Field(..., ge=0)
    critical_count: int = Field(..., ge=0)
    high_count: int = Field(..., ge=0)
    cleared_count: int = Field(..., ge=0)
    zero_cost_skips: int = Field(..., ge=0)
    gemini_calls_saved: int = Field(..., ge=0)
    webhook_dispatched: bool
    webhook_status: str
    triage_items: list[PatrolTriageItem]
    duration_ms: int = Field(..., ge=0)
    created_at: str


class PatrolSummaryResponse(BaseModel):
    """Cumulative FinOps and patrol coverage metrics across all persisted runs."""

    total_sweeps: int = Field(..., ge=0)
    total_parcels_scanned: int = Field(..., ge=0)
    total_zero_cost_skips: int = Field(..., ge=0)
    total_gemini_calls_saved: int = Field(..., ge=0)
    estimated_cost_saved_usd: float = Field(..., ge=0.0)
    latest_run_at: Optional[str] = None


class WebhookTestRequest(BaseModel):
    """Request payload for testing outbound Discord/Slack/JSON webhook alerts."""

    webhook_url: str
    parcel_code: str = "LB-01"


class WebhookTestResponse(BaseModel):
    """Result payload after attempting outbound webhook delivery."""

    delivered: bool
    status_code: Optional[int] = None
    target_format: str
    detail: str
