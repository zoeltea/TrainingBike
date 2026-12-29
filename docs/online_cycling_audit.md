# Audit implementasi TrainingBike Online

**Kesimpulan — sebagian sesuai.** Migrasi dan tes API lulus di container uji PostgreSQL 15.19 dan 16.13. PostgreSQL lokal menerima koneksi di port 5432, tetapi role dan database yang dirujuk oleh `DATABASE_URL` belum tersedia. Backend belum bisa terhubung dengan konfigurasi proyek saat audit.

Prioritas tahap A–C adalah mencegah data lintas akun, memastikan status sinkronisasi akurat, dan menyelaraskan posisi serta waktu mulai peserta. Tahap D masih memerlukan pengujian lintas perangkat dan pengukuran beban.

**Acuan** [online_cycling_plan.md](online_cycling_plan.md), terutama §11 baris 638–659. Audit terhadap branch `feature/online-multiplayer`, HEAD `e2b0bc5`. Saat pemeriksaan awal ada 17 file terlacak yang berubah dan 47 file baru di luar indeks Git. Cakupan termasuk `server/`, Electron, frontend, dan tes. Nomor baris merujuk ke salinan kerja tersebut. Bagian §12 berisi pertanyaan persetujuan, sehingga kotak kosongnya tidak dihitung sebagai kegagalan implementasi.

**Cara membaca hasil.** “Sesuai” berarti bukti memenuhi butir yang disebut pada tingkat pemeriksaan tersebut. “Sebagian” berarti masih ada bagian yang terputus atau berbeda. “Belum terbukti” berarti perlu pengujian tambahan. Temuan dari pembacaan kode dibedakan dari hasil eksekusi di bagian akhir.

## Pemeriksaan ulang Docker dan PostgreSQL · 29 Desember 2026

**Migrasi dan tes API lulus pada dua versi PostgreSQL. Koneksi proyek ke instance lokal masih terblokir.** Pemeriksaan port, validasi konfigurasi Compose, dan tes integrasi memberikan hasil berbeda karena masing-masing memeriksa lapisan yang berbeda.

| Target | Hasil | Bukti |
|---|---|---|
| Port lokal 5432 | **Aktif** | TCP dari Windows berhasil. Container `postgres-new` menjalankan PostgreSQL 15.19. `pg_isready` menerima koneksi dan kueri versi berhasil. Blueprint menetapkan versi 16. |
| DATABASE_URL dari `C:\secrets\projects\trainingbike\dev\server.env` | **Gagal** | Koneksi psql dengan konfigurasi aplikasi gagal (exit 2). Kueri baca katalog pg_roles dan pg_database mengonfirmasi role dan database tujuan sama-sama belum tersedia di instance aktif. Tidak ada migrasi atau perubahan data pada instance ini. |
| Container uji PostgreSQL 15.19 | **Lulus** | Dua kali membuka database melalui OpenPostgres, 13 tabel publik, 5 segmen, 2/2 tes lulus. |
| Container uji PostgreSQL 16.13 | **Lulus** | Hasil identik di versi mayor target. Migrasi 001–003 berhasil pada database kosong dan berhasil dijalankan ulang pada skema yang sudah ada. |
| Compose | **Sebagian** | `docker compose config --quiet` dengan env proyek berhasil. Template bawaan masih gagal di baris pertama. Validasi konfigurasi tidak menguji login DB. |

**Metode.** Pada salinan sementara server, penyimpanan MemoryStore di [server_test.go](../server/internal/api/server_test.go) baris 23 diganti dengan [OpenPostgres](../server/internal/db/postgres.go) dan dibuka ulang sebelum seed. Assertion tes asli dipertahankan. TestEndToEndAuthSyncPelotonGroupAndKOM mencakup registrasi, rotasi token, sinkronisasi satu lokasi, satu koneksi WebSocket peloton, pembuatan dan start grup serta validasi KOM. TestAeroWindAndDraftPhysics memeriksa fisika secara terpisah. Kedua container uji sudah dihentikan dan dihapus. Tes standar repositori masih memakai MemoryStore.

**Dampak pada keputusan audit.** Bukti mendukung migrasi dan alur API yang diuji pada PostgreSQL nyata. Deployment aplikasi dengan konfigurasi lokal masih memerlukan role dan database yang sesuai atau instance khusus versi 16 dengan port host tersendiri. Port 5432 sudah dipakai. Temuan P0 pada klien, sesi dua perangkat, race detector dan SLA tetap terbuka.

## 1. Temuan prioritas

| Prioritas | Bukti dan dampak | Kriteria perbaikan |
|---|---|---|
| **P0 · Data lintas akun** | [syncEngine.ts](../src/core/online/syncEngine.ts) baris 37–72, 95–98, 151–161 menghitung workout dan plan dalam dialog migrasi, tetapi hanya memindahkan pemilik aktivitas, rute, dan lokasi. Push mengambil semua workout nonpreset dan seluruh plan. Login memanggil sync otomatis di [useOnlineStore.ts](../src/store/useOnlineStore.ts) 345, 367, 395, 421. Data lokal atau akun A berpotensi terkirim ke akun B tanpa pilihan migrasi. | Uji pada satu instalasi dengan data lokal, akun A dan B. Tolak migrasi, lalu periksa payload dan data setelah login ulang. Hanya data milik akun aktif yang boleh terkirim. Ulangi dengan migrasi disetujui. |
| **P0 · Status sinkronisasi keliru** | [server.go](../server/internal/api/server.go) 401–456 menghitung upsert yang berhasil dan mengembalikan jumlah agregat. [syncEngine.ts](../src/core/online/syncEngine.ts) 165–183, 249–259 menandai seluruh batch sebagai tersinkron setelah respons sukses, mengabaikan kegagalan jaringan unggah dan tidak memeriksa status HTTP PUT. Ringkasan dapat tersimpan tanpa detail, lalu aktivitas keluar dari daftar pending. | Berikan satu kegagalan upsert dan satu PUT 500. Hanya item yang mendapat konfirmasi lengkap menjadi synced. Sisanya harus bertahan saat aplikasi ditutup dan dicoba ulang tanpa duplikasi. |
| **P1 · Posisi peloton** | Server mengembalikan posisi dan kecepatan di [server.go](../server/internal/api/server.go) 536–555. [OnlineHubPage.tsx](../src/pages/OnlineHubPage.tsx) 79–85 hanya memilih ID rute dan menampilkan kecepatan dalam toast. [useAppStore.ts](../src/store/useAppStore.ts) 732–738 hanya mengatur rute, mode dan tab. Pesan auto-spawn belum sesuai dengan posisi aktual. | Masuk saat leader sudah beberapa km dari start. Bandingkan posisi dan kecepatan simulasi pertama dengan respons join, kemudian pastikan drafting aktif saat berada di belakang bot. |
| **P1 · Start grup** | [server.go](../server/internal/api/server.go) 689–709 menandai grup aktif sebelum countdown selesai. [useOnlineStore.ts](../src/store/useOnlineStore.ts) 800–817 hanya menghapus angka saat mencapai nol. Tombol manual di [OnlineHubPage.tsx](../src/pages/OnlineHubPage.tsx) 264–295 memakai ID rute. Snapshot rute host belum dipasang ke daftar rute tamu pada alur join. | Buat rute custom yang hanya ada di host. Dua peserta harus melihat profil identik dan masuk cockpit otomatis pada waktu start server yang sama. |
| **P1 · Validitas KOM** | [useAppStore.ts](../src/store/useAppStore.ts) 1321–1325 mengklasifikasikan perangkat terhubung apa pun selain mock sebagai hardware. [server.go](../server/internal/api/server.go) 767–778 menerima sumber dan angin dari payload. [detector.go](../server/internal/segments/detector.go) 18–50 selalu memperlakukan besar angin sebagai bantuan dari belakang. Sensor detak jantung saja belum membuktikan daya berasal dari trainer. | Uji daya simulasi dengan HR fisik, daya trainer, angin depan dan belakang. Gunakan sumber daya aktual dan kondisi angin sesi untuk menentukan kelayakan peringkat resmi. |
| **P1 · Sesi dan penyimpanan token** | [authClient.ts](../src/core/online/authClient.ts) 191–206 menyimpan refresh token di Dexie jika vault tidak tersedia. Cabang login hanya memilih Electron atau web pada baris 131–148. Refresh dipanggil saat quick resume di [useOnlineStore.ts](../src/store/useOnlineStore.ts) 358. Pembaruan otomatis saat JWT kedaluwarsa di tengah sesi belum terlihat. | Uji sesi lebih dari 15 menit, reconnect lalu sync. Verifikasi cookie HttpOnly web produksi, vault Electron termasuk kondisi gagal, serta callback dan penyimpanan native Android. |
| **P1 · Template deployment** | Docker Compose gagal membaca [server/.env.example](../server/.env.example) baris 1. Awalan komentar SQL `--` menghasilkan `key cannot contain a space`. Konfigurasi Compose lolos dengan variabel uji terpisah. | Gunakan komentar dotenv `#`, lalu verifikasi template dengan nilai uji dan jalankan migrasi pada PostgreSQL kosong. |

## 2. Kesesuaian per bagian blueprint

| Rencana | Status | Yang sudah sesuai | Selisih atau batas bukti |
|---|---|---|---|
| §1, §4, §5 · Server dan DB | **Sesuai secara struktur** | [go.mod](../server/go.mod) memakai Go 1.24.3, coder/websocket dan pgx/v5. [postgres.go](../server/internal/db/postgres.go) 19–61 memakai migrasi tertanam, pool maks. 20. Tiga migrasi mencakup 13 nama tabel rencana. Compose memakai PostgreSQL 16 tanpa Redis. | Handler REST terkumpul di server.go. Kesamaan nama tabel belum membuktikan kesetaraan setiap kolom, indeks, atau perilaku semua kueri. Migrasi sudah diuji di dua container terisolasi. |
| §2 · Gerbang mode | **Sesuai di kode** | [connectivity.ts](../src/core/online/connectivity.ts) 21 dst. memeriksa navigator dan healthz dengan batas 2,5 detik. [ModeSelectorScreen.tsx](../src/pages/ModeSelectorScreen.tsx) 31–38, 129, 195–218 memantau jaringan, mengizinkan offline, membatasi online dan quick resume. [Layout.tsx](../src/components/Layout.tsx) 62–65 mengunci perpindahan saat sesi aktif. | Belum diuji melalui UI saat server mati, pulih, dan saat sesi berjalan. |
| §2C · Putus jaringan | **Sebagian** | [realtimeClient.ts](../src/core/online/realtimeClient.ts) 209–213 memakai backoff sampai 15 detik. HUD menampilkan Reconnecting. Ada batas usia 8 detik di [remoteRiders3d.ts](../src/core/world3d/remoteRiders3d.ts) 236–245. | Belum terbukti avatar memudar ketika seluruh aliran data berhenti, BLE terus berjalan, dan antrean terkirim setelah pulih. |
| §3 · Auth | **Sebagian** | Argon2id dengan semaphore, pembatas login/register, JWT 15 menit, hash SHA-256, rotasi dan pencabutan family di [jwt.go](../server/internal/auth/jwt.go) 18–119. [google.go](../server/internal/auth/google.go) 209, 255 memuat kode 60 detik dan pemeriksaan PKCE. [main.cjs](../electron/main.cjs) 431–479 memuat loopback dan safeStorage. | Lihat temuan sesi. Google OAuth nyata dan Android belum terverifikasi. |
| §5C, §6A · Sync | **Sebagian** | [database.ts](../src/db/database.ts) 84–93 mendefinisikan Dexie v5, authMeta dan syncQueue. Dialog migrasi, push, pull delta dan upsert tersedia. Beberapa tabel PostgreSQL membandingkan updated_at_ms. | Pencarian syncQueue di src hanya menemukan deklarasi dan skema. Belum ada operasi FIFO atau pengiriman otomatis saat pulih. Pull melewati sejumlah item deleted tanpa menghapus salinan lokal. Upsert lokasi di postgres.go 430–438 tidak membandingkan waktu perubahan. |
| §6A · REST dan telemetri | **Sebagian** | Seluruh 24 kombinasi metode dan path REST serta GET /ws/ride terdaftar di [server.go](../server/internal/api/server.go) 71–109. PUT/GET dan gzip tersedia di 458–518. | Klien mengunggah JSON points. Pull membuat aktivitas dengan points kosong. Pengunduhan detail saat dibuka di perangkat kedua dan alur FIT terkompresi belum terbukti. Registrasi endpoint hanya membuktikan cakupan rute. |
| §1C, §6B · WebSocket | **Sebagian** | [hub.go](../server/internal/realtime/hub.go) 20–22, 354–425 memakai tick 350 ms, batas 36 manusia ditambah 8 bot, filter 1.500 m pada room besar dan dots tiap 5 detik. [client.go](../server/internal/realtime/client.go) 50 dst. membuang pesan tertua. | Room hingga 36 orang mengirim seluruh snapshot tanpa filter jarak. Room besar menyortir kandidat per penerima. Belum ditemukan penggunaan sync.Pool. Throughput dan RSS perlu diukur. |
| §7A · RoboPacer | **Sebagian** | [manager.go](../server/internal/peloton/manager.go) 110–116, 239 dst. memuat tujuh tier 1,0–4,0 W/kg, bot kontinu, angin dan hitungan rider. Tes API menerima 8 bot pada tier 2,5. | Posisi join belum diterapkan. Gradien dan arah server memakai fungsi perkiraan. Skenario 30 manusia + 8 bot dan konsistensi lintasan semua tier belum dibuktikan. |
| §7B · Fisika dan trainer | **Sesuai pada tingkat kode dan tes unit** | [aerodynamics.ts](../src/core/aerodynamics.ts) 191–226 menghitung angin, drafting, watt hemat dan koreksi grade maksimal ±2,5%. [useAppStore.ts](../src/store/useAppStore.ts) 1203–1315 memasukkan hasil ke simulasi dan trainer. Encoder FTMS serta FE-C tersedia. | Respons pedal ThinkRider X5 dan kesesuaian beban pada dua protokol belum diuji fisik. |
| §7B, §8A · 3D dan peta | **Sebagian** | Pool 16/30/44, prediksi gerak, penghalusan, badge, beacon, garis angin dan pengaturan label berdasarkan jarak di [remoteRiders3d.ts](../src/core/world3d/remoteRiders3d.ts) 100–373. HUD, Ride On dan dots ada di kedua peta. | map_dots berasal dari snapshot manusia di hub.go 413–425. Beacon bot pada kedua peta belum terlihat di alur itu. joinWorldRoom didefinisikan tanpa pemanggil di src. LOD dua tingkat penuh, slipstream dan 60 FPS belum terverifikasi. |
| §8B · Group Ride | **Sebagian** | Kode enam karakter, publik/privat, pembuatan dan join, snapshot, daftar anggota, aksi host dan countdown tersedia. | Selain masalah start, belum terlihat kontrol ready yang memperbarui semua peserta, pratinjau peta dan elevasi lobby, pacer grup atau penerapan Keep Together ke kecepatan. hub.go 345–351 memakai angin dunia untuk room nonpeloton. Penerapan preset grup belum terbukti. |
| §8C · KOM/QOM | **Sebagian** | [presets.go](../server/internal/segments/presets.go) memuat lima segmen. Timer, submit, filter verified, periode server dan batas 7,2 W/kg tersedia. Tes menolak simulator dan daya berlebihan. | [LiveAeroHud.tsx](../src/components/LiveAeroHud.tsx) 83–99 menampilkan timer dan hasil. Selisih langsung terhadap PR dan KOM belum terlihat. Handler leaderboard server.go 729–750 mengambil 50 entri, tanpa posisi pribadi terpisah. Kesesuaian geografis segmen perlu diuji. |
| §10 · Deployment | **Sebagian** | [docker-compose.yml](../server/docker-compose.yml) 11–23, 33–50 mengatur shared_buffers 128 MB, 50 koneksi, batas memori 256/384 MB dan binding loopback 8080. | Template gagal diproses. Stack Compose lengkap, tunnel HTTPS/WSS dan callback Google produksi belum diuji. |

## 3. Hasil pengujian yang dijalankan

| Pemeriksaan | Hasil | Batas pengujian |
|---|---|---|
| `node node_modules/typescript/bin/tsc -b --noEmit` | Lulus | Pemeriksaan tipe frontend. |
| `node node_modules/vitest/vitest.mjs run` | **32/32 lulus** | Satu file cycling.test.ts. Belum mencakup perjalanan pengguna lintas dua perangkat. |
| `go -C server test -count=1 ./...` | **Lulus** | Dua fungsi tes di [server_test.go](../server/internal/api/server_test.go) 73 dan 226. Menggunakan MemoryStore, HTTP lokal dan satu klien WebSocket. Paket lain melaporkan tidak ada file tes. |
| `go test -race ./...` dari server | **Terblokir** | Go meminta CGO. gcc tidak ditemukan di PATH. Belum ada hasil pemeriksaan data race. |
| Migrasi dan tes Go dengan PostgreSQL 15.19 dan 16.13 | **Lulus di kedua versi** | Salinan tes dengan OpenPostgres berhasil menjalankan migrasi dua kali, menghasilkan 13 tabel dan 5 segmen. Tes integrasi API dan tes fisika lulus pada setiap putaran. |
| Koneksi proyek ke port 5432 | **Terblokir** | TCP dan pg_isready berhasil. Login psql dengan konfigurasi proyek gagal. Pemeriksaan katalog memastikan role dan database tujuan belum ada. |
| Docker Compose config | **Sebagian** | Validasi dengan `server.env` proyek berhasil. Dengan `server/.env.example`, Compose menolak komentar pada baris 1. |
| `git diff HEAD --check` | Lulus untuk file terlacak | Ada peringatan konversi LF ke CRLF. Perintah ini tidak mencakup file baru di luar indeks. |

## 4. Tahap D dan SLA yang belum terbukti

Audit menilai skrip terhadap §9. Tidak ada hasil benchmark yang membuktikan ketiga target dalam perubahan yang diperiksa. Uji beban belum dijalankan dalam audit ini.

| Skenario | Target dokumen | Kesenjangan |
|---|---|---|
| Auth dan sync | 200 VU selama 3 menit, galat <0,1%, p95 health <20 ms dan pull <120 ms, RAM <120 MB | [k6_rest_auth_sync.js](../server/loadtest/k6_rest_auth_sync.js) 8–30 mencapai 150 VU dalam skenario total 40 detik. Hanya health, peloton, leaderboard. Belum menguji login, pull dan push. Ambang health 25 ms. |
| Peloton | 500 rider + 56 bot selama 5 menit, p95 <50 ms, RSS <95 MB, tanpa drop atau kebocoran | [k6_ws_peloton.js](../server/loadtest/k6_ws_peloton.js) 10–11 default 100 VU/20 detik. [wsload](../server/cmd/wsload/main.go) 22–24 default 500/20 detik. Parameter dapat diubah. Bukti durasi penuh, pengguna aktif serentak dan pemulihan goroutine belum tersedia. |
| Stres | 2.000–5.000 rider, 10% lambat, p95 <100 ms, RSS <350 MB lalu <35 MB | wsload mendukung jumlah rider dan persentase lambat. Baris 69–80 melewati registrasi gagal. Laporan harus membuktikan jumlah koneksi aktual, RSS puncak dan sesudah disconnect, serta latensi klien sehat. |

## 5. Urutan verifikasi setelah perbaikan

1. Verifikasi login backend pada instance proyek setelah role dan database tersedia. Uji dua akun, kegagalan parsial, penghapusan dan unduh detail di perangkat kedua.
2. Uji dari gerbang offline sampai login email dan Google. Putuskan jaringan saat mengayuh, lewati masa JWT, lalu sambungkan kembali. Periksa BLE, rekaman, avatar, dan jumlah unggahan.
3. Jalankan dua aplikasi pada tier sama, lalu grup private dengan rute khusus host. Catat posisi, waktu mulai, angin, jarak antarrider dan hasil KOM.
4. Jalankan race detector dengan CGO dan ketiga skenario §9 di lingkungan uji terisolasi. Lampirkan jumlah klien efektif, persentil, galat, RSS dan goroutine sebelum, selama, dan setelah beban.

**Keputusan audit** — perubahan layak dilanjutkan ke pengujian integrasi setelah temuan P0 ditangani. Klaim sinkronisasi lintas akun, start multiplayer serentak, serta capaian SLA masih menunggu bukti di atas.
