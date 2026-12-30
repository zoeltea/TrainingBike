package peloton

import (
	"fmt"
	"math"
	"sync"
	"time"
)

const BotsPerPeloton = 8 // 1 RoboPacer Leader + 7 permanent escort bots

// BotSnapshot is broadcasted in WS batch messages alongside real human riders.
// AppearanceCompact v1 matches packAppearance in the Garage catalog.
type AppearanceCompact [16]uint32

func botAppearance(index int, target float64) AppearanceCompact {
	app := AppearanceCompact{1, uint32(index % 7), 3, 1, 2, 0, 0, 0, 0, uint32(index % 6), 0, 1, 0x30231e, 0xffffff, 0xffffff, 0x181a22}
	if index == 0 {
		if target == 2.5 {
			app[1], app[2] = 7, 0
		} else if target >= 3.5 {
			app[1], app[2] = 4, 6
		}
	} else if index%2 == 1 {
		app[3], app[5] = 4, 3
		if index == 3 || index == 7 {
			app[3], app[5], app[10] = 3, 5, 1
		}
	}
	return app
}

type BotSnapshot struct {
	App      AppearanceCompact `json:"app"`
	UID      string            `json:"uid"`
	Name     string            `json:"name"`
	Role     string            `json:"role"` // "pacer" | "bot"
	Wkg      float64           `json:"wkg"`
	PowerW   int               `json:"w"`
	DistM    float64           `json:"d"`
	SpeedKmh float64           `json:"v"`
	Cadence  int               `json:"rpm"`
	GradePct float64           `json:"g"`
	LaneM    float64           `json:"lane"`
	Jersey   string            `json:"jersey"`
	Bike     string            `json:"bike"`
	Draft    float64           `json:"draft"`
	TierID   string            `json:"tierId"`
	Lat      float64           `json:"lat,omitempty"`
	Lon      float64           `json:"lon,omitempty"`
	EleM     float64           `json:"ele,omitempty"`
	Heading  float64           `json:"hdg,omitempty"`
}

// PelotonTierInfo is returned by GET /api/v1/pelotons & join responses.
type PelotonTierInfo struct {
	TierID          string    `json:"tierId"`
	Name            string    `json:"name"`
	RoomID          string    `json:"roomId"`
	RouteID         string    `json:"routeId"`
	RouteName       string    `json:"routeName"`
	TargetWkg       float64   `json:"targetWkg"`
	ZoneLabel       string    `json:"zoneLabel"`
	EstFlatKmh      string    `json:"estFlatKmh"`
	BeaconColor     string    `json:"beaconColor"`
	BotCount        int       `json:"botCount"`
	HumanCount      int       `json:"humanCount"`
	TotalPackCount  int       `json:"totalPackCount"`
	LeadDistanceM   float64   `json:"leadDistanceM"`
	CurrentSpeedKmh float64   `json:"currentSpeedKmh"`
	Wind            WindState `json:"wind"`
}

type tierConfig struct {
	TierID      string
	Name        string
	TargetWkg   float64
	ZoneLabel   string
	EstFlatKmh  string
	BeaconColor string
	RouteID     string
	RouteName   string
	LoopLengthM float64
	StartDistM  float64
	BaseWindKmh float64
	BaseWindDeg float64
}

type pelotonBot struct {
	UID           string
	Name          string
	Role          string // "pacer" or "bot"
	WeightKg      float64
	CdA           float64
	BaseCadence   int
	Jersey        string
	Bike          string
	OffsetBehindM float64 // negative = behind leader, 0 = leader
	LaneOffsetM   float64
	PhaseSeed     float64
}

type pelotonState struct {
	cfg          tierConfig
	leadDistM    float64
	speedKmh     float64
	lastStepTime time.Time
	wind         WindState
	bots         []pelotonBot
	humanCountFn func(roomID string) int
}

// liveLeadDist extrapolates the continuous peloton position between sim ticks so every WS broadcast
// receives exact non-duplicate sub-tick coordinates (eliminating surge-brake aliasing on clients).
func (ps *pelotonState) liveLeadDist(now time.Time) float64 {
	dt := now.Sub(ps.lastStepTime).Seconds()
	if dt < 0 {
		dt = 0
	} else if dt > 0.5 {
		dt = 0.5
	}
	d := ps.leadDistM + (ps.speedKmh/3.6)*dt
	if ps.cfg.LoopLengthM > 0 && d >= ps.cfg.LoopLengthM {
		d = math.Mod(d, ps.cfg.LoopLengthM)
	}
	return d
}

var escortNames = []string{
	"Rina K.", "Budi S.", "Nadia L.", "Dika P.", "Sari W.", "Fajar R.", "Tari M.",
}
var escortJerseys = []string{
	"#06b6d4", "#3b82f6", "#a855f7", "#14b8a6", "#f59e0b", "#ec4899", "#22c55e",
}
var escortBikes = []string{
	"#1e293b", "#181b20", "#334155", "#0f172a", "#1f2937", "#27272a", "#e2e8f0",
}

// Manager simulates all 7 permanent Online RoboPacer Pelotons (7 x 8 = 56 bots) in ONE goroutine.
type Manager struct {
	mu           sync.RWMutex
	tiers        []*pelotonState
	tiersByID    map[string]*pelotonState
	tiersByRoom  map[string]*pelotonState
	startTime    time.Time
	stopCh       chan struct{}
	humanCountFn func(roomID string) int
}

func NewManager(humanCountFn func(roomID string) int) *Manager {
	configs := []tierConfig{
		{"pacer-10", "Pacer 1.0", 1.0, "Z1 Active Recovery", "21–24 km/h", "#94a3b8", "preset-flat-tempo-loop", "Coastal Flat Tempo Loop", 20000, 1200, 6, 85},
		{"pacer-15", "Pacer 1.5", 1.5, "Z1–Z2 Easy Spin", "24–27 km/h", "#38bdf8", "preset-flat-tempo-loop", "Coastal Flat Tempo Loop", 20000, 4000, 8, 65},
		{"pacer-20", "Pacer 2.0", 2.0, "Z2 Endurance", "27–30 km/h", "#3b82f6", "preset-flat-tempo-loop", "Coastal Flat Tempo Loop", 20000, 7200, 9, 45},
		{"pacer-25", "Pacer 2.5", 2.5, "Z2–Z3 Tempo Climb", "17–24 km/h", "#10b981", "preset-rshs-lembang", "RS Hasan Sadikin → Lembang", 13190, 900, 9, 20},
		{"pacer-30", "Pacer 3.0", 3.0, "Z3 Tempo", "31–35 km/h", "#eab308", "preset-flat-tempo-loop", "Coastal Flat Tempo Loop", 20000, 11400, 10, 35},
		{"pacer-35", "Pacer 3.5", 3.5, "Z3–Z4 Sweetspot", "32–37 km/h", "#f05423", "preset-rolling-hills", "Bandung Rolling Hills", 22000, 2600, 12, 320},
		{"pacer-40", "Pacer 4.0", 4.0, "Z4 Threshold / Race", "34–38 km/h", "#ef4444", "preset-flat-tempo-loop", "Coastal Flat Tempo Loop", 20000, 14800, 14, 10},
	}

	m := &Manager{
		tiers:        make([]*pelotonState, 0, len(configs)),
		tiersByID:    make(map[string]*pelotonState, len(configs)),
		tiersByRoom:  make(map[string]*pelotonState, len(configs)),
		startTime:    time.Now(),
		stopCh:       make(chan struct{}),
		humanCountFn: humanCountFn,
	}

	for ti, cfg := range configs {
		bots := make([]pelotonBot, BotsPerPeloton)
		// Bot 0: RoboPacer Leader (always at the front pulling or beacon position)
		bots[0] = pelotonBot{
			UID:           fmt.Sprintf("bot-%s-leader", cfg.TierID),
			Name:          fmt.Sprintf("%s W/kg", cfg.Name),
			Role:          "pacer",
			WeightKg:      68,
			CdA:           0.32,
			BaseCadence:   84 + ti*2,
			Jersey:        cfg.BeaconColor,
			Bike:          "#111317",
			OffsetBehindM: 0,
			LaneOffsetM:   0.65,
			PhaseSeed:     float64(ti) * 0.7,
		}
		// Bots 1..7: 7 permanent double-paceline escort bots (tight drafting pack ~14m long)
		lanePattern := []float64{1.65, 0.55, 1.75, 0.45, 1.85, 0.65, 1.55}
		distPattern := []float64{-2.2, -2.5, -4.6, -5.0, -7.2, -7.8, -10.2}
		for i := 0; i < 7; i++ {
			bots[i+1] = pelotonBot{
				UID:           fmt.Sprintf("bot-%s-%d", cfg.TierID, i+1),
				Name:          escortNames[i],
				Role:          "bot",
				WeightKg:      62 + float64((i*3+ti)%14),
				CdA:           0.31 + float64(i%3)*0.015,
				BaseCadence:   82 + (i*3+ti)%14,
				Jersey:        escortJerseys[(i+ti)%len(escortJerseys)],
				Bike:          escortBikes[(i+ti)%len(escortBikes)],
				OffsetBehindM: distPattern[i],
				LaneOffsetM:   lanePattern[i],
				PhaseSeed:     float64(i*2 + ti),
			}
		}

		initWind := ComputeDynamicWind(cfg.BaseWindKmh, cfg.BaseWindDeg, presetForWind(cfg.BaseWindKmh), 0)
		initHw := HeadwindMs(initWind, approximateHeading(cfg.RouteID, cfg.StartDistM))
		initGrade := approximateGrade(cfg.RouteID, cfg.StartDistM)
		initSpd := SolveSpeedMs(AeroParams{
			PowerW:      cfg.TargetWkg * 68,
			GradePct:    initGrade,
			RiderWeight: 68,
			BikeWeight:  8.5,
			CdA:         0.32,
			Crr:         0.004,
			HeadwindMs:  initHw,
			DraftFactor: 0.0, // RoboPacer Leader breaks the wind at the front (fair vs player pulling front!)
		}) * 3.6

		ps := &pelotonState{
			cfg:          cfg,
			leadDistM:    cfg.StartDistM,
			speedKmh:     math.Round(initSpd*100) / 100,
			lastStepTime: time.Now(),
			wind:         initWind,
			bots:         bots,
			humanCountFn: humanCountFn,
		}
		roomID := RoomIDForTier(cfg.TierID)
		m.tiers = append(m.tiers, ps)
		m.tiersByID[cfg.TierID] = ps
		m.tiersByRoom[roomID] = ps
	}
	return m
}

func RoomIDForTier(tierID string) string {
	return "peloton:" + tierID
}

func presetForWind(kmh float64) string {
	switch {
	case kmh < 2:
		return "calm"
	case kmh <= 10:
		return "breeze"
	case kmh <= 18:
		return "moderate"
	default:
		return "strong"
	}
}

func (m *Manager) Start() {
	go func() {
		ticker := time.NewTicker(100 * time.Millisecond)
		defer ticker.Stop()
		last := time.Now()
		for {
			select {
			case <-m.stopCh:
				return
			case now := <-ticker.C:
				dt := now.Sub(last).Seconds()
				last = now
				elapsed := now.Sub(m.startTime).Seconds()
				m.step(dt, elapsed, now)
			}
		}
	}()
}

func (m *Manager) Stop() {
	close(m.stopCh)
}

func (m *Manager) step(dtSec, elapsedSec float64, now time.Time) {
	if dtSec <= 0 || dtSec > 5 {
		dtSec = 0.1
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, ps := range m.tiers {
		ps.wind = ComputeDynamicWind(ps.cfg.BaseWindKmh, ps.cfg.BaseWindDeg, presetForWind(ps.cfg.BaseWindKmh), elapsedSec)
		// Dynamic pacing on synthetic route grade approximation
		grade := approximateGrade(ps.cfg.RouteID, ps.leadDistM)
		wkg := ps.cfg.TargetWkg
		if grade > 3 {
			wkg *= 1.06
		} else if grade < -2 {
			wkg *= 0.94
		}
		hw := HeadwindMs(ps.wind, approximateHeading(ps.cfg.RouteID, ps.leadDistM))
		spdMs := SolveSpeedMs(AeroParams{
			PowerW:      wkg * 68,
			GradePct:    grade,
			RiderWeight: 68,
			BikeWeight:  8.5,
			CdA:         0.32,
			Crr:         0.004,
			HeadwindMs:  hw,
			DraftFactor: 0.0, // RoboPacer Leader breaks full wind at front — identical physics to human rider in front!
		})
		// Smooth inertia
		targetKmh := spdMs * 3.6
		ps.speedKmh += (targetKmh - ps.speedKmh) * math.Min(1, dtSec/2.0)
		ps.leadDistM += (ps.speedKmh / 3.6) * dtSec
		if ps.leadDistM >= ps.cfg.LoopLengthM {
			ps.leadDistM = math.Mod(ps.leadDistM, ps.cfg.LoopLengthM)
		}
		ps.lastStepTime = now
	}
}

type gradeSeg struct {
	endM     float64
	gradePct float64
}

var flatTempoSegments = []gradeSeg{
	{3000, 0.0}, {4500, 0.8}, {6000, -0.8}, {10000, 0.2},
	{11200, 1.5}, {13000, -1.0}, {16500, 0.0}, {18000, 1.0}, {20000, -0.75},
}

var rollingHillsSegments = []gradeSeg{
	{2000, 0.5}, {3800, 4.2}, {5000, -3.5}, {6500, 1.0}, {8700, 5.5},
	{9500, 2.0}, {11500, -4.5}, {13000, 0.5}, {14600, 6.8}, {17000, -5.0},
	{19000, 3.0}, {20500, -2.5}, {22000, 0.0},
}

func samplePiecewiseGrade(segs []gradeSeg, distM float64) float64 {
	for _, s := range segs {
		if distM <= s.endM {
			return s.gradePct
		}
	}
	return segs[len(segs)-1].gradePct
}

// approximateGrade mirrors the exact frontend route grade profiles (src/core/routes/presets.ts)
// so online RoboPacer bots and human players climb and descend the exact same hills together.
func approximateGrade(routeID string, distM float64) float64 {
	switch routeID {
	case "preset-flat-tempo-loop":
		d := math.Mod(distM, 20000)
		if d < 0 {
			d += 20000
		}
		return samplePiecewiseGrade(flatTempoSegments, d)
	case "preset-rolling-hills":
		d := math.Mod(distM, 22000)
		if d < 0 {
			d += 22000
		}
		return samplePiecewiseGrade(rollingHillsSegments, d)
	case "preset-rshs-lembang":
		if distM < 2000 {
			return 1.8
		}
		if distM < 6500 {
			return 4.2
		}
		if distM < 11500 {
			return 5.4
		}
		return 3.0
	default:
		return 0.0
	}
}

// approximateHeading matches computeSyntheticRouteHeadingDeg() in src/core/physics.ts
// AND buildRoad3DPoints() in src/core/world3d/kinematics.ts bit-for-bit!
func approximateHeading(routeID string, distM float64) float64 {
	if routeID == "preset-rshs-lembang" {
		return 8.0 // North-Northeast climb toward Lembang
	}
	rad := math.Sin(distM*0.0014)*0.55 + math.Cos(distM*0.0005)*0.25
	deg := math.Mod(rad*180.0/math.Pi, 360.0)
	if deg < 0 {
		deg += 360.0
	}
	return deg
}

func (m *Manager) ListInfos() []PelotonTierInfo {
	m.mu.RLock()
	defer m.mu.RUnlock()
	now := time.Now()
	out := make([]PelotonTierInfo, 0, len(m.tiers))
	for _, ps := range m.tiers {
		roomID := RoomIDForTier(ps.cfg.TierID)
		humans := 0
		if m.humanCountFn != nil {
			humans = m.humanCountFn(roomID)
		}
		liveLead := ps.liveLeadDist(now)
		out = append(out, PelotonTierInfo{
			TierID:          ps.cfg.TierID,
			Name:            ps.cfg.Name,
			RoomID:          roomID,
			RouteID:         ps.cfg.RouteID,
			RouteName:       ps.cfg.RouteName,
			TargetWkg:       ps.cfg.TargetWkg,
			ZoneLabel:       ps.cfg.ZoneLabel,
			EstFlatKmh:      ps.cfg.EstFlatKmh,
			BeaconColor:     ps.cfg.BeaconColor,
			BotCount:        BotsPerPeloton,
			HumanCount:      humans,
			TotalPackCount:  BotsPerPeloton + humans,
			LeadDistanceM:   math.Round(liveLead*100) / 100,
			CurrentSpeedKmh: math.Round(ps.speedKmh*100) / 100,
			Wind:            ps.wind,
		})
	}
	return out
}

func (m *Manager) GetTierInfo(tierID string) (PelotonTierInfo, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	ps, ok := m.tiersByID[tierID]
	if !ok {
		return PelotonTierInfo{}, false
	}
	roomID := RoomIDForTier(ps.cfg.TierID)
	humans := 0
	if m.humanCountFn != nil {
		humans = m.humanCountFn(roomID)
	}
	liveLead := ps.liveLeadDist(time.Now())
	return PelotonTierInfo{
		TierID:          ps.cfg.TierID,
		Name:            ps.cfg.Name,
		RoomID:          roomID,
		RouteID:         ps.cfg.RouteID,
		RouteName:       ps.cfg.RouteName,
		TargetWkg:       ps.cfg.TargetWkg,
		ZoneLabel:       ps.cfg.ZoneLabel,
		EstFlatKmh:      ps.cfg.EstFlatKmh,
		BeaconColor:     ps.cfg.BeaconColor,
		BotCount:        BotsPerPeloton,
		HumanCount:      humans,
		TotalPackCount:  BotsPerPeloton + humans,
		LeadDistanceM:   math.Round(liveLead*100) / 100,
		CurrentSpeedKmh: math.Round(ps.speedKmh*100) / 100,
		Wind:            ps.wind,
	}, true
}

// GetRoomBots returns the 8 permanent bot snapshots and active wind vector for a peloton room.
func (m *Manager) GetRoomBots(roomID string) ([]BotSnapshot, WindState, float64, bool) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	ps, ok := m.tiersByRoom[roomID]
	if !ok {
		return nil, WindState{}, 0, false
	}
	now := time.Now()
	elapsed := now.Sub(m.startTime).Seconds()
	liveLead := ps.liveLeadDist(now)
	out := make([]BotSnapshot, len(ps.bots))
	grade := approximateGrade(ps.cfg.RouteID, liveLead)
	for i, b := range ps.bots {
		sway := 0.14 * math.Sin(elapsed*0.55+b.PhaseSeed)
		dist := liveLead + b.OffsetBehindM
		if dist < 0 {
			dist += ps.cfg.LoopLengthM
		}
		draft := 0.0
		if i > 0 {
			draft = math.Min(0.42, 0.22+float64(i)*0.03)
		}
		wkg := ps.cfg.TargetWkg * (1.0 - draft*0.35)
		out[i] = BotSnapshot{
			App:      botAppearance(i, ps.cfg.TargetWkg),
			UID:      b.UID,
			Name:     b.Name,
			Role:     b.Role,
			Wkg:      math.Round(wkg*100) / 100,
			PowerW:   int(math.Round(wkg * b.WeightKg)),
			DistM:    math.Round(dist*100) / 100,
			SpeedKmh: math.Round(ps.speedKmh*100) / 100,
			Cadence:  b.BaseCadence + int(math.Round(2*math.Sin(elapsed*0.8+b.PhaseSeed))),
			GradePct: math.Round(grade*10) / 10,
			LaneM:    math.Round((b.LaneOffsetM+sway)*100) / 100,
			Jersey:   b.Jersey,
			Bike:     b.Bike,
			Draft:    math.Round(draft*100) / 100,
			TierID:   ps.cfg.TierID,
		}
	}
	return out, ps.wind, ps.cfg.TargetWkg, true
}

// GetWorldWind returns the synchronized wind for non-peloton world rooms.
func (m *Manager) GetWorldWind(routeID string) WindState {
	elapsed := time.Since(m.startTime).Seconds()
	switch routeID {
	case "preset-rshs-lembang":
		return ComputeDynamicWind(10, 20, "breeze", elapsed)
	case "preset-bandung-tangkuban":
		return ComputeDynamicWind(16, 35, "moderate", elapsed)
	case "preset-bandung-cartil":
		return ComputeDynamicWind(14, 110, "moderate", elapsed)
	default:
		return ComputeDynamicWind(8, 60, "breeze", elapsed)
	}
}
