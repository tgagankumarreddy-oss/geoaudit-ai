from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import asyncpg

from app.core.config import get_settings
from app.db.generate_samples import generate_all_samples

MIGRATION_PATH = (
    Path(__file__).resolve().parents[3] / "db" / "migrations" / "001_init_postgis.sql"
)


def _ring_to_wkt(ring: list[tuple[float, float]]) -> str:
    """Convert a closed list of (lon, lat) tuples into a WKT Polygon string."""
    if ring[0] != ring[-1]:
        ring = [*ring, ring[0]]
    coords_str = ", ".join(f"{lon:.7f} {lat:.7f}" for lon, lat in ring)
    return f"POLYGON(({coords_str}))"


def _padded_bounds(
    ring: list[tuple[float, float]], pad_ratio: float = 0.25
) -> dict[str, float]:
    """Compute imagery_bounds padded around a polygon so outer buffer is visible."""
    lons = [pt[0] for pt in ring]
    lats = [pt[1] for pt in ring]
    min_lon, max_lon = min(lons), max(lons)
    min_lat, max_lat = min(lats), max(lats)
    pad_lon = (max_lon - min_lon) * pad_ratio
    pad_lat = (max_lat - min_lat) * pad_ratio
    return {
        "min_lon": round(min_lon - pad_lon, 7),
        "min_lat": round(min_lat - pad_lat, 7),
        "max_lon": round(max_lon + pad_lon, 7),
        "max_lat": round(max_lat + pad_lat, 7),
    }


def _build_parcels() -> list[dict[str, Any]]:
    """Build the 5 curated real-world Indian geospatial parcels."""
    # 1. LB-01: Hussain Sagar Lakebed Buffer (Hyderabad, Telangana)
    lb_ring = [
        (78.47300, 17.42320),
        (78.47480, 17.42325),
        (78.47495, 17.42415),
        (78.47475, 17.42490),
        (78.47315, 17.42485),
        (78.47290, 17.42405),
        (78.47300, 17.42320),
    ]
    lb_bounds = _padded_bounds(lb_ring, pad_ratio=0.25)

    # 2. RF-02: Nallamala Reserved Forest Corridor (Telangana / AP)
    rf_ring = [
        (78.87880, 16.04900),
        (78.88100, 16.04895),
        (78.88125, 16.05010),
        (78.88090, 16.05105),
        (78.87895, 16.05110),
        (78.87865, 16.05000),
        (78.87880, 16.04900),
    ]
    rf_bounds = _padded_bounds(rf_ring, pad_ratio=0.25)

    # 3. FP-03: Godavari Riverine Floodplain Zone (Rajahmundry, Andhra Pradesh)
    fp_ring = [
        (81.76390, 17.00410),
        (81.76600, 17.00405),
        (81.76615, 17.00515),
        (81.76595, 17.00600),
        (81.76405, 17.00605),
        (81.76380, 17.00505),
        (81.76390, 17.00410),
    ]
    fp_bounds = _padded_bounds(fp_ring, pad_ratio=0.25)

    # 4. MH-04: Charminar Municipal Heritage Buffer (Hyderabad, Telangana)
    # Constructed explicitly so the central heritage compound maps to
    # x in [0.18, 0.70] and y in [0.28, 0.80] inside imagery_bounds,
    # guaranteeing that [0.78, 0.05, 0.96, 0.24] is strictly outside boundary_geom.
    mh_bounds = {
        "min_lon": 78.4733000,
        "min_lat": 17.3603500,
        "max_lon": 78.4761000,
        "max_lat": 17.3628500,
    }
    mh_w = mh_bounds["max_lon"] - mh_bounds["min_lon"]
    mh_h = mh_bounds["max_lat"] - mh_bounds["min_lat"]

    def _mh_pt(x_norm: float, y_norm: float) -> tuple[float, float]:
        return (
            round(mh_bounds["min_lon"] + x_norm * mh_w, 7),
            round(mh_bounds["max_lat"] - y_norm * mh_h, 7),
        )

    mh_ring = [
        _mh_pt(0.18, 0.80),
        _mh_pt(0.70, 0.80),
        _mh_pt(0.70, 0.28),
        _mh_pt(0.18, 0.28),
        _mh_pt(0.18, 0.80),
    ]

    # 5. CW-05: Pulicat Coastal Wetland Sanctuary (Tirupati Coast, Andhra Pradesh)
    cw_ring = [
        (80.17400, 13.55910),
        (80.17595, 13.55915),
        (80.17610, 13.56010),
        (80.17585, 13.56090),
        (80.17410, 13.56085),
        (80.17390, 13.55995),
        (80.17400, 13.55910),
    ]
    cw_bounds = _padded_bounds(cw_ring, pad_ratio=0.25)

    return [
        {
            "parcel_code": "LB-01",
            "name": "Hussain Sagar Lakebed Buffer",
            "zone_type": "lakebed_buffer",
            "jurisdiction": "HMDA / Telangana Irrigation Dept",
            "description": (
                "Protected Full Tank Level (FTL) vegetated shoreline buffer along "
                "Hussain Sagar Lake prohibiting permanent structural encroachment."
            ),
            "scenario_label": "Illegal Construction",
            "wkt": _ring_to_wkt(lb_ring),
            "imagery_bounds": lb_bounds,
            "sample_before_url": "/static/samples/LB-01_before.png",
            "sample_after_url": "/static/samples/LB-01_after.png",
        },
        {
            "parcel_code": "RF-02",
            "name": "Nallamala Reserved Forest Corridor",
            "zone_type": "forest_reserve",
            "jurisdiction": "Telangana & AP Forest Dept",
            "description": (
                "Core ecological wildlife corridor under Forest Conservation Act "
                "protection monitored for unauthorized canopy clearing and logging."
            ),
            "scenario_label": "Forest Clearing",
            "wkt": _ring_to_wkt(rf_ring),
            "imagery_bounds": rf_bounds,
            "sample_before_url": "/static/samples/RF-02_before.png",
            "sample_after_url": "/static/samples/RF-02_after.png",
        },
        {
            "parcel_code": "FP-03",
            "name": "Godavari Riverine Floodplain Zone",
            "zone_type": "floodplain_zone",
            "jurisdiction": "APSDMA / Godavari Basin Authority",
            "description": (
                "Low-lying riverine settlement and alluvial plain adjacent to the "
                "Godavari channel designated for rapid flood-relief damage triage."
            ),
            "scenario_label": "Flood Damage",
            "wkt": _ring_to_wkt(fp_ring),
            "imagery_bounds": fp_bounds,
            "sample_before_url": "/static/samples/FP-03_before.png",
            "sample_after_url": "/static/samples/FP-03_after.png",
        },
        {
            "parcel_code": "MH-04",
            "name": "Charminar Municipal Heritage Buffer",
            "zone_type": "heritage_plot",
            "jurisdiction": "GHMC / Telangana Heritage Dept",
            "description": (
                "Restricted inner heritage compound surrounded by commercial city "
                "blocks; validates spatial precision when construction occurs outside."
            ),
            "scenario_label": "Boundary Edge Test",
            "wkt": _ring_to_wkt(mh_ring),
            "imagery_bounds": mh_bounds,
            "sample_before_url": "/static/samples/MH-04_before.png",
            "sample_after_url": "/static/samples/MH-04_after.png",
        },
        {
            "parcel_code": "CW-05",
            "name": "Pulicat Coastal Wetland Sanctuary",
            "zone_type": "wetland_sanctuary",
            "jurisdiction": "AP Coastal Zone Management Authority",
            "description": (
                "Protected brackish lagoon mangrove habitat serving as an intact "
                "baseline control parcel to verify zero false-positive violations."
            ),
            "scenario_label": "Clean Control",
            "wkt": _ring_to_wkt(cw_ring),
            "imagery_bounds": cw_bounds,
            "sample_before_url": "/static/samples/CW-05_before.png",
            "sample_after_url": "/static/samples/CW-05_after.png",
        },
    ]


def _build_zoning_rules() -> list[dict[str, Any]]:
    """Build the 5 statutory zoning and disaster-relief compliance rules."""
    return [
        {
            "rule_code": "WALTA-LB-104",
            "zone_type": "lakebed_buffer",
            "rule_category": "enforcement",
            "title": "WALTA Lakebed & Full Tank Level (FTL) Encroachment Prohibition",
            "regulation_text": (
                "Under the Telangana Water, Land and Trees Act (WALTA) Section 23 "
                "and HMDA Lake Protection guidelines, zero permanent construction, "
                "earth-filling, or concrete foundation activity is permitted inside "
                "notified FTL lakebed buffer zones."
            ),
            "max_allowed_overlap_sq_m": 0.0,
            "authority_name": "Hyderabad Metropolitan Development Authority (HMDA) Lake Protection Cell",
            "recommended_actions": [
                "Issue immediate Stop-Work & Show-Cause Notice under WALTA Sec. 23.",
                "Dispatch municipal survey team with DGPS rover for peg demarcation.",
                "Initiate demolition and FTL restoration order if unpermitted after 7 days.",
            ],
        },
        {
            "rule_code": "FCA-RF-208",
            "zone_type": "forest_reserve",
            "rule_category": "enforcement",
            "title": "Forest (Conservation) Act Section 2 Non-Forestry Clearing Ban",
            "regulation_text": (
                "Pursuant to Section 2 of the Forest (Conservation) Act, 1980, any "
                "tree felling, timber extraction, or clearing of notified reserved "
                "forest land without prior Central Government approval is a cognizable "
                "statutory violation."
            ),
            "max_allowed_overlap_sq_m": 0.0,
            "authority_name": "Divisional Forest Officer (DFO) — Nallamala Circle",
            "recommended_actions": [
                "Register Preliminary Offence Report (POR) and seal access trails.",
                "Deploy beat forest patrol to seize felled timber and excavation gear.",
                "Compute compensatory afforestation penalty based on PostGIS overlap area.",
            ],
        },
        {
            "rule_code": "NDMA-FP-305",
            "zone_type": "floodplain_zone",
            "rule_category": "disaster_relief",
            "title": "NDMA Riverine Floodplain Inundation & Emergency Relief Trigger",
            "regulation_text": (
                "Under the National Disaster Management Act (NDMA) Section 22 & State "
                "SDRF norms, verified satellite inundation and structural roof damage "
                "within notified riverine floodplains automatically triggers rapid "
                "humanitarian relief and damage compensation assessment."
            ),
            "max_allowed_overlap_sq_m": 0.0,
            "authority_name": "Andhra Pradesh State Disaster Management Authority (APSDMA)",
            "recommended_actions": [
                "Activate SDRF rapid evacuation & emergency shelter dispatch for affected blocks.",
                "Release immediate ex-gratia relief tranche mapped to inundated footprint.",
                "Schedule structural safety inspection prior to resident re-entry.",
            ],
        },
        {
            "rule_code": "HMDA-MH-412",
            "zone_type": "heritage_plot",
            "rule_category": "enforcement",
            "title": "Municipal Heritage Precinct Core Buffer Construction Restriction",
            "regulation_text": (
                "Under GHMC & Telangana Heritage (Protection, Preservation, Conservation "
                "and Maintenance) Regulations, no unauthorized excavation or commercial "
                "superstructure may intersect the protected inner heritage compound."
            ),
            "max_allowed_overlap_sq_m": 0.0,
            "authority_name": "GHMC Heritage Conservation Committee",
            "recommended_actions": [
                "Verify PostGIS overlap against inner compound boundary before enforcement.",
                "If strictly outside restricted polygon, log cleared status with no encroachment.",
                "If intersecting core plot, serve immediate heritage preservation stop-order.",
            ],
        },
        {
            "rule_code": "CRZ-CW-501",
            "zone_type": "wetland_sanctuary",
            "rule_category": "enforcement",
            "title": "CRZ-IA Intertidal Mangrove & Coastal Wetland Sanctuary Protection",
            "regulation_text": (
                "Under the Coastal Regulation Zone (CRZ) Notification CRZ-IA, mangrove "
                "ecosystems, mudflats, and coastal wetland sanctuaries are strictly "
                "no-development zones requiring continuous satellite baseline auditing."
            ),
            "max_allowed_overlap_sq_m": 0.0,
            "authority_name": "Andhra Pradesh Coastal Zone Management Authority (APCZMA)",
            "recommended_actions": [
                "Archive baseline verification record with zero anomaly detected.",
                "Maintain routine 30-day multi-temporal satellite monitoring cadence.",
            ],
        },
    ]


async def run_seed() -> None:
    """Execute PostGIS migration, generate sample imagery, and upsert parcels & rules."""
    settings = get_settings()
    dsn = settings.DATABASE_URL.strip()
    if not dsn:
        raise RuntimeError("DATABASE_URL is not configured in environment/.env.")

    if not MIGRATION_PATH.exists():
        raise FileNotFoundError(f"Migration file not found: {MIGRATION_PATH}")

    migration_sql = MIGRATION_PATH.read_text(encoding="utf-8")
    sample_paths = generate_all_samples()
    print(f"Generated {len(sample_paths)} aerial PNG files in {sample_paths[0].parent}")

    conn = await asyncpg.connect(dsn=dsn, timeout=20.0)
    try:
        # 1. Execute idempotent SQL migration
        await conn.execute(migration_sql)
        postgis_ver = await conn.fetchval("SELECT PostGIS_Version();")
        print(f"PostGIS active: {postgis_ver}")

        # 2. Upsert 5 parcels
        parcels = _build_parcels()
        for parcel in parcels:
            await conn.execute(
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
                    $1, $2, $3, $4, $5, $6,
                    ST_GeomFromText($7, 4326),
                    $8::jsonb,
                    $9, $10
                )
                ON CONFLICT (parcel_code) DO UPDATE SET
                    name = EXCLUDED.name,
                    zone_type = EXCLUDED.zone_type,
                    jurisdiction = EXCLUDED.jurisdiction,
                    description = EXCLUDED.description,
                    scenario_label = EXCLUDED.scenario_label,
                    boundary_geom = EXCLUDED.boundary_geom,
                    imagery_bounds = EXCLUDED.imagery_bounds,
                    sample_before_url = EXCLUDED.sample_before_url,
                    sample_after_url = EXCLUDED.sample_after_url;
                """,
                parcel["parcel_code"],
                parcel["name"],
                parcel["zone_type"],
                parcel["jurisdiction"],
                parcel["description"],
                parcel["scenario_label"],
                parcel["wkt"],
                json.dumps(parcel["imagery_bounds"]),
                parcel["sample_before_url"],
                parcel["sample_after_url"],
            )

        # 3. Critical geometric verification for MH-04 outside-boundary test box
        mh_row = await conn.fetchrow(
            """
            SELECT imagery_bounds
            FROM parcels
            WHERE parcel_code = 'MH-04';
            """
        )
        assert mh_row is not None, "MH-04 parcel missing after upsert"
        mh_b = json.loads(mh_row["imagery_bounds"])
        min_lon = float(mh_b["min_lon"])
        max_lon = float(mh_b["max_lon"])
        min_lat = float(mh_b["min_lat"])
        max_lat = float(mh_b["max_lat"])

        # Project normalized [0.78, 0.05, 0.96, 0.24] into WGS84
        box_min_lon = min_lon + 0.78 * (max_lon - min_lon)
        box_max_lon = min_lon + 0.96 * (max_lon - min_lon)
        box_max_lat = max_lat - 0.05 * (max_lat - min_lat)
        box_min_lat = max_lat - 0.24 * (max_lat - min_lat)

        mh_check = await conn.fetchrow(
            """
            WITH test_box AS (
                SELECT ST_MakeEnvelope($1, $2, $3, $4, 4326) AS geom
            )
            SELECT
                ST_Intersects(p.boundary_geom, tb.geom) AS intersects,
                ROUND(
                    COALESCE(
                        ST_Area(ST_Intersection(p.boundary_geom, tb.geom)::geography),
                        0.0
                    )::numeric,
                    2
                )::double precision AS overlap_sq_m
            FROM parcels p, test_box tb
            WHERE p.parcel_code = 'MH-04';
            """,
            box_min_lon,
            box_min_lat,
            box_max_lon,
            box_max_lat,
        )
        assert mh_check is not None
        if mh_check["intersects"] or mh_check["overlap_sq_m"] != 0.0:
            raise AssertionError(
                f"MH-04 outside-boundary check failed: intersects={mh_check['intersects']}, "
                f"overlap_sq_m={mh_check['overlap_sq_m']}"
            )
        print(
            f"MH-04 outside-boundary PostGIS check: intersects={mh_check['intersects']}, "
            f"overlap_sq_m={mh_check['overlap_sq_m']}"
        )

        # 4. Upsert 5 zoning_rules
        rules = _build_zoning_rules()
        for rule in rules:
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
                ON CONFLICT (rule_code) DO UPDATE SET
                    zone_type = EXCLUDED.zone_type,
                    rule_category = EXCLUDED.rule_category,
                    title = EXCLUDED.title,
                    regulation_text = EXCLUDED.regulation_text,
                    max_allowed_overlap_sq_m = EXCLUDED.max_allowed_overlap_sq_m,
                    authority_name = EXCLUDED.authority_name,
                    recommended_actions = EXCLUDED.recommended_actions;
                """,
                rule["rule_code"],
                rule["zone_type"],
                rule["rule_category"],
                rule["title"],
                rule["regulation_text"],
                rule["max_allowed_overlap_sq_m"],
                rule["authority_name"],
                json.dumps(rule["recommended_actions"]),
            )

        # 4b. Widen constraints & ensure 3 global preset zones
        from app.db.seed_global_presets import ensure_parcels_constraints_and_global_presets

        await ensure_parcels_constraints_and_global_presets(conn)

        # 5. Summary printout
        seeded_rows = await conn.fetch(
            """
            SELECT
                parcel_code,
                name,
                scenario_label,
                ROUND(ST_Area(boundary_geom::geography)::numeric, 2)::double precision AS area_sq_m
            FROM parcels
            ORDER BY parcel_code;
            """
        )
        rule_count = await conn.fetchval("SELECT COUNT(*) FROM zoning_rules;")
        index_rows = await conn.fetch(
            """
            SELECT indexname
            FROM pg_indexes
            WHERE schemaname = 'public'
              AND tablename IN ('parcels', 'audit_logs')
            ORDER BY indexname;
            """
        )

        print(f"Seeded {len(seeded_rows)} parcels and {rule_count} zoning rules:")
        for row in seeded_rows:
            print(
                f"  - {row['parcel_code']}: {row['name']} "
                f"[{row['scenario_label']}] -> {row['area_sq_m']} sq m"
            )
        print("Indexes:", [r["indexname"] for r in index_rows])
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(run_seed())
