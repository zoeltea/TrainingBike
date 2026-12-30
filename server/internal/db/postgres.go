package db

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"trainingbike-server/internal/store"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

type PostgresStore struct {
	pool *pgxpool.Pool
}

func OpenPostgres(ctx context.Context, dsn string) (*PostgresStore, error) {
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("parse dsn: %w", err)
	}
	cfg.MaxConns = 20
	cfg.MinConns = 2
	cfg.MaxConnLifetime = 30 * time.Minute
	cfg.MaxConnIdleTime = 5 * time.Minute

	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return nil, fmt.Errorf("connect postgres: %w", err)
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("ping postgres: %w", err)
	}

	ps := &PostgresStore{pool: pool}
	if err := ps.migrate(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("migrate postgres: %w", err)
	}
	return ps, nil
}

func (p *PostgresStore) migrate(ctx context.Context) error {
	entries, err := migrationFS.ReadDir("migrations")
	if err != nil {
		return err
	}
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), ".sql") {
			names = append(names, e.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		sqlBytes, err := migrationFS.ReadFile("migrations/" + name)
		if err != nil {
			return err
		}
		if _, err := p.pool.Exec(ctx, string(sqlBytes)); err != nil {
			return fmt.Errorf("migration %s: %w", name, err)
		}
	}
	return nil
}

func (p *PostgresStore) Close()                        { p.pool.Close() }
func (p *PostgresStore) Ping(ctx context.Context) error { return p.pool.Ping(ctx) }

func mapPgErr(err error) error {
	if err == nil {
		return nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return store.ErrNotFound
	}
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return store.ErrAlreadyExists
	}
	return err
}

func (p *PostgresStore) CreateUser(ctx context.Context, u *store.User) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var pwHash *string
	if u.PasswordHash != "" {
		s := u.PasswordHash
		pwHash = &s
	}
	var avatar *string
	if u.AvatarURL != "" {
		s := u.AvatarURL
		avatar = &s
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO users (id, email, email_verified, password_hash, display_name, avatar_url, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
	`, u.ID, strings.ToLower(strings.TrimSpace(u.Email)), u.EmailVerified, pwHash, u.DisplayName, avatar, u.CreatedAt, u.UpdatedAt)
	if err != nil {
		return mapPgErr(err)
	}

	def := store.DefaultProfile(u.ID, u.DisplayName)
	_, err = tx.Exec(ctx, `
		INSERT INTO rider_profiles (
			user_id, name, ftp, weight_kg, bike_weight_kg, max_hr, resting_hr,
			wheel_circumference, cda, crr, trainer_difficulty, jersey_color, bike_color, prefs_json, updated_at_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		ON CONFLICT (user_id) DO NOTHING
	`, def.UserID, def.Name, def.FTP, def.WeightKg, def.BikeWeightKg, def.MaxHR, def.RestingHR,
		def.WheelCircumference, def.CdA, def.Crr, def.TrainerDifficulty, def.JerseyColor, def.BikeColor, def.PrefsJSON, def.UpdatedAtMs)
	if err != nil {
		return mapPgErr(err)
	}
	return tx.Commit(ctx)
}

func scanUser(row pgx.Row) (*store.User, error) {
	var u store.User
	var pwHash, avatar *string
	err := row.Scan(&u.ID, &u.Email, &u.EmailVerified, &pwHash, &u.DisplayName, &avatar, &u.CreatedAt, &u.UpdatedAt)
	if err != nil {
		return nil, mapPgErr(err)
	}
	if pwHash != nil {
		u.PasswordHash = *pwHash
	}
	if avatar != nil {
		u.AvatarURL = *avatar
	}
	return &u, nil
}

func (p *PostgresStore) GetUserByID(ctx context.Context, id string) (*store.User, error) {
	return scanUser(p.pool.QueryRow(ctx, `
		SELECT id, email, email_verified, password_hash, display_name, avatar_url, created_at, updated_at
		FROM users WHERE id = $1`, id))
}

func (p *PostgresStore) GetUserByEmail(ctx context.Context, email string) (*store.User, error) {
	return scanUser(p.pool.QueryRow(ctx, `
		SELECT id, email, email_verified, password_hash, display_name, avatar_url, created_at, updated_at
		FROM users WHERE email = $1`, strings.ToLower(strings.TrimSpace(email))))
}

func (p *PostgresStore) FindUserByOAuth(ctx context.Context, provider, sub string) (*store.User, error) {
	return scanUser(p.pool.QueryRow(ctx, `
		SELECT u.id, u.email, u.email_verified, u.password_hash, u.display_name, u.avatar_url, u.created_at, u.updated_at
		FROM oauth_identities oi
		JOIN users u ON u.id = oi.user_id
		WHERE oi.provider = $1 AND oi.provider_sub = $2`, provider, sub))
}

func (p *PostgresStore) LinkOAuthIdentity(ctx context.Context, provider, sub, userID, email string) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO oauth_identities (provider, provider_sub, user_id, email)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (provider, provider_sub) DO NOTHING
	`, provider, sub, userID, strings.ToLower(strings.TrimSpace(email)))
	return mapPgErr(err)
}

func (p *PostgresStore) MarkEmailVerified(ctx context.Context, userID string) error {
	_, err := p.pool.Exec(ctx, `UPDATE users SET email_verified = TRUE, updated_at = NOW() WHERE id = $1`, userID)
	return mapPgErr(err)
}

func (p *PostgresStore) SaveRefreshToken(ctx context.Context, rec *store.RefreshTokenRecord) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO refresh_tokens (id, user_id, family_id, token_hash, device_label, expires_at, revoked_at, created_at)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
	`, rec.ID, rec.UserID, rec.FamilyID, rec.TokenHash, rec.DeviceLabel, rec.ExpiresAt, rec.RevokedAt, rec.CreatedAt)
	return mapPgErr(err)
}

func (p *PostgresStore) GetRefreshTokenByHash(ctx context.Context, hash []byte) (*store.RefreshTokenRecord, error) {
	var rec store.RefreshTokenRecord
	var dev *string
	err := p.pool.QueryRow(ctx, `
		SELECT id, user_id, family_id, token_hash, device_label, expires_at, revoked_at, created_at
		FROM refresh_tokens WHERE token_hash = $1
	`, hash).Scan(&rec.ID, &rec.UserID, &rec.FamilyID, &rec.TokenHash, &dev, &rec.ExpiresAt, &rec.RevokedAt, &rec.CreatedAt)
	if err != nil {
		return nil, mapPgErr(err)
	}
	if dev != nil {
		rec.DeviceLabel = *dev
	}
	return &rec, nil
}

func (p *PostgresStore) RevokeRefreshTokenByID(ctx context.Context, id string, at time.Time) error {
	_, err := p.pool.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = $2 WHERE id = $1`, id, at)
	return mapPgErr(err)
}

func (p *PostgresStore) RevokeRefreshFamily(ctx context.Context, familyID string, at time.Time) error {
	_, err := p.pool.Exec(ctx, `UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL`, familyID, at)
	return mapPgErr(err)
}

func (p *PostgresStore) GetProfile(ctx context.Context, userID string) (*store.RiderProfile, error) {
	var pr store.RiderProfile
	err := p.pool.QueryRow(ctx, `
		SELECT user_id, name, ftp, weight_kg, bike_weight_kg, max_hr, resting_hr,
			wheel_circumference, cda, crr, trainer_difficulty, jersey_color, bike_color, prefs_json, updated_at_ms
		FROM rider_profiles WHERE user_id = $1
	`, userID).Scan(&pr.UserID, &pr.Name, &pr.FTP, &pr.WeightKg, &pr.BikeWeightKg, &pr.MaxHR, &pr.RestingHR,
		&pr.WheelCircumference, &pr.CdA, &pr.Crr, &pr.TrainerDifficulty, &pr.JerseyColor, &pr.BikeColor, &pr.PrefsJSON, &pr.UpdatedAtMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	return &pr, nil
}

func (p *PostgresStore) UpsertProfile(ctx context.Context, pr *store.RiderProfile) error {
	prefs := pr.PrefsJSON
	if len(prefs) == 0 {
		prefs = []byte(`{}`)
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO rider_profiles (
			user_id, name, ftp, weight_kg, bike_weight_kg, max_hr, resting_hr,
			wheel_circumference, cda, crr, trainer_difficulty, jersey_color, bike_color, prefs_json, updated_at_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
		ON CONFLICT (user_id) DO UPDATE SET
			name = EXCLUDED.name, ftp = EXCLUDED.ftp, weight_kg = EXCLUDED.weight_kg,
			bike_weight_kg = EXCLUDED.bike_weight_kg, max_hr = EXCLUDED.max_hr, resting_hr = EXCLUDED.resting_hr,
			wheel_circumference = EXCLUDED.wheel_circumference, cda = EXCLUDED.cda, crr = EXCLUDED.crr,
			trainer_difficulty = EXCLUDED.trainer_difficulty, jersey_color = EXCLUDED.jersey_color,
			bike_color = EXCLUDED.bike_color, prefs_json = EXCLUDED.prefs_json, updated_at_ms = EXCLUDED.updated_at_ms
		WHERE rider_profiles.updated_at_ms <= EXCLUDED.updated_at_ms
	`, pr.UserID, pr.Name, pr.FTP, pr.WeightKg, pr.BikeWeightKg, pr.MaxHR, pr.RestingHR,
		pr.WheelCircumference, pr.CdA, pr.Crr, pr.TrainerDifficulty, pr.JerseyColor, pr.BikeColor, prefs, pr.UpdatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) ListActivitiesSince(ctx context.Context, userID string, sinceMs int64) ([]store.ActivityRecord, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, user_id, title, mode, route_id, route_name, workout_id, sensor_source,
			started_at_ms, ended_at_ms, ftp_at_ride, summary_json, telemetry_path, (deleted_at IS NOT NULL), updated_at_ms
		FROM activities WHERE user_id = $1 AND updated_at_ms > $2
		ORDER BY started_at_ms DESC
	`, userID, sinceMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.ActivityRecord, 0)
	for rows.Next() {
		var a store.ActivityRecord
		var rid, rname, wid, tpath *string
		if err := rows.Scan(&a.ID, &a.UserID, &a.Title, &a.Mode, &rid, &rname, &wid, &a.SensorSource,
			&a.StartedAtMs, &a.EndedAtMs, &a.FTPAtRide, &a.SummaryJSON, &tpath, &a.Deleted, &a.UpdatedAtMs); err != nil {
			return nil, err
		}
		if rid != nil {
			a.RouteID = *rid
		}
		if rname != nil {
			a.RouteName = *rname
		}
		if wid != nil {
			a.WorkoutID = *wid
		}
		if tpath != nil && *tpath != "" {
			a.TelemetryPath = *tpath
			a.HasTelemetry = true
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (p *PostgresStore) GetActivity(ctx context.Context, userID, id string) (*store.ActivityRecord, error) {
	var a store.ActivityRecord
	var rid, rname, wid, tpath *string
	err := p.pool.QueryRow(ctx, `
		SELECT id, user_id, title, mode, route_id, route_name, workout_id, sensor_source,
			started_at_ms, ended_at_ms, ftp_at_ride, summary_json, telemetry_path, (deleted_at IS NOT NULL), updated_at_ms
		FROM activities WHERE user_id = $1 AND id = $2
	`, userID, id).Scan(&a.ID, &a.UserID, &a.Title, &a.Mode, &rid, &rname, &wid, &a.SensorSource,
		&a.StartedAtMs, &a.EndedAtMs, &a.FTPAtRide, &a.SummaryJSON, &tpath, &a.Deleted, &a.UpdatedAtMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	if rid != nil {
		a.RouteID = *rid
	}
	if rname != nil {
		a.RouteName = *rname
	}
	if wid != nil {
		a.WorkoutID = *wid
	}
	if tpath != nil && *tpath != "" {
		a.TelemetryPath = *tpath
		a.HasTelemetry = true
	}
	return &a, nil
}

func (p *PostgresStore) UpsertActivity(ctx context.Context, a *store.ActivityRecord) error {
	var delAt *time.Time
	if a.Deleted {
		t := time.Now()
		delAt = &t
	}
	sum := a.SummaryJSON
	if len(sum) == 0 {
		sum = []byte(`{}`)
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO activities (
			id, user_id, title, mode, route_id, route_name, workout_id, sensor_source,
			started_at_ms, ended_at_ms, ftp_at_ride, summary_json, deleted_at, updated_at_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		ON CONFLICT (user_id, id) DO UPDATE SET
			title = EXCLUDED.title, mode = EXCLUDED.mode, route_id = EXCLUDED.route_id,
			route_name = EXCLUDED.route_name, workout_id = EXCLUDED.workout_id, sensor_source = EXCLUDED.sensor_source,
			started_at_ms = EXCLUDED.started_at_ms, ended_at_ms = EXCLUDED.ended_at_ms,
			ftp_at_ride = EXCLUDED.ftp_at_ride, summary_json = EXCLUDED.summary_json,
			deleted_at = EXCLUDED.deleted_at, updated_at_ms = EXCLUDED.updated_at_ms
		WHERE activities.updated_at_ms <= EXCLUDED.updated_at_ms
	`, a.ID, a.UserID, a.Title, a.Mode, nullStr(a.RouteID), nullStr(a.RouteName), nullStr(a.WorkoutID),
		a.SensorSource, a.StartedAtMs, a.EndedAtMs, a.FTPAtRide, sum, delAt, a.UpdatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) SetActivityTelemetryPath(ctx context.Context, userID, id, path string) error {
	ct, err := p.pool.Exec(ctx, `
		UPDATE activities SET telemetry_path = $3 WHERE user_id = $1 AND id = $2
	`, userID, id, path)
	if err != nil {
		return mapPgErr(err)
	}
	if ct.RowsAffected() == 0 {
		return store.ErrNotFound
	}
	return nil
}

func (p *PostgresStore) ListCustomRoutesSince(ctx context.Context, userID string, sinceMs int64) ([]store.CustomRoute, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, user_id, name, description, total_distance_m, elevation_gain_m, max_grade_pct,
			payload_json, is_public, (deleted_at IS NOT NULL), updated_at_ms
		FROM custom_routes WHERE user_id = $1 AND updated_at_ms > $2
	`, userID, sinceMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.CustomRoute, 0)
	for rows.Next() {
		var r store.CustomRoute
		if err := rows.Scan(&r.ID, &r.UserID, &r.Name, &r.Description, &r.TotalDistanceM,
			&r.ElevationGainM, &r.MaxGradePct, &r.PayloadJSON, &r.IsPublic, &r.Deleted, &r.UpdatedAtMs); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

func (p *PostgresStore) UpsertCustomRoute(ctx context.Context, r *store.CustomRoute) error {
	var delAt *time.Time
	if r.Deleted {
		t := time.Now()
		delAt = &t
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO custom_routes (
			id, user_id, name, description, total_distance_m, elevation_gain_m, max_grade_pct,
			payload_json, is_public, deleted_at, updated_at_ms
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
		ON CONFLICT (user_id, id) DO UPDATE SET
			name = EXCLUDED.name, description = EXCLUDED.description, total_distance_m = EXCLUDED.total_distance_m,
			elevation_gain_m = EXCLUDED.elevation_gain_m, max_grade_pct = EXCLUDED.max_grade_pct,
			payload_json = EXCLUDED.payload_json, is_public = EXCLUDED.is_public,
			deleted_at = EXCLUDED.deleted_at, updated_at_ms = EXCLUDED.updated_at_ms
		WHERE custom_routes.updated_at_ms <= EXCLUDED.updated_at_ms
	`, r.ID, r.UserID, r.Name, r.Description, r.TotalDistanceM, r.ElevationGainM, r.MaxGradePct,
		r.PayloadJSON, r.IsPublic, delAt, r.UpdatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) ListSavedLocationsSince(ctx context.Context, userID string, sinceMs int64) ([]store.SavedLocation, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, user_id, name, region, lat, lon, source_query, display_name, created_at_ms
		FROM saved_locations WHERE user_id = $1 AND created_at_ms > $2
	`, userID, sinceMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.SavedLocation, 0)
	for rows.Next() {
		var l store.SavedLocation
		var sq, dn *string
		if err := rows.Scan(&l.ID, &l.UserID, &l.Name, &l.Region, &l.Lat, &l.Lon, &sq, &dn, &l.CreatedAtMs); err != nil {
			return nil, err
		}
		if sq != nil {
			l.SourceQuery = *sq
		}
		if dn != nil {
			l.DisplayName = *dn
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

func (p *PostgresStore) UpsertSavedLocation(ctx context.Context, l *store.SavedLocation) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO saved_locations (id, user_id, name, region, lat, lon, source_query, display_name, created_at_ms)
		VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
		ON CONFLICT (user_id, id) DO UPDATE SET
			name = EXCLUDED.name, region = EXCLUDED.region, lat = EXCLUDED.lat, lon = EXCLUDED.lon,
			source_query = EXCLUDED.source_query, display_name = EXCLUDED.display_name, created_at_ms = EXCLUDED.created_at_ms
		WHERE saved_locations.created_at_ms <= EXCLUDED.created_at_ms
	`, l.ID, l.UserID, l.Name, l.Region, l.Lat, l.Lon, nullStr(l.SourceQuery), nullStr(l.DisplayName), l.CreatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) ListWorkoutsSince(ctx context.Context, userID string, sinceMs int64) ([]store.SyncBlobItem, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, user_id, payload_json, (deleted_at IS NOT NULL), updated_at_ms
		FROM custom_workouts WHERE user_id = $1 AND updated_at_ms > $2
	`, userID, sinceMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.SyncBlobItem, 0)
	for rows.Next() {
		var item store.SyncBlobItem
		if err := rows.Scan(&item.ID, &item.UserID, &item.PayloadJSON, &item.Deleted, &item.UpdatedAtMs); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (p *PostgresStore) UpsertWorkout(ctx context.Context, w *store.SyncBlobItem) error {
	var delAt *time.Time
	if w.Deleted {
		t := time.Now()
		delAt = &t
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO custom_workouts (id, user_id, payload_json, deleted_at, updated_at_ms)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (user_id, id) DO UPDATE SET
			payload_json = EXCLUDED.payload_json, deleted_at = EXCLUDED.deleted_at, updated_at_ms = EXCLUDED.updated_at_ms
		WHERE custom_workouts.updated_at_ms <= EXCLUDED.updated_at_ms
	`, w.ID, w.UserID, w.PayloadJSON, delAt, w.UpdatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) ListPlansSince(ctx context.Context, userID string, sinceMs int64) ([]store.SyncBlobItem, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, user_id, is_active, payload_json, (deleted_at IS NOT NULL), updated_at_ms
		FROM training_plans WHERE user_id = $1 AND updated_at_ms > $2
	`, userID, sinceMs)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.SyncBlobItem, 0)
	for rows.Next() {
		var item store.SyncBlobItem
		if err := rows.Scan(&item.ID, &item.UserID, &item.IsActive, &item.PayloadJSON, &item.Deleted, &item.UpdatedAtMs); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (p *PostgresStore) UpsertPlan(ctx context.Context, pl *store.SyncBlobItem) error {
	var delAt *time.Time
	if pl.Deleted {
		t := time.Now()
		delAt = &t
	}
	_, err := p.pool.Exec(ctx, `
		INSERT INTO training_plans (id, user_id, is_active, payload_json, deleted_at, updated_at_ms)
		VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (user_id, id) DO UPDATE SET
			is_active = EXCLUDED.is_active, payload_json = EXCLUDED.payload_json,
			deleted_at = EXCLUDED.deleted_at, updated_at_ms = EXCLUDED.updated_at_ms
		WHERE training_plans.updated_at_ms <= EXCLUDED.updated_at_ms
	`, pl.ID, pl.UserID, pl.IsActive, pl.PayloadJSON, delAt, pl.UpdatedAtMs)
	return mapPgErr(err)
}

func (p *PostgresStore) CreateGroupRide(ctx context.Context, g *store.GroupRide) error {
	tx, err := p.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `
		INSERT INTO group_rides (
			id, room_code, host_user_id, host_name, title, route_id, route_snapshot,
			visibility, keep_together, include_pacer, pacer_tier_id, wind_speed_kmh, wind_from_deg,
			status, max_riders, scheduled_at, started_at, created_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
	`, g.ID, strings.ToUpper(g.RoomCode), g.HostUserID, g.HostName, g.Title, g.RouteID, g.RouteSnapshot,
		g.Visibility, g.KeepTogether, g.IncludePacer, nullStr(g.PacerTierID), g.WindSpeedKmh, g.WindFromDeg,
		g.Status, g.MaxRiders, g.ScheduledAt, g.StartedAt, g.CreatedAt)
	if err != nil {
		return mapPgErr(err)
	}
	for _, mem := range g.Members {
		_, err = tx.Exec(ctx, `
			INSERT INTO group_ride_members (group_id, user_id, display_name, jersey_color, is_ready, joined_at)
			VALUES ($1,$2,$3,$4,$5,$6)
		`, g.ID, mem.UserID, mem.DisplayName, mem.JerseyColor, mem.IsReady, mem.JoinedAt)
		if err != nil {
			return mapPgErr(err)
		}
	}
	return tx.Commit(ctx)
}

func (p *PostgresStore) ListPublicGroupRides(ctx context.Context) ([]store.GroupRide, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, room_code, host_user_id, host_name, title, route_id, route_snapshot,
			visibility, keep_together, include_pacer, pacer_tier_id, wind_speed_kmh, wind_from_deg,
			status, max_riders, scheduled_at, started_at, created_at
		FROM group_rides WHERE visibility = 'public' AND status != 'finished'
		ORDER BY created_at DESC LIMIT 50
	`)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.GroupRide, 0)
	for rows.Next() {
		g, err := scanGroupRide(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *g)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		mems, err := p.listGroupMembers(ctx, out[i].ID)
		if err == nil {
			out[i].Members = mems
		}
	}
	return out, nil
}

func (p *PostgresStore) GetGroupRideByCode(ctx context.Context, code string) (*store.GroupRide, error) {
	row := p.pool.QueryRow(ctx, `
		SELECT id, room_code, host_user_id, host_name, title, route_id, route_snapshot,
			visibility, keep_together, include_pacer, pacer_tier_id, wind_speed_kmh, wind_from_deg,
			status, max_riders, scheduled_at, started_at, created_at
		FROM group_rides WHERE room_code = $1
	`, strings.ToUpper(strings.TrimSpace(code)))
	g, err := scanGroupRide(row)
	if err != nil {
		return nil, err
	}
	mems, err := p.listGroupMembers(ctx, g.ID)
	if err == nil {
		g.Members = mems
	}
	return g, nil
}

func scanGroupRide(row pgx.Row) (*store.GroupRide, error) {
	var g store.GroupRide
	var pt *string
	err := row.Scan(&g.ID, &g.RoomCode, &g.HostUserID, &g.HostName, &g.Title, &g.RouteID, &g.RouteSnapshot,
		&g.Visibility, &g.KeepTogether, &g.IncludePacer, &pt, &g.WindSpeedKmh, &g.WindFromDeg,
		&g.Status, &g.MaxRiders, &g.ScheduledAt, &g.StartedAt, &g.CreatedAt)
	if err != nil {
		return nil, mapPgErr(err)
	}
	if pt != nil {
		g.PacerTierID = *pt
	}
	g.Members = make([]store.GroupRideMember, 0)
	return &g, nil
}

func (p *PostgresStore) listGroupMembers(ctx context.Context, groupID string) ([]store.GroupRideMember, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT group_id, user_id, display_name, jersey_color, is_ready, joined_at
		FROM group_ride_members WHERE group_id = $1 ORDER BY joined_at ASC
	`, groupID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]store.GroupRideMember, 0)
	for rows.Next() {
		var m store.GroupRideMember
		if err := rows.Scan(&m.GroupID, &m.UserID, &m.DisplayName, &m.JerseyColor, &m.IsReady, &m.JoinedAt); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (p *PostgresStore) JoinGroupRide(ctx context.Context, groupID string, m store.GroupRideMember) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO group_ride_members (group_id, user_id, display_name, jersey_color, is_ready, joined_at)
		VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (group_id, user_id) DO NOTHING
	`, groupID, m.UserID, m.DisplayName, m.JerseyColor, m.IsReady, m.JoinedAt)
	return mapPgErr(err)
}

func (p *PostgresStore) SetGroupMemberReady(ctx context.Context, groupID, userID string, ready bool) error {
	_, err := p.pool.Exec(ctx, `
		UPDATE group_ride_members SET is_ready = $3 WHERE group_id = $1 AND user_id = $2
	`, groupID, userID, ready)
	return mapPgErr(err)
}

func (p *PostgresStore) UpdateGroupRideStatus(ctx context.Context, groupID, status string, startedAt *time.Time) error {
	_, err := p.pool.Exec(ctx, `
		UPDATE group_rides SET status = $2, started_at = COALESCE($3, started_at) WHERE id = $1
	`, groupID, status, startedAt)
	return mapPgErr(err)
}

func (p *PostgresStore) SeedSegments(ctx context.Context, segs []store.Segment) error {
	for _, s := range segs {
		_, err := p.pool.Exec(ctx, `
			INSERT INTO segments (
				id, route_id, name, region, start_dist_m, end_dist_m,
				start_lat, start_lon, end_lat, end_lon, distance_m, elevation_gain_m, avg_grade_pct, category
			) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
			ON CONFLICT (id) DO UPDATE SET
				name = EXCLUDED.name, distance_m = EXCLUDED.distance_m,
				elevation_gain_m = EXCLUDED.elevation_gain_m, avg_grade_pct = EXCLUDED.avg_grade_pct, category = EXCLUDED.category
		`, s.ID, s.RouteID, s.Name, s.Region, s.StartDistM, s.EndDistM,
			s.StartLat, s.StartLon, s.EndLat, s.EndLon, s.DistanceM, s.ElevationGainM, s.AvgGradePct, s.Category)
		if err != nil {
			return err
		}
	}
	return nil
}

func (p *PostgresStore) ListSegments(ctx context.Context, routeID string) ([]store.Segment, error) {
	var rows pgx.Rows
	var err error
	if routeID == "" {
		rows, err = p.pool.Query(ctx, `
			SELECT id, route_id, name, region, start_dist_m, end_dist_m,
				start_lat, start_lon, end_lat, end_lon, distance_m, elevation_gain_m, avg_grade_pct, category
			FROM segments ORDER BY name ASC`)
	} else {
		rows, err = p.pool.Query(ctx, `
			SELECT id, route_id, name, region, start_dist_m, end_dist_m,
				start_lat, start_lon, end_lat, end_lon, distance_m, elevation_gain_m, avg_grade_pct, category
			FROM segments WHERE route_id = $1 ORDER BY start_dist_m ASC`, routeID)
	}
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.Segment, 0)
	for rows.Next() {
		var s store.Segment
		if err := rows.Scan(&s.ID, &s.RouteID, &s.Name, &s.Region, &s.StartDistM, &s.EndDistM,
			&s.StartLat, &s.StartLon, &s.EndLat, &s.EndLon, &s.DistanceM, &s.ElevationGainM, &s.AvgGradePct, &s.Category); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

func (p *PostgresStore) GetSegment(ctx context.Context, segmentID string) (*store.Segment, error) {
	var s store.Segment
	err := p.pool.QueryRow(ctx, `
		SELECT id, route_id, name, region, start_dist_m, end_dist_m,
			start_lat, start_lon, end_lat, end_lon, distance_m, elevation_gain_m, avg_grade_pct, category
		FROM segments WHERE id = $1
	`, segmentID).Scan(&s.ID, &s.RouteID, &s.Name, &s.Region, &s.StartDistM, &s.EndDistM,
		&s.StartLat, &s.StartLon, &s.EndLat, &s.EndLon, &s.DistanceM, &s.ElevationGainM, &s.AvgGradePct, &s.Category)
	if err != nil {
		return nil, mapPgErr(err)
	}
	return &s, nil
}

func (p *PostgresStore) CreateSegmentEffort(ctx context.Context, e *store.SegmentEffort) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO segment_efforts (
			id, segment_id, user_id, activity_id, elapsed_sec, avg_power_w, avg_wkg,
			avg_hr_bpm, avg_speed_kmh, wind_speed_kmh, sensor_source, is_verified, reject_reason, recorded_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
	`, e.ID, e.SegmentID, e.UserID, e.ActivityID, e.ElapsedSec, e.AvgPowerW, e.AvgWkg,
		e.AvgHRBpm, e.AvgSpeedKmh, e.WindSpeedKmh, e.SensorSource, e.IsVerified, nullStr(e.RejectReason), e.RecordedAt)
	return mapPgErr(err)
}

func (p *PostgresStore) GetSegmentLeaderboard(ctx context.Context, segmentID string, verifiedOnly bool, since *time.Time, limit int) ([]store.SegmentEffort, error) {
	if limit <= 0 {
		limit = 50
	}
	query := `
		WITH best AS (
			SELECT DISTINCT ON (se.user_id)
				se.id, se.segment_id, se.user_id, COALESCE(rp.name, u.display_name) AS display_name,
				COALESCE(rp.jersey_color, '#06b6d4') AS jersey_color,
				se.activity_id, se.elapsed_sec, se.avg_power_w, se.avg_wkg, se.avg_hr_bpm,
				se.avg_speed_kmh, se.wind_speed_kmh, se.sensor_source, se.is_verified, se.reject_reason, se.recorded_at
			FROM segment_efforts se
			JOIN users u ON u.id = se.user_id
			LEFT JOIN rider_profiles rp ON rp.user_id = se.user_id
			WHERE se.segment_id = $1
				AND ($2 = FALSE OR (se.is_verified = TRUE AND se.sensor_source = 'ble_hardware'))
				AND ($3::timestamptz IS NULL OR se.recorded_at >= $3)
			ORDER BY se.user_id, se.elapsed_sec ASC
		)
		SELECT * FROM best ORDER BY elapsed_sec ASC LIMIT $4
	`
	rows, err := p.pool.Query(ctx, query, segmentID, verifiedOnly, since, limit)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.SegmentEffort, 0)
	rank := 1
	for rows.Next() {
		var e store.SegmentEffort
		var rej *string
		if err := rows.Scan(&e.ID, &e.SegmentID, &e.UserID, &e.DisplayName, &e.JerseyColor,
			&e.ActivityID, &e.ElapsedSec, &e.AvgPowerW, &e.AvgWkg, &e.AvgHRBpm,
			&e.AvgSpeedKmh, &e.WindSpeedKmh, &e.SensorSource, &e.IsVerified, &rej, &e.RecordedAt); err != nil {
			return nil, err
		}
		if rej != nil {
			e.RejectReason = *rej
		}
		e.Rank = rank
		rank++
		out = append(out, e)
	}
	return out, rows.Err()
}

func (p *PostgresStore) GetUserBestSegmentEffort(ctx context.Context, segmentID, userID string, verifiedOnly bool) (*store.SegmentEffort, error) {
	var e store.SegmentEffort
	var rej *string
	err := p.pool.QueryRow(ctx, `
		SELECT se.id, se.segment_id, se.user_id, se.activity_id, se.elapsed_sec, se.avg_power_w, se.avg_wkg,
			se.avg_hr_bpm, se.avg_speed_kmh, se.wind_speed_kmh, se.sensor_source, se.is_verified, se.reject_reason, se.recorded_at
		FROM segment_efforts se
		WHERE se.segment_id = $1 AND se.user_id = $2
			AND ($3 = FALSE OR (se.is_verified = TRUE AND se.sensor_source = 'ble_hardware'))
		ORDER BY se.elapsed_sec ASC LIMIT 1
	`, segmentID, userID, verifiedOnly).Scan(&e.ID, &e.SegmentID, &e.UserID, &e.ActivityID,
		&e.ElapsedSec, &e.AvgPowerW, &e.AvgWkg, &e.AvgHRBpm, &e.AvgSpeedKmh, &e.WindSpeedKmh,
		&e.SensorSource, &e.IsVerified, &rej, &e.RecordedAt)
	if err != nil {
		return nil, mapPgErr(err)
	}
	if rej != nil {
		e.RejectReason = *rej
	}
	return &e, nil
}

func (p *PostgresStore) ListActiveWorldCustomProps(ctx context.Context, worldID string) ([]store.WorldCustomProp, error) {
	rows, err := p.pool.Query(ctx, `
		SELECT id, world_id, chunk_key, asset_id, lat, lon, ele_m, yaw_deg, scale, lod, label, active, updated_at
		FROM world_custom_props
		WHERE world_id = $1 AND active = TRUE
		ORDER BY id ASC
	`, worldID)
	if err != nil {
		return nil, mapPgErr(err)
	}
	defer rows.Close()
	out := make([]store.WorldCustomProp, 0)
	for rows.Next() {
		var pr store.WorldCustomProp
		if err := rows.Scan(&pr.ID, &pr.WorldID, &pr.ChunkKey, &pr.AssetID, &pr.Lat, &pr.Lon,
			&pr.EleM, &pr.YawDeg, &pr.Scale, &pr.LOD, &pr.Label, &pr.Active, &pr.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, pr)
	}
	return out, rows.Err()
}

func (p *PostgresStore) UpsertWorldCustomProp(ctx context.Context, prop *store.WorldCustomProp) error {
	_, err := p.pool.Exec(ctx, `
		INSERT INTO world_custom_props (
			id, world_id, chunk_key, asset_id, lat, lon, ele_m, yaw_deg, scale, lod, label, active, created_at, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW(),NOW())
		ON CONFLICT (id) DO UPDATE SET
			chunk_key = EXCLUDED.chunk_key,
			asset_id = EXCLUDED.asset_id,
			lat = EXCLUDED.lat,
			lon = EXCLUDED.lon,
			ele_m = EXCLUDED.ele_m,
			yaw_deg = EXCLUDED.yaw_deg,
			scale = EXCLUDED.scale,
			lod = EXCLUDED.lod,
			label = EXCLUDED.label,
			active = EXCLUDED.active,
			updated_at = NOW()
	`, prop.ID, prop.WorldID, prop.ChunkKey, prop.AssetID, prop.Lat, prop.Lon,
		prop.EleM, prop.YawDeg, prop.Scale, prop.LOD, prop.Label, prop.Active)
	return mapPgErr(err)
}

func nullStr(s string) *string {
	if s == "" {
		return nil
	}
	cp := s
	return &cp
}
