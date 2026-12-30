# Rencana Arsitektur Open-World Kanonik & Sinkronisasi Multiplayer (`TrainingBike`)

> **Tujuan:** Mengubah dunia 3D Bandung Raya dari model *route-relative* (di-generate per sesi/rute masing-masing browser) menjadi **arsitektur Open-World Standar Industri Game** (ala *Zwift / GTA Online / Forza Horizon / Roblox*): **di-bake sekali, disimpan & disinkronkan dari server sebagai Single Source of Truth**, sehingga **setiap meter koordinat GPS Bandung tampil 100% seragam di semua browser**, seluruh rider manusia & bot terlihat akurat di 3D + Mini-Map, dan belok/U-turn di persimpangan berlangsung mulus tanpa rebuild dunia.

---

## 1. Akar Masalah yang Teridentifikasi dari Uji 2 Browser

Pada pengujian langsung di 2 browser pada koordinat yang persis sama (**Bandung Electronics Center / Jl. Purnawarman → Gedung Sate, elevasi 733 m**):

| Gejala di 2 Browser | Akar Masalah di Kode Saat Ini |
| --- | --- |
| **Bangunan, rumah & pohon berbeda** (Browser 1: warung + cemara; Browser 2: 2 rumah joglo) | `buildingPlacer3d.ts` (`seed = dist * 0.237`) & `environment3d.ts` (`seed = dist * 0.173`) menempatkan properti berdasarkan **`dist` dari start rute masing-masing** (`2,53 km` vs `0,54 km`), bukan koordinat peta nyata Bandung. |
| **Tebing & lembah bisa terbalik saat U-Turn** | `routeTo3dSpline.ts` membangkitkan "kiri lembah, kanan tebing batu" relatif terhadap arah `f.right` rute aktif, bukan kontur topografi SRTM asli Bandung. |
| **Rider lain tidak terlihat di 3D (`-1991 m` / `+1987 m`) padahal berdiri bersebelahan** | Browser sudah mengirim `(lat, lon, hdg)` ke server Go (`client.go`), tetapi `remoteRiders3d.ts` masih menaruh avatar rider lain memakai `road.sampleFrame(actor.visualDistM)` (jarak 1D rute sendiri) dan *Riders Nearby* menghitung `d_other - d_self`. |
| **Rider lain tidak terlihat di Mini-Map 2D** | `RouteMapView.tsx` hanya menggambar `mapDots` (dikirim server tiap **5 detik** sekali) di belakang lingkaran oranye besar milik kita (`r=11`), sehingga saat bersebelahan dot biru (`r=3`) tertutup total. |
| **Bot NPC berbeda di tiap browser pada Free Ride** | Di room `world:freeride-bandung`, `botPeloton3d.ts` masih men-spawn AI bot lokal per browser, bukan disinkronkan dari server. |

---

## 2. Prinsip Standar Industri Game Open-World: Apa yang "Di-render Sekali & Disimpan di Server"?

Penting membedakan **Baking Dunia (Data Geometri & Tata Letak)** vs **Rendering Frame (GPU)**:

```
┌───────────────────────────────────────────────────────────────────────────┐
│  BUILD / BAKE PIPELINE (Dijalankan SEKALI di Dev / CI / Admin Tool)       │
│  Input: OSM 159 Edges (326,6 km) + SRTM DEM Bandung + 47 Asset GLB        │
│  Output: Canonical World Manifest + Spatial Chunks 1km × 1km (.json.gz)   │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ Disimpan & di-versioning sekali
                                     ▼
┌───────────────────────────────────────────────────────────────────────────┐
│  SERVER GO + POSTGRESQL (Single Source of Truth · TANPA GPU Server!)      │
│  1. World Asset API: /api/v1/world/bandung/manifest + /chunks/{gx}_{gz}   │
│  2. Live Overrides (DB): event banner, gerbang KOM, gedung kustom baru    │
│  3. Realtime AOI Hub (WebSocket 4 Hz): posisi GPS 3D semua rider + bot    │
│  4. Global World Clock & Wind: angin & cuaca seragam seluruh Bandung      │
└────────────────────────────────────┬──────────────────────────────────────┘
                                     │ Unduh 1x (ETag + IndexedDB Cache)
                                     │ + Stream WebSocket 4 Hz (ringan)
                                     ▼
┌───────────────────────────────────────────────────────────────────────────┐
│  CLIENT BROWSER / DESKTOP (Three.js WebGL GPU 60 FPS · Online & Offline)  │
│  1. Canonical Origin tunggal (+ Floating Origin shift anti-jitter)        │
│  2. Chunk Streamer: aktifkan chunk radius ±1,5 km, unload > 2,5 km        │
│  3. Shared GPU InstancedMesh untuk seluruh gedung, tiang, pohon & jalan   │
│  4. Remote Riders 3D berbasis GPS (lat, lon, ele, hdg) + 2D Vector PLL    │
└───────────────────────────────────────────────────────────────────────────┘
```

- **TIDAK PERLU** *cloud GPU / video streaming* yang mahal dan boros bandwidth.
- **YANG DISIMPAN DI SERVER** adalah **World Chunks & Canonical Manifest** (data koordinat tetap tanah DEM, jalan aspal, gedung, tiang listrik, pohon, dan landmark). GPU di browser/desktop user tetap me-render 60 FPS yang tajam dari data dunia yang **100% identik** di semua perangkat.
- **Offline tetap 100% jalan & seragam** karena manifest/chunk yang sama ikut di-cache di IndexedDB / Service Worker dan di-bundle untuk versi Desktop.

---

## 3. Daftar Lengkap Kebutuhan ("Perlu Apa Saja") Agar Seperti Industri Game Open-World

### Pilar 1 — Sistem Koordinat Tunggal Dunia (*Canonical World Origin* + *Floating Origin*)
- **Kebutuhan:**
  - Tetapkan **1 titik asal dunia tetap** untuk seluruh Bandung Raya:
    - `WORLD_ORIGIN = { lat: -6.902481, lon: 107.618810, baseEleM: 700.0 }` (Gedung Sate, pusat geometris Bandung Raya).
    - Proyeksi metrik tetap:
      - `X = (lon - ORIGIN_LON) * 111320 * cos(ORIGIN_LAT)` (Timur `+X`, rentang `±22 km`)
      - `Y = (eleM - BASE_ELE) * 1.25` (Ketinggian `+Y`, rentang `-100 m .. +1500 m`)
      - `Z = -(lat - ORIGIN_LAT) * 111320` (Utara `-Z`, rentang `±24 km`)
  - **Floating Origin / Camera-Relative Shift** (opsional tahap lanjutan): ketika rider bergerak > `2.000 m` dari origin render saat ini, geser `worldRoot.position` agar koordinat dekat kamera selalu `< 2.000 m` sehingga bebas *float32 jitter* di ujung Ciwidey / Tangkuban Perahu / Jatinangor.
- **Manfaat langsung:**
  - Dunia 3D dimuat **SEKALI** saat masuk peta Bandung. Belok di simpang, U-Turn, atau ganti tujuan di Open Map **tidak lagi menghancurkan & me-rebuild seluruh dunia 3D**.

### Pilar 2 — Offline World Baking Pipeline (`scripts/bake_bandung_world.mjs`)
- **Kebutuhan:** Skrip Node.js deterministik yang dijalankan **sekali** setiap ada pembaruan peta/aset, memotong Bandung Raya menjadi **Spatial Grid Chunks `1.000 m × 1.000 m`** (`gx = floor(X / 1000)`, `gz = floor(Z / 1000)`). Dari ~1.400 sel bounding box Bandung, hanya **~180–240 chunk aktif** yang dilalui jalan OSM 326,6 km.
- **Isi setiap Chunk (`chunk_{gx}_{gz}.json.gz`):**
  1. **Real SRTM Road-Carved Terrain Heightfield (`heightfield`)**:
     - Grid elevasi misal `33 × 33` titik (`~31,25 m` resolusi, ditambah refinement di dekat jalan) diambil langsung dari `public/dem/bandung_raya_dem.tbdem`.
     - **Road-Carving Pass saat Bake:** Setiap titik tanah yang berada dalam radius `±12 m` dari **159 edge jalan OSM** di-ratakan persis ke elevasi jalan (`roadY - 0.08 m`), dan bahu `12–28 m` di-blend halus ke kontur SRTM asli.
     - **Dampak revolusioner:** Bukit, gunung, dan lembah di 3D menjadi **kontur topografi Bandung yang nyata & permanen** — mau gowes dari Utara ke Selatan atau U-Turn dari Selatan ke Utara, tebing & lembah tidak pernah terbalik, dan **0 risiko tembok hijau / lipatan lereng di persimpangan**!
  2. **Canonical Road & Intersection Mesh Data (`roads`, `aprons`)**:
     - Semua 159 edge jalan OSM + 70 apron Simpang 3/4 di-bake satu kali dengan *Arc-Length Cubic Hermite*, lengkap dengan guardrail otomatis hanya di sisi lembah curam nyata (`slopeDrop > 4 m` berdasarkan SRTM!).
     - Rute aktif (Free Ride / SIM / Peloton) hanya menaruh **Holographic Chevrons & Path Highlight** di atas jaringan jalan kanonik ini — tanpa duplikasi jalan aktif vs jalan sekitar!
  3. **Canonical Scenery & Prop Placements (`props`, `trees`, `bushes`)**:
     - Setiap objek punya ID stabil & posisi tetap di koordinat dunia `(x, y, z, yaw, scale, assetId, lod: 1 | 2 | 3)`:
       - `lod = 1` (*Core / Low-Med-High*): Geo-Landmarks 1:1 (Gedung Sate, dll.), bangunan tepi jalan utama, jalur tiang listrik 30 m konsisten, pohon utama.
       - `lod = 2` (*Medium-High*): warung, ruko sekunder, masjid, SPBU, angkot parkir, pohon tambahan.
       - `lod = 3` (*High only*): detail ekstra (gerobak, pot, kendaraan tambahan, skyline backdrop, JPO).
     - **Aturan emas:** Pengurutan & posisi objek di `lod=1` dan `lod=2` **identik 100%** tidak peduli dari arah mana datangnya, dan pada kualitas grafis sama semua browser menampilkan **100% objek yang sama persis**.
  4. **Biome & Street Lighting Metadata**:
     - Klasifikasi permanen per titik (`urban` pusat kota, `suburban` Setiabudi/Cimahi/Buah Batu, `highland` Lembang/Cikole/Ciwidey) berdasarkan elevasi & jarak pusat kota, bukan `minEleM` rute yang berubah-ubah!

### Pilar 3 — Penyimpanan Dunia di Server, Versioning, & Offline Cache
- **Kebutuhan di Go Server (`server/`):**
  - Folder statis terkompresi: `server/data/worlds/bandung_v1/` berisi `manifest.json` + `chunks/*.json.gz` (total ukuran seluruh Bandung Raya diperkirakan hanya **~2,5 – 6 MB gzip**!).
  - Endpoint REST ringan (`server/internal/api/world.go`):
    - `GET /api/v1/world/bandung/manifest` → mengembalikan `worldVersion`, `origin`, `chunkSizeM`, daftar chunk tersedia + hash/checksum, serta daftar `liveOverrides` dari PostgreSQL (header `ETag` + `Cache-Control`).
    - `GET /api/v1/world/bandung/chunks/{gx}_{gz}` → menyajikan file `.json.gz` langsung dengan `Content-Encoding: gzip` & `Cache-Control: public, max-age=31536000, immutable` (berbasis `worldVersion` di URL, misal `/v1/chunks/...`).
  - **Tabel PostgreSQL `world_custom_props`** (Live-Ops, siap untuk event/admin):
    - Menyimpan properti tambahan dinamis (misal gerbang start *Bandung Gran Fondo*, spanduk sponsor/KOM, atau bangunan 3D baru) dengan `(id, world_id, chunk_key, asset_id, lat, lon, ele_m, yaw_deg, scale, active_from, active_until)`.
    - Tanpa perlu rebuild klien, cukup tambah baris di DB → semua browser online langsung merender properti tersebut di lokasi yang sama!
- **Kebutuhan di Client (Cache & Offline Parity):**
  - Tabel IndexedDB `worldChunks` (Dexie): menyimpan `worldVersion` + payload chunk yang pernah diunduh.
  - Saat **Online**: cek `manifest` (via `ETag`, `304 Not Modified` = 0 KB payload jika belum berubah) → unduh hanya chunk baru/berubah di sekitar posisi rider.
  - Saat **Offline**: baca dari IndexedDB cache; jika chunk belum pernah di-cache, fallback ke copy `public/world/bandung_v1/` yang dibundle di build web/desktop.

### Pilar 4 — Client Chunk Streamer & Shared GPU Instancing (`src/core/world3d/`)
- **Kebutuhan:**
  - Modul `worldChunkStreamer3d.ts`:
    - Memantau sel chunk posisi rider saat ini `(curGx, curGz)`.
    - **Active Ring (`radius 1` = 3×3 chunk = 3 km × 3 km):** mount terrain + jalan + semua bangunan/tiang/pohon GLB.
    - **Preload Ring (`radius 2` = 5×5 chunk):** prefetch data JSON chunk di background sebelum rider mendekati batas chunk agar transisi **0 stutter / 0 pop-in**.
    - **Unload Threshold (`> 2,8 km`):** dispose geometri chunk yang sudah jauh di belakang agar pemakaian VRAM & RAM tetap rata di ~150–250 MB.
  - Semua aset GLB di chunk tetap menggunakan **Shared Geometry + Shared Material + `InstancedMesh`** (yang sudah kita bangun di `sceneryAssetLoader.ts`), jadi menambah 9 chunk sekaligus tidak membuat lonjakan draw-call.

### Pilar 5 — Multiplayer Open-World Berbasis GPS & Spatial AOI (Area of Interest)
- **Kebutuhan di Go Server (`server/internal/realtime/`):**
  - Tambahkan field `ele` (elevasi meter, `float64`) dan `edge` (ID segmen OSM opsional) pada `ClientMsg` (`tel`) dan `RiderSnapshot` (`batch`).
  - **Dual-Mode Room Architecture di `hub.go`:**
    1. **Room Rute Tetap (`peloton:*`, `group:*`, `world:<route-id>`):** tetap memakai 1D `DistM` (optimal untuk drafting peloton ketat).
    2. **Room Open-World (`world:freeride-bandung`):** gunakan **Spatial AOI Grid 2D (sel `500 m × 500 m` berdasarkan `(lat, lon)`)**:
       - Setiap client hanya menerima paket `batch` 4 Hz dari rider yang berada di **sel yang sama + 8 sel tetangga (`±750 m – 1,5 km`)** (maksimal 36 rider terdekat berdasarkan jarak GPS 2D Haversine).
       - Skalabel mulus hingga **1.000+ rider serentak** di satu peta Bandung tanpa membanjiri bandwidth client!
       - `map_dots` tetap memancarkan ringkasan global (seluruh Bandung) untuk tampilan zoom-out Open Map.
- **Kebutuhan di Client (`remoteRiders3d.ts`, `world3dEngine.ts`, `RouteMapView.tsx`):**
  - **3D GPS Projection (`remoteRiders3d.ts`):**
    - Pada `world:freeride-bandung`, posisi 3D rider lain dihitung langsung dari `(lat, lon, ele)` ke koordinat kanonik dunia `(x, y, z)` (ditambah lateral `lane` tegak lurus `hdg`), bukan dari `road.sampleFrame(d)`!
    - Rotasi sepeda & pesepeda dihitung dari **`hdg` nyata + `gradePct` nyata**.
    - **2D Vector Dead-Reckoning (60 FPS):** antara paket 4 Hz, ekstrapolasi `(x, z)` sepanjang vektor kecepatan `(sin(hdg) * v, -cos(hdg) * v)` dengan damping eksponensial halus (plus snap-to-road-height agar roda tidak pernah melayang atau tembus aspal).
    - **Hasil:** Dua rider yang berhenti/gowes di depan BEC langsung saling melihat **tepat di sebelahnya (`0–2 m`)**, bisa saling salip, berpapasan dari arah berlawanan, dan terlihat melintas di Simpang 3/4!
  - **Panel *Riders Nearby* Berbasis GPS:**
    - Di `world:freeride-bandung`, `deltaM` dihitung dari proyeksi vektor posisi `(other - player)` terhadap arah pandang `playerForward` (`+` di depan, `-` di belakang), dan jarak tampil akurat (`0m`, `+12m`, `-8m`) — bukan `+1987m / -1991m`!
  - **Mini-Map 2D Real-Time 4 Hz (`RouteMapView.tsx` & `OpenMapModal.tsx`):**
    - Render rider sekitar langsung dari `onlineRiders` (4 Hz, real-time) dengan **panah arah (`hdg`)**, border kontras tinggi, kecualikan `selfUid`, dan **z-order di atas / sedikit offset label** jika jarak `< 10 m` dari marker kita sehingga rider di sebelah langsung terlihat jelas di mini-map.

### Pilar 6 — Server-Synchronized Living World (Bot Patroli Dunia & Cuaca Global)
- **Kebutuhan di Go Server (`server/internal/worldbots/`):**
  - Saat online di `world:freeride-bandung`, jalankan **16–24 World Patrol Bots** di Go Server yang bersepeda sepanjang koridor-koridor ikonik Bandung (loop RSHS–Setiabudi–Lembang, Cihampelas–Pajajaran–Gedung Sate–Dago, Alun-Alun–Buah Batu, Parongpong–Cisarua).
  - Server cukup mensimulasikan posisi 1D tiap bot di atas data lintasan graf OSM (dipakai 0% GPU, `< 3 MB` RAM, `< 1%` CPU), memproyeksikannya ke `(lat, lon, ele, hdg)`, dan memasukkannya ke **Spatial AOI Grid 2D** yang sama dengan rider manusia!
  - Di client, saat terhubung ke `world:freeride-bandung` online, **matikan `botPeloton3d.ts` lokal** (fallback ke lokal hanya jika benar-benar offline) sehingga **bahkan bot/NPC yang melintas pun 100% seragam di semua browser**!
- **Sinkronisasi Angin & Waktu Dunia:**
  - `wind` sudah disinkronkan dari server — pastikan *apparent headwind/crosswind* di HUD dihitung konsisten dari `routeState.headingDeg` + `wind.fromDeg` global.
  - Opsional toggle **"Waktu Server (Sync)"** di dock 3D agar siklus Pagi/Senja/Malam juga seragam antar pemain.

### Pilar 7 — Kebutuhan Infrastruktur, Storage, & Resource Nyata

| Komponen | Kebutuhan Nyata untuk Bandung Raya (326,6 km) | Catatan Teknis |
| --- | --- | --- |
| **Server Compute** | 1–2 vCPU, 1–2 GB RAM (VPS murah sudah sangat berlebih) | **TIDAK butuh GPU di server.** Go server saat ini sudah < 50 MB RAM; tambah AOI + World Bots tetap < 120 MB RAM untuk 1.000 rider. |
| **Server Disk (World Chunks)** | **~3 – 8 MB** (gzip) untuk seluruh ~220 chunk Bandung Raya | File statis JSON/binary gzip — mudah di-host langsung dari Go server atau CDN (Cloudflare R2 / Nginx). |
| **Database (PostgreSQL)** | Sudah ada (`trainingbike-postgres`) + 1 tabel baru `world_custom_props` | Hanya untuk live overrides/event props & metadata versi dunia. |
| **Bandwidth per Rider** | Unduh awal ~150 KB/chunk (sekali saja, lalu cache permanen); WebSocket 4 Hz ~**2–4 KB/detik** | Sangat hemat, lancar di koneksi 4G/WiFi rumahan. |
| **Client Memory / GPU** | VRAM ~150–250 MB (9–16 chunk aktif + GLB shared pool) | Lebih ringan dari sekarang saat ganti rute karena tidak rebuild penuh setiap belokan. |
| **Tooling Build** | Node.js (sudah ada) untuk `scripts/bake_bandung_world.mjs` | Sekali jalan (`npm run bake:world`) dalam ~5–15 detik → output siap deploy ke `server/data/worlds/` & `public/world/`. |

---

## 4. Desain Skema Data Konkret

### 4.1 `manifest.json` (`GET /api/v1/world/bandung/manifest`)
```json
{
  "worldId": "bandung-raya",
  "version": "2026.12.30.1",
  "origin": { "lat": -6.902481, "lon": 107.618810, "baseEleM": 700.0, "eleScale": 1.25 },
  "chunkSizeM": 1000,
  "chunks": {
    "0_0": { "hash": "a91f3c", "bytes": 18420, "props": 142, "edges": 6 },
    "-1_0": { "hash": "4c82d1", "bytes": 14210, "props": 98, "edges": 4 }
  },
  "liveOverrides": []
}
```

### 4.2 `chunk_{gx}_{gz}.json` (`GET /api/v1/world/bandung/chunks/{gx}_{gz}`)
```json
{
  "gx": 0,
  "gz": 0,
  "terrain": {
    "gridN": 33,
    "heights": [724.1, 724.8, "..."]
  },
  "props": [
    { "id": "p_0_0_01", "a": "joglo_house", "x": -1582.4, "y": 41.2, "z": 588.1, "yaw": 1.57, "s": 1.0, "lod": 1 },
    { "id": "p_0_0_02", "a": "utility_pole", "x": -1570.1, "y": 41.0, "z": 592.0, "yaw": 1.57, "s": 1.0, "lod": 1 }
  ],
  "flora": [
    { "t": "pine", "x": -1595.0, "y": 40.5, "z": 601.2, "s": 1.18, "c": 0, "lod": 1 },
    { "t": "bush", "x": -1576.2, "y": 41.1, "z": 595.4, "s": 0.95, "c": 2, "lod": 2 }
  ]
}
```

### 4.3 Paket Telemetry & Batch Multiplayer (`world:freeride-bandung`)
- **Client → Server (`tel`, ~1–2 Hz):**
  ```json
  { "type": "tel", "d": 2530.4, "v": 28.5, "w": 185, "wkg": 2.64, "rpm": 88, "g": 3.4, "lane": 1.12, "draft": 0.0, "lat": -6.90821, "lon": 107.61042, "ele": 733.2, "hdg": 12.4 }
  ```
- **Server → Client (`batch`, 4 Hz):** menyertakan `ele` bersama `lat`, `lon`, `hdg` pada setiap `RiderSnapshot`, dengan pengurutan & filter radius 1,5 km berbasis **GPS 2D Haversine** khusus room `world:freeride-bandung`.

---

## 5. Roadmap Eksekusi Bertahap (Rekomendasi Urutan Pengerjaan)

Agar hasilnya cepat terasa, aman, dan teruji di setiap tahap, pengerjaan dibagi menjadi **5 Fase**:

### Fase 1 — Multiplayer GPS 3D & Mini-Map Real-Time (Quick Win Paling Terasa!)
- **Target File:**
  - `server/internal/realtime/messages.go`, `client.go`, `hub.go` (tambah `ele`, spatial AOI 2D Haversine untuk `world:freeride-bandung`).
  - `src/core/online/realtimeClient.ts`, `src/store/useAppStore.ts` (kirim `ele` live).
  - `src/core/world3d/remoteRiders3d.ts`, `src/core/world3d/world3dEngine.ts` (mode proyeksi 3D GPS + 2D vector dead-reckoning + signed distance *Riders Nearby* di Free Ride).
  - `src/components/RouteMapView.tsx`, `src/components/OpenMapModal.tsx` (render `onlineRiders` 4 Hz + panah heading + anti-overlap dengan marker sendiri).
- **Kriteria Lulus:** 2 browser yang start dari 2 titik berbeda lalu bertemu di depan BEC langsung saling melihat avatar 3D di jarak `0–2 m` & terlihat jelas di mini-map 4 Hz.

### Fase 2 — Canonical Bandung World Baker + Server World API
- **Target File:**
  - `scripts/bake_bandung_world.mjs` (bake seluruh 159 edge OSM: bangunan GLB, landmark 1:1, tiang listrik 30 m konsisten, pohon & semak, semua berbasis koordinat tetap dunia Bandung `WORLD_ORIGIN`, dipecah ke chunk `1 km × 1 km`).
  - Output ke `server/data/worlds/bandung_v1/` & fallback offline `public/world/bandung_v1/`.
  - `server/internal/api/world.go` + registrasi route di `server/cmd/server/main.go` (`GET /api/v1/world/bandung/manifest`, `GET /api/v1/world/bandung/chunks/{gx}_{gz}` dengan gzip & `ETag`).
  - `src/db/database.ts` + `src/core/world3d/worldManifestLoader.ts` (fetch + ETag validation + IndexedDB cache + offline fallback).
- **Kriteria Lulus:** Server menyajikan manifest & chunk dengan `ETag` (`304 Not Modified`), ukuran total < 6 MB gzip, 0 objek bertumpuk dengan jalan OSM.

### Fase 3 — Client Canonical Scenery & Chunk Streaming Engine (100% Seragam Antar Browser!)
- **Target File:**
  - `src/core/world3d/worldChunkStreamer3d.ts` (streaming chunk radius ±1,5 km, preload ±2,5 km, unload >2,8 km).
  - Refaktor `src/core/world3d/sceneryInstancer3d.ts` & `src/core/world3d/environment3d.ts` agar semua gedung, tiang, pohon & semak di Bandung Raya bersumber dari **Canonical World Chunks** (bukan `dist` rute lokal!).
- **Kriteria Lulus:** Unit test & uji 2 browser (Browser 1 start RSHS `2,53 km`, Browser 2 start Alun-Alun `0,54 km`) di depan BEC menampilkan **100% bangunan, tiang listrik, dan pohon yang identik**.

### Fase 4 — Real SRTM DEM Baked Terrain & Single Canonical Origin (Bebas Tebing Terbalik & Tanpa Rebuild Saat Belok)
- **Target File:**
  - Perluas `scripts/bake_bandung_world.mjs` untuk membake **SRTM DEM Road-Carved Heightfield** per chunk `1 km × 1 km` (tebing & lembah sesuai topografi Bandung asli, guardrail otomatis di sisi curam asli).
  - Migrasi `kinematics.ts`, `routeTo3dSpline.ts`, `bandungOpenWorld3d.ts`, `world3dEngine.ts` ke **Canonical World Origin tunggal** (+ Floating Origin shift).
- **Kriteria Lulus:** Saat U-Turn atau belok di Simpang 3/4, bukit/gunung tetap di lokasi geografis aslinya, 0 rebuild dunia, 0 tembok hijau (terbukti dengan `THREE.Raycaster`).

### Fase 5 — Server-Synchronized Living World (World Patrol Bots + Live-Ops DB Props)
- **Target File:**
  - `server/internal/worldbots/manager.go` (16–24 NPC patroli koridor Bandung di Go Server masuk ke Spatial AOI Grid 2D).
  - Migrasi PostgreSQL tabel `world_custom_props` + endpoint admin/read untuk properti event dinamis.
  - Client menonaktifkan bot lokal saat online di `world:freeride-bandung` dan memakai bot server yang 100% sinkron.
- **Kriteria Lulus:** Kedua browser melihat **NPC bot yang sama persis, di lokasi dan detik yang sama**, plus properti event dari DB langsung tampil tanpa rebuild aplikasi.

---

## 6. Strategi Verifikasi & Pengujian
1. **Unit Test Konsistensi Dunia (`worldConsistency.test.ts`):**
   - Ambil 2 rute berbeda yang melewati koordinat BEC (`RSHS → Gedung Sate` dan `Alun-Alun → Gedung Sate`) → pastikan daftar objek 3D `(assetId, x, y, z, yaw)` dalam radius 150 m dari BEC **100% identik** (`deepEqual`).
2. **Unit Test Raycaster 3D:**
   - Pastikan **0 objek** dari manifest maupun terrain heightfield menghalangi jalan utama & semua jalan cabang di seluruh 70 Simpang 3/4.
3. **Unit Test & Go Test Multiplayer Spatial AOI:**
   - Uji `go test ./...` pada Spatial Grid 2D Haversine di `hub.go` (2 rider beda start distance `2530 m` vs `540 m` namun GPS sama → saling diterima dengan jarak `0 m`).
4. **Uji Live 2 Browser (End-to-End):**
   - Jalankan 2 akun di 2 browser pada `http://localhost:5173/`, start dari 2 titik berbeda, lalu bertemu di satu simpang (misal depan BEC atau Alun-Alun Lembang) → cek keseragaman gedung/pohon/tiang/bot & visibilitas avatar 3D + mini-map secara langsung.
