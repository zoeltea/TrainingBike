package store

import (
	"context"
	"encoding/hex"
	"sort"
	"strings"
	"sync"
	"time"
)

// MemoryStore is a fast thread-safe Store implementation used for unit tests
// and dev/loadtest benchmarks when PostgreSQL is not running.
type MemoryStore struct {
	mu            sync.RWMutex
	users         map[string]User
	usersByEmail  map[string]string
	oauthLinks    map[string]string // provider:sub -> userID
	refreshTokens map[string]RefreshTokenRecord
	profiles      map[string]RiderProfile
	activities    map[string]ActivityRecord // userID:id
	routes        map[string]CustomRoute    // userID:id
	locations     map[string]SavedLocation  // userID:id
	workouts      map[string]SyncBlobItem   // userID:id
	plans         map[string]SyncBlobItem   // userID:id
	groups        map[string]GroupRide      // id
	groupsByCode  map[string]string         // code -> id
	segments         map[string]Segment
	efforts          []SegmentEffort
	worldCustomProps map[string]WorldCustomProp
}

func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		users:            make(map[string]User),
		usersByEmail:     make(map[string]string),
		oauthLinks:       make(map[string]string),
		refreshTokens:    make(map[string]RefreshTokenRecord),
		profiles:         make(map[string]RiderProfile),
		activities:       make(map[string]ActivityRecord),
		routes:           make(map[string]CustomRoute),
		locations:        make(map[string]SavedLocation),
		workouts:         make(map[string]SyncBlobItem),
		plans:            make(map[string]SyncBlobItem),
		groups:           make(map[string]GroupRide),
		groupsByCode:     make(map[string]string),
		segments:         make(map[string]Segment),
		worldCustomProps: make(map[string]WorldCustomProp),
		efforts:       make([]SegmentEffort, 0),
	}
}

func (m *MemoryStore) Close()                 {}
func (m *MemoryStore) Ping(context.Context) error { return nil }

func (m *MemoryStore) CreateUser(_ context.Context, u *User) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	em := strings.ToLower(strings.TrimSpace(u.Email))
	if _, exists := m.usersByEmail[em]; exists {
		return ErrAlreadyExists
	}
	cp := *u
	cp.Email = em
	m.users[cp.ID] = cp
	m.usersByEmail[em] = cp.ID
	if _, ok := m.profiles[cp.ID]; !ok {
		m.profiles[cp.ID] = DefaultProfile(cp.ID, cp.DisplayName)
	}
	return nil
}

func (m *MemoryStore) GetUserByID(_ context.Context, id string) (*User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	u, ok := m.users[id]
	if !ok {
		return nil, ErrNotFound
	}
	return &u, nil
}

func (m *MemoryStore) GetUserByEmail(_ context.Context, email string) (*User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	id, ok := m.usersByEmail[strings.ToLower(strings.TrimSpace(email))]
	if !ok {
		return nil, ErrNotFound
	}
	u := m.users[id]
	return &u, nil
}

func (m *MemoryStore) FindUserByOAuth(_ context.Context, provider, sub string) (*User, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	uid, ok := m.oauthLinks[provider+":"+sub]
	if !ok {
		return nil, ErrNotFound
	}
	u := m.users[uid]
	return &u, nil
}

func (m *MemoryStore) LinkOAuthIdentity(_ context.Context, provider, sub, userID, _ string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.oauthLinks[provider+":"+sub] = userID
	return nil
}

func (m *MemoryStore) MarkEmailVerified(_ context.Context, userID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	u, ok := m.users[userID]
	if !ok {
		return ErrNotFound
	}
	u.EmailVerified = true
	m.users[userID] = u
	return nil
}

func (m *MemoryStore) SaveRefreshToken(_ context.Context, rec *RefreshTokenRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := *rec
	cp.TokenHash = append([]byte(nil), rec.TokenHash...)
	m.refreshTokens[hex.EncodeToString(cp.TokenHash)] = cp
	return nil
}

func (m *MemoryStore) GetRefreshTokenByHash(_ context.Context, hash []byte) (*RefreshTokenRecord, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	rec, ok := m.refreshTokens[hex.EncodeToString(hash)]
	if !ok {
		return nil, ErrNotFound
	}
	cp := rec
	return &cp, nil
}

func (m *MemoryStore) RevokeRefreshTokenByID(_ context.Context, id string, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for k, rec := range m.refreshTokens {
		if rec.ID == id {
			t := at
			rec.RevokedAt = &t
			m.refreshTokens[k] = rec
			return nil
		}
	}
	return ErrNotFound
}

func (m *MemoryStore) RevokeRefreshFamily(_ context.Context, familyID string, at time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	t := at
	for k, rec := range m.refreshTokens {
		if rec.FamilyID == familyID && rec.RevokedAt == nil {
			rec.RevokedAt = &t
			m.refreshTokens[k] = rec
		}
	}
	return nil
}

func (m *MemoryStore) GetProfile(_ context.Context, userID string) (*RiderProfile, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	p, ok := m.profiles[userID]
	if !ok {
		return nil, ErrNotFound
	}
	return &p, nil
}

func (m *MemoryStore) UpsertProfile(_ context.Context, p *RiderProfile) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if cur, ok := m.profiles[p.UserID]; ok && cur.UpdatedAtMs > p.UpdatedAtMs {
		return nil
	}
	m.profiles[p.UserID] = *p
	return nil
}

func (m *MemoryStore) ListActivitiesSince(_ context.Context, userID string, sinceMs int64) ([]ActivityRecord, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]ActivityRecord, 0)
	for _, a := range m.activities {
		if a.UserID == userID && a.UpdatedAtMs > sinceMs {
			out = append(out, a)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].StartedAtMs > out[j].StartedAtMs })
	return out, nil
}

func (m *MemoryStore) GetActivity(_ context.Context, userID, id string) (*ActivityRecord, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	a, ok := m.activities[userID+":"+id]
	if !ok {
		return nil, ErrNotFound
	}
	return &a, nil
}

func (m *MemoryStore) UpsertActivity(_ context.Context, a *ActivityRecord) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := a.UserID + ":" + a.ID
	if cur, ok := m.activities[k]; ok && cur.UpdatedAtMs > a.UpdatedAtMs {
		return nil
	}
	cp := *a
	if cur, ok := m.activities[k]; ok && cp.TelemetryPath == "" {
		cp.TelemetryPath = cur.TelemetryPath
		cp.HasTelemetry = cur.HasTelemetry
	}
	m.activities[k] = cp
	return nil
}

func (m *MemoryStore) SetActivityTelemetryPath(_ context.Context, userID, id, path string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := userID + ":" + id
	a, ok := m.activities[k]
	if !ok {
		return ErrNotFound
	}
	a.TelemetryPath = path
	a.HasTelemetry = path != ""
	m.activities[k] = a
	return nil
}

func (m *MemoryStore) ListCustomRoutesSince(_ context.Context, userID string, sinceMs int64) ([]CustomRoute, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]CustomRoute, 0)
	for _, r := range m.routes {
		if r.UserID == userID && r.UpdatedAtMs > sinceMs {
			out = append(out, r)
		}
	}
	return out, nil
}

func (m *MemoryStore) UpsertCustomRoute(_ context.Context, r *CustomRoute) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := r.UserID + ":" + r.ID
	if cur, ok := m.routes[k]; ok && cur.UpdatedAtMs > r.UpdatedAtMs {
		return nil
	}
	m.routes[k] = *r
	return nil
}

func (m *MemoryStore) ListSavedLocationsSince(_ context.Context, userID string, sinceMs int64) ([]SavedLocation, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]SavedLocation, 0)
	for _, l := range m.locations {
		if l.UserID == userID && l.CreatedAtMs > sinceMs {
			out = append(out, l)
		}
	}
	return out, nil
}

func (m *MemoryStore) UpsertSavedLocation(_ context.Context, l *SavedLocation) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.locations[l.UserID+":"+l.ID] = *l
	return nil
}

func (m *MemoryStore) ListWorkoutsSince(_ context.Context, userID string, sinceMs int64) ([]SyncBlobItem, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]SyncBlobItem, 0)
	for _, w := range m.workouts {
		if w.UserID == userID && w.UpdatedAtMs > sinceMs {
			out = append(out, w)
		}
	}
	return out, nil
}

func (m *MemoryStore) UpsertWorkout(_ context.Context, w *SyncBlobItem) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := w.UserID + ":" + w.ID
	if cur, ok := m.workouts[k]; ok && cur.UpdatedAtMs > w.UpdatedAtMs {
		return nil
	}
	m.workouts[k] = *w
	return nil
}

func (m *MemoryStore) ListPlansSince(_ context.Context, userID string, sinceMs int64) ([]SyncBlobItem, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]SyncBlobItem, 0)
	for _, p := range m.plans {
		if p.UserID == userID && p.UpdatedAtMs > sinceMs {
			out = append(out, p)
		}
	}
	return out, nil
}

func (m *MemoryStore) UpsertPlan(_ context.Context, p *SyncBlobItem) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := p.UserID + ":" + p.ID
	if cur, ok := m.plans[k]; ok && cur.UpdatedAtMs > p.UpdatedAtMs {
		return nil
	}
	m.plans[k] = *p
	return nil
}

func (m *MemoryStore) CreateGroupRide(_ context.Context, g *GroupRide) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	code := strings.ToUpper(g.RoomCode)
	if _, exists := m.groupsByCode[code]; exists {
		return ErrAlreadyExists
	}
	cp := *g
	cp.RoomCode = code
	cp.Members = append([]GroupRideMember(nil), g.Members...)
	m.groups[cp.ID] = cp
	m.groupsByCode[code] = cp.ID
	return nil
}

func (m *MemoryStore) ListPublicGroupRides(_ context.Context) ([]GroupRide, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]GroupRide, 0)
	for _, g := range m.groups {
		if g.Visibility == "public" && g.Status != "finished" {
			cp := g
			cp.Members = append([]GroupRideMember(nil), g.Members...)
			out = append(out, cp)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

func (m *MemoryStore) GetGroupRideByCode(_ context.Context, code string) (*GroupRide, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	id, ok := m.groupsByCode[strings.ToUpper(strings.TrimSpace(code))]
	if !ok {
		return nil, ErrNotFound
	}
	g := m.groups[id]
	g.Members = append([]GroupRideMember(nil), g.Members...)
	return &g, nil
}

func (m *MemoryStore) JoinGroupRide(_ context.Context, groupID string, mem GroupRideMember) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	g, ok := m.groups[groupID]
	if !ok {
		return ErrNotFound
	}
	for i := range g.Members {
		if g.Members[i].UserID == mem.UserID {
			return nil
		}
	}
	g.Members = append(g.Members, mem)
	m.groups[groupID] = g
	return nil
}

func (m *MemoryStore) SetGroupMemberReady(_ context.Context, groupID, userID string, ready bool) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	g, ok := m.groups[groupID]
	if !ok {
		return ErrNotFound
	}
	for i := range g.Members {
		if g.Members[i].UserID == userID {
			g.Members[i].IsReady = ready
			m.groups[groupID] = g
			return nil
		}
	}
	return ErrNotFound
}

func (m *MemoryStore) UpdateGroupRideStatus(_ context.Context, groupID, status string, startedAt *time.Time) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	g, ok := m.groups[groupID]
	if !ok {
		return ErrNotFound
	}
	g.Status = status
	if startedAt != nil {
		t := *startedAt
		g.StartedAt = &t
	}
	m.groups[groupID] = g
	return nil
}

func (m *MemoryStore) SeedSegments(_ context.Context, segs []Segment) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, s := range segs {
		m.segments[s.ID] = s
	}
	return nil
}

func (m *MemoryStore) ListSegments(_ context.Context, routeID string) ([]Segment, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]Segment, 0, len(m.segments))
	for _, s := range m.segments {
		if routeID == "" || s.RouteID == routeID {
			out = append(out, s)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

func (m *MemoryStore) GetSegment(_ context.Context, segmentID string) (*Segment, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	s, ok := m.segments[segmentID]
	if !ok {
		return nil, ErrNotFound
	}
	return &s, nil
}

func (m *MemoryStore) CreateSegmentEffort(_ context.Context, e *SegmentEffort) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := *e
	if p, ok := m.profiles[cp.UserID]; ok {
		cp.DisplayName = p.Name
		cp.JerseyColor = p.JerseyColor
	} else if u, ok := m.users[cp.UserID]; ok {
		cp.DisplayName = u.DisplayName
	}
	m.efforts = append(m.efforts, cp)
	return nil
}

func (m *MemoryStore) GetSegmentLeaderboard(_ context.Context, segmentID string, verifiedOnly bool, since *time.Time, limit int) ([]SegmentEffort, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	bestByUser := make(map[string]SegmentEffort)
	for _, e := range m.efforts {
		if e.SegmentID != segmentID {
			continue
		}
		if verifiedOnly && (!e.IsVerified || e.SensorSource != "ble_hardware") {
			continue
		}
		if since != nil && e.RecordedAt.Before(*since) {
			continue
		}
		cur, ok := bestByUser[e.UserID]
		if !ok || e.ElapsedSec < cur.ElapsedSec {
			bestByUser[e.UserID] = e
		}
	}
	out := make([]SegmentEffort, 0, len(bestByUser))
	for _, e := range bestByUser {
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ElapsedSec < out[j].ElapsedSec })
	if limit > 0 && len(out) > limit {
		out = out[:limit]
	}
	for i := range out {
		out[i].Rank = i + 1
	}
	return out, nil
}

func (m *MemoryStore) GetUserBestSegmentEffort(_ context.Context, segmentID, userID string, verifiedOnly bool) (*SegmentEffort, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	var best *SegmentEffort
	for i := range m.efforts {
		e := m.efforts[i]
		if e.SegmentID != segmentID || e.UserID != userID {
			continue
		}
		if verifiedOnly && (!e.IsVerified || e.SensorSource != "ble_hardware") {
			continue
		}
		if best == nil || e.ElapsedSec < best.ElapsedSec {
			cp := e
			best = &cp
		}
	}
	if best == nil {
		return nil, ErrNotFound
	}
	return best, nil
}

func (m *MemoryStore) ListActiveWorldCustomProps(_ context.Context, worldID string) ([]WorldCustomProp, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	out := make([]WorldCustomProp, 0)
	for _, p := range m.worldCustomProps {
		if p.WorldID == worldID && p.Active {
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func (m *MemoryStore) UpsertWorldCustomProp(_ context.Context, prop *WorldCustomProp) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	cp := *prop
	if cp.UpdatedAt.IsZero() {
		cp.UpdatedAt = time.Now()
	}
	m.worldCustomProps[cp.ID] = cp
	return nil
}
