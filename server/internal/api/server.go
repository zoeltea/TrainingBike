package api

import (
	"compress/gzip"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"trainingbike-server/internal/auth"
	"trainingbike-server/internal/config"
	"trainingbike-server/internal/peloton"
	"trainingbike-server/internal/realtime"
	"trainingbike-server/internal/segments"
	"trainingbike-server/internal/store"
)

type Server struct {
	cfg       config.Config
	db        store.Store
	hasher    *auth.PasswordHasher
	tokens    *auth.TokenService
	google    *auth.GoogleOAuthManager
	hub       *realtime.Hub
	pelotons  *peloton.Manager
	authLimit *auth.IPRateLimiter
	mux       *http.ServeMux
}

func NewServer(cfg config.Config, db store.Store, hub *realtime.Hub, pm *peloton.Manager) *Server {
	s := &Server{
		cfg:       cfg,
		db:        db,
		hasher:    auth.NewPasswordHasher(cfg.MaxArgon2Concurrent),
		tokens:    auth.NewTokenService(cfg.JWTSecret, db),
		google:    auth.NewGoogleOAuthManager(cfg, db),
		hub:       hub,
		pelotons:  pm,
		authLimit: auth.NewIPRateLimiter(max(1, cfg.AuthRateLimitPerMin), time.Minute),
		mux:       http.NewServeMux(),
	}

	hub.SetGroupReadyHook(func(code, userID string, ready bool) {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		g, err := db.GetGroupRideByCode(ctx, code)
		if err == nil {
			_ = db.SetGroupMemberReady(ctx, g.ID, userID, ready)
		}
	})

	s.registerRoutes()
	return s
}

func (s *Server) Handler() http.Handler {
	return s.corsMiddleware(s.mux)
}

func (s *Server) registerRoutes() {
	// Health probe (no auth)
	s.mux.HandleFunc("GET /api/v1/healthz", s.handleHealth)

	// Auth
	s.mux.HandleFunc("POST /api/v1/auth/register", s.handleRegister)
	s.mux.HandleFunc("POST /api/v1/auth/login", s.handleLogin)
	s.mux.HandleFunc("POST /api/v1/auth/refresh", s.handleRefresh)
	s.mux.HandleFunc("POST /api/v1/auth/logout", s.handleLogout)
	s.mux.HandleFunc("GET /api/v1/auth/google/start", s.handleGoogleStart)
	s.mux.HandleFunc("GET /api/v1/auth/google/callback", s.handleGoogleCallback)
	s.mux.HandleFunc("POST /api/v1/auth/oauth/exchange", s.handleOAuthExchange)
	s.mux.HandleFunc("GET /api/v1/me", auth.RequireAuth(s.tokens, s.handleMe))

	// Bidirectional Sync & Telemetry Storage
	s.mux.HandleFunc("GET /api/v1/sync/pull", auth.RequireAuth(s.tokens, s.handleSyncPull))
	s.mux.HandleFunc("POST /api/v1/sync/push", auth.RequireAuth(s.tokens, s.handleSyncPush))
	s.mux.HandleFunc("PUT /api/v1/activities/{id}/telemetry", auth.RequireAuth(s.tokens, s.handleUploadTelemetry))
	s.mux.HandleFunc("GET /api/v1/activities/{id}/telemetry", auth.RequireAuth(s.tokens, s.handleDownloadTelemetry))

	// Live Worlds & 7-Tier RoboPacer Pelotons
	s.mux.HandleFunc("GET /api/v1/worlds/active", s.handleActiveWorlds)
	s.mux.HandleFunc("GET /api/v1/world/bandung/manifest", s.handleWorldManifest)
	s.mux.HandleFunc("GET /api/v1/world/bandung/chunks/{chunkKey}", s.handleWorldChunk)
	s.mux.HandleFunc("POST /api/v1/world/bandung/custom-props", auth.RequireAuth(s.tokens, s.handleUpsertWorldCustomProp))
	s.mux.HandleFunc("GET /api/v1/pelotons", s.handleListPelotons)
	s.mux.HandleFunc("POST /api/v1/pelotons/{tierId}/join", auth.RequireAuth(s.tokens, s.handleJoinPeloton))

	// Group Rides (Fase 5)
	s.mux.HandleFunc("POST /api/v1/groups", auth.RequireAuth(s.tokens, s.handleCreateGroup))
	s.mux.HandleFunc("GET /api/v1/groups", s.handleListGroups)
	s.mux.HandleFunc("GET /api/v1/groups/{code}", s.handleGetGroup)
	s.mux.HandleFunc("POST /api/v1/groups/{code}/join", auth.RequireAuth(s.tokens, s.handleJoinGroup))
	s.mux.HandleFunc("POST /api/v1/groups/{code}/start", auth.RequireAuth(s.tokens, s.handleStartGroup))

	// Segments & KOM Leaderboard (Fase 5)
	s.mux.HandleFunc("GET /api/v1/segments", s.handleListSegments)
	s.mux.HandleFunc("GET /api/v1/segments/{id}/leaderboard", s.handleSegmentLeaderboard)
	s.mux.HandleFunc("POST /api/v1/segments/{id}/efforts", auth.RequireAuth(s.tokens, s.handleSubmitSegmentEffort))

	// Realtime WebSocket
	s.mux.HandleFunc("GET /ws/ride", s.handleWS)
}

func (s *Server) corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			allowed := len(s.cfg.AllowedOrigins) == 0
			for _, o := range s.cfg.AllowedOrigins {
				if o == origin || o == "*" {
					allowed = true
					break
				}
			}
			if allowed {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Credentials", "true")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Content-Encoding")
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			}
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

const refreshCookieName = "tb_refresh_token"

func (s *Server) setRefreshCookie(w http.ResponseWriter, r *http.Request, rawRefresh string) {
	isSecure := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     refreshCookieName,
		Value:    rawRefresh,
		Path:     "/api/v1/auth",
		HttpOnly: true,
		Secure:   isSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   int(auth.RefreshTokenTTL.Seconds()),
	})
}

func (s *Server) clearRefreshCookie(w http.ResponseWriter, r *http.Request) {
	isSecure := r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https")
	http.SetCookie(w, &http.Cookie{
		Name:     refreshCookieName,
		Value:    "",
		Path:     "/api/v1/auth",
		HttpOnly: true,
		Secure:   isSecure,
		SameSite: http.SameSiteLaxMode,
		MaxAge:   -1,
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	if err := s.db.Ping(r.Context()); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{
			"status": "degraded",
			"error":  "database unreachable",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"status":             "ok",
		"serverTimeMs":       time.Now().UnixMilli(),
		"onlineRidersCount":  s.hub.TotalOnlineHumans(),
		"googleOAuthEnabled": s.google.Enabled(),
		"pelotonTiers":       7,
		"botsPerPeloton":     peloton.BotsPerPeloton,
		"goroutines":         runtime.NumGoroutine(),
	})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !s.authLimit.Allow(r) {
		writeErr(w, http.StatusTooManyRequests, "terlalu banyak percobaan, tunggu 1 menit")
		return
	}
	var req struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DisplayName string `json:"displayName"`
		DeviceLabel string `json:"deviceLabel"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "format request tidak valid")
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	name := strings.TrimSpace(req.DisplayName)
	if !strings.Contains(email, "@") || len(email) < 5 {
		writeErr(w, http.StatusBadRequest, "alamat email tidak valid")
		return
	}
	if len(req.Password) < 8 {
		writeErr(w, http.StatusBadRequest, "password minimal 8 karakter")
		return
	}
	if name == "" {
		name = strings.Split(email, "@")[0]
	}

	pwHash, err := s.hasher.Hash(req.Password)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	now := time.Now().UTC()
	u := &store.User{
		ID:           uuid.NewString(),
		Email:        email,
		PasswordHash: pwHash,
		DisplayName:  name,
		CreatedAt:    now,
		UpdatedAt:    now,
	}
	if err := s.db.CreateUser(r.Context(), u); err != nil {
		if errors.Is(err, store.ErrAlreadyExists) {
			writeErr(w, http.StatusConflict, "email sudah terdaftar")
			return
		}
		writeErr(w, http.StatusInternalServerError, "gagal membuat akun")
		return
	}
	pair, err := s.tokens.IssuePair(r.Context(), u, "", req.DeviceLabel)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal membuat sesi")
		return
	}
	prof, _ := s.db.GetProfile(r.Context(), u.ID)
	s.setRefreshCookie(w, r, pair.RefreshToken)
	writeJSON(w, http.StatusCreated, map[string]any{
		"user":    u,
		"profile": prof,
		"tokens":  pair,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !s.authLimit.Allow(r) {
		writeErr(w, http.StatusTooManyRequests, "terlalu banyak percobaan login, tunggu 1 menit")
		return
	}
	var req struct {
		Email       string `json:"email"`
		Password    string `json:"password"`
		DeviceLabel string `json:"deviceLabel"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "format request tidak valid")
		return
	}
	u, err := s.db.GetUserByEmail(r.Context(), req.Email)
	if err != nil || !s.hasher.Verify(req.Password, u.PasswordHash) {
		writeErr(w, http.StatusUnauthorized, "email atau password salah")
		return
	}
	pair, err := s.tokens.IssuePair(r.Context(), u, "", req.DeviceLabel)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal membuat sesi")
		return
	}
	prof, _ := s.db.GetProfile(r.Context(), u.ID)
	s.setRefreshCookie(w, r, pair.RefreshToken)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":    u,
		"profile": prof,
		"tokens":  pair,
	})
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
		DeviceLabel  string `json:"deviceLabel"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&req)
	rawRefresh := strings.TrimSpace(req.RefreshToken)
	if rawRefresh == "" {
		if ck, err := r.Cookie(refreshCookieName); err == nil {
			rawRefresh = strings.TrimSpace(ck.Value)
		}
	}
	if rawRefresh == "" {
		writeErr(w, http.StatusUnauthorized, "refresh token tidak ditemukan")
		return
	}
	pair, u, err := s.tokens.Rotate(r.Context(), rawRefresh, req.DeviceLabel)
	if err != nil {
		s.clearRefreshCookie(w, r)
		writeErr(w, http.StatusUnauthorized, "sesi kedaluwarsa, silakan login kembali")
		return
	}
	s.setRefreshCookie(w, r, pair.RefreshToken)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":   u,
		"tokens": pair,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	_ = json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&req)
	rawRefresh := strings.TrimSpace(req.RefreshToken)
	if rawRefresh == "" {
		if ck, err := r.Cookie(refreshCookieName); err == nil {
			rawRefresh = strings.TrimSpace(ck.Value)
		}
	}
	_ = s.tokens.Revoke(r.Context(), rawRefresh)
	s.clearRefreshCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (s *Server) handleGoogleStart(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	target, err := s.google.StartURL(q.Get("platform"), q.Get("code_challenge"), q.Get("return_url"))
	if err != nil {
		writeErr(w, http.StatusServiceUnavailable, err.Error())
		return
	}
	http.Redirect(w, r, target, http.StatusFound)
}

func (s *Server) handleGoogleCallback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if errParam := q.Get("error"); errParam != "" {
		http.Error(w, "Login Google dibatalkan: "+errParam, http.StatusBadRequest)
		return
	}
	redirectURL, err := s.google.HandleCallback(r.Context(), q.Get("state"), q.Get("code"))
	if err != nil {
		http.Error(w, "Gagal verifikasi login Google: "+err.Error(), http.StatusBadRequest)
		return
	}
	http.Redirect(w, r, redirectURL, http.StatusFound)
}

func (s *Server) handleOAuthExchange(w http.ResponseWriter, r *http.Request) {
	var req struct {
		AuthCode     string `json:"authCode"`
		CodeVerifier string `json:"codeVerifier"`
		DeviceLabel  string `json:"deviceLabel"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "format request tidak valid")
		return
	}
	userID, err := s.google.ConsumeExchangeCode(req.AuthCode, req.CodeVerifier)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, err.Error())
		return
	}
	u, err := s.db.GetUserByID(r.Context(), userID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "akun tidak ditemukan")
		return
	}
	pair, err := s.tokens.IssuePair(r.Context(), u, "", req.DeviceLabel)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal membuat sesi")
		return
	}
	prof, _ := s.db.GetProfile(r.Context(), u.ID)
	s.setRefreshCookie(w, r, pair.RefreshToken)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":    u,
		"profile": prof,
		"tokens":  pair,
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	u, err := s.db.GetUserByID(r.Context(), claims.Subject)
	if err != nil {
		writeErr(w, http.StatusNotFound, "user not found")
		return
	}
	prof, _ := s.db.GetProfile(r.Context(), u.ID)
	writeJSON(w, http.StatusOK, map[string]any{
		"user":    u,
		"profile": prof,
	})
}

func (s *Server) handleSyncPull(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	sinceMs, _ := strconv.ParseInt(r.URL.Query().Get("sinceMs"), 10, 64)
	ctx := r.Context()

	prof, _ := s.db.GetProfile(ctx, claims.Subject)
	activities, _ := s.db.ListActivitiesSince(ctx, claims.Subject, sinceMs)
	routes, _ := s.db.ListCustomRoutesSince(ctx, claims.Subject, sinceMs)
	locations, _ := s.db.ListSavedLocationsSince(ctx, claims.Subject, sinceMs)
	workouts, _ := s.db.ListWorkoutsSince(ctx, claims.Subject, sinceMs)
	plans, _ := s.db.ListPlansSince(ctx, claims.Subject, sinceMs)

	writeJSON(w, http.StatusOK, map[string]any{
		"serverTimeMs":   time.Now().UnixMilli(),
		"profile":        prof,
		"activities":     activities,
		"customRoutes":   routes,
		"savedLocations": locations,
		"workouts":       workouts,
		"trainingPlans":  plans,
	})
}

func (s *Server) handleSyncPush(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	var req struct {
		Profile        *store.RiderProfile    `json:"profile,omitempty"`
		Activities     []store.ActivityRecord `json:"activities,omitempty"`
		CustomRoutes   []store.CustomRoute    `json:"customRoutes,omitempty"`
		SavedLocations []store.SavedLocation  `json:"savedLocations,omitempty"`
		Workouts       []store.SyncBlobItem   `json:"workouts,omitempty"`
		TrainingPlans  []store.SyncBlobItem   `json:"trainingPlans,omitempty"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 12*1024*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "payload sync tidak valid")
		return
	}
	ctx := r.Context()
	applied := 0
	type syncFail struct {
		EntityType string `json:"entityType"`
		ID         string `json:"id"`
		Error      string `json:"error"`
	}
	confirmedProfile := false
	confirmedActs := make([]string, 0, len(req.Activities))
	confirmedRoutes := make([]string, 0, len(req.CustomRoutes))
	confirmedLocs := make([]string, 0, len(req.SavedLocations))
	confirmedWorkouts := make([]string, 0, len(req.Workouts))
	confirmedPlans := make([]string, 0, len(req.TrainingPlans))
	failed := make([]syncFail, 0)

	if req.Profile != nil {
		type garagePrefs struct {
			Updated int64 `json:"garageUpdatedAt"`
		}
		var incoming garagePrefs
		if len(req.Profile.PrefsJSON) >= 4096 || (len(req.Profile.PrefsJSON) > 0 && json.Unmarshal(req.Profile.PrefsJSON, &incoming) != nil) {
			writeErr(w, http.StatusBadRequest, "prefsJson harus kurang dari 4 KB")
			return
		}
		// Preserve the newest Garage even when a fresh device pushes its default profile first.
		previous, readErr := s.db.GetProfile(ctx, claims.Subject)
		if readErr != nil && !errors.Is(readErr, store.ErrNotFound) {
			writeErr(w, http.StatusInternalServerError, "Gagal membaca profil")
			return
		}
		if previous != nil {
			var stored garagePrefs
			if json.Unmarshal(previous.PrefsJSON, &stored) == nil && stored.Updated > incoming.Updated {
				req.Profile.PrefsJSON = previous.PrefsJSON
				req.Profile.JerseyColor = previous.JerseyColor
				req.Profile.BikeColor = previous.BikeColor
			} else if incoming.Updated > stored.Updated && req.Profile.UpdatedAtMs < previous.UpdatedAtMs {
				previous.PrefsJSON = req.Profile.PrefsJSON
				previous.JerseyColor = req.Profile.JerseyColor
				previous.BikeColor = req.Profile.BikeColor
				req.Profile = previous
			}
		}
		req.Profile.UserID = claims.Subject
		if req.Profile.UpdatedAtMs == 0 {
			req.Profile.UpdatedAtMs = time.Now().UnixMilli()
		}
		if err := s.db.UpsertProfile(ctx, req.Profile); err == nil {
			applied++
			confirmedProfile = true
		} else {
			failed = append(failed, syncFail{EntityType: "profile", ID: claims.Subject, Error: err.Error()})
		}
	}
	for i := range req.Activities {
		a := &req.Activities[i]
		a.UserID = claims.Subject
		if a.ID == "" {
			failed = append(failed, syncFail{EntityType: "activity", ID: "", Error: "missing id"})
			continue
		}
		if a.SensorSource != "virtual_simulator" {
			a.SensorSource = "ble_hardware"
		}
		if err := s.db.UpsertActivity(ctx, a); err == nil {
			applied++
			confirmedActs = append(confirmedActs, a.ID)
		} else {
			failed = append(failed, syncFail{EntityType: "activity", ID: a.ID, Error: err.Error()})
		}
	}
	for i := range req.CustomRoutes {
		rt := &req.CustomRoutes[i]
		rt.UserID = claims.Subject
		if rt.ID == "" {
			failed = append(failed, syncFail{EntityType: "route", ID: "", Error: "missing id"})
			continue
		}
		if err := s.db.UpsertCustomRoute(ctx, rt); err == nil {
			applied++
			confirmedRoutes = append(confirmedRoutes, rt.ID)
		} else {
			failed = append(failed, syncFail{EntityType: "route", ID: rt.ID, Error: err.Error()})
		}
	}
	for i := range req.SavedLocations {
		loc := &req.SavedLocations[i]
		loc.UserID = claims.Subject
		if loc.ID == "" {
			failed = append(failed, syncFail{EntityType: "location", ID: "", Error: "missing id"})
			continue
		}
		if err := s.db.UpsertSavedLocation(ctx, loc); err == nil {
			applied++
			confirmedLocs = append(confirmedLocs, loc.ID)
		} else {
			failed = append(failed, syncFail{EntityType: "location", ID: loc.ID, Error: err.Error()})
		}
	}
	for i := range req.Workouts {
		wk := &req.Workouts[i]
		wk.UserID = claims.Subject
		if wk.ID == "" {
			failed = append(failed, syncFail{EntityType: "workout", ID: "", Error: "missing id"})
			continue
		}
		if err := s.db.UpsertWorkout(ctx, wk); err == nil {
			applied++
			confirmedWorkouts = append(confirmedWorkouts, wk.ID)
		} else {
			failed = append(failed, syncFail{EntityType: "workout", ID: wk.ID, Error: err.Error()})
		}
	}
	for i := range req.TrainingPlans {
		pl := &req.TrainingPlans[i]
		pl.UserID = claims.Subject
		if pl.ID == "" {
			failed = append(failed, syncFail{EntityType: "plan", ID: "", Error: "missing id"})
			continue
		}
		if err := s.db.UpsertPlan(ctx, pl); err == nil {
			applied++
			confirmedPlans = append(confirmedPlans, pl.ID)
		} else {
			failed = append(failed, syncFail{EntityType: "plan", ID: pl.ID, Error: err.Error()})
		}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           len(failed) == 0,
		"applied":      applied,
		"serverTimeMs": time.Now().UnixMilli(),
		"confirmed": map[string]any{
			"profile":        confirmedProfile,
			"activities":     confirmedActs,
			"customRoutes":   confirmedRoutes,
			"savedLocations": confirmedLocs,
			"workouts":       confirmedWorkouts,
			"trainingPlans":  confirmedPlans,
		},
		"failed": failed,
	})
}

func (s *Server) handleUploadTelemetry(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	actID := sanitizeID(r.PathValue("id"))
	if actID == "" {
		writeErr(w, http.StatusBadRequest, "activity id invalid")
		return
	}
	relDir := filepath.Join("activities", sanitizeID(claims.Subject))
	fullDir := filepath.Join(s.cfg.DataDir, relDir)
	if err := os.MkdirAll(fullDir, 0o755); err != nil {
		writeErr(w, http.StatusInternalServerError, "storage error")
		return
	}
	relPath := filepath.Join(relDir, actID+".json.gz")
	fullPath := filepath.Join(s.cfg.DataDir, relPath)
	out, err := os.Create(fullPath)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to create file")
		return
	}
	defer out.Close()

	limited := io.LimitReader(r.Body, 16*1024*1024)
	if strings.EqualFold(r.Header.Get("Content-Encoding"), "gzip") {
		if _, err := io.Copy(out, limited); err != nil {
			writeErr(w, http.StatusInternalServerError, "write error")
			return
		}
	} else {
		gz := gzip.NewWriter(out)
		if _, err := io.Copy(gz, limited); err != nil {
			_ = gz.Close()
			writeErr(w, http.StatusInternalServerError, "compress error")
			return
		}
		_ = gz.Close()
	}

	_ = s.db.SetActivityTelemetryPath(r.Context(), claims.Subject, actID, relPath)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "activityId": actID})
}

func (s *Server) handleDownloadTelemetry(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	actID := sanitizeID(r.PathValue("id"))
	act, err := s.db.GetActivity(r.Context(), claims.Subject, actID)
	if err != nil || act.TelemetryPath == "" {
		writeErr(w, http.StatusNotFound, "telemetry not found")
		return
	}
	fullPath := filepath.Join(s.cfg.DataDir, act.TelemetryPath)
	f, err := os.Open(fullPath)
	if err != nil {
		writeErr(w, http.StatusNotFound, "telemetry file missing")
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Encoding", "gzip")
	_, _ = io.Copy(w, f)
}

func (s *Server) handleActiveWorlds(w http.ResponseWriter, r *http.Request) {
	worlds := s.hub.ActiveWorlds()
	writeJSON(w, http.StatusOK, map[string]any{
		"totalHumans": s.hub.TotalOnlineHumans(),
		"rooms":       worlds,
		"pelotons":    s.pelotons.ListInfos(),
	})
}

func (s *Server) handleListPelotons(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"botsPerPeloton": peloton.BotsPerPeloton,
		"pelotons":       s.pelotons.ListInfos(),
	})
}

func (s *Server) handleJoinPeloton(w http.ResponseWriter, r *http.Request) {
	tierID := r.PathValue("tierId")
	info, ok := s.pelotons.GetTierInfo(tierID)
	if !ok {
		writeErr(w, http.StatusNotFound, "peloton tier tidak ditemukan")
		return
	}
	// Spawn right inside the drafting pocket (~4m behind the RoboPacer leader)
	spawnDist := info.LeadDistanceM - 4.0
	if spawnDist < 0 {
		spawnDist = 0
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"peloton":       info,
		"spawnDistM":    spawnDist,
		"matchSpeedKmh": info.CurrentSpeedKmh,
		"roomId":        info.RoomID,
		"wind":          info.Wind,
	})
}

func (s *Server) handleCreateGroup(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	var req struct {
		Title         string          `json:"title"`
		RouteID       string          `json:"routeId"`
		RouteSnapshot json.RawMessage `json:"routeSnapshot"`
		Visibility    string          `json:"visibility"`
		KeepTogether  bool            `json:"keepTogether"`
		IncludePacer  bool            `json:"includePacer"`
		PacerTierID   string          `json:"pacerTierId"`
		WindSpeedKmh  float64         `json:"windSpeedKmh"`
		WindFromDeg   float64         `json:"windFromDeg"`
		MaxRiders     int             `json:"maxRiders"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 4*1024*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "format group ride tidak valid")
		return
	}
	title := strings.TrimSpace(req.Title)
	if title == "" {
		title = "Gowes Bareng Bandung"
	}
	vis := "private"
	if req.Visibility == "public" {
		vis = "public"
	}
	maxR := req.MaxRiders
	if maxR < 2 || maxR > 200 {
		maxR = 50
	}
	if len(req.RouteSnapshot) == 0 {
		req.RouteSnapshot = json.RawMessage(`{}`)
	}
	prof, _ := s.db.GetProfile(r.Context(), claims.Subject)
	jersey := "#06b6d4"
	hostName := claims.DisplayName
	if prof != nil {
		jersey = prof.JerseyColor
		hostName = prof.Name
	}

	now := time.Now().UTC()
	var g *store.GroupRide
	for attempt := 0; attempt < 5; attempt++ {
		code := generateRoomCode()
		cand := &store.GroupRide{
			ID:            uuid.NewString(),
			RoomCode:      code,
			HostUserID:    claims.Subject,
			HostName:      hostName,
			Title:         title,
			RouteID:       req.RouteID,
			RouteSnapshot: req.RouteSnapshot,
			Visibility:    vis,
			KeepTogether:  req.KeepTogether,
			IncludePacer:  req.IncludePacer,
			PacerTierID:   req.PacerTierID,
			WindSpeedKmh:  req.WindSpeedKmh,
			WindFromDeg:   req.WindFromDeg,
			Status:        "lobby",
			MaxRiders:     maxR,
			CreatedAt:     now,
			Members: []store.GroupRideMember{
				{
					GroupID:     "",
					UserID:      claims.Subject,
					DisplayName: hostName,
					JerseyColor: jersey,
					IsReady:     true,
					JoinedAt:    now,
				},
			},
		}
		cand.Members[0].GroupID = cand.ID
		if err := s.db.CreateGroupRide(r.Context(), cand); err == nil {
			g = cand
			break
		}
	}
	if g == nil {
		writeErr(w, http.StatusInternalServerError, "gagal membuat kode room")
		return
	}
	s.hub.SetGroupRoomConfig("group:"+g.RoomCode, realtime.GroupRoomConfig{
		WindSpeedKmh: g.WindSpeedKmh,
		WindFromDeg:  g.WindFromDeg,
		KeepTogether: g.KeepTogether,
		RouteID:      g.RouteID,
	})
	writeJSON(w, http.StatusCreated, g)
}

func (s *Server) handleListGroups(w http.ResponseWriter, r *http.Request) {
	list, err := s.db.ListPublicGroupRides(r.Context())
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal memuat group ride")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"groups": list})
}

func (s *Server) handleGetGroup(w http.ResponseWriter, r *http.Request) {
	code := strings.ToUpper(strings.TrimSpace(r.PathValue("code")))
	g, err := s.db.GetGroupRideByCode(r.Context(), code)
	if err != nil {
		writeErr(w, http.StatusNotFound, "kode group ride tidak ditemukan")
		return
	}
	writeJSON(w, http.StatusOK, g)
}

func (s *Server) handleJoinGroup(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	code := strings.ToUpper(strings.TrimSpace(r.PathValue("code")))
	g, err := s.db.GetGroupRideByCode(r.Context(), code)
	if err != nil {
		writeErr(w, http.StatusNotFound, "kode group ride tidak ditemukan")
		return
	}
	prof, _ := s.db.GetProfile(r.Context(), claims.Subject)
	jersey := "#06b6d4"
	name := claims.DisplayName
	if prof != nil {
		jersey = prof.JerseyColor
		name = prof.Name
	}
	_ = s.db.JoinGroupRide(r.Context(), g.ID, store.GroupRideMember{
		GroupID:     g.ID,
		UserID:      claims.Subject,
		DisplayName: name,
		JerseyColor: jersey,
		IsReady:     false,
		JoinedAt:    time.Now().UTC(),
	})
	updated, _ := s.db.GetGroupRideByCode(r.Context(), code)
	if updated != nil {
		s.hub.SetGroupRoomConfig("group:"+updated.RoomCode, realtime.GroupRoomConfig{
			WindSpeedKmh: updated.WindSpeedKmh,
			WindFromDeg:  updated.WindFromDeg,
			KeepTogether: updated.KeepTogether,
			RouteID:      updated.RouteID,
		})
	}
	writeJSON(w, http.StatusOK, updated)
}

func (s *Server) handleStartGroup(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	code := strings.ToUpper(strings.TrimSpace(r.PathValue("code")))
	g, err := s.db.GetGroupRideByCode(r.Context(), code)
	if err != nil {
		writeErr(w, http.StatusNotFound, "kode group ride tidak ditemukan")
		return
	}
	if g.HostUserID != claims.Subject {
		writeErr(w, http.StatusForbidden, "hanya host yang dapat memulai group ride")
		return
	}
	const countdownSec = 5
	startAt := time.Now().UTC().Add(countdownSec * time.Second)
	startAtMs := startAt.UnixMilli()
	_ = s.db.UpdateGroupRideStatus(r.Context(), g.ID, "countdown", nil)
	roomID := "group:" + code
	s.hub.SetGroupRoomConfig(roomID, realtime.GroupRoomConfig{
		WindSpeedKmh: g.WindSpeedKmh,
		WindFromDeg:  g.WindFromDeg,
		KeepTogether: g.KeepTogether,
		RouteID:      g.RouteID,
	})
	s.hub.BroadcastGroupEvent(roomID, realtime.GroupEventMsg{
		Status:       "countdown",
		CountdownSec: countdownSec,
		StartAtMs:    startAtMs,
		KeepTogether: g.KeepTogether,
	})

	groupID := g.ID
	keepTogether := g.KeepTogether
	go func() {
		time.Sleep(countdownSec * time.Second)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		started := time.Now().UTC()
		_ = s.db.UpdateGroupRideStatus(ctx, groupID, "active", &started)
		s.hub.BroadcastGroupEvent(roomID, realtime.GroupEventMsg{
			Status:       "active",
			StartAtMs:    startAtMs,
			KeepTogether: keepTogether,
		})
	}()

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":           true,
		"status":       "countdown",
		"countdownSec": countdownSec,
		"startAtMs":    startAtMs,
		"roomId":       roomID,
	})
}

func (s *Server) handleListSegments(w http.ResponseWriter, r *http.Request) {
	routeID := r.URL.Query().Get("routeId")
	list, err := s.db.ListSegments(r.Context(), routeID)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal memuat segmen KOM")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"segments": list})
}

func (s *Server) handleSegmentLeaderboard(w http.ResponseWriter, r *http.Request) {
	segID := r.PathValue("id")
	seg, err := s.db.GetSegment(r.Context(), segID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "segmen tidak ditemukan")
		return
	}
	verifiedOnly := r.URL.Query().Get("verifiedOnly") != "false"
	period := r.URL.Query().Get("period")
	var since *time.Time
	now := time.Now().UTC()
	if period == "week" {
		t := now.Add(-7 * 24 * time.Hour)
		since = &t
	} else if period == "month" {
		t := now.Add(-30 * 24 * time.Hour)
		since = &t
	}
	entries, err := s.db.GetSegmentLeaderboard(r.Context(), segID, verifiedOnly, since, 50)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal memuat leaderboard")
		return
	}
	var myBest *store.SegmentEffort
	if hdr := r.Header.Get("Authorization"); strings.HasPrefix(hdr, "Bearer ") {
		if claims, err := s.tokens.ParseAccess(strings.TrimSpace(strings.TrimPrefix(hdr, "Bearer "))); err == nil {
			if b, err := s.db.GetUserBestSegmentEffort(r.Context(), segID, claims.Subject, verifiedOnly); err == nil {
				myBest = b
			}
		}
	}
	var komTimeSec float64
	if len(entries) > 0 {
		komTimeSec = entries[0].ElapsedSec
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"segment":      seg,
		"verifiedOnly": verifiedOnly,
		"entries":      entries,
		"komTimeSec":   komTimeSec,
		"myBest":       myBest,
	})
}

func (s *Server) handleSubmitSegmentEffort(w http.ResponseWriter, r *http.Request) {
	claims := auth.ClaimsFromContext(r.Context())
	segID := r.PathValue("id")
	seg, err := s.db.GetSegment(r.Context(), segID)
	if err != nil {
		writeErr(w, http.StatusNotFound, "segmen tidak ditemukan")
		return
	}
	var req struct {
		ActivityID    string   `json:"activityId"`
		ElapsedSec    float64  `json:"elapsedSec"`
		AvgPowerW     float64  `json:"avgPowerW"`
		AvgWkg        float64  `json:"avgWkg"`
		AvgHRBpm      *float64 `json:"avgHrBpm,omitempty"`
		AvgSpeedKmh   float64  `json:"avgSpeedKmh"`
		WindSpeedKmh  float64  `json:"windSpeedKmh"`
		AvgHeadwindMs float64  `json:"avgHeadwindMs"`
		SensorSource  string   `json:"sensorSource"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 8*1024)).Decode(&req); err != nil {
		writeErr(w, http.StatusBadRequest, "format effort tidak valid")
		return
	}
	if req.SensorSource != "virtual_simulator" {
		req.SensorSource = "ble_hardware"
	}
	serverWind := s.pelotons.GetWorldWind(seg.RouteID)
	val := segments.ValidateEffort(*seg, req.SensorSource, req.ElapsedSec, req.AvgPowerW, req.AvgWkg, req.AvgHeadwindMs, serverWind.GustKmh)
	effort := &store.SegmentEffort{
		ID:           uuid.NewString(),
		SegmentID:    segID,
		UserID:       claims.Subject,
		ActivityID:   req.ActivityID,
		ElapsedSec:   req.ElapsedSec,
		AvgPowerW:    req.AvgPowerW,
		AvgWkg:       req.AvgWkg,
		AvgHRBpm:     req.AvgHRBpm,
		AvgSpeedKmh:  req.AvgSpeedKmh,
		WindSpeedKmh: req.WindSpeedKmh,
		SensorSource: req.SensorSource,
		IsVerified:   val.IsVerified,
		RejectReason: val.Reason,
		RecordedAt:   time.Now().UTC(),
	}
	if err := s.db.CreateSegmentEffort(r.Context(), effort); err != nil {
		writeErr(w, http.StatusInternalServerError, "gagal menyimpan effort")
		return
	}
	writeJSON(w, http.StatusCreated, effort)
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	token := q.Get("token")
	if token == "" {
		writeErr(w, http.StatusUnauthorized, "missing ws token")
		return
	}
	claims, err := s.tokens.ParseAccess(token)
	if err != nil {
		writeErr(w, http.StatusUnauthorized, "invalid ws token")
		return
	}
	roomID := q.Get("room")
	s.hub.HandleConnection(w, r, claims.Subject, claims.DisplayName, roomID)
}

func generateRoomCode() string {
	const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	b := make([]byte, 6)
	for i := range b {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(chars))))
		if err != nil {
			b[i] = chars[i%len(chars)]
		} else {
			b[i] = chars[n.Int64()]
		}
	}
	return string(b)
}

func sanitizeID(raw string) string {
	var b strings.Builder
	for _, r := range raw {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func EnsureSeeded(ctx context.Context, db store.Store) error {
	return db.SeedSegments(ctx, segments.PresetBandungSegments())
}

func WriteStartupBanner(cfg config.Config, mode string) {
	fmt.Printf("[TrainingBike Server] mode=%s addr=%s:%d googleOAuth=%v pelotonTiers=7 botsPerPeloton=%d worldBots=%d\n",
		mode, cfg.Host, cfg.Port, cfg.GoogleOAuthEnabled(), peloton.BotsPerPeloton, cfg.WorldBotCount)
}
