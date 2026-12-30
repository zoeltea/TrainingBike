package store

import (
	"encoding/json"
	"errors"
	"time"
)

var (
	ErrNotFound      = errors.New("not found")
	ErrAlreadyExists = errors.New("already exists")
	ErrForbidden     = errors.New("forbidden")
	ErrTokenReused   = errors.New("refresh token reused")
)

type User struct {
	ID            string    `json:"id"`
	Email         string    `json:"email"`
	EmailVerified bool      `json:"emailVerified"`
	PasswordHash  string    `json:"-"`
	DisplayName   string    `json:"displayName"`
	AvatarURL     string    `json:"avatarUrl,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type RefreshTokenRecord struct {
	ID          string
	UserID      string
	FamilyID    string
	TokenHash   []byte
	DeviceLabel string
	ExpiresAt   time.Time
	RevokedAt   *time.Time
	CreatedAt   time.Time
}

type RiderProfile struct {
	UserID             string          `json:"userId"`
	Name               string          `json:"name"`
	FTP                int             `json:"ftp"`
	WeightKg           float64         `json:"weightKg"`
	BikeWeightKg       float64         `json:"bikeWeightKg"`
	MaxHR              int             `json:"maxHr"`
	RestingHR          int             `json:"restingHr"`
	WheelCircumference int             `json:"wheelCircumferenceMm"`
	CdA                float64         `json:"cda"`
	Crr                float64         `json:"crr"`
	TrainerDifficulty  int             `json:"trainerDifficulty"`
	JerseyColor        string          `json:"jerseyColor"`
	BikeColor          string          `json:"bikeColor"`
	PrefsJSON          json.RawMessage `json:"prefsJson,omitempty"`
	UpdatedAtMs        int64           `json:"updatedAt"`
}

type ActivityRecord struct {
	ID            string          `json:"id"`
	UserID        string          `json:"userId"`
	Title         string          `json:"title"`
	Mode          string          `json:"mode"`
	RouteID       string          `json:"routeId,omitempty"`
	RouteName     string          `json:"routeName,omitempty"`
	WorkoutID     string          `json:"workoutId,omitempty"`
	SensorSource  string          `json:"sensorSource"`
	StartedAtMs   int64           `json:"startedAt"`
	EndedAtMs     int64           `json:"endedAt"`
	FTPAtRide     int             `json:"ftpAtRide"`
	SummaryJSON   json.RawMessage `json:"summary"`
	TelemetryPath string          `json:"-"`
	HasTelemetry  bool            `json:"hasTelemetry"`
	Deleted       bool            `json:"deleted,omitempty"`
	UpdatedAtMs   int64           `json:"updatedAt"`
}

type CustomRoute struct {
	ID             string          `json:"id"`
	UserID         string          `json:"userId"`
	Name           string          `json:"name"`
	Description    string          `json:"description"`
	TotalDistanceM float64         `json:"totalDistanceM"`
	ElevationGainM float64         `json:"elevationGainM"`
	MaxGradePct    float64         `json:"maxGradePct"`
	PayloadJSON    json.RawMessage `json:"payload"`
	IsPublic       bool            `json:"isPublic"`
	Deleted        bool            `json:"deleted,omitempty"`
	UpdatedAtMs    int64           `json:"updatedAt"`
}

type SavedLocation struct {
	ID          string  `json:"id"`
	UserID      string  `json:"userId"`
	Name        string  `json:"name"`
	Region      string  `json:"region"`
	Lat         float64 `json:"lat"`
	Lon         float64 `json:"lon"`
	SourceQuery string  `json:"sourceQuery,omitempty"`
	DisplayName string  `json:"displayName,omitempty"`
	CreatedAtMs int64   `json:"createdAt"`
}

type SyncBlobItem struct {
	ID          string          `json:"id"`
	UserID      string          `json:"userId"`
	IsActive    bool            `json:"isActive,omitempty"`
	PayloadJSON json.RawMessage `json:"payload"`
	Deleted     bool            `json:"deleted,omitempty"`
	UpdatedAtMs int64           `json:"updatedAt"`
}

type GroupRideMember struct {
	GroupID     string    `json:"groupId"`
	UserID      string    `json:"userId"`
	DisplayName string    `json:"displayName"`
	JerseyColor string    `json:"jerseyColor"`
	IsReady     bool      `json:"isReady"`
	JoinedAt    time.Time `json:"joinedAt"`
}

type GroupRide struct {
	ID            string            `json:"id"`
	RoomCode      string            `json:"roomCode"`
	HostUserID    string            `json:"hostUserId"`
	HostName      string            `json:"hostName"`
	Title         string            `json:"title"`
	RouteID       string            `json:"routeId"`
	RouteSnapshot json.RawMessage   `json:"routeSnapshot"`
	Visibility    string            `json:"visibility"`
	KeepTogether  bool              `json:"keepTogether"`
	IncludePacer  bool              `json:"includePacer"`
	PacerTierID   string            `json:"pacerTierId,omitempty"`
	WindSpeedKmh  float64           `json:"windSpeedKmh"`
	WindFromDeg   float64           `json:"windFromDeg"`
	Status        string            `json:"status"`
	MaxRiders     int               `json:"maxRiders"`
	ScheduledAt   *time.Time        `json:"scheduledAt,omitempty"`
	StartedAt     *time.Time        `json:"startedAt,omitempty"`
	CreatedAt     time.Time         `json:"createdAt"`
	Members       []GroupRideMember `json:"members"`
}

type WorldCustomProp struct {
	ID        string    `json:"id"`
	WorldID   string    `json:"worldId"`
	ChunkKey  string    `json:"chunkKey"`
	AssetID   string    `json:"assetId"`
	Lat       float64   `json:"lat"`
	Lon       float64   `json:"lon"`
	EleM      float64   `json:"eleM"`
	YawDeg    float64   `json:"yawDeg"`
	Scale     float64   `json:"scale"`
	LOD       int       `json:"lod"`
	Label     string    `json:"label,omitempty"`
	Active    bool      `json:"active"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type Segment struct {
	ID             string  `json:"id"`
	RouteID        string  `json:"routeId"`
	Name           string  `json:"name"`
	Region         string  `json:"region"`
	StartDistM     float64 `json:"startDistM"`
	EndDistM       float64 `json:"endDistM"`
	StartLat       float64 `json:"startLat"`
	StartLon       float64 `json:"startLon"`
	EndLat         float64 `json:"endLat"`
	EndLon         float64 `json:"endLon"`
	DistanceM      float64 `json:"distanceM"`
	ElevationGainM float64 `json:"elevationGainM"`
	AvgGradePct    float64 `json:"avgGradePct"`
	Category       string  `json:"category"`
}

type SegmentEffort struct {
	ID           string    `json:"id"`
	SegmentID    string    `json:"segmentId"`
	UserID       string    `json:"userId"`
	DisplayName  string    `json:"displayName,omitempty"`
	JerseyColor  string    `json:"jerseyColor,omitempty"`
	ActivityID   string    `json:"activityId"`
	ElapsedSec   float64   `json:"elapsedSec"`
	AvgPowerW    float64   `json:"avgPowerW"`
	AvgWkg       float64   `json:"avgWkg"`
	AvgHRBpm     *float64  `json:"avgHrBpm,omitempty"`
	AvgSpeedKmh  float64   `json:"avgSpeedKmh"`
	WindSpeedKmh float64   `json:"windSpeedKmh"`
	SensorSource string    `json:"sensorSource"`
	IsVerified   bool      `json:"isVerified"`
	RejectReason string    `json:"rejectReason,omitempty"`
	RecordedAt   time.Time `json:"recordedAt"`
	Rank         int       `json:"rank,omitempty"`
}

func DefaultProfile(userID, displayName string) RiderProfile {
	if displayName == "" {
		displayName = "Rider"
	}
	return RiderProfile{
		UserID:             userID,
		Name:               displayName,
		FTP:                220,
		WeightKg:           70,
		BikeWeightKg:       8.5,
		MaxHR:              188,
		RestingHR:          56,
		WheelCircumference: 2105,
		CdA:                0.32,
		Crr:                0.004,
		TrainerDifficulty:  50,
		JerseyColor:        "#06b6d4",
		BikeColor:          "#e2e8f0",
		PrefsJSON:          json.RawMessage(`{}`),
		UpdatedAtMs:        time.Now().UnixMilli(),
	}
}
