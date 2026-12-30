package realtime

import "trainingbike-server/internal/peloton"

// ClientMsg represents incoming WebSocket messages from cyclists.
type ClientMsg struct {
	App      *peloton.AppearanceCompact `json:"app,omitempty"`
	Type     string                     `json:"t"`
	Room     string                     `json:"room,omitempty"`
	Name     string                     `json:"name,omitempty"`
	Jersey   string                     `json:"jersey,omitempty"`
	Bike     string                     `json:"bike,omitempty"`
	WeightKg float64                    `json:"weightKg,omitempty"`
	Src      string                     `json:"src,omitempty"` // "ble_hardware" | "virtual_simulator"
	// Telemetry fields ("tel")
	DistM    float64 `json:"d,omitempty"`
	SpeedKmh float64 `json:"v,omitempty"`
	PowerW   int     `json:"w,omitempty"`
	Wkg      float64 `json:"wkg,omitempty"`
	Cadence  int     `json:"rpm,omitempty"`
	GradePct float64 `json:"g,omitempty"`
	LaneM    float64 `json:"lane,omitempty"`
	Draft    float64 `json:"draft,omitempty"`
	Lat      float64 `json:"lat,omitempty"`
	Lon      float64 `json:"lon,omitempty"`
	EleM     float64 `json:"ele,omitempty"`
	Heading  float64 `json:"hdg,omitempty"`
	ClientTs int64   `json:"ts,omitempty"`
	// Social / Group fields
	To      string `json:"to,omitempty"`
	Code    string `json:"code,omitempty"`
	IsReady *bool  `json:"isReady,omitempty"`
}

// RiderSnapshot is the compact state broadcasted to nearby riders every 350ms.
type RiderSnapshot struct {
	App      *peloton.AppearanceCompact `json:"app,omitempty"`
	UID      string                     `json:"uid"`
	Name     string                     `json:"name"`
	Role     string                     `json:"role"` // "live"
	Src      string                     `json:"src"`  // "ble_hardware" | "virtual_simulator"
	Wkg      float64                    `json:"wkg"`
	PowerW   int                        `json:"w"`
	DistM    float64                    `json:"d"`
	SpeedKmh float64                    `json:"v"`
	Cadence  int                        `json:"rpm"`
	GradePct float64                    `json:"g"`
	LaneM    float64                    `json:"lane"`
	Draft    float64                    `json:"draft"`
	Jersey   string                     `json:"jersey"`
	Bike     string                     `json:"bike"`
	Lat      float64                    `json:"lat,omitempty"`
	Lon      float64                    `json:"lon,omitempty"`
	EleM     float64                    `json:"ele,omitempty"`
	Heading  float64                    `json:"hdg,omitempty"`
	Emote    string                     `json:"emote,omitempty"`
}

type WelcomeMsg struct {
	Type           string            `json:"t"`
	UID            string            `json:"uid"`
	Room           string            `json:"room"`
	TotalHumans    int               `json:"totalHumans"`
	BotCount       int               `json:"botCount"`
	TotalPackCount int               `json:"totalPackCount"`
	PacerTargetWkg float64           `json:"pacerTargetWkg,omitempty"`
	Wind           peloton.WindState `json:"wind"`
}

type BatchMsg struct {
	Type             string                `json:"t"`
	ServerTs         int64                 `json:"srvTs"`
	TotalHumans      int                   `json:"totalHumans"`
	BotCount         int                   `json:"botCount"`
	Wind             peloton.WindState     `json:"wind"`
	KeepTogether     bool                  `json:"keepTogether,omitempty"`
	GroupAvgSpeedKmh float64               `json:"groupAvgSpeedKmh,omitempty"`
	Bots             []peloton.BotSnapshot `json:"bots,omitempty"`
	Riders           []RiderSnapshot       `json:"riders"`
}

type MapDotsMsg struct {
	Type string  `json:"t"`
	Dots [][]any `json:"dots"` // [uid, lat, lon, jersey]
}

type KudosMsg struct {
	Type     string `json:"t"`
	FromUID  string `json:"fromUid"`
	FromName string `json:"fromName"`
}

type GroupEventMsg struct {
	Type             string  `json:"t"`
	Room             string  `json:"room"`
	Status           string  `json:"status"` // "lobby" | "countdown" | "active" | "member_ready"
	CountdownSec     int     `json:"countdownSec,omitempty"`
	StartAtMs        int64   `json:"startAtMs,omitempty"`
	KeepTogether     bool    `json:"keepTogether,omitempty"`
	GroupAvgSpeedKmh float64 `json:"groupAvgSpeedKmh,omitempty"`
	UserID           string  `json:"userId,omitempty"`
	IsReady          bool    `json:"isReady,omitempty"`
}
