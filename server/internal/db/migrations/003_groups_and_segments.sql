-- 003: Group Rides & KOM/QOM Segments
CREATE TABLE IF NOT EXISTS group_rides (
    id                UUID PRIMARY KEY,
    room_code         TEXT NOT NULL UNIQUE,
    host_user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    host_name         TEXT NOT NULL DEFAULT '',
    title             TEXT NOT NULL,
    route_id          TEXT NOT NULL,
    route_snapshot    JSONB NOT NULL,
    visibility        TEXT NOT NULL DEFAULT 'private',
    keep_together     BOOLEAN NOT NULL DEFAULT FALSE,
    include_pacer     BOOLEAN NOT NULL DEFAULT FALSE,
    pacer_tier_id     TEXT,
    wind_speed_kmh    REAL NOT NULL DEFAULT 8,
    wind_from_deg     REAL NOT NULL DEFAULT 45,
    status            TEXT NOT NULL DEFAULT 'lobby',
    max_riders        INT NOT NULL DEFAULT 50,
    scheduled_at      TIMESTAMPTZ,
    started_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS group_ride_members (
    group_id          UUID NOT NULL REFERENCES group_rides(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    display_name      TEXT NOT NULL DEFAULT '',
    jersey_color      TEXT NOT NULL DEFAULT '#06b6d4',
    is_ready          BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS segments (
    id                TEXT PRIMARY KEY,
    route_id          TEXT NOT NULL,
    name              TEXT NOT NULL,
    region            TEXT NOT NULL,
    start_dist_m      REAL NOT NULL,
    end_dist_m        REAL NOT NULL,
    start_lat         DOUBLE PRECISION NOT NULL,
    start_lon         DOUBLE PRECISION NOT NULL,
    end_lat           DOUBLE PRECISION NOT NULL,
    end_lon           DOUBLE PRECISION NOT NULL,
    distance_m        REAL NOT NULL,
    elevation_gain_m  REAL NOT NULL,
    avg_grade_pct     REAL NOT NULL,
    category          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS segment_efforts (
    id                UUID PRIMARY KEY,
    segment_id        TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id       TEXT NOT NULL,
    elapsed_sec       REAL NOT NULL,
    avg_power_w       REAL NOT NULL,
    avg_wkg           REAL NOT NULL,
    avg_hr_bpm        REAL,
    avg_speed_kmh     REAL NOT NULL,
    wind_speed_kmh    REAL NOT NULL DEFAULT 0,
    sensor_source     TEXT NOT NULL,
    is_verified       BOOLEAN NOT NULL DEFAULT TRUE,
    reject_reason     TEXT,
    recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_segment_leaderboard
    ON segment_efforts(segment_id, is_verified, sensor_source, elapsed_sec ASC);
