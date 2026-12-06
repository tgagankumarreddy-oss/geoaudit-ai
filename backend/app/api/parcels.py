import json
import re
from pathlib import Path
from typing import Any
from uuid import UUID

import asyncpg
from fastapi import APIRouter, HTTPException

from app.core.database import get_db_pool, init_db_pool
from app.schemas.audit import (
    ParcelDetailResponse,
    ParcelSummary,
    ZoningRuleSummary,
)
from app.schemas.parcel import ParcelCreateRequest, ParcelDeleteResponse

router = APIRouter(prefix="/api/parcels", tags=["parcels"])

_SAMPLES_DIR = (Path(__file__).resolve().parents[2] / "static" / "samples").resolve()
_SAT_CACHE_DIR = (
    Path(__file__).resolve().parents[2] / "static" / "satellite_cache"
).resolve()
_CORE_PROTECTED_CODES = {"LB-01", "RF-02", "FP-03", "MH-04", "CW-05"}

_RULE_TEMPLATE_METADATA: dict[str, dict[str, Any]] = {
    "zero_tolerance_encroachment": {
        "rule_category": "enforcement",
        "title": "Zero-Tolerance Protected Buffer Encroachment Prohibition",
        "regulation_text": (
            "Any permanent structural construction, earth-filling, or vegetation "
            "clearing intersecting this protected boundary is strictly prohibited."
        ),
        "recommended_actions": [
            "Issue immediate Stop-Work & Show-Cause Notice citing exact PostGIS overlap.",
            "Dispatch field survey team to demarcate protected polygon corners.",
            "Initiate restoration and compliance enforcement order within 7 days.",
        ],
    },
    "disaster_flood_relief": {
        "rule_category": "disaster_relief",
        "title": "Emergency Floodplain Inundation & Rapid Relief Protocol",
        "regulation_text": (
            "Verified satellite inundation or structural damage inside this monitored "
            "floodplain zone automatically triggers emergency humanitarian dispatch."
        ),
        "recommended_actions": [
            "Activate rapid evacuation and emergency shelter dispatch for affected area.",
            "Release disaster-relief aid mapped to verified PostGIS impact footprint.",
            "Schedule structural safety inspection prior to resident re-entry.",
        ],
    },
    "heritage_buffer_clearance": {
        "rule_category": "enforcement",
        "title": "Heritage Precinct Buffer Clearance & Excavation Control",
        "regulation_text": (
            "Excavation or superstructure development intersecting the designated "
            "heritage protection boundary requires immediate preservation hold."
        ),
        "recommended_actions": [
            "Verify PostGIS intersection against protected heritage boundary.",
            "If outside boundary, archive spatial clearance certificate.",
            "If intersecting core zone, issue immediate heritage preservation stop-order.",
        ],
    },
    "coastal_clean_zone": {
        "rule_category": "enforcement",
        "title": "Ecological Wetland & Clean Baseline Monitoring Directive",
        "regulation_text": (
            "Monitored ecological buffer prohibiting unpermitted reclamation or habitat "
            "disturbance inside the protected boundary."
        ),
        "recommended_actions": [
            "Archive multi-temporal satellite verification telemetry.",
            "If disturbance intersects protected zone, dispatch environmental inspector.",
        ],
    },
}


def _parse_json_field(value: Any) -> Any:
    """Decode asyncpg JSON/JSONB strings when returned unparsed."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def _has_sample_imagery(before_url: str, after_url: str) -> bool:
    """Return True when both Before/After asset URLs resolve to valid imagery."""
    b = (before_url or "").strip()
    a = (after_url or "").strip()
    if not b or not a:
        return False
    if b.startswith("/static/samples/") and a.startswith("/static/samples/"):
        b_file = _SAMPLES_DIR / Path(b).name
        a_file = _SAMPLES_DIR / Path(a).name
        return b_file.is_file() and a_file.is_file()
    return True


def _row_to_parcel_summary(row: asyncpg.Record) -> ParcelSummary:
    """Map a PostGIS parcels table record to ParcelSummary."""
    imagery_bounds_raw = _parse_json_field(row["imagery_bounds"])
    imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}
    boundary_geojson = _parse_json_field(row["boundary_geojson"])

    bounds = [
        [imagery_bounds["min_lat"], imagery_bounds["min_lon"]],
        [imagery_bounds["max_lat"], imagery_bounds["max_lon"]],
    ]
    sample_before_url = row["sample_before_url"] or ""
    sample_after_url = row["sample_after_url"] or ""
    if not sample_before_url and not sample_after_url:
        code = str(row["parcel_code"]).strip().upper()
        sat_dir = (_SAT_CACHE_DIR / code).resolve()
        if (sat_dir / "before.png").is_file() and (sat_dir / "after.png").is_file():
            sample_before_url = f"/static/satellite_cache/{code}/before.png"
            sample_after_url = f"/static/satellite_cache/{code}/after.png"

    return ParcelSummary(
        id=str(row["id"]),
        parcel_code=row["parcel_code"],
        name=row["name"],
        zone_type=row["zone_type"],
        jurisdiction=row["jurisdiction"],
        description=row["description"],
        scenario_label=row["scenario_label"],
        area_sq_meters=float(row["area_sq_meters"]),
        imagery_bounds=imagery_bounds,
        bounds=bounds,
        boundary_geojson=boundary_geojson,
        sample_before_url=sample_before_url,
        sample_after_url=sample_after_url,
        has_sample_imagery=_has_sample_imagery(sample_before_url, sample_after_url),
    )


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


async def _generate_next_custom_code(conn: asyncpg.Connection) -> str:
    """Generate the next sequential CZ-01, CZ-02, ... custom parcel code."""
    rows = await conn.fetch(
        "SELECT parcel_code FROM parcels WHERE parcel_code ~ '^CZ-[0-9]+$';"
    )
    max_num = 0
    for row in rows:
        try:
            num = int(str(row["parcel_code"]).split("-", 1)[1])
            if num > max_num:
                max_num = num
        except (IndexError, ValueError):
            continue
    return f"CZ-{max_num + 1:02d}"


@router.get("", response_model=list[ParcelSummary])
async def list_parcels() -> list[ParcelSummary]:
    """Return all seeded and custom parcels with PostGIS GeoJSON and geodesic areas."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        rows = await conn.fetch(
            """
            SELECT
                id,
                parcel_code,
                name,
                zone_type,
                jurisdiction,
                description,
                scenario_label,
                ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS area_sq_meters,
                imagery_bounds,
                ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                sample_before_url,
                sample_after_url
            FROM parcels
            ORDER BY parcel_code ASC;
            """
        )
    return [_row_to_parcel_summary(row) for row in rows]


@router.post("", response_model=ParcelDetailResponse, status_code=201)
async def create_parcel(payload: ParcelCreateRequest) -> ParcelDetailResponse:
    """Validate/repair a user-drawn or imported GeoJSON polygon in PostGIS and persist to Neon."""
    pool = await _require_pool()

    async with pool.acquire(timeout=10.0) as conn:
        geom_row = await conn.fetchrow(
            """
            WITH raw AS (
                SELECT ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON($1), 4326)) AS g
            ),
            norm AS (
                SELECT CASE
                    WHEN GeometryType(g) = 'POLYGON' THEN g
                    ELSE ST_GeometryN(ST_CollectionExtract(g, 3), 1)
                END AS geom
                FROM raw
            )
            SELECT
                (geom IS NOT NULL AND NOT ST_IsEmpty(geom)) AS is_valid,
                ROUND(ST_Area(geom::geography)::numeric, 2)::double precision AS area_sq_meters,
                ST_XMin(ST_Envelope(geom))::double precision AS env_min_lon,
                ST_YMin(ST_Envelope(geom))::double precision AS env_min_lat,
                ST_XMax(ST_Envelope(geom))::double precision AS env_max_lon,
                ST_YMax(ST_Envelope(geom))::double precision AS env_max_lat,
                ST_AsText(geom) AS wkt_geom
            FROM norm;
            """,
            json.dumps(payload.geojson_polygon),
        )

        if (
            geom_row is None
            or not geom_row["is_valid"]
            or float(geom_row["area_sq_meters"] or 0.0) <= 0.0
        ):
            raise HTTPException(
                status_code=400,
                detail="Polygon geometry is empty, self-intersecting, or has zero area.",
            )

        min_lon = float(geom_row["env_min_lon"])
        min_lat = float(geom_row["env_min_lat"])
        max_lon = float(geom_row["env_max_lon"])
        max_lat = float(geom_row["env_max_lat"])
        pad_lon = max((max_lon - min_lon) * 0.20, 0.0002)
        pad_lat = max((max_lat - min_lat) * 0.20, 0.0002)
        imagery_bounds = {
            "min_lon": round(max(-180.0, min_lon - pad_lon), 7),
            "min_lat": round(max(-90.0, min_lat - pad_lat), 7),
            "max_lon": round(min(180.0, max_lon + pad_lon), 7),
            "max_lat": round(min(90.0, max_lat + pad_lat), 7),
        }

        if payload.parcel_code and payload.parcel_code.strip():
            candidate_code = re.sub(
                r"[^A-Z0-9_-]", "", payload.parcel_code.strip().upper()
            )[:20]
            if not candidate_code:
                raise HTTPException(
                    status_code=400, detail="Provided parcel_code is invalid."
                )
            existing = await conn.fetchval(
                "SELECT 1 FROM parcels WHERE UPPER(parcel_code) = UPPER($1);",
                candidate_code,
            )
            if existing:
                raise HTTPException(
                    status_code=409,
                    detail=f"Parcel code '{candidate_code}' already exists.",
                )
            parcel_code = candidate_code
        else:
            parcel_code = await _generate_next_custom_code(conn)

        description = (
            payload.description.strip()
            if payload.description and payload.description.strip()
            else f"User-defined {payload.zone_type.replace('_', ' ')} monitored under {payload.jurisdiction}."
        )

        inserted_row = await conn.fetchrow(
            """
            INSERT INTO parcels (
                parcel_code,
                name,
                zone_type,
                jurisdiction,
                description,
                scenario_label,
                boundary_geom,
                imagery_bounds,
                sample_before_url,
                sample_after_url
            )
            VALUES (
                $1,
                $2,
                $3,
                $4,
                $5,
                $6,
                ST_GeomFromText($7, 4326),
                $8::jsonb,
                '',
                ''
            )
            RETURNING
                id,
                parcel_code,
                name,
                zone_type,
                jurisdiction,
                description,
                scenario_label,
                ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS area_sq_meters,
                imagery_bounds,
                ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                sample_before_url,
                sample_after_url;
            """,
            parcel_code,
            payload.name,
            payload.zone_type,
            payload.jurisdiction,
            description,
            payload.scenario_label,
            geom_row["wkt_geom"],
            json.dumps(imagery_bounds),
        )

        existing_rule_count = await conn.fetchval(
            "SELECT COUNT(*) FROM zoning_rules WHERE zone_type = $1;",
            payload.zone_type,
        )
        if not existing_rule_count:
            tmpl = _RULE_TEMPLATE_METADATA[payload.rule_template]
            rule_code = f"CUST-{parcel_code}"
            await conn.execute(
                """
                INSERT INTO zoning_rules (
                    rule_code,
                    zone_type,
                    rule_category,
                    title,
                    regulation_text,
                    max_allowed_overlap_sq_m,
                    authority_name,
                    recommended_actions
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
                ON CONFLICT (rule_code) DO NOTHING;
                """,
                rule_code,
                payload.zone_type,
                tmpl["rule_category"],
                tmpl["title"],
                tmpl["regulation_text"],
                float(payload.max_allowed_overlap_sq_m),
                payload.jurisdiction,
                json.dumps(tmpl["recommended_actions"]),
            )

        rule_rows = await conn.fetch(
            """
            SELECT
                id,
                rule_code,
                zone_type,
                rule_category,
                title,
                regulation_text,
                max_allowed_overlap_sq_m,
                authority_name,
                recommended_actions
            FROM zoning_rules
            WHERE zone_type = $1
            ORDER BY rule_code ASC;
            """,
            payload.zone_type,
        )

    parcel = _row_to_parcel_summary(inserted_row)
    zoning_rules = [
        ZoningRuleSummary(
            id=str(rule["id"]),
            rule_code=rule["rule_code"],
            zone_type=rule["zone_type"],
            rule_category=rule["rule_category"],
            title=rule["title"],
            regulation_text=rule["regulation_text"],
            max_allowed_overlap_sq_m=float(rule["max_allowed_overlap_sq_m"]),
            authority_name=rule["authority_name"],
            recommended_actions=list(_parse_json_field(rule["recommended_actions"])),
        )
        for rule in rule_rows
    ]
    return ParcelDetailResponse(parcel=parcel, zoning_rules=zoning_rules)


@router.delete("/{parcel_code}", response_model=ParcelDeleteResponse)
async def delete_custom_parcel(parcel_code: str) -> ParcelDeleteResponse:
    """Delete a user-created custom parcel while protecting the 5 core benchmark parcels."""
    normalized_code = parcel_code.strip().upper()
    if normalized_code in _CORE_PROTECTED_CODES:
        raise HTTPException(
            status_code=400,
            detail=f"Core seeded parcel '{normalized_code}' cannot be deleted.",
        )

    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        deleted_code = await conn.fetchval(
            """
            DELETE FROM parcels
            WHERE UPPER(parcel_code) = UPPER($1)
            RETURNING parcel_code;
            """,
            normalized_code,
        )

    if deleted_code is None:
        raise HTTPException(
            status_code=404,
            detail=f"Parcel '{normalized_code}' not found.",
        )

    return ParcelDeleteResponse(
        deleted=True,
        parcel_code=str(deleted_code),
        message=f"Deleted custom protected zone {deleted_code}.",
    )


@router.get("/{parcel_id}", response_model=ParcelDetailResponse)
async def get_parcel_detail(parcel_id: str) -> ParcelDetailResponse:
    """Return a single parcel and its linked statutory zoning/relief rules."""
    try:
        parsed_id = UUID(parcel_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Parcel not found.") from exc

    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await conn.fetchrow(
            """
            SELECT
                id,
                parcel_code,
                name,
                zone_type,
                jurisdiction,
                description,
                scenario_label,
                ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS area_sq_meters,
                imagery_bounds,
                ST_AsGeoJSON(boundary_geom)::json AS boundary_geojson,
                sample_before_url,
                sample_after_url
            FROM parcels
            WHERE id = $1;
            """,
            parsed_id,
        )
        if parcel_row is None:
            raise HTTPException(status_code=404, detail="Parcel not found.")

        rule_rows = await conn.fetch(
            """
            SELECT
                id,
                rule_code,
                zone_type,
                rule_category,
                title,
                regulation_text,
                max_allowed_overlap_sq_m,
                authority_name,
                recommended_actions
            FROM zoning_rules
            WHERE zone_type = $1
            ORDER BY rule_code ASC;
            """,
            parcel_row["zone_type"],
        )

    parcel = _row_to_parcel_summary(parcel_row)
    zoning_rules = [
        ZoningRuleSummary(
            id=str(rule["id"]),
            rule_code=rule["rule_code"],
            zone_type=rule["zone_type"],
            rule_category=rule["rule_category"],
            title=rule["title"],
            regulation_text=rule["regulation_text"],
            max_allowed_overlap_sq_m=float(rule["max_allowed_overlap_sq_m"]),
            authority_name=rule["authority_name"],
            recommended_actions=list(_parse_json_field(rule["recommended_actions"])),
        )
        for rule in rule_rows
    ]

    return ParcelDetailResponse(parcel=parcel, zoning_rules=zoning_rules)
