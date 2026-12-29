package segments

import (
	"fmt"
	"math"

	"trainingbike-server/internal/peloton"
	"trainingbike-server/internal/store"
)

const MaxVerifiedAvgWkg = 7.2

type ValidationResult struct {
	IsVerified bool
	Reason     string
}

// ValidateEffort checks hardware power source & physiological plausibility using signed headwind/tailwind.
// Positive avgHeadwindMs = headwind (harder/slower); negative avgHeadwindMs = tailwind (faster).
// serverMaxWindKmh caps the maximum tailwind assistance that can be claimed for the route's actual weather.
func ValidateEffort(
	seg store.Segment,
	sensorSource string,
	elapsedSec, avgPowerW, avgWkg, avgHeadwindMs, serverMaxWindKmh float64,
) ValidationResult {
	if sensorSource != "ble_hardware" {
		return ValidationResult{IsVerified: false, Reason: "virtual_simulator"}
	}
	if elapsedSec <= 30 || avgPowerW <= 0 || avgWkg <= 0 {
		return ValidationResult{IsVerified: false, Reason: "invalid_metrics"}
	}
	if avgWkg > MaxVerifiedAvgWkg {
		return ValidationResult{
			IsVerified: false,
			Reason:     fmt.Sprintf("avg_wkg %.2f exceeds cap %.1f", avgWkg, MaxVerifiedAvgWkg),
		}
	}

	// Clamp claimed tailwind benefit by the server's actual weather envelope (+25% gust allowance)
	maxAllowedTailwindMs := math.Max(1.0, (math.Abs(serverMaxWindKmh)*1.25)/3.6)
	effectiveHeadwindMs := avgHeadwindMs
	if effectiveHeadwindMs < -maxAllowedTailwindMs {
		effectiveHeadwindMs = -maxAllowedTailwindMs
	}

	// Minimum physically plausible time at generous pro cap (7.2 W/kg) under actual headwind/tailwind
	maxSpeedMs := peloton.SolveSpeedMs(peloton.AeroParams{
		PowerW:      MaxVerifiedAvgWkg * 70,
		GradePct:    seg.AvgGradePct,
		RiderWeight: 70,
		BikeWeight:  7.5,
		CdA:         0.29,
		Crr:         0.0035,
		HeadwindMs:  effectiveHeadwindMs,
		DraftFactor: 0.30,
	})
	if maxSpeedMs > 1 {
		minPlausibleSec := (seg.DistanceM / maxSpeedMs) * 0.88
		if elapsedSec < minPlausibleSec {
			return ValidationResult{
				IsVerified: false,
				Reason:     fmt.Sprintf("elapsed %.0fs faster than physical bound %.0fs (headwind %.1fm/s)", elapsedSec, minPlausibleSec, effectiveHeadwindMs),
			}
		}
	}
	return ValidationResult{IsVerified: true}
}
