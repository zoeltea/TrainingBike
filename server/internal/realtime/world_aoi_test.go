package realtime

import (
	"testing"
)

func TestOpenWorldHaversineAndRoomDetection(t *testing.T) {
	if !isOpenWorldRoom("world:freeride-bandung") {
		t.Fatalf("expected world:freeride-bandung to be open-world room")
	}
	if !isOpenWorldRoom("world:preset-rshs-lembang") {
		t.Fatalf("expected world:* rooms to use server-authoritative open-world AOI bots")
	}
	if isOpenWorldRoom("peloton:pacer-2.5") {
		t.Fatalf("peloton room must stay 1D fixed-route mode")
	}

	// Same point at Bandung Electronics Center -> 0m
	d0 := haversineMeters(-6.90821, 107.61042, -6.90821, 107.61042)
	if d0 > 0.01 {
		t.Fatalf("expected 0m for identical GPS, got %.3f", d0)
	}

	// BEC to Gedung Sate (~1.1 km)
	d1 := haversineMeters(-6.90821, 107.61042, -6.90249, 107.61877)
	if d1 < 900 || d1 > 1350 {
		t.Fatalf("unexpected BEC->Gedung Sate distance: %.1fm", d1)
	}
}
