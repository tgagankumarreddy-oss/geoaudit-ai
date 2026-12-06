from __future__ import annotations

from typing import Optional

from pydantic import BaseModel, Field, model_validator


class CopilotAskRequest(BaseModel):
    """Natural-language spatial query sent to the Ask GeoAudit copilot."""

    question: str = Field(..., min_length=3, max_length=400)

    @model_validator(mode="after")
    def strip_question(self) -> "CopilotAskRequest":
        self.question = self.question.strip()
        if len(self.question) < 3:
            raise ValueError("Question must contain at least 3 non-whitespace characters.")
        return self


class CopilotParcelMatch(BaseModel):
    """Deterministically verified Neon PostGIS parcel match referenced by an answer."""

    parcel_code: str
    parcel_name: str
    jurisdiction: str
    audit_id: Optional[str] = None
    highlight_metric: str


class CopilotAskResponse(BaseModel):
    """Grounded response payload for Ask GeoAudit Ctrl+K queries."""

    question: str
    answer: str
    matched_parcels: list[CopilotParcelMatch]
    data_basis: str
    latency_ms: int = Field(..., ge=0)
    grounded: bool = True
