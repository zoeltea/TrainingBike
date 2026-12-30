package realtime

import (
	"context"
	"sync"
	"time"

	"github.com/coder/websocket"
)

const (
	sendQueueCap = 8 // Bounded queue: drop-oldest prevents slow consumers from bloating RAM
	writeTimeout = 5 * time.Second
)

type Client struct {
	UID    string
	RoomID string
	conn   *websocket.Conn
	send   chan []byte
	hub    *Hub

	mu         sync.RWMutex
	sendMu     sync.RWMutex
	snap       RiderSnapshot
	emoteUntil time.Time
	lastSeen   time.Time
	closed     bool
	closeOnce  sync.Once
}

func newClient(uid, name, roomID string, conn *websocket.Conn, hub *Hub) *Client {
	return &Client{
		UID:      uid,
		RoomID:   roomID,
		conn:     conn,
		send:     make(chan []byte, sendQueueCap),
		hub:      hub,
		lastSeen: time.Now(),
		snap: RiderSnapshot{
			UID:    uid,
			Name:   name,
			Role:   "live",
			Src:    "ble_hardware",
			Jersey: "#06b6d4",
			Bike:   "#e2e8f0",
		},
	}
}

// Enqueue sends pre-serialized bytes without blocking and is 100% safe against concurrent Close().
// If the client's buffer is full (slow consumer), the oldest frame is dropped cleanly.
func (c *Client) Enqueue(payload []byte) {
	c.sendMu.RLock()
	defer c.sendMu.RUnlock()
	if c.closed {
		return
	}
	select {
	case c.send <- payload:
	default:
		select {
		case <-c.send:
		default:
		}
		select {
		case c.send <- payload:
		default:
		}
	}
}

func (c *Client) Snapshot() RiderSnapshot {
	c.mu.RLock()
	defer c.mu.RUnlock()
	s := c.snap
	if !c.emoteUntil.IsZero() && time.Now().After(c.emoteUntil) {
		s.Emote = ""
	}
	return s
}

func (c *Client) ApplyJoin(m ClientMsg) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if m.Name != "" {
		c.snap.Name = truncStr(m.Name, 32)
	}
	if m.App != nil && m.App[0] == 1 {
		c.snap.App = m.App
	}
	if m.Jersey != "" {
		c.snap.Jersey = truncStr(m.Jersey, 16)
	}
	if m.Bike != "" {
		c.snap.Bike = truncStr(m.Bike, 16)
	}
	if m.Src == "virtual_simulator" || m.Src == "ble_hardware" {
		c.snap.Src = m.Src
	}
	c.lastSeen = time.Now()
}

func (c *Client) ApplyTelemetry(m ClientMsg) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.snap.DistM = m.DistM
	c.snap.SpeedKmh = clamp(m.SpeedKmh, 0, 125)
	c.snap.PowerW = int(clamp(float64(m.PowerW), 0, 2500))
	c.snap.Wkg = clamp(m.Wkg, 0, 25)
	c.snap.Cadence = int(clamp(float64(m.Cadence), 0, 220))
	c.snap.GradePct = clamp(m.GradePct, -25, 25)
	c.snap.LaneM = clamp(m.LaneM, -3.5, 3.5)
	c.snap.Draft = clamp(m.Draft, 0, 0.45)
	c.snap.Lat = m.Lat
	c.snap.Lon = m.Lon
	c.snap.EleM = m.EleM
	c.snap.Heading = m.Heading
	c.lastSeen = time.Now()
}

func (c *Client) SetEmote(code string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.snap.Emote = truncStr(code, 16)
	c.emoteUntil = time.Now().Add(4 * time.Second)
}

func (c *Client) Close(code websocket.StatusCode, reason string) {
	c.closeOnce.Do(func() {
		c.sendMu.Lock()
		c.closed = true
		close(c.send)
		c.sendMu.Unlock()
		if c.conn != nil {
			_ = c.conn.Close(code, reason)
		}
	})
}

func (c *Client) writePump(ctx context.Context) {
	pingTicker := time.NewTicker(20 * time.Second)
	defer pingTicker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case msg, ok := <-c.send:
			if !ok {
				return
			}
			wCtx, cancel := context.WithTimeout(ctx, writeTimeout)
			err := c.conn.Write(wCtx, websocket.MessageText, msg)
			cancel()
			if err != nil {
				c.Close(websocket.StatusGoingAway, "write error")
				return
			}
		case <-pingTicker.C:
			pCtx, cancel := context.WithTimeout(ctx, writeTimeout)
			err := c.conn.Ping(pCtx)
			cancel()
			if err != nil {
				c.Close(websocket.StatusGoingAway, "ping timeout")
				return
			}
		}
	}
}

func truncStr(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}

func clamp(v, lo, hi float64) float64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}
