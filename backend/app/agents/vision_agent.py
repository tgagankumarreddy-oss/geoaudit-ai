from __future__ import annotations

from io import BytesIO
import json
import logging
import time
from typing import Any, Optional

from fastapi import HTTPException
from google.genai import types
from PIL import Image
from pydantic import ValidationError

from app.core.config import get_settings
from app.core.gemini_client import (
    build_thinking_config,
    call_with_backoff,
    get_gemini_client,
)
from app.schemas.audit import VisionAnalysisResponse, VisionChangeResult

logger = logging.getLogger(__name__)

_VISION_SYSTEM_INSTRUCTION = """You are Agent 1 (Multimodal Satellite Vision Change Detector) for GeoAudit AI, an enterprise geospatial audit system.

Your task is to compare two top-down aerial/satellite images of the same geographic extent:
- Image 1: BEFORE (Baseline Capture)
- Image 2: AFTER (Latest Capture)

STRICT ANALYSIS RULES:
1. PHYSICAL CHANGE VS. LIGHTING/ATMOSPHERIC NOISE:
   - Detect ONLY real physical land-use or disaster changes between Image 1 and Image 2:
     * New buildings, concrete foundations, roofs, construction pads, or access roads -> change_type="illegal_construction"
     * Felled tree canopy, cleared forest patches, timber stacks, or logging tracks -> change_type="deforestation"
     * Excavated/stripped soil or vegetation removal without structures -> change_type="land_clearing"
     * Breached riverbanks, muddy floodwater inundation, submerged roads/settlements -> change_type="flood_inundation"
     * Collapsed roofs or severe structural destruction -> change_type="structural_damage"
   - If the ONLY differences between Image 1 and Image 2 are global brightness, illumination, contrast, color temperature, shadow angle, or tidal/atmospheric shifts with NO new structures, clearing, or flood damage:
     * Set change_detected=false
     * Set change_type="no_change"
     * Set severity_score=0.0
     * Set normalized_bbox=null
     * Set recommended_pathway="no_action"

2. EXACT IMAGE COORDINATE AXES & MULTI-OBJECT DETECTIONS:
   - All normalized image coordinates are floats in [0.0, 1.0] (NOT 0..1000 integers).
   - x_min / x_max = horizontal axis from LEFT (0.0) to RIGHT (1.0), with x_min < x_max.
   - y_min / y_max = vertical axis from TOP (0.0) to BOTTOM (1.0), with y_min < y_max.
   - When `change_detected=true`, populate `detections` with 1 to 4 distinct localized physical anomalies observed in Image 2 (e.g., primary structure/pad, cleared forest patch, newly cut access road, or separate floodwater pockets).
   - Each item in `detections` MUST provide:
     * `label`: concise plain-English name (e.g., "Cleared Timber Patch", "Access Haul Road", "Main Concrete Structure")
     * `anomaly_type`: matching change category
     * `normalized_bbox`: list of 4 floats `[ymin, xmin, ymax, xmax]` tightly bounding that feature in [0.0, 1.0]
     * `confidence`: float in [0.0, 1.0]
     * `severity_score`: float in [0.0, 1.0]
   - Also populate top-level `normalized_bbox` (`{x_min, y_min, x_max, y_max}`) as the single enclosing union box spanning all `detections`. Never expand boxes across unrelated unchanged terrain.
   - When `change_detected=false`, set `detections=[]` and `normalized_bbox=null`.

3. COMPLIANCE PATHWAY ROUTING:
   - "enforcement": illegal_construction, deforestation, land_clearing
   - "disaster_relief": flood_inundation, structural_damage
   - "no_action": no_change

4. SCORING:
   - severity_score: float in [0.0, 1.0] (0.0 if change_detected is false; >= 0.65 for major construction, clearing, or inundation).
   - confidence: float in [0.0, 1.0].
   - visual_evidence: concise, objective 1-3 sentence description comparing Image 1 and Image 2.
"""


def _compress_image_for_vision(
    image_bytes: bytes,
    mime_type: str,
    max_dim: int = 1024,
    quality: int = 85,
) -> tuple[bytes, str]:
    """Resize oversized aerial captures (>1024px) and encode RGB JPEG to cut multimodal latency."""
    try:
        with Image.open(BytesIO(image_bytes)) as img:
            resampling = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.LANCZOS)
            if img.width > max_dim or img.height > max_dim:
                img.thumbnail((max_dim, max_dim), resampling)
            if img.mode != "RGB":
                img = img.convert("RGB")
            buf = BytesIO()
            img.save(buf, format="JPEG", quality=quality, optimize=True)
            return buf.getvalue(), "image/jpeg"
    except Exception as exc:
        logger.warning("Image compression skipped (%s); using original payload.", exc)
        return image_bytes, mime_type


def _scale_and_clamp(val: float, scale_thousand: bool) -> float:
    """Scale 0..1000 values when needed and clamp strictly into [0.0, 1.0]."""
    scaled = float(val) / 1000.0 if scale_thousand else float(val)
    return round(min(1.0, max(0.0, scaled)), 4)


def _normalize_raw_vision_payload(payload: dict[str, Any]) -> dict[str, Any]:
    """Normalize 0..1000 bbox coordinates, clamp [0.0, 1.0], and sync multi-object detections."""
    if not payload.get("change_detected"):
        payload["detections"] = []
        payload["normalized_bbox"] = None
        payload["severity_score"] = 0.0
        return payload

    raw_detections = payload.get("detections")
    cleaned_detections: list[dict[str, Any]] = []
    if isinstance(raw_detections, list):
        for item in raw_detections[:4]:
            if not isinstance(item, dict):
                continue
            raw_box = item.get("normalized_bbox")
            if not isinstance(raw_box, list) or len(raw_box) != 4:
                continue
            if not all(isinstance(v, (int, float)) for v in raw_box):
                continue
            scale_k = any(v > 1.0 for v in raw_box) and all(0.0 <= v <= 1000.0 for v in raw_box)
            ymin, xmin, ymax, xmax = (_scale_and_clamp(v, scale_k) for v in raw_box)
            if ymin > ymax:
                ymin, ymax = ymax, ymin
            if xmin > xmax:
                xmin, xmax = xmax, xmin
            if (ymax - ymin) < 0.002 or (xmax - xmin) < 0.002:
                continue
            cleaned_detections.append(
                {
                    "label": str(item.get("label") or "Detected Anomaly").strip()[:80],
                    "anomaly_type": str(item.get("anomaly_type") or payload.get("change_type") or "land_clearing"),
                    "normalized_bbox": [ymin, xmin, ymax, xmax],
                    "confidence": min(1.0, max(0.0, float(item.get("confidence", payload.get("confidence", 0.8))))),
                    "severity_score": min(1.0, max(0.0, float(item.get("severity_score", payload.get("severity_score", 0.7))))),
                }
            )
    payload["detections"] = cleaned_detections

    bbox = payload.get("normalized_bbox")
    if isinstance(bbox, dict):
        keys = ("x_min", "y_min", "x_max", "y_max")
        numeric_vals = [bbox[k] for k in keys if isinstance(bbox.get(k), (int, float))]
        if numeric_vals:
            scale_k = any(v > 1.0 for v in numeric_vals) and all(0.0 <= v <= 1000.0 for v in numeric_vals)
            if scale_k:
                logger.warning(
                    "Gemini returned 0..1000 normalized_bbox coordinates %s; scaling down by 1000.0.",
                    bbox,
                )
            norm = {k: _scale_and_clamp(bbox[k], scale_k) for k in keys if k in bbox}
            if {"x_min", "y_min", "x_max", "y_max"}.issubset(norm):
                if norm["x_min"] > norm["x_max"]:
                    norm["x_min"], norm["x_max"] = norm["x_max"], norm["x_min"]
                if norm["y_min"] > norm["y_max"]:
                    norm["y_min"], norm["y_max"] = norm["y_max"], norm["y_min"]
                payload["normalized_bbox"] = norm

    # Ensure top-level normalized_bbox encloses all multi-object detections
    if cleaned_detections:
        payload["normalized_bbox"] = {
            "y_min": min(d["normalized_bbox"][0] for d in cleaned_detections),
            "x_min": min(d["normalized_bbox"][1] for d in cleaned_detections),
            "y_max": max(d["normalized_bbox"][2] for d in cleaned_detections),
            "x_max": max(d["normalized_bbox"][3] for d in cleaned_detections),
        }

    return payload


class VisionChangeDetectorAgent:
    """Agent 1: Multimodal satellite change detector using Gemini structured output."""

    async def analyze(
        self,
        before_bytes: bytes,
        after_bytes: bytes,
        before_mime: str = "image/png",
        after_mime: str = "image/png",
        parcel_context: Optional[dict[str, Any]] = None,
    ) -> VisionAnalysisResponse:
        """Compare baseline and latest aerial captures and return validated change telemetry."""
        settings = get_settings()
        client = get_gemini_client()
        thinking_level = settings.AGENT1_THINKING_LEVEL

        context_lines = []
        if parcel_context:
            if parcel_context.get("parcel_code"):
                context_lines.append(f"- Parcel Code: {parcel_context['parcel_code']}")
            if parcel_context.get("name"):
                context_lines.append(f"- Site Name: {parcel_context['name']}")
            if parcel_context.get("zone_type"):
                context_lines.append(f"- Zone Classification: {parcel_context['zone_type']}")
            if parcel_context.get("jurisdiction"):
                context_lines.append(f"- Jurisdiction: {parcel_context['jurisdiction']}")

        context_block = (
            "Parcel Metadata:\n" + "\n".join(context_lines) + "\n\n"
            if context_lines
            else ""
        )

        user_prompt = (
            f"{context_block}"
            "Inspect Image 1 (BEFORE - Baseline) and Image 2 (AFTER - Latest Capture). "
            "If physical change occurred, return 1-4 distinct objects in `detections` (with [ymin, xmin, ymax, xmax] "
            "coordinates in [0.0, 1.0]) plus the enclosing union `normalized_bbox`, matching the JSON schema."
        )

        compressed_before, compressed_before_mime = _compress_image_for_vision(
            before_bytes, before_mime
        )
        compressed_after, compressed_after_mime = _compress_image_for_vision(
            after_bytes, after_mime
        )

        contents = [
            types.Part.from_text(text="Image 1 (BEFORE - Baseline Capture):"),
            types.Part.from_bytes(data=compressed_before, mime_type=compressed_before_mime),
            types.Part.from_text(text="Image 2 (AFTER - Latest Capture):"),
            types.Part.from_bytes(data=compressed_after, mime_type=compressed_after_mime),
            types.Part.from_text(text=user_prompt),
        ]

        config = types.GenerateContentConfig(
            system_instruction=_VISION_SYSTEM_INSTRUCTION,
            temperature=0.1,
            response_mime_type="application/json",
            response_schema=VisionChangeResult,
            thinking_config=build_thinking_config(thinking_level),
        )

        t_start = time.perf_counter()
        response, attempts = await call_with_backoff(
            client.models.generate_content,
            model=settings.GEMINI_MODEL,
            contents=contents,
            config=config,
        )
        latency_ms = int((time.perf_counter() - t_start) * 1000)

        raw_text = getattr(response, "text", None)
        if not raw_text:
            raise HTTPException(
                status_code=502,
                detail="Gemini returned an empty response for vision change detection.",
            )

        try:
            parsed_json = json.loads(raw_text)
        except json.JSONDecodeError as exc:
            logger.error("Malformed JSON from Agent 1: %s | raw=%s", exc, raw_text[:500])
            raise HTTPException(
                status_code=502,
                detail=f"Agent 1 returned malformed JSON: {exc}",
            ) from exc

        if not isinstance(parsed_json, dict):
            raise HTTPException(
                status_code=502,
                detail="Agent 1 returned JSON that is not an object.",
            )

        normalized_payload = _normalize_raw_vision_payload(parsed_json)

        try:
            vision_result = VisionChangeResult.model_validate(normalized_payload)
        except ValidationError as exc:
            logger.error("Agent 1 schema validation failed: %s", exc)
            raise HTTPException(
                status_code=502,
                detail=f"Agent 1 output failed schema validation: {exc.errors()}",
            ) from exc

        return VisionAnalysisResponse(
            parcel_id=str(parcel_context["id"]) if parcel_context and parcel_context.get("id") else None,
            parcel_code=str(parcel_context["parcel_code"]) if parcel_context and parcel_context.get("parcel_code") else None,
            model_used=settings.GEMINI_MODEL,
            thinking_level=thinking_level,
            latency_ms=latency_ms,
            attempts=attempts,
            result=vision_result,
        )
