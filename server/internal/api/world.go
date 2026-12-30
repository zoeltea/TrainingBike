package api

import (
	"compress/gzip"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"

	"trainingbike-server/internal/store"
)

var validChunkKeyRe = regexp.MustCompile(`^-?\d+_-?\d+$`)

func (s *Server) resolveBandungWorldDir() string {
	candidates := []string{
		filepath.Join("data", "worlds", "bandung_v1"),
		filepath.Join("server", "data", "worlds", "bandung_v1"),
		filepath.Join("..", "public", "world", "bandung_v1"),
	}
	for _, c := range candidates {
		if _, err := os.Stat(filepath.Join(c, "manifest.json")); err == nil {
			return c
		}
	}
	return filepath.Join("data", "worlds", "bandung_v1")
}

// handleWorldManifest serves the canonical Bandung Raya world manifest merged with
// PostgreSQL live-ops custom props (`world_custom_props`), protected by strong ETag caching.
func (s *Server) handleWorldManifest(w http.ResponseWriter, r *http.Request) {
	dir := s.resolveBandungWorldDir()
	raw, err := os.ReadFile(filepath.Join(dir, "manifest.json"))
	if err != nil {
		writeErr(w, http.StatusNotFound, "canonical world manifest not baked yet")
		return
	}

	var manifest map[string]any
	if err := json.Unmarshal(raw, &manifest); err != nil {
		writeErr(w, http.StatusInternalServerError, "corrupt world manifest")
		return
	}

	props, err := s.db.ListActiveWorldCustomProps(r.Context(), "bandung-raya")
	if err == nil && len(props) > 0 {
		manifest["liveOverrides"] = props
	} else {
		manifest["liveOverrides"] = []store.WorldCustomProp{}
	}

	outBytes, err := json.Marshal(manifest)
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to encode manifest")
		return
	}

	sum := sha1.Sum(outBytes)
	etag := `"` + hex.EncodeToString(sum[:8]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "public, max-age=60, must-revalidate")
	if strings.TrimSpace(r.Header.Get("If-None-Match")) == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		gz := gzip.NewWriter(w)
		_, _ = gz.Write(outBytes)
		_ = gz.Close()
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(outBytes)
}

// handleWorldChunk serves a pre-baked 1km x 1km Bandung Raya spatial world chunk
// with zero-copy gzip delivery and strong ETag caching.
func (s *Server) handleWorldChunk(w http.ResponseWriter, r *http.Request) {
	chunkKey := strings.TrimSuffix(strings.TrimSuffix(r.PathValue("chunkKey"), ".gz"), ".json")
	if !validChunkKeyRe.MatchString(chunkKey) {
		writeErr(w, http.StatusBadRequest, "invalid chunk key")
		return
	}

	dir := s.resolveBandungWorldDir()
	gzPath := filepath.Join(dir, "chunks", chunkKey+".json.gz")
	plainPath := filepath.Join(dir, "chunks", chunkKey+".json")

	gzBytes, err := os.ReadFile(gzPath)
	if err != nil {
		plainBytes, errPlain := os.ReadFile(plainPath)
		if errPlain != nil {
			writeErr(w, http.StatusNotFound, "world chunk not found")
			return
		}
		sum := sha1.Sum(plainBytes)
		etag := `"` + hex.EncodeToString(sum[:8]) + `"`
		w.Header().Set("ETag", etag)
		w.Header().Set("Cache-Control", "public, max-age=86400")
		if strings.TrimSpace(r.Header.Get("If-None-Match")) == etag {
			w.WriteHeader(http.StatusNotModified)
			return
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(plainBytes)
		return
	}

	sum := sha1.Sum(gzBytes)
	etag := `"` + hex.EncodeToString(sum[:8]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "public, max-age=86400")
	if strings.TrimSpace(r.Header.Get("If-None-Match")) == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
		w.Header().Set("Content-Encoding", "gzip")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(gzBytes)
		return
	}

	gr, err := gzip.NewReader(strings.NewReader(string(gzBytes)))
	if err != nil {
		writeErr(w, http.StatusInternalServerError, "corrupt chunk gzip")
		return
	}
	defer gr.Close()
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, gr)
}

// handleUpsertWorldCustomProp lets live-ops/admins place dynamic event arches,
// banners, or buildings into PostgreSQL so every online client sees them immediately.
func (s *Server) handleUpsertWorldCustomProp(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID      string  `json:"id"`
		AssetID string  `json:"assetId"`
		Lat     float64 `json:"lat"`
		Lon     float64 `json:"lon"`
		EleM    float64 `json:"eleM"`
		YawDeg  float64 `json:"yawDeg"`
		Scale   float64 `json:"scale"`
		LOD     int     `json:"lod"`
		Label   string  `json:"label"`
		Active  *bool   `json:"active"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&body); err != nil {
		writeErr(w, http.StatusBadRequest, "invalid json payload")
		return
	}
	if strings.TrimSpace(body.AssetID) == "" || (body.Lat == 0 && body.Lon == 0) {
		writeErr(w, http.StatusBadRequest, "assetId, lat, and lon are required")
		return
	}
	if body.ID == "" {
		body.ID = "prop-" + uuid.NewString()[:8]
	}
	if body.Scale <= 0 {
		body.Scale = 1.0
	}
	if body.LOD <= 0 {
		body.LOD = 1
	}
	active := true
	if body.Active != nil {
		active = *body.Active
	}
	// Compute canonical Bandung chunk key matching worldOrigin.ts
	const originLat = -6.902481
	const originLon = 107.61881
	cosLat := math.Cos(originLat * math.Pi / 180.0)
	wx := (body.Lon - originLon) * 111320.0 * cosLat
	wz := -(body.Lat - originLat) * 111320.0
	chunkKey := fmt.Sprintf("%d_%d", int(math.Floor(wx/1000.0)), int(math.Floor(wz/1000.0)))

	prop := &store.WorldCustomProp{
		ID:        body.ID,
		WorldID:   "bandung-raya",
		ChunkKey:  chunkKey,
		AssetID:   strings.TrimSpace(body.AssetID),
		Lat:       body.Lat,
		Lon:       body.Lon,
		EleM:      body.EleM,
		YawDeg:    body.YawDeg,
		Scale:     body.Scale,
		LOD:       body.LOD,
		Label:     strings.TrimSpace(body.Label),
		Active:    active,
		UpdatedAt: time.Now(),
	}
	if err := s.db.UpsertWorldCustomProp(r.Context(), prop); err != nil {
		writeErr(w, http.StatusInternalServerError, "failed to save world custom prop")
		return
	}
	writeJSON(w, http.StatusOK, prop)
}
