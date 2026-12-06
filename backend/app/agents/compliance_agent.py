from __future__ import annotations

import json
import logging
import time
from typing import Any, Literal, Mapping

import asyncpg
from fastapi import HTTPException
from google.genai import types
from pydantic import ValidationError

from app.core.config import get_settings
from app.core.gemini_client import (
    build_thinking_config,
    call_with_backoff,
    get_gemini_client,
)
from app.db.audit_repo import fetch_zoning_rules_for_zone
from app.schemas.audit import (
    ComplianceAnalysisResponse,
    ComplianceDecision,
    ComplianceResult,
    SpatialVerificationResult,
    VisionChangeResult,
)

logger = logging.getLogger(__name__)

_COMPLIANCE_SYSTEM_INSTRUCTION = """You are Agent 3 (Compliance & Disaster-Relief Orchestrator) for GeoAudit AI.

Synthesize a formal statutory notice, disaster-relief brief, or clearance certificate strictly from the provided Neon PostGIS `zoning_rules`, Agent 2 spatial metrics, and Agent 1 visual evidence.

RULES:
- Set `decision` = `expected_decision`, `rule_category` = `expected_category`, `grounded_in_postgis` = `true`.
- Cite ONLY `rule_code` values in `retrieved_zoning_rules`.
- In `formal_notice_body`, cite `parcel_code`, `rule_code`, and exact PostGIS metric (`overlap_sq_meters` m² if intersecting, or `distance_to_boundary_meters` m clearance if outside).
- Provide 3-5 `recommended_actions` grounded in the retrieved rule.
- Priority: "critical" (severe violation/flood inside zone), "high" (confirmed violation), "medium" (within tolerance), "low" (cleared outside boundary), "none" (no change).
"""


def determine_expected_decision(
    vision_result: VisionChangeResult,
    spatial_result: SpatialVerificationResult,
    zoning_rules: list[dict[str, Any]],
) -> tuple[ComplianceDecision, Literal["enforcement", "disaster_relief", "advisory"]]:
    """Deterministically lock the compliance decision and rule category from PostGIS output."""
    status = spatial_result.verification_status

    if status == "no_change_to_verify":
        return ("no_action_required", "advisory")
    if status == "outside_restricted_boundary":
        return ("cleared_outside_boundary", "advisory")
    if status == "within_tolerance":
        return ("within_statutory_tolerance", "advisory")

    # verified_encroachment
    primary_is_disaster = any(
        rule.get("rule_category") == "disaster_relief" for rule in zoning_rules
    )
    if vision_result.recommended_pathway == "disaster_relief" or primary_is_disaster:
        return ("dispatch_disaster_relief", "disaster_relief")

    return ("issue_enforcement_notice", "enforcement")


class ComplianceOrchestratorAgent:
    """Agent 3: Statutory compliance and disaster-relief synthesizer grounded in PostGIS."""

    async def synthesize(
        self,
        conn: asyncpg.Connection,
        parcel_row: Mapping[str, Any],
        vision_result: VisionChangeResult,
        spatial_result: SpatialVerificationResult,
    ) -> ComplianceAnalysisResponse:
        """Synthesize a PostGIS-grounded compliance decision and formal notice via Gemini."""
        settings = get_settings()
        client = get_gemini_client()
        thinking_level = settings.AGENT3_THINKING_LEVEL

        parcel_id = str(parcel_row["id"])
        parcel_code = str(parcel_row["parcel_code"])
        zone_type = str(parcel_row["zone_type"])

        zoning_rules = await fetch_zoning_rules_for_zone(conn, zone_type)
        expected_decision, expected_category = determine_expected_decision(
            vision_result=vision_result,
            spatial_result=spatial_result,
            zoning_rules=zoning_rules,
        )

        allowed_rule_codes = [rule["rule_code"] for rule in zoning_rules]
        default_authority = (
            zoning_rules[0]["authority_name"]
            if zoning_rules
            else str(parcel_row["jurisdiction"])
        )

        prompt_payload = {
            "parcel": {
                "parcel_code": parcel_code,
                "name": str(parcel_row["name"]),
                "zone_type": zone_type,
                "jurisdiction": str(parcel_row["jurisdiction"]),
            },
            "locked_decision_constraints": {
                "expected_decision": expected_decision,
                "expected_category": expected_category,
                "allowed_rule_codes": allowed_rule_codes,
            },
            "retrieved_zoning_rules": [
                {
                    "rule_code": r["rule_code"],
                    "rule_category": r["rule_category"],
                    "title": r["title"],
                    "regulation_text": r["regulation_text"],
                    "max_allowed_overlap_sq_m": r["max_allowed_overlap_sq_m"],
                    "authority_name": r["authority_name"],
                    "recommended_actions": r["recommended_actions"],
                }
                for r in zoning_rules
            ],
            "agent1_vision_result": vision_result.model_dump(),
            "agent2_spatial_result": {
                "verification_status": spatial_result.verification_status,
                "intersects_restricted_zone": spatial_result.intersects_restricted_zone,
                "overlap_sq_meters": spatial_result.overlap_sq_meters,
                "detected_area_sq_meters": spatial_result.detected_area_sq_meters,
                "parcel_area_sq_meters": spatial_result.parcel_area_sq_meters,
                "overlap_percentage_of_parcel": spatial_result.overlap_percentage_of_parcel,
                "distance_to_boundary_meters": spatial_result.distance_to_boundary_meters,
                "max_allowed_overlap_sq_m": spatial_result.max_allowed_overlap_sq_m,
                "spatial_summary": spatial_result.spatial_summary,
            },
        }

        user_prompt = (
            "Synthesize ComplianceResult JSON strictly from these grounded facts:\n"
            f"{json.dumps(prompt_payload, separators=(',', ':'))}"
        )

        config = types.GenerateContentConfig(
            system_instruction=_COMPLIANCE_SYSTEM_INSTRUCTION,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=ComplianceResult,
            thinking_config=build_thinking_config(thinking_level),
        )

        t_start = time.perf_counter()
        response, attempts = await call_with_backoff(
            client.models.generate_content,
            model=settings.GEMINI_MODEL,
            contents=[types.Part.from_text(text=user_prompt)],
            config=config,
        )
        latency_ms = int((time.perf_counter() - t_start) * 1000)

        raw_text = getattr(response, "text", None)
        if not raw_text:
            raise HTTPException(
                status_code=502,
                detail="Gemini returned an empty response for compliance synthesis.",
            )

        try:
            parsed_json = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            logger.error("Malformed JSON from Agent 3: %s | raw=%s", exc, raw_text[:500])
            raise HTTPException(
                status_code=502,
                detail=f"Agent 3 returned malformed JSON: {exc}",
            ) from exc

        try:
            raw_result = ComplianceResult.model_validate(parsed_json)
        except ValidationError as exc:
            logger.error("Agent 3 schema validation failed: %s", exc)
            raise HTTPException(
                status_code=502,
                detail=f"Agent 3 output failed schema validation: {exc.errors()}",
            ) from exc

        # Post-Generation Zero-Hallucination Guardrail
        allowed_set = set(allowed_rule_codes)
        filtered_codes = [code for code in raw_result.cited_rule_codes if code in allowed_set]
        if not filtered_codes and allowed_rule_codes:
            filtered_codes = [allowed_rule_codes[0]]

        guarded_result = raw_result.model_copy(
            update={
                "decision": expected_decision,
                "rule_category": expected_category,
                "cited_rule_codes": filtered_codes,
                "authority_name": raw_result.authority_name.strip() or default_authority,
                "grounded_in_postgis": True,
            }
        )

        return ComplianceAnalysisResponse(
            parcel_id=parcel_id,
            parcel_code=parcel_code,
            model_used=settings.GEMINI_MODEL,
            thinking_level=thinking_level,
            latency_ms=latency_ms,
            attempts=attempts,
            audit_id=None,
            result=guarded_result,
        )
