package store

import (
	"context"
	"time"
)

type Store interface {
	Close()
	Ping(ctx context.Context) error

	// Users & OAuth
	CreateUser(ctx context.Context, u *User) error
	GetUserByID(ctx context.Context, id string) (*User, error)
	GetUserByEmail(ctx context.Context, email string) (*User, error)
	FindUserByOAuth(ctx context.Context, provider, sub string) (*User, error)
	LinkOAuthIdentity(ctx context.Context, provider, sub, userID, email string) error
	MarkEmailVerified(ctx context.Context, userID string) error

	// Refresh Tokens (with rotation & family revocation)
	SaveRefreshToken(ctx context.Context, rec *RefreshTokenRecord) error
	GetRefreshTokenByHash(ctx context.Context, hash []byte) (*RefreshTokenRecord, error)
	RevokeRefreshTokenByID(ctx context.Context, id string, at time.Time) error
	RevokeRefreshFamily(ctx context.Context, familyID string, at time.Time) error

	// Rider Profile
	GetProfile(ctx context.Context, userID string) (*RiderProfile, error)
	UpsertProfile(ctx context.Context, p *RiderProfile) error

	// Sync entities
	ListActivitiesSince(ctx context.Context, userID string, sinceMs int64) ([]ActivityRecord, error)
	GetActivity(ctx context.Context, userID, id string) (*ActivityRecord, error)
	UpsertActivity(ctx context.Context, a *ActivityRecord) error
	SetActivityTelemetryPath(ctx context.Context, userID, id, path string) error

	ListCustomRoutesSince(ctx context.Context, userID string, sinceMs int64) ([]CustomRoute, error)
	UpsertCustomRoute(ctx context.Context, r *CustomRoute) error

	ListSavedLocationsSince(ctx context.Context, userID string, sinceMs int64) ([]SavedLocation, error)
	UpsertSavedLocation(ctx context.Context, l *SavedLocation) error

	ListWorkoutsSince(ctx context.Context, userID string, sinceMs int64) ([]SyncBlobItem, error)
	UpsertWorkout(ctx context.Context, w *SyncBlobItem) error

	ListPlansSince(ctx context.Context, userID string, sinceMs int64) ([]SyncBlobItem, error)
	UpsertPlan(ctx context.Context, p *SyncBlobItem) error

	// Group Rides
	CreateGroupRide(ctx context.Context, g *GroupRide) error
	ListPublicGroupRides(ctx context.Context) ([]GroupRide, error)
	GetGroupRideByCode(ctx context.Context, code string) (*GroupRide, error)
	JoinGroupRide(ctx context.Context, groupID string, m GroupRideMember) error
	SetGroupMemberReady(ctx context.Context, groupID, userID string, ready bool) error
	UpdateGroupRideStatus(ctx context.Context, groupID, status string, startedAt *time.Time) error

	// Segments & KOM Leaderboard
	SeedSegments(ctx context.Context, segs []Segment) error
	ListSegments(ctx context.Context, routeID string) ([]Segment, error)
	GetSegment(ctx context.Context, segmentID string) (*Segment, error)
	CreateSegmentEffort(ctx context.Context, e *SegmentEffort) error
	GetSegmentLeaderboard(ctx context.Context, segmentID string, verifiedOnly bool, since *time.Time, limit int) ([]SegmentEffort, error)
	GetUserBestSegmentEffort(ctx context.Context, segmentID, userID string, verifiedOnly bool) (*SegmentEffort, error)

	// Open-World Canonical Live-Ops Custom Props
	ListActiveWorldCustomProps(ctx context.Context, worldID string) ([]WorldCustomProp, error)
	UpsertWorldCustomProp(ctx context.Context, prop *WorldCustomProp) error
}
