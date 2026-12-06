from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path
from uuid import UUID

import asyncpg
from fastapi import APIRouter, File, HTTPException, UploadFile

from app.agents.compliance_agent import ComplianceOrchestratorAgent
from app.agents.spatial_agent import PostGISSpatialVerifierAgent
from app.agents.vision_agent import VisionChangeDetectorAgent
from app.core.database import get_db_pool, init_db_pool
from app.db.audit_repo import insert_audit_log
from app.schemas.audit import (
    ComplianceAnalysisResponse,
    ComplianceSynthesizeRequest,
    SpatialAnalysisResponse,
    SpatialVerifyRequest,
    VisionAnalysisResponse,
    VisionAnalyzeParcelRequest,
)

router = APIRouter(prefix="/api/agents", tags=["agents"])

_SAMPLES_DIR = (Path(__file__).resolve().parents[2] / "static" / "samples").resolve()
_ALLOWED_MIME_TYPES = {"image/png", "image/jpeg", "image/webp"}
_MAX_IMAGE_BYTES = 10 * 1024 * 1024  # 10 MB

_vision_agent = VisionChangeDetectorAgent()
_spatial_agent = PostGISSpatialVerifierAgent()
_compliance_agent = ComplianceOrchestratorAgent()


async def _lookup_parcel_row(
    conn: asyncpg.Connection,
    parcel_id: str | None,
    parcel_code: str | None,
) -> asyncpg.Record:
    """Resolve a parcel row by UUID and/or parcel_code, raising 400/404 cleanly."""
    parsed_uuid: UUID | None = None
    if parcel_id and parcel_id.strip():
        try:
            parsed_uuid = UUID(parcel_id.strip())
        except ValueError as exc:
            raise HTTPException(
                status_code=400,
                detail="parcel_id must be a valid UUID.",
            ) from exc

    clean_code = parcel_code.strip() if parcel_code else None

    if parsed_uuid is not None and clean_code:
        row = await conn.fetchrow(
            """
            SELECT id, parcel_code, name, zone_type, jurisdiction,
                   imagery_bounds, ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                   sample_before_url, sample_after_url
            FROM parcels
            WHERE id = $1 AND UPPER(parcel_code) = UPPER($2);
            """,
            parsed_uuid,
            clean_code,
        )
    elif parsed_uuid is not None:
        row = await conn.fetchrow(
            """
            SELECT id, parcel_code, name, zone_type, jurisdiction,
                   imagery_bounds, ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                   sample_before_url, sample_after_url
            FROM parcels
            WHERE id = $1;
            """,
            parsed_uuid,
        )
    else:
        row = await conn.fetchrow(
            """
            SELECT id, parcel_code, name, zone_type, jurisdiction,
                   imagery_bounds, ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                   sample_before_url, sample_after_url
            FROM parcels
            WHERE UPPER(parcel_code) = UPPER($1);
            """,
            clean_code,
        )

    if row is None:
        raise HTTPException(status_code=404, detail="Parcel not found.")
    return row


async def _require_pool() -> asyncpg.Pool:
    """Return active asyncpg pool or raise 503 if database is unavailable."""
    pool = get_db_pool()
    if pool is None:
        pool = await init_db_pool()
    if pool is None:
        raise HTTPException(
            status_code=503,
            detail="Database connection pool is not available.",
        )
    return pool


def _resolve_sample_file(filename: str) -> Path:
    """Safely resolve a sample image path within backend/static/samples."""
    candidate = (_SAMPLES_DIR / Path(filename).name).resolve()
    if not candidate.is_relative_to(_SAMPLES_DIR):
        raise HTTPException(status_code=400, detail="Invalid sample asset path.")
    if not candidate.is_file():
        raise HTTPException(
            status_code=404,
            detail=f"Sample imagery file not found: {candidate.name}",
        )
    return candidate


async def _read_validated_upload(upload: UploadFile, label: str) -> tuple[bytes, str]:
    """Validate uploaded image MIME type and size (max 10 MB)."""
    content_type = (upload.content_type or "").lower().strip()
    if content_type not in _ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=400,
            detail=(
                f"{label} has unsupported MIME type '{content_type}'. "
                "Allowed: image/png, image/jpeg, image/webp."
            ),
        )

    data = await upload.read(_MAX_IMAGE_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail=f"{label} file is empty.")
    if len(data) > _MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=400,
            detail=f"{label} exceeds the maximum allowed size of 10 MB.",
        )
    return data, content_type


@router.post("/vision/analyze", response_model=VisionAnalysisResponse)
async def analyze_seeded_parcel(
    payload: VisionAnalyzeParcelRequest,
) -> VisionAnalysisResponse:
    """Run Agent 1 (Vision Change Detector) on a curated parcel's Before/After PNG pair."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        row = await _lookup_parcel_row(conn, payload.parcel_id, payload.parcel_code)

    before_path = _resolve_sample_file(f"{row['parcel_code']}_before.png")
    after_path = _resolve_sample_file(f"{row['parcel_code']}_after.png")

    before_bytes = before_path.read_bytes()
    after_bytes = after_path.read_bytes()

    parcel_context = {
        "id": str(row["id"]),
        "parcel_code": row["parcel_code"],
        "name": row["name"],
        "zone_type": row["zone_type"],
        "jurisdiction": row["jurisdiction"],
    }

    return await _vision_agent.analyze(
        before_bytes=before_bytes,
        after_bytes=after_bytes,
        before_mime="image/png",
        after_mime="image/png",
        parcel_context=parcel_context,
    )


@router.post("/spatial/verify", response_model=SpatialAnalysisResponse)
async def verify_spatial_intersection(
    payload: SpatialVerifyRequest,
) -> SpatialAnalysisResponse:
    """Run Agent 2 (Deterministic PostGIS Spatial Verifier) against Neon PostGIS."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        row = await _lookup_parcel_row(conn, payload.parcel_id, payload.parcel_code)
        return await _spatial_agent.verify(
            conn=conn,
            parcel_row=row,
            change_detected=payload.change_detected,
            normalized_bbox=payload.normalized_bbox,
        )


@router.post("/compliance/synthesize", response_model=ComplianceAnalysisResponse)
async def synthesize_compliance_notice(
    payload: ComplianceSynthesizeRequest,
) -> ComplianceAnalysisResponse:
    """Run Agent 3 (Compliance & Disaster-Relief Orchestrator) grounded in Neon rules."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        row = await _lookup_parcel_row(conn, payload.parcel_id, payload.parcel_code)
        response = await _compliance_agent.synthesize(
            conn=conn,
            parcel_row=row,
            vision_result=payload.vision_result,
            spatial_result=payload.spatial_result,
        )

        if payload.persist_audit:
            trace_steps = [
                {
                    "step_index": 3,
                    "agent_name": "Agent 3: Compliance Orchestrator",
                    "status": "completed",
                    "duration_ms": response.latency_ms,
                    "thinking_level": response.thinking_level,
                    "retry_count": max(0, response.attempts - 1),
                    "detail": response.result.notice_title,
                    "payload": {
                        "decision": response.result.decision,
                        "cited_rule_codes": response.result.cited_rule_codes,
                    },
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
            ]
            audit_id = await insert_audit_log(
                conn,
                parcel_id=response.parcel_id,
                status=response.result.decision,
                overlap_sq_meters=payload.spatial_result.overlap_sq_meters,
                detected_geojson=payload.spatial_result.detected_geojson,
                vision_result=payload.vision_result.model_dump(),
                spatial_result=payload.spatial_result.model_dump(),
                compliance_result=response.result.model_dump(),
                trace_steps=trace_steps,
            )
            response.audit_id = audit_id

        return response


@router.post("/vision/analyze-upload", response_model=VisionAnalysisResponse)
async def analyze_uploaded_images(
    before_image: UploadFile = File(...),
    after_image: UploadFile = File(...),
) -> VisionAnalysisResponse:
    """Run Agent 1 (Vision Change Detector) on a user-uploaded Before/After image pair."""
    before_bytes, before_mime = await _read_validated_upload(
        before_image, "before_image"
    )
    after_bytes, after_mime = await _read_validated_upload(
        after_image, "after_image"
    )

    return await _vision_agent.analyze(
        before_bytes=before_bytes,
        after_bytes=after_bytes,
        before_mime=before_mime,
        after_mime=after_mime,
        parcel_context=None,
    )
