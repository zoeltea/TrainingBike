package main

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"trainingbike-server/internal/api"
	"trainingbike-server/internal/config"
	"trainingbike-server/internal/db"
	"trainingbike-server/internal/peloton"
	"trainingbike-server/internal/realtime"
	"trainingbike-server/internal/store"
	"trainingbike-server/internal/worldbots"
)

func main() {
	cfg := config.Load()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	var st store.Store
	storageMode := "postgres"
	if cfg.DatabaseURL != "" && !cfg.AllowDevMemoryStore {
		pg, err := db.OpenPostgres(ctx, cfg.DatabaseURL)
		if err != nil {
			log.Fatalf("failed to connect PostgreSQL: %v", err)
		}
		st = pg
	} else {
		if cfg.DatabaseURL != "" {
			if pg, err := db.OpenPostgres(ctx, cfg.DatabaseURL); err == nil {
				st = pg
			} else {
				log.Printf("WARN: PostgreSQL unavailable (%v); using dev in-memory store", err)
				st = store.NewMemoryStore()
				storageMode = "memory"
			}
		} else {
			st = store.NewMemoryStore()
			storageMode = "memory"
		}
	}
	defer st.Close()

	if err := api.EnsureSeeded(ctx, st); err != nil {
		log.Fatalf("failed to seed segments: %v", err)
	}

	hub := realtime.NewHub(cfg.AllowedOrigins)
	pm := peloton.NewManager(hub.RoomHumanCount)
	wb := worldbots.NewManager(cfg.WorldBotCount)
	hub.AttachPelotons(pm)
	hub.AttachWorldBots(wb)
	pm.Start()
	hub.Start()
	defer pm.Stop()
	defer hub.Stop()

	srv := api.NewServer(cfg, st, hub, pm)
	httpSrv := &http.Server{
		Addr:              fmt.Sprintf("%s:%d", cfg.Host, cfg.Port),
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	go func() {
		api.WriteStartupBanner(cfg, storageMode)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("listen error: %v", err)
		}
	}()

	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	log.Println("[TrainingBike Server] shutting down gracefully...")
	shutCtx, shutCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutCancel()
	_ = httpSrv.Shutdown(shutCtx)
}
