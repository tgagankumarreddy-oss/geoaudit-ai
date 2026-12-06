from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, AsyncGenerator, Literal, Mapping

import asyncpg
from fastapi import HTTPException

from app.agents.compliance_agent import ComplianceOrchestratorAgent
from app.agents.spatial_agent import PostGISSpatialVerifierAgent
from app.agents.vision_agent import VisionChangeDetectorAgent
from app.core.config import get_settings
from app.db.audit_repo import insert_audit_log
from app.schemas.audit import (
    AgentTraceStatus,
    AgentTraceStep,
    AuditRunResponse,
    SpatialVerificationResult,
)
from app.services.satellite_service import SatelliteImageryService

logger = logging.getLogger(__name__)
_SAMPLES_DIR = (Path(__file__).resolve().parents[2] / "static" / "samples").resolve()
_SAT_CACHE_DIR = (Path(__file__).resolve().parents[2] / "static" / "satellite_cache").resolve()


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg when unparsed."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def _format_model_display(model_id: str) -> str:
    """Format model identifiers into readable stage labels."""
    if model_id == "gemini-4-hydrogen":
        return "Gemini 4 Hydrogen"
    return model_id


def build_spatial_sql_preview(
    parcel_code: str, spatial: SpatialVerificationResult
) -> str:
    """Build a concise, deterministic SQL preview reflecting the executed PostGIS query."""
    if spatial.verification_status == "no_change_to_verify" or spatial.projected_envelope is None:
        return (
            f"-- Parcel: {parcel_code} (no physical change short-circuit)\n"
            "SELECT ROUND(ST_Area(boundary_geom::geography)::numeric, 2) AS parcel_area_sq_m\n"
            f"FROM parcels WHERE parcel_code = '{parcel_code}';\n"
            f"-- Result: 0.00 m² overlap | parcel_area = {spatial.parcel_area_sq_meters:.2f} m²"
        )

    env = spatial.projected_envelope
    if spatial.used_st_union and spatial.detection_count >= 2:
        return (
            f"-- Parcel: {parcel_code} | Multi-Feature ST_Union ({spatial.detection_count} objects)\n"
            "WITH input_boxes AS (\n"
            f"  SELECT ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326) AS box_geom\n"
            f"  FROM UNNEST(/* {spatial.detection_count} projected bounding boxes */)\n"
            "),\n"
            "merged AS (\n"
            "  SELECT ST_Union(ARRAY(SELECT box_geom FROM input_boxes)) AS union_geom\n"
            ")\n"
            "SELECT\n"
            "  ST_Intersects(p.boundary_geom, m.union_geom) AS intersects_zone,\n"
            "  ROUND(ST_Area(ST_Intersection(p.boundary_geom, m.union_geom)::geography)::numeric, 2) AS overlap_sq_m,\n"
            "  ROUND(ST_Distance(p.boundary_geom::geography, m.union_geom::geography)::numeric, 2) AS distance_m\n"
            f"FROM parcels p CROSS JOIN merged m WHERE p.parcel_code = '{parcel_code}';\n"
            f"-- Result: union_overlap={spatial.overlap_sq_meters:.2f} m² | "
            f"features={spatial.detection_count} | distance={spatial.distance_to_boundary_meters:.2f} m"
        )

    return (
        f"-- Parcel: {parcel_code} | WGS84 EPSG:4326 Geodesic Verification\n"
        "WITH detected AS (\n"
        f"  SELECT ST_MakeEnvelope({env.min_lon:.6f}, {env.min_lat:.6f}, "
        f"{env.max_lon:.6f}, {env.max_lat:.6f}, 4326) AS geom\n"
        ")\n"
        "SELECT\n"
        "  ST_Intersects(p.boundary_geom, d.geom) AS intersects_zone,\n"
        "  ROUND(ST_Area(ST_Intersection(p.boundary_geom, d.geom)::geography)::numeric, 2) AS overlap_sq_m,\n"
        "  ROUND(ST_Distance(p.boundary_geom::geography, d.geom::geography)::numeric, 2) AS distance_m\n"
        f"FROM parcels p CROSS JOIN detected d WHERE p.parcel_code = '{parcel_code}';\n"
        f"-- Result: intersects={str(spatial.intersects_restricted_zone).lower()} | "
        f"overlap={spatial.overlap_sq_meters:.2f} m² | distance={spatial.distance_to_boundary_meters:.2f} m"
    )


class AuditPipelineService:
    """Orchestrates Agent 1 (Vision) -> Agent 2 (PostGIS) -> Agent 3 (Compliance) + persistence."""

    def __init__(self) -> None:
        self._vision_agent = VisionChangeDetectorAgent()
        self._spatial_agent = PostGISSpatialVerifierAgent()
        self._compliance_agent = ComplianceOrchestratorAgent()
        self._satellite_service = SatelliteImageryService()

    async def resolve_parcel_imagery(
        self,
        parcel_row: Mapping[str, Any],
        imagery_source: Literal["auto", "sample", "satellite"] = "auto",
    ) -> tuple[bytes, bytes, str, str]:
        """Resolve Before/After bytes from bundled samples or cached/fetched public satellite tiles."""
        parcel_code = str(parcel_row["parcel_code"]).strip().upper()
        sample_before = (_SAMPLES_DIR / f"{parcel_code}_before.png").resolve()
        sample_after = (_SAMPLES_DIR / f"{parcel_code}_after.png").resolve()
        has_bundled = sample_before.is_file() and sample_after.is_file()

        if imagery_source == "sample":
            if not has_bundled:
                raise HTTPException(
                    status_code=404,
                    detail=f"Sample imagery file not found for parcel {parcel_code}.",
                )
            return sample_before.read_bytes(), sample_after.read_bytes(), "image/png", "image/png"

        if imagery_source == "auto" and has_bundled:
            return sample_before.read_bytes(), sample_after.read_bytes(), "image/png", "image/png"

        sat_dir = (_SAT_CACHE_DIR / parcel_code).resolve()
        sat_before = sat_dir / "before.png"
        sat_after = sat_dir / "after.png"
        if not (sat_before.is_file() and sat_after.is_file()):
            imagery_bounds_raw = _parse_json_field(parcel_row["imagery_bounds"])
            imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}
            await self._satellite_service.fetch_parcel_imagery(
                parcel_code=parcel_code,
                imagery_bounds=imagery_bounds,
            )

        return sat_before.read_bytes(), sat_after.read_bytes(), "image/png", "image/png"

    async def stream_audit(
        self,
        conn: asyncpg.Connection,
        parcel_row: Mapping[str, Any],
        before_bytes: bytes,
        after_bytes: bytes,
        before_mime: str = "image/png",
        after_mime: str = "image/png",
        source_mode: Literal["curated_sample", "custom_upload"] = "curated_sample",
    ) -> AsyncGenerator[dict[str, Any], None]:
        """Execute the 3-agent pipeline while yielding real-time SSE progress events."""
        settings = get_settings()
        t_total_start = time.perf_counter()

        parcel_id = str(parcel_row["id"])
        parcel_code = str(parcel_row["parcel_code"])
        parcel_name = str(parcel_row["name"])
        zone_type = str(parcel_row["zone_type"])
        jurisdiction = str(parcel_row["jurisdiction"])

        boundary_geojson = _parse_json_field(parcel_row["boundary_geojson"])
        imagery_bounds_raw = _parse_json_field(parcel_row["imagery_bounds"])
        imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}

        parcel_context = {
            "id": parcel_id,
            "parcel_code": parcel_code,
            "name": parcel_name,
            "zone_type": zone_type,
            "jurisdiction": jurisdiction,
        }
        trace_steps: list[AgentTraceStep] = []

        try:
            # Stage 1 — Agent 1: Vision Change Detector
            yield {
                "event": "stage_started",
                "step_number": 1,
                "agent_id": "agent_1_vision",
                "message": (
                    f"Analyzing Before/After imagery with {_format_model_display(settings.GEMINI_MODEL)} "
                    f"[{settings.AGENT1_THINKING_LEVEL}]..."
                ),
            }
            vision_resp = await self._vision_agent.analyze(
                before_bytes=before_bytes,
                after_bytes=after_bytes,
                before_mime=before_mime,
                after_mime=after_mime,
                parcel_context=parcel_context,
            )
            step1 = AgentTraceStep(
                step_number=1,
                agent_id="agent_1_vision",
                agent_name="Agent 1: Vision Change Detector",
                status="completed",
                model_or_engine=f"{vision_resp.model_used} [{vision_resp.thinking_level}]",
                latency_ms=vision_resp.latency_ms,
                attempts=vision_resp.attempts,
                summary=vision_resp.result.visual_evidence,
            )
            trace_steps.append(step1)
            yield {
                "event": "vision_completed",
                "step": step1.model_dump(mode="json"),
                "vision": vision_resp.result.model_dump(mode="json"),
            }

            # Stage 2 — Agent 2: Deterministic PostGIS Spatial Verifier
            yield {
                "event": "stage_started",
                "step_number": 2,
                "agent_id": "agent_2_postgis",
                "message": "Running deterministic PostGIS ST_Intersects & ST_Area...",
            }
            spatial_resp = await self._spatial_agent.verify(
                conn=conn,
                parcel_row=parcel_row,
                change_detected=vision_resp.result.change_detected,
                normalized_bbox=vision_resp.result.normalized_bbox,
                detections=vision_resp.result.detections,
            )
            step2_status: AgentTraceStatus = (
                "skipped"
                if spatial_resp.result.verification_status == "no_change_to_verify"
                else "completed"
            )
            step2 = AgentTraceStep(
                step_number=2,
                agent_id="agent_2_postgis",
                agent_name="Agent 2: PostGIS Spatial Verifier",
                status=step2_status,
                model_or_engine=spatial_resp.engine,
                latency_ms=spatial_resp.latency_ms,
                attempts=1,
                summary=spatial_resp.result.spatial_summary,
            )
            trace_steps.append(step2)
            yield {
                "event": "spatial_completed",
                "step": step2.model_dump(mode="json"),
                "spatial": spatial_resp.result.model_dump(mode="json"),
                "sql_preview": build_spatial_sql_preview(parcel_code, spatial_resp.result),
            }

            # Stage 3 — Agent 3: Compliance & Disaster-Relief Orchestrator
            yield {
                "event": "stage_started",
                "step_number": 3,
                "agent_id": "agent_3_compliance",
                "message": "Synthesizing statutory decision grounded in PostGIS...",
            }
            compliance_resp = await self._compliance_agent.synthesize(
                conn=conn,
                parcel_row=parcel_row,
                vision_result=vision_resp.result,
                spatial_result=spatial_resp.result,
            )
            cited_str = ", ".join(compliance_resp.result.cited_rule_codes) or "N/A"
            step3 = AgentTraceStep(
                step_number=3,
                agent_id="agent_3_compliance",
                agent_name="Agent 3: Compliance Orchestrator",
                status="completed",
                model_or_engine=f"{compliance_resp.model_used} [{compliance_resp.thinking_level}]",
                latency_ms=compliance_resp.latency_ms,
                attempts=compliance_resp.attempts,
                summary=(
                    f"{compliance_resp.result.decision} ({cited_str}) — "
                    f"{compliance_resp.result.notice_title}"
                ),
            )
            trace_steps.append(step3)
            yield {
                "event": "compliance_completed",
                "step": step3.model_dump(mode="json"),
                "compliance": compliance_resp.result.model_dump(mode="json"),
            }

            # Stage 4 — Atomic Neon Persistence
            total_latency_ms = int((time.perf_counter() - t_total_start) * 1000)
            trace_dicts = [step.model_dump() for step in trace_steps]
            trace_dicts[0]["source_mode"] = source_mode
            trace_dicts[0]["total_latency_ms"] = total_latency_ms

            audit_id = await insert_audit_log(
                conn,
                parcel_id=parcel_id,
                status=compliance_resp.result.decision,
                overlap_sq_meters=spatial_resp.result.overlap_sq_meters,
                detected_geojson=spatial_resp.result.detected_geojson,
                vision_result=vision_resp.result.model_dump(),
                spatial_result=spatial_resp.result.model_dump(),
                compliance_result=compliance_resp.result.model_dump(),
                trace_steps=trace_dicts,
            )

            created_row = await conn.fetchval(
                "SELECT created_at FROM audit_logs WHERE audit_id = $1::uuid;",
                audit_id,
            )
            created_at = (
                created_row.isoformat()
                if created_row is not None
                else datetime.now(timezone.utc).isoformat()
            )

            audit_response = AuditRunResponse(
                audit_id=audit_id,
                parcel_id=parcel_id,
                parcel_code=parcel_code,
                parcel_name=parcel_name,
                zone_type=zone_type,
                jurisdiction=jurisdiction,
                source_mode=source_mode,
                status=compliance_resp.result.decision,
                overlap_sq_meters=spatial_resp.result.overlap_sq_meters,
                total_latency_ms=total_latency_ms,
                created_at=created_at,
                boundary_geojson=boundary_geojson,
                imagery_bounds=imagery_bounds,
                vision=vision_resp.result,
                spatial=spatial_resp.result,
                compliance=compliance_resp.result,
                trace_steps=trace_steps,
            )
            yield {
                "event": "audit_completed",
                "audit": audit_response.model_dump(mode="json"),
            }
        except HTTPException as exc:
            logger.warning("Streaming audit HTTP error (%s): %s", exc.status_code, exc.detail)
            yield {
                "event": "audit_error",
                "status_code": exc.status_code,
                "detail": str(exc.detail),
            }
        except Exception as exc:
            logger.exception("Streaming audit failed unexpectedly: %s", exc)
            yield {
                "event": "audit_error",
                "status_code": 500,
                "detail": str(exc) or "Unexpected error during streaming audit.",
            }

    async def execute_audit(
        self,
        conn: asyncpg.Connection,
        parcel_row: Mapping[str, Any],
        before_bytes: bytes,
        after_bytes: bytes,
        before_mime: str = "image/png",
        after_mime: str = "image/png",
        source_mode: Literal["curated_sample", "custom_upload"] = "curated_sample",
    ) -> AuditRunResponse:
        """Execute the complete 3-agent spatial audit pipeline and persist to Neon."""
        t_total_start = time.perf_counter()

        parcel_id = str(parcel_row["id"])
        parcel_code = str(parcel_row["parcel_code"])
        parcel_name = str(parcel_row["name"])
        zone_type = str(parcel_row["zone_type"])
        jurisdiction = str(parcel_row["jurisdiction"])

        boundary_geojson = _parse_json_field(parcel_row["boundary_geojson"])
        imagery_bounds_raw = _parse_json_field(parcel_row["imagery_bounds"])
        imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}

        parcel_context = {
            "id": parcel_id,
            "parcel_code": parcel_code,
            "name": parcel_name,
            "zone_type": zone_type,
            "jurisdiction": jurisdiction,
        }

        trace_steps: list[AgentTraceStep] = []

        # Stage 1 — Agent 1: Vision Change Detector
        vision_resp = await self._vision_agent.analyze(
            before_bytes=before_bytes,
            after_bytes=after_bytes,
            before_mime=before_mime,
            after_mime=after_mime,
            parcel_context=parcel_context,
        )

        trace_steps.append(
            AgentTraceStep(
                step_number=1,
                agent_id="agent_1_vision",
                agent_name="Agent 1: Vision Change Detector",
                status="completed",
                model_or_engine=f"{vision_resp.model_used} [{vision_resp.thinking_level}]",
                latency_ms=vision_resp.latency_ms,
                attempts=vision_resp.attempts,
                summary=vision_resp.result.visual_evidence,
            )
        )

        # Stage 2 — Agent 2: Deterministic PostGIS Spatial Verifier
        spatial_resp = await self._spatial_agent.verify(
            conn=conn,
            parcel_row=parcel_row,
            change_detected=vision_resp.result.change_detected,
            normalized_bbox=vision_resp.result.normalized_bbox,
            detections=vision_resp.result.detections,
        )
        step2_status: AgentTraceStatus = (
            "skipped"
            if spatial_resp.result.verification_status == "no_change_to_verify"
            else "completed"
        )
        trace_steps.append(
            AgentTraceStep(
                step_number=2,
                agent_id="agent_2_postgis",
                agent_name="Agent 2: PostGIS Spatial Verifier",
                status=step2_status,
                model_or_engine=spatial_resp.engine,
                latency_ms=spatial_resp.latency_ms,
                attempts=1,
                summary=spatial_resp.result.spatial_summary,
            )
        )

        # Stage 3 — Agent 3: Compliance & Disaster-Relief Orchestrator
        compliance_resp = await self._compliance_agent.synthesize(
            conn=conn,
            parcel_row=parcel_row,
            vision_result=vision_resp.result,
            spatial_result=spatial_resp.result,
        )
        cited_str = ", ".join(compliance_resp.result.cited_rule_codes) or "N/A"
        trace_steps.append(
            AgentTraceStep(
                step_number=3,
                agent_id="agent_3_compliance",
                agent_name="Agent 3: Compliance Orchestrator",
                status="completed",
                model_or_engine=f"{compliance_resp.model_used} [{compliance_resp.thinking_level}]",
                latency_ms=compliance_resp.latency_ms,
                attempts=compliance_resp.attempts,
                summary=(
                    f"{compliance_resp.result.decision} ({cited_str}) — "
                    f"{compliance_resp.result.notice_title}"
                ),
            )
        )

        # Stage 4 — Atomic Neon Persistence
        total_latency_ms = int((time.perf_counter() - t_total_start) * 1000)
        trace_dicts = [step.model_dump() for step in trace_steps]
        trace_dicts[0]["source_mode"] = source_mode
        trace_dicts[0]["total_latency_ms"] = total_latency_ms

        audit_id = await insert_audit_log(
            conn,
            parcel_id=parcel_id,
            status=compliance_resp.result.decision,
            overlap_sq_meters=spatial_resp.result.overlap_sq_meters,
            detected_geojson=spatial_resp.result.detected_geojson,
            vision_result=vision_resp.result.model_dump(),
            spatial_result=spatial_resp.result.model_dump(),
            compliance_result=compliance_resp.result.model_dump(),
            trace_steps=trace_dicts,
        )

        created_row = await conn.fetchval(
            "SELECT created_at FROM audit_logs WHERE audit_id = $1::uuid;",
            audit_id,
        )
        created_at = (
            created_row.isoformat()
            if created_row is not None
            else datetime.now(timezone.utc).isoformat()
        )

        return AuditRunResponse(
            audit_id=audit_id,
            parcel_id=parcel_id,
            parcel_code=parcel_code,
            parcel_name=parcel_name,
            zone_type=zone_type,
            jurisdiction=jurisdiction,
            source_mode=source_mode,
            status=compliance_resp.result.decision,
            overlap_sq_meters=spatial_resp.result.overlap_sq_meters,
            total_latency_ms=total_latency_ms,
            created_at=created_at,
            boundary_geojson=boundary_geojson,
            imagery_bounds=imagery_bounds,
            vision=vision_resp.result,
            spatial=spatial_resp.result,
            compliance=compliance_resp.result,
            trace_steps=trace_steps,
        )
