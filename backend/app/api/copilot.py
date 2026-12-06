from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.api.agents import _require_pool
from app.schemas.copilot import CopilotAskRequest, CopilotAskResponse
from app.services.copilot_service import SpatialCopilotService

router = APIRouter(prefix="/api/copilot", tags=["copilot"])

_copilot_service = SpatialCopilotService()


@router.post("/ask", response_model=CopilotAskResponse)
async def ask_geoaudit_copilot(payload: CopilotAskRequest) -> CopilotAskResponse:
    """Answer natural-language questions strictly grounded in Neon PostGIS & Patrol telemetry."""
    pool = await _require_pool()
    try:
        async with pool.acquire(timeout=15.0) as conn:
            return await _copilot_service.ask(conn, payload.question)
    except HTTPException as exc:
        if exc.status_code == 429:
            raise HTTPException(
                status_code=429,
                detail="Gemini API quota/rate limit reached for Ask GeoAudit — please retry shortly.",
            ) from exc
        raise
