# Rencana Implementasi: Sistem Karakter (Avatar), Merek Sepeda & Wheelset, serta Upgrade High-Detail 3D (Garage)

> **Branch**: `feature/character-and-bike-garage` (dari `master @ 99b674d`)  
> **Target Platform**: Web PWA, Desktop Windows (Electron), Android (Capacitor)  
> **Kompatibilitas**: 100% Offline-First + Cloud Sync PostgreSQL + Live Online Multiplayer Peloton (hingga 44 rider simultan)

---

## 1. Ringkasan Tujuan & Prinsip Arsitektur

Saat ini di `TrainingBike` ([cyclistRig3d.ts](file:///c:/Users/zoelt/my_project/TrainingBike/src/core/world3d/cyclistRig3d.ts)), seluruh pesepeda—baik pemain, AI bot offline, maupun rider online—masih memakai **1 model tubuh tunggal** dan **1 model sepeda road bike generik** (dengan RD yang hanya berupa 1 kotak kecil `BoxGeometry` gelap, frame pipa lurus, tanpa merek, dan gerakan yang masih terasa kaku).

Rencana pembaruan ini mencakup **4 pilar utama**:
1. **Katalog Merek Sepeda & Merek Wheelset Ber-spesifikasi Nyata**: 16 model sepeda dari merek populer dunia & Indonesia (*Polygon, Specialized, Pinarello, Cervélo, Canyon, Trek, Giant, Scott*) + 12 model wheelset bermerek (*Zipp, ENVE, Roval, DT Swiss, Shimano Dura-Ace, Lightweight, Entity*) — lengkap dengan spesifikasi **Berat (kg)**, **Rating Aero (★ & CdA)**, **Rating Climb (★)**, dan **Rolling Resistance (Crr)** serta **decal logo 3D** di frame & rim roda!
2. **Upgrade High-Detail 3D Sepeda, Drivetrain (RD/FD/Rantai) & Visual Organik (Tidak Kaku)**:
   - **Rear Derailleur (RD) multi-komponen** yang jelas terlihat (bodi dual-tone metallic, pulley cage, **upper & lower pulley bergigi yang ikut berputar**, rute rantai S-curve melewati pulley, plus **Front Derailleur**, **4-arm crankset**, **12-speed cassette bertingkat**, **ventilasi rotor rem**, **saddle rails**, dan **bike computer**).
   - **Rangka sepeda sculpted / melengkung** (bukan pipa lurus kaku) dengan tekstur karbon 3K, clearcoat PBR, dan decal merek yang tajam.
   - **Gerakan organik anti-kaku**: sepeda **miring natural saat menikung (*cornering bank angle*)**, *ankling* pergelangan kaki saat mengayuh, ayunan bahu & napas halus, elastisitas siku, serta ponytail dinamis.
3. **Kustomisasi Karakter (Avatar) 3D Inklusif**: 6 preset siap pakai (*Pro Climber, Pro Sprinter, Endurance Wanita + Ponytail, Hijab Sport Cyclist + Long Sleeve/Tights, Trail Explorer, TT Specialist*) + kustomisasi lengkap siluet tubuh, warna kulit, gaya rambut/hijab, helm, kacamata, dan 6 pola jersey procedural.
4. **Halaman Garage + Studio 3D 360° Interaktif + Sinkronisasi Offline/Online**: Showroom 3D dengan zoom/orbit 360° (termasuk sudut **Close-Up Drivetrain/RD**!), tersimpan 100% offline di Dexie, tersinkron ke PostgreSQL (`prefs_json`), dan tampil langsung ke semua pesepeda di room Online Peloton.

### Prinsip Teknis Wajib
- **100% Procedural High-Detail Three.js** (tanpa download `.glb` eksternal puluhan MB): instan, 100% offline, tetap tajam dengan tekstur procedural 512–1024px (decal merek, tenunan karbon 3K, kain jersey, rantai berjalan).
- **Multi-Level Detail (LOD) & Shared Cache**: Sepeda pemain & Studio Garage selalu **LOD Full Detail** (RD berputar, mata rantai beranimasi, decal tajam, cornering bank); rider remote > 35m otomatis memakai **LOD Lite** agar 44 rider peloton tetap stabil 60 FPS & hemat VRAM.
- **100% Backward Compatible**: Profil lama otomatis terpetakan ke default `Polygon Helios A8X` / `Road All-Rounder` tanpa merusak database lokal maupun server PostgreSQL.

---

## 2. Arsitektur Modular Baru

Memecah `cyclistRig3d.ts` (1.026 baris) menjadi modul-modul spesialis agar detail mekanis mudah dirawat:

```mermaid
flowchart TD
    CAT["src/core/garage/catalog.ts\n(16 Model Sepeda Bermerek, 12 Wheelset Bermerek,\n6 Preset Karakter, Rating Aero/Climb/Berat & Fisika)"]
    TEX["src/core/world3d/bikeTextures3d.ts\n(LRU Cache: Decal Downtube, Rim Wheelset Berputar,\nCarbon 3K Weave, Chain Link, 6 Pola Jersey + Bump)"]
    BIKE["src/core/world3d/bikeBuilder3d.ts\n(Sculpted Frame 6 Tipe + Multi-Part RD & Pulley Berputar\n+ FD + 4-Arm Crank + 12sp Cassette + Animated Chain)"]
    CHAR["src/core/world3d/characterBuilder3d.ts\n(Anatomi Tubuh, Rambut/Ponytail/Hijab, 5 Helm, Kacamata)"]
    KIN["src/core/world3d/kinematics.ts\n(2-Bone Leg IK + Ankling + Postur TT/MTB/Road + Cornering Bank)"]
    RIG["src/core/world3d/cyclistRig3d.ts\n(Orkestrator Rig + LOD High/Lite + Animasi Organik)"]
    GARAGE["src/components/GaragePreview3D.tsx\n& src/pages/GaragePage.tsx"]
    WORLD["world3dEngine.ts + botPeloton3d.ts + remoteRiders3d.ts"]
    SYNC["syncEngine.ts + realtimeClient.ts + Go Server WS/DB"]

    CAT --> BIKE
    CAT --> CHAR
    CAT --> GARAGE
    TEX --> BIKE
    TEX --> CHAR
    BIKE --> RIG
    CHAR --> RIG
    KIN --> RIG
    RIG --> GARAGE
    RIG --> WORLD
    CAT --> SYNC
    SYNC --> WORLD
```

---

## 3. Katalog Merek Sepeda & Spesifikasi Nyata (16 Model / 6 Tipe)

Setiap sepeda memiliki **Merek**, **Nama Model**, **Kategori Tipe**, **Berat Base (kg)**, **CdA**, **Crr**, **Rating Aero (0–100 / ★)**, **Rating Climb (0–100 / ★)**, **Skema Warna Bawaan Pabrikan (bisa di-custom)**, serta **Decal Logo Merek di Downtube 3D**:

### 3.1 Road All-Rounder (`road_allround` — Draft Peloton 100%)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `polygon-helios-a8x` | **Polygon Helios A8X** *(ID)* | **7.5 kg** | `0.308` | `0.0040` | ★★★★☆ `86` | ★★★★☆ `84` | Frame aero-allround tegas, *dropped seatstays*, decal `POLYGON` |
| `specialized-tarmac-sl8` | **Specialized S-Works Tarmac SL8** | **6.8 kg** | `0.300` | `0.0039` | ★★★★★ `92` | ★★★★★ `94` | Headtube *Speed Sniffer* ramping, seatpost tipis, decal `S-WORKS` |
| `pinarello-dogma-f` | **Pinarello Dogma F** | **6.9 kg** | `0.303` | `0.0039` | ★★★★☆ `90` | ★★★★★ `92` | **Fork & seatstay melengkung *Onda*** ikonik, decal `PINARELLO` |
| `giant-tcr-sl` | **Giant TCR Advanced SL** | **6.7 kg** | `0.312` | `0.0040` | ★★★★☆ `82` | ★★★★★ `95` | *Compact sloping top-tube* & integrated seatpost, decal `GIANT` |

### 3.2 Aero Road Bike (`road_aero` — Draft Peloton 100%, Postur Low Aero)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `cervelo-s5` | **Cervélo S5** | **7.5 kg** | `0.285` | `0.0038` | ★★★★★ `98` | ★★★☆☆ `78` | **Bayonet fork + V-stem aero** & cutout ban belakang, decal `CERVÉLO` |
| `canyon-aeroad-cfr` | **Canyon Aeroad CFR** | **7.3 kg** | `0.288` | `0.0038` | ★★★★★ `96` | ★★★★☆ `83` | Tube pipih tajam horizontal top-tube, decal `CANYON` |
| `trek-madone-g8` | **Trek Madone SLR Gen 8** | **7.2 kg** | `0.290` | `0.0038` | ★★★★★ `95` | ★★★★☆ `85` | **IsoFlow seat-tube cutout** & downtube lebar, decal `TREK` |

### 3.3 Ultralight Climbing Bike (`road_climbing` — Draft Peloton 100%, Raja Tanjakan)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `specialized-aethos` | **Specialized S-Works Aethos** | **6.1 kg** | `0.326` | `0.0040` | ★★★☆☆ `74` | ★★★★★ `100` | Tube bulat klasik super tipis minimalis, 1 bidon, decal `S-WORKS` |
| `canyon-ultimate-cfr` | **Canyon Ultimate CFR** | **6.4 kg** | `0.316` | `0.0040` | ★★★★☆ `82` | ★★★★★ `97` | Siluet climber bersih & proporsional, decal `CANYON` |
| `polygon-strattos-s8d` | **Polygon Strattos S8D** *(ID)* | **7.9 kg** | `0.322` | `0.0041` | ★★★☆☆ `76` | ★★★★☆ `80` | Endurance-climber klasik Indonesia, decal `POLYGON` |

### 3.4 Time Trial / Triathlon (`tt_triathlon` — **No Draft 0%** Fair-Play, Postur TT Aero Tuck)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `cervelo-p5` | **Cervélo P5** | **8.4 kg** | `0.238` | `0.0037` | ★★★★★ `100` | ★★☆☆☆ `62` | Basebar datar + **dual aerobar extensions & elbow pads** + bento box, decal `CERVÉLO` |
| `canyon-speedmax-cfr` | **Canyon Speedmax CFR** | **8.5 kg** | `0.240` | `0.0037` | ★★★★★ `99` | ★★☆☆☆ `60` | Frame airfoil super-tebal + hidrasi kokpit terintegrasi, decal `CANYON` |

### 3.5 Gravel Adventure (`gravel` — Draft Peloton 100%, Postur Endurance)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `polygon-tambora-g8x` | **Polygon Tambora G8X** *(ID)* | **8.9 kg** | `0.348` | `0.0050` | ★★★☆☆ `68` | ★★★★☆ `76` | Flared dropbar, ban 42mm, **top-tube bag & frame bag**, decal `POLYGON` |
| `specialized-crux-pro` | **Specialized Crux Pro** | **7.8 kg** | `0.342` | `0.0049` | ★★★☆☆ `72` | ★★★★☆ `84` | Gravel race ultralight, wheelbase panjang, decal `SPECIALIZED` |

### 3.6 MTB Cross-Country (`mtb_xc` — Draft 85%, Postur Tegak Flatbar Lebar)
| ID Model | Merek & Model | Berat Base | CdA (m²) | Crr | Aero | Climb | Ciri Visual 3D Khas |
|---|---|---:|---:|---:|---|---|---|
| `polygon-syncline-c5` | **Polygon Syncline C5** *(ID)* | **10.8 kg** | `0.398` | `0.0066` | ★★☆☆☆ `48` | ★★★☆☆ `66` | **Flatbar lebar**, **suspension fork depan** (stanchion gold/black), ban 29×2.2", kaset 1×12 besar |
| `scott-spark-rc` | **Scott Spark RC World Cup** | **10.1 kg** | `0.392` | `0.0064` | ★★☆☆☆ `52` | ★★★☆☆ `72` | Frame XC sloping agresif + suspension fork race + 1×12 drivetrain, decal `SCOTT` |

---

## 4. Katalog Merek Wheelset & Spesifikasi Nyata (12 Model)

Setiap wheelset memiliki **decal merek radial pada dinding rim karbon 3D** yang ikut berputar nyata mengikuti kecepatan sepeda, lengkap dengan pengaruh langsung ke berat total, aerodinamika (`ΔCdA`), dan rolling resistance (`ΔCrr`):

| ID Wheelset | Merek & Model | Profil Rim | Δ Berat | Δ CdA | Δ Crr | Aero | Climb | Kompatibel | Visual 3D Khas |
|---|---|---|---:|---:|---:|---|---|---|---|
| `lightweight-meilenstein` | **Lightweight Meilenstein Evo** | 24mm | **`-0.42 kg`** | `+0.004` | `0.0000` | ★★★☆☆ `74` | ★★★★★ `100` | Road / Aero / Climb | Jari-jari karbon pipih lebar khas, tulisan `LIGHTWEIGHT` putih |
| `shimano-da-c36` | **Shimano Dura-Ace C36** | 36mm | **`-0.25 kg`** | `-0.002` | `0.0000` | ★★★★☆ `82` | ★★★★★ `95` | Road / Aero / Climb | Rim karbon gloss bersih, decal `DURA-ACE` silver |
| `entity-wr3-38` | **Entity WR3 Carbon 38** *(ID)* | 38mm | **`-0.10 kg`** | `0.000` | `0.0000` | ★★★☆☆ `78` | ★★★★☆ `86` | Road / Aero / Climb | Rim matte + decal `ENTITY` minimalis |
| `roval-rapide-clx2` | **Roval Rapide CLX II** | 51/60mm | `0.00 kg` | **`-0.011`** | `-0.0001` | ★★★★★ `94` | ★★★★☆ `86` | Road / Aero / Climb | Depan 51mm + belakang 60mm, decal `ROVAL` putih tegas |
| `enve-ses-45` | **ENVE SES 4.5** | 50/56mm | **`-0.05 kg`** | **`-0.010`** | `-0.0001` | ★★★★★ `93` | ★★★★☆ `88` | Road / Aero / Climb | Decal bold `ENVE` kontras tinggi |
| `dtswiss-arc-1100-50` | **DT Swiss ARC 1100 Dicut 50** | 50mm | `+0.02 kg` | **`-0.010`** | `0.0000` | ★★★★★ `92` | ★★★★☆ `85` | Road / Aero / Climb | Hub perak machined + decal `DT SWISS` |
| `zipp-454-nsw` | **Zipp 454 NSW** | 58mm *Sawtooth* | **`-0.08 kg`** | **`-0.013`** | `-0.0001` | ★★★★★ `96` | ★★★★☆ `88` | Road / Aero / Climb / TT | **Profil rim bergelombang *Sawtooth*** + decal `ZIPP` |
| `zipp-858-super9` | **Zipp 858 NSW + Super-9 Disc** | 85mm + **Disc** | `+0.32 kg` | **`-0.020`** | `-0.0002` | ★★★★★ `100` | ★★☆☆☆ `62` | TT / Aero | **Roda belakang full carbon lenticular disc** + depan 85mm |
| `dtswiss-arc-disc` | **DT Swiss ARC 1100 Disc** | 80mm + **Disc** | `+0.35 kg` | **`-0.019`** | `-0.0002` | ★★★★★ `99` | ★★☆☆☆ `60` | TT / Aero | Full rear disc karbon + decal `DT SWISS` |
| `zipp-303-xplr` | **Zipp 303 XPLR SW** | 42mm Gravel | **`-0.12 kg`** | `-0.004` | **`-0.0003`** | ★★★☆☆ `74` | ★★★★☆ `82` | Gravel | Ban 42mm **dinding cokelat *tanwall*** + rim lebar |
| `entity-xcd-29` | **Entity XCD 29 Carbon** *(ID)* | 29×2.2" MTB | `0.00 kg` | `0.000` | `0.0000` | ★★☆☆☆ `50` | ★★★☆☆ `70` | MTB XC | Ban MTB 29" berprofil knobby + rotor besar 180mm |
| `dtswiss-xrc-1200` | **DT Swiss XRC 1200 Spline 29** | 29×2.2" XC | **`-0.28 kg`** | `-0.002` | **`-0.0004`** | ★★☆☆☆ `54` | ★★★★☆ `80` | MTB XC | Wheelset XC ultralight + decal `DT SWISS` |

### 4.1 Formula Gabungan Fisika Sepeda + Wheelset
Saat `autoApplyPhysics = true`:
- `totalBikeWeightKg = clamp(bike.weightKg + wheelset.deltaWeightKg, 5.5, 16.0)`
- `effectiveCda = clamp(bike.cda + wheelset.deltaCda, 0.215, 0.440)`
- `effectiveCrr = clamp(bike.crr + wheelset.deltaCrr, 0.0032, 0.0090)`
- `effectiveWheelCircumferenceMm`: `2105` (Road/Aero/Climb/TT), `2200` (Gravel 42c), `2310` (MTB 29×2.2").
- **Aturan Fair-Play TT Bike**: Sepeda kategori `tt_triathlon` otomatis memakai `draftMultiplier = 0.0` di [aerodynamics.ts](file:///c:/Users/zoelt/my_project/TrainingBike/src/core/aerodynamics.ts) (HUD menampilkan **`TT AERO · NO DRAFT`**), sementara Road/Aero/Climb/Gravel = `1.0` dan MTB = `0.85`.

---

## 5. Upgrade High-Detail 3D Sepeda, Rear Derailleur (RD) & Visual Anti-Kaku

Perbaikan ini secara langsung menjawab masukan bahwa **RD kurang terlihat** dan **visual sepeda/rider masih terasa kaku**:

### 5.1 Drivetrain & Rear Derailleur (RD) Mekanis Multi-Komponen (Jelas & Hidup!)
Mengganti kotak hitam tunggal (`BoxGeometry`) menjadi rakitan drivetrain autentik pada sisi kanan (`-X`):
1. **Rear Derailleur (RD) 6-Bagian (Gaya Shimano Dura-Ace Di2 / SRAM Red AXS)**:
   - **Derailleur Hanger & B-Knuckle**: Baut pivot silver terpasang rapi di dropout hub belakang.
   - **Parallelogram Linkage Body**: Bodi miring 3D dengan material **metallic titanium-gunmetal + garis aksen silver/chrome** (agar terlihat tajam dan kontras, tidak hilang ditelan bayangan gelap!).
   - **Clutch / P-Knuckle Housing**: Silinder pivot bawah.
   - **Dual-Plate Pulley Cage (Arm)**: Lengan luar & dalam memanjang ke bawah (`y = 0.205..0.295m`) membentuk siluet RD balap yang langsung dikenali dari kamera `Side`, `Low`, `Chase`, `Drone`, maupun `Garage`.
   - **Upper Guide Pulley (12T) & Lower Oversized Tension Pulley (16T OSPW)**: Roda bergerigi dengan ring luar + baut bearing aksen warna (gold/merah/titanium) yang **IKUT BERPUTAR REAL-TIME** sinkron dengan `crankAngle`!
2. **Animated Roller Chain dengan Rute S-Curve Asli**:
   - Rantai tidak lagi sekadar 2 garis lurus; rantai melingkari:
     `Top Chainring → Top Cassette → melingkar ke belakang Cassette → masuk ke Upper Guide Pulley RD → membentuk S-curve ke Lower Tension Pulley RD → kembali ke Bottom Chainring`!
   - Menggunakan tekstur mata rantai silver-metallic (`CanvasTexture`) dengan **`uv.offset` berjalan mulus mengikuti kecepatan putaran crank**!
3. **Front Derailleur (FD)**: Braze-on mount di seat-tube + cage pelat krom tipis tepat di atas chainring + bodi aktuator elektronik kecil.
4. **Sculpted 4-Arm Crankset & Hollow Chainrings**:
   - Lengan crank melengkung pipih (profil airfoil), 4-arm spider asimetris gaya Dura-Ace/Ultegra/SRAM, outer ring 52T & inner ring 36T dengan tekstur potongan *cutout* & gigi, baut chainring silver, dan **pedal clipless SPD-SL** yang tetap mendatar di bawah sol sepatu!
5. **12-Speed Sculpted Cassette**: 7 piringan bertingkat (road 11-30T, gravel 10-44T, MTB 10-52T jumbo!) dengan warna kontras steel-silver + dark aluminum spider carrier.

### 5.2 Detail Rangka & Komponen Tambahan
- **Hydroformed / Curved Frame Geometry**: Menggunakan `TubeGeometry` sepanjang `CatmullRomCurve3` untuk fork melengkung (terutama Pinarello Onda & MTB suspension fork), *dropped seatstays* rapi, junction smooth di bottom bracket & headtube (tanpa sambungan pipa patah), serta **cutout IsoFlow / V-stem** khusus model aero!
- **Saddle Rails & Clamp**: Rel titanium/karbon terlihat rapi menghubungkan seatpost clamp ke bawah sadel.
- **Ventilated Disc Rotors & Calipers**: Tekstur lubang ventilasi rotor + carrier hitam *Ice-Tech*, kaliper rem cakram detail di fork & chainstay kiri.
- **Out-Front Bike Computer**: Unit GPS sepeda kecil (gaya Garmin/Wahoo) di depan stem dengan layar menyala halus!
- **Decal Merek 3D Tajam**:
  - Nama merek sepeda (`POLYGON`, `S-WORKS`, `PINARELLO`, `CANYON`, `CERVÉLO`, `TREK`, `GIANT`, `SCOTT`) tercetak tajam di sisi kiri & kanan downtube.
  - Nama merek wheelset (`ZIPP`, `ENVE`, `ROVAL`, `DT SWISS`, `DURA-ACE`, `ENTITY`, `LIGHTWEIGHT`) tercetak radial di dinding rim karbon yang **berputar mulus** bersama roda.
- **Tekstur Karbon 3K & Clearcoat PBR**: Pola anyaman karbon halus + `roughnessMap` & `clearcoat: 0.82` sehingga lekukan frame memantulkan cahaya matahari pagi/senja dengan jauh lebih realistis.

### 5.3 Menghilangkan Kesan "Kaku" pada Rider & Sepeda (Animasi Organik)
1. **Cornering Bank Angle (Miring Natural Saat Menikung!)**:
   - Di [world3dEngine.ts](file:///c:/Users/zoelt/my_project/TrainingBike/src/core/world3d/world3dEngine.ts), hitung kelengkungan jalan lokal $\kappa$ dari tangent `frame(d - 5m)` dan `frame(d + 5m)`.
   - Hitung sudut kemiringan fisik: $\phi = \text{clamp}(\arctan(v^2 \cdot \kappa / g), -16^\circ, +16^\circ)$ lalu haluskan dengan *exponential damping*. Sepeda dan rider benar-benar miring ke dalam tikungan seperti pembalap sungguhan!
2. **Ankle Articulation (*Ankling*)**:
   - Sudut sepatu mengikuti fase kayuhan fisiologis (tumit sedikit turun di puncak kayuhan, *toe-dip* natural saat melewati jam 3–6), bukan datar kaku.
3. **Micro-Breathing, Shoulder Roll & Head Tracking**:
   - Napas dada/bahu halus berdasarkan intensitas watt (`powerW / ftp`), *counter-roll* bahu mengikuti kayuhan, siku sedikit fleksibel saat berdiri (*standing climb*), dan kepala sedikit menoleh mengikuti arah tikungan di depan!
4. **Tekstur Kain Jersey & Bib Shorts (Bump Map + Natural Shading)**:
   - Menambahkan micro-knit bump map + gradasi lipatan kain halus di punggung & paha sehingga karakter tidak tampak seperti plastik rata.

---

## 6. Desain Sistem Karakter (Rider Avatar)

### 6.1 6 Preset Karakter Cepat (1-Klik + Bisa Diubah Bebas)
| ID Preset | Nama | Siluet Tubuh | Kepala / Rambut | Helm & Kacamata | Pakaian Default |
|---|---|---|---|---|---|
| `pro_climber` | **Pro Climber** | `male_lean` | Short fade | Aero Vented + Shield Mirror | Short Sleeve + Bib Shorts |
| `pro_sprinter` | **Pro Sprinter** | `male_power` | Buzz + stubble | Aero Closed + Shield Mirror | Short Sleeve + Bib Shorts |
| `endurance_woman` | **Endurance Rider (W)** | `female_athletic` | **Ponytail dinamis** | Aero Vented + Sport Clear | Short Sleeve + Bib Shorts |
| `hijab_cyclist` | **Hijab Sport Cyclist** | `female_lean` | **Sport Hijab** rapi di bawah helm | Aero Vented + Shield Mirror | **Long Sleeve + Full Tights** |
| `trail_explorer` | **Trail / Gravel Explorer** | `male_athletic` | Medium wave + beard | **MTB Visor Helmet** + Sport Clear | Relaxed Jersey + Full Gloves |
| `tt_specialist` | **Aero TT Specialist** | `male_lean` | Short fade | **TT Teardrop + Full Visor** | Aero Skinsuit + Tall Aero Socks |

### 6.2 Kustomisasi Karakter (`RiderAvatarConfig`)
- **Siluet Tubuh**: `male_lean`, `male_athletic`, `male_power`, `female_lean`, `female_athletic`.
- **Warna Kulit**: 6 palet natural realistis (termasuk nuansa kulit Asia Tenggara / Indonesia).
- **Rambut / Hijab**: `short_fade`, `buzz`, `medium_wave`, `ponytail` (berayun mengikuti cadence & kecepatan), `bun`, `sport_hijab` (pilihan warna hijab bebas), `bald` + opsi kumis/jenggot (`none`, `stubble`, `beard`).
- **Helm (5 Model)**: `aero_vented`, `aero_closed`, `tt_teardrop`, `mtb_visor`, `urban_shell` + pilihan warna.
- **Kacamata (4 Model)**: `shield_mirror`, `sport_clear`, `classic_dark`, `none`.
- **Pola Jersey (6 Pola Procedural 512×512 + Fabric Bump)**:
  - `pro_chevron`, `bandung_highland` (kontur elevasi Lembang), `polka_kom`, `aero_stripes`, `gradient_fade`, `classic_solid`.
- **Model Pakaian**: `short_bib` (lengan pendek + bib pendek) atau `long_tights` (lengan panjang + celana panjang penuh).
- **Sepatu & Kaus Kaki**: Pilihan warna sepatu + tinggi kaus kaki (`low`, `mid`, `aero_tall`).

---

## 7. Desain UI/UX: Halaman Garage & Studio 3D 360°

### 7.1 Navigasi
- Tab khusus **`Garage`** di sidebar utama ([Layout.tsx](file:///c:/Users/zoelt/my_project/TrainingBike/src/components/Layout.tsx)) + shortcut cepat dari [ProfilePage.tsx](file:///c:/Users/zoelt/my_project/TrainingBike/src/pages/ProfilePage.tsx).
- Saat sesi gowes aktif (`rideStatus !== 'idle'`), Garage tampil dalam mode preview terkunci agar spesifikasi fisika tidak berubah di tengah segmen KOM.

### 7.2 Studio 3D Showroom (`src/components/GaragePreview3D.tsx`)
- Kanvas Three.js 3D interaktif menggunakan rig yang **100% sama** dengan di lintasan (*WYSIWYG*, selalu LOD Full Detail).
- **Orbit & Zoom Interaktif**: Drag putar 360° + scroll zoom in/out.
- **Tombol Sudut Kamera Cepat**:
  - `Samping Kanan (Drivetrain)` — menampilkan penuh frame, decal merek, 4-arm crank, rantai, kaset & **Rear Derailleur**!
  - `Zoom RD & Drivetrain` — **close-up detail RD, pulley berputar, rantai & kaset**!
  - `3/4 Belakang` — sudut pandang saat bersepeda.
  - `Depan` — sudut helm, kacamata, hijab/rambut & kokpit/aerobar.
- **Kontrol Animasi Preview**: `Kayuh (85 RPM)` | `Standing Climb` | `Diam`.
- **Panel Perbandingan Spesifikasi Live**:
  - Kartu badge **Merek Sepeda + Merek Wheelset** aktif.
  - 3 bar rating utama (**Aero ★**, **Climb ★**, **Berat Total kg**) + nilai eksak `CdA`, `Crr`, dan estimasi kecepatan nyata di *Datar 0%* & *Tanjakan Lembang 7%* sesuai FTP & berat rider saat ini!

### 7.3 Panel Kustomisasi (`src/pages/GaragePage.tsx`)
Terdiri dari **3 Sub-Tab Bersih**:
1. **Karakter**: 6 preset + seluruh opsi anatomi, rambut/hijab, helm, kacamata, pola jersey & warna.
2. **Sepeda**: Filter kategori (`Semua`, `All-Round`, `Aero`, `Climbing`, `TT`, `Gravel`, `MTB`) → kartu 16 model sepeda bermerek lengkap dengan badge merek, berat, bintang **Aero ★** & **Climb ★**, serta pemilih warna cat kustom (atau *Warna Pabrikan*).
3. **Wheelset**: Kartu wheelset yang kompatibel dengan sepeda aktif (merek, profil mm, Δ berat, **Aero ★**, **Climb ★**) + toggle **`Auto-Sync Fisika Sepeda`**.

---

## 8. Persistensi Offline, Cloud Sync PostgreSQL & Multiplayer WebSocket

### 8.1 Data Model (`src/types/cycling.ts`)
Menambahkan properti opsional pada `RiderProfile`:
```ts
export interface BikeSetupConfig {
  bikeModelId: string;        // e.g. 'polygon-helios-a8x', 'specialized-tarmac-sl8'
  bikeType: BikeTypeId;       // derived from catalog
  wheelsetId: string;         // e.g. 'roval-rapide-clx2', 'zipp-454-nsw'
  frameColor: string;
  accentColor: string;
  useFactoryPaint: boolean;
  autoApplyPhysics: boolean;
}
// RiderProfile:
avatar?: RiderAvatarConfig;
bikeSetup?: BikeSetupConfig;
```
Field lama `jerseyColor` & `bikeColor` tetap ikut disinkronkan agar komponen lama tetap 100% kompatibel.

### 8.2 Cloud Sync PostgreSQL (`rider_profiles.prefs_json`)
- Memanfaatkan kolom JSONB `prefs_json` yang sudah ada di tabel `rider_profiles` ([001_init_auth_profiles.sql](file:///c:/Users/zoelt/my_project/TrainingBike/server/internal/db/migrations/001_init_auth_profiles.sql)) — **zero breaking DB migration**!
- [syncEngine.ts](file:///c:/Users/zoelt/my_project/TrainingBike/src/core/online/syncEngine.ts) mem-push dan mem-pull `avatar` + `bikeSetup` di dalam `prefsJson`, dengan validasi ukuran aman (< 4 KB) di Go server.

### 8.3 WebSocket Multiplayer & Variasi Bot Peloton
- Menambahkan field compact `app` (`AppearanceCompact`, ~65 bytes) di `ClientMsg` (`join`), `RiderSnapshot`, dan `BotSnapshot` ([protocol.go](file:///c:/Users/zoelt/my_project/TrainingBike/server/internal/realtime/protocol.go)):
  - Memuat kode pendek: `body`, `skin`, `hair`, `hairCol`, `helmet`, `pattern`, `coverage`, `bikeModel`, `wheelset`.
- **Variasi Bot Offline & Online** ([botPeloton3d.ts](file:///c:/Users/zoelt/my_project/TrainingBike/src/core/world3d/botPeloton3d.ts) & [manager.go](file:///c:/Users/zoelt/my_project/TrainingBike/server/internal/peloton/manager.go)):
  - Bot wanita (*Rina K., Nadia L., Sari W., Tari M.*) tampil dengan karakter wanita (ponytail & sport hijab) dan berbagai merek sepeda/wheelset.
  - Bot pria & RoboPacer menunggangi merek & tipe sesuai medan (misal Pacer 2.5 di *RSHS→Lembang* memakai *S-Works Aethos / Polygon Helios* dengan wheelset climb; Pacer 3.5–4.0 memakai *Cervélo S5 / Canyon Aeroad* dengan *Zipp 454 / Roval Rapide*!).

---

## 9. Tahapan Implementasi & Estimasi

| Fase | Ruang Lingkup | File Utama | Estimasi |
|---|---|---|---|
| **Fase 1** | Katalog 16 Merek Sepeda, 12 Merek Wheelset, 6 Preset Karakter, kalkulasi fisika gabungan + aturan *TT No-Draft* & update Store/Types | `src/types/cycling.ts`, `src/core/garage/catalog.ts`, `src/core/aerodynamics.ts`, `src/db/database.ts`, `src/store/useAppStore.ts` | ~1.5 jam |
| **Fase 2** | Procedural Textures (`bikeTextures3d.ts`: decal merek downtube & rim, carbon 3K, rantai, 6 jersey+bump) + **High-Detail `bikeBuilder3d.ts`** (6 tipe frame sculpted, multi-part RD + pulley berputar, FD, 4-arm crank, 12sp cassette, rantai S-curve, bike computer) | `src/core/world3d/bikeTextures3d.ts`, `src/core/world3d/bikeBuilder3d.ts` | ~3–3.5 jam |
| **Fase 3** | `characterBuilder3d.ts` (siluet tubuh, rambut/ponytail/hijab, 5 helm, kacamata) + `cyclistRig3d.ts` & `kinematics.ts` (**cornering bank**, *ankling*, micro-breathing, postur TT/MTB/Road, LOD High/Lite) | `src/core/world3d/characterBuilder3d.ts`, `src/core/world3d/cyclistRig3d.ts`, `src/core/world3d/kinematics.ts` | ~2.5–3 jam |
| **Fase 4** | Halaman **Garage** + Studio 3D Showroom Interaktif 360° (termasuk tombol **Zoom RD/Drivetrain**) & navigasi | `src/components/GaragePreview3D.tsx`, `src/pages/GaragePage.tsx`, `src/components/Layout.tsx`, `src/pages/ProfilePage.tsx`, `src/App.tsx` | ~2 jam |
| **Fase 5** | Integrasi World3D (cornering bank & player setup), Bot Peloton beragam, Cloud Sync `prefsJson`, Go Server WS `AppearanceCompact` + Unit Tests (Vitest & Go) + Uji Visual Browser | `world3dEngine.ts`, `botPeloton3d.ts`, `remoteRiders3d.ts`, `syncEngine.ts`, `realtimeClient.ts`, `useOnlineStore.ts`, `server/internal/realtime/*`, `server/internal/peloton/manager.go`, `cycling.test.ts` | ~2 jam |

---

## 10. Verifikasi & Kriteria Selesai

1. **Verifikasi Fisika & Katalog (Vitest + Go Test)**:
   - Kombinasi 16 sepeda × wheelset kompatibel menghasilkan berat, `CdA`, `Crr`, dan skor Aero/Climb konsisten.
   - Sepeda TT (`cervelo-p5`, `canyon-speedmax-cfr`) tercepat di solo datar, tapi menerima `draftFactor === 0` di peloton.
   - Sepeda Climber (`specialized-aethos` + `lightweight-meilenstein`) tercepat di tanjakan curam 7–10%.
   - Round-trip `AppearanceCompact` WS & Cloud Sync `prefsJson` lossless dan aman untuk data lama.
2. **Verifikasi Visual & Detail 3D**:
   - Di sudut **Zoom RD & Drivetrain** dan kamera `Side`/`Low`: bodi RD dual-tone, pulley cage, **upper & lower pulley berputar**, rantai S-curve beranimasi, FD, 4-arm crankset, dan 12-speed cassette terlihat tajam & jelas.
   - Decal merek pada downtube dan dinding rim wheelset terbaca bersih dan ikut berputar bersama roda.
   - Sepeda miring natural saat menikung (*cornering bank*), pergelangan kaki *ankling* halus, dan tidak ada clipping pada 6 tipe sepeda maupun 6 preset karakter (termasuk *Sport Hijab* & *Ponytail*).
3. **Verifikasi Build & Performa**:
   - `npm run typecheck`, `npm run test:run`, `npm run build`, dan `go test ./...` lulus 100%.
   - Memori WebGL stabil saat mengganti 16 sepeda & 12 wheelset berulang kali di Garage (`dispose()` bersih) serta mulus di peloton 3D.
