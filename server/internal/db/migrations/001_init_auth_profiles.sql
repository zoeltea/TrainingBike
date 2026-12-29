-- 001: Users, OAuth Identities, Refresh Tokens, and Rider Profiles
CREATE TABLE IF NOT EXISTS users (
    id              UUID PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE,
    email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
    password_hash   TEXT,
    display_name    TEXT NOT NULL,
    avatar_url      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS oauth_identities (
    provider        TEXT NOT NULL,
    provider_sub    TEXT NOT NULL,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email           TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, provider_sub)
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id              UUID PRIMARY KEY,
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id       UUID NOT NULL,
    token_hash      BYTEA NOT NULL UNIQUE,
    device_label    TEXT,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);

CREATE TABLE IF NOT EXISTS rider_profiles (
    user_id             UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name                TEXT NOT NULL,
    ftp                 INT NOT NULL DEFAULT 220,
    weight_kg           REAL NOT NULL DEFAULT 70,
    bike_weight_kg      REAL NOT NULL DEFAULT 8.5,
    max_hr              INT NOT NULL DEFAULT 188,
    resting_hr          INT NOT NULL DEFAULT 56,
    wheel_circumference INT NOT NULL DEFAULT 2105,
    cda                 REAL NOT NULL DEFAULT 0.32,
    crr                 REAL NOT NULL DEFAULT 0.004,
    trainer_difficulty  INT NOT NULL DEFAULT 50,
    jersey_color        TEXT NOT NULL DEFAULT '#06b6d4',
    bike_color          TEXT NOT NULL DEFAULT '#e2e8f0',
    prefs_json          JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at_ms       BIGINT NOT NULL
);
