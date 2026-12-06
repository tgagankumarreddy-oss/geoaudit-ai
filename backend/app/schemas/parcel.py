from __future__ import annotations

from typing import Any, Literal, Optional

from pydantic import BaseModel, Field, model_validator

AllowedZoneType = Literal[
    "lakebed_buffer",
    "forest_reserve",
    "floodplain_zone",
    "heritage_plot",
    "wetland_sanctuary",
    "custom_protected_zone",
]

AllowedRuleTemplate = Literal[
    "zero_tolerance_encroachment",
    "disaster_flood_relief",
    "heritage_buffer_clearance",
    "coastal_clean_zone",
]


class ParcelCreateRequest(BaseModel):
    """Request payload for creating a custom protected zone persisted in Neon PostGIS."""

    name: str = Field(..., min_length=2, max_length=120)
    jurisdiction: str = Field(..., min_length=2, max_length=120)
    zone_type: AllowedZoneType = "custom_protected_zone"
    scenario_label: str = Field("Custom Zone", min_length=2, max_length=60)
    description: Optional[str] = Field(None, max_length=500)
    parcel_code: Optional[str] = Field(None, max_length=20)
    geojson_polygon: dict[str, Any]
    rule_template: AllowedRuleTemplate = "zero_tolerance_encroachment"
    max_allowed_overlap_sq_m: float = Field(0.0, ge=0.0)

    @model_validator(mode="after")
    def validate_polygon_geometry(self) -> "ParcelCreateRequest":
        self.name = self.name.strip()
        self.jurisdiction = self.jurisdiction.strip()
        self.scenario_label = self.scenario_label.strip() or "Custom Zone"
        if not self.name or not self.jurisdiction:
            raise ValueError("name and jurisdiction must not be empty.")

        geom = self.geojson_polygon
        if geom.get("type") == "Feature" and isinstance(geom.get("geometry"), dict):
            geom = geom["geometry"]
            self.geojson_polygon = geom

        if geom.get("type") != "Polygon":
            raise ValueError("geojson_polygon must be a GeoJSON Polygon geometry.")

        coords = geom.get("coordinates")
        if not isinstance(coords, list) or len(coords) == 0:
            raise ValueError("Polygon geometry must contain at least one linear ring.")

        outer_ring = coords[0]
        if not isinstance(outer_ring, list) or len(outer_ring) < 4:
            raise ValueError(
                "Polygon outer ring must contain at least 4 [lon, lat] coordinates forming a closed ring."
            )

        normalized_ring: list[list[float]] = []
        for pt in outer_ring:
            if not isinstance(pt, (list, tuple)) or len(pt) < 2:
                raise ValueError("Each coordinate must be [lon, lat].")
            lon = float(pt[0])
            lat = float(pt[1])
            if not (-180.0 <= lon <= 180.0 and -90.0 <= lat <= 90.0):
                raise ValueError(
                    f"Coordinate [{lon}, {lat}] is outside valid WGS84 EPSG:4326 bounds."
                )
            normalized_ring.append([lon, lat])

        if normalized_ring[0] != normalized_ring[-1]:
            normalized_ring.append(normalized_ring[0])
        if len(normalized_ring) < 4:
            raise ValueError("Closed polygon ring must have at least 4 coordinates.")

        self.geojson_polygon = {
            "type": "Polygon",
            "coordinates": [normalized_ring],
        }
        return self


class ParcelDeleteResponse(BaseModel):
    """Confirmation payload after deleting a custom protected zone."""

    deleted: bool
    parcel_code: str
    message: str
