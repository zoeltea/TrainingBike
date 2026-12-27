# Rencana Pengembangan: Animasi Simulasi Pesepeda & Live Map Terintegrasi (`TrainingBike`)

Dokumen ini merinci arsitektur, perbandingan skala perubahan (2D vs 3D), desain sinkronisasi animasi terhadap sensor BLE (*Cadence*, *Power*, *Speed*, *Grade*), serta integrasi **Live Map** di layar latihan (**SIM Mode** maupun **ERG Mode**).

---

## 1. Penilaian Skala Perubahan (2D vs 3D)

Karena lapisan **BLE (`SensorManager`)**, **Fisika (`physics.ts`)**, **Workout Engine**, dan **Peta GPS (`RouteMapView.tsx`)** sudah terpisah bersih di `src/core/`, **tidak ada perombakan pada fitur sensor maupun penyimpanan offline**. Perubahan berfokus pada **lapisan visual Cockpit (`src/components/` & `src/pages/RidePage.tsx`)**.

| Aspek | Opsi A: 2D Animated Cyclist Scene (Canvas 2D / SVG) | Opsi B: 3D Virtual World (Three.js / WebGL — ala Zwift Mini) |
| :--- | :--- | :--- |
| **Skala Perubahan** | **Sedang** (modular, +3–4 file komponen baru) | **Besar** (tambah engine 3D `three`, shader/geometri jalan, kamera, kontrol kualitas GPU) |
| **Sinkronisasi Sensor** | Penuh: Cadence (IK kaki akurat), Speed (roda & paralaks), Grade (kemiringan jalan & *out-of-saddle*), Power Zone | Penuh: animasi 3D *rig*, jalan 3D melengkung/menanjak nyata, kamera belakang/samping/POV |
| **Kebutuhan GPU & RAM** | Sangat ringan (mulus 60 FPS di PC standar, laptop hemat daya, & Android) | Lebih berat (butuh WebGL GPU, perlu toggle kualitas Low/Medium/High) |
| **Ukuran Bundle Offline** | Sangat kecil (+~35–60 kB) | Lebih besar (+~600 kB – 1.5 MB + aset tekstur/model) |
| **Kesiapan Offline 100%** | 100% offline tanpa aset eksternal | 100% offline (geometri & lingkungan prosedural) |
| **Estimasi Pengerjaan** | Cepat (1–2 iterasi) | Bertahap (3–4 fase terstruktur) |

> [!TIP]
> **Rekomendasi**: Kita bisa mulai dengan **Opsi A (2D Pro-Grade Animated Scene + Live Map)** jika ingin cepat dipakai, ringan, dan langsung mulus di Windows & Android — **atau** langsung memilih **Opsi B (3D Three.js Procedural World + PiP Map)** jika menginginkan sensasi visual paling mirip Zwift. Arsitekturnya dirancang memakai *interface* `RidingSceneProps` yang sama sehingga tampilan 2D dan 3D bahkan bisa dipilih lewat switcher di Cockpit!

---

## 2. Sinkronisasi Animasi Pesepeda dengan Sensor Real-Time

Animasi tidak sekadar gambar bergerak statis, tetapi **digerakkan langsung oleh telemetri 60 FPS** hasil interpolasi dari sensor ThinkRider X5 & A-tech HRM:

1. **Cadence (RPM) → Kinematika Kaki (*2-Bone Inverse Kinematics*)**
   - Sudut *crank* berputar secara kontinu: $\Delta\theta = \frac{\text{RPM}}{60} \cdot 2\pi \cdot \Delta t$.
   - Posisi pedal menentukan sudut paha (*hip*) dan lutut (*knee*) secara geometris akurat sehingga kaki kiri & kanan mengayuh mulus dan langsung berhenti saat *coasting* (0 RPM).
2. **Speed (km/h) → Roda & Pergerakan Lingkungan**
   - Kecepatan putaran jari-jari roda depan/belakang, garis marka aspal, pepohonan, gedung/rumah, dan pegunungan latar bergerak sebanding dengan kecepatan virtual (km/h).
3. **Grade (%) → Kemiringan Jalan & Postur Pesepeda**
   - Bidang jalan dan rangka sepeda miring sesuai gradien rute nyata (misal tanjakan Setiabudi +5.9% hingga Farm House +10%+, atau turunan -2%).
   - **Auto Out-of-Saddle (Berdiri di Pedal)**: Saat gradien $\ge 7\%$ atau daya $\ge 115\%$ FTP (dengan cadence 55–85 RPM), karakter pesepeda otomatis transisi halus ke posisi berdiri (*climbing out of the saddle*) dengan ayunan tubuh ringan!
4. **Power (W) & Zona Coggan → Efek Visual & Umpan Balik**
   - Warna jersey/aksen sepeda atau aura energi dinamis mengikuti Zona Daya (Z1 Abu → Z2 Biru → Z3 Hijau → Z4 Kuning → Z5 Oranye → Z6 Merah → Z7 Ungu).
   - Efek garis angin (*speed lines*) saat kecepatan > 35 km/h atau saat sprint.
5. **Tema Lingkungan Dinamis (Berdasarkan Elevasi & Landmark Rute)**
   - Khusus rute seperti **RSHS → Lembang**:
     - Elevasi < 850 m (Pasteur / Sukajadi): suasana perkotaan Bandung & pepohonan jalan.
     - Elevasi 850 – 1.050 m (Setiabudi / Ledeng): pepohonan makin rimbun, kontur bukit mulai menanjak.
     - Elevasi > 1.050 m (Farm House → Lembang): hutan pinus pegunungan, udara sejuk/kabut tipis, dan penanda *landmark* muncul di pinggir jalan saat dilewati!

---

## 3. Integrasi Live Map Saat Bersepeda (SIM Mode & ERG Mode)

Saat ini peta (`RouteMapView.tsx`) sudah tampil di SIM Mode. Di pengembangan berikutnya, peta diintegrasikan penuh bersama animasi pesepeda dengan **3 Mode Layout Cockpit** yang bisa diganti kapan saja saat bersepeda:

1. **Split View (Animasi + Peta Sejajar)**
   - Sisi kiri (~60%): **Animasi Simulasi Pesepeda** (jalan menanjak, karakter mengayuh, landmark pinggir jalan).
   - Sisi kanan (~40%): **Live Map** (pilihan **Google Map**, **Satelit Hybrid**, atau **Offline Vector**) yang terus mengikuti posisi sepeda + *heading arrow*.
   - Bagian bawah: Profil Elevasi / Profil Workout + Grafik Telemetri.
2. **Immersive Studio View (Ala Zwift — Fullscreen + Mini-Map PiP)**
   - Animasi pesepeda mengisi layar utama secara lebar.
   - **Mini-Map Picture-in-Picture (PiP)** di sudut kanan atas (bisa diklik untuk expand/collapse).
   - **HUD Telemetry transparan** (Power, Cadence, HR, Speed, Grade, Target ERG, Next Landmark) di sisi atas & kiri.
3. **Classic Data Cockpit**
   - Tampilan fokus angka besar & grafik (seperti versi saat ini) bagi pengguna yang ingin mode hemat baterai/minimalis.

> [!NOTE]
> **Peta juga bisa aktif saat ERG Mode!** Seperti di Zwift, saat kamu menjalani *structured workout* ERG Mode, sepeda virtual tetap bergerak maju menyusuri rute **RSHS → Lembang** (kecepatan dihitung dari watt latihanmu) sehingga kamu tetap menikmati animasi pesepeda dan progres peta meskipun beban trainer dikunci oleh target watt ERG.

---

## 4. Arsitektur File & Dampak Kode

```mermaid
flowchart LR
    Store["useAppStore (Live Telemetry + RouteState)"] --> ViewMode["Cockpit View Switcher (Split / Immersive / Classic)"]
    ViewMode --> Anim2D["CyclistScene2D.tsx (Canvas 60 FPS + IK Legs + Parallax)"]
    ViewMode --> Anim3D["CyclistScene3D.tsx (Opsional Three.js WebGL World)"]
    ViewMode --> Map["RouteMapView.tsx (Google Map / Satelit / Offline Vector + PiP)"]
    Store --> Audio["Web Audio & Landmark Toast Cues"]
```

### File Baru yang Akan Ditambahkan
- `src/components/CyclistScene2D.tsx` — *Canvas 60 FPS rendering engine* untuk sepeda, pesepeda (2-bone IK kaki kiri/kanan, postur duduk & berdiri, roda berputar, kemiringan jalan sesuai grade, latar paralaks perkotaan→pegunungan, papan *landmark* lewat di pinggir jalan).
- `src/components/CyclistScene3D.tsx` *(hanya jika memilih Opsi B / 3D)* — *Three.js procedural 3D road & cyclist world* + pengatur kualitas grafis & kamera (Chase / Side / POV).
- `src/components/ImmersiveCockpit.tsx` — Layout *Split View* & *Immersive Fullscreen + PiP Mini-Map* dengan HUD transparan responsif untuk Desktop & Android.

### File Eksisting yang Dimodifikasi Ringan
- `src/components/RouteMapView.tsx` — Tambah prop `variant="full" | "pip"` untuk mode Mini-Map sudut layar & tombol expand/collapse.
- `src/pages/RidePage.tsx` — Tambah tombol switcher layout (`Classic` / `Split Map + Animasi` / `Immersive`) serta opsi memilih rute visual latar saat ERG Mode.
- `src/store/useAppStore.ts` — Simpan preferensi layout Cockpit dan terus update `routeState` saat ERG Mode agar posisi peta & landmark juga berjalan selama workout ERG.

---

## 5. Roadmap Implementasi Bertahap

| Fase | Lingkup Pekerjaan | Output |
| :--- | :--- | :--- |
| **Fase 1** | **Mesin Kinematika & Animasi Pesepeda 2D (60 FPS)** | `CyclistScene2D.tsx` dengan rotasi *crank* sinkron RPM, *2-bone IK* kaki realistis, putaran roda sinkron km/h, kemiringan jalan sesuai Grade %, mode *out-of-saddle*, warna zona Power, dan latar paralaks dinamis (kota → pegunungan Lembang). |
| **Fase 2** | **Integrasi Split View & Immersive PiP Map** | Mode tampilan **Split (Animasi + Live Map)** dan **Immersive (Fullscreen + Mini-Map PiP)** di `RidePage.tsx`, plus dukungan jalan di peta saat **ERG Mode** dan papan *landmark* (*PVJ, UPI, Terminal Ledeng, Farm House, Alun-Alun Lembang*). |
| **Fase 3** | **(Opsional) Upgrade ke Dunia 3D Three.js** | `CyclistScene3D.tsx`: jalan 3D melengkung & menanjak sesuai data `RoutePoint[]`, pesepeda 3D, multi-kamera (Belakang / Samping / POV), langit & pepohonan 3D, serta pengaturan kualitas grafis (Low/Med/High). |
| **Fase 4** | **Optimasi Performa & Packaging Desktop/Android** | Uji FPS (target 60 FPS), uji 100% offline (tanpa internet), unit test fungsi kinematika/proyeksi, dan build ulang Windows `.exe` (serta Android APK jika diperlukan). |

---

## 6. Keputusan Sebelum Mulai Eksekusi

Sebelum mulai dikerjakan, pilih preferensimu:
1. **Gaya Animasi**: Mulai dengan **Opsi A (2D Pro-Grade Canvas 60 FPS — cepat, ringan, mulus di semua PC/HP)**, langsung **Opsi B (3D Three.js ala Zwift Mini)**, atau **Bertahap (Fase 1–2 dulu lalu lanjut Fase 3 3D)**?
2. **Aktif di ERG Mode Juga?**: Apakah animasi pesepeda + perjalanan di peta (misal RSHS → Lembang) ingin tetap berjalan juga saat latihan **ERG Workout** (seperti di Zwift)?
3. **Kustomisasi Avatar (Opsional)**: Apakah di Profil ingin ada pilihan warna jersey & warna frame sepeda untuk karakter pesepeda?
