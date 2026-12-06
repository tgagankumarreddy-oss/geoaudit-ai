from __future__ import annotations

import json
import logging
import time
from typing import Any, Optional

import asyncpg
from fastapi import HTTPException
from google.genai import types
from pydantic import BaseModel, Field, ValidationError

from app.core.config import get_settings
from app.core.gemini_client import (
    build_thinking_config,
    call_with_backoff,
    get_gemini_client,
)
from app.schemas.copilot import CopilotAskResponse, CopilotParcelMatch

logger = logging.getLogger(__name__)

_COPILOT_SYSTEM_INSTRUCTION = """You are GeoAudit AI Copilot, a strictly grounded geospatial intelligence assistant.

Answer the user's question in 2 to 3 concise, clear plain-English sentences using ONLY the provided Neon PostgreSQL snapshot (`parcels`, `audit_logs`, `patrol_summary`).

STRICT RULES:
- Cite ONLY exact `parcel_code` values, numbers, rule codes, and counts present in the snapshot.
- In `matched_parcel_codes`, return the exact `parcel_code` strings (e.g. ["RF-02", "LB-01"]) relevant to your answer, strictly chosen from the snapshot.
- Never invent parcel codes, overlap numbers, or audit statuses not found in the snapshot.
"""


class _CopilotLLMOutput(BaseModel):
    """Internal Gemini structured output contract for the spatial copilot."""

    answer: str
    matched_parcel_codes: list[str] = Field(default_factory=list)


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def _build_highlight_metric(
    area_sq_meters: float,
    scenario_label: str,
    audit_row: Optional[asyncpg.Record],
) -> str:
    """Derive a concise deterministic metric pill directly from Neon audit/parcel state."""
    if audit_row is None:
        return f"{area_sq_meters:,.2f} m² protected · {scenario_label}"

    decision = str(audit_row["status"])
    overlap = float(audit_row["overlap_sq_meters"] or 0.0)
    spatial = _parse_json_field(audit_row["spatial_result"]) or {}
    distance = float(spatial.get("distance_to_boundary_meters") or 0.0)

    if decision == "issue_enforcement_notice":
        tier = "CRITICAL" if overlap >= 5000.0 else "ENFORCEMENT"
        return f"{overlap:,.2f} m² overlap · {tier}"
    if decision == "dispatch_disaster_relief":
        return f"{overlap:,.2f} m² affected · DISASTER RELIEF"
    if decision == "cleared_outside_boundary":
        return f"Cleared · {distance:.2f} m outside boundary"
    return f"Cleared · {overlap:,.2f} m² overlap"


class SpatialCopilotService:
    """Grounded natural-language query service backed by Neon PostGIS + Gemini 4 Hydrogen."""

    async def ask(
        self, conn: asyncpg.Connection, question: str
    ) -> CopilotAskResponse:
        """Query Neon snapshot, synthesize grounded answer, and filter matched parcels deterministically."""
        t_start = time.perf_counter()
        settings = get_settings()
        client = get_gemini_client()

        parcel_rows = await conn.fetch(
            """
            SELECT
                id,
                parcel_code,
                name,
                jurisdiction,
                zone_type,
                scenario_label,
                ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS area_sq_meters
            FROM parcels
            ORDER BY parcel_code ASC;
            """
        )

        total_audits = int(
            await conn.fetchval("SELECT COUNT(*)::int FROM audit_logs;") or 0
        )

        latest_audit_rows = await conn.fetch(
            """
            SELECT DISTINCT ON (parcel_id)
                parcel_id,
                audit_id,
                status,
                overlap_sq_meters,
                spatial_result,
                compliance_result,
                created_at
            FROM audit_logs
            ORDER BY parcel_id, created_at DESC;
            """
        )
        latest_by_parcel_id: dict[str, asyncpg.Record] = {
            str(r["parcel_id"]): r for r in latest_audit_rows
        }

        patrol_row = await conn.fetchrow(
            """
            SELECT
                COUNT(*)::int AS total_sweeps,
                COALESCE(SUM(zero_cost_skips), 0)::int AS total_zero_cost_skips,
                COALESCE(SUM(gemini_calls_saved), 0)::int AS total_gemini_calls_saved
            FROM patrol_runs;
            """
        )
        total_sweeps = int(patrol_row["total_sweeps"] or 0) if patrol_row else 0
        total_skips = int(patrol_row["total_zero_cost_skips"] or 0) if patrol_row else 0
        total_saved = int(patrol_row["total_gemini_calls_saved"] or 0) if patrol_row else 0

        parcel_by_code: dict[str, tuple[asyncpg.Record, Optional[asyncpg.Record]]] = {}
        snapshot_parcels: list[dict[str, Any]] = []

        for p_row in parcel_rows:
            p_id = str(p_row["id"])
            p_code = str(p_row["parcel_code"]).upper()
            audit_row = latest_by_parcel_id.get(p_id)
            parcel_by_code[p_code] = (p_row, audit_row)

            latest_summary: Optional[dict[str, Any]] = None
            if audit_row is not None:
                spatial = _parse_json_field(audit_row["spatial_result"]) or {}
                compliance = _parse_json_field(audit_row["compliance_result"]) or {}
                latest_summary = {
                    "audit_id": str(audit_row["audit_id"]),
                    "decision": str(audit_row["status"]),
                    "overlap_sq_meters": round(float(audit_row["overlap_sq_meters"] or 0.0), 2),
                    "distance_to_boundary_meters": round(
                        float(spatial.get("distance_to_boundary_meters") or 0.0), 2
                    ),
                    "cited_rule_codes": list(compliance.get("cited_rule_codes") or []),
                    "created_at": audit_row["created_at"].isoformat(),
                }

            snapshot_parcels.append(
                {
                    "parcel_code": p_code,
                    "name": str(p_row["name"]),
                    "jurisdiction": str(p_row["jurisdiction"]),
                    "zone_type": str(p_row["zone_type"]),
                    "area_sq_meters": round(float(p_row["area_sq_meters"] or 0.0), 2),
                    "scenario_label": str(p_row["scenario_label"]),
                    "latest_audit": latest_summary,
                }
            )

        snapshot = {
            "parcels": snapshot_parcels,
            "patrol_summary": {
                "total_sweeps": total_sweeps,
                "total_zero_cost_skips": total_skips,
                "total_gemini_calls_saved": total_saved,
            },
        }

        user_prompt = (
            f"Question: {question}\n\n"
            f"Neon PostGIS Live Snapshot:\n{json.dumps(snapshot, separators=(',', ':'))}"
        )

        config = types.GenerateContentConfig(
            system_instruction=_COPILOT_SYSTEM_INSTRUCTION,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=_CopilotLLMOutput,
            thinking_config=build_thinking_config("low"),
        )

        response, _attempts = await call_with_backoff(
            client.models.generate_content,
            model=settings.GEMINI_MODEL,
            contents=[types.Part.from_text(text=user_prompt)],
            config=config,
        )

        raw_text = getattr(response, "text", None)
        if not raw_text:
            raise HTTPException(
                status_code=502,
                detail="Gemini returned an empty response for Ask GeoAudit copilot.",
            )

        try:
            llm_output = _CopilotLLMOutput.model_validate(json.loads(raw_text))
        except (json.JSONDecodeError, ValidationError) as exc:
            logger.error("Copilot output parse error: %s | raw=%s", exc, raw_text[:400])
            raise HTTPException(
                status_code=502,
                detail="Copilot returned an invalid structured response.",
            ) from exc

        # Deterministic Post-Generation Grounding Guardrail
        matched_parcels: list[CopilotParcelMatch] = []
        seen_codes: set[str] = set()
        for raw_code in llm_output.matched_parcel_codes:
            code = str(raw_code).strip().upper()
            if code in seen_codes or code not in parcel_by_code:
                continue
            seen_codes.add(code)
            p_row, audit_row = parcel_by_code[code]
            matched_parcels.append(
                CopilotParcelMatch(
                    parcel_code=str(p_row["parcel_code"]),
                    parcel_name=str(p_row["name"]),
                    jurisdiction=str(p_row["jurisdiction"]),
                    audit_id=str(audit_row["audit_id"]) if audit_row is not None else None,
                    highlight_metric=_build_highlight_metric(
                        area_sq_meters=float(p_row["area_sq_meters"] or 0.0),
                        scenario_label=str(p_row["scenario_label"]),
                        audit_row=audit_row,
                    ),
                )
            )

        latency_ms = int((time.perf_counter() - t_start) * 1000)
        data_basis = (
            f"Grounded in {len(parcel_rows)} Neon PostGIS parcel{'s' if len(parcel_rows) != 1 else ''}, "
            f"{total_audits} persisted audit{'s' if total_audits != 1 else ''}, "
            f"and {total_sweeps} patrol sweep{'s' if total_sweeps != 1 else ''}"
        )

        return CopilotAskResponse(
            question=question,
            answer=llm_output.answer.strip(),
            matched_parcels=matched_parcels,
            data_basis=data_basis,
            latency_ms=latency_ms,
            grounded=True,
        )
