# TrainingBike — Offline-First Indoor Cycling App

![TrainingBike 3D Virtual Cycling Preview](assets/mockup_3d_cyclist.jpg)

**TrainingBike** adalah aplikasi *indoor cycling* lintas platform (**Windows Desktop via Electron**, **Web PWA**, dan siap untuk **Android via Capacitor**) yang dirancang **100% offline-first** — tanpa langganan bulanan, tanpa ketergantungan server, dan tetap menyimpan seluruh riwayat latihan, profil rider, peta offline, serta *training plan* secara lokal di perangkat.

[![Download Windows Release](https://img.shields.io/badge/Download-Windows%20v1.2.1%20(.exe)-06b6d4?style=for-the-badge&logo=windows)](https://github.com/zoeltea/TrainingBike/releases/latest)
![Tech Stack](https://img.shields.io/badge/React%2019%20%7C%20TypeScript%20%7C%20Three.js%20%7C%20Electron-0f172a?style=for-the-badge)

---

## Fitur Utama

### 1. Koneksi Hardware Bluetooth Low Energy (BLE) Lengkap
- **Smart Trainer Control:** Mendukung **FTMS (`0x1826`)**, **ANT+ FE-C over BLE (`6e40fec1-...`)** (terverifikasi pada **ThinkRider X5 / X501**, Tacx, Elite, Magene), serta **Wahoo KICKR Control**.
- **Sensor Lengkap:** Power Meter (**CPS `0x1818`**), Speed & Cadence (**CSC `0x1816`**), dan Heart Rate Monitor (**HRS `0x180D`**).
- **Mode Kompatibilitas + Simulator Offline:** Pencarian semua perangkat BLE secara langsung, *multi-sensor role assignment*, log diagnostik BLE, dan **Virtual Trainer Simulator** untuk pengujian penuh tanpa hardware.

### 2. Mode Latihan Fleksibel
- **ERG Mode:** Penguncian target Watt otomatis berbasis `% FTP` atau Watt absolut, lengkap dengan *real-time intensity bias* (`±5%`), *skip block*, *audio cues*, dan grafik blok interaktif.
- **SIM Mode (Simulasi Tanjakan Nyata):** Fisika sepeda realistis (gravitasi, *rolling resistance*, *aerodynamic drag*) dengan rute nyata termasuk **RS Hasan Sadikin (RSHS Bandung) → Lembang** (13,2 km • +502 m *elevation gain* • max 12%) + dukungan import file **`.gpx`**.
- **Free Ride (Open Map):** Eksplorasi jaringan jalan Bandung Utara secara offline dengan pilihan arah di persimpangan (`← / ↑ / →`), **U-Turn instan 180°**, serta *click-to-reroute* saat online.
- **Manual Resistance Mode:** Kontrol persentase beban trainer secara manual.

### 3. Dunia Virtual 3D & Indikator Gradien Dinamis
- **60 FPS Three.js 3D Engine:** Sepeda karbon 3D & pesepeda terartikulasi dengan **2-bone Inverse Kinematics (IK)** kaki yang sinkron terhadap RPM, putaran roda sesuai km/jam, transisi duduk ↔ berdiri (*out-of-saddle*) saat tanjakan curam, serta 4 sudut kamera (**Chase**, **Aero**, **Side**, **POV**).
- **6-Tingkat Warna Indikator Gradien:** Warna HUD, *curb* tepi jalan, dan panah *chevron* bercahaya di aspal berubah otomatis sesuai kemiringan (Turunan Biru → Datar Hijau → Ringan Kuning → Menengah Oranye → Curam Merah → Ekstrem Ungu).
- **Suasana & Performa:** Pilihan waktu **Pagi / Senja / Malam** (dengan lampu sepeda), tingkat grafis **Low / Medium / High**, **PiP Live Map**, serta **Offline Map Pack** (cache tile IndexedDB + import/export paket `.tbmap`).

### 4. Training Plans (1–6 Bulan) & 38+ Preset Workout
- **Program Progresif 1–6 Bulan (4–24 Minggu):** 8 fokus latihan — **Climbing (Tabel Buku Hal. 170)**, **Time Trial (40K TT)**, **Road Race & Sprint**, **Gravel / Gran Fondo**, **FTP Increase**, **Target Watt Goal**, **Polarized 80/20**, dan **Fat Burn / EPOC**.
- **Tes FTP Bulanan Otomatis:** Setiap Minggu ke-4 dilengkapi evaluasi FTP (**Ramp Test**, **20-Min Allen & Coggan**, atau **8-Min CTS**) yang otomatis memperbarui nilai FTP profil & menaikkan zona latihan bulan berikutnya.
- **Adaptasi *The Big Book of Bicycling* (Emily Furia):** Mencakup tabel 12-minggu **"How to Crush Climbs" (hal. 169–170)** versi *Beginner* & *Advanced* (Climb Repeats 70–85 RPM, Tempo + MT Intervals 50–60 RPM, Steady State Climb 85–95 RPM), ditambah workout klasik populer (*Rønnestad 30/15s*, *The Gorby*, *40/20s Crit*, *Sweet Spot Long*, *Tabata*, dll.).
- **Custom Workout Builder:** Buat, edit, simpan offline, dan import/export file **`.zwo`** (Zwift Workout) & **`.json`**.

### 5. Riwayat Aktivitas Offline & Ekspor Standar
- Perekaman telemetri 1 Hz lengkap secara offline (IndexedDB / Dexie): **Avg & Max** Power, Heart Rate, Cadence, Speed, **All-Time Max Records**, serta analitik **NP**, **IF**, **TSS**, dan distribusi zona.
- Ekspor langsung ke format biner **`.fit`** (Garmin/Strava/Intervals.icu, dengan CRC-16 valid) dan **`.tcx`**.

---

## Download (Windows Desktop)

Unduh langsung versi terbaru dari halaman [**GitHub Releases**](https://github.com/zoeltea/TrainingBike/releases/latest):

- **`TrainingBike-1.2.1-Portable-x64.exe`** — Langsung jalankan (klik 2x) tanpa perlu instalasi.
- **`TrainingBike-1.2.1-Setup-x64.exe`** — Installer Windows lengkap dengan shortcut Desktop & Start Menu.

---

## Menjalankan & Build dari Source

### Prasyarat
- **Node.js** v20+ (teruji pada Node v24) & **npm**

### Instalasi & Development
```bash
git clone https://github.com/zoeltea/TrainingBike.git
cd TrainingBike
npm install

# Jalankan versi Web (Vite dev server)
npm run dev

# Jalankan versi Desktop Electron secara lokal
npm run desktop:start
```

### Validasi & Build Produksi
```bash
# Typecheck TypeScript
npm run typecheck

# Jalankan seluruh unit & integration test (Vitest)
npm run test:run

# Build Web PWA
npm run build

# Build Installer & Portable Windows (.exe di folder release/)
npm run desktop:build:win
```

---

## Arsitektur Singkat

```text
TrainingBike/
├── assets/                   # Referensi mockup visual 3D
├── docs/                     # Dokumen perencanaan arsitektur & dunia 3D
├── electron/                 # Wrapper desktop Electron + loopback HTTP & BLE picker
├── src/
│   ├── components/           # Cockpit 3D, PiP Map, Elevation/Workout Charts, Modals
│   ├── core/
│   │   ├── ble/              # Parser GATT & transport (FTMS, FE-C, Wahoo, CPS, CSC, HRS)
│   │   ├── export/           # Encoder biner .FIT (CRC-16) & XML .TCX
│   │   ├── plans/            # Engine Training Plan 1-6 bulan + Tabel Climbing p.170
│   │   ├── routes/           # Rute RSHS-Lembang, graf Free Ride Bandung, .tbmap offline
│   │   ├── workout/          # Engine ERG, 38 preset workout, parser/exporter .ZWO
│   │   └── world3d/          # Three.js engine, 2-bone IK, rig sepeda, terrain & sky dome
│   ├── db/                   # Dexie IndexedDB offline storage
│   ├── pages/                # Ride, Plans, Workouts, Routes, Sensors, History, Profile
│   └── store/                # Zustand state management
└── scripts/                  # Generator ikon desktop Windows
```

---

## Lisensi

Proyek pribadi untuk latihan *indoor cycling* mandiri & komunitas. Silakan fork, pelajari, atau sesuaikan sesuai kebutuhan latihanmu.
