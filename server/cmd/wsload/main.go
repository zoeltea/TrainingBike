package main

import (
	"bytes"
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"math"
	"net/http"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
)

func main() {
	baseURL := flag.String("url", "http://127.0.0.1:8080", "Server HTTP base URL")
	wsURL := flag.String("ws", "ws://127.0.0.1:8080/ws/ride", "Server WebSocket URL")
	riders := flag.Int("riders", 500, "Total concurrent simulated riders")
	durSec := flag.Int("duration", 20, "Test duration in seconds")
	slowPct := flag.Int("slow-pct", 10, "Percentage of slow consumers")
	staggerMs := flag.Int("stagger-ms", 4, "Milliseconds between WebSocket dials to avoid OS SYN backlog drops")
	flag.Parse()

	tiers := []string{"pacer-10", "pacer-15", "pacer-20", "pacer-25", "pacer-30", "pacer-35", "pacer-40"}
	client := &http.Client{Timeout: 10 * time.Second}

	// Register one shared token template or a few accounts per tier (WS uses JWT subject)
	tokens := make([]string, *riders)
	fmt.Printf("[wsload] registering %d load-test riders against %s...\n", *riders, *baseURL)

	var regWg sync.WaitGroup
	sem := make(chan struct{}, 20)
	var regErrors atomic.Int64
	for i := 0; i < *riders; i++ {
		regWg.Add(1)
		go func(idx int) {
			defer regWg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			body, _ := json.Marshal(map[string]string{
				"email":       fmt.Sprintf("loadtest_%d_%d@tb.local", time.Now().UnixNano(), idx),
				"password":    "LoadTest12345!",
				"displayName": fmt.Sprintf("Rider%d", idx),
			})
			resp, err := client.Post(*baseURL+"/api/v1/auth/register", "application/json", bytes.NewReader(body))
			if err != nil {
				regErrors.Add(1)
				return
			}
			defer resp.Body.Close()
			var out struct {
				Tokens struct {
					AccessToken string `json:"accessToken"`
				} `json:"tokens"`
			}
			if err := json.NewDecoder(resp.Body).Decode(&out); err != nil || out.Tokens.AccessToken == "" {
				regErrors.Add(1)
				return
			}
			tokens[idx] = out.Tokens.AccessToken
		}(i)
	}
	regWg.Wait()
	fmt.Printf("[wsload] registered=%d errors=%d\n", *riders-int(regErrors.Load()), regErrors.Load())

	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(*durSec)*time.Second)
	defer cancel()

	var connected, rxCount, txCount, connErrs atomic.Int64
	var latMu sync.Mutex
	latencies := make([]float64, 0, *riders*10)

	var wg sync.WaitGroup
	for i := 0; i < *riders; i++ {
		if tokens[i] == "" {
			continue
		}
		if *staggerMs > 0 && i > 0 {
			time.Sleep(time.Duration(*staggerMs) * time.Millisecond)
		}
		wg.Add(1)
		go func(idx int, tok string) {
			defer wg.Done()
			tier := tiers[idx%len(tiers)]
			room := "peloton:" + tier
			u := fmt.Sprintf("%s?token=%s&room=%s", *wsURL, tok, room)
			conn, _, err := websocket.Dial(ctx, u, nil)
			if err != nil {
				connErrs.Add(1)
				return
			}
			defer conn.Close(websocket.StatusNormalClosure, "done")
			connected.Add(1)

			isSlow := (idx % 100) < *slowPct
			joinBytes, _ := json.Marshal(map[string]any{
				"t": "join", "room": room, "name": fmt.Sprintf("R%d", idx),
				"jersey": "#06b6d4", "bike": "#111317", "weightKg": 70, "src": "virtual_simulator",
			})
			_ = conn.Write(ctx, websocket.MessageText, joinBytes)

			// Reader goroutine
			go func() {
				for {
					if isSlow {
						time.Sleep(150 * time.Millisecond)
					}
					_, data, err := conn.Read(ctx)
					if err != nil {
						return
					}
					rxCount.Add(1)
					var env struct {
						T     string `json:"t"`
						SrvTs int64  `json:"srvTs"`
					}
					if json.Unmarshal(data, &env) == nil && env.T == "batch" && env.SrvTs > 0 {
						lat := float64(time.Now().UnixMilli() - env.SrvTs)
						if lat >= 0 && lat < 5000 {
							latMu.Lock()
							if len(latencies) < 50000 {
								latencies = append(latencies, lat)
							}
							latMu.Unlock()
						}
					}
				}
			}()

			// Telemetry writer at 1 Hz
			ticker := time.NewTicker(1 * time.Second)
			defer ticker.Stop()
			dist := float64(1000 + (idx%20)*2)
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					dist += 9.5 + math.Sin(float64(idx))*0.4
					tel, _ := json.Marshal(map[string]any{
						"t": "tel", "d": dist, "v": 34.2, "w": 195, "wkg": 2.78,
						"rpm": 88, "g": 0.2, "lane": 0.9 + float64(idx%3)*0.3,
						"draft": 0.36, "ts": time.Now().UnixMilli(),
					})
					if err := conn.Write(ctx, websocket.MessageText, tel); err != nil {
						return
					}
					txCount.Add(1)
				}
			}
		}(i, tokens[i])
	}
	wg.Wait()

	sort.Float64s(latencies)
	p50, p95, p99 := 0.0, 0.0, 0.0
	if len(latencies) > 0 {
		p50 = latencies[len(latencies)*50/100]
		p95 = latencies[len(latencies)*95/100]
		p99 = latencies[len(latencies)*99/100]
	}
	fmt.Printf("[wsload DONE] connected=%d connErr=%d tx=%d rx=%d batchLatencyMs(p50=%.1f p95=%.1f p99=%.1f samples=%d)\n",
		connected.Load(), connErrs.Load(), txCount.Load(), rxCount.Load(), p50, p95, p99, len(latencies))
}
