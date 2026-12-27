# Rencana Detail Pengembangan: 3D Virtual Cycling World (`TrainingBike 3D`)

Dokumen ini merupakan rancangan teknis rinci untuk membangun **mode simulasi 3D ala Zwift mini** menggunakan **Three.js (WebGL)** yang terintegrasi penuh dengan sensor BLE (**ThinkRider X5**, **A-tech HRM**, Power Meter, Cadence/Speed), rute jalan nyata (**RS Hasan Sadikin → Lembang** maupun rute GPX/Map lain), **PiP Live Map**, serta **100% bisa berjalan offline** di Desktop Windows, Web PWA, dan Android.

---

## 1. Estimasi Waktu Pengerjaan

Pengerjaan dibagi menjadi **5 fase modular** agar setiap tahap dapat langsung diuji di aplikasi tanpa mengganggu fitur sensor, ERG/SIM, Custom Workout, maupun History yang sudah berjalan stabil:

| Fase | Fokus Utama | Estimasi Pengerjaan | Hasil Siap Uji |
| :--- | :--- | :--- | :--- |
| **Fase 1** | **Fondasi Three.js, Jalan 3D & Warna Petunjuk Gradien** | ~30–40 menit | Jalan aspal 3D berkelok & menanjak nyata sesuai data GPS/elevasi `RoutePoint[]`, dilengkapi **panah penunjuk jalur 3D (*road chevrons*) & strip tepi jalan yang berubah warna real-time sesuai gradien**. |
| **Fase 2** | **Model Sepeda 3D & Pesepeda 3D + Kinematika Kaki (IK)** | ~35–45 menit | Sepeda 3D & karakter pesepeda 3D dengan kaki mengayuh sinkron **Cadence (RPM)**, roda sinkron **Speed (km/h)**, kemiringan ikut **Grade (%)**, serta otomatis berdiri (*out-of-saddle*) saat tanjakan curam / power tinggi. |
| **Fase 3** | **Lingkungan 3D Bioma Bandung–Lembang & Papan Landmark** | ~25–35 menit | Bukit/pegunungan, pohon pinus & bangunan urban (`InstancedMesh` ringan), langit & pencahayaan (Pagi/Sore/Malam), serta papan *landmark* 3D di pinggir jalan (*PVJ, UPI, Ledeng, Farm House, Alun-Alun Lembang*). |
| **Fase 4** | **Immersive 3D Cockpit, Multi-Kamera, PiP Map & Gradient HUD** | ~30–40 menit | Layout 3D lebar + tombol Fullscreen, HUD kaca transparan dengan **Indikator Gradien Berwarna + Sudut Kemiringan Dinamis**, **PiP Mini-Map** (Google Map / Satelit / Offline Vector), 4 sudut kamera, switcher kualitas grafis (`Low/Med/High`), aktif di **SIM**, **ERG**, maupun **Free Ride**. |
| **Fase 5** | **Mode Free Ride — Open Map Exploration (Offline + Online)** | ~45–60 menit | Mode **Free Ride Open Map**: peta penuh interaktif (*Click-to-Start* & *Click-to-Reroute* di mana saja), jaringan jalan terhubung offline Bandung Utara dengan tombol **Persimpangan (`← Kiri / ↑ Lurus / → Kanan / ↻ U-Turn`)**, plus dukungan perluasan rute jalan nyata saat online. |
| **Fase 6** | **Verifikasi, Optimasi & Build Windows Desktop (`v1.1.0`)** | ~15–20 menit | Unit test spline 3D, IK kaki, warna gradien, & graf persimpangan Free Ride, verifikasi bebas *memory leak* WebGL, uji 100% offline, serta build ulang Windows `.exe` (Portable & Setup Installer). |
| **Total MVP 3D + Free Ride Open Map** | **Fase 1 – Fase 6** | **± 3 – 3.5 jam** | Aplikasi Desktop Windows `v1.1.0` lengkap dengan 3D World, warna petunjuk gradien dinamis, dan Free Ride Open Map. |

*(Opsional Fase 7 — Pengembangan Lanjutan jika diinginkan di kemudian hari: import model 3D `.glb` detail tinggi, Ghost Pacer / bayangan rekor pribadi dari History, dan efek cuaca hujan/kabut dinamis — estimasi +1 jam.)*

---

## 2. Kebutuhan Paket & Data dari Luar

### A. Yang Perlu Diinstal via `npm` (Otomatis, Lalu 100% Offline)
- `three` dan `@types/three` (engine WebGL 3D standar industri; dibundle lokal ke dalam `.exe` dan PWA sehingga **tidak butuh internet saat dijalankan**).
- **Pilihan Teknis**: Menggunakan **Vanilla Three.js** di dalam React `<canvas>` (bukan `@react-three/fiber`) agar:
  1. 100% kompatibel dengan **React 19** tanpa konflik peer dependency,
  2. Loop render **60 FPS berjalan di luar React render cycle** sehingga tidak menyebabkan lag saat data BLE masuk,
  3. Ukuran bundle lebih ramping dan kontrol pembersihan memori GPU (`dispose()`) sepenuhnya akurat.

### B. Apakah Perlu Data dari Luar dari Kamu?
- **Untuk MVP 3D Lengkap (Fase 1–5): TIDAK WAJIB data apa pun dari kamu.**
  - Rute nyata **RS Hasan Sadikin → Lembang** (13.19 km, 132 titik GPS + elevasi nyata + 8 landmark) sudah tersimpan offline di dalam proyek.
  - Seluruh model 3D sepeda, pesepeda, jalan, pohon, bangunan, langit, dan papan landmark dibuat secara **prosedural (Three.js geometry + CanvasTexture)** sehingga langsung jalan, bebas hak cipta, dan 100% offline.
- **Data Eksternal yang Bersifat OPSIONAL (kabari saya jika kamu ingin pakai):**
  1. **Model 3D Custom (`.glb` / `.gltf`)**: Jika kamu ingin tampilan sepeda atau karakter pesepeda yang lebih realistis (bukan *stylized low-poly* prosedural), kamu bisa menyediakan file `.glb` (misal aset gratis CC0 dari Sketchfab/Blender) untuk diletakkan di `public/models/`.
  2. **Rute Jalan Nyata Tambahan**: Jika ada rute favorit lain selain RSHS → Lembang (misal *Dago → Punclut*, *Lembang → Tangkuban Perahu*, *Pasteur → Ciwidey*) yang ingin ditanamkan permanen secara offline sebagai preset, cukup sebutkan asal & tujuannya.
  3. **Tile Peta Satelit / Google Road di PiP Mini-Map**: Memakai internet hanya jika kamu memilih layer **Google Map / Satelit**; saat tanpa internet, PiP Mini-Map otomatis memakai **Offline Vector GPS Map** yang sudah tersedia.

---

## 3. Arsitektur Teknis Engine 3D

```mermaid
flowchart TD
    Store["useAppStore (Telemetry 1Hz + Interpolated 60Hz Motion)"] --> SceneComp["CyclistScene3D.tsx (Canvas Host & Quality Controls)"]
    SceneComp --> Engine["World3DEngine (60 FPS Animation Loop)"]
    Engine --> Spline["routeTo3dSpline.ts (GPS/Elevation -> 3D Road Mesh & Frames)"]
    Engine --> Rig["cyclistRig3d.ts (3D Bike + 2-Bone IK Legs + Out-of-Saddle)"]
    Engine --> Env["environment3d.ts (Instanced Trees, Buildings, Mountains, Landmarks)"]
    Engine --> Cam["cameraRig3d.ts (Chase / Aero / Side / POV Cameras)"]
    Store --> HUD["ImmersiveCockpit3D.tsx (Glass HUD + PiP RouteMapView + Elevation/ERG Strip)"]
```

### A. Konversi Rute Nyata ke Jalan 3D (`src/core/world3d/routeTo3dSpline.ts`)
1. **Proyeksi Koordinat Dunia Nyata → Meter 3D**:
   - Jika rute memiliki koordinat GPS (`lat`, `lon`, seperti **RSHS → Lembang** atau hasil import `.gpx`), proyeksikan terhadap titik awal `(lat0, lon0)`:
     $$X = (\text{lon} - \text{lon}_0) \cdot 111320 \cdot \cos(\text{lat}_0), \quad Y = \text{elevationM} - \text{elev}_0, \quad Z = -(\text{lat} - \text{lat}_0) \cdot 111320$$
   - Jika rute non-GPS (preset sintetis seperti *Rolling Hills* atau *Flat Tempo Loop*), bangkitkan tikungan jalan alami menggunakan kurva harmonik halus sehingga tetap menarik secara visual.
2. **Kurva Jalan & Geometri Aspal 3D**:
   - Bangun `THREE.CatmullRomCurve3` dengan sampel padat tiap ~8–10 meter agar tikungan & perubahan gradien mulus.
   - Generate *ribbon mesh* (`BufferGeometry`) selebar 7 meter (2 lajur aspal + bahu jalan rumput/trotoar) dengan tekstur aspal prosedural (`CanvasTexture`: tekstur butiran aspal, garis tepi putih, garis putus-putus kuning di tengah).
   - Hitung frame orientasi stabil (*tangent* sejajar jalan, *right* horizontal, *up* tegak lurus jalan) untuk setiap jarak $d$ agar posisi & kemiringan sepeda (**pitch tanjakan** + **yaw tikungan**) selalu presisi tanpa artefak terpelintir.

### B. Sepeda 3D & Pesepeda 3D dengan Kinematika Kaki (`src/core/world3d/cyclistRig3d.ts`)
1. **Struktur Sepeda 3D**:
   - Rangka *road bike* aerodinamis (*top tube, down tube, seat tube, chainstay, seatstay, fork*), *drop handlebar*, sadel, roda depan & belakang (ban, velg dalam, *hub*, dan jari-jari yang berputar sesuai kecepatan `speedKmh`), serta *crankset* + pedal kiri/kanan.
   - Warna frame sepeda & jersey pengendara dapat dikustomisasi di halaman **Profile** (atau mengikuti aksen zona daya).
2. **Animasi Pesepeda 3D Real-Time**:
   - **Sudut Crank**: $\theta_{t} = \theta_{t-1} + \frac{\text{cadenceRpm}}{60} \cdot 2\pi \cdot \Delta t$ (langsung berhenti halus saat 0 RPM / *coasting*).
   - **2-Bone Inverse Kinematics (IK) Kaki Kiri & Kanan**:
     - Dari posisi sendi pinggul (*hip*) ke posisi pedal (*foot*) pada jarak $L_{\text{thigh}}$ dan $L_{\text{shin}}$, hitung posisi lutut (*knee*) secara analitik (Hukum Kosinus) di bidang vertikal sepeda sehingga gerakan mengayuh terlihat natural dan tidak pernah terlepas dari pedal.
   - **Auto Out-of-Saddle (Berdiri Saat Tanjakan Curam / Sprint)**:
     - Aktif otomatis ketika `gradePct >= 7%` (dan cadence 50–85 RPM) atau `power >= 115% FTP`: pinggul naik & maju, torso sedikit lebih tegak, serta sepeda berayun lembut kiri-kanan ($\pm 5^\circ$ sinkron fase $\sin(\theta)$ engkol!).
   - **Power Zone Trail / Accent**:
     - Ring cahaya halus di roda/jejak belakang yang berubah warna mengikuti Zona Coggan (Z1 Abu → Z2 Biru → Z3 Hijau → Z4 Kuning → Z5 Oranye → Z6 Merah → Z7 Ungu).

### C. Lingkungan 3D Prosedural & Landmark Bandung–Lembang (`src/core/world3d/environment3d.ts`)
1. **Optimalisasi GPU via `THREE.InstancedMesh`**:
   - Seluruh objek pinggir jalan (pohon pinus, pohon rimbun tropis, tiang lampu jalan, pagar pembatas tanjakan, bangunan kota) dirender memakai `InstancedMesh` (1 *draw call* per jenis objek) sehingga tetap **60 FPS** meski ada ratusan pohon sepanjang 13 km!
2. **Bioma Berbasis Elevasi Nyata**:
   - **Zona Urban (< 850 m — Pasteur, PVJ, Sukajadi)**: gedung/ruko minimalis, trotoar, tiang lampu jalan, pohon peneduh.
   - **Zona Perbukitan (850 – 1.050 m — Setiabudi, UPI, Terminal Ledeng)**: kontur bukit hijau di kiri-kanan jalan, pepohonan lebih rapat, pagar pengaman jalan.
   - **Zona Pegunungan (> 1.050 m — Farm House → Lembang)**: hutan pinus tinggi, kabut pegunungan tipis (`FogExp2`), siluet pegunungan Bandung Utara di horizon.
3. **Papan Landmark 3D di Pinggir Jalan**:
   - Setiap `RouteLandmark` (misal **RS Hasan Sadikin**, **Paris Van Java**, **Rumah Mode**, **UPI Bandung**, **Terminal Ledeng**, **Farm House Susu Lembang**, **Alun-Alun Lembang**) dipasang sebagai papan penanda 3D / *archway* tepat di koordinat jaraknya sehingga kamu benar-benar melihat papan lokasi lewat saat mengayuh!
4. **Tema Waktu / Pencahayaan (Dapat Dipilih)**:
   - **Pagi Cerah** (default — langit biru cerah & cahaya matahari segar), **Golden Hour** (senja oranye hangat), dan **Malam Neon** (langit gelap + lampu depan sepeda & lampu jalan menyala).

### D. Multi-Kamera & Immersive HUD + PiP Mini-Map
1. **4 Sudut Kamera (Tombol di HUD atau Shortcut Keyboard `1`–`4`)**:
   - `1` **Chase Cam (Default)**: Di belakang sedikit di atas pesepeda (gaya Zwift), mengikuti tikungan & gradien dengan *smooth spring interpolation*.
   - `2` **Low Aero Cam**: Kamera rendah dekat roda belakang untuk sensasi kecepatan tinggi.
   - `3` **Side Cam**: Kamera sejajar samping kanan untuk melihat langsung animasi kayuhan kaki & kemiringan tanjakan.
   - `4` **First-Person (POV)**: Sudut pandang pengendara dari atas *handlebar* menatap jalan menanjak di depan.
2. **HUD Kaca Transparan & PiP Mini-Map (`ImmersiveCockpit3D.tsx`)**:
   - **Kiri Atas**: Power (besar + badge Zona + W/kg + Target ERG), Cadence, Heart Rate, Speed, Distance, Elapsed Time.
   - **Kanan Atas**: **PiP Mini-Map** (`RouteMapView` versi ringkas sudut kanan atas — tetap mendukung toggle **Google Map / Satelit / Offline Vector** + tombol perbesar/perkecil), indikator gradien live (`+6.8%`), dan jarak ke *landmark* berikutnya.
   - **Bawah**: Strip profil elevasi (SIM Mode) atau profil interval (ERG Mode) + kontrol cepat (*Pause/Resume*, *Intensity Bias +/-*, *Skip Block*, *Ganti Kamera*, *Tema Waktu*, *Kualitas Grafis*, *Fullscreen*).
3. **Berjalan di SIM Mode, ERG Mode, maupun Free Ride**:
   - Di **SIM Mode**: kecepatan & beban trainer mengikuti gradien jalan 3D nyata.
   - Di **ERG Mode**: beban trainer dikunci target watt workout, sementara sepeda 3D tetap melaju menyusuri rute pilihanmu (misal RSHS → Lembang) agar sesi ERG terasa jauh lebih seru dan tidak membosankan.

### E. Sistem Warna Petunjuk Tanjakan Dinamis (`src/core/world3d/gradientTheme.ts`)
Agar perubahan tanjakan langsung terasa secara visual (bukan hanya angka kecil di pojok), seluruh penunjuk arah & kemiringan terhubung ke **Skala 6 Tingkat Warna Gradien**:

| Rentang Gradien | Kategori | Kode Warna | Efek Visual di 3D & HUD |
| :--- | :--- | :--- | :--- |
| `< -1.0%` | Turunan (*Descent*) | `#38bdf8` (Biru Langit) | Panah jalur & strip tepi biru sejuk, ikon sepeda miring turun, efek *speed lines*. |
| `-1.0% – < 2.0%` | Datar (*Flat*) | `#34d399` (Hijau/Cyan) | Panah jalur hijau stabil, HUD normal. |
| `2.0% – < 5.0%` | Tanjakan Ringan | `#facc15` (Kuning) | Panah jalur 3D berubah kuning cerah, ikon sudut tanjakan naik. |
| `5.0% – < 8.0%` | Tanjakan Menengah | `#f97316` (Oranye) | Panah jalur & garis tepi menyala oranye, peringatan *Climb Active*. |
| `8.0% – < 11.0%` | Tanjakan Curam | `#ef4444` (Merah) | Panah jalur 3D merah tegas + pesepeda otomatis berdiri (*out-of-saddle*). |
| `≥ 11.0%` | Tanjakan Ekstrem | `#d946ef` (Magenta) | Panah jalur magenta berkilau + efek denyut pada badge gradien HUD! |

- **Elemen yang Berubah Warna Otomatis**:
  1. **Panah Penunjuk 3D di Aspal (*Animated Road Chevrons*)** sepanjang 80 m di depan sepeda — mencerminkan gradien nyata pada setiap titik jalan di depanmu (sehingga kamu bisa *melihat* warna jalan berubah dari kuning → oranye → merah sebelum benar-benar menginjak tanjakan!).
  2. **Garis Tepi / *Climb Guide Rail* Jalan 3D** di sisi kiri-kanan aspal.
  3. **Widget Indikator Gradien di HUD** (angka `+/- X.X%` + ikon lereng yang kemiringannya ikut berubah sudut + bar *Upcoming 150m Climb Preview*).
  4. **Garis Rute di PiP Mini-Map & Grafik Elevasi** (konsisten memakai palet 6 warna yang sama).

### F. Fitur Free Ride — Open Map Exploration (`src/core/routes/openMapGraph.ts` & `OpenMapModal.tsx`)
Memberikan kebebasan bersepeda tanpa terikat satu rute tetap A → B, dengan dukungan **100% Offline** maupun **Online**:

1. **Peta Terbuka Interaktif (*Open Map Drawer / Full Map*)**:
   - Tambahkan mode ke-4 di Cockpit: **`Free Ride (Open Map)`** (selain *ERG Workout*, *SIM Route*, dan *Resistance*).
   - Buka peta terbuka interaktif (Google Map / Satelit / Offline Vector) di layar:
     - **Click-to-Start**: Klik titik mana saja di peta untuk langsung mulai bersepeda dari lokasi tersebut.
     - **Click-to-Reroute (On-the-Fly)**: Saat sedang mengayuh, klik tujuan baru mana saja di Open Map — rute 3D otomatis tersambung mulus dari posisimu sekarang ke tujuan baru **tanpa menghentikan atau mereset sesi rekaman**!
     - **Tombol `↻ U-Turn` (Putar Balik)**: Membalik arah sepeda 180° di tempat kapan saja (misal setelah sampai Lembang ingin langsung meluncur turun kembali ke RSHS Bandung!).
2. **Mode Offline — Jaringan Jalan Terbuka Bandung Utara Bawaan (*Connected Road Graph*)**:
   - Disimpan 100% offline berupa graf segmen jalan nyata yang saling terhubung di persimpangan utama:
     - **Simpul Utama**: *RSHS Pasteur* ↔ *Sukajadi (PVJ)* ↔ *Setiabudi (Rumah Mode)* ↔ *UPI / Terminal Ledeng* ↔ *Ciumbuleuit / Punclut* ↔ *Dago Atas* ↔ *Farm House* ↔ *Alun-Alun Lembang*.
   - Setiap kali mendekati persimpangan (≤ 120 m), muncul **overlay pilihan arah di layar 3D** (`← Belok Kiri`, `↑ Lurus`, `→ Belok Kanan`) yang bisa diklik atau dipilih lewat tombol panah keyboard (`← / ↑ / →`)!
3. **Mode Online — Eksplorasi Bebas Seluruh Dunia**:
   - Saat komputer terhubung internet, klik titik mana saja di seluruh peta (Bandung, Jakarta, Bali, Alps, dll.) → aplikasi otomatis mengambil jalur jalan raya nyata via OSRM + elevasi nyata via Open-Meteo, lalu langsung merender jalan 3D-nya dan menyimpannya ke cache offline!
   - *(Kebutuhan Data Eksternal)*: Untuk jaringan offline Bandung Utara di poin 2, saya akan mengambil data koordinat jalan & elevasi aslinya sekali saat tahap pembangunan (sama seperti cara kita mengambil RSHS → Lembang tadi) lalu menanamkannya secara permanen ke dalam proyek agar **100% offline**. Tidak butuh API key berbayar dari kamu.

### G. Offline Map Pack & Tile Cache (`.tbmap` Import/Export) (`src/core/routes/offlineMapPack.ts`)
Memungkinkan penambahan peta & jaringan jalan baru di kemudian hari agar tetap berjalan **100% offline**:
1. **Cache Ubin Peta (*Tile Cache* di IndexedDB)**:
   - Setiap ubin peta (*map tile*) yang ditampilkan atau diunduh untuk suatu rute/area (tombol **"Simpan Peta Offline"**) disimpan sebagai `Blob` di tabel `mapTiles` IndexedDB (`Dexie.js`).
   - Saat internet mati, `RouteMapView` dan `OpenMapModal` otomatis memuat gambar ubin peta langsung dari cache IndexedDB terlebih dahulu (dan tetap memiliki *fallback* ke **Offline Vector GPS Map**).
2. **Import & Export Paket Peta Lokal (`.tbmap` / `.json`)**:
   - Export satu atau beberapa rute + graf jalan Free Ride menjadi file `.tbmap` agar bisa dipindahkan antar perangkat (Desktop Windows ↔ Android) tanpa internet.
   - Import file `.tbmap` atau `.gpx` kapan saja secara 100% offline.

---

## 4. Profil Kualitas Grafis & Kesiapan Offline

| Preset Kualitas | Pixel Ratio | Bayangan (Shadow) | Kepadatan Pohon & Objek | Target Perangkat |
| :--- | :--- | :--- | :--- | :--- |
| **Low** | `1.0` | Mati | Ringan (jarak pandang 350 m) | Laptop grafis standar / Android hemat baterai |
| **Medium (Default)** | `min(dpr, 1.5)` | Bayangan dasar | Sedang (jarak pandang 600 m) | Sebagian besar laptop Windows modern |
| **High** | `min(dpr, 2.0)` | `PCFSoftShadowMap` | Penuh (jarak pandang 900 m) | PC/Laptop dengan GPU dedicated |

- **100% Offline**: Tidak ada tekstur, shader, atau model yang diunduh dari internet. Semua dibuat lokal oleh engine 3D.
- **Keamanan Memori WebGL**: Saat pengguna pindah tab (misal ke *Workouts* atau *History*), loop `requestAnimationFrame` dijeda/didispose rapi sehingga tidak memakan CPU/GPU di background.

---

## 5. Rincian File yang Akan Ditambah & Dimodifikasi

### File Baru
- `src/core/world3d/gradientTheme.ts` — Skala 6 tingkat warna gradien, fungsi interpolasi warna halus untuk panah aspal 3D, HUD, & peta.
- `src/core/world3d/kinematics.ts` — Fungsi matematika murni (*unit-tested*): *2-bone IK solver* kaki sepeda, interpolasi spline & frame orientasi jalan 3D, serta kalkulasi posisi *out-of-saddle*.
- `src/core/world3d/routeTo3dSpline.ts` — Konversi `Route` (GPS maupun sintetis) menjadi kurva 3D, mesh aspal bertekstur, dan *animated road gradient chevrons*.
- `src/core/world3d/cyclistRig3d.ts` — Pembuat & animator model 3D sepeda + pesepeda (*crank, wheels, IK legs, arms, out-of-saddle sway, power aura*).
- `src/core/world3d/environment3d.ts` — Generator bioma 3D (urban → bukit → pinus pegunungan), bukit/gunung latar, langit, lampu, dan papan *landmark* 3D.
- `src/core/world3d/world3dEngine.ts` — Orkestrator scene Three.js, 4 mode kamera, kualitas grafis, dan *lifecycle disposal*.
- `src/core/routes/openMapGraph.ts` & `src/core/routes/bandungNetworkData.ts` — Graf jaringan jalan terbuka Bandung Utara 100% offline + mesin navigasi persimpangan (*Left / Straight / Right / U-Turn*) dan penyambungan *on-the-fly* Open Map.
- `src/components/CyclistScene3D.tsx` — Wrapper React `<canvas>` dengan *resize observer* dan sinkronisasi data 60 FPS halus.
- `src/components/OpenMapModal.tsx` — Peta terbuka interaktif (*Click-to-Start* / *Click-to-Reroute* / pilih simpul offline atau titik dunia nyata online).
- `src/components/ImmersiveCockpit3D.tsx` — Tampilan Cockpit 3D layar lebar dengan Glass HUD, indikator gradien berwarna dinamis, tombol persimpangan Free Ride, PiP Mini-Map, serta kontrol kamera/waktu/kualitas.

### File Eksisting yang Diperbarui Ringan
- `package.json` — Tambah `three` & `@types/three`, naikkan versi ke `1.1.0`.
- `src/types/cycling.ts` — Tambah preferensi visual di `RiderProfile` (`cockpitView: '3d' | 'classic'`, `graphicsQuality: 'low' | 'medium' | 'high'`, `worldTimeOfDay: 'morning' | 'sunset' | 'night'`, `jerseyColor`, `bikeColor`).
- `src/components/RouteMapView.tsx` — Tambah mode `variant="pip"` yang ringkas & elegan untuk sudut kanan atas layar 3D.
- `src/pages/RidePage.tsx` — Tambah tombol switch cepat **3D World View ↔ Classic Telemetry View** dan terus aktifkan progres rute visual saat ERG Mode.
- `src/pages/ProfilePage.tsx` — Tambah pemilih warna jersey, warna frame sepeda, tema waktu default, dan kualitas grafis 3D.

---

## 6. Rencana Verifikasi

1. **Unit Testing (`Vitest`)**:
   - Uji `kinematics.ts`: validasi panjang tulang *2-bone IK* (jarak `hip->knee === L_thigh` dan `knee->foot === L_shin` di semua sudut crank $0^\circ$–$360^\circ$), proyeksi GPS RSHS → Lembang ke meter 3D, serta arah *tangent* dan *pitch* gradien.
2. **Verifikasi Build & Ukuran Bundle**:
   - `npm run typecheck`, `npm run test:run`, dan `npm run build` (memisahkan chunk `three` via Vite `manualChunks` agar loading tetap cepat dan peringatan chunk size hilang).
3. **Uji Offline & Performa Desktop Windows**:
   - Build `TrainingBike-1.1.0-Portable-x64.exe` & `Setup-x64.exe`, uji koneksi **ThinkRider X5** & **A-tech HRM** pada rute **RS Hasan Sadikin → Lembang** di mode **3D World**, tes pergantian 4 kamera, tes transisi *out-of-saddle* saat tanjakan > 7%, serta tes **PiP Mini-Map** dalam kondisi online maupun offline.
