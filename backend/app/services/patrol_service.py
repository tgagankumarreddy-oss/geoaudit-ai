from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

import asyncpg
import httpx
from PIL import Image, ImageChops, ImageOps, ImageStat

from app.schemas.patrol import (
    PatrolPriorityTier,
    PatrolRunRequest,
    PatrolRunResponse,
    PatrolSummaryResponse,
    PatrolTriageItem,
)
from app.services.audit_pipeline import AuditPipelineService

logger = logging.getLogger(__name__)

_SAMPLES_DIR = (Path(__file__).resolve().parents[2] / "static" / "samples").resolve()
_SAT_CACHE_DIR = (
    Path(__file__).resolve().parents[2] / "static" / "satellite_cache"
).resolve()

_TIER_ORDER: dict[PatrolPriorityTier, int] = {
    "CRITICAL": 0,
    "HIGH": 1,
    "CLEARED": 2,
    "ZERO_COST_SKIP": 3,
    "PENDING_IMAGERY": 4,
}


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def is_valid_http_webhook_url(url: str) -> bool:
    """Validate that a webhook URL uses http:// or https:// with a network host."""
    try:
        parsed = urlparse((url or "").strip())
        return parsed.scheme in ("http", "https") and bool(parsed.netloc)
    except Exception:
        return False


def compute_visual_delta_pct(before_path: Path, after_path: Path) -> float:
    """Compute lighting-normalized pixel intensity delta % (0.0..100.0) via Pillow."""
    resampling = getattr(getattr(Image, "Resampling", Image), "BILINEAR", Image.BILINEAR)
    with Image.open(before_path) as b_raw, Image.open(after_path) as a_raw:
        before_norm = ImageOps.autocontrast(
            b_raw.convert("RGB").resize((256, 256), resampling),
            cutoff=1,
        )
        after_norm = ImageOps.autocontrast(
            a_raw.convert("RGB").resize((256, 256), resampling),
            cutoff=1,
        )
        diff = ImageChops.difference(before_norm, after_norm)
        mean_channels = ImageStat.Stat(diff).mean
        pct = (sum(mean_channels) / (3.0 * 255.0)) * 100.0
        return round(min(100.0, max(0.0, pct)), 2)


def _resolve_local_imagery_paths(parcel_code: str) -> tuple[Path, Path] | None:
    """Resolve bundled sample PNGs or cached satellite PNGs without external network I/O."""
    code = parcel_code.strip().upper()
    s_before = (_SAMPLES_DIR / f"{code}_before.png").resolve()
    s_after = (_SAMPLES_DIR / f"{code}_after.png").resolve()
    if s_before.is_file() and s_after.is_file():
        return s_before, s_after

    c_dir = (_SAT_CACHE_DIR / code).resolve()
    c_before = c_dir / "before.png"
    c_after = c_dir / "after.png"
    if c_before.is_file() and c_after.is_file():
        return c_before, c_after

    return None


def _build_webhook_payload(
    webhook_url: str,
    title: str,
    summary: str,
    highlights: list[PatrolTriageItem],
) -> tuple[str, dict[str, Any]]:
    """Format Discord embeds, Slack blocks, or GeoAudit JSON alert payloads cleanly."""
    lower = webhook_url.lower()
    fields = [
        {
            "name": f"{item.parcel_code} ({item.priority_tier})",
            "value": (
                f"{item.parcel_name} | Risk {item.risk_score:.1f}/100 | "
                f"Overlap {item.overlap_sq_meters:.2f} m²"
            ),
            "inline": False,
        }
        for item in highlights[:5]
    ]

    if "discord.com/api/webhooks" in lower or "discordapp.com/api/webhooks" in lower:
        return (
            "discord_embed",
            {
                "username": "GeoAudit AI Patrol",
                "embeds": [
                    {
                        "title": title,
                        "description": summary,
                        "color": 14753096,
                        "fields": fields,
                    }
                ],
            },
        )

    if "hooks.slack.com/" in lower:
        lines = "\n".join(f"• *{f['name']}*: {f['value']}" for f in fields)
        return (
            "slack_blocks",
            {
                "text": f"{title}: {summary}",
                "blocks": [
                    {
                        "type": "section",
                        "text": {
                            "type": "mrkdwn",
                            "text": f"*{title}*\n{summary}\n{lines}",
                        },
                    }
                ],
            },
        )

    return (
        "geoaudit_json",
        {
            "service": "GeoAudit AI Patrol Engine",
            "title": title,
            "summary": summary,
            "alerts": [item.model_dump(mode="json") for item in highlights],
        },
    )


async def dispatch_webhook_alert(
    webhook_url: str,
    title: str,
    summary: str,
    highlights: list[PatrolTriageItem],
) -> tuple[bool, Optional[int], str, str]:
    """Dispatch a structured outbound alert webhook with 10s timeout."""
    clean_url = webhook_url.strip()
    target_format, payload = _build_webhook_payload(
        clean_url, title, summary, highlights
    )
    try:
        async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
            resp = await client.post(clean_url, json=payload)
            delivered = 200 <= resp.status_code < 300
            detail = (
                f"Delivered ({target_format}) with HTTP {resp.status_code}."
                if delivered
                else f"Webhook endpoint returned HTTP {resp.status_code}."
            )
            return delivered, resp.status_code, target_format, detail
    except Exception as exc:
        logger.warning("Webhook delivery failed (%s): %s", target_format, exc)
        return False, None, target_format, f"Delivery failed: {exc}"


async def run_patrol_sweep(
    conn: asyncpg.Connection, request: PatrolRunRequest
) -> PatrolRunResponse:
    """Run the FinOps pre-filter + risk triage sweep across monitored parcels and persist."""
    t_start = time.perf_counter()

    if request.parcel_codes:
        target_codes = [c.strip().upper() for c in request.parcel_codes if c.strip()]
        parcel_rows = await conn.fetch(
            """
            SELECT id, parcel_code, name, zone_type, jurisdiction, imagery_bounds,
                   ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson
            FROM parcels
            WHERE UPPER(parcel_code) = ANY($1::text[])
            ORDER BY parcel_code ASC;
            """,
            target_codes,
        )
    else:
        parcel_rows = await conn.fetch(
            """
            SELECT id, parcel_code, name, zone_type, jurisdiction, imagery_bounds,
                   ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson
            FROM parcels
            ORDER BY parcel_code ASC;
            """
        )

    latest_audit_rows = await conn.fetch(
        """
        SELECT DISTINCT ON (parcel_id)
            parcel_id,
            audit_id,
            status,
            overlap_sq_meters,
            compliance_result
        FROM audit_logs
        ORDER BY parcel_id, created_at DESC;
        """
    )
    latest_by_parcel: dict[str, asyncpg.Record] = {
        str(r["parcel_id"]): r for r in latest_audit_rows
    }

    triage_items: list[PatrolTriageItem] = []
    critical_count = 0
    high_count = 0
    cleared_count = 0
    zero_cost_skips = 0
    gemini_calls_saved = 0

    pipeline_service = AuditPipelineService() if request.mode == "live_ai" else None

    for row in parcel_rows:
        parcel_id = str(row["id"])
        parcel_code = str(row["parcel_code"])
        parcel_name = str(row["name"])
        jurisdiction = str(row["jurisdiction"])
        zone_type = str(row["zone_type"])

        imagery_paths = _resolve_local_imagery_paths(parcel_code)
        visual_delta_pct: Optional[float] = None
        if imagery_paths is not None:
            visual_delta_pct = compute_visual_delta_pct(
                imagery_paths[0], imagery_paths[1]
            )

        existing_audit = latest_by_parcel.get(parcel_id)

        # 1. FinOps Zero-Cost Pixel-Diff Pre-Filter
        if (
            visual_delta_pct is not None
            and visual_delta_pct < request.pixel_diff_threshold_pct
        ):
            zero_cost_skips += 1
            gemini_calls_saved += 2
            cleared_count += 1
            triage_items.append(
                PatrolTriageItem(
                    parcel_code=parcel_code,
                    parcel_name=parcel_name,
                    jurisdiction=jurisdiction,
                    zone_type=zone_type,
                    priority_tier="ZERO_COST_SKIP",
                    risk_score=round(min(25.0, visual_delta_pct * 2.0), 1),
                    visual_delta_pct=visual_delta_pct,
                    finops_skipped_ai=True,
                    latest_audit_id=(
                        str(existing_audit["audit_id"]) if existing_audit else None
                    ),
                    latest_decision=(
                        str(existing_audit["status"]) if existing_audit else None
                    ),
                    overlap_sq_meters=0.0,
                    recommended_action=(
                        f"FinOps Pre-Filter: {visual_delta_pct:.2f}% normalized delta < "
                        f"{request.pixel_diff_threshold_pct:.1f}% threshold — skipped LLM calls."
                    ),
                )
            )
            continue

        # 2. Live AI auto-execution in live_ai mode when imagery exists but no audit yet
        latest_audit_id: Optional[str] = (
            str(existing_audit["audit_id"]) if existing_audit else None
        )
        latest_decision: Optional[str] = (
            str(existing_audit["status"]) if existing_audit else None
        )
        overlap_sq_m = (
            float(existing_audit["overlap_sq_meters"]) if existing_audit else 0.0
        )

        if (
            request.mode == "live_ai"
            and pipeline_service is not None
            and imagery_paths is not None
            and existing_audit is None
        ):
            audit_res = await pipeline_service.execute_audit(
                conn=conn,
                parcel_row=row,
                before_bytes=imagery_paths[0].read_bytes(),
                after_bytes=imagery_paths[1].read_bytes(),
                before_mime="image/png",
                after_mime="image/png",
                source_mode="curated_sample",
            )
            latest_audit_id = audit_res.audit_id
            latest_decision = audit_res.compliance.decision
            overlap_sq_m = float(audit_res.spatial.overlap_sq_meters)

        # 3. Classify triage priority tier
        if latest_decision is not None:
            if latest_decision in ("issue_enforcement_notice", "dispatch_disaster_relief"):
                is_disaster = latest_decision == "dispatch_disaster_relief"
                if overlap_sq_m >= 5000.0 or is_disaster:
                    tier: PatrolPriorityTier = "CRITICAL"
                    critical_count += 1
                    risk_score = min(99.5, round(85.0 + min(14.5, overlap_sq_m / 2000.0), 1))
                else:
                    tier = "HIGH"
                    high_count += 1
                    risk_score = min(84.9, round(65.0 + min(19.0, overlap_sq_m / 300.0), 1))
                action = (
                    "Dispatch emergency disaster relief & flood damage assessment."
                    if is_disaster
                    else f"Serve enforcement notice ({overlap_sq_m:.2f} m² PostGIS verified overlap)."
                )
            else:
                tier = "CLEARED"
                cleared_count += 1
                risk_score = 5.0
                action = "Verified clear / outside protected boundary in PostGIS."
        elif imagery_paths is not None:
            tier = "HIGH"
            high_count += 1
            delta_val = visual_delta_pct or 0.0
            risk_score = min(79.0, round(45.0 + delta_val * 1.2, 1))
            action = "Visual change detected by pre-filter — ready for 3-Agent PostGIS audit"
        else:
            tier = "PENDING_IMAGERY"
            risk_score = 0.0
            action = "Fetch Esri Wayback satellite imagery or upload captures to scan."

        triage_items.append(
            PatrolTriageItem(
                parcel_code=parcel_code,
                parcel_name=parcel_name,
                jurisdiction=jurisdiction,
                zone_type=zone_type,
                priority_tier=tier,
                risk_score=risk_score,
                visual_delta_pct=visual_delta_pct,
                finops_skipped_ai=False,
                latest_audit_id=latest_audit_id,
                latest_decision=latest_decision,
                overlap_sq_meters=round(overlap_sq_m, 2),
                recommended_action=action,
            )
        )

    triage_items.sort(
        key=lambda item: (
            _TIER_ORDER[item.priority_tier],
            -item.risk_score,
            item.parcel_code,
        )
    )

    webhook_dispatched = False
    webhook_status = "not_configured"
    alert_items = [
        i for i in triage_items if i.priority_tier in ("CRITICAL", "HIGH")
    ]
    if request.webhook_url and request.webhook_url.strip():
        if not is_valid_http_webhook_url(request.webhook_url):
            webhook_status = "invalid_url"
        elif len(alert_items) == 0:
            webhook_status = "skipped_no_alerts"
        else:
            delivered, status_code, _fmt, _detail = await dispatch_webhook_alert(
                request.webhook_url,
                title=f"GeoAudit Patrol Alert ({len(alert_items)} Priority Zone{'s' if len(alert_items) != 1 else ''})",
                summary=(
                    f"Scanned {len(triage_items)} parcels ({critical_count} Critical, "
                    f"{high_count} High, {zero_cost_skips} FinOps Zero-Cost Skips)."
                ),
                highlights=alert_items,
            )
            webhook_dispatched = delivered
            webhook_status = f"http_{status_code}" if status_code else "delivery_failed"

    duration_ms = int((time.perf_counter() - t_start) * 1000)
    triage_json = [item.model_dump(mode="json") for item in triage_items]

    inserted = await conn.fetchrow(
        """
        INSERT INTO patrol_runs (
            mode,
            total_parcels,
            critical_count,
            high_count,
            cleared_count,
            zero_cost_skips,
            gemini_calls_saved,
            webhook_dispatched,
            webhook_status,
            triage_items,
            duration_ms
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11)
        RETURNING id, created_at;
        """,
        request.mode,
        len(triage_items),
        critical_count,
        high_count,
        cleared_count,
        zero_cost_skips,
        gemini_calls_saved,
        webhook_dispatched,
        webhook_status,
        json.dumps(triage_json),
        duration_ms,
    )

    return PatrolRunResponse(
        id=str(inserted["id"]),
        mode=request.mode,
        total_parcels=len(triage_items),
        critical_count=critical_count,
        high_count=high_count,
        cleared_count=cleared_count,
        zero_cost_skips=zero_cost_skips,
        gemini_calls_saved=gemini_calls_saved,
        webhook_dispatched=webhook_dispatched,
        webhook_status=webhook_status,
        triage_items=triage_items,
        duration_ms=duration_ms,
        created_at=inserted["created_at"].isoformat(),
    )


async def list_patrol_runs(
    conn: asyncpg.Connection, limit: int = 10
) -> list[PatrolRunResponse]:
    """Return recent persisted patrol sweeps ordered newest-first."""
    rows = await conn.fetch(
        """
        SELECT
            id,
            mode,
            total_parcels,
            critical_count,
            high_count,
            cleared_count,
            zero_cost_skips,
            gemini_calls_saved,
            webhook_dispatched,
            webhook_status,
            triage_items,
            duration_ms,
            created_at
        FROM patrol_runs
        ORDER BY created_at DESC
        LIMIT $1;
        """,
        limit,
    )
    results: list[PatrolRunResponse] = []
    for row in rows:
        raw_items = _parse_json_field(row["triage_items"]) or []
        results.append(
            PatrolRunResponse(
                id=str(row["id"]),
                mode=row["mode"],
                total_parcels=int(row["total_parcels"]),
                critical_count=int(row["critical_count"]),
                high_count=int(row["high_count"]),
                cleared_count=int(row["cleared_count"]),
                zero_cost_skips=int(row["zero_cost_skips"]),
                gemini_calls_saved=int(row["gemini_calls_saved"]),
                webhook_dispatched=bool(row["webhook_dispatched"]),
                webhook_status=str(row["webhook_status"] or "not_configured"),
                triage_items=[PatrolTriageItem.model_validate(i) for i in raw_items],
                duration_ms=int(row["duration_ms"]),
                created_at=row["created_at"].isoformat(),
            )
        )
    return results


async def get_patrol_summary(conn: asyncpg.Connection) -> PatrolSummaryResponse:
    """Aggregate cumulative FinOps savings and parcel sweep metrics across patrol_runs."""
    row = await conn.fetchrow(
        """
        SELECT
            COUNT(*)::int AS total_sweeps,
            COALESCE(SUM(total_parcels), 0)::int AS total_parcels_scanned,
            COALESCE(SUM(zero_cost_skips), 0)::int AS total_zero_cost_skips,
            COALESCE(SUM(gemini_calls_saved), 0)::int AS total_gemini_calls_saved,
            MAX(created_at) AS latest_run_at
        FROM patrol_runs;
        """
    )
    saved_calls = int(row["total_gemini_calls_saved"] or 0) if row else 0
    return PatrolSummaryResponse(
        total_sweeps=int(row["total_sweeps"] or 0) if row else 0,
        total_parcels_scanned=int(row["total_parcels_scanned"] or 0) if row else 0,
        total_zero_cost_skips=int(row["total_zero_cost_skips"] or 0) if row else 0,
        total_gemini_calls_saved=saved_calls,
        estimated_cost_saved_usd=round(saved_calls * 0.0025, 4),
        latest_run_at=(
            row["latest_run_at"].isoformat()
            if row and row["latest_run_at"] is not None
            else None
        ),
    )
