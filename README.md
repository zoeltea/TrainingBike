# TrainingBike — Offline Indoor Cycling Studio

Aplikasi *indoor cycling* **100% offline-first** untuk **Web PWA**, **Desktop (Electron)**, dan **Android (Capacitor)** dari satu *codebase* React + TypeScript + Vite.

## Fitur Utama

- **Bluetooth Low Energy (BLE) Sensor Hub**:
  - **Smart Trainer (FTMS `0x1826`)**: Baca Power, Cadence, Speed, Resistance & kirim perintah kontrol ERG (`0x05`), SIM (`0x11`), dan Resistance (`0x04`).
  - **Power Meter (CPS `0x1818`)**: Baca Watt & Crank Revolutions + opsi **PowerMatch** untuk koreksi ERG menggunakan Power Meter eksternal.
  - **Cadence / Speed Sensor (CSC `0x1816`)**: Kalkulasi RPM & kecepatan roda (aman dari *16-bit rollover*).
  - **Heart Rate Monitor (HRS `0x180D`)**: Baca BPM 8-bit/16-bit & RR-interval.
  - **Virtual Smart Trainer Simulator**: Mode simulasi offline bawaan untuk uji coba penuh tanpa hardware fisik.
- **ERG Mode & Structured Workout Runner**:
  - 7 *preset workouts* (Recovery, Endurance Z2, Tempo + Free Ride, Sweet Spot 2x15m, Threshold 3x8m, VO2 Max 5x3m, FTP Ramp Test).
  - Kontrol *real-time*: **Intensity Bias (`+/- 1%` / `+/- 5%`)**, **Skip Block**, **Pause/Resume**, **Power Smoothing (1s / 3s / 10s)**, serta **Audio Cue** hitung mundur 3-2-1 (Web Audio API offline).
- **Custom Workout Builder**:
  - Buat latihan mandiri dengan blok **Warmup Ramp**, **Steady State**, **Intervals (On/Off)**, **Free Ride**, dan **Cooldown Ramp** berdurasi bebas (menit:detik), target `% FTP` atau `Watt`, target cadence, dan instruksi layar.
  - Import & Export format standar **`.zwo`** (Zwift XML) dan **`.json`** secara offline.
- **SIM Mode (Simulasi Tanjakan & Rute)**:
  - Mesin fisika bersepeda ($P_{\text{aero}} + P_{\text{rolling}} + P_{\text{gravity}}$), *Trainer Difficulty* (0–100%), 4 rute bawaan, serta import file **`.gpx`** offline.
- **Offline Storage, Analytics & Export**:
  - Seluruh data tersimpan lokal di **IndexedDB (`Dexie.js`)** + **PWA Service Worker** (berjalan penuh tanpa internet).
  - Ringkasan pasca-latihan: Avg/Max Power, **Normalized Power (NP)**, **Intensity Factor (IF)**, **TSS**, kJ, dan distribusi *Time in Zones*.
  - Export aktivitas offline ke format **`.fit`** (binary FIT v2.0 dengan CRC-16) dan **`.tcx`** untuk Strava / Garmin Connect / Intervals.icu.

---

## Menjalankan Aplikasi

### 1. Web / Desktop PWA (Chrome / Edge — Mendukung Web Bluetooth & Offline Install)
```bash
npm install
npm run dev
```
Untuk *production build* PWA offline:
```bash
npm run build
npm run preview
```
> Di Chrome/Edge, klik ikon **Install App** di address bar untuk memasang `TrainingBike` sebagai aplikasi desktop/HP offline.

### 2. Pengujian & Validasi
```bash
npm run typecheck
npm run test:run
```

### 3. Desktop Standalone (Electron)
```bash
npm install -D electron
npm run build
npx electron electron/main.cjs
```

### 4. Android Native APK (Capacitor + Native BLE)
Pastikan JDK 21 dan Android SDK sudah aktif, lalu jalankan:
```bash
npm install @capacitor/core @capacitor/android @capacitor-community/bluetooth-le
npm install -D @capacitor/cli
npm run build
npx cap add android
npx cap sync android
npx cap open android
```
> Saat dijalankan di Android Capacitor, aplikasi secara otomatis beralih dari `WebBluetoothTransport` ke `CapacitorBleTransport` (`@capacitor-community/bluetooth-le`).
