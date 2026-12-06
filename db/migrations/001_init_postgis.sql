-- GeoAudit AI Phase 2: PostGIS Schema, Spatial GiST Indexes, and Audit Ledger
-- Idempotent migration safe for repeated execution.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS parcels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parcel_code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    zone_type TEXT NOT NULL CHECK (
        zone_type IN (
            'lakebed_buffer',
            'forest_reserve',
            'floodplain_zone',
            'heritage_plot',
            'wetland_sanctuary',
            'custom_protected_zone'
        )
    ),
    jurisdiction TEXT NOT NULL,
    description TEXT NOT NULL,
    scenario_label TEXT NOT NULL,
    boundary_geom GEOMETRY(Polygon, 4326) NOT NULL,
    imagery_bounds JSONB NOT NULL,
    sample_before_url TEXT NOT NULL,
    sample_after_url TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_parcels_boundary_geom
    ON parcels USING GIST (boundary_geom);

CREATE TABLE IF NOT EXISTS zoning_rules (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule_code TEXT UNIQUE NOT NULL,
    zone_type TEXT NOT NULL,
    rule_category TEXT NOT NULL CHECK (
        rule_category IN ('enforcement', 'disaster_relief')
    ),
    title TEXT NOT NULL,
    regulation_text TEXT NOT NULL,
    max_allowed_overlap_sq_m DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    authority_name TEXT NOT NULL,
    recommended_actions JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    parcel_id UUID NOT NULL REFERENCES parcels(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    overlap_sq_meters DOUBLE PRECISION NOT NULL DEFAULT 0.0,
    detected_geom GEOMETRY(Polygon, 4326),
    vision_result JSONB NOT NULL,
    spatial_result JSONB NOT NULL,
    compliance_result JSONB NOT NULL,
    trace_steps JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_parcel_created
    ON audit_logs (parcel_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_audit_logs_detected_geom
    ON audit_logs USING GIST (detected_geom);
