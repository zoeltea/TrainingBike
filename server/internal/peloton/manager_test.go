package peloton

import (
	"testing"
	"time"
)

func TestPelotonLoopLengthsAndSmoothExtrapolation(t *testing.T) {
	mgr := NewManager(nil)

	if ps, ok := mgr.tiersByID["pacer-30"]; !ok || ps.cfg.LoopLengthM != 20000 {
		t.Fatalf("expected pacer-30 LoopLengthM=20000 to match preset-flat-tempo-loop, got ok=%v len=%v", ok, ps.cfg.LoopLengthM)
	}
	if ps, ok := mgr.tiersByID["pacer-35"]; !ok || ps.cfg.LoopLengthM != 22000 {
		t.Fatalf("expected pacer-35 LoopLengthM=22000 to match preset-rolling-hills, got ok=%v len=%v", ok, ps.cfg.LoopLengthM)
	}

	bots1, _, _, ok := mgr.GetRoomBots("peloton:pacer-30")
	if !ok || len(bots1) != BotsPerPeloton {
		t.Fatalf("expected %d bots in peloton:pacer-30, got ok=%v len=%d", BotsPerPeloton, ok, len(bots1))
	}

	time.Sleep(120 * time.Millisecond)

	bots2, _, _, ok := mgr.GetRoomBots("peloton:pacer-30")
	if !ok || len(bots2) != BotsPerPeloton {
		t.Fatalf("expected bots on second read")
	}

	// Sub-tick extrapolation MUST advance position smoothly even without Start() ticker firing
	deltaM := bots2[0].DistM - bots1[0].DistM
	if deltaM <= 0.5 || deltaM > 5.0 {
		t.Fatalf("expected smooth sub-tick forward advance ~1.0m in 120ms, got deltaM=%.2f (d1=%.2f d2=%.2f)", deltaM, bots1[0].DistM, bots2[0].DistM)
	}

	// Verify shared synthetic route heading & symmetric physics:
	// At identical position and wind, 1.6 W/kg solo at front MUST be far slower than Pacer 3.0 W/kg!
	ps30 := mgr.tiersByID["pacer-30"]
	dist := 13880.0
	hdg := approximateHeading("preset-flat-tempo-loop", dist)
	if hdg > 60 && hdg < 300 {
		t.Fatalf("expected synthetic route heading near North (-46..+46 deg), got %.2f", hdg)
	}
	hw := HeadwindMs(ps30.wind, hdg)
	grade := approximateGrade("preset-flat-tempo-loop", dist)

	pacerSpeedKmh := SolveSpeedMs(AeroParams{
		PowerW:      3.0 * 68,
		GradePct:    grade,
		RiderWeight: 68,
		BikeWeight:  8.5,
		CdA:         0.32,
		Crr:         0.004,
		HeadwindMs:  hw,
		DraftFactor: 0.0,
	}) * 3.6
	rider16SpeedKmh := SolveSpeedMs(AeroParams{
		PowerW:      1.6 * 70,
		GradePct:    grade,
		RiderWeight: 70,
		BikeWeight:  8.5,
		CdA:         0.32,
		Crr:         0.004,
		HeadwindMs:  hw,
		DraftFactor: 0.0,
	}) * 3.6

	if pacerSpeedKmh-rider16SpeedKmh < 6.0 {
		t.Fatalf("expected Pacer 3.0 (%.1f km/h) to be >= 6 km/h faster than 1.6 W/kg rider (%.1f km/h)", pacerSpeedKmh, rider16SpeedKmh)
	}
}
