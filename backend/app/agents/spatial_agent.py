from __future__ import annotations

import json
import time
from typing import Any, Mapping, Optional

import asyncpg

from app.schemas.audit import (
    DetectedAnomaly,
    NormalizedBBox,
    PerDetectionSpatialMetric,
    ProjectedEnvelope,
    SpatialAnalysisResponse,
    SpatialVerificationResult,
    SpatialVerificationStatus,
)


def _parse_json_field(value: Any) -> Any:
    """Decode JSON/JSONB strings returned by asyncpg when needed."""
    if isinstance(value, str):
        return json.loads(value)
    return value


def project_bbox_to_wgs84(
    bbox: NormalizedBBox, imagery_bounds: Mapping[str, float]
) -> ProjectedEnvelope:
    """Project normalized [0.0, 1.0] image coordinates into a WGS84 EPSG:4326 envelope."""
    min_bound_lon = float(imagery_bounds["min_lon"])
    max_bound_lon = float(imagery_bounds["max_lon"])
    min_bound_lat = float(imagery_bounds["min_lat"])
    max_bound_lat = float(imagery_bounds["max_lat"])

    lon_span = max_bound_lon - min_bound_lon
    lat_span = max_bound_lat - min_bound_lat
    if lon_span <= 0.0 or lat_span <= 0.0:
        raise ValueError("Invalid imagery_bounds: spans must be strictly positive")

    min_lon = min_bound_lon + bbox.x_min * lon_span
    max_lon = min_bound_lon + bbox.x_max * lon_span
    # Image Y runs top (0.0 -> max_lat) to bottom (1.0 -> min_lat).
    max_lat = max_bound_lat - bbox.y_min * lat_span
    min_lat = max_bound_lat - bbox.y_max * lat_span

    return ProjectedEnvelope(
        min_lon=min_lon,
        min_lat=min_lat,
        max_lon=max_lon,
        max_lat=max_lat,
    )


def _filter_valid_detections(
    detections: Optional[list[DetectedAnomaly]],
) -> list[DetectedAnomaly]:
    """Keep only valid anomalies with positive width and height in [0.0, 1.0]."""
    if not detections:
        return []
    valid: list[DetectedAnomaly] = []
    for det in detections:
        ymin, xmin, ymax, xmax = det.normalized_bbox
        if 0.0 <= ymin < ymax <= 1.0 and 0.0 <= xmin < xmax <= 1.0:
            valid.append(det)
    return valid


def _detection_to_bbox(det: DetectedAnomaly) -> NormalizedBBox:
    """Convert [ymin, xmin, ymax, xmax] detection box into NormalizedBBox."""
    ymin, xmin, ymax, xmax = det.normalized_bbox
    return NormalizedBBox(x_min=xmin, y_min=ymin, x_max=xmax, y_max=ymax)


class PostGISSpatialVerifierAgent:
    """Agent 2: Deterministic WGS84 geodesic spatial verification via Neon PostGIS."""

    async def verify(
        self,
        conn: asyncpg.Connection,
        parcel_row: Mapping[str, Any],
        change_detected: bool,
        normalized_bbox: Optional[NormalizedBBox],
        detections: Optional[list[DetectedAnomaly]] = None,
    ) -> SpatialAnalysisResponse:
        """Execute deterministic PostGIS intersection, geodesic area, and distance checks."""
        t_start = time.perf_counter()

        parcel_id = str(parcel_row["id"])
        parcel_code = str(parcel_row["parcel_code"])
        zone_type = str(parcel_row["zone_type"])

        pgis_ver_raw = await conn.fetchval(
            "SELECT SPLIT_PART(PostGIS_Version(), ' ', 1);"
        )
        pgis_ver = str(pgis_ver_raw).strip() if pgis_ver_raw else "3.6"
        engine_label = f"Neon PostGIS {pgis_ver} (WGS84 Geodesic)"

        allowed_row = await conn.fetchval(
            """
            SELECT MIN(max_allowed_overlap_sq_m)
            FROM zoning_rules
            WHERE zone_type = $1;
            """,
            zone_type,
        )
        max_allowed = float(allowed_row) if allowed_row is not None else 0.0

        valid_detections = _filter_valid_detections(detections)

        # Clean Control Short-Circuit
        if not change_detected or (normalized_bbox is None and not valid_detections):
            parcel_area = await conn.fetchval(
                """
                SELECT ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision
                FROM parcels
                WHERE id = $1;
                """,
                parcel_row["id"],
            )
            parcel_area_sq_m = float(parcel_area or 0.0)
            latency_ms = int((time.perf_counter() - t_start) * 1000)

            return SpatialAnalysisResponse(
                parcel_id=parcel_id,
                parcel_code=parcel_code,
                engine=engine_label,
                latency_ms=latency_ms,
                result=SpatialVerificationResult(
                    verification_status="no_change_to_verify",
                    intersects_restricted_zone=False,
                    overlap_sq_meters=0.0,
                    detected_area_sq_meters=0.0,
                    parcel_area_sq_meters=parcel_area_sq_m,
                    overlap_percentage_of_parcel=0.0,
                    overlap_percentage_of_detected=0.0,
                    distance_to_boundary_meters=0.0,
                    max_allowed_overlap_sq_m=max_allowed,
                    projected_envelope=None,
                    detected_geojson=None,
                    intersection_geojson=None,
                    sql_operations=["ST_Area(::geography)"],
                    spatial_summary=(
                        f"No physical land-use change detected for parcel {parcel_code} "
                        f"({parcel_area_sq_m:.2f} m²); PostGIS intersection skipped."
                    ),
                    detection_count=0,
                    used_st_union=False,
                    per_detection_metrics=[],
                    detected_features_geojson=None,
                ),
            )

        imagery_bounds_raw = _parse_json_field(parcel_row["imagery_bounds"])
        imagery_bounds = {k: float(v) for k, v in imagery_bounds_raw.items()}

        used_st_union = len(valid_detections) >= 2
        per_detection_metrics: list[PerDetectionSpatialMetric] = []
        detected_features_geojson: Optional[dict[str, Any]] = None

        if used_st_union:
            projected_list = [
                (det.label, project_bbox_to_wgs84(_detection_to_bbox(det), imagery_bounds))
                for det in valid_detections
            ]
            min_lons = [env.min_lon for _, env in projected_list]
            min_lats = [env.min_lat for _, env in projected_list]
            max_lons = [env.max_lon for _, env in projected_list]
            max_lats = [env.max_lat for _, env in projected_list]
            labels = [lbl for lbl, _ in projected_list]

            envelope = ProjectedEnvelope(
                min_lon=min(min_lons),
                min_lat=min(min_lats),
                max_lon=max(max_lons),
                max_lat=max(max_lats),
            )

            spatial_row = await conn.fetchrow(
                """
                WITH input_boxes AS (
                    SELECT
                        ord,
                        label,
                        ST_MakeEnvelope(min_lon, min_lat, max_lon, max_lat, 4326) AS box_geom
                    FROM UNNEST(
                        $1::double precision[],
                        $2::double precision[],
                        $3::double precision[],
                        $4::double precision[],
                        $5::text[]
                    ) WITH ORDINALITY AS t(min_lon, min_lat, max_lon, max_lat, label, ord)
                ),
                parcel AS (
                    SELECT boundary_geom FROM parcels WHERE id = $6
                ),
                per_feature AS (
                    SELECT
                        ib.ord,
                        ib.label,
                        ROUND(ST_Area(ib.box_geom::geography)::numeric, 2)::double precision AS feat_area_sq_m,
                        ST_Intersects(p.boundary_geom, ib.box_geom) AS feat_intersects,
                        COALESCE(
                            ROUND(
                                ST_Area(
                                    CASE
                                        WHEN ST_Intersects(p.boundary_geom, ib.box_geom)
                                        THEN ST_Intersection(p.boundary_geom, ib.box_geom)::geography
                                        ELSE NULL
                                    END
                                )::numeric,
                                2
                            ),
                            0.0
                        )::double precision AS feat_overlap_sq_m,
                        ST_AsGeoJSON(ib.box_geom)::json AS feat_geojson
                    FROM input_boxes ib
                    CROSS JOIN parcel p
                ),
                merged AS (
                    SELECT
                        p.boundary_geom,
                        ST_Union(ARRAY(SELECT box_geom FROM input_boxes ORDER BY ord)) AS union_geom
                    FROM parcel p
                ),
                calc AS (
                    SELECT
                        boundary_geom,
                        union_geom,
                        ST_Intersects(boundary_geom, union_geom) AS intersects_zone,
                        CASE
                            WHEN ST_Intersects(boundary_geom, union_geom)
                            THEN ST_Intersection(boundary_geom, union_geom)
                            ELSE NULL
                        END AS intersection_geom
                    FROM merged
                )
                SELECT
                    intersects_zone,
                    COALESCE(
                        ROUND(ST_Area(intersection_geom::geography)::numeric, 2),
                        0.0
                    )::double precision AS overlap_sq_meters,
                    ROUND(ST_Area(union_geom::geography)::numeric, 2)::double precision AS detected_area_sq_meters,
                    ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS parcel_area_sq_meters,
                    CASE
                        WHEN intersects_zone THEN 0.0
                        ELSE ROUND(
                            ST_Distance(boundary_geom::geography, union_geom::geography)::numeric,
                            2
                        )::double precision
                    END AS distance_to_boundary_meters,
                    ST_AsGeoJSON(union_geom)::json AS detected_geojson,
                    CASE
                        WHEN intersection_geom IS NOT NULL AND NOT ST_IsEmpty(intersection_geom)
                        THEN ST_AsGeoJSON(intersection_geom)::json
                        ELSE NULL
                    END AS intersection_geojson,
                    (
                        SELECT json_agg(
                            json_build_object(
                                'ord', pf.ord,
                                'label', pf.label,
                                'detected_area_sq_meters', pf.feat_area_sq_m,
                                'overlap_sq_meters', pf.feat_overlap_sq_m,
                                'intersects_restricted_zone', (pf.feat_intersects AND pf.feat_overlap_sq_m > 0.0),
                                'geometry', pf.feat_geojson
                            )
                            ORDER BY pf.ord
                        )
                        FROM per_feature pf
                    ) AS features_json
                FROM calc;
                """,
                min_lons,
                min_lats,
                max_lons,
                max_lats,
                labels,
                parcel_row["id"],
            )
            detection_count = len(valid_detections)
            sql_ops = [
                "ST_MakeEnvelope",
                "ST_Union",
                "ST_Intersects",
                "ST_Intersection",
                "ST_Area(::geography)",
                "ST_Distance(::geography)",
            ]
        else:
            single_bbox = (
                _detection_to_bbox(valid_detections[0])
                if len(valid_detections) == 1
                else normalized_bbox
            )
            assert single_bbox is not None
            envelope = project_bbox_to_wgs84(single_bbox, imagery_bounds)
            detection_count = 1
            sql_ops = [
                "ST_MakeEnvelope",
                "ST_Intersects",
                "ST_Intersection",
                "ST_Area(::geography)",
                "ST_Distance(::geography)",
            ]

            spatial_row = await conn.fetchrow(
                """
                WITH detected AS (
                    SELECT ST_MakeEnvelope($1, $2, $3, $4, 4326) AS detected_geom
                ),
                calc AS (
                    SELECT
                        p.boundary_geom,
                        d.detected_geom,
                        ST_Intersects(p.boundary_geom, d.detected_geom) AS intersects_zone,
                        CASE
                            WHEN ST_Intersects(p.boundary_geom, d.detected_geom)
                            THEN ST_Intersection(p.boundary_geom, d.detected_geom)
                            ELSE NULL
                        END AS intersection_geom
                    FROM parcels p
                    CROSS JOIN detected d
                    WHERE p.id = $5
                )
                SELECT
                    intersects_zone,
                    COALESCE(
                        ROUND(ST_Area(intersection_geom::geography)::numeric, 2),
                        0.0
                    )::double precision AS overlap_sq_meters,
                    ROUND(ST_Area(detected_geom::geography)::numeric, 2)::double precision AS detected_area_sq_meters,
                    ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS parcel_area_sq_meters,
                    CASE
                        WHEN intersects_zone THEN 0.0
                        ELSE ROUND(
                            ST_Distance(boundary_geom::geography, detected_geom::geography)::numeric,
                            2
                        )::double precision
                    END AS distance_to_boundary_meters,
                    ST_AsGeoJSON(detected_geom)::json AS detected_geojson,
                    CASE
                        WHEN intersection_geom IS NOT NULL AND NOT ST_IsEmpty(intersection_geom)
                        THEN ST_AsGeoJSON(intersection_geom)::json
                        ELSE NULL
                    END AS intersection_geojson
                FROM calc;
                """,
                envelope.min_lon,
                envelope.min_lat,
                envelope.max_lon,
                envelope.max_lat,
                parcel_row["id"],
            )

        if spatial_row is None:
            raise ValueError(f"Parcel {parcel_code} not found during spatial query.")

        intersects_zone = bool(spatial_row["intersects_zone"])
        overlap_sq_m = round(float(spatial_row["overlap_sq_meters"] or 0.0), 2)
        detected_area_sq_m = round(float(spatial_row["detected_area_sq_meters"] or 0.0), 2)
        parcel_area_sq_m = round(float(spatial_row["parcel_area_sq_meters"] or 0.0), 2)
        distance_m = round(float(spatial_row["distance_to_boundary_meters"] or 0.0), 2)

        detected_geojson = _parse_json_field(spatial_row["detected_geojson"])
        intersection_geojson = (
            _parse_json_field(spatial_row["intersection_geojson"])
            if spatial_row["intersection_geojson"] is not None
            else None
        )

        if used_st_union:
            raw_features = _parse_json_field(spatial_row["features_json"]) or []
            geojson_features: list[dict[str, Any]] = []
            for idx, feat in enumerate(raw_features):
                feat_area = round(float(feat.get("detected_area_sq_meters") or 0.0), 2)
                feat_overlap = round(float(feat.get("overlap_sq_meters") or 0.0), 2)
                feat_intersects = bool(feat.get("intersects_restricted_zone")) and feat_overlap > 0.0
                feat_label = str(feat.get("label") or f"Feature {idx + 1}")
                per_detection_metrics.append(
                    PerDetectionSpatialMetric(
                        label=feat_label,
                        detected_area_sq_meters=feat_area,
                        overlap_sq_meters=feat_overlap,
                        intersects_restricted_zone=feat_intersects,
                    )
                )
                geojson_features.append(
                    {
                        "type": "Feature",
                        "geometry": feat.get("geometry"),
                        "properties": {
                            "index": idx + 1,
                            "label": feat_label,
                            "detected_area_sq_meters": feat_area,
                            "overlap_sq_meters": feat_overlap,
                            "intersects_restricted_zone": feat_intersects,
                        },
                    }
                )
            detected_features_geojson = {
                "type": "FeatureCollection",
                "features": geojson_features,
            }
        elif len(valid_detections) == 1:
            single_label = valid_detections[0].label
            single_intersects = intersects_zone and overlap_sq_m > 0.0
            per_detection_metrics = [
                PerDetectionSpatialMetric(
                    label=single_label,
                    detected_area_sq_meters=detected_area_sq_m,
                    overlap_sq_meters=overlap_sq_m,
                    intersects_restricted_zone=single_intersects,
                )
            ]
            detected_features_geojson = {
                "type": "FeatureCollection",
                "features": [
                    {
                        "type": "Feature",
                        "geometry": detected_geojson,
                        "properties": {
                            "index": 1,
                            "label": single_label,
                            "detected_area_sq_meters": detected_area_sq_m,
                            "overlap_sq_meters": overlap_sq_m,
                            "intersects_restricted_zone": single_intersects,
                        },
                    }
                ],
            }

        if not intersects_zone or overlap_sq_m == 0.0:
            verification_status: SpatialVerificationStatus = "outside_restricted_boundary"
            intersects_zone = False
            overlap_sq_m = 0.0
            intersection_geojson = None
        elif overlap_sq_m <= max_allowed:
            verification_status = "within_tolerance"
        else:
            verification_status = "verified_encroachment"

        overlap_pct_parcel = (
            round(min(100.0, max(0.0, (overlap_sq_m / parcel_area_sq_m) * 100.0)), 2)
            if parcel_area_sq_m > 0.0
            else 0.0
        )
        overlap_pct_detected = (
            round(min(100.0, max(0.0, (overlap_sq_m / detected_area_sq_m) * 100.0)), 2)
            if detected_area_sq_m > 0.0
            else 0.0
        )

        if verification_status == "verified_encroachment":
            summary = (
                f"Verified encroachment inside {parcel_code}: {overlap_sq_m:.2f} m² overlap "
                f"({overlap_pct_parcel:.2f}% of restricted parcel, {overlap_pct_detected:.2f}% "
                f"of detected {detected_area_sq_m:.2f} m² footprint; exceeds {max_allowed:.2f} m² limit)."
            )
        elif verification_status == "within_tolerance":
            summary = (
                f"Intersection on {parcel_code} measures {overlap_sq_m:.2f} m², within the "
                f"{max_allowed:.2f} m² permitted threshold."
            )
        else:
            summary = (
                f"Outside restricted boundary for {parcel_code}: projected {detected_area_sq_m:.2f} m² "
                f"footprint has 0.00 m² overlap and lies {distance_m:.2f} m outside the protected zone."
            )

        latency_ms = int((time.perf_counter() - t_start) * 1000)

        return SpatialAnalysisResponse(
            parcel_id=parcel_id,
            parcel_code=parcel_code,
            engine=engine_label,
            latency_ms=latency_ms,
            result=SpatialVerificationResult(
                verification_status=verification_status,
                intersects_restricted_zone=intersects_zone,
                overlap_sq_meters=overlap_sq_m,
                detected_area_sq_meters=detected_area_sq_m,
                parcel_area_sq_meters=parcel_area_sq_m,
                overlap_percentage_of_parcel=overlap_pct_parcel,
                overlap_percentage_of_detected=overlap_pct_detected,
                distance_to_boundary_meters=distance_m,
                max_allowed_overlap_sq_m=max_allowed,
                projected_envelope=envelope,
                detected_geojson=detected_geojson,
                intersection_geojson=intersection_geojson,
                sql_operations=sql_ops,
                spatial_summary=summary,
                detection_count=detection_count,
                used_st_union=used_st_union,
                per_detection_metrics=per_detection_metrics,
                detected_features_geojson=detected_features_geojson,
            ),
        )
