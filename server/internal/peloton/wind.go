package peloton

import "math"

// WindState represents the synchronized atmospheric wind vector on a route/room.
type WindState struct {
	SpeedKmh float64 `json:"speedKmh"` // sustained wind speed (km/h)
	FromDeg  float64 `json:"fromDeg"`  // compass bearing wind blows FROM (0=N, 90=E, 180=S, 270=W)
	GustKmh  float64 `json:"gustKmh"`  // current instantaneous gust speed (km/h)
	Preset   string  `json:"preset"`   // calm | breeze | moderate | strong | custom
}

// ComputeDynamicWind returns a deterministic smoothly oscillating wind vector for a route at elapsedSec.
func ComputeDynamicWind(baseSpeedKmh, baseFromDeg float64, preset string, elapsedSec float64) WindState {
	if baseSpeedKmh <= 0.1 {
		return WindState{SpeedKmh: 0, FromDeg: baseFromDeg, GustKmh: 0, Preset: "calm"}
	}
	// Gentle +/- 15% natural gust and +/- 12 deg directional shift
	gustWave := 1.0 + 0.15*math.Sin(elapsedSec*0.08)*math.Cos(elapsedSec*0.023)
	dirShift := 12.0 * math.Sin(elapsedSec*0.031)
	speed := math.Max(0, math.Round(baseSpeedKmh*10)/10)
	gust := math.Max(0, math.Round(baseSpeedKmh*gustWave*10)/10)
	from := math.Mod(baseFromDeg+dirShift+360, 360)
	from = math.Round(from*10) / 10
	return WindState{
		SpeedKmh: speed,
		FromDeg:  from,
		GustKmh:  gust,
		Preset:   preset,
	}
}

// HeadwindMs projects wind onto the cyclist's travel heading.
// Positive = headwind (slower/harder), negative = tailwind (faster/easier).
func HeadwindMs(wind WindState, riderHeadingDeg float64) float64 {
	speedMs := wind.GustKmh / 3.6
	diffRad := (riderHeadingDeg - wind.FromDeg) * math.Pi / 180.0
	return speedMs * math.Cos(diffRad)
}
