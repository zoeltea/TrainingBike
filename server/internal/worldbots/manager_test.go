package worldbots

import (
	"testing"
	"time"
)

func TestWorldBots1500PreTickSpatialGridAOI(t *testing.T) {
	// Load real baked Bandung Raya corridors (works from server/internal/worldbots via relative path)
	m := NewManager(DefaultWorldBotCount)
	if m.TotalBots() == 0 {
		// Fallback synthetic corridors if running outside workspace root
		corridors := []PatrolCorridor{
			{
				ID:             "test-bandung-center",
				Name:           "RSHS - Gedung Sate - Lembang",
				TotalDistanceM: 12000,
				Points: []PatrolPoint{
					{DistM: 0, Lat: -6.8981, Lon: 107.5993, EleM: 750},
					{DistM: 3000, Lat: -6.9025, Lon: 107.6188, EleM: 710},
					{DistM: 6000, Lat: -6.8600, Lon: 107.5940, EleM: 930},
					{DistM: 12000, Lat: -6.8120, Lon: 107.6180, EleM: 1250},
				},
			},
			{
				ID:             "test-bandung-south",
				Name:           "Alun-Alun - Buah Batu - Ciwidey",
				TotalDistanceM: 25000,
				Points: []PatrolPoint{
					{DistM: 0, Lat: -6.9218, Lon: 107.6071, EleM: 709},
					{DistM: 8000, Lat: -6.9550, Lon: 107.6400, EleM: 675},
					{DistM: 16000, Lat: -7.0200, Lon: 107.5300, EleM: 790},
					{DistM: 25000, Lat: -7.0950, Lon: 107.4600, EleM: 1075},
				},
			},
		}
		m = NewManagerFromCorridors(corridors, DefaultWorldBotCount)
	}

	if got := m.TotalBots(); got != 1500 {
		t.Fatalf("expected 1500 bots, got %d", got)
	}

	start := time.Now()
	m.UpdateTick(start.Add(250 * time.Millisecond))
	elapsed := time.Since(start)
	if elapsed > 25*time.Millisecond {
		t.Fatalf("UpdateTick(1500 bots) took too long: %v", elapsed)
	}

	// Query around Gedung Sate (-6.902481, 107.618810) with 1500m radius, capped at 20 bots
	nearA := m.GetWorldBotsNear("world:freeride-bandung", -6.902481, 107.618810, 1500, 20)
	nearB := m.GetWorldBotsNear("world:freeride-bandung", -6.902481, 107.618810, 1500, 20)

	if len(nearA) == 0 {
		t.Fatalf("expected >0 nearby bots near Gedung Sate")
	}
	if len(nearA) > 20 {
		t.Fatalf("AOI cap violated: got %d bots (>20)", len(nearA))
	}
	if len(nearA) != len(nearB) {
		t.Fatalf("two browsers at identical GPS got different bot counts: %d vs %d", len(nearA), len(nearB))
	}
	for i := range nearA {
		if nearA[i].UID != nearB[i].UID || nearA[i].Lat != nearB[i].Lat || nearA[i].Lon != nearB[i].Lon {
			t.Fatalf("bot mismatch across 2 browsers at index %d: %+v vs %+v", i, nearA[i], nearB[i])
		}
		d := haversineM(-6.902481, 107.618810, nearA[i].Lat, nearA[i].Lon)
		if d > 1500.5 {
			t.Fatalf("bot %s outside AOI radius: %.1fm", nearA[i].UID, d)
		}
	}

	// Fallback when lat=0, lon=0 must NEVER dump 1500 bots!
	fallback := m.GetWorldBotsNear("world:freeride-bandung", 0, 0, 1500, 20)
	if len(fallback) > 20 {
		t.Fatalf("fallback query dumped %d bots (must cap at 20)", len(fallback))
	}
}
