# Rencana Integrasi Aset 3D Modular GLB (`openMap`) ke `TrainingBike`

> **Sumber Aset**: `C:\Users\zoelt\my_project\openMap\`  
> **Target Branch**: `feature/character-and-bike-garage`  
> **Total Ukuran Aset Modular**: **~3.55 MB** (11 file `.glb` terkompresi Draco + `~760 KB` decoder Draco lokal) → **100% Offline-Ready** (Web PWA, Electron Windows, Android Capacitor)

---

## 1. Hasil Inspeksi Aset di `C:\Users\zoelt\my_project\openMap\`

Seluruh file `.glb` telah diperiksa struktur JSON, hierarki node, skeleton (*bones*), animasi, bounding box, dan ekstensinya. Kabar sangat baiknya: **sistem koordinat aset ini 100% identik dengan `TrainingBike`** (`+Z` depan, `+Y` atas, `+X` kiri rider, `1 unit = 1 meter`, tinggi ban `0.34m` menyentuh `y = 0`) dan **sudah ter-modularisasi dengan shared `Bike_Rig` skeleton**!

### 1.1 Inventaris File Modular (`exports_modular/` — Siap Pakai)

| File `.glb` | Ukuran | Triangles | Rig / Bones | Animasi & Detail Utama |
|---|---:|---:|---|---|
| `cyclist_character.glb` | 3.05 MB | 22,420 | `Cyclist_Rig` (31 joints) | 13 mesh terpisah (wajah PBR 1K albedo/normal/roughness, mata realistis, rambut, helm shell+straps, kacamata, jersey, bib, sarung tangan, lengan/kaki, kaus kaki, sepatu BOA). Animasi `Cyclist_Pedal_Seated_360` (`1.233s`, 8 channel kaki/IK aktif). |
| `shared_bike_mechanicals.glb` | 89 KB | 17,896 | `Bike_Rig` (8 joints) | `Bike_Crankset`, `Bike_Drivetrain_Chain` (termasuk RD & rantai), `Bike_Pedal_L/R`, `Bike_Bottle_Cage`, `Bike_Front_Caliper`, `Bike_Saddle_Shared`, `Wheel_Shared_Front/Rear` (ban, hub, rotor, kaset) + **7 Socket presisi** (`Axle_Front/Rear`, `BB`, `Bottle_DT`, `Hood_L/R`, `Saddle`). Animasi `Bike_Pedal_Spin_360` (`1.233s`, menggerakkan `Crank`, `Pedal.L/R`, `Wheel_Front/Rear`). |
| `frameset_polygon_helios.glb` | 56 KB | 4,816 | `Bike_Rig` (8 joints) | Frame, fork+cockpit, seatpost, decal band **`POLYGON`** |
| `frameset_cervelo_s5.glb` | 48 KB | 2,608 | `Bike_Rig` (8 joints) | Frame aero, bayonet fork & V-stem cockpit, decal band **`CERVÉLO`** |
| `frameset_colnago_y1rs.glb` | 49 KB | 2,924 | `Bike_Rig` (8 joints) | **Model baru: Colnago Y1Rs** (frame aero, fork+cockpit, decal band **`COLNAGO`**) |
| `wheelset_24mm_climbing.glb` | 45 KB | 4,192 | `Bike_Rig` (8 joints) | Rim karbon 24mm climbing + jari-jari + decal rim |
| `wheelset_35mm_allround.glb` | 46 KB | 4,192 | `Bike_Rig` (8 joints) | Rim karbon 35mm all-round + jari-jari + decal rim |
| `wheelset_50mm_aero.glb` | 46 KB | 4,192 | `Bike_Rig` (8 joints) | Rim karbon 50mm aero + jari-jari + decal rim |
| `wheelset_60mm_deep_sawtooth.glb` | 46 KB | 4,192 | `Bike_Rig` (8 joints) | Rim karbon 60mm deep sawtooth + decal rim |
| `wheelset_tt_80mm_disc.glb` | 45 KB | 3,936 | `Bike_Rig` (8 joints) | Depan 80mm deep + **belakang full carbon disc** |
| `wheelset_tt_trispoke_disc.glb` | 43 KB | 3,580 | `Bike_Rig` (8 joints) | **Model baru: Depan Tri-Spoke 3-palang karbon + belakang full disc** |

### 1.2 Aset Tekstur (`textures/`) & Referensi
- **Decal PNG siap swap**: `decal_frame_polygon.png`, `decal_frame_cervelo.png`, `decal_frame_colnago.png`, `decal_rim_entity.png`, `decal_rim_zipp.png`.
- **Tekstur Karakter**: `jersey_chevron_cyan.png`, `jersey_uv_template.png`, `face_albedo_1k.png`, `face_normal_1k.png`, `face_roughness_1k.png`, `eye_iris_256.png` *(sudah tertanam di dalam `cyclist_character.glb`)*.
- **File Master (tidak perlu di-bundle ke aplikasi)**: `cyclist_polygon_roadbike.glb` (versi gabungan 3.2 MB) dan `cyclist_polygon_roadbike.blend` (tetap di `openMap/` sebagai file sumber Blender).

---

## 2. Arsitektur Integrasi ke `TrainingBike`

```mermaid
flowchart TD
    ASSETS["public/models/ (11 modular .glb)\npublic/draco/ (offline WASM decoder)\npublic/models/decals/ (brand PNG decals)"]
    LOADER["src/core/world3d/glbAssetLoader.ts\n(Singleton GLTFLoader + Offline DRACOLoader + Cache)"]
    BUILDER["src/core/world3d/glbCyclistRig3d.ts\n(Master Bike_Rig + Rebind Frameset/Wheelset\n+ Cyclist_Rig + Material/Decal/Avatar Customization)"]
    FALLBACK["src/core/world3d/cyclistRig3d.ts\n(Hybrid Orchestrator:\nGLB High-Detail vs Procedural Fallback/LOD Lite)"]
    CATALOG["src/core/garage/catalog.ts\n(+ Colnago Y1Rs & TT Tri-Spoke Disc\n+ mapping model -> GLB frameset/wheelset)"]
    GARAGE["GaragePreview3D.tsx & GaragePage.tsx"]
    WORLD["world3dEngine.ts + botPeloton3d.ts + remoteRiders3d.ts"]

    ASSETS --> LOADER
    CATALOG --> BUILDER
    LOADER --> BUILDER
    BUILDER --> FALLBACK
    FALLBACK --> GARAGE
    FALLBACK --> WORLD
```

---

## 3. Strategi Teknis Kunci (Agar 100% Mulus, Realistis & Offline)

### 3.1 Decoder Draco 100% Offline (`public/draco/`)
- Seluruh `.glb` dikompresi dengan **`KHR_draco_mesh_compression`**.
- Menyalin `draco_decoder.js`, `draco_decoder.wasm`, dan `draco_wasm_wrapper.js` dari `node_modules/three/examples/jsm/libs/draco/gltf/` ke `public/draco/`.
- Mengonfigurasi `dracoLoader.setDecoderPath('./draco/')` (relative path agar bekerja di Vite Web, Electron `file://`, maupun Android Capacitor tanpa butuh koneksi internet!).
- Memperbarui konfigurasi Workbox PWA di `vite.config.ts` (`maximumFileSizeToCacheInBytes: 6 * 1024 * 1024`) karena `cyclist_character.glb` berukuran `3.05 MB` (melebihi batas default 2 MB Workbox).

### 3.2 Perakitan Modular via Shared Skeleton Re-binding
- **`shared_bike_mechanicals.glb`** di-clone menggunakan `SkeletonUtils.clone()` sebagai **Master `Bike_Rig`** (memuat 8 bone: `Bike_Root`, `Frame`, `Crank`, `Pedal.L`, `Pedal.R`, `Steerer`, `Wheel_Front`, `Wheel_Rear`).
- **`frameset_*.glb`** dan **`wheelset_*.glb`** yang dipilih di Garage di-clone, lalu setiap `SkinnedMesh` di dalamnya di-**rebind langsung ke `masterSkeleton`** berdasarkan pencocokan nama bone (`mesh.bind(masterSkeleton, mesh.bindMatrix)`).
- Hasilnya: cukup **1 skeleton** per sepeda; penggantian frameset atau wheelset di Garage berlangsung **instan (< 10ms)** dari cache tanpa memuat ulang seluruh sepeda!

### 3.3 Sinkronisasi Animasi Realistis (Cadence RPM ≠ Kecepatan Roda!)
Di animasi pre-baked `Bike_Pedal_Spin_360` (`1.233s`), crank dan roda berputar bersamaan dalam 1 klip. Agar realistis saat **coasting di turunan** (kaki diam 0 RPM, roda tetap kencang 55 km/h) atau **menanjak gigi ringan** (RPM 95, speed 12 km/h):
1. **Pisahkan track `Wheel_Front` & `Wheel_Rear`** dari `AnimationClip` `Bike_Pedal_Spin_360` saat pertama kali di-load.
2. **Drive `Crank`, `Pedal.L/R`, dan `Cyclist_Pedal_Seated_360` dengan fase sudut crank yang sama**:
   - `crankPhase = (crankAngle / (2 * Math.PI)) * clipDuration` → evaluasi `bikeMixer.setTime(crankPhase)` dan `cyclistMixer.setTime(crankPhase)` bersamaan.
   - Kaki karakter 3D dan pedal **terkunci 100% sinkron pada setiap RPM** (dari 0 RPM sampai 130+ RPM).
3. **Drive tulang `Wheel_Front` dan `Wheel_Rear` langsung dari `speedKmh`**:
   - Putar rotasi lokal bone `Wheel_Front` & `Wheel_Rear` sesuai `wheelAngle += (speedMs / 0.34) * dtSec` → rim, jari-jari, decal rim, ban, rotor, dan kaset berputar sesuai kecepatan jalan sebenarnya!
4. **Efek Organik Tambahan**:
   - Tetap terapkan **Cornering Bank Angle** (miring natural di tikungan), **Standing Climb sway** (mengangkat `Pelvis`/torso halus & menggoyangkan `Bike_Root` ke kiri-kanan saat tanjakan curam / sprint), serta **micro-breathing** pada `Spine_Upper` & `Head`!

### 3.4 Pemetaan Katalog Garage (17 Model Sepeda & 13 Wheelset)

#### A. Tambahan Model Baru ke Katalog (`src/core/garage/catalog.ts`)
1. **Sepeda Baru**: **`Colnago Y1Rs`** (`colnago-y1rs`, kategori `road_aero`, `7.4 kg`, CdA `0.286`, Aero `97`, Climb `82`, decal `COLNAGO`) → total **17 model sepeda**.
2. **Wheelset Baru**: **`Tri-Spoke Aero + Rear Disc`** (`trispoke-disc`, profil `Tri-Spoke + Disc`, Δ Berat `+0.28 kg`, Δ CdA `-0.021`, Aero `100`, Climb `61`, kompatibel `tt_triathlon` & `road_aero`) → total **13 model wheelset**.

#### B. Pemetaan Model Garage → Aset GLB Modular
| Kategori / Model di Garage | Frameset GLB yang Dipakai | Wheelset GLB yang Dipakai | Catatan |
|---|---|---|---|
| **Polygon Helios A8X** / Strattos / All-Rounder lainnya | `frameset_polygon_helios.glb` (+ swap `Mat_Bike_Frame_Primary` & `Mat_Decal_Frame_Brand`) | Sesuai profil rim (`24mm`, `35mm`, `50mm`, `60mm_sawtooth`, `tt_80mm_disc`, `tt_trispoke_disc`) | 100% Blender GLB! |
| **Cervélo S5** / Canyon Aeroad / Trek Madone / TT (`Cervélo P5`, `Canyon Speedmax`) | `frameset_cervelo_s5.glb` (+ swap cat & decal merek; untuk TT bisa opsional tambah ekstensi aerobar di `Socket_Hood`) | `50mm`, `60mm_sawtooth`, `tt_80mm_disc`, `tt_trispoke_disc` | 100% Blender GLB! |
| **Colnago Y1Rs** / Pinarello Dogma F / Specialized Tarmac SL8 | `frameset_colnago_y1rs.glb` (+ swap cat & decal merek) | `24mm`, `35mm`, `50mm`, `60mm_sawtooth` | 100% Blender GLB! |
| **Gravel** (`Polygon Tambora`, `Crux`) & **MTB XC** (`Polygon Syncline`, `Scott Spark`) | **Opsi Hybrid**: Tetap pakai engine prosedural khusus Gravel/MTB *(punya ban knobby 29", suspension fork Kashima, flatbar lebar & frame bag)* **ATAU** upgrade ke GLB ketika file `.glb` Gravel/MTB sudah dibuat di Blender nanti | Sesuai mode sepeda | Tidak ada fitur yang hilang! |

### 3.5 Kustomisasi Karakter pada `cyclist_character.glb`
Semua opsi di Garage tetap bekerja penuh pada karakter Blender GLB melalui modifikasi material & *bone attachment*:
- **Warna Jersey & 6 Pola Jersey**: Terapkan `jersey_chevron_cyan.png` (asli) atau tekstur 6 pola jersey Garage (`pro_chevron`, `bandung_highland`, `polka_kom`, `aero_stripes`, `gradient_fade`, `classic_solid`) ke `Mat_Jersey_Torso` & `Mat_Jersey_Sleeves` (menyesuaikan UV `jersey_uv_template.png`).
- **Warna Helm, Sepatu, Kaus Kaki, Rambut, Kulit, Kacamata**:
  - `Mat_Helmet_Shell`, `Mat_Shoe_Upper`, `Mat_Socks_Main`, `Mat_Hair`, `Mat_Skin` + tint lembut `Mat_Face_Textured`, `Mat_Sunglasses_Lens` (+ toggle `Cyclist_Sunglasses.visible`).
- **Lengan Panjang & Celana Panjang (`long_tights`)**: Ubah material `Cyclist_Arms_Skin` → `Mat_Jersey_Sleeves` dan `Cyclist_Legs_Skin` → `Mat_BibShorts_Main` (mulus tanpa clipping!).
- **Aksesoris Kepala Spesifik (Attach ke Bone `Head`)**:
  - Untuk preset **`Hijab Sport Cyclist`**, **`Ponytail`**, **`Bun`**, **`Beard`**, **`MTB Visor`**, dan **`TT Teardrop`**: tempelkan mesh aksesoris ke bone `Head` di `Cyclist_Rig` (dan sembunyikan `Cyclist_Hair` jika `bald` / `sport_hijab`).
- **Proporsi Tubuh (`male_lean` / `male_power` / `female_lean` / `female_athletic`)**: Skala halus pada bone `Spine_Upper`, `Clavicle.L/R`, dan `Pelvis`!

### 3.6 Performa 60 FPS di Peloton 44 Rider (Strategi Hybrid LOD)
- **Player Bike & Studio Garage 360°**: Selalu menggunakan **Blender Modular GLB High-Detail** (`~44k tris` gabungan, PBR 1K wajah, Draco cached).
- **Bot & Online Peloton Riders**:
  - Kualitas `high` / `medium`: Rider terdekat (mis. 6–10 rider dalam radius `25m`) memakai clone **Blender Modular GLB** (dengan shared geometries & materials), sementara rider lebih jauh (`> 25m`) atau kualitas `low` memakai **rig prosedural LOD Lite** sehingga **44 rider sekaligus tetap mulus 60 FPS** dan RAM GPU tetap rendah!
- **Instant Render + Progressive Upgrade**: Saat WebGL baru terbuka, scene langsung tampil tanpa layar hitam kosong; begitu GLB selesai di-decode (~150–300ms dari disk lokal), rig otomatis terpasang mulus (dan preload dilakukan saat aplikasi mulai).

---

## 4. Tahapan Implementasi

| Fase | Ruang Lingkup | File yang Ditambah / Diubah | Estimasi |
|---|---|---|---|
| **Fase 1** | Salin aset modular `.glb` + decal PNG ke `public/models/` & Draco decoder ke `public/draco/`; update `vite.config.ts` (Workbox cache limit 6 MB) | `public/models/*.glb`, `public/models/decals/*.png`, `public/draco/*`, `vite.config.ts` | ~15 menit |
| **Fase 2** | Tambah **Colnago Y1Rs** & **Tri-Spoke + Disc** ke katalog Garage + mapping `glbFrameset` & `glbWheelset` (jaga stabilitas indeks wire v1 `packAppearance` dengan **append** di akhir array!) | `src/core/garage/catalog.ts`, `src/core/__tests__/garage.test.ts` | ~30 menit |
| **Fase 3** | Buat `glbAssetLoader.ts` (GLTFLoader + offline DRACOLoader + cache + clip wheel-track filter) & `glbCyclistRig3d.ts` (shared `Bike_Rig` rebind, sync cadence/speed, swap cat/decal/jersey/karakter, bone attachment hijab/ponytail, bank & standing sway, disposal bersih) | `src/core/world3d/glbAssetLoader.ts`, `src/core/world3d/glbCyclistRig3d.ts` | ~2–2.5 jam |
| **Fase 4** | Integrasikan ke `cyclistRig3d.ts`, `GaragePreview3D.tsx`, `world3dEngine.ts`, `botPeloton3d.ts`, & `remoteRiders3d.ts` (Hybrid GLB + LOD Lite untuk peloton 44 rider + preload di background) | `src/core/world3d/cyclistRig3d.ts`, `src/components/GaragePreview3D.tsx`, `src/core/world3d/world3dEngine.ts`, `src/core/world3d/botPeloton3d.ts`, `src/core/world3d/remoteRiders3d.ts` | ~1.5 jam |
| **Fase 5** | Uji menyeluruh: `typecheck`, Vitest (termasuk test kompatibilitas wire v1 + katalog 17 sepeda / 13 wheelset), `npm run build` (Web + PWA), `go test ./...`, dan uji live di Garage & 3D World | `src/core/__tests__/garage.test.ts`, verifikasi runtime | ~45 menit |

---

## 5. Keputusan Singkat Sebelum Eksekusi

Mohon konfirmasi 2 hal singkat sebelum saya mulai menyalin aset dan menerapkan kode:

1. **Tipe Sepeda Gravel & MTB XC** *(karena di `openMap` saat ini tersedia frameset Road/Aero: Polygon Helios, Cervélo S5, Colnago Y1Rs)*:
   - **Opsi A (Rekomendasi — Hybrid)**: Road / Aero / Climbing / TT memakai **model 3D Blender GLB** dari `openMap` (termasuk wheelset 24–80mm, Disc & Tri-Spoke!), sedangkan **Gravel & MTB XC** tetap memakai model 3D prosedural khusus Gravel/MTB (dengan suspension fork, ban knobby 29", dan flatbar) sampai nanti Anda punya file `.glb` Gravel/MTB.
   - **Opsi B (Full GLB Semua)**: Semua sepeda memakai base GLB dari `openMap` (meski Gravel/MTB jadi berbentuk road frame).
2. **Penggunaan GLB pada Bot / Rider Online di Peloton**:
   - **Rekomendasi**: **Hybrid LOD** — Player & Studio Garage selalu GLB full detail, plus bot/rider terdekat (< 25m) di kualitas Medium/High juga memakai GLB, sementara rider jauh (> 25m) tetap LOD ringan agar **44 rider tetap stabil 60 FPS**.

Silakan review rencana di [openmap_3d_glb_integration_plan.md](file:///c:/Users/zoelt/my_project/TrainingBike/docs/openmap_3d_glb_integration_plan.md) dan kabari jika siap saya eksekusi!
