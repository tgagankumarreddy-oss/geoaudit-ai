from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, model_validator


class NormalizedBBox(BaseModel):
    """Normalized [0.0, 1.0] image bounding box coordinates."""

    x_min: float = Field(..., ge=0.0, le=1.0)
    y_min: float = Field(..., ge=0.0, le=1.0)
    x_max: float = Field(..., ge=0.0, le=1.0)
    y_max: float = Field(..., ge=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_bounds(self) -> "NormalizedBBox":
        if self.x_min >= self.x_max:
            raise ValueError("x_min must be strictly less than x_max")
        if self.y_min >= self.y_max:
            raise ValueError("y_min must be strictly less than y_max")
        return self


class DetectedAnomaly(BaseModel):
    """Individual physical anomaly localized by Agent 1 ([ymin, xmin, ymax, xmax])."""

    label: str
    anomaly_type: str
    normalized_bbox: list[float] = Field(..., min_length=4, max_length=4)
    confidence: float = Field(..., ge=0.0, le=1.0)
    severity_score: float = Field(..., ge=0.0, le=1.0)

    @model_validator(mode="after")
    def validate_bbox_coords(self) -> "DetectedAnomaly":
        ymin, xmin, ymax, xmax = self.normalized_bbox
        for coord in (ymin, xmin, ymax, xmax):
            if coord < 0.0 or coord > 1.0:
                raise ValueError("All normalized_bbox coordinates must lie in [0.0, 1.0]")
        if ymin >= ymax:
            raise ValueError("normalized_bbox ymin must be strictly less than ymax")
        if xmin >= xmax:
            raise ValueError("normalized_bbox xmin must be strictly less than xmax")
        return self


VisionChangeType = Literal[
    "illegal_construction",
    "deforestation",
    "flood_inundation",
    "land_clearing",
    "structural_damage",
    "no_change",
]


class VisionChangeResult(BaseModel):
    """Output contract for Agent 1 (Multimodal Vision Change Detector)."""

    change_detected: bool
    change_type: VisionChangeType
    severity_score: float = Field(..., ge=0.0, le=1.0)
    confidence: float = Field(..., ge=0.0, le=1.0)
    normalized_bbox: Optional[NormalizedBBox] = None
    detections: list[DetectedAnomaly] = Field(default_factory=list)
    visual_evidence: str
    recommended_pathway: Literal["enforcement", "disaster_relief", "no_action"]

    @model_validator(mode="after")
    def validate_change_consistency(self) -> "VisionChangeResult":
        if self.change_detected:
            if self.normalized_bbox is None:
                raise ValueError(
                    "normalized_bbox is required when change_detected is True"
                )
        else:
            if self.severity_score != 0.0:
                raise ValueError(
                    "severity_score must be 0.0 when change_detected is False"
                )
            if self.normalized_bbox is not None:
                raise ValueError(
                    "normalized_bbox must be None when change_detected is False"
                )
        return self


class VisionAnalyzeParcelRequest(BaseModel):
    """Request contract for analyzing a seeded parcel by ID or code."""

    parcel_id: Optional[str] = None
    parcel_code: Optional[str] = None

    @model_validator(mode="after")
    def validate_identifier(self) -> "VisionAnalyzeParcelRequest":
        has_id = bool(self.parcel_id and self.parcel_id.strip())
        has_code = bool(self.parcel_code and self.parcel_code.strip())
        if not has_id and not has_code:
            raise ValueError("At least one of parcel_id or parcel_code must be provided")
        return self


class VisionAnalysisResponse(BaseModel):
    """API response contract for isolated Agent 1 vision analysis."""

    parcel_id: Optional[str] = None
    parcel_code: Optional[str] = None
    model_used: str
    thinking_level: str
    latency_ms: int = Field(..., ge=0)
    attempts: int = Field(..., ge=1)
    result: VisionChangeResult


SpatialVerificationStatus = Literal[
    "verified_encroachment",
    "outside_restricted_boundary",
    "within_tolerance",
    "no_change_to_verify",
]


class ProjectedEnvelope(BaseModel):
    """Geographic WGS84 (EPSG:4326) bounding envelope projected from NormalizedBBox."""

    min_lon: float
    min_lat: float
    max_lon: float
    max_lat: float

    @model_validator(mode="after")
    def validate_envelope(self) -> "ProjectedEnvelope":
        if self.min_lon >= self.max_lon:
            raise ValueError("min_lon must be strictly less than max_lon")
        if self.min_lat >= self.max_lat:
            raise ValueError("min_lat must be strictly less than max_lat")
        return self


class PerDetectionSpatialMetric(BaseModel):
    """Individual PostGIS metric row for a single detected anomaly."""

    label: str
    detected_area_sq_meters: float = Field(..., ge=0.0)
    overlap_sq_meters: float = Field(..., ge=0.0)
    intersects_restricted_zone: bool


class SpatialVerificationResult(BaseModel):
    """Output contract for Agent 2 (PostGIS Spatial Verifier)."""

    verification_status: SpatialVerificationStatus
    intersects_restricted_zone: bool
    overlap_sq_meters: float = Field(..., ge=0.0)
    detected_area_sq_meters: float = Field(..., ge=0.0)
    parcel_area_sq_meters: float = Field(..., ge=0.0)
    overlap_percentage_of_parcel: float = Field(..., ge=0.0, le=100.0)
    overlap_percentage_of_detected: float = Field(..., ge=0.0, le=100.0)
    distance_to_boundary_meters: float = Field(..., ge=0.0)
    max_allowed_overlap_sq_m: float = Field(..., ge=0.0)
    projected_envelope: Optional[ProjectedEnvelope] = None
    detected_geojson: Optional[dict[str, Any]] = None
    intersection_geojson: Optional[dict[str, Any]] = None
    sql_operations: list[str]
    spatial_summary: str
    detection_count: int = Field(1, ge=0)
    used_st_union: bool = False
    per_detection_metrics: list[PerDetectionSpatialMetric] = Field(default_factory=list)
    detected_features_geojson: Optional[dict[str, Any]] = None


class SpatialVerifyRequest(BaseModel):
    """Request contract for isolated Agent 2 PostGIS spatial verification."""

    parcel_id: Optional[str] = None
    parcel_code: Optional[str] = None
    change_detected: bool = True
    normalized_bbox: Optional[NormalizedBBox] = None

    @model_validator(mode="after")
    def validate_request(self) -> "SpatialVerifyRequest":
        has_id = bool(self.parcel_id and self.parcel_id.strip())
        has_code = bool(self.parcel_code and self.parcel_code.strip())
        if not has_id and not has_code:
            raise ValueError("At least one of parcel_id or parcel_code must be provided")
        if self.change_detected and self.normalized_bbox is None:
            raise ValueError(
                "normalized_bbox is required when change_detected is True"
            )
        return self


class SpatialAnalysisResponse(BaseModel):
    """API response contract for isolated Agent 2 PostGIS spatial verification."""

    parcel_id: str
    parcel_code: str
    engine: str
    latency_ms: int = Field(..., ge=0)
    result: SpatialVerificationResult


ComplianceDecision = Literal[
    "issue_enforcement_notice",
    "dispatch_disaster_relief",
    "cleared_outside_boundary",
    "within_statutory_tolerance",
    "no_action_required",
]

CompliancePriority = Literal["critical", "high", "medium", "low", "none"]


class ComplianceResult(BaseModel):
    """Output contract for Agent 3 (Compliance & Disaster-Relief Orchestrator)."""

    decision: ComplianceDecision
    priority: CompliancePriority
    rule_category: Literal["enforcement", "disaster_relief", "advisory"]
    cited_rule_codes: list[str]
    authority_name: str
    notice_title: str
    executive_summary: str
    formal_notice_body: str
    recommended_actions: list[str]
    grounded_in_postgis: bool


class ComplianceSynthesizeRequest(BaseModel):
    """Request contract for isolated Agent 3 compliance synthesis."""

    parcel_id: Optional[str] = None
    parcel_code: Optional[str] = None
    vision_result: VisionChangeResult
    spatial_result: SpatialVerificationResult
    persist_audit: bool = False

    @model_validator(mode="after")
    def validate_identifier(self) -> "ComplianceSynthesizeRequest":
        has_id = bool(self.parcel_id and self.parcel_id.strip())
        has_code = bool(self.parcel_code and self.parcel_code.strip())
        if not has_id and not has_code:
            raise ValueError("At least one of parcel_id or parcel_code must be provided")
        return self


class ComplianceAnalysisResponse(BaseModel):
    """API response contract for isolated Agent 3 compliance synthesis."""

    parcel_id: str
    parcel_code: str
    model_used: str
    thinking_level: str
    latency_ms: int = Field(..., ge=0)
    attempts: int = Field(..., ge=1)
    audit_id: Optional[str] = None
    result: ComplianceResult


AgentTraceStatus = Literal["completed", "skipped", "failed"]


class AgentTraceStep(BaseModel):
    """Structured telemetry event for an agent pipeline stage."""

    step_number: int = Field(..., ge=1, le=3)
    agent_id: Literal["agent_1_vision", "agent_2_postgis", "agent_3_compliance"]
    agent_name: str
    status: AgentTraceStatus
    model_or_engine: str
    latency_ms: int = Field(..., ge=0)
    attempts: int = Field(1, ge=1)
    summary: str


class ParcelSummary(BaseModel):
    """Geospatial parcel metadata and imagery references."""

    id: str
    parcel_code: str
    name: str
    zone_type: str
    jurisdiction: str
    description: str
    scenario_label: str
    area_sq_meters: float = Field(..., ge=0.0)
    imagery_bounds: dict[str, float]
    bounds: list[list[float]]
    boundary_geojson: dict
    sample_before_url: str
    sample_after_url: str
    has_sample_imagery: bool = True


class ZoningRuleSummary(BaseModel):
    """Statutory zoning or disaster-relief regulation linked to a zone type."""

    id: str
    rule_code: str
    zone_type: str
    rule_category: Literal["enforcement", "disaster_relief"]
    title: str
    regulation_text: str
    max_allowed_overlap_sq_m: float = Field(..., ge=0.0)
    authority_name: str
    recommended_actions: list[str]


class ParcelDetailResponse(BaseModel):
    """Detailed parcel payload including matching statutory zoning rules."""

    parcel: ParcelSummary
    zoning_rules: list[ZoningRuleSummary]


class AuditRunRequest(BaseModel):
    """Request contract for running the unified 3-agent audit pipeline on a seeded parcel."""

    parcel_id: Optional[str] = None
    parcel_code: Optional[str] = None
    imagery_source: Literal["auto", "sample", "satellite"] = "auto"

    @model_validator(mode="after")
    def validate_identifier(self) -> "AuditRunRequest":
        has_id = bool(self.parcel_id and self.parcel_id.strip())
        has_code = bool(self.parcel_code and self.parcel_code.strip())
        if not has_id and not has_code:
            raise ValueError("At least one of parcel_id or parcel_code must be provided")
        return self


class AuditRunResponse(BaseModel):
    """Full 3-agent audit pipeline response contract."""

    audit_id: str
    parcel_id: str
    parcel_code: str
    parcel_name: str
    zone_type: str
    jurisdiction: str
    source_mode: Literal["curated_sample", "custom_upload"]
    status: ComplianceDecision
    overlap_sq_meters: float = Field(..., ge=0.0)
    total_latency_ms: int = Field(..., ge=0)
    created_at: str
    boundary_geojson: dict[str, Any]
    imagery_bounds: dict[str, float]
    vision: VisionChangeResult
    spatial: SpatialVerificationResult
    compliance: ComplianceResult
    trace_steps: list[AgentTraceStep]
    officer_review: "OfficerReviewState" = Field(
        default_factory=lambda: OfficerReviewState()
    )


class AuditHistoryItem(BaseModel):
    """Lightweight summary row for persisted audit history listings."""

    audit_id: str
    parcel_id: str
    parcel_code: str
    parcel_name: str
    zone_type: str
    status: str
    priority: CompliancePriority
    decision_title: str
    overlap_sq_meters: float = Field(..., ge=0.0)
    total_latency_ms: int = Field(..., ge=0)
    created_at: str
    officer_review: "OfficerReviewState" = Field(
        default_factory=lambda: OfficerReviewState()
    )


OfficerReviewStatus = Literal[
    "pending_review", "in_progress", "dispatched", "closed"
]


class OfficerReviewState(BaseModel):
    """Neon-persisted officer operational dispatch checklist and notes state."""

    status: OfficerReviewStatus = "pending_review"
    completed_actions: list[int] = Field(default_factory=list)
    notes: str = ""
    updated_at: Optional[str] = None


class OfficerReviewUpdateRequest(BaseModel):
    """Partial update payload for PATCH /api/audits/{audit_id}/review."""

    status: Optional[OfficerReviewStatus] = None
    completed_actions: Optional[list[int]] = None
    notes: Optional[str] = None


class InsightsSummaryResponse(BaseModel):
    """Aggregated system reliability, PostGIS grounding, and FinOps savings metrics."""

    total_parcels: int = Field(..., ge=0)
    total_audits: int = Field(..., ge=0)
    postgis_grounded_pct: float = Field(..., ge=0.0, le=100.0)
    avg_pipeline_latency_ms: int = Field(..., ge=0)
    st_union_audits_count: int = Field(..., ge=0)
    enforcement_notices_count: int = Field(..., ge=0)
    disaster_relief_count: int = Field(..., ge=0)
    cleared_audits_count: int = Field(..., ge=0)
    dispatched_cases_count: int = Field(..., ge=0)
    total_verified_overlap_sq_m: float = Field(..., ge=0.0)
    finops_zero_cost_skips: int = Field(..., ge=0)
    finops_gemini_calls_saved: int = Field(..., ge=0)
    finops_cost_saved_usd: float = Field(..., ge=0.0)


class AuditHistoryResponse(BaseModel):
    """Paginated/filtered audit history listing response."""

    total: int = Field(..., ge=0)
    items: list[AuditHistoryItem]


class AuditVerifyResponse(BaseModel):
    """Public cryptographic verification record computed from Neon audit_logs."""

    verified: bool
    audit_id: str
    parcel_code: str
    parcel_name: str
    jurisdiction: str
    decision: ComplianceDecision
    overlap_sq_meters: float = Field(..., ge=0.0)
    distance_to_boundary_meters: float = Field(..., ge=0.0)
    cited_rule_codes: list[str]
    integrity_hash: str
    created_at: str
    grounded_in_postgis: bool = True
