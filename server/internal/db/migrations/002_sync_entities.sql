-- 002: Syncable Entities (Activities, Custom Routes, Saved Locations, Workouts, Plans)
CREATE TABLE IF NOT EXISTS activities (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title             TEXT NOT NULL,
    mode              TEXT NOT NULL,
    route_id          TEXT,
    route_name        TEXT,
    workout_id        TEXT,
    sensor_source     TEXT NOT NULL DEFAULT 'ble_hardware',
    started_at_ms     BIGINT NOT NULL,
    ended_at_ms       BIGINT NOT NULL,
    ftp_at_ride       INT NOT NULL,
    summary_json      JSONB NOT NULL,
    telemetry_path    TEXT,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_activities_user_started ON activities(user_id, started_at_ms DESC);
CREATE INDEX IF NOT EXISTS idx_activities_user_updated ON activities(user_id, updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS custom_routes (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    description       TEXT NOT NULL DEFAULT '',
    total_distance_m  REAL NOT NULL,
    elevation_gain_m  REAL NOT NULL,
    max_grade_pct     REAL NOT NULL,
    payload_json      JSONB NOT NULL,
    is_public         BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS idx_custom_routes_user_updated ON custom_routes(user_id, updated_at_ms DESC);

CREATE TABLE IF NOT EXISTS saved_locations (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    region            TEXT NOT NULL,
    lat               DOUBLE PRECISION NOT NULL,
    lon               DOUBLE PRECISION NOT NULL,
    source_query      TEXT,
    display_name      TEXT,
    created_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS custom_workouts (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payload_json      JSONB NOT NULL,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE IF NOT EXISTS training_plans (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_active         BOOLEAN NOT NULL DEFAULT FALSE,
    payload_json      JSONB NOT NULL,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);
