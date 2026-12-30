package config

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	Host                string
	Port                int
	AppBaseURL          string
	PublicAPIURL        string
	AllowedOrigins      []string
	DatabaseURL         string
	DataDir             string
	JWTSecret           []byte
	GoogleClientID      string
	GoogleClientSecret  string
	GoogleRedirectURI   string
	MaxArgon2Concurrent int
	AuthRateLimitPerMin int
	AllowDevMemoryStore bool
	WorldBotCount       int
}

func (c Config) GoogleOAuthEnabled() bool {
	return c.GoogleClientID != "" && c.GoogleClientSecret != ""
}

// Load reads environment variables, optionally loading a .env file if ENV_FILE is set
// (or the local secrets convention path if present).
func Load() Config {
	envFile := os.Getenv("ENV_FILE")
	if envFile != "" {
		loadDotEnv(envFile)
	}

	port := envInt("PORT", 8080)
	rawSecret := os.Getenv("JWT_SECRET")
	var jwtSecret []byte
	if rawSecret != "" {
		if decoded, err := base64.StdEncoding.DecodeString(rawSecret); err == nil && len(decoded) >= 32 {
			jwtSecret = decoded
		} else {
			jwtSecret = []byte(rawSecret)
		}
	}
	if len(jwtSecret) < 32 {
		// Ephemeral CSPRNG fallback for dev-only memory mode; never used when JWT_SECRET is set
		b := make([]byte, 32)
		_, _ = rand.Read(b)
		jwtSecret = b
	}

	originsRaw := envStr("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://127.0.0.1:17421,http://localhost:17421")
	origins := make([]string, 0)
	for _, item := range strings.Split(originsRaw, ",") {
		if t := strings.TrimSpace(item); t != "" {
			origins = append(origins, t)
		}
	}

	publicAPI := strings.TrimRight(envStr("PUBLIC_API_URL", "http://localhost:"+strconv.Itoa(port)), "/")

	return Config{
		Host:                envStr("HOST", "0.0.0.0"),
		Port:                port,
		AppBaseURL:          strings.TrimRight(envStr("APP_BASE_URL", "http://localhost:5173"), "/"),
		PublicAPIURL:        publicAPI,
		AllowedOrigins:      origins,
		DatabaseURL:         strings.TrimSpace(os.Getenv("DATABASE_URL")),
		DataDir:             envStr("DATA_DIR", "./data"),
		JWTSecret:           jwtSecret,
		GoogleClientID:      strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_ID")),
		GoogleClientSecret:  strings.TrimSpace(os.Getenv("GOOGLE_CLIENT_SECRET")),
		GoogleRedirectURI:   envStr("GOOGLE_REDIRECT_URI", publicAPI+"/api/v1/auth/google/callback"),
		MaxArgon2Concurrent: envInt("MAX_ARGON2_CONCURRENCY", 4),
		AuthRateLimitPerMin: envInt("AUTH_RATE_LIMIT_PER_MIN", 30),
		AllowDevMemoryStore: envBool("ALLOW_DEV_MEMORY_STORE", false),
		WorldBotCount:       envIntRange("WORLD_BOT_COUNT", 1500, 0, 10000),
	}
}

func envStr(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func envIntRange(key string, fallback, minVal, maxVal int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			if n < minVal {
				return minVal
			}
			if n > maxVal {
				return maxVal
			}
			return n
		}
	}
	return fallback
}

func envBool(key string, fallback bool) bool {
	v := strings.ToLower(strings.TrimSpace(os.Getenv(key)))
	switch v {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func loadDotEnv(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()

	sc := bufio.NewScanner(f)
	firstLine := true
	for sc.Scan() {
		line := sc.Text()
		if firstLine {
			line = strings.TrimPrefix(line, "\uFEFF")
			firstLine = false
		}
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			continue
		}
		k = strings.TrimSpace(k)
		v = strings.Trim(strings.TrimSpace(v), `"'`)
		if k != "" && os.Getenv(k) == "" {
			_ = os.Setenv(k, v)
		}
	}
}
