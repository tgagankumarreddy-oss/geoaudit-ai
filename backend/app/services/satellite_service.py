from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import time
from io import BytesIO
from pathlib import Path
from typing import Any, Mapping, Optional

import httpx
from fastapi import HTTPException
from PIL import Image

from app.schemas.satellite import (
    SatelliteFetchResponse,
    SatelliteStatusResponse,
    Sentinel2Metadata,
    WaybackVintage,
)

logger = logging.getLogger(__name__)

_WAYBACK_CONFIG_URL = (
    "https://s3-us-west-2.amazonaws.com/config.maptiles.arcgis.com/waybackconfig.json"
)
_WAYBACK_TILE_TEMPLATE = (
    "https://wayback.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/"
    "WMTS/1.0.0/default028mm/MapServer/tile/{release_id}/{z}/{y}/{x}"
)
_STAC_SEARCH_URL = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
_HTTP_HEADERS = {
    "User-Agent": "GeoAudit-AI/2.0 (Geospatial Compliance & Disaster-Relief Auditor)"
}

_FALLBACK_VINTAGES: list[WaybackVintage] = [
    WaybackVintage(release_id="3692", date="2026-11-18", label="Latest (2026-11-18)"),
    WaybackVintage(release_id="43291", date="2026-10-29", label="2026-10-29"),
    WaybackVintage(release_id="32246", date="2026-06-30", label="2026-06-30"),
    WaybackVintage(release_id="32337", date="2018-05-16", label="Baseline (2018-05-16)"),
    WaybackVintage(release_id="31026", date="2017-02-27", label="2017-02-27"),
]

_CACHE_ROOT = (
    Path(__file__).resolve().parents[2] / "static" / "satellite_cache"
).resolve()

_DATE_RE = re.compile(r"(\d{4}-\d{2}-\d{2})")
_VINTAGE_CACHE: list[WaybackVintage] | None = None
_VINTAGE_CACHE_TS: float = 0.0
_VINTAGE_CACHE_TTL_SEC = 3600.0


def _lonlat_to_fractional_tile(lon: float, lat: float, zoom: int) -> tuple[float, float]:
    """Convert WGS84 (lon, lat) into fractional Web Mercator tile coordinates."""
    n = 2**zoom
    xf = ((lon + 180.0) / 360.0) * n
    clamped_lat = max(-85.05112878, min(85.05112878, lat))
    lat_rad = math.radians(clamped_lat)
    yf = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n
    return xf, yf


def _compute_tile_grid(
    imagery_bounds: Mapping[str, float],
    min_zoom: int = 14,
    max_zoom: int = 17,
) -> tuple[int, int, int, int, int, float, float, float, float]:
    """Select optimal Web Mercator zoom (14..17) with a compact tile grid (<= 4x4)."""
    min_lon = float(imagery_bounds["min_lon"])
    min_lat = float(imagery_bounds["min_lat"])
    max_lon = float(imagery_bounds["max_lon"])
    max_lat = float(imagery_bounds["max_lat"])

    selected = None
    for z in range(max_zoom, min_zoom - 1, -1):
        xf_min, yf_min = _lonlat_to_fractional_tile(min_lon, max_lat, z)
        xf_max, yf_max = _lonlat_to_fractional_tile(max_lon, min_lat, z)
        tx_min = int(math.floor(xf_min))
        tx_max = int(math.floor(xf_max))
        ty_min = int(math.floor(yf_min))
        ty_max = int(math.floor(yf_max))
        nx = tx_max - tx_min + 1
        ny = ty_max - ty_min + 1
        selected = (z, tx_min, tx_max, ty_min, ty_max, xf_min, yf_min, xf_max, yf_max)
        if nx <= 4 and ny <= 4:
            return selected

    assert selected is not None
    z, tx_min, tx_max, ty_min, ty_max, xf_min, yf_min, xf_max, yf_max = selected
    n_limit = (2**z) - 1
    tx_min = max(0, min(n_limit, tx_min))
    ty_min = max(0, min(n_limit, ty_min))
    tx_max = max(tx_min, min(n_limit, min(tx_min + 4, tx_max)))
    ty_max = max(ty_min, min(n_limit, min(ty_min + 4, ty_max)))
    return (z, tx_min, tx_max, ty_min, ty_max, xf_min, yf_min, xf_max, yf_max)


def _select_representative_vintages(raw_config: dict[str, Any]) -> list[WaybackVintage]:
    """Extract sorted annual/latest vintages spanning 2017..present from Esri Wayback config."""
    parsed: list[tuple[str, str]] = []
    for release_id, meta in raw_config.items():
        if not isinstance(meta, dict):
            continue
        title = str(meta.get("itemTitle") or "")
        match = _DATE_RE.search(title)
        if match:
            parsed.append((str(release_id), match.group(1)))

    if not parsed:
        return list(_FALLBACK_VINTAGES)

    # Sort newest-first
    parsed.sort(key=lambda item: item[1], reverse=True)
    by_year: dict[str, tuple[str, str]] = {}
    for rel_id, date_str in parsed:
        year = date_str[:4]
        if year not in by_year:
            by_year[year] = (rel_id, date_str)

    curated: list[WaybackVintage] = []
    newest_rel, newest_date = parsed[0]
    curated.append(
        WaybackVintage(
            release_id=newest_rel,
            date=newest_date,
            label=f"Latest ({newest_date})",
        )
    )

    seen_ids = {newest_rel}
    for year in sorted(by_year.keys(), reverse=True):
        rel_id, date_str = by_year[year]
        if rel_id in seen_ids or int(year) < 2017:
            continue
        seen_ids.add(rel_id)
        prefix = "Baseline " if year == "2018" else ""
        curated.append(
            WaybackVintage(
                release_id=rel_id,
                date=date_str,
                label=f"{prefix}({date_str})".strip() if prefix else date_str,
            )
        )
        if len(curated) >= 10:
            break

    return curated or list(_FALLBACK_VINTAGES)


class SatelliteImageryService:
    """Real Earth-observation satellite imagery stitcher + Sentinel-2 L2A STAC client."""

    def __init__(self, cache_root: Path | None = None) -> None:
        self._cache_root = (cache_root or _CACHE_ROOT).resolve()

    def _parcel_cache_dir(self, parcel_code: str) -> Path:
        safe_code = re.sub(r"[^A-Za-z0-9_-]", "", parcel_code.strip().upper())
        target = (self._cache_root / safe_code).resolve()
        if not target.is_relative_to(self._cache_root):
            raise ValueError("Invalid parcel_code for satellite cache path.")
        return target

    async def get_vintages(self) -> list[WaybackVintage]:
        """Return curated historical Esri World Imagery Wayback vintages."""
        global _VINTAGE_CACHE, _VINTAGE_CACHE_TS
        now = time.monotonic()
        if _VINTAGE_CACHE is not None and (now - _VINTAGE_CACHE_TS) < _VINTAGE_CACHE_TTL_SEC:
            return _VINTAGE_CACHE

        try:
            async with httpx.AsyncClient(
                timeout=10.0, headers=_HTTP_HEADERS, follow_redirects=True
            ) as client:
                resp = await client.get(_WAYBACK_CONFIG_URL)
                resp.raise_for_status()
                vintages = _select_representative_vintages(resp.json())
                _VINTAGE_CACHE = vintages
                _VINTAGE_CACHE_TS = now
                return vintages
        except Exception as exc:
            logger.warning("Esri Wayback config fetch failed (%s); using fallback list.", exc)
            return list(_FALLBACK_VINTAGES)

    async def _fetch_single_tile(
        self,
        client: httpx.AsyncClient,
        release_id: str,
        z: int,
        x: int,
        y: int,
    ) -> tuple[int, int, Image.Image]:
        """Download and decode a single 256x256 Esri Wayback tile."""
        url = _WAYBACK_TILE_TEMPLATE.format(release_id=release_id, z=z, y=y, x=x)
        resp = await client.get(url)
        resp.raise_for_status()
        with Image.open(BytesIO(resp.content)) as tile_img:
            return x, y, tile_img.convert("RGB")

    async def _stitch_vintage_image(
        self,
        client: httpx.AsyncClient,
        release_id: str,
        grid: tuple[int, int, int, int, int, float, float, float, float],
    ) -> Image.Image:
        """Fetch all tiles covering imagery_bounds, stitch, crop accurately, and resize."""
        z, tx_min, tx_max, ty_min, ty_max, xf_min, yf_min, xf_max, yf_max = grid
        nx = tx_max - tx_min + 1
        ny = ty_max - ty_min + 1

        tasks = [
            self._fetch_single_tile(client, release_id, z, x, y)
            for x in range(tx_min, tx_max + 1)
            for y in range(ty_min, ty_max + 1)
        ]
        tiles = await asyncio.gather(*tasks)

        canvas_w = nx * 256
        canvas_h = ny * 256
        canvas = Image.new("RGB", (canvas_w, canvas_h))
        for x, y, tile_img in tiles:
            canvas.paste(tile_img, ((x - tx_min) * 256, (y - ty_min) * 256))

        left = max(0, min(canvas_w - 64, int(round((xf_min - tx_min) * 256))))
        top = max(0, min(canvas_h - 64, int(round((yf_min - ty_min) * 256))))
        right = max(left + 64, min(canvas_w, int(round((xf_max - tx_min) * 256))))
        bottom = max(top + 64, min(canvas_h, int(round((yf_max - ty_min) * 256))))

        cropped = canvas.crop((left, top, right, bottom))
        target_max = 768
        w, h = cropped.size
        scale = target_max / float(max(w, h))
        out_w = max(256, int(round(w * scale)))
        out_h = max(256, int(round(h * scale)))
        resampling = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.LANCZOS)
        return cropped.resize((out_w, out_h), resampling)

    async def _query_sentinel2_stac(
        self,
        client: httpx.AsyncClient,
        imagery_bounds: Mapping[str, float],
    ) -> Sentinel2Metadata:
        """Fetch cloud-free Sentinel-2 L2A STAC scene metadata without crashing tile fetches."""
        bbox = [
            float(imagery_bounds["min_lon"]),
            float(imagery_bounds["min_lat"]),
            float(imagery_bounds["max_lon"]),
            float(imagery_bounds["max_lat"]),
        ]
        payload = {
            "collections": ["sentinel-2-l2a"],
            "bbox": bbox,
            "query": {"eo:cloud_cover": {"lt": 20}},
            "limit": 12,
        }
        try:
            resp = await client.post(_STAC_SEARCH_URL, json=payload, timeout=12.0)
            resp.raise_for_status()
            features = resp.json().get("features") or []
            if not features:
                return Sentinel2Metadata(stac_status="no_scenes_found", scene_count=0)

            dated_features: list[tuple[str, dict[str, Any]]] = []
            for feat in features:
                props = feat.get("properties") or {}
                dt = str(props.get("datetime") or "")
                if dt:
                    dated_features.append((dt, feat))

            if not dated_features:
                return Sentinel2Metadata(
                    stac_status="available",
                    scene_count=len(features),
                    scene_ids=[str(f.get("id") or "") for f in features[:5]],
                )

            dated_features.sort(key=lambda item: item[0])
            oldest_dt = dated_features[0][0][:10]
            latest_dt, latest_feat = dated_features[-1]
            latest_props = latest_feat.get("properties") or {}
            cloud_raw = latest_props.get("eo:cloud_cover")
            cloud_pct = round(float(cloud_raw), 2) if cloud_raw is not None else None
            platform = str(latest_props.get("platform") or "").strip() or None

            return Sentinel2Metadata(
                stac_status="available",
                scene_count=len(dated_features),
                baseline_scene_date=oldest_dt,
                latest_scene_date=latest_dt[:10],
                latest_cloud_cover_pct=cloud_pct,
                platform=platform,
                scene_ids=[str(f.get("id") or "") for _, f in dated_features[-5:]],
            )
        except Exception as exc:
            logger.warning("Planetary Computer STAC query unavailable (%s).", exc)
            return Sentinel2Metadata(stac_status="unavailable", scene_count=0)

    def get_cached_status(self, parcel_code: str) -> SatelliteStatusResponse:
        """Check whether valid cached satellite PNGs + metadata already exist on disk."""
        clean_code = parcel_code.strip().upper()
        cache_dir = self._parcel_cache_dir(clean_code)
        before_path = cache_dir / "before.png"
        after_path = cache_dir / "after.png"
        meta_path = cache_dir / "metadata.json"

        if not (before_path.is_file() and after_path.is_file() and meta_path.is_file()):
            return SatelliteStatusResponse(parcel_code=clean_code, available=False)

        try:
            raw = json.loads(meta_path.read_text(encoding="utf-8"))
            raw["cached"] = True
            return SatelliteStatusResponse(
                parcel_code=clean_code,
                available=True,
                data=SatelliteFetchResponse.model_validate(raw),
            )
        except Exception:
            return SatelliteStatusResponse(parcel_code=clean_code, available=False)

    async def fetch_parcel_imagery(
        self,
        parcel_code: str,
        imagery_bounds: Mapping[str, float],
        before_release_id: Optional[str] = None,
        after_release_id: Optional[str] = None,
        force_refresh: bool = False,
    ) -> SatelliteFetchResponse:
        """Fetch (or return cached) historical Before/After Esri Wayback PNGs + Sentinel-2 metadata."""
        clean_code = parcel_code.strip().upper()
        vintages = await self.get_vintages()
        vintage_by_id = {v.release_id: v for v in vintages}

        chosen_after = (
            after_release_id.strip()
            if after_release_id and after_release_id.strip()
            else vintages[0].release_id
        )
        default_before = next(
            (v.release_id for v in vintages if v.date.startswith("2018-")),
            vintages[-1].release_id,
        )
        chosen_before = (
            before_release_id.strip()
            if before_release_id and before_release_id.strip()
            else default_before
        )

        cache_dir = self._parcel_cache_dir(clean_code)
        before_path = cache_dir / "before.png"
        after_path = cache_dir / "after.png"
        meta_path = cache_dir / "metadata.json"

        if not force_refresh and before_path.is_file() and after_path.is_file() and meta_path.is_file():
            try:
                cached_raw = json.loads(meta_path.read_text(encoding="utf-8"))
                if (
                    cached_raw.get("before_release_id") == chosen_before
                    and cached_raw.get("after_release_id") == chosen_after
                ):
                    cached_raw["cached"] = True
                    return SatelliteFetchResponse.model_validate(cached_raw)
            except Exception:
                pass

        grid = _compute_tile_grid(imagery_bounds)
        zoom_level = grid[0]

        async with httpx.AsyncClient(
            timeout=15.0, headers=_HTTP_HEADERS, follow_redirects=True
        ) as client:
            try:
                before_img, after_img, stac_meta = await asyncio.gather(
                    self._stitch_vintage_image(client, chosen_before, grid),
                    self._stitch_vintage_image(client, chosen_after, grid),
                    self._query_sentinel2_stac(client, imagery_bounds),
                )
            except httpx.HTTPError as exc:
                logger.error("Satellite tile fetch failed for %s: %s", clean_code, exc)
                raise HTTPException(
                    status_code=502,
                    detail=f"Failed to fetch satellite imagery tiles from Esri Wayback: {exc}",
                ) from exc

        cache_dir.mkdir(parents=True, exist_ok=True)
        before_img.save(before_path, format="PNG", optimize=True)
        after_img.save(after_path, format="PNG", optimize=True)

        img_w, img_h = after_img.size
        before_date = (
            vintage_by_id[chosen_before].date
            if chosen_before in vintage_by_id
            else f"release:{chosen_before}"
        )
        after_date = (
            vintage_by_id[chosen_after].date
            if chosen_after in vintage_by_id
            else f"release:{chosen_after}"
        )

        response = SatelliteFetchResponse(
            parcel_code=clean_code,
            source_provider="Esri World Imagery Wayback + Sentinel-2 L2A STAC",
            cached=False,
            before_image_url=f"/static/satellite_cache/{clean_code}/before.png",
            after_image_url=f"/static/satellite_cache/{clean_code}/after.png",
            before_release_id=chosen_before,
            after_release_id=chosen_after,
            before_date=before_date,
            after_date=after_date,
            zoom_level=zoom_level,
            image_width=img_w,
            image_height=img_h,
            sentinel2_metadata=stac_meta,
        )
        meta_path.write_text(
            json.dumps(response.model_dump(mode="json"), indent=2),
            encoding="utf-8",
        )
        return response
