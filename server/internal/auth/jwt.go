package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"trainingbike-server/internal/store"
)

const (
	AccessTokenTTL  = 15 * time.Minute
	RefreshTokenTTL = 30 * 24 * time.Hour
)

type Claims struct {
	Email       string `json:"email"`
	DisplayName string `json:"name"`
	jwt.RegisteredClaims
}

type TokenPair struct {
	AccessToken  string `json:"accessToken"`
	RefreshToken string `json:"refreshToken"`
	ExpiresInSec int    `json:"expiresInSec"`
}

type TokenService struct {
	secret []byte
	db     store.Store
}

func NewTokenService(secret []byte, db store.Store) *TokenService {
	return &TokenService{secret: secret, db: db}
}

func (s *TokenService) IssuePair(ctx context.Context, u *store.User, familyID, deviceLabel string) (*TokenPair, error) {
	now := time.Now().UTC()
	if familyID == "" {
		familyID = uuid.NewString()
	}

	access, err := s.signAccess(u, now)
	if err != nil {
		return nil, err
	}

	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return nil, err
	}
	refreshStr := base64.RawURLEncoding.EncodeToString(raw)
	hash := sha256.Sum256([]byte(refreshStr))

	rec := &store.RefreshTokenRecord{
		ID:          uuid.NewString(),
		UserID:      u.ID,
		FamilyID:    familyID,
		TokenHash:   hash[:],
		DeviceLabel: deviceLabel,
		ExpiresAt:   now.Add(RefreshTokenTTL),
		CreatedAt:   now,
	}
	if err := s.db.SaveRefreshToken(ctx, rec); err != nil {
		return nil, err
	}

	return &TokenPair{
		AccessToken:  access,
		RefreshToken: refreshStr,
		ExpiresInSec: int(AccessTokenTTL.Seconds()),
	}, nil
}

func (s *TokenService) Rotate(ctx context.Context, rawRefresh, deviceLabel string) (*TokenPair, *store.User, error) {
	if rawRefresh == "" {
		return nil, nil, errors.New("missing refresh token")
	}
	hash := sha256.Sum256([]byte(rawRefresh))
	rec, err := s.db.GetRefreshTokenByHash(ctx, hash[:])
	if err != nil {
		return nil, nil, err
	}
	now := time.Now().UTC()
	if rec.RevokedAt != nil {
		// Reuse detection: revoke whole family to protect account
		_ = s.db.RevokeRefreshFamily(ctx, rec.FamilyID, now)
		return nil, nil, store.ErrTokenReused
	}
	if now.After(rec.ExpiresAt) {
		return nil, nil, errors.New("refresh token expired")
	}
	if err := s.db.RevokeRefreshTokenByID(ctx, rec.ID, now); err != nil {
		return nil, nil, err
	}
	u, err := s.db.GetUserByID(ctx, rec.UserID)
	if err != nil {
		return nil, nil, err
	}
	pair, err := s.IssuePair(ctx, u, rec.FamilyID, deviceLabel)
	return pair, u, err
}

func (s *TokenService) Revoke(ctx context.Context, rawRefresh string) error {
	if rawRefresh == "" {
		return nil
	}
	hash := sha256.Sum256([]byte(rawRefresh))
	rec, err := s.db.GetRefreshTokenByHash(ctx, hash[:])
	if err != nil {
		return nil
	}
	return s.db.RevokeRefreshFamily(ctx, rec.FamilyID, time.Now().UTC())
}

func (s *TokenService) ParseAccess(tokenStr string) (*Claims, error) {
	tok, err := jwt.ParseWithClaims(tokenStr, &Claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, errors.New("unexpected signing method")
		}
		return s.secret, nil
	})
	if err != nil {
		return nil, err
	}
	claims, ok := tok.Claims.(*Claims)
	if !ok || !tok.Valid {
		return nil, errors.New("invalid token")
	}
	return claims, nil
}

func (s *TokenService) signAccess(u *store.User, now time.Time) (string, error) {
	claims := Claims{
		Email:       u.Email,
		DisplayName: u.DisplayName,
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   u.ID,
			Issuer:    "trainingbike",
			IssuedAt:  jwt.NewNumericDate(now),
			ExpiresAt: jwt.NewNumericDate(now.Add(AccessTokenTTL)),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString(s.secret)
}
