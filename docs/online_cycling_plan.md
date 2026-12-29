# Blueprint Lengkap: Mode Online, Login (Email & Google), Live Multiplayer, Group Ride & KOM (`TrainingBike Online`)

Dokumen ini adalah **spesifikasi rancangan teknis lengkap (Fase 1 s.d. Fase 5 + Load Test)** untuk menghadirkan fitur bersepeda **Online** berbasis **server sendiri (self-hosted)** yang sangat hemat memori dan tahan uji beban (*load test*), dengan tetap menjaga mode **100% Offline-First** di Web PWA, Desktop Windows (Electron), dan Android (Capacitor).

> [!IMPORTANT]
> Dokumen ini berstatus **Rancangan Detail (Pre-Implementation Blueprint)** untuk direview terlebih dahulu. Belum ada kode aplikasi yang diubah sebelum rancangan disetujui.

---

## 1. Rekomendasi Stack Server Sendiri (Hemat Memori & Tahan Load Test)

### A. Perbandingan Kandidat Backend untuk Realtime WebSocket + REST API

| Kriteria | **Go 1.24 (`net/http` + `coder/websocket` + `pgx/v5`) — REKOMENDASI** | Rust (`axum` + `tokio` + `sqlx`) | Node.js (Fastify + `ws`) | Bun (`Bun.serve`) |
| :--- | :--- | :--- | :--- | :--- |
| **RAM Idle (Server Nyala)** | **~15 – 22 MB** | ~10 – 18 MB | ~75 – 120 MB | ~45 – 75 MB |
| **RAM @ 1.000 Pesepeda Live (WS)** | **~45 – 85 MB** | ~30 – 60 MB | ~320 – 550 MB | ~180 – 320 MB |
| **RAM @ 5.000 Pesepeda Live (WS)** | **~180 – 320 MB** | ~110 – 220 MB | ~1,1 – 1,8 GB | ~650 MB – 1,1 GB |
| **Latensi Broadcast (p95)** | **< 25 ms** | < 15 ms | 40 – 140 ms (GC spike) | 25 – 80 ms |
| **Ukuran Deployment** | **1 Binary statis (~14 MB)**, `CGO_ENABLED=0` | 1 Binary statis (~12 MB) | Image ~200+ MB + `node_modules` | Image ~120 MB |
| **Kecepatan Dev & Maintenance** | **Sangat Cepat & Mudah** | Lambat (borrow checker + compile time lama) | Cepat | Cepat (ekosistem masih muda) |
| **Profiling & Load Test Built-in** | `net/http/pprof`, race detector `-race`, native goroutine stress tool | Eksternal | Eksternal | Terbatas |

### B. Pilihan Final yang Direkomendasikan
1. **API & Realtime Server**: **Pure Go 1.24 (`CGO_ENABLED=0`)**
   - Router: Go 1.24 standard library `net/http` (sudah mendukung method + path pattern seperti `GET /api/v1/groups/{code}` tanpa framework berat!).
   - WebSocket: `github.com/coder/websocket` (super ringan, support `context.Context`, zero-alloc read/write, standar produksi modern).
   - PostgreSQL Driver: `github.com/jackc/pgx/v5/pgxpool` (driver tercepat & paling hemat memori di Go).
   - Password Hash: `golang.org/x/crypto/argon2` (Argon2id + concurrency semaphore agar login brute-force tidak bisa meledakkan RAM).
   - JWT: `github.com/golang-jwt/jwt/v5` (HS256 / Ed25519).
   - **Tanpa Redis untuk Single-Node**: Hub WebSocket disimpan *in-memory* menggunakan *sharded map* (`sync.RWMutex` per room). Untuk **1 server hingga 10.000 pesepeda online bersamaan**, ini jauh lebih cepat dan hemat ~100 MB RAM daripada menambah Redis. Redis Pub/Sub baru dibutuhkan jika nanti skala melebihi 1 mesin (>10.000 concurrent riders).
2. **Database Utama**: **PostgreSQL 16 (Alpine)** dengan profil tuning hemat RAM (~80–130 MB RSS untuk VPS 1–2 GB).
3. **Storage File `.fit` / Telemetry**: Lokal disk terkompresi gzip (`data/activities/{user_id}/{activity_id}.fit.gz`) dengan streaming langsung (tanpa memuat seluruh file ke RAM, dapat dipindah ke S3/MinIO kapan saja).
4. **Reverse Proxy / Publikasi Aman**: Siap di balik **Cloudflare Tunnel (`cloudflared`)** tanpa membuka port router publik, atau **Caddy** (~20 MB RAM, auto-HTTPS).
5. **Kesiapan Lingkungan Lokal Saat Ini**:
   - Di mesin ini sudah terpasang **`go1.24.3`**, **`Docker`**, **`Node.js`**, dan **`k6 v1.7.1`** — sehingga server Go, database PostgreSQL Docker, aplikasi frontend, hingga stress test `k6` bisa langsung dijalankan dan diverifikasi secara lokal sebelum di-deploy ke VPS!

### C. Teknik Optimasi Memori & Tahan Beban di Server Go
1. **`GOMEMLIMIT=256MiB` & `GOGC=75`**: Memaksa garbage collector Go menjaga konsumsi memori tetap rendah dan stabil bahkan di VPS 512 MB – 1 GB.
2. **Non-Blocking Bounded Send Queue per Client (`chan []byte`, kapasitas 8)**: Jika 1 pesepeda koneksinya macet/lambat, paket lama langsung di-drop (*drop-oldest*) dan koneksi yang stale > 25 detik diputus rapi — **tidak pernah** menyebabkan kebocoran goroutine atau antrean RAM menumpuk.
3. **Pre-Serialized Tick Broadcast (250 ms – 500 ms) + `sync.Pool`**: Daripada mem-broadcast langsung setiap paket masuk ($O(N^2)$ alokasi JSON), room mengumpulkan perubahan state lalu menyusun **1 snapshot batch** setiap 350 ms untuk dikirim ke peserta room.
4. **Spatial Interest Management (Batas 44 Avatar Terdekat: 8 Bot + hingga 36 Rider)**: Jika ada 200 pesepeda dalam 1 rute/peloton, setiap klien menerima update 3D detail (2 Hz) untuk **8 bot peloton permanen + maks. 36 rider manusia terdekat** dalam radius `±1.500 m` (sehingga rombongan 30 rider + 8 bot = 38 pesepeda tampil utuh 100%!), dan titik peta ringkas (0,2 Hz) untuk sisanya. Bandwidth & CPU klien 3D ikut aman!
5. **Argon2id Concurrency Limiter**: Maksimal 4 operasi hash password paralel (`semaphore`) + rate limiter token-bucket per IP (mis. 10 req/menit pada endpoint `/auth/login`), sehingga serangan login spam tidak bisa menghabiskan RAM server.

---

## 2. Alur Startup: Gerbang Pilihan Mode (Deteksi Internet & Paksa Offline)

Sesuai kebutuhan, sebelum membuka Dashboard utama ([Layout.tsx](../src/components/Layout.tsx)), aplikasi menampilkan layar **`ModeSelectorScreen`** tepat setelah database lokal siap (`dbReady === true` di [App.tsx](../src/App.tsx)).

### A. Deteksi Koneksi 2 Lapis (`useConnectivityProbe`)
Tidak cukup hanya mengandalkan `navigator.onLine` (karena di Windows/Electron sering bernilai `true` meski Wi-Fi tidak ada internet atau server sedang mati). Sistem mengecek 2 lapis:
1. **Lapis 1 (Instan 0 ms)**: `navigator.onLine` + event `window.addEventListener('online' / 'offline')`.
2. **Lapis 2 (Verifikasi Server Real)**: `GET {API_BASE_URL}/api/v1/healthz` dengan timeout **2.500 ms**.
   - Jika sukses `200 OK`: status = **`online`**, menampilkan latensi ping (ms) dan jumlah pesepeda yang sedang live (`onlineRidersCount`).
   - Jika `navigator.onLine === false` ATAU probe gagal/timeout: status = **`offline`**.

### B. Perilaku UI di Layar Awal (`ModeSelectorScreen`)

```mermaid
flowchart TD
    Boot["Buka TrainingBike"] --> DB["Load Dexie IndexedDB Lokal"]
    DB --> Screen["Tampilkan ModeSelectorScreen"]
    Screen --> Probe["Probe Koneksi: navigator.onLine + GET /api/v1/healthz (timeout 2.5s)"]

    Probe -->|"Server Terjangkau (ONLINE)"| OnlineEnabled["Kartu Online AKTIF + Ping ms + Jumlah Rider Live"]
    Probe -->|"Tidak Ada Internet / Server Mati (OFFLINE)"| OnlineDisabled["Banner: Kamu Sedang Offline — Tombol Online DISABLED"]

    OnlineDisabled --> ForceOffline["User Memilih Tombol: Masuk Mode Offline"]
    OnlineDisabled -.->|"Tombol Cek Ulang / Event online"| Probe

    OnlineEnabled -->|"Pilih Offline"| EnterOffline["sessionMode = offline -> Masuk Dashboard"]
    ForceOffline --> EnterOffline

    OnlineEnabled -->|"Pilih Online"| HasToken{"Refresh Token Tersimpan Valid?"}
    HasToken -->|"Ya"| QuickResume["Quick Resume: Lanjutkan sebagai Nama Akun / Ganti Akun"]
    HasToken -->|"Tidak"| AuthPage["Halaman Login: Email+Password atau Login Google"]

    AuthPage -->|"Login Sukses"| CheckMig{"Ada Data Lokal Belum Dimigrasi?"}
    QuickResume -->|"Lanjutkan"| SyncNow["Bidirectional Sync Cloud <-> IndexedDB"]
    CheckMig -->|"Ya (1x)"| MigDialog["Dialog: Impor Data Lokal ke Akun / Biarkan Terpisah"]
    CheckMig -->|"Tidak"| SyncNow
    MigDialog --> SyncNow
    SyncNow --> EnterOnline["sessionMode = online -> Masuk Dashboard"]
```

### C. Aturan Ketat Kondisi Offline vs Online
- **Saat Offline (`connectivity === 'offline'`)**:
  - Muncul banner informasi yang jelas & mencolok:
    > **"Kamu sedang offline — tidak ada koneksi internet atau server tidak dapat dijangkau. Mode Online dinonaktifkan; silakan lanjutkan menggunakan Mode Offline."**
  - Tombol **Mode Online** berstatus **`disabled`** (tidak bisa diklik, kursor `not-allowed`, ikon `WifiOff`).
  - Tombol **`Masuk Mode Offline`** disorot sebagai tombol aksi utama (warna `#f05423`).
  - Tersedia tombol kecil **`Cek Ulang Koneksi`** (dan jika Wi-Fi/internet tiba-tiba tersambung saat masih di layar ini, listener `online` otomatis melakukan probe ulang dan mengaktifkan tombol Online).
- **Saat Memeriksa (`connectivity === 'checking'`, maks 2,5 detik)**:
  - Tombol **Masuk Mode Offline** **tetap bisa langsung diklik** tanpa harus menunggu probe selesai, sedangkan tombol Online menampilkan spinner *"Memeriksa server..."*.
- **Saat Sedang Bersepeda Online Lalu Internet Putus di Tengah Jalan**:
  - Rekaman latihan & koneksi sensor BLE **TIDAK dihentikan**.
  - Indikator di Cockpit 3D berubah menjadi `Reconnecting...` (amber), avatar pesepeda remote yang tidak update > 8 detik memudar halus.
  - Begitu koneksi kembali, WebSocket *auto-reconnect* dengan exponential backoff (1s → 2s → 4s → maks 15s), dan hasil aktivitas masuk `syncQueue` agar otomatis terkirim saat online.
- **Pindah Mode dari Dalam Dashboard**:
  - Di sidebar [Layout.tsx](../src/components/Layout.tsx), badge mode (`Offline` / `Online · Nama`) bisa diklik untuk berpindah mode atau kembali ke gerbang pilihan — **terkunci saat `rideStatus !== 'idle'`** agar sesi riding aman.

---

## 3. Arsitektur Autentikasi: Email/Password + Google OAuth 2.0 (Lintas Platform)

### A. Metode Login yang Didukung
1. **Email & Password**:
   - Registrasi (`email`, `password` min. 8 karakter, `displayName`) → hash **Argon2id** (`memory=32MB, iterations=2, parallelism=1, salt=16B, key=32B`).
   - Login (`email`, `password`) → mengembalikan JWT Access Token (15 menit) + Refresh Token (30 hari).
2. **Login dengan Google (OAuth 2.0 Authorization Code + PKCE)**:
   - Menggunakan standar **OpenID Connect** (`scope: openid email profile`) melalui server Go kita sendiri (sehingga `GOOGLE_CLIENT_SECRET` **hanya tersimpan di server**, tidak pernah bocor ke frontend/APK/Electron!).
   - **Account Linking Otomatis**: Jika user sebelumnya daftar via Email+Password lalu login Google dengan alamat email yang sama (`email_verified = true`), server otomatis menautkan `oauth_identities` ke `user_id` yang sama tanpa membuat akun ganda.

### B. Alur Google OAuth Lintas Platform (Web, Electron Desktop, Android)

```mermaid
sequenceDiagram
    participant App as TrainingBike Client (Web / Electron / Android)
    participant API as Go Auth Server (/api/v1/auth/google/*)
    participant Google as Google OAuth 2.0

    App->>API: 1. Buka /api/v1/auth/google/start?platform=web|electron|android&code_challenge=...
    API->>Google: 2. Redirect ke accounts.google.com (state + PKCE + nonce)
    Google-->>API: 3. Callback /api/v1/auth/google/callback?code=...&state=...
    API->>Google: 4. Tukar code -> Google ID Token & Verifikasi Email
    API->>API: 5. Upsert user + terbitkan one-time exchange_code (berlaku 60 detik)

    alt Platform = Web PWA
        API-->>App: Redirect ke https://app-url/?auth_code=...
    else Platform = Electron Desktop
        API-->>App: Redirect ke http://127.0.0.1:17421/auth/callback?auth_code=...
    else Platform = Android Capacitor
        API-->>App: Redirect ke com.trainingbike.app://auth/callback?auth_code=...
    end

    App->>API: 6. POST /api/v1/auth/oauth/exchange (auth_code + code_verifier)
    API-->>App: 7. Kembalikan accessToken (JWT 15m) + refreshToken (30d) + user profile
```

### C. Keamanan Token & Penyimpanan Kredensial
- **Access Token (JWT)**: Hidup singkat **15 menit**, disimpan di memori aplikasi (Zustand), dikirim lewat header `Authorization: Bearer <token>`.
- **Refresh Token**: Random 256-bit opaque token, disimpan di PostgreSQL dalam bentuk **SHA-256 hash** dengan **Token Rotation** (setiap refresh menerbitkan token baru & membatalkan yang lama; jika token lama dipakai ulang → indikasi pencurian → cabut seluruh family sesi!).
- **Penyimpanan di Klien**:
  - **Electron Desktop**: Enkripsi refresh token menggunakan Electron **`safeStorage`** (`electron/main.cjs` IPC), bukan plaintext.
  - **Web PWA**: `HttpOnly; Secure; SameSite=Lax` cookie pada endpoint `/api/v1/auth/refresh` (atau storage terisolasi saat dev localhost).
  - **Android Capacitor**: Preferences / encrypted native storage.
- **Penyimpanan Secret Server**: Semua rahasia (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `JWT_SECRET`, `POSTGRES_PASSWORD`) disimpan di `C:\secrets\projects\trainingbike\dev\server.env` (mengikuti konvensi `C:\secrets`), **tidak pernah** masuk repositori Git.

---

## 4. Struktur Folder Monorepo yang Direncanakan

```text
TrainingBike/
├── docs/
│   └── online_cycling_plan.md            # Dokumen blueprint ini
├── server/                                # Backend Pure Go 1.24 (CGO_ENABLED=0)
│   ├── go.mod / go.sum
│   ├── Dockerfile                         # Multi-stage scratch/alpine (~15 MB image)
│   ├── docker-compose.yml                 # Go API + PostgreSQL 16 (low-RAM tuned)
│   ├── .env.example                       # Template variabel (tanpa secret)
│   ├── cmd/
│   │   ├── server/main.go                 # Entrypoint REST + WebSocket + graceful shutdown
│   │   └── wsload/main.go                 # Tool stress-test WebSocket ribuan rider (Go native)
│   ├── internal/
│   │   ├── config/config.go               # Env loader & validation
│   │   ├── db/
│   │   │   ├── postgres.go                # pgxpool + auto-migration embed
│   │   │   └── migrations/
│   │   │       ├── 001_init_auth_profiles.sql
│   │   │       ├── 002_sync_entities.sql
│   │   │       └── 003_groups_and_segments.sql
│   │   ├── auth/
│   │   │   ├── password.go                # Argon2id + concurrency semaphore
│   │   │   ├── jwt.go                     # Access JWT + Refresh rotation + reuse detection
│   │   │   ├── google.go                  # Google OAuth 2.0 + PKCE + account linking
│   │   │   └── middleware.go              # Auth guard + IP/user rate limiter
│   │   ├── sync/handler.go                # Bidirectional sync + gzip .fit file upload/download
│   │   ├── realtime/
│   │   │   ├── hub.go                     # Sharded Room Hub (in-memory, zero Redis)
│   │   │   ├── room.go                    # Tick broadcaster 350ms + spatial filter (hingga 44 rider peloton)
│   │   │   ├── client.go                  # Bounded send chan (cap=8, drop-oldest) + ping/pong
│   │   │   └── protocol.go                # Compact JSON message types (termasuk wind & peloton bots)
│   │   ├── peloton/
│   │   │   ├── manager.go                 # 7 Tier RoboPacer (1.0..4.0 W/kg) x min. 8 bot permanen 24/7
│   │   │   ├── wind.go                    # Simulasi vektor kecepatan & arah angin sinkron per rute
│   │   │   └── physics.go                 # Fisika kecepatan bot peloton (gradien + drafting + angin)
│   │   ├── groups/handler.go              # Private/Public Group Rides + kode 6 karakter + lobby
│   │   └── segments/
│   │       ├── handler.go                 # Segment KOM/QOM CRUD & leaderboard query
│   │       ├── detector.go                # Validasi effort + anti-cheat hardware/Wkg check
│   │       └── presets.go                 # Seed segmen ikonik Bandung Raya
│   └── loadtest/
│       ├── k6_rest_auth_sync.js           # k6 load test REST Auth, Sync & Leaderboard
│       ├── k6_ws_peloton.js               # k6 load test WebSocket multiplayer
│       └── run_loadtest.ps1               # Skrip runner + capture memory RSS & pprof
└── src/                                   # Frontend React 19 + Electron + Capacitor
    ├── core/
    │   ├── aerodynamics.ts                # Kalkulasi Drafting Peloton (0-45%) + Vektor Headwind/Tailwind + Hemat Watt
    │   ├── online/
    │   │   ├── config.ts                  # API/WS base URL (env + runtime override)
    │   │   ├── connectivity.ts            # 2-layer online/offline probe (/healthz 2.5s)
    │   │   ├── authClient.ts              # Login, Register, Google OAuth PKCE, Token Refresh
    │   │   ├── syncEngine.ts              # SyncQueue processor + 1x local migration
    │   │   ├── realtimeClient.ts          # WS auto-reconnect + telemetry 1-2Hz + Peloton/Wind state + Ride On
    │   │   ├── pelotonClient.ts           # Daftar 7 Tier RoboPacer + Teleport/Join Peloton
    │   │   ├── groupRideClient.ts         # Create/Join/Start Group Ride room
    │   │   └── leaderboardClient.ts       # Segment KOM fetch & effort submission
    │   └── world3d/
    │       └── remoteRiders3d.ts          # Pool 3D hingga 44 rider + 2-tier LOD + Beacon Pacer + Wind/Draft streaks
    ├── pages/
    │   ├── ModeSelectorScreen.tsx         # Gerbang Offline vs Online (auto-disable saat offline)
    │   ├── AuthScreen.tsx                 # Form Login/Register Email + tombol Login Google
    │   └── GroupRidePage.tsx / Modal      # Pemilih 7 Tier Peloton, Lobby Group Ride & Leaderboard KOM
    └── components/
        ├── LocalMigrationModal.tsx        # Dialog 1x impor data lokal saat pertama login
        └── LiveOverlayHud.tsx             # Badge LIVE/Reconnecting + Draft Gauge + Kompas Angin + Zona Pacer + Ride On
```

---

## 5. Skema Database PostgreSQL 16 & Dexie v5 (Offline-First Sync)

### A. Tabel PostgreSQL (`server/internal/db/migrations/`)

```sql
-- 1. Akun & Autentikasi
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email           TEXT NOT NULL UNIQUE,
    email_verified  BOOLEAN NOT NULL DEFAULT FALSE,
    password_hash   TEXT, -- NULL jika hanya daftar lewat Google OAuth
    display_name    TEXT NOT NULL,
    avatar_url      TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE oauth_identities (
    provider        TEXT NOT NULL, -- 'google'
    provider_sub    TEXT NOT NULL, -- Google unique 'sub'
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email           TEXT NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, provider_sub)
);

CREATE TABLE refresh_tokens (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    family_id       UUID NOT NULL,
    token_hash      BYTEA NOT NULL UNIQUE, -- SHA-256
    device_label    TEXT,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);

-- 2. Profil Pesepeda (1:1 dengan users)
CREATE TABLE rider_profiles (
    user_id               UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name                  TEXT NOT NULL,
    ftp                   INT NOT NULL DEFAULT 220,
    weight_kg             REAL NOT NULL DEFAULT 70,
    bike_weight_kg        REAL NOT NULL DEFAULT 8.5,
    max_hr                INT NOT NULL DEFAULT 188,
    resting_hr            INT NOT NULL DEFAULT 56,
    wheel_circumference   INT NOT NULL DEFAULT 2105,
    cda                   REAL NOT NULL DEFAULT 0.32,
    crr                   REAL NOT NULL DEFAULT 0.004,
    trainer_difficulty    INT NOT NULL DEFAULT 50,
    jersey_color          TEXT NOT NULL DEFAULT '#06b6d4',
    bike_color            TEXT NOT NULL DEFAULT '#e2e8f0',
    prefs_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at_ms         BIGINT NOT NULL
);

-- 3. Aktivitas (ringkasan di Postgres, telemetry detail/FIT terkompresi di disk)
CREATE TABLE activities (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title             TEXT NOT NULL,
    mode              TEXT NOT NULL,
    route_id          TEXT,
    route_name        TEXT,
    workout_id        TEXT,
    sensor_source     TEXT NOT NULL DEFAULT 'ble_hardware', -- 'ble_hardware' | 'virtual_simulator'
    started_at_ms     BIGINT NOT NULL,
    ended_at_ms       BIGINT NOT NULL,
    ftp_at_ride       INT NOT NULL,
    summary_json      JSONB NOT NULL,
    telemetry_path    TEXT, -- path relatif file .json.gz / .fit.gz di disk server
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);
CREATE INDEX idx_activities_user_started ON activities(user_id, started_at_ms DESC);

-- 4. Rute Custom, Lokasi Tersimpan, Workout Custom, & Training Plan
CREATE TABLE custom_routes (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    description       TEXT NOT NULL DEFAULT '',
    total_distance_m  REAL NOT NULL,
    elevation_gain_m  REAL NOT NULL,
    max_grade_pct     REAL NOT NULL,
    payload_json      JSONB NOT NULL, -- points, landmarks, roadSegments
    is_public         BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE saved_locations (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name              TEXT NOT NULL,
    region            TEXT NOT NULL, -- utara|pusat|timur|selatan|barat
    lat               DOUBLE PRECISION NOT NULL,
    lon               DOUBLE PRECISION NOT NULL,
    source_query      TEXT,
    display_name      TEXT,
    created_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE custom_workouts (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    payload_json      JSONB NOT NULL,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

CREATE TABLE training_plans (
    id                TEXT NOT NULL,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_active         BOOLEAN NOT NULL DEFAULT FALSE,
    payload_json      JSONB NOT NULL,
    deleted_at        TIMESTAMPTZ,
    updated_at_ms     BIGINT NOT NULL,
    PRIMARY KEY (user_id, id)
);

-- 5. Group Rides (Fase 5)
CREATE TABLE group_rides (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    room_code         TEXT NOT NULL UNIQUE, -- mis. 'BDG482' (6 karakter)
    host_user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title             TEXT NOT NULL,
    route_id          TEXT NOT NULL,
    route_snapshot    JSONB NOT NULL,       -- otomatis berbagi rute custom multi-tujuan!
    visibility        TEXT NOT NULL DEFAULT 'private', -- 'private' | 'public'
    keep_together     BOOLEAN NOT NULL DEFAULT FALSE,  -- opsional rubber-banding peloton
    status            TEXT NOT NULL DEFAULT 'lobby',   -- 'lobby' | 'countdown' | 'active' | 'finished'
    max_riders        INT NOT NULL DEFAULT 50,
    scheduled_at      TIMESTAMPTZ,
    started_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE group_ride_members (
    group_id          UUID NOT NULL REFERENCES group_rides(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_ready          BOOLEAN NOT NULL DEFAULT FALSE,
    joined_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, user_id)
);

-- 6. Segmen & Leaderboard KOM/QOM (Fase 5)
CREATE TABLE segments (
    id                TEXT PRIMARY KEY, -- mis. 'seg-ledeng-lembang', 'seg-padasuka-moko'
    route_id          TEXT NOT NULL,
    name              TEXT NOT NULL,
    region            TEXT NOT NULL,
    start_dist_m      REAL NOT NULL,
    end_dist_m        REAL NOT NULL,
    start_lat         DOUBLE PRECISION NOT NULL,
    start_lon         DOUBLE PRECISION NOT NULL,
    end_lat           DOUBLE PRECISION NOT NULL,
    end_lon           DOUBLE PRECISION NOT NULL,
    distance_m        REAL NOT NULL,
    elevation_gain_m  REAL NOT NULL,
    avg_grade_pct     REAL NOT NULL,
    category          TEXT NOT NULL -- 'Cat 4' | 'Cat 3' | 'Cat 2' | 'Cat 1' | 'HC'
);

CREATE TABLE segment_efforts (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    segment_id        TEXT NOT NULL REFERENCES segments(id) ON DELETE CASCADE,
    user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id       TEXT NOT NULL,
    elapsed_sec       REAL NOT NULL,
    avg_power_w       REAL NOT NULL,
    avg_wkg           REAL NOT NULL,
    avg_hr_bpm        REAL,
    avg_speed_kmh     REAL NOT NULL,
    sensor_source     TEXT NOT NULL, -- 'ble_hardware' | 'virtual_simulator'
    is_verified       BOOLEAN NOT NULL DEFAULT TRUE,
    recorded_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_segment_leaderboard
    ON segment_efforts(segment_id, is_verified, sensor_source, elapsed_sec ASC);
```

### B. Tuning PostgreSQL 16 Hemat Memori (VPS 1–2 GB)
Di `docker-compose.yml`:
- `shared_buffers=128MB`
- `effective_cache_size=256MB`
- `work_mem=4MB`
- `maintenance_work_mem=32MB`
- `max_connections=50` (cukup karena Go memakai `pgxpool` maks 20 koneksi efisien!)
- Estimasi total RSS PostgreSQL + Go API Server saat idle: **~100 – 150 MB total**.

### C. Upgrade Dexie v5 di Frontend ([database.ts](../src/db/database.ts))
- Menambahkan field opsional `ownerId?: string` (`'local'` untuk data offline, `<user_id>` untuk akun online) dan `syncStatus?: 'local_only' | 'pending' | 'synced'` pada tabel lokal.
- Menambahkan 2 tabel baru:
  - `syncQueue`: `++seq, ownerId, entityType, entityId, createdAt` (FIFO queue tahan offline).
  - `authMeta`: `key` (menyimpan info akun terakhir untuk tombol *Quick Resume* — **tanpa password**).
- Backward-compatible penuh: seluruh data lama yang belum punya `ownerId` otomatis diperlakukan sebagai `'local'`.

---

## 6. Kontrak REST API (`/api/v1`) & WebSocket (`/ws/ride`)

### A. REST API Endpoints

| Kategori | Method & Endpoint | Fungsi |
| :--- | :--- | :--- |
| **Health** | `GET /api/v1/healthz` | Probe koneksi ringan (`{ status, serverTimeMs, onlineRidersCount }`, tanpa auth) |
| **Auth** | `POST /api/v1/auth/register` | Daftar dengan Email + Password (Argon2id) + Display Name |
| **Auth** | `POST /api/v1/auth/login` | Login Email + Password → Access JWT + Refresh Token |
| **Auth** | `GET /api/v1/auth/google/start` | Mulai OAuth 2.0 PKCE Google (`?platform=web\|electron\|android&code_challenge=...`) |
| **Auth** | `GET /api/v1/auth/google/callback` | Callback dari Google → terbitkan `auth_code` 60 detik & redirect ke client |
| **Auth** | `POST /api/v1/auth/oauth/exchange` | Tukar `auth_code` + `code_verifier` → Access JWT + Refresh Token |
| **Auth** | `POST /api/v1/auth/refresh` | Rotasi Refresh Token → Access JWT + Refresh Token baru |
| **Auth** | `POST /api/v1/auth/logout` | Revoke family refresh token saat ini |
| **Auth** | `GET /api/v1/me` | Profil akun & statistik singkat |
| **Sync** | `GET /api/v1/sync/pull?sinceMs=<ts>` | Tarik delta profil, rute custom, lokasi tersimpan, workout, training plan, ringkasan aktivitas |
| **Sync** | `POST /api/v1/sync/push` | Push batch perubahan lokal dari `syncQueue` (idempoten, last-write-wins via `updatedAtMs`) |
| **Sync** | `PUT /api/v1/activities/{id}/telemetry` | Upload telemetry detail / `.fit` terkompresi gzip (streaming ke disk) |
| **Sync** | `GET /api/v1/activities/{id}/telemetry` | Unduh telemetry detail aktivitas saat user membuka detail di perangkat lain |
| **Live** | `GET /api/v1/worlds/active` | Daftar rute yang sedang ramai pesepeda live (jumlah rider + kondisi angin aktif per rute) |
| **Peloton** | `GET /api/v1/pelotons` | Daftar **7 Tier RoboPacer Peloton** (`1.0` s.d. `4.0 W/kg`): rute, posisi km, kecepatan saat ini, `botCount` (8), `humanCount`, & `totalPackCount` (`8 + humanCount`) |
| **Peloton** | `POST /api/v1/pelotons/{tierId}/join` | Teleport langsung ke tengah peloton (mendapatkan `spawnDistanceM`, `matchSpeedKmh`, `roomId`, dan `windState`) |
| **Group** | `POST /api/v1/groups` | Buat Group Ride baru (preset / rute custom multi-tujuan + setting angin) → dapat `roomCode` 6 karakter |
| **Group** | `GET /api/v1/groups` | Daftar Group Ride publik yang sedang di Lobby / Aktif |
| **Group** | `GET /api/v1/groups/{code}` | Preview detail Group Ride & rute snapshot sebelum bergabung |
| **Group** | `POST /api/v1/groups/{code}/join` | Gabung ke Group Ride (otomatis terima rute snapshot untuk 3D & peta) |
| **Group** | `POST /api/v1/groups/{code}/start` | Khusus Host: mulai countdown 5 detik → seluruh peserta start bersamaan |
| **KOM** | `GET /api/v1/segments?routeId=<id>` | Daftar segmen KOM resmi di rute terkait |
| **KOM** | `GET /api/v1/segments/{id}/leaderboard` | Papan peringkat KOM (`?period=all\|month\|week&verifiedOnly=true`) + posisi user sendiri |
| **KOM** | `POST /api/v1/segments/{id}/efforts` | Kirim hasil segmen saat garis finis segmen dilewati (diverifikasi anti-cheat di server) |

### B. Protokol WebSocket Real-Time (`GET /ws/ride?token=<jwt>&room=<roomId>`)

1. **Client → Server**:
   - `join`: `{ t: "join", room: "peloton:2.5:rshs-lembang", name, jersey, bike, weightKg, src: "ble_hardware"|"virtual_simulator" }`
   - `tel` (1–2 Hz saat riding): `{ t: "tel", d: 2450.5, v: 34.8, w: 185, wkg: 2.64, rpm: 88, g: 1.2, lane: 0.9, draft: 0.36, lat: -6.8812, lon: 107.6011, hdg: 12, ts: 1798400000 }`
   - `kudos`: `{ t: "kudos", to: "<target_uid>" }` (tombol *Ride On!*)
   - `emote`: `{ t: "emote", code: "wave" | "fire" | "climb" | "draft" }`
   - `ready` (khusus Group Lobby): `{ t: "ready", isReady: true }`
2. **Server → Client**:
   - `welcome`: `{ t: "welcome", uid, room, totalHumans, botCount, totalPackCount, wind: { speedKmh, fromDeg, gustKmh }, pacerTargetWkg?, spawnDistM?, groupState? }`
   - `batch` (tiap 350 ms — 8 bot peloton + hingga 36 rider manusia terdekat = maks. 44 avatar): `{ t: "batch", srvTs, totalHumans, botCount, wind: { speedKmh, fromDeg }, bots: [...8 peloton bots...], riders: [...human riders...] }`
   - `map_dots` (tiap 5 detik untuk rider di luar radius 3D): `{ t: "map_dots", dots: [[uid, lat, lon, jersey], ...] }`
   - `kudos_rx`: `{ t: "kudos_rx", fromUid, fromName }`
   - `group_event`: `{ t: "group_event", status: "countdown"|"active", countdownSec: 5, keepTogether: false, groupAvgSpeedKmh?: 26.4 }`

---

## 7. Online RoboPacer Peloton (7 Tier W/kg) & Fisika Aerodinamika (Drafting + Angin)

### A. 7 Tier Online RoboPacer Peloton (Minimal 8 Bot Permanen + Akumulatif Rider)

Saat bersepeda di mode Online, tersedia **7 Peloton RoboPacer** yang berjalan kontinu 24/7 di sisi server Go (`server/internal/peloton/manager.go`) sehingga seluruh pesepeda online yang bergabung melihat posisi pacer, formasi bot, dan kecepatan peloton yang **100% sinkron**:

| Tier ID | Nama Pacer | Target Output | Zona Latihan | Estimasi Pace Flat | Warna Beacon 3D | Bot Permanen | Contoh Jika +30 Rider Masuk |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `pacer-10` | **Pacer 1.0** | **1,0 W/kg** (~70 W @ 70 kg) | Z1 Active Recovery | ~22–24 km/h | Perak (`#94a3b8`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-15` | **Pacer 1.5** | **1,5 W/kg** (~105 W) | Z1–Z2 Easy Spin | ~26–28 km/h | Biru Muda (`#38bdf8`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-20` | **Pacer 2.0** | **2,0 W/kg** (~140 W) | Z2 Endurance | ~29–32 km/h | Biru (`#3b82f6`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-25` | **Pacer 2.5** | **2,5 W/kg** (~175 W) | Z2–Z3 Tempo Ringan | ~33–35 km/h | Hijau (`#10b981`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-30` | **Pacer 3.0** | **3,0 W/kg** (~210 W) | Z3 Tempo | ~36–38 km/h | Kuning (`#eab308`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-35` | **Pacer 3.5** | **3,5 W/kg** (~245 W) | Z3–Z4 Sweetspot | ~38–41 km/h | Oranye (`#f05423`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |
| `pacer-40` | **Pacer 4.0** | **4,0 W/kg** (~280 W) | Z4 Threshold / Race | ~41–44 km/h | Merah (`#ef4444`) | **8 bot** (1 Pacer + 7 Pengiring) | **38 pesepeda** |

**Aturan Kerja Peloton**:
1. **Aturan Minimal 8 Bot (Additive, Tidak Berkurang)**:
   - Setiap peloton **selalu** memiliki **minimal 8 bot aktif permanen** (1 **RoboPacer Leader** dengan beacon cahaya 3D + **7 Bot Peloton** yang membentuk barisan *double paceline / echelon* rapi sepanjang ~14 meter di sekitar Pacer).
   - Setiap pesepeda online asli yang masuk **langsung ditambahkan** ke rombongan tersebut:
     $$\text{Total Pesepeda Peloton} = 8\text{ (bot permanen)} + N_{\text{rider online}}$$
     Contoh: jika 30 rider asli bergabung ke Peloton `2.5 W/kg`, total rombongan menjadi **38 pesepeda** yang semuanya saling memberi efek *drafting*!
2. **Teleport + 5 Detik Speed-Match Assist**:
   - User cukup klik **Gabung Peloton** (mis. `Pacer 2.5 W/kg`) → langsung di-spawn tepat di tengah rombongan (di belakang Pacer) dengan *assist* penyesuaian kecepatan awal selama 5 detik (selama user mengayuh > 30 RPM) agar langsung masuk kantong *drafting* tanpa tertinggal dari 0 km/h.
3. **Dynamic Pacing Alami**:
   - Di tanjakan (`gradePct > 3%`), Pacer naik tipis `+5% s.d. +8%` W/kg dan sedikit menahan di turunan (`-5%`) agar rombongan peloton tetap rapat dan realistis.
   - HUD menampilkan status posisi terhadap Pacer: **`Dalam Zona Pacer (±15m) ✓`**, **`+6m di depan Pacer`**, atau **`-12m kejar Pacer!`**.
4. **Optimasi Server & GPU untuk 38–100+ Pesepeda**:
   - **Di Server Go**: 7 peloton × 8 bot = **56 bot** total disimulasikan oleh **1 goroutine physics ringan** (tick 500 ms, < 1 MB RAM, < 0,2% CPU).
   - **Di 3D Engine ([world3dEngine.ts](../src/core/world3d/world3dEngine.ts))**: Pool avatar ditingkatkan hingga **44 pesepeda 3D simultan** (`Low: 16`, `Medium: 30`, `High: 44`) dengan **2-Tier LOD**: 16 pesepeda terdekat memakai animasi penuh 2-bone IK + bayangan, sedangkan urutan 17–44 memakai animasi kayuhan ringan + material bersama agar **38 pesepeda dalam 1 peloton tetap mulus 60 FPS**!

---

### B. Fisika Aerodinamika: Drafting Peloton (Potongan Angin) & Posisi Paling Depan

Modul baru [src/core/aerodynamics.ts](../src/core/aerodynamics.ts) (beserta mirror-nya di `server/internal/peloton/physics.go`) memperluas engine fisika [src/core/physics.ts](../src/core/physics.ts) dengan model **Drafting Peloton** dan **Angin Dinamis** yang saling terhubung:

#### 1. Model Potongan Angin (*Draft Factor*, $0\% \dots 45\%$)
Setiap detik, sistem memindai seluruh pesepeda lain (baik **8 Bot Peloton** maupun **Pesepeda Online Asli**) yang berada di **depan** pemain pada jarak longitudinal $\Delta d \in [0{,}8\text{ m},\; 12{,}0\text{ m}]$ dan sejajar dalam kerucut slipstream lateral $|\Delta y_{\text{eff}}| \le 1{,}35\text{ m}$ (sumbu kerucut sedikit bergeser ke sisi terlindung jika ada angin samping / *crosswind echelon*):

| Posisi Pesepeda | Jumlah Rider di Depan (Cone 12 m) | Potongan Drag Udara (`draftFactor`) | Perkiraan Hemat Daya (@ 38 km/h Flat) | Status HUD Cockpit 3D |
| :--- | :--- | :--- | :--- | :--- |
| **Paling Depan (*Pulling*)** | 0 rider | **0%** (`0.00`) — membelah 100% angin | **0 W** (paling berat!) | `FRONT · MEMBELAH ANGIN` (Oranye) |
| **Belakang 1 Rider (*Single Wheel*)** | 1 rider (jarak 1–3 m) | **24% – 28%** (`0.26`) | **~35 – 50 W lebih ringan** | `DRAFT -26% (-42W)` (Cyan) |
| **Baris Tengah Peloton** | 2 – 4 rider | **33% – 38%** (`0.36`) | **~55 – 75 W lebih ringan** | `PELOTON DRAFT -36% (-64W)` (Hijau) |
| **Inti Peloton Padat (8–38 Rider)** | 5+ rider rapat | **42% – 45%** (`0.44` max) | **~70 – 95 W lebih ringan** | `DEEP PELOTON -44% (-82W)` (Emerald) |

- Efek di-smooth memakai *exponential damping* ($\tau \approx 0{,}8\text{ s}$) agar terasa natural saat masuk/keluar barisan peloton atau saat maju mengambil giliran paling depan (*taking a pull*).
- Saat menanjak curam (kecepatan < 12 km/h), secara fisika porsi gaya gravitasi mendominasi sehingga penghematan watt dari drafting otomatis mengecil secara alami tanpa perlu aturan buatan.

#### 2. Fisika Kecepatan & Arah Angin (*Headwind*, *Tailwind*, *Crosswind*)
Setiap rute/peloton memiliki **Vektor Angin Aktif**: kecepatan angin $v_{\text{wind}}$ (0–35 km/h) dan arah asal angin $\theta_{\text{wind}}$ (0°–359°), ditambah variasi hembusan alami (*gust*) $\pm 15\%$ secara halus:

- **Mode Online**: Vektor angin dikendalikan **server** per rute/peloton (terkirim lewat paket `welcome` & `batch`), sehingga seluruh pesepeda di peloton tersebut merasakan arah & kekuatan angin yang **persis sama**!
- **Mode Offline & Group Ride**: Pesepeda atau Host dapat mengatur angin secara manual dari preset (`Tenang 0 km/h`, `Sepoi 10 km/h`, `Sedang 18 km/h`, `Kencang 28 km/h`, atau **Custom Kecepatan 0–40 km/h + Arah Angin**).

**Persamaan Fisika Terpadu**:
$$C_d A_{\text{eff}} = C_d A \cdot (1 - \text{draftFactor})$$
$$v_{\text{headwind}} = v_{\text{wind}} \cdot \cos(\text{headingDeg} - \theta_{\text{wind}})$$
$$v_{\text{rel}} = v + v_{\text{headwind}}$$
$$F_{\text{aero}} = \frac{1}{2}\,\rho\, C_d A_{\text{eff}}\, v_{\text{rel}}\,|v_{\text{rel}}|$$
$$P_{\text{wheel}} = \Big(F_{\text{aero}} + m g \big(C_{rr}\cos\theta + \sin\theta\big)\Big) \cdot v$$

**Dampak Nyata yang Dirasakan Pesepeda** (contoh rider 70 kg + sepeda 8,5 kg, flat 0%, output **200 W**):
- **Tanpa Angin (0 km/h), Solo (0% draft)**: kecepatan ≈ **33,2 km/h**.
- **Melawan Angin (*Headwind*) 20 km/h, Paling Depan (0% draft)**: kecepatan turun drastis ke ≈ **25,6 km/h** — terasa jauh lebih lambat & berat! (Untuk mempertahankan 33 km/h perlu ~340 W).
- **Melawan Angin (*Headwind*) 20 km/h, Di Tengah Peloton (44% draft)**: hambatan angin terpangkas hampir setengah → kecepatan kembali naik ke ≈ **30,4 km/h** atau **hemat >100 Watt** dibanding yang membelah angin di depan!
- **Mengikuti Angin (*Tailwind*) 20 km/h**: $v_{\text{headwind}} = -5{,}56\text{ m/s}$ → kecepatan melesat ke ≈ **41,5 km/h** dan kayuhan terasa lebih ringan!

#### 3. Sinkronisasi ke Smart Trainer Hardware (ThinkRider X5 / FTMS & ANT+ FE-C)
Agar rasa **berat melawan angin / paling depan** dan **ringan saat drafting / tailwind** benar-benar terasa di pedal Smart Trainer (tidak hanya di angka kecepatan layar):
1. **FTMS OpCode `0x11` (`encodeFtmsSimulationParameters` di [parsers.ts](../src/core/ble/parsers.ts))**:
   - Sudah mendukung parameter native `windSpeedMs` dan `cw`!
   - Kita kirimkan `windSpeedMs = v_headwind` (positif = melawan angin, negatif = mengikuti angin) dan `cw = 0.51 * (1 - draftFactor)`.
2. **ANT+ FE-C over BLE Page 50 (`0x32` — Wind Resistance)**:
   - Menambahkan encoder baru `encodeFecWindResistance(cw, windSpeedKmh, draftingFactor)` di [parsers.ts](../src/core/ble/parsers.ts) untuk trainer berbasis FE-C over BLE (seperti **ThinkRider X5**, Tacx, Magene, Elite).
3. **Hybrid Effective Grade Assist (Toggle di Profile — Default ON untuk FE-C/FTMS)**:
   - Karena sebagian firmware smart trainer mengabaikan atau meredam parameter `windSpeed`/`draftingFactor`, sistem juga dapat menerjemahkan selisih gaya aerodinamika ($\Delta F_{\text{aero}} / (m g)$) menjadi penyesuaian gradien efektif halus (`±2,5%` ter-clamp), sehingga saat kamu keluar dari peloton ke posisi paling depan atau menghadap *headwind* kencang, beban flywheel **langsung terasa lebih berat** — dan langsung **terasa enteng** begitu masuk kembali ke belakang peloton atau mendapat *tailwind*!

#### 4. Visualisasi Drafting & Angin di Cockpit 3D
- **Draft Meter & Watt Saved Pill**: Menampilkan `% potongan angin`, `hemat W` real-time (mis. `DRAFT -42% · Hemat 76W`), atau peringatan `MEMBELAH ANGIN (0%)` saat berada di posisi paling depan.
- **Kompas Angin Dinamis (Wind Widget)**: Panah arah angin relatif terhadap sepeda (`HEADWIND 18 km/h` merah, `TAILWIND 18 km/h` hijau, `CROSSWIND` kuning).
- **Efek 3D Ringan**: Garis *wind streaks* halus di udara yang mengikuti kecepatan & arah angin relatif, serta aura *slipstream* biru lembut di depan sepeda saat pesepeda aktif menerima *drafting* di dalam peloton.

---

## 8. Detail Fitur Live Map, Group Ride & KOM (Fase 4 & Fase 5)

### A. Live 3D Peloton & Live Map (Fase 4)
- **`remoteRiders3d.ts`**:
  - Memakai pool maksimal `16 / 30 / 44` avatar 3D (Low / Med / High, 2-tier LOD) dengan rig [cyclistRig3d.ts](../src/core/world3d/cyclistRig3d.ts) — warna jersey & sepeda sesuai profil asli pesepeda tersebut, plus **Beacon Cahaya 3D** untuk RoboPacer Leader.
  - **Dead-Reckoning Halus**: Saat interval jaringan 500–1.000 ms, posisi dihitung maju berdasarkan kecepatan terakhir (`v * dt`) lalu dikoreksi lembut (*exponential damping*) agar kayuhan dan laju pesepeda lain mulus 60 FPS.
  - **Nametag & Badge**: Nama + `W/kg` + badge hijau **`LIVE`** (hardware asli), **`PACER`** (beacon warna tier), **`BOT`** (7 bot pengiring peloton), atau abu **`[SIM]`** (virtual simulator).
  - **Nearby Riders + Tombol *Ride On***: Di samping layar Cockpit 3D, setiap pesepeda online di sekitar memiliki tombol jempol **`👍`** untuk memberi *Ride On* langsung.
- **Live Map Dots**: [RouteMapView.tsx](../src/components/RouteMapView.tsx) dan [OpenMapModal.tsx](../src/components/OpenMapModal.tsx) menampilkan titik bergerak berwarna jersey milik pesepeda lain & ikon beacon RoboPacer pada rute yang sama.

### B. Group Ride Rooms (Fase 5)
- **Buat Sesi Gowes Bareng**: Pilih rute preset ATAU rute custom multi-tujuan (`A → B → C → D`), beri judul, pilih **Private (Kode 6 Huruf)** atau **Public**, atur **Kondisi Angin Sesi** (Tenang / Sedang / Kencang / Dinamis), serta opsional aktifkan ***Keep Everyone Together*** (*rubber-banding* halus) dan/atau tambahkan **Pacer Bot** di room grup.
- **Gabung via Kode**: Peserta masukkan kode (mis. `BDG482`) → masuk **Ruang Tunggu (Lobby)** melihat daftar peserta yang siap + pratinjau peta & elevasi rute → saat Host klik **Mulai**, muncul hitung mundur `5... 4... 3... 2... 1... GOWES!` sinkron ke seluruh peserta dan langsung masuk 3D Cockpit bersama!

### C. Segment Leaderboard KOM/QOM & Anti-Cheat (Fase 5)
- **Segmen Tanjakan Resmi Bandung Raya (Seed Awal)**:
  1. **Setiabudi → Ledeng** (Urban Climb, ~4,2 km)
  2. **Ledeng → Alun-Alun Lembang** (Classic Climb, ~7,8 km, Cat 2)
  3. **Jalan Padasuka → Bukit Moko** (Steep Climb, ~6,5 km, Cat 1)
  4. **Lembang → Kawah Ratu Tangkuban Perahu** (Alpine Climb, ~10,5 km, Cat 1)
  5. **Dago Atas → Punclut** (Punchy Steep, ~5,1 km, Cat 2)
- **Deteksi Otomatis & Live Ghost Banner**: Saat pesepeda memasuki garis start segmen, muncul banner timer segmen + selisih waktu terhadap rekor pribadi (*PR*) dan rekor #1 (*KOM*).
- **Validasi Anti-Cheat Server-Side**:
  - Hanya effort dengan `sensor_source = 'ble_hardware'` yang tampil di tab **Leaderboard Resmi (Verified)**; pengguna simulator masuk tab terpisah **All / Simulator**.
  - Server memeriksa batas fisiologis wajar: kecepatan rata-rata terhadap gradien + kondisi angin saat itu, durasi minimal segmen, dan sustained `avg_wkg <= 7.2 W/kg` (effort melebihi batas ditandai `is_verified = false` dan tidak merusak ranking).

---

## 9. Rencana Load Test & Target SLA (`server/loadtest/`)

Setelah backend Go + PostgreSQL selesai dibangun, kita langsung menjalankan **3 skenario load test terukur** menggunakan **`k6 v1.7.1`** dan **`cmd/wsload`** (Go native concurrent client) sambil memantau `pprof` heap, goroutine count, dan RSS memori:

| Skenario Uji | Tool | Beban Simulasi | Target Lulus (Pass Criteria) |
| :--- | :--- | :--- | :--- |
| **1. Auth & Sync API Spike** | `k6` (`k6_rest_auth_sync.js`) | 200 VU paralel melakukan login, `/healthz`, `/pelotons`, `/sync/pull`, `/sync/push`, dan query KOM selama 3 menit | Error rate **< 0,1%**, p95 `/healthz` **< 20 ms**, p95 `/sync/pull` **< 120 ms**, RAM Go **< 120 MB** (Argon2 semaphore mencegah OOM) |
| **2. Live Peloton 500 Riders + 56 Bot** | `wsload` + `k6` (`k6_ws_peloton.js`) | 500 pesepeda online aktif tersebar di **7 Tier Peloton** (masing-masing +8 bot permanen → ~80 pesepeda/peloton!), kirim telemetry + drafting 1 Hz selama 5 menit | Broadcast p95 **< 50 ms**, RSS Go **< 95 MB**, 0 dropped healthy clients, 0 goroutine leak setelah disconnect |
| **3. High-Load Stress 2.000 – 5.000 Riders** | `wsload` | 2.000 hingga 5.000 koneksi WS simultan + 56 peloton bots + 10% slow-consumer client simulasi koneksi buruk | Broadcast p95 **< 100 ms**, RSS Go **< 350 MB**, slow consumer tidak memperlambat client lain, recovery bersih kembali ke **< 35 MB** setelah semua keluar |

---

## 10. Deployment Self-Hosted (Docker Compose & Cloudflare Tunnel)

```yaml
# Gambaran ringkas server/docker-compose.yml (hemat RAM untuk VPS 1-2 GB)
services:
  postgres:
    image: postgres:16-alpine
    restart: unless-stopped
    command: >
      postgres
      -c shared_buffers=128MB
      -c effective_cache_size=256MB
      -c work_mem=4MB
      -c maintenance_work_mem=32MB
      -c max_connections=50
    mem_limit: 256m

  trainingbike-api:
    build: .
    restart: unless-stopped
    environment:
      GOMEMLIMIT: "256MiB"
      GOGC: "75"
    mem_limit: 384m
    ports:
      - "127.0.0.1:8080:8080" # Hanya bind loopback, dipublikasi via Cloudflare Tunnel / Caddy
```

- **Publikasi Aman Tanpa Buka Port Router**: Arahkan hostname Cloudflare Tunnel (mis. `api-bike.domain-kamu.id` → `http://127.0.0.1:8080`) yang sudah mendukung HTTPS + WebSocket (`wss://`) otomatis.
- **Konfigurasi Google Cloud Console (yang nanti disiapkan user)**:
  1. Buat **OAuth 2.0 Client ID (Web Application)** di Google Cloud Console.
  2. Tambahkan Authorized Redirect URI: `http://localhost:8080/api/v1/auth/google/callback` (dev) dan `https://<domain-api>/api/v1/auth/google/callback` (prod).
  3. Simpan `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` di `C:\secrets\projects\trainingbike\dev\server.env`.

---

## 11. Urutan Eksekusi Menyeluruh (Setelah Rancangan Disetujui)

1. **Tahap A — Backend Go (`server/`)**:
   - Inisialisasi modul Go 1.24, auto-migration PostgreSQL 16 (`001`–`003`), `docker-compose.yml`.
   - Implementasi Auth (Argon2id Email+Password + Google OAuth 2.0 PKCE + Refresh Token Rotation + Rate Limiter).
   - Implementasi Sync Engine REST + gzip `.fit` file storage.
   - Implementasi **7 Tier Online RoboPacer Peloton Engine (`1.0`..`4.0 W/kg` × min. 8 bot permanen + akumulatif rider)** & **Simulasi Vektor Angin Sinkron**.
   - Implementasi High-Concurrency Sharded WebSocket Room Hub (350 ms batching + 44-rider spatial filter + drop-oldest backpressure).
   - Implementasi Group Ride Rooms (kode 6 karakter, lobby, countdown, *Keep Together*, preset angin) & Segment KOM Leaderboard + Anti-Cheat.
   - Unit test Go (`go test -race ./...`) + Load test (`k6` & `wsload`) + verifikasi RAM RSS.
2. **Tahap B — Fisika Aerodinamika, Gate Offline/Online, Auth & Sync (`src/`)**:
   - **`src/core/aerodynamics.ts`** + update [physics.ts](../src/core/physics.ts) & [parsers.ts](../src/core/ble/parsers.ts) (Drafting 0–45%, Headwind/Tailwind/Crosswind, FTMS `0x11` `windSpeed`/`cw`, ANT+ FE-C Page 50 `0x32`, & Hybrid Effective Grade Assist untuk Smart Trainer).
   - `ModeSelectorScreen` dengan 2-layer connectivity check & **auto-disable tombol Online saat offline**.
   - `AuthScreen` (Email/Password + Login Google PKCE) + Electron `safeStorage`/loopback callback + switch mode aman di [Layout.tsx](../src/components/Layout.tsx).
   - Dexie v5 (`ownerId`, `syncQueue`, `authMeta`) + `syncEngine.ts` + dialog migrasi data lokal 1x.
3. **Tahap C — Live 3D Peloton (44 Avatar LOD), Wind/Draft HUD, Group Ride & KOM UI (`src/`)**:
   - `remoteRiders3d.ts` + integrasi ke [world3dEngine.ts](../src/core/world3d/world3dEngine.ts) (2-tier LOD hingga 44 pesepeda, Beacon Pacer 3D, *wind streaks* & *slipstream draft lines*, dead-reckoning, badge `LIVE`/`PACER`/`BOT`/`[SIM]`, tombol *Ride On*) + Live Dots di [RouteMapView.tsx](../src/components/RouteMapView.tsx) & [OpenMapModal.tsx](../src/components/OpenMapModal.tsx).
   - Panel Pemilih **7 Tier RoboPacer Peloton** (tampil `8 Bot + N Rider = Total`), Widget **Kompas Angin & Draft Meter (`-XX% / Hemat XXW` vs `MEMBELAH ANGIN`)**, UI **Group Ride** (kode 6 huruf, lobby countdown), & UI **Segment KOM Leaderboard**.
4. **Tahap D — Verifikasi End-to-End & Load Test Report**:
   - Uji unit fisika (drafting 0% vs 44%, headwind vs tailwind, smart trainer FTMS/FE-C encoding), uji 7 tier peloton (8 bot + rider akumulatif), uji startup offline (tombol Online disabled) → login Email/Google → 2+ client gowes di 1 peloton & Group Ride → putus-nyambung jaringan → hasil benchmark `k6` & `wsload` RSS memori.

---

## 12. Checklist Review Sebelum Mulai Eksekusi

Silakan cek dan kabari apakah ada detail rancangan di atas yang masih ingin ditambahkan/diubah sebelum saya langsung kerjakan semuanya:

- [ ] **Stack Server**: Setuju memakai **Go 1.24 + PostgreSQL 16 (Docker Compose)** tanpa Redis?
- [ ] **7 Tier RoboPacer Peloton**: `1.0 / 1.5 / 2.0 / 2.5 / 3.0 / 3.5 / 4.0 W/kg`, masing-masing **minimal 8 bot permanen** + akumulatif rider online (`30 rider → 38 pesepeda`), berjalan kontinu di rute utama (mis. Bandung Flat Loop & RSHS → Lembang)?
- [ ] **Fisika Drafting & Angin**: Potongan drag udara hingga **~44%** di inti peloton vs **0%** di paling depan, kecepatan & arah angin dinamis (*headwind* lebih lambat/berat, *tailwind* lebih cepat/ringan), serta **Hybrid Resistance Assist** agar benar-benar terasa di pedal Smart Trainer (ThinkRider X5)?
- [ ] **Google OAuth**: Apakah kamu sudah punya `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET`, atau saya siapkan langsung otomatis aktif begitu file `C:\secrets\projects\trainingbike\dev\server.env` diisi?
- [ ] **Fitur Tambahan Lain**: Apakah masih ada hal lain yang ingin masuk ke blueprint sebelum saya mulai eksekusi semuanya?
