from __future__ import annotations

import json
from typing import Any, Optional

from fastapi import APIRouter, Body, Query

from app.api.agents import _lookup_parcel_row, _require_pool
from app.schemas.satellite import (
    SatelliteFetchRequest,
    SatelliteFetchResponse,
    SatelliteStatusResponse,
    WaybackVintage,
)
from app.services.satellite_service import SatelliteImageryService

router = APIRouter(prefix="/api/satellite", tags=["satellite"])

_satellite_service = SatelliteImageryService()


def _parse_json_field(value: Any) -> Any:
    """Decode JSONB strings returned by asyncpg."""
    if isinstance(value, str):
        return json.loads(value)
    return value


@router.get("/vintages", response_model=list[WaybackVintage])
async def list_satellite_vintages() -> list[WaybackVintage]:
    """Return available Esri World Imagery Wayback historical release vintages."""
    return await _satellite_service.get_vintages()


@router.post("/fetch/{parcel_code}", response_model=SatelliteFetchResponse)
async def fetch_satellite_imagery(
    parcel_code: str,
    before_release_id: Optional[str] = Query(None),
    after_release_id: Optional[str] = Query(None),
    force_refresh: bool = Query(False),
    body: Optional[SatelliteFetchRequest] = Body(default=None),
) -> SatelliteFetchResponse:
    """Fetch (or return cached) real Esri Wayback Before/After PNGs + Sentinel-2 STAC metadata."""
    pool = await _require_pool()
    async with pool.acquire(timeout=10.0) as conn:
        parcel_row = await _lookup_parcel_row(conn, None, parcel_code)

    imagery_bounds_raw = _parse_json_field(parcel_row["imagery_bounds"])
    imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}

    eff_before = before_release_id or (body.before_release_id if body else None)
    eff_after = after_release_id or (body.after_release_id if body else None)
    eff_force = force_refresh or (body.force_refresh if body else False)

    return await _satellite_service.fetch_parcel_imagery(
        parcel_code=str(parcel_row["parcel_code"]),
        imagery_bounds=imagery_bounds,
        before_release_id=eff_before,
        after_release_id=eff_after,
        force_refresh=eff_force,
    )


@router.get("/status/{parcel_code}", response_model=SatelliteStatusResponse)
async def get_satellite_cache_status(parcel_code: str) -> SatelliteStatusResponse:
    """Return local cached satellite imagery status without triggering external downloads."""
    return _satellite_service.get_cached_status(parcel_code)
