export interface NormalizedBBox {
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
}

export type VisionChangeType =
  | "illegal_construction"
  | "deforestation"
  | "flood_inundation"
  | "land_clearing"
  | "structural_damage"
  | "no_change";

export interface DetectedAnomaly {
  label: string;
  anomaly_type: string;
  normalized_bbox: number[];
  confidence: number;
  severity_score: number;
}

export interface VisionChangeResult {
  change_detected: boolean;
  change_type: VisionChangeType;
  severity_score: number;
  confidence: number;
  normalized_bbox: NormalizedBBox | null;
  detections?: DetectedAnomaly[];
  visual_evidence: string;
  recommended_pathway: "enforcement" | "disaster_relief" | "no_action";
}

export interface VisionAnalyzeParcelRequest {
  parcel_id?: string | null;
  parcel_code?: string | null;
}

export interface VisionAnalysisResponse {
  parcel_id: string | null;
  parcel_code: string | null;
  model_used: string;
  thinking_level: string;
  latency_ms: number;
  attempts: number;
  result: VisionChangeResult;
}

export type SpatialVerificationStatus =
  | "verified_encroachment"
  | "outside_restricted_boundary"
  | "within_tolerance"
  | "no_change_to_verify";

export interface ProjectedEnvelope {
  min_lon: number;
  min_lat: number;
  max_lon: number;
  max_lat: number;
}

export interface PerDetectionSpatialMetric {
  label: string;
  detected_area_sq_meters: number;
  overlap_sq_meters: number;
  intersects_restricted_zone: boolean;
}

export interface SpatialVerificationResult {
  verification_status: SpatialVerificationStatus;
  intersects_restricted_zone: boolean;
  overlap_sq_meters: number;
  detected_area_sq_meters: number;
  parcel_area_sq_meters: number;
  overlap_percentage_of_parcel: number;
  overlap_percentage_of_detected: number;
  distance_to_boundary_meters: number;
  max_allowed_overlap_sq_m: number;
  projected_envelope: ProjectedEnvelope | null;
  detected_geojson: Record<string, unknown> | null;
  intersection_geojson: Record<string, unknown> | null;
  sql_operations: string[];
  spatial_summary: string;
  detection_count?: number;
  used_st_union?: boolean;
  per_detection_metrics?: PerDetectionSpatialMetric[];
  detected_features_geojson?: Record<string, unknown> | null;
}

export interface SpatialVerifyRequest {
  parcel_id?: string | null;
  parcel_code?: string | null;
  change_detected?: boolean;
  normalized_bbox?: NormalizedBBox | null;
}

export interface SpatialAnalysisResponse {
  parcel_id: string;
  parcel_code: string;
  engine: string;
  latency_ms: number;
  result: SpatialVerificationResult;
}

export type ComplianceDecision =
  | "issue_enforcement_notice"
  | "dispatch_disaster_relief"
  | "cleared_outside_boundary"
  | "within_statutory_tolerance"
  | "no_action_required";

export type CompliancePriority =
  | "critical"
  | "high"
  | "medium"
  | "low"
  | "none";

export interface ComplianceResult {
  decision: ComplianceDecision;
  priority: CompliancePriority;
  rule_category: "enforcement" | "disaster_relief" | "advisory";
  cited_rule_codes: string[];
  authority_name: string;
  notice_title: string;
  executive_summary: string;
  formal_notice_body: string;
  recommended_actions: string[];
  grounded_in_postgis: boolean;
}

export interface ComplianceSynthesizeRequest {
  parcel_id?: string | null;
  parcel_code?: string | null;
  vision_result: VisionChangeResult;
  spatial_result: SpatialVerificationResult;
  persist_audit?: boolean;
}

export interface ComplianceAnalysisResponse {
  parcel_id: string;
  parcel_code: string;
  model_used: string;
  thinking_level: string;
  latency_ms: number;
  attempts: number;
  audit_id: string | null;
  result: ComplianceResult;
}

export type AgentTraceStatus = "completed" | "skipped" | "failed";

export interface AgentTraceStep {
  step_number: number;
  agent_id: "agent_1_vision" | "agent_2_postgis" | "agent_3_compliance";
  agent_name: string;
  status: AgentTraceStatus;
  model_or_engine: string;
  latency_ms: number;
  attempts: number;
  summary: string;
}

export interface ParcelSummary {
  id: string;
  parcel_code: string;
  name: string;
  zone_type: string;
  jurisdiction: string;
  description: string;
  scenario_label: string;
  area_sq_meters: number;
  imagery_bounds: Record<string, number>;
  bounds: number[][];
  boundary_geojson: Record<string, unknown>;
  sample_before_url: string;
  sample_after_url: string;
  has_sample_imagery?: boolean;
}

export type AllowedZoneType =
  | "lakebed_buffer"
  | "forest_reserve"
  | "floodplain_zone"
  | "heritage_plot"
  | "wetland_sanctuary"
  | "custom_protected_zone";

export type AllowedRuleTemplate =
  | "zero_tolerance_encroachment"
  | "disaster_flood_relief"
  | "heritage_buffer_clearance"
  | "coastal_clean_zone";

export interface ParcelCreateRequest {
  name: string;
  jurisdiction: string;
  zone_type: AllowedZoneType;
  scenario_label?: string;
  description?: string;
  parcel_code?: string;
  geojson_polygon: Record<string, unknown>;
  rule_template: AllowedRuleTemplate;
  max_allowed_overlap_sq_m?: number;
}

export interface ParcelDeleteResponse {
  deleted: boolean;
  parcel_code: string;
  message: string;
}

export interface ZoningRuleSummary {
  id: string;
  rule_code: string;
  zone_type: string;
  rule_category: "enforcement" | "disaster_relief";
  title: string;
  regulation_text: string;
  max_allowed_overlap_sq_m: number;
  authority_name: string;
  recommended_actions: string[];
}

export interface ParcelDetailResponse {
  parcel: ParcelSummary;
  zoning_rules: ZoningRuleSummary[];
}

export interface AuditRunRequest {
  parcel_id?: string | null;
  parcel_code?: string | null;
  imagery_source?: "auto" | "sample" | "satellite";
}

export type OfficerReviewStatus =
  | "pending_review"
  | "in_progress"
  | "dispatched"
  | "closed";

export interface OfficerReviewState {
  status: OfficerReviewStatus;
  completed_actions: number[];
  notes: string;
  updated_at: string | null;
}

export interface OfficerReviewUpdateRequest {
  status?: OfficerReviewStatus;
  completed_actions?: number[];
  notes?: string;
}

export interface InsightsSummaryResponse {
  total_parcels: number;
  total_audits: number;
  postgis_grounded_pct: number;
  avg_pipeline_latency_ms: number;
  st_union_audits_count: number;
  enforcement_notices_count: number;
  disaster_relief_count: number;
  cleared_audits_count: number;
  dispatched_cases_count: number;
  total_verified_overlap_sq_m: number;
  finops_zero_cost_skips: number;
  finops_gemini_calls_saved: number;
  finops_cost_saved_usd: number;
}

export interface AuditRunResponse {
  audit_id: string;
  parcel_id: string;
  parcel_code: string;
  parcel_name: string;
  zone_type: string;
  jurisdiction: string;
  source_mode: "curated_sample" | "custom_upload";
  status: ComplianceDecision;
  overlap_sq_meters: number;
  total_latency_ms: number;
  created_at: string;
  boundary_geojson: Record<string, unknown>;
  imagery_bounds: Record<string, number>;
  vision: VisionChangeResult;
  spatial: SpatialVerificationResult;
  compliance: ComplianceResult;
  trace_steps: AgentTraceStep[];
  officer_review?: OfficerReviewState;
}

export interface AuditHistoryItem {
  audit_id: string;
  parcel_id: string;
  parcel_code: string;
  parcel_name: string;
  zone_type: string;
  status: string;
  priority: CompliancePriority;
  decision_title: string;
  overlap_sq_meters: number;
  total_latency_ms: number;
  created_at: string;
  officer_review?: OfficerReviewState;
}

export interface AuditHistoryResponse {
  total: number;
  items: AuditHistoryItem[];
}

export type DatabaseStatus = "connected" | "not_configured" | "error";

export type PostGISStatus =
  | "available"
  | "not_installed"
  | "error"
  | "not_configured";

export interface HealthResponse {
  service: string;
  status: "healthy" | "degraded";
  gemini_model: string;
  agent1_thinking_level: string;
  agent3_thinking_level: string;
  gemini_key_configured: boolean;
  database_status: DatabaseStatus;
  postgis_status: PostGISStatus;
  postgis_version: string | null;
}

export type AuditStreamEvent =
  | {
      event: "stage_started";
      step_number: number;
      agent_id: AgentTraceStep["agent_id"];
      message: string;
    }
  | {
      event: "vision_completed";
      step: AgentTraceStep;
      vision: VisionChangeResult;
    }
  | {
      event: "spatial_completed";
      step: AgentTraceStep;
      spatial: SpatialVerificationResult;
      sql_preview: string;
    }
  | {
      event: "compliance_completed";
      step: AgentTraceStep;
      compliance: ComplianceResult;
    }
  | {
      event: "audit_completed";
      audit: AuditRunResponse;
    }
  | {
      event: "audit_error";
      status_code: number;
      detail: string;
    };

export interface WaybackVintage {
  release_id: string;
  date: string;
  label: string;
}

export interface Sentinel2Metadata {
  stac_status: "available" | "no_scenes_found" | "unavailable";
  scene_count: number;
  baseline_scene_date: string | null;
  latest_scene_date: string | null;
  latest_cloud_cover_pct: number | null;
  platform: string | null;
  scene_ids?: string[];
}

export interface SatelliteFetchRequest {
  before_release_id?: string | null;
  after_release_id?: string | null;
  force_refresh?: boolean;
}

export interface SatelliteFetchResponse {
  parcel_code: string;
  source_provider: string;
  cached: boolean;
  before_image_url: string;
  after_image_url: string;
  before_release_id: string;
  after_release_id: string;
  before_date: string;
  after_date: string;
  zoom_level: number;
  image_width: number;
  image_height: number;
  sentinel2_metadata: Sentinel2Metadata;
}

export interface SatelliteStatusResponse {
  parcel_code: string;
  available: boolean;
  data: SatelliteFetchResponse | null;
}

export type PatrolMode = "dry_run" | "live_ai";

export type PatrolPriorityTier =
  | "CRITICAL"
  | "HIGH"
  | "CLEARED"
  | "ZERO_COST_SKIP"
  | "PENDING_IMAGERY";

export interface PatrolRunRequest {
  parcel_codes?: string[] | null;
  mode?: PatrolMode;
  pixel_diff_threshold_pct?: number;
  webhook_url?: string | null;
}

export interface PatrolTriageItem {
  parcel_code: string;
  parcel_name: string;
  jurisdiction: string;
  zone_type: string;
  priority_tier: PatrolPriorityTier;
  risk_score: number;
  visual_delta_pct: number | null;
  finops_skipped_ai: boolean;
  latest_audit_id: string | null;
  latest_decision: string | null;
  overlap_sq_meters: number;
  recommended_action: string;
}

export interface PatrolRunResponse {
  id: string;
  mode: PatrolMode;
  total_parcels: number;
  critical_count: number;
  high_count: number;
  cleared_count: number;
  zero_cost_skips: number;
  gemini_calls_saved: number;
  webhook_dispatched: boolean;
  webhook_status: string;
  triage_items: PatrolTriageItem[];
  duration_ms: number;
  created_at: string;
}

export interface PatrolSummaryResponse {
  total_sweeps: number;
  total_parcels_scanned: number;
  total_zero_cost_skips: number;
  total_gemini_calls_saved: number;
  estimated_cost_saved_usd: number;
  latest_run_at: string | null;
}

export interface WebhookTestRequest {
  webhook_url: string;
  parcel_code?: string;
}

export interface WebhookTestResponse {
  delivered: boolean;
  status_code: number | null;
  target_format: string;
  detail: string;
}

export interface CopilotAskRequest {
  question: string;
}

export interface CopilotParcelMatch {
  parcel_code: string;
  parcel_name: string;
  jurisdiction: string;
  audit_id: string | null;
  highlight_metric: string;
}

export interface CopilotAskResponse {
  question: string;
  answer: string;
  matched_parcels: CopilotParcelMatch[];
  data_basis: string;
  latency_ms: number;
  grounded: boolean;
}

export interface AuditVerifyResponse {
  verified: boolean;
  audit_id: string;
  parcel_code: string;
  parcel_name: string;
  jurisdiction: string;
  decision: ComplianceDecision;
  overlap_sq_meters: number;
  distance_to_boundary_meters: number;
  cited_rule_codes: string[];
  integrity_hash: string;
  created_at: string;
  grounded_in_postgis: boolean;
}
