from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field


class WaybackVintage(BaseModel):
    """Historical Esri World Imagery Wayback release metadata."""

    release_id: str
    date: str
    label: str


class Sentinel2Metadata(BaseModel):
    """Microsoft Planetary Computer Sentinel-2 L2A STAC telemetry."""

    stac_status: Literal["available", "no_scenes_found", "unavailable"]
    scene_count: int = Field(0, ge=0)
    baseline_scene_date: Optional[str] = None
    latest_scene_date: Optional[str] = None
    latest_cloud_cover_pct: Optional[float] = None
    platform: Optional[str] = None
    scene_ids: list[str] = Field(default_factory=list)


class SatelliteFetchRequest(BaseModel):
    """Optional request parameters for fetching or refreshing satellite imagery."""

    before_release_id: Optional[str] = None
    after_release_id: Optional[str] = None
    force_refresh: bool = False


class SatelliteFetchResponse(BaseModel):
    """Cached or freshly stitched historical satellite imagery metadata."""

    parcel_code: str
    source_provider: str = "Esri World Imagery Wayback + Sentinel-2 L2A STAC"
    cached: bool
    before_image_url: str
    after_image_url: str
    before_release_id: str
    after_release_id: str
    before_date: str
    after_date: str
    zoom_level: int = Field(..., ge=10, le=19)
    image_width: int = Field(..., ge=64)
    image_height: int = Field(..., ge=64)
    sentinel2_metadata: Sentinel2Metadata


class SatelliteStatusResponse(BaseModel):
    """Local disk cache status for a parcel's satellite imagery."""

    parcel_code: str
    available: bool
    data: Optional[SatelliteFetchResponse] = None
