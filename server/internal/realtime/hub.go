package realtime

import (
	"bytes"
	"context"
	"encoding/json"
	"math"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"

	"trainingbike-server/internal/peloton"
)

var jsonBufPool = sync.Pool{
	New: func() any { return bytes.NewBuffer(make([]byte, 0, 2048)) },
}

func marshalPooled(v any) ([]byte, error) {
	buf := jsonBufPool.Get().(*bytes.Buffer)
	buf.Reset()
	enc := json.NewEncoder(buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		jsonBufPool.Put(buf)
		return nil, err
	}
	b := buf.Bytes()
	// Strip trailing newline added by json.Encoder.Encode and copy owned slice
	if len(b) > 0 && b[len(b)-1] == '\n' {
		b = b[:len(b)-1]
	}
	out := make([]byte, len(b))
	copy(out, b)
	if buf.Cap() <= 64*1024 {
		jsonBufPool.Put(buf)
	}
	return out, nil
}

type GroupRoomConfig struct {
	WindSpeedKmh float64
	WindFromDeg  float64
	KeepTogether bool
	RouteID      string
}

const (
	MaxNearbyHumanRiders = 36   // 8 permanent peloton bots + 36 nearest humans = 44 max 3D avatars
	SpatialRadiusM       = 1500 // ±1.5 km detailed 3D visibility window
	BroadcastTickMs      = 350
)

type Room struct {
	ID         string
	mu         sync.RWMutex
	clients    map[*Client]struct{}
	byUID      map[string]*Client
	dirty      atomic.Bool
	lastDotSec int64
}

func newRoom(id string) *Room {
	return &Room{
		ID:      id,
		clients: make(map[*Client]struct{}),
		byUID:   make(map[string]*Client),
	}
}

// Hub manages all WebSocket rooms in memory without Redis (fast & < 100MB for 1,000+ riders).
type Hub struct {
	mu             sync.RWMutex
	rooms          map[string]*Room
	groupConfigs   map[string]GroupRoomConfig
	totalHumans    atomic.Int64
	pelotons       *peloton.Manager
	allowedOrigins []string
	startTime      time.Time
	stopCh         chan struct{}
	onGroupReady   func(groupCode, userID string, ready bool)
}

func NewHub(allowedOrigins []string) *Hub {
	h := &Hub{
		rooms:          make(map[string]*Room),
		groupConfigs:   make(map[string]GroupRoomConfig),
		allowedOrigins: allowedOrigins,
		startTime:      time.Now(),
		stopCh:         make(chan struct{}),
	}
	return h
}

func (h *Hub) SetGroupRoomConfig(roomID string, cfg GroupRoomConfig) {
	h.mu.Lock()
	h.groupConfigs[roomID] = cfg
	h.mu.Unlock()
}

func (h *Hub) getGroupRoomConfig(roomID string) (GroupRoomConfig, bool) {
	h.mu.RLock()
	cfg, ok := h.groupConfigs[roomID]
	h.mu.RUnlock()
	return cfg, ok
}

func (h *Hub) AttachPelotons(pm *peloton.Manager) {
	h.pelotons = pm
}

func (h *Hub) SetGroupReadyHook(fn func(groupCode, userID string, ready bool)) {
	h.onGroupReady = fn
}

func (h *Hub) Start() {
	go func() {
		ticker := time.NewTicker(BroadcastTickMs * time.Millisecond)
		defer ticker.Stop()
		for {
			select {
			case <-h.stopCh:
				return
			case now := <-ticker.C:
				h.broadcastAll(now)
			}
		}
	}()
}

func (h *Hub) Stop() {
	close(h.stopCh)
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, r := range h.rooms {
		r.mu.Lock()
		for c := range r.clients {
			c.Close(websocket.StatusGoingAway, "server shutdown")
		}
		r.mu.Unlock()
	}
}

func (h *Hub) TotalOnlineHumans() int {
	return int(h.totalHumans.Load())
}

func (h *Hub) RoomHumanCount(roomID string) int {
	h.mu.RLock()
	r, ok := h.rooms[roomID]
	h.mu.RUnlock()
	if !ok {
		return 0
	}
	r.mu.RLock()
	n := len(r.clients)
	r.mu.RUnlock()
	return n
}

func (h *Hub) ActiveWorlds() map[string]int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	out := make(map[string]int, len(h.rooms))
	for id, r := range h.rooms {
		r.mu.RLock()
		n := len(r.clients)
		r.mu.RUnlock()
		if n > 0 {
			out[id] = n
		}
	}
	return out
}

func (h *Hub) getOrCreateRoom(roomID string) *Room {
	h.mu.RLock()
	r, ok := h.rooms[roomID]
	h.mu.RUnlock()
	if ok {
		return r
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	if r, ok = h.rooms[roomID]; ok {
		return r
	}
	r = newRoom(roomID)
	h.rooms[roomID] = r
	return r
}

func (h *Hub) BroadcastGroupEvent(roomID string, ev GroupEventMsg) {
	h.mu.RLock()
	r, ok := h.rooms[roomID]
	h.mu.RUnlock()
	if !ok {
		return
	}
	ev.Type = "group_event"
	ev.Room = roomID
	b, err := json.Marshal(ev)
	if err != nil {
		return
	}
	r.mu.RLock()
	for c := range r.clients {
		c.Enqueue(b)
	}
	r.mu.RUnlock()
}

func (h *Hub) HandleConnection(w http.ResponseWriter, r *http.Request, uid, displayName, roomID string) {
	if roomID == "" {
		roomID = "world:preset-rshs-lembang"
	}
	var originPatterns []string
	if len(h.allowedOrigins) > 0 {
		for _, o := range h.allowedOrigins {
			trimmed := strings.TrimPrefix(strings.TrimPrefix(o, "https://"), "http://")
			if trimmed != "" {
				originPatterns = append(originPatterns, trimmed)
			}
		}
	}
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		OriginPatterns:     originPatterns,
		InsecureSkipVerify: len(originPatterns) == 0,
	})
	if err != nil {
		return
	}
	conn.SetReadLimit(8 * 1024)

	room := h.getOrCreateRoom(roomID)
	client := newClient(uid, displayName, roomID, conn, h)

	room.mu.Lock()
	if old, exists := room.byUID[uid]; exists {
		delete(room.clients, old)
		old.Close(websocket.StatusNormalClosure, "replaced by newer session")
	} else {
		h.totalHumans.Add(1)
	}
	room.clients[client] = struct{}{}
	room.byUID[uid] = client
	humanCount := len(room.clients)
	room.dirty.Store(true)
	room.mu.Unlock()

	defer func() {
		room.mu.Lock()
		if cur, ok := room.byUID[uid]; ok && cur == client {
			delete(room.byUID, uid)
			delete(room.clients, client)
			h.totalHumans.Add(-1)
			room.dirty.Store(true)
		}
		isEmpty := len(room.clients) == 0
		room.mu.Unlock()
		client.Close(websocket.StatusNormalClosure, "bye")
		if isEmpty {
			h.mu.Lock()
			if curRoom, ok := h.rooms[roomID]; ok && curRoom == room {
				curRoom.mu.RLock()
				emptyNow := len(curRoom.clients) == 0
				curRoom.mu.RUnlock()
				if emptyNow {
					delete(h.rooms, roomID)
				}
			}
			h.mu.Unlock()
		}
	}()

	// Send initial welcome packet with room counts & synchronized wind
	var wind peloton.WindState
	botCount := 0
	pacerWkg := 0.0
	if gcfg, ok := h.getGroupRoomConfig(roomID); ok {
		wind = peloton.ComputeDynamicWind(gcfg.WindSpeedKmh, gcfg.WindFromDeg, "custom", time.Since(h.startTime).Seconds())
	} else if h.pelotons != nil {
		if bots, w, tw, ok := h.pelotons.GetRoomBots(roomID); ok {
			wind = w
			botCount = len(bots)
			pacerWkg = tw
		} else {
			routeID := strings.TrimPrefix(roomID, "world:")
			wind = h.pelotons.GetWorldWind(routeID)
		}
	}
	if wb, err := json.Marshal(WelcomeMsg{
		Type:           "welcome",
		UID:            uid,
		Room:           roomID,
		TotalHumans:    humanCount,
		BotCount:       botCount,
		TotalPackCount: humanCount + botCount,
		PacerTargetWkg: pacerWkg,
		Wind:           wind,
	}); err == nil {
		client.Enqueue(wb)
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	go client.writePump(ctx)

	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		var msg ClientMsg
		if err := json.Unmarshal(data, &msg); err != nil {
			continue
		}
		switch msg.Type {
		case "join":
			client.ApplyJoin(msg)
			room.dirty.Store(true)
		case "tel":
			client.ApplyTelemetry(msg)
			room.dirty.Store(true)
		case "emote":
			if msg.Code != "" {
				client.SetEmote(msg.Code)
				room.dirty.Store(true)
			}
		case "kudos":
			if msg.To != "" {
				h.sendKudos(room, client, msg.To)
			}
		case "ready":
			if msg.IsReady != nil && strings.HasPrefix(roomID, "group:") && h.onGroupReady != nil {
				code := strings.TrimPrefix(roomID, "group:")
				h.onGroupReady(code, uid, *msg.IsReady)
				h.BroadcastGroupEvent(roomID, GroupEventMsg{
					Status:  "member_ready",
					UserID:  uid,
					IsReady: *msg.IsReady,
				})
			}
		}
	}
}

func (h *Hub) sendKudos(room *Room, from *Client, toUID string) {
	room.mu.RLock()
	target := room.byUID[toUID]
	room.mu.RUnlock()
	if target == nil {
		return
	}
	b, err := json.Marshal(KudosMsg{
		Type:     "kudos_rx",
		FromUID:  from.UID,
		FromName: from.Snapshot().Name,
	})
	if err == nil {
		target.Enqueue(b)
	}
}

func (h *Hub) broadcastAll(now time.Time) {
	h.mu.RLock()
	rooms := make([]*Room, 0, len(h.rooms))
	for _, r := range h.rooms {
		rooms = append(rooms, r)
	}
	h.mu.RUnlock()

	srvTs := now.UnixMilli()
	nowSec := now.Unix()

	for _, room := range rooms {
		room.mu.RLock()
		nClients := len(room.clients)
		if nClients == 0 {
			room.mu.RUnlock()
			continue
		}
		clients := make([]*Client, 0, nClients)
		snaps := make([]RiderSnapshot, 0, nClients)
		for c := range room.clients {
			clients = append(clients, c)
			snaps = append(snaps, c.Snapshot())
		}
		room.mu.RUnlock()

		var bots []peloton.BotSnapshot
		var wind peloton.WindState
		keepTogether := false
		groupAvgSpeedKmh := 0.0

		if gcfg, isGroup := h.getGroupRoomConfig(room.ID); isGroup {
			wind = peloton.ComputeDynamicWind(gcfg.WindSpeedKmh, gcfg.WindFromDeg, "custom", now.Sub(h.startTime).Seconds())
			keepTogether = gcfg.KeepTogether
			if keepTogether {
				var sumSpd float64
				var cnt int
				for _, s := range snaps {
					if s.SpeedKmh > 3.0 {
						sumSpd += s.SpeedKmh
						cnt++
					}
				}
				if cnt > 0 {
					groupAvgSpeedKmh = math.Round((sumSpd/float64(cnt))*10) / 10
				}
			}
		} else if h.pelotons != nil {
			if rb, rw, _, ok := h.pelotons.GetRoomBots(room.ID); ok {
				bots = rb
				wind = rw
			} else {
				wind = h.pelotons.GetWorldWind(strings.TrimPrefix(room.ID, "world:"))
			}
		}

		// Fast path: when room has <= MaxNearbyHumanRiders, serialize ONCE for the entire room!
		if nClients <= MaxNearbyHumanRiders {
			msg := BatchMsg{
				Type:             "batch",
				ServerTs:         srvTs,
				TotalHumans:      nClients,
				BotCount:         len(bots),
				Wind:             wind,
				KeepTogether:     keepTogether,
				GroupAvgSpeedKmh: groupAvgSpeedKmh,
				Bots:             bots,
				Riders:           snaps,
			}
			payload, err := marshalPooled(msg)
			if err == nil {
				for _, c := range clients {
					c.Enqueue(payload)
				}
			}
		} else {
			// Spatial interest filtering: keep ALL 8 bots + up to 36 nearest riders within +-1.5 km
			type distItem struct {
				idx  int
				dist float64
			}
			for i, c := range clients {
				myDist := snaps[i].DistM
				cands := make([]distItem, 0, nClients)
				for j := range snaps {
					if i == j {
						continue
					}
					d := math.Abs(snaps[j].DistM - myDist)
					if d <= SpatialRadiusM {
						cands = append(cands, distItem{idx: j, dist: d})
					}
				}
				sort.Slice(cands, func(a, b int) bool { return cands[a].dist < cands[b].dist })
				if len(cands) > MaxNearbyHumanRiders-1 {
					cands = cands[:MaxNearbyHumanRiders-1]
				}
				near := make([]RiderSnapshot, 0, len(cands)+1)
				near = append(near, snaps[i])
				for _, item := range cands {
					near = append(near, snaps[item.idx])
				}
				payload, err := marshalPooled(BatchMsg{
					Type:             "batch",
					ServerTs:         srvTs,
					TotalHumans:      nClients,
					BotCount:         len(bots),
					Wind:             wind,
					KeepTogether:     keepTogether,
					GroupAvgSpeedKmh: groupAvgSpeedKmh,
					Bots:             bots,
					Riders:           near,
				})
				if err == nil {
					c.Enqueue(payload)
				}
			}
		}

		// Periodically (every 5s) emit compact map dots for global minimap awareness
		if nowSec-room.lastDotSec >= 5 {
			room.lastDotSec = nowSec
			dots := make([][]any, 0, len(snaps))
			for _, s := range snaps {
				if s.Lat != 0 || s.Lon != 0 {
					dots = append(dots, []any{s.UID, s.Lat, s.Lon, s.Jersey})
				}
			}
			if len(dots) > 0 {
				if db, err := json.Marshal(MapDotsMsg{Type: "map_dots", Dots: dots}); err == nil {
					for _, c := range clients {
						c.Enqueue(db)
					}
				}
			}
		}
	}
}
