from __future__ import annotations

import json
import logging
from typing import Any

import asyncpg

from app.db.seed import _padded_bounds, _ring_to_wkt

logger = logging.getLogger(__name__)


def _build_global_presets() -> list[dict[str, Any]]:
    """Define 3 real-world global protected zones across South America & Europe."""
    # AM-06: Amazon Tapajos Forest Basin (Para, Brazil)
    am_ring = [
        (-55.15850, -3.10650),
        (-55.15580, -3.10645),
        (-55.15560, -3.10450),
        (-55.15830, -3.10455),
        (-55.15850, -3.10650),
    ]

    # NL-07: Rhine-Meuse Floodplain Polder (Dordrecht / Biesbosch, Netherlands)
    nl_ring = [
        (4.80980, 51.76690),
        (4.81260, 51.76695),
        (4.81280, 51.76865),
        (4.80995, 51.76860),
        (4.80980, 51.76690),
    ]

    # GB-08: London Metropolitan Green Belt (Lee Valley / Waltham Abbey, UK)
    gb_ring = [
        (-0.01720, 51.67380),
        (-0.01430, 51.67385),
        (-0.01415, 51.67555),
        (-0.01705, 51.67550),
        (-0.01720, 51.67380),
    ]

    return [
        {
            "parcel_code": "AM-06",
            "name": "Amazon Tapajos Forest Basin",
            "zone_type": "forest_reserve",
            "jurisdiction": "Brazil / IBAMA",
            "description": (
                "Protected primary Amazonian rainforest conservation block along the "
                "Tapajos basin monitored for unauthorized logging roads and clearing."
            ),
            "scenario_label": "Global Deforestation",
            "wkt": _ring_to_wkt(am_ring),
            "imagery_bounds": _padded_bounds(am_ring, pad_ratio=0.25),
            "sample_before_url": "",
            "sample_after_url": "",
        },
        {
            "parcel_code": "NL-07",
            "name": "Rhine-Meuse Floodplain Polder",
            "zone_type": "floodplain_zone",
            "jurisdiction": "Netherlands / Rijkswaterstaat",
            "description": (
                "Managed riverine retention polder along the Rhine-Meuse estuary "
                "monitored for flood inundation triage and embankment integrity."
            ),
            "scenario_label": "Global Floodplain",
            "wkt": _ring_to_wkt(nl_ring),
            "imagery_bounds": _padded_bounds(nl_ring, pad_ratio=0.25),
            "sample_before_url": "",
            "sample_after_url": "",
        },
        {
            "parcel_code": "GB-08",
            "name": "London Metropolitan Green Belt",
            "zone_type": "wetland_sanctuary",
            "jurisdiction": "UK / Greater London Authority",
            "description": (
                "Statutory Green Belt peri-urban wetland and open-countryside buffer "
                "protecting greater London against unpermitted urban sprawl."
            ),
            "scenario_label": "Global Greenbelt",
            "wkt": _ring_to_wkt(gb_ring),
            "imagery_bounds": _padded_bounds(gb_ring, pad_ratio=0.25),
            "sample_before_url": "",
            "sample_after_url": "",
        },
    ]


async def ensure_parcels_constraints_and_global_presets(
    conn: asyncpg.Connection,
) -> list[str]:
    """Widen legacy parcel CHECK constraints idempotently and seed 3 global preset zones."""
    await conn.execute(
        """
        DO $$
        DECLARE
            c_name text;
        BEGIN
            FOR c_name IN
                SELECT con.conname
                FROM pg_constraint con
                JOIN pg_class rel ON rel.oid = con.conrelid
                WHERE rel.relname = 'parcels'
                  AND con.contype = 'c'
            LOOP
                EXECUTE format('ALTER TABLE parcels DROP CONSTRAINT IF EXISTS %I;', c_name);
            END LOOP;
        END $$;
        """
    )
    await conn.execute(
        """
        ALTER TABLE parcels
            ADD CONSTRAINT parcels_zone_type_check CHECK (
                zone_type IN (
                    'lakebed_buffer',
                    'forest_reserve',
                    'floodplain_zone',
                    'heritage_plot',
                    'wetland_sanctuary',
                    'custom_protected_zone'
                )
            );
        """
    )

    inserted_codes: list[str] = []
    for preset in _build_global_presets():
        row = await conn.fetchrow(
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
                $9,
                $10
            )
            ON CONFLICT (parcel_code) DO NOTHING
            RETURNING parcel_code;
            """,
            preset["parcel_code"],
            preset["name"],
            preset["zone_type"],
            preset["jurisdiction"],
            preset["description"],
            preset["scenario_label"],
            preset["wkt"],
            json.dumps(preset["imagery_bounds"]),
            preset["sample_before_url"],
            preset["sample_after_url"],
        )
        if row is not None:
            inserted_codes.append(str(row["parcel_code"]))

    if inserted_codes:
        logger.info("Seeded global preset zones: %s", inserted_codes)
    return inserted_codes
