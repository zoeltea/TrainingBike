package peloton

import "math"

const (
	airDensitySeaLevel   = 1.225
	gravity              = 9.80665
	drivetrainEfficiency = 0.975
	MaxDraftFactor       = 0.45
)

// AeroParams mirrors the frontend aerodynamics engine so server bot physics & anti-cheat agree.
type AeroParams struct {
	PowerW       float64
	GradePct     float64
	RiderWeight  float64
	BikeWeight   float64
	CdA          float64
	Crr          float64
	HeadwindMs   float64
	DraftFactor  float64 // 0.0 (front) .. 0.45 (deep peloton)
}

func ComputePowerForSpeed(speedMs float64, p AeroParams) float64 {
	totalMass := math.Max(30, p.RiderWeight+p.BikeWeight)
	theta := math.Atan(p.GradePct / 100.0)
	draft := math.Max(0, math.Min(MaxDraftFactor, p.DraftFactor))
	cdaEff := p.CdA * (1.0 - draft)

	vRel := speedMs + p.HeadwindMs
	fAero := 0.5 * airDensitySeaLevel * cdaEff * vRel * math.Abs(vRel)
	fRoll := totalMass * gravity * p.Crr * math.Cos(theta)
	fGrav := totalMass * gravity * math.Sin(theta)
	return (fAero + fRoll + fGrav) * speedMs
}

func SolveSpeedMs(p AeroParams) float64 {
	wheelPower := math.Max(0, p.PowerW) * drivetrainEfficiency
	if wheelPower <= 0.1 && p.GradePct >= -0.2 {
		return 0
	}
	lo, hi := 0.0, 35.0
	for i := 0; i < 36; i++ {
		mid := (lo + hi) / 2
		if ComputePowerForSpeed(mid, p) < wheelPower {
			lo = mid
		} else {
			hi = mid
		}
	}
	return (lo + hi) / 2
}
