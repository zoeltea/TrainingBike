package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"trainingbike-server/internal/config"
	"trainingbike-server/internal/peloton"
	"trainingbike-server/internal/realtime"
	"trainingbike-server/internal/store"
)

func newTestServer(t *testing.T) (*httptest.Server, *realtime.Hub, *peloton.Manager) {
	t.Helper()
	st := store.NewMemoryStore()
	if err := EnsureSeeded(context.Background(), st); err != nil {
		t.Fatal(err)
	}
	hub := realtime.NewHub([]string{"http://localhost:5173"})
	pm := peloton.NewManager(hub.RoomHumanCount)
	hub.AttachPelotons(pm)
	pm.Start()
	hub.Start()
	t.Cleanup(func() {
		pm.Stop()
		hub.Stop()
	})

	cfg := config.Config{
		Host:                "127.0.0.1",
		Port:                0,
		AppBaseURL:          "http://localhost:5173",
		AllowedOrigins:      []string{"http://localhost:5173"},
		DataDir:             t.TempDir(),
		JWTSecret:           []byte("0123456789abcdef0123456789abcdef"),
		MaxArgon2Concurrent: 2,
	}
	srv := NewServer(cfg, st, hub, pm)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)
	return ts, hub, pm
}

func doJSON(t *testing.T, method, url, token string, body any) (*http.Response, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		_ = json.NewEncoder(&buf).Encode(body)
	}
	req, _ := http.NewRequest(method, url, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	out := map[string]any{}
	_ = json.NewDecoder(res.Body).Decode(&out)
	return res, out
}

func TestEndToEndAuthSyncPelotonGroupAndKOM(t *testing.T) {
	ts, _, _ := newTestServer(t)

	// 1. Health & 7-tier RoboPacer pelotons (each with 8 permanent bots)
	res, health := doJSON(t, "GET", ts.URL+"/api/v1/healthz", "", nil)
	if res.StatusCode != 200 || health["status"] != "ok" {
		t.Fatalf("unexpected health: %d %v", res.StatusCode, health)
	}

	res, pData := doJSON(t, "GET", ts.URL+"/api/v1/pelotons", "", nil)
	if res.StatusCode != 200 {
		t.Fatalf("pelotons failed: %d", res.StatusCode)
	}
	plist := pData["pelotons"].([]any)
	if len(plist) != 7 {
		t.Fatalf("expected 7 peloton tiers, got %d", len(plist))
	}
	first := plist[0].(map[string]any)
	if int(first["botCount"].(float64)) != 8 {
		t.Fatalf("expected 8 permanent bots per peloton, got %v", first["botCount"])
	}

	// 2. Register, Login, Token Rotation & Reuse Detection
	res, reg := doJSON(t, "POST", ts.URL+"/api/v1/auth/register", "", map[string]any{
		"email":       "arya@bandung.cc",
		"password":    "StrongPass123!",
		"displayName": "Arya Bandung",
	})
	if res.StatusCode != 201 {
		t.Fatalf("register failed: %d %v", res.StatusCode, reg)
	}
	tokMap := reg["tokens"].(map[string]any)
	access := tokMap["accessToken"].(string)
	refresh1 := tokMap["refreshToken"].(string)

	// Rotate refresh token once
	res, rot := doJSON(t, "POST", ts.URL+"/api/v1/auth/refresh", "", map[string]any{
		"refreshToken": refresh1,
	})
	if res.StatusCode != 200 {
		t.Fatalf("refresh rotate failed: %d", res.StatusCode)
	}
	refresh2 := rot["tokens"].(map[string]any)["refreshToken"].(string)

	// Reusing old refresh1 MUST fail and revoke family (so refresh2 also revoked)
	res, _ = doJSON(t, "POST", ts.URL+"/api/v1/auth/refresh", "", map[string]any{"refreshToken": refresh1})
	if res.StatusCode != 401 {
		t.Fatalf("expected 401 on reused refresh token, got %d", res.StatusCode)
	}
	res, _ = doJSON(t, "POST", ts.URL+"/api/v1/auth/refresh", "", map[string]any{"refreshToken": refresh2})
	if res.StatusCode != 401 {
		t.Fatalf("expected family revocation on refresh2, got %d", res.StatusCode)
	}

	// 3. Sync Push & Pull with per-entity confirmation & partial failure reporting
	res, pushResp := doJSON(t, "POST", ts.URL+"/api/v1/sync/push", access, map[string]any{
		"savedLocations": []map[string]any{
			{"id": "loc-1", "name": "Surapati Core", "region": "timur", "lat": -6.9009, "lon": 107.6495, "createdAt": time.Now().UnixMilli()},
			{"id": "", "name": "Invalid Missing ID", "region": "timur", "lat": -6.9, "lon": 107.6, "createdAt": time.Now().UnixMilli()},
		},
	})
	if res.StatusCode != 200 {
		t.Fatalf("sync push failed: %d", res.StatusCode)
	}
	confirmed := pushResp["confirmed"].(map[string]any)
	confirmedLocs := confirmed["savedLocations"].([]any)
	failedList := pushResp["failed"].([]any)
	if len(confirmedLocs) != 1 || confirmedLocs[0] != "loc-1" || len(failedList) != 1 {
		t.Fatalf("expected partial confirmation (1 ok, 1 failed), got %v", pushResp)
	}
	res, pull := doJSON(t, "GET", ts.URL+"/api/v1/sync/pull?sinceMs=0", access, nil)
	if res.StatusCode != 200 || len(pull["savedLocations"].([]any)) != 1 {
		t.Fatalf("sync pull mismatch: %v", pull)
	}

	// 4. WebSocket Peloton Join: verify welcome reports 8 bots + 1 human = 9 total pack!
	wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + "/ws/ride?token=" + access + "&room=peloton:pacer-25"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial failed: %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "ok")

	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("ws welcome read failed: %v", err)
	}
	var welcome realtime.WelcomeMsg
	if err := json.Unmarshal(data, &welcome); err != nil {
		t.Fatal(err)
	}
	if welcome.BotCount != 8 || welcome.TotalHumans != 1 || welcome.TotalPackCount != 9 {
		t.Fatalf("unexpected peloton pack counts: %+v", welcome)
	}

	// Wait for first 350ms batch containing all 8 peloton bots
	_, bData, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("ws batch read failed: %v", err)
	}
	var batch realtime.BatchMsg
	if err := json.Unmarshal(bData, &batch); err != nil {
		t.Fatal(err)
	}
	if len(batch.Bots) != 8 {
		t.Fatalf("expected 8 bots in batch, got %d", len(batch.Bots))
	}

	appearance := peloton.AppearanceCompact{1, 10, 7, 3, 2, 5, 0, 0, 0, 1, 1, 1, 0x242b45, 0xffffff, 0xffffff, 0x191e27}
	join, err := json.Marshal(realtime.ClientMsg{App: &appearance, Type: "join"})
	if err != nil {
		t.Fatal(err)
	}
	if err = conn.Write(ctx, websocket.MessageText, join); err != nil {
		t.Fatal(err)
	}
	found := false
	for attempt := 0; attempt < 5 && !found; attempt++ {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var next realtime.BatchMsg
		if err = json.Unmarshal(data, &next); err != nil {
			t.Fatal(err)
		}
		for _, r := range next.Riders {
			if r.App != nil && *r.App == appearance {
				found = true
			}
		}
	}
	if !found || batch.Bots[0].App[0] != 1 {
		t.Fatal("missing rider or bot appearance")
	}

	// 5. Group Ride Create -> Join -> Start
	res, grp := doJSON(t, "POST", ts.URL+"/api/v1/groups", access, map[string]any{
		"title":        "Minggu Pagi Lembang",
		"routeId":      "preset-rshs-lembang",
		"visibility":   "public",
		"keepTogether": true,
		"windSpeedKmh": 14,
	})
	if res.StatusCode != 201 {
		t.Fatalf("group create failed: %d %v", res.StatusCode, grp)
	}
	code := grp["roomCode"].(string)
	if len(code) != 6 {
		t.Fatalf("expected 6-char room code, got %q", code)
	}
	res, startResp := doJSON(t, "POST", ts.URL+"/api/v1/groups/"+code+"/start", access, nil)
	if res.StatusCode != 200 || startResp["status"] != "countdown" {
		t.Fatalf("group start failed or did not enter countdown: %d %v", res.StatusCode, startResp)
	}
	// Verify DB status is strictly 'countdown' right after start (not prematurely 'active'!)
	res, grpAfterStart := doJSON(t, "GET", ts.URL+"/api/v1/groups/"+code, access, nil)
	if res.StatusCode != 200 || grpAfterStart["status"] != "countdown" {
		t.Fatalf("expected group status 'countdown' during countdown window, got %v", grpAfterStart["status"])
	}

	// 6. KOM Segment Anti-Cheat Verification (verified hardware vs simulator / headwind cheat)
	res, hwEff := doJSON(t, "POST", ts.URL+"/api/v1/segments/seg-ledeng-lembang/efforts", access, map[string]any{
		"activityId": "act-hw-1", "elapsedSec": 1520, "avgPowerW": 215, "avgWkg": 3.07,
		"avgSpeedKmh": 16.1, "windSpeedKmh": 5, "avgHeadwindMs": 1.2, "sensorSource": "ble_hardware",
	})
	if res.StatusCode != 201 || hwEff["isVerified"] != true {
		t.Fatalf("expected verified hardware effort, got %v", hwEff)
	}
	res, simEff := doJSON(t, "POST", ts.URL+"/api/v1/segments/seg-ledeng-lembang/efforts", access, map[string]any{
		"activityId": "act-sim-1", "elapsedSec": 900, "avgPowerW": 350, "avgWkg": 5.0,
		"avgSpeedKmh": 27.1, "windSpeedKmh": 0, "avgHeadwindMs": 0, "sensorSource": "virtual_simulator",
	})
	if res.StatusCode != 201 || simEff["isVerified"] != false {
		t.Fatalf("expected rejected simulator effort, got %v", simEff)
	}
	// Impossible time riding into a strong headwind must be rejected even with plausible W/kg!
	res, headwindCheat := doJSON(t, "POST", ts.URL+"/api/v1/segments/seg-ledeng-lembang/efforts", access, map[string]any{
		"activityId": "act-hw-cheat", "elapsedSec": 500, "avgPowerW": 350, "avgWkg": 5.0,
		"avgSpeedKmh": 48.8, "windSpeedKmh": 25, "avgHeadwindMs": 6.9, "sensorSource": "ble_hardware",
	})
	if res.StatusCode != 201 || headwindCheat["isVerified"] != false {
		t.Fatalf("expected rejected headwind speed-cheat effort, got %v", headwindCheat)
	}
	res, cheatEff := doJSON(t, "POST", ts.URL+"/api/v1/segments/seg-ledeng-lembang/efforts", access, map[string]any{
		"activityId": "act-cheat-1", "elapsedSec": 600, "avgPowerW": 650, "avgWkg": 9.3,
		"avgSpeedKmh": 40.7, "windSpeedKmh": 0, "avgHeadwindMs": 0, "sensorSource": "ble_hardware",
	})
	if res.StatusCode != 201 || cheatEff["isVerified"] != false {
		t.Fatalf("expected rejected superhuman effort, got %v", cheatEff)
	}

	res, lb := doJSON(t, "GET", ts.URL+"/api/v1/segments/seg-ledeng-lembang/leaderboard?verifiedOnly=true", access, nil)
	entries := lb["entries"].([]any)
	if res.StatusCode != 200 || len(entries) != 1 || lb["myBest"] == nil {
		t.Fatalf("expected 1 verified KOM entry + myBest, got %d %v", len(entries), lb)
	}
}

func TestAeroWindAndDraftPhysics(t *testing.T) {
	soloCalm := peloton.SolveSpeedMs(peloton.AeroParams{
		PowerW: 200, GradePct: 0, RiderWeight: 70, BikeWeight: 8.5, CdA: 0.32, Crr: 0.004,
	}) * 3.6
	headwindSolo := peloton.SolveSpeedMs(peloton.AeroParams{
		PowerW: 200, GradePct: 0, RiderWeight: 70, BikeWeight: 8.5, CdA: 0.32, Crr: 0.004, HeadwindMs: 20.0 / 3.6,
	}) * 3.6
	headwindDraft := peloton.SolveSpeedMs(peloton.AeroParams{
		PowerW: 200, GradePct: 0, RiderWeight: 70, BikeWeight: 8.5, CdA: 0.32, Crr: 0.004, HeadwindMs: 20.0 / 3.6, DraftFactor: 0.44,
	}) * 3.6
	tailwindSolo := peloton.SolveSpeedMs(peloton.AeroParams{
		PowerW: 200, GradePct: 0, RiderWeight: 70, BikeWeight: 8.5, CdA: 0.32, Crr: 0.004, HeadwindMs: -20.0 / 3.6,
	}) * 3.6

	if !(headwindSolo < headwindDraft && headwindDraft < soloCalm && soloCalm < tailwindSolo) {
		t.Fatalf("unexpected wind/draft ordering: hwSolo=%.2f hwDraft=%.2f calm=%.2f tw=%.2f",
			headwindSolo, headwindDraft, soloCalm, tailwindSolo)
	}
}
func TestGarageProfileSync(t *testing.T) {
	ts, _, _ := newTestServer(t)
	_, reg := doJSON(t, "POST", ts.URL+"/api/v1/auth/register", "", map[string]any{"email": "garage@example.org", "password": "GarageTest123!", "displayName": "Garage"})
	token := reg["tokens"].(map[string]any)["accessToken"].(string)
	profile := reg["profile"].(map[string]any)
	profile["updatedAt"] = time.Now().UnixMilli() + 100
	prefs := map[string]any{"garageUpdatedAt": 123, "avatar": map[string]string{"hair": "sport_hijab"}, "bikeSetup": map[string]string{"bikeModelId": "cervelo-p5"}}
	push := func(value any) int {
		profile["prefsJson"] = value
		res, _ := doJSON(t, "POST", ts.URL+"/api/v1/sync/push", token, map[string]any{"profile": profile})
		return res.StatusCode
	}
	if push(prefs) != 200 || push(map[string]any{}) != 200 {
		t.Fatal("failed to push profile")
	}
	if push(map[string]string{"padding": strings.Repeat("X", 4096)}) != 400 {
		t.Fatal("oversized prefs accepted")
	}
	_, result := doJSON(t, "GET", ts.URL+"/api/v1/sync/pull?sinceMs=0", token, nil)
	received, _ := json.Marshal(result["profile"].(map[string]any)["prefsJson"])
	expected, _ := json.Marshal(prefs)
	if !bytes.Equal(received, expected) {
		t.Fatalf("garage prefs changed: %s", received)
	}
}
