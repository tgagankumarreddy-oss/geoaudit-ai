from __future__ import annotations

import json
from typing import AsyncGenerator, Optional

from fastapi import APIRouter, File, Form, HTTPException, Query, Response, UploadFile
from fastapi.responses import StreamingResponse

from app.api.agents import (
    _lookup_parcel_row,
    _read_validated_upload,
    _require_pool,
)
from app.core.config import get_settings
from app.db.audit_repo import (
    count_audit_logs,
    get_audit_log_by_id,
    list_recent_audit_logs,
    update_audit_officer_review,
)
from app.schemas.audit import (
    AgentTraceStep,
    AuditHistoryItem,
    AuditHistoryResponse,
    AuditRunRequest,
    AuditRunResponse,
    AuditVerifyResponse,
    ComplianceResult,
    OfficerReviewState,
    OfficerReviewUpdateRequest,
    SpatialVerificationResult,
    VisionChangeResult,
)
from app.services.audit_pipeline import AuditPipelineService
from app.services.dossier_service import (
    compute_audit_integrity_hash,
    generate_dossier_pdf,
)

router = APIRouter(prefix="/api/audits", tags=["audits"])

_pipeline_service = AuditPipelineService()


def _hydrate_audit_run(record: dict) -> AuditRunResponse:
    """Validate and hydrate a repository audit dictionary into AuditRunResponse."""
    vision = VisionChangeResult.model_validate(record["vision_result"])
    spatial = SpatialVerificationResult.model_validate(record["spatial_result"])
    compliance = ComplianceResult.model_validate(record["compliance_result"])
    trace_steps = [
        AgentTraceStep.model_validate(step) for step in record["trace_steps"]
    ]
    officer_review = OfficerReviewState.model_validate(
        record.get("officer_review") or {}
    )

    return AuditRunResponse(
        audit_id=record["audit_id"],
        parcel_id=record["parcel_id"],
        parcel_code=record["parcel_code"],
        parcel_name=record["parcel_name"],
        zone_type=record["zone_type"],
        jurisdiction=record["jurisdiction"],
        source_mode=record["source_mode"],
        status=compliance.decision,
        overlap_sq_meters=record["overlap_sq_meters"],
        total_latency_ms=record["total_latency_ms"],
        created_at=record["created_at"],
        boundary_geojson=record["boundary_geojson"],
        imagery_bounds=record["imagery_bounds"],
        vision=vision,
        spatial=spatial,
        compliance=compliance,
        trace_steps=trace_steps,
        officer_review=officer_review,
    )


@router.post("/run", response_model=AuditRunResponse)
async def run_parcel_audit(payload: AuditRunRequest) -> AuditRunResponse:
    """Execute the unified 3-agent spatial audit pipeline on a seeded parcel."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await _lookup_parcel_row(
            conn, payload.parcel_id, payload.parcel_code
        )

    before_bytes, after_bytes, before_mime, after_mime = (
        await _pipeline_service.resolve_parcel_imagery(
            parcel_row=parcel_row,
            imagery_source=payload.imagery_source,
        )
    )

    async with pool.acquire(timeout=10.0) as conn:
        return await _pipeline_service.execute_audit(
            conn=conn,
            parcel_row=parcel_row,
            before_bytes=before_bytes,
            after_bytes=after_bytes,
            before_mime=before_mime,
            after_mime=after_mime,
            source_mode="curated_sample",
        )


@router.post("/stream")
async def stream_parcel_audit(payload: AuditRunRequest) -> StreamingResponse:
    """Stream the 3-agent spatial audit pipeline in real time using Server-Sent Events."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await _lookup_parcel_row(
            conn, payload.parcel_id, payload.parcel_code
        )

    before_bytes, after_bytes, before_mime, after_mime = (
        await _pipeline_service.resolve_parcel_imagery(
            parcel_row=parcel_row,
            imagery_source=payload.imagery_source,
        )
    )

    async def event_generator() -> AsyncGenerator[str, None]:
        async with pool.acquire(timeout=10.0) as conn:
            async for event in _pipeline_service.stream_audit(
                conn=conn,
                parcel_row=parcel_row,
                before_bytes=before_bytes,
                after_bytes=after_bytes,
                before_mime=before_mime,
                after_mime=after_mime,
                source_mode="curated_sample",
            ):
                yield f"data: {json.dumps(event)}\n\n"

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/run-upload", response_model=AuditRunResponse)
async def run_upload_audit(
    before_image: UploadFile = File(...),
    after_image: UploadFile = File(...),
    parcel_id: Optional[str] = Form(None),
    parcel_code: Optional[str] = Form(None),
) -> AuditRunResponse:
    """Execute the 3-agent audit pipeline on custom uploaded imagery against a parcel boundary."""
    has_id = bool(parcel_id and parcel_id.strip())
    has_code = bool(parcel_code and parcel_code.strip())
    if not has_id and not has_code:
        raise HTTPException(
            status_code=400,
            detail="At least one of parcel_id or parcel_code must be provided.",
        )

    before_bytes, before_mime = await _read_validated_upload(
        before_image, "before_image"
    )
    after_bytes, after_mime = await _read_validated_upload(
        after_image, "after_image"
    )

    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await _lookup_parcel_row(conn, parcel_id, parcel_code)
        return await _pipeline_service.execute_audit(
            conn=conn,
            parcel_row=parcel_row,
            before_bytes=before_bytes,
            after_bytes=after_bytes,
            before_mime=before_mime,
            after_mime=after_mime,
            source_mode="custom_upload",
        )


@router.get("", response_model=AuditHistoryResponse)
async def get_audit_history(
    limit: int = Query(20, ge=1, le=100),
    parcel_code: Optional[str] = Query(None),
) -> AuditHistoryResponse:
    """Return persisted audit history items ordered newest-first."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        total = await count_audit_logs(conn, parcel_code=parcel_code)
        records = await list_recent_audit_logs(
            conn, limit=limit, parcel_code=parcel_code
        )

    items = []
    for rec in records:
        compliance = rec["compliance_result"]
        items.append(
            AuditHistoryItem(
                audit_id=rec["audit_id"],
                parcel_id=rec["parcel_id"],
                parcel_code=rec["parcel_code"],
                parcel_name=rec["parcel_name"],
                zone_type=rec["zone_type"],
                status=rec["status"],
                priority=compliance.get("priority", "none"),
                decision_title=compliance.get("notice_title", rec["status"]),
                overlap_sq_meters=rec["overlap_sq_meters"],
                total_latency_ms=rec["total_latency_ms"],
                created_at=rec["created_at"],
                officer_review=OfficerReviewState.model_validate(
                    rec.get("officer_review") or {}
                ),
            )
        )

    return AuditHistoryResponse(total=total, items=items)


@router.patch("/{audit_id}/review", response_model=OfficerReviewState)
async def patch_audit_officer_review(
    audit_id: str, payload: OfficerReviewUpdateRequest
) -> OfficerReviewState:
    """Persist officer operational dispatch checklist state and notes in Neon."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        updated = await update_audit_officer_review(
            conn,
            audit_id,
            status=payload.status,
            completed_actions=payload.completed_actions,
            notes=payload.notes,
        )

    if updated is None:
        raise HTTPException(status_code=404, detail="Audit record not found.")

    return OfficerReviewState.model_validate(updated)


@router.get("/{audit_id}/verify", response_model=AuditVerifyResponse)
async def verify_audit_integrity(audit_id: str) -> AuditVerifyResponse:
    """Recompute deterministic SHA-256 integrity hash for a persisted audit record."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        record = await get_audit_log_by_id(conn, audit_id)

    if record is None:
        raise HTTPException(status_code=404, detail="Audit record not found.")

    spatial = record["spatial_result"] or {}
    compliance = record["compliance_result"] or {}
    decision = str(compliance.get("decision") or record["status"])
    distance_m = round(float(spatial.get("distance_to_boundary_meters") or 0.0), 2)
    cited_codes = [str(c) for c in (compliance.get("cited_rule_codes") or [])]

    return AuditVerifyResponse(
        verified=True,
        audit_id=record["audit_id"],
        parcel_code=record["parcel_code"],
        parcel_name=record["parcel_name"],
        jurisdiction=record["jurisdiction"],
        decision=decision,  # type: ignore[arg-type]
        overlap_sq_meters=round(float(record["overlap_sq_meters"] or 0.0), 2),
        distance_to_boundary_meters=distance_m,
        cited_rule_codes=cited_codes,
        integrity_hash=compute_audit_integrity_hash(record),
        created_at=record["created_at"],
        grounded_in_postgis=bool(compliance.get("grounded_in_postgis", True)),
    )


@router.get("/{audit_id}/dossier.pdf")
async def download_audit_dossier_pdf(
    audit_id: str,
    frontend_origin: Optional[str] = Query(None),
) -> Response:
    """Generate and stream a 2-page tamper-evident PDF dossier with embedded QR verification."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        record = await get_audit_log_by_id(conn, audit_id)

    if record is None:
        raise HTTPException(status_code=404, detail="Audit record not found.")

    raw_origin = (
        frontend_origin.strip()
        if frontend_origin and frontend_origin.strip()
        else get_settings().FRONTEND_URL
    ).rstrip("/")
    if not (raw_origin.startswith("http://") or raw_origin.startswith("https://")):
        raw_origin = "http://localhost:3000"

    verify_url = f"{raw_origin}/verify/{record['audit_id']}"
    pdf_bytes = generate_dossier_pdf(record, verify_url=verify_url)
    filename = f"GeoAudit_{record['parcel_code']}_{record['audit_id'][:8]}.pdf"

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
        },
    )


@router.get("/{audit_id}", response_model=AuditRunResponse)
async def get_audit_detail(audit_id: str) -> AuditRunResponse:
    """Return a single fully hydrated audit run by UUID."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        record = await get_audit_log_by_id(conn, audit_id)

    if record is None:
        raise HTTPException(status_code=404, detail="Audit record not found.")

    return _hydrate_audit_run(record)
