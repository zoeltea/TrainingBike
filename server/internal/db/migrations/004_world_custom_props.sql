CREATE TABLE IF NOT EXISTS world_custom_props (
    id TEXT PRIMARY KEY,
    world_id TEXT NOT NULL DEFAULT 'bandung-raya',
    chunk_key TEXT NOT NULL,
    asset_id TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lon DOUBLE PRECISION NOT NULL,
    ele_m DOUBLE PRECISION NOT NULL DEFAULT 700,
    yaw_deg DOUBLE PRECISION NOT NULL DEFAULT 0,
    scale DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    lod INT NOT NULL DEFAULT 1,
    label TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_world_custom_props_world_active
    ON world_custom_props (world_id, active);
