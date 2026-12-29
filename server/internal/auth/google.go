package auth

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"trainingbike-server/internal/config"
	"trainingbike-server/internal/store"
)

type oauthStateEntry struct {
	Platform      string
	CodeChallenge string
	ClientReturn  string
	ExpiresAt     time.Time
}

type exchangeCodeEntry struct {
	UserID        string
	CodeChallenge string
	ExpiresAt     time.Time
}

// GoogleOAuthManager handles Google OAuth 2.0 + PKCE across Web, Electron Desktop, and Android Capacitor.
type GoogleOAuthManager struct {
	cfg        config.Config
	db         store.Store
	httpClient *http.Client
	mu         sync.Mutex
	states     map[string]oauthStateEntry
	codes      map[string]exchangeCodeEntry
}

func NewGoogleOAuthManager(cfg config.Config, db store.Store) *GoogleOAuthManager {
	return &GoogleOAuthManager{
		cfg:        cfg,
		db:         db,
		httpClient: &http.Client{Timeout: 10 * time.Second},
		states:     make(map[string]oauthStateEntry),
		codes:      make(map[string]exchangeCodeEntry),
	}
}

func (g *GoogleOAuthManager) Enabled() bool {
	return g.cfg.GoogleOAuthEnabled()
}

func (g *GoogleOAuthManager) StartURL(platform, codeChallenge, clientReturn string) (string, error) {
	if !g.Enabled() {
		return "", errors.New("google oauth not configured on server")
	}
	if platform != "web" && platform != "electron" && platform != "android" {
		platform = "web"
	}
	if len(codeChallenge) < 40 {
		return "", errors.New("invalid pkce code_challenge")
	}
	stateRaw := make([]byte, 24)
	if _, err := rand.Read(stateRaw); err != nil {
		return "", err
	}
	state := base64.RawURLEncoding.EncodeToString(stateRaw)

	returnURL := g.sanitizeReturnURL(platform, clientReturn)

	g.mu.Lock()
	g.cleanupLocked()
	g.states[state] = oauthStateEntry{
		Platform:      platform,
		CodeChallenge: codeChallenge,
		ClientReturn:  returnURL,
		ExpiresAt:     time.Now().Add(10 * time.Minute),
	}
	g.mu.Unlock()

	q := url.Values{}
	q.Set("client_id", g.cfg.GoogleClientID)
	q.Set("redirect_uri", g.cfg.GoogleRedirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "openid email profile")
	q.Set("state", state)
	q.Set("access_type", "online")
	q.Set("prompt", "select_account")
	return "https://accounts.google.com/o/oauth2/v2/auth?" + q.Encode(), nil
}

func (g *GoogleOAuthManager) sanitizeReturnURL(platform, raw string) string {
	switch platform {
	case "electron":
		if strings.HasPrefix(raw, "http://127.0.0.1:") || strings.HasPrefix(raw, "http://localhost:") {
			return raw
		}
		return "http://127.0.0.1:17421/auth/callback"
	case "android":
		return "com.trainingbike.app://auth/callback"
	default:
		if raw != "" {
			for _, origin := range g.cfg.AllowedOrigins {
				if strings.HasPrefix(raw, origin) {
					return raw
				}
			}
		}
		return g.cfg.AppBaseURL + "/"
	}
}

type googleTokenResp struct {
	AccessToken string `json:"access_token"`
	IDToken     string `json:"id_token"`
	Error       string `json:"error"`
}

type googleUserInfo struct {
	Sub           string `json:"sub"`
	Email         string `json:"email"`
	EmailVerified bool   `json:"email_verified"`
	Name          string `json:"name"`
	Picture       string `json:"picture"`
}

func (g *GoogleOAuthManager) HandleCallback(ctx context.Context, state, code string) (string, error) {
	g.mu.Lock()
	g.cleanupLocked()
	entry, ok := g.states[state]
	delete(g.states, state)
	g.mu.Unlock()
	if !ok || time.Now().After(entry.ExpiresAt) {
		return "", errors.New("invalid or expired oauth state")
	}

	form := url.Values{}
	form.Set("code", code)
	form.Set("client_id", g.cfg.GoogleClientID)
	form.Set("client_secret", g.cfg.GoogleClientSecret)
	form.Set("redirect_uri", g.cfg.GoogleRedirectURI)
	form.Set("grant_type", "authorization_code")

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://oauth2.googleapis.com/token", strings.NewReader(form.Encode()))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")

	resp, err := g.httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("google token exchange failed: HTTP %d", resp.StatusCode)
	}
	var tok googleTokenResp
	if err := json.NewDecoder(resp.Body).Decode(&tok); err != nil {
		return "", err
	}
	if tok.AccessToken == "" {
		return "", errors.New("missing google access token")
	}

	uReq, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://openidconnect.googleapis.com/v1/userinfo", nil)
	if err != nil {
		return "", err
	}
	uReq.Header.Set("Authorization", "Bearer "+tok.AccessToken)
	uResp, err := g.httpClient.Do(uReq)
	if err != nil {
		return "", err
	}
	defer uResp.Body.Close()
	if uResp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("google userinfo failed: HTTP %d", uResp.StatusCode)
	}
	var info googleUserInfo
	if err := json.NewDecoder(uResp.Body).Decode(&info); err != nil {
		return "", err
	}
	if info.Sub == "" || info.Email == "" {
		return "", errors.New("incomplete google profile")
	}

	user, err := g.findOrLinkUser(ctx, info)
	if err != nil {
		return "", err
	}

	exRaw := make([]byte, 24)
	if _, err := rand.Read(exRaw); err != nil {
		return "", err
	}
	exCode := base64.RawURLEncoding.EncodeToString(exRaw)

	g.mu.Lock()
	g.codes[exCode] = exchangeCodeEntry{
		UserID:        user.ID,
		CodeChallenge: entry.CodeChallenge,
		ExpiresAt:     time.Now().Add(60 * time.Second),
	}
	g.mu.Unlock()

	sep := "?"
	if strings.Contains(entry.ClientReturn, "?") {
		sep = "&"
	}
	return entry.ClientReturn + sep + "auth_code=" + url.QueryEscape(exCode), nil
}

func (g *GoogleOAuthManager) findOrLinkUser(ctx context.Context, info googleUserInfo) (*store.User, error) {
	if u, err := g.db.FindUserByOAuth(ctx, "google", info.Sub); err == nil {
		return u, nil
	}
	// Automatic account linking when email matches & is verified by Google
	if info.EmailVerified {
		if existing, err := g.db.GetUserByEmail(ctx, info.Email); err == nil {
			_ = g.db.LinkOAuthIdentity(ctx, "google", info.Sub, existing.ID, info.Email)
			_ = g.db.MarkEmailVerified(ctx, existing.ID)
			return existing, nil
		}
	}
	now := time.Now().UTC()
	displayName := strings.TrimSpace(info.Name)
	if displayName == "" {
		displayName = strings.Split(info.Email, "@")[0]
	}
	u := &store.User{
		ID:            uuid.NewString(),
		Email:         strings.ToLower(strings.TrimSpace(info.Email)),
		EmailVerified: info.EmailVerified,
		DisplayName:   displayName,
		AvatarURL:     info.Picture,
		CreatedAt:     now,
		UpdatedAt:     now,
	}
	if err := g.db.CreateUser(ctx, u); err != nil {
		return nil, err
	}
	if err := g.db.LinkOAuthIdentity(ctx, "google", info.Sub, u.ID, u.Email); err != nil {
		return nil, err
	}
	return u, nil
}

// ConsumeExchangeCode verifies PKCE S256 verifier and returns the authenticated user ID.
func (g *GoogleOAuthManager) ConsumeExchangeCode(code, codeVerifier string) (string, error) {
	g.mu.Lock()
	g.cleanupLocked()
	entry, ok := g.codes[code]
	delete(g.codes, code)
	g.mu.Unlock()
	if !ok || time.Now().After(entry.ExpiresAt) {
		return "", errors.New("invalid or expired auth_code")
	}
	sum := sha256.Sum256([]byte(codeVerifier))
	computed := base64.RawURLEncoding.EncodeToString(sum[:])
	if computed != entry.CodeChallenge {
		return "", errors.New("pkce verification failed")
	}
	return entry.UserID, nil
}

func (g *GoogleOAuthManager) cleanupLocked() {
	now := time.Now()
	for k, v := range g.states {
		if now.After(v.ExpiresAt) {
			delete(g.states, k)
		}
	}
	for k, v := range g.codes {
		if now.After(v.ExpiresAt) {
			delete(g.codes, k)
		}
	}
}
