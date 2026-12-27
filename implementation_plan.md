# Rencana Pengembangan Aplikasi Indoor Cycling (`TrainingBike`)

Aplikasi *indoor cycling* **offline-first** lintas platform (**Web PWA**, **Desktop**, dan **Android**) dari satu *codebase*, mendukung koneksi sensor Bluetooth Low Energy (BLE), **ERG Mode**, **SIM Mode**, latihan terstruktur, serta **Custom Workout Builder**.

---

## 1. Rekomendasi Arsitektur & Tech Stack

Berdasarkan *toolchain* yang sudah tersedia di perangkat ini (`Node.js`, `npm`, `JDK 21`, dan `Android SDK`), pendekatan paling efisien untuk menjangkau **Web + Desktop + Android** sekaligus dari **1 codebase** adalah:

| Layer | Teknologi | Alasan Pemilihan |
| :--- | :--- | :--- |
| **UI & Core App** | **React + TypeScript + Vite + Tailwind CSS** | Ekosistem matang, performa tinggi untuk pembaruan data telemetri real-time (1–4 Hz), UI responsif untuk layar HP maupun monitor desktop. |
| **State & Charting** | **Zustand** + **Canvas/SVG Chart** | Overhead rendah untuk stream data sensor kontinu & grafik *power/elevation* real-time yang mulus. |
| **Offline Storage** | **IndexedDB (`Dexie.js`)** + **PWA (`vite-plugin-pwa`)** | 100% bisa berjalan dan menyimpan data secara offline (profil, *custom workout*, rute, riwayat latihan & telemetri per detik). |
| **Target Web** | **PWA (Chrome / Edge)** | Mendukung **Web Bluetooth API** secara langsung dan dapat di-install ke OS tanpa internet setelah kunjungan pertama. |
| **Target Desktop** | **Electron** (opsional selain PWA) | Membungkus aplikasi menjadi `.exe` standalone untuk Windows/macOS/Linux dengan dukungan Web Bluetooth bawaan Chromium dan *custom device picker*. |
| **Target Android** | **Capacitor + `@capacitor-community/bluetooth-le`** | Membungkus *codebase* yang sama menjadi `.apk` native Android dengan BLE native (lebih stabil saat layar redup/wake-lock dibanding browser mobile). |

```mermaid
flowchart TD
    UI["UI Layer (React + Dashboard + Workout Builder)"] --> Engine["Core Cycling Engine (ERG, SIM Physics, Workout Runner, Recorder)"]
    Engine --> Storage["Offline Storage (IndexedDB / Dexie.js)"]
    Engine --> BLE["BLE Abstraction Layer (Sensor Manager & GATT Parsers)"]
    BLE --> WebBLE["WebBluetoothTransport (Web PWA & Electron Desktop)"]
    BLE --> CapBLE["CapacitorBleTransport (Android Native APK)"]
    BLE --> MockBLE["MockTrainerTransport (Virtual Simulator untuk Testing)"]
```

> [!TIP]
> Adanya **`MockTrainerTransport` (Virtual Simulator)** memungkinkan seluruh fitur (ERG, SIM, grafik tanjakan, zona watt/HR, rekaman latihan) diuji dan dikembangkan penuh meskipun *smart trainer* fisik sedang tidak dinyalakan.

---

## 2. Protokol Bluetooth Low Energy (BLE GATT)

Semua komunikasi hardware dibangun berbasis standar resmi **Bluetooth SIG GATT Profiles**:

1. **Smart Trainer — FTMS (Fitness Machine Service `0x1826`)**
   - **Read/Notify (`0x2AD2` Indoor Bike Data)**: Membaca *instantaneous power* (W), *cadence* (RPM), *speed* (km/h), dan *resistance level*.
   - **Write/Indicate (`0x2AD9` Fitness Machine Control Point)**:
     - `0x00` *Request Control* & `0x07` *Start/Resume* (inisialisasi kontrol trainer).
     - `0x05` **Set Target Power (ERG Mode)**: Mengirim target daya (*watt*) ke trainer.
     - `0x11` **Set Indoor Bike Simulation Parameters (SIM Mode)**: Mengirim *wind speed*, *grade/gradient* (`0.01%`), $C_{rr}$ (*rolling resistance*), dan $C_w$ (*wind resistance*).
     - `0x04` *Set Target Resistance Level*: Fallback kontrol manual persentase resistansi.
   - **Extensible Protocol Adapter**: Desain modular agar *fallback* protokol non-FTMS (seperti Tacx ANT+ FE-C over BLE `6E40FEC1` atau Wahoo proprietary control) mudah ditambahkan jika trainer tertentu belum mendukung FTMS penuh.
2. **Power Meter — CPS (Cycling Power Service `0x1818`)**
   - Karakteristik `0x2A63`: Membaca daya (*watt*), *pedal power balance* (jika tersedia), dan *crank revolutions* (bisa dipakai sebagai sumber *cadence*).
   - Dukungan **PowerMatch (opsional)**: Menggunakan watt dari *power meter* eksternal (crank/pedal) untuk mengoreksi perintah ERG ke *smart trainer*.
3. **Speed & Cadence Sensor — CSC (Cycling Speed and Cadence `0x1816`)**
   - Karakteristik `0x2A5B`: Menghitung RPM dari selisih *cumulative crank revolutions* & *event time* (`1/1024` detik), serta kecepatan dari *wheel revolutions* dan ukuran keliling ban.
4. **Heart Rate Monitor — HRS (Heart Rate Service `0x180D`)**
   - Karakteristik `0x2A37`: Membaca BPM (format 8-bit maupun 16-bit) dan RR-interval.
5. **Sensor Priority & Auto-Reconnect**
   - Pengguna dapat menghubungkan banyak sensor sekaligus dan menetapkan peran masing-masing (*Power Source*, *Cadence Source*, *Speed Source*, *Heart Rate*, *Controllable Trainer*).

---

## 3. Spesifikasi Fitur Utama

### A. ERG Mode & Structured Workout Runner
- Target daya berbasis **% FTP** (otomatis menyesuaikan saat FTP pengguna berubah) atau **Watt absolut**.
- Tipe blok latihan: **Warmup (Ramp Up)**, **Steady State**, **Intervals (Work/Recovery berulang)**, **Cooldown (Ramp Down)**, dan **Free Ride** (otomatis melepas kunci ERG ke SIM/Resistance sementara).
- Kontrol real-time saat latihan:
  - **Intensity Bias** (`-10%` s.d. `+10%` atau tombol `+/- 1%` / `5%`).
  - **Toggle ERG ↔ Resistance/SIM Mode** di tengah sesi.
  - **Skip Block**, **Pause / Resume**, dan **Audio Cue** (hitung mundur *beep* 3-2-1 sebelum ganti interval).
  - Pilihan **Power Smoothing** (*Instant*, *3s Avg*, *10s Avg*).

### B. SIM Mode (Simulasi Rute & Tanjakan)
- **Model Fisika Bersepeda**: Menghitung kecepatan virtual dari keseimbangan daya pengendara terhadap hambatan udara, gesekan ban, dan gravitasi:
  $$P_{\text{total}} = P_{\text{aero}} + P_{\text{rolling}} + P_{\text{gravity}}$$
- Mengirim gradien rute ke *smart trainer* via FTMS `0x11` (*throttled* 1–2 Hz agar koneksi BLE tetap stabil) dengan pengaturan **Trainer Difficulty** (0%–100%, default 50%).
- **Rute Bawaan + Import GPX Offline**:
  - Beberapa rute siap pakai (*Flat Tempo Loop*, *Rolling Hills*, *Mountain Climb*).
  - Import file **`.gpx`** secara offline untuk mensimulasikan rute jalan raya asli.
- Visualisasi *real-time* profil elevasi 2D, indikator gradien (`%`), jarak tempuh, dan total *elevation gain*.

### C. Workout Library & Custom Workout Builder
- **Preset Library**: *Recovery Spin*, *Zone 2 Endurance*, *Tempo*, *Sweet Spot*, *FTP Threshold*, *VO2 Max Intervals*, dan *FTP Ramp Test*.
- **Custom Workout Builder (Mandiri)**:
  - Editor visual untuk menyusun blok latihan (*Warmup*, *Steady*, *Intervals*, *Ramp*, *Free Ride*, *Cooldown*).
  - Atur **durasi bebas** (menit & detik per blok), **target daya** (% FTP atau Watt), **target cadence** (opsional), dan **teks instruksi** (*on-screen cues*).
  - Preview grafik zona warna (Z1–Z7), estimasi **Total Durasi**, **IF**, dan **TSS** secara langsung.
  - **Import & Export `.zwo`** (format XML workout Zwift) dan **`.json`** secara offline.

### D. Profil, Rekaman Aktivitas & Export Offline
- **Profil Pengendara**: FTP (W), Berat Badan (kg), Berat Sepeda (kg), Max HR / Resting HR, ukuran ban, dan tabel zona daya (Coggan Z1–Z7) & zona HR (Z1–Z5).
- **Activity Recorder (1 Hz)**: Mencatat seluruh sesi ke IndexedDB (timestamp, power, cadence, speed, HR, distance, elevation, grade, target power).
- **Post-Ride Summary**: Avg/Max Power, **Normalized Power (NP)**, **Intensity Factor (IF)**, **TSS**, Avg/Max HR & Cadence, distribusi *Time in Zones*, serta grafik pasca-latihan.
- **Export Standar Industri**: Ekspor ke format **`.tcx`** dan/atau **`.fit`** (100% offline) agar dapat diunggah manual ke Strava, Garmin Connect, atau Intervals.icu.

---

## 4. Roadmap Pengembangan Bertahap

| Fase | Fokus Pekerjaan | Hasil (Deliverable) |
| :--- | :--- | :--- |
| **Fase 1** | **Project Setup & Offline Shell** | Struktur proyek React + TypeScript + Vite + Tailwind + PWA + IndexedDB (`Dexie.js`), halaman Profil Pengendara (FTP, berat, zona) & navigasi utama. |
| **Fase 2** | **BLE Engine & Virtual Simulator** | GATT parser (`FTMS`, `CPS`, `CSC`, `HRS`), `WebBluetoothTransport`, `MockTrainerTransport`, serta halaman **Device Pairing & Sensor Manager**. |
| **Fase 3** | **Workout Engine & Custom Builder** | Mesin timer & eksekusi workout, kontrol **ERG Mode**, preset library, **Custom Workout Builder** interaktif, serta import/export `.zwo` & `.json`. |
| **Fase 4** | **SIM Mode & Route Physics** | Kalkulator fisika sepeda, kontrol gradien FTMS `0x11`, *Trainer Difficulty*, preset rute + import `.gpx`, dan visualisasi profil elevasi live. |
| **Fase 5** | **Live Cockpit, History & Export** | Dashboard *riding* lengkap (zona warna, smoothing, audio cue), rekaman 1 Hz, halaman Riwayat & Analitik (NP/IF/TSS), serta export `.tcx`/`.fit`. |
| **Fase 6** | **Desktop & Android Packaging** | Integrasi **Electron** (Desktop standalone) dan **Capacitor + BLE Native** (Android `.apk`), serta verifikasi performa offline & koneksi hardware nyata. |

---

## 5. Rencana Verifikasi

- **Unit Testing (Vitest)**: Pengujian bit-level parser BLE (FTMS `0x2AD2`, CPS `0x2A63`, CSC `0x2A5B`, HRS `0x2A37`), encoder perintah ERG (`0x05`) & SIM (`0x11`), fisika kecepatan/gradien, kalkulasi NP/IF/TSS, serta parser `.zwo`/`.gpx`.
- **Simulasi End-to-End Offline**: Menjalankan sesi ERG Workout dan SIM Route menggunakan *Virtual Trainer Simulator* saat mode jaringan *offline* (DevTools Offline / tanpa internet), memastikan penyimpanan IndexedDB & export file berfungsi utuh.
- **Pengujian Hardware Nyata**: Uji pairing & respons resistansi langsung ke *smart trainer*, *power meter*, *cadence/speed sensor*, dan *HR monitor* milik pengguna di Desktop (Chrome/Electron) dan Android (APK).
