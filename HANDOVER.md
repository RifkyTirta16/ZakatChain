# Serah terima ZakatChain · 16 Desember 2026

**Mulai di sini.** Periksa penugasan dan dependensi pada [issue tim](https://github.com/RifkyTirta16/ZakatChain/issues) dan [kartu kerja](TASKS.md). Untuk setup, gunakan basis bersama di bawah dan catat hasil setiap anggota secara terpisah.

[ASUMSI] Tunda produksi sampai bukti pemulihan, pengujian provider dan persetujuan rilis tersedia. Hasil historis di [TESTING.md](TESTING.md) perlu dibandingkan dengan SHA yang sedang diuji.

## Hari pertama

1. **Pastikan snapshot sama.** Catat `git status -sb`, `git rev-parse HEAD` dan `git log -2 --oneline`. Bandingkan hasil kedua mesin. Simpan perubahan lama di branch masing-masing. Pilih satu basis bersama sebelum mengirim patch.
2. **Baca** [status fitur](PROJECT_STATE.md), [diagram dan katalog API](ARCHITECTURE.md), [kendala](KNOWN_ISSUES.md) dan [aturan kontribusi](CONTRIBUTING.md). Pengguna AI juga membaca [AGENTS.md](AGENTS.md).
3. **Ulangi demo** mengikuti [README.md](README.md) di clone terpisah. Buat sendiri konfigurasi dan akun. Uji akses sebagai Muzakki dan Amil, simpan draf, muat ulang. Bedakan draf, finalisasi, review bukti dan konfirmasi hash. Jangan menjalankan node untuk latihan ini.
4. **Samakan hasil** [T0–T5](TESTING.md) di salinan bersih. Bila berbeda, catat SHA, Node, npm, sistem operasi, status HTTP dan nama kasus tanpa data sensitif. Bandingkan sebelum mengubah kode.
5. **Mulai satu kartu** di [TASKS.md](TASKS.md). A dan B menyepakati lingkup dan siapa yang meninjau. Sesudah satu kartu selesai, rekan mengulang prosedur dari checkout baru. Simpan catatan lokal bila publikasi belum disetujui.

## Mendapatkan salinan tim

[TERVERIFIKASI: git fetch origin main, git rev-parse HEAD] Basis DOC1 pada 18 Desember 2026 adalah `1caa21c075e2c02a54b247d4aa8215e5e930f0e3`. Gunakan SHA yang disepakati kedua anggota jika `main` sudah bergerak. Snapshot audit awal `b459f1e` terpisah. Jangan membawa penghapusan dari branch cleanup tanpa keputusan tim.

Untuk checkout baru, gunakan perintah berikut dari direktori induk yang belum memiliki folder `ZakatChain-tim`.

```bash
git clone --branch main https://github.com/RifkyTirta16/ZakatChain.git ZakatChain-tim
cd ZakatChain-tim
git status -sb
git rev-parse HEAD
```

Sebelum membuat konfigurasi, jalankan pemeriksaan berikut dengan Bash dari root checkout. Perintah pertama harus mencantumkan tiga contoh. Perintah kedua harus mencantumkan semua path privat, termasuk saat file belum dibuat.

```bash
git ls-files --error-unmatch -- backend/.env.example frontend/.env.example blockchain/.env.example
git check-ignore --no-index -- {backend,frontend,blockchain}/.env{,.local,.production} backend/database.sqlite{,-wal,-shm} backend/uploads/test
git ls-files -- '.env*' '*/.env*'
```

Perintah terakhir hanya boleh menampilkan tiga contoh tadi. Jika ada file aktif yang terlacak, hentikan setup dan laporkan path tanpa isinya. Jalankan [T0](TESTING.md) untuk instalasi bersih lalu [demo](README.md#jalankan-demo-dari-salinan-bersih) dan T5 di salinan sementara. Jangan mengulang instalasi dalam salinan yang sama.

Cocokkan ID di [TASKS.md](TASKS.md) dengan [issue tim](https://github.com/RifkyTirta16/ZakatChain/issues). Gunakan status terkini di GitHub saat memilih pekerjaan. Jangan membagikan konfigurasi aktif, log, DB atau lampiran.

### DOC1 #30 · Bukti setup dari salinan bersih

[TERVERIFIKASI: basis `1caa21c`, Linux, Node 24.19.0, npm 11.17.0, 18 Desember 2026] Catatan Anggota A dari arsip Git tanpa konfigurasi aktif. Percobaan awal T5 menghasilkan 503 karena mode tes melewati konfigurasi bawaan. Pengulangan memakai DB baru, `ENV_FILE` eksplisit, Express di loopback dan proksi Vite. RPC dinonaktifkan.

| Pemeriksaan | Hasil lokal tersensor |
|---|---|
| Git | Tiga contoh dilacak, 13 path privat diabaikan. Tidak ada penghapusan di diff DOC1. |
| T0 | npm ci lulus di ketiga paket. Modul SQLite berhasil dimuat. |
| T5 · Data demo | 4 akun, masing-masing 3 kampanye, mustahik, donasi dan laporan, 552 wilayah. |
| T5 · HTTP | Health 200, kampanye 200, draf anonim 401, login kosong 400, origin asing 403. Login, identitas dan logout USER serta AMIL 200, identitas setelah logout 401. |
| T5 · Akses | Draf USER 403 dan AMIL 200. Simpan draf AMIL 201, isi terbaca kembali. Finalisasi tanpa bukti 400. Peta kota 514 wilayah. |
| T5 · Chrome headless | Lima halaman publik tampil pada 390 dan 1366 px. Akses anonim ke /new-record menuju /login. Lebar dokumen /transparency sama dengan viewport pada 360, 390 dan 412 px. |

**Pengulangan Anggota B masih tertunda.** Ikuti README dari checkout bersih secara mandiri. Catat SHA, sistem operasi, versi Node dan npm, hasil Git, T0 dan T5, serta perbedaan dan keputusan review. Jangan salin konfigurasi atau kredensial Anggota A.

## Cara bekerja saat pengembang utama istirahat

[ASUMSI] A dan B adalah placeholder. Gunakan nama GitHub setelah tiap anggota mengonfirmasi identitas dan akses. Keduanya memegang 10 kartu dan 37 poin per orang. A memimpin pengujian sesi, pembayaran, pemulihan data dan latihan rilis. B memimpin kontrak, UI, CI dan privasi bukti. Keduanya menguji fitur lintas lapisan.

| Situasi | Siapa memutuskan dan apa yang dilakukan |
|---|---|
| Perubahan rutin | Penulis membuka draf, anggota lainnya meninjau dan mengulang tes. Tukar peran untuk kartu berikut. |
| Keputusan desain atau perubahan sensitif | Tuliskan opsi, alasan, dampak, cara membatalkan dan kebutuhan izin. Dua anggota meninjau. Dapatkan persetujuan pemegang kewenangan yang berlaku sebelum eksekusi. Reviewer teknis tidak otomatis punya akses produksi. |
| Hak GitHub, staging atau provider tidak tersedia | Gunakan fixture dan patch lokal. Tandai kebutuhan akses tanpa membagi akun. Pindah ke kartu independen. Jangan mengubah permission atau menunggu developer utama untuk melanjutkan tugas lain. |
| Konflik file | Tetapkan satu penulis untuk lockfile per paket dan satu untuk workflow. A memegang fixture sesi di AU1/BE2, B memegang endpoint campuran di QA1. Perubahan kontrak API ditinjau bersama sebelum UI mengikuti. |
| Insiden data, saldo atau hash | Hentikan aktivitas terdampak. Catat waktu, SHA, lingkungan dan ID korelasi tersensor. Pertahankan bukti di media privat. Jangan retry massal, menghapus data, membagikan token atau mengubah histori. Eskalasi ke petugas berwenang. |

Catatan akhir giliran cukup memuat ID, commit lokal, langkah reproduksi, hasil tes, hambatan, berkas yang sedang disentuh dan tindakan berikut. Koordinator bergantian tiap milestone. Rekan harus dapat melanjutkan tanpa sesi chat sebelumnya.

## Panduan ketika macet

[TERVERIFIKASI: backend/blockchain/index.ts, frontend/vite.config.ts, backend/blockchain/utils/authSession.ts, backend/blockchain/controllers/distributionDraftController.ts, backend/blockchain/utils/proofStorage.ts, blockchain/hardhat.config.cjs] Mulai dari pemeriksaan baca-saja.

| Gejala | Urutan pemeriksaan dan batas tindakan |
|---|---|
| `EADDRINUSE :::5000` | Jalankan `ss -ltnp 'sport = :5000'` dan `curl -fsS http://127.0.0.1:5000/health`. Identifikasi proses dan checkout. Gunakan proses yang benar atau hentikan hanya proses milik sendiri di terminal asal. Proksi Vite menunjuk 5000. |
| UI terbuka, login gagal lewat LAN | Cek origin lengkap termasuk skema dan port, proksi `/api` dan `/uploads` serta host cookie. Gunakan satu hostname. Kembali ke loopback. Jangan memakai wildcard atau membuka firewall. Perubahan origin login perlu izin. |
| Login 400, 401, 403, 429 atau 503 | Periksa bentuk input, status sesi dan jam perangkat, peran, penguncian, batas permintaan dan ketersediaan konfigurasi server. Jangan mencetak nilai. Admin/Auditor menyelesaikan MFA. USER tidak memiliki akses draf. |
| Email tidak tiba atau reset gagal | Pastikan tenant uji, pengirim, konfirmasi akun, redirect dan browser asal permintaan. Gunakan tautan terbaru. Jangan meneruskan kode atau mencoba akun pengguna lain. |
| Draf 409, bukti 400/503 atau respons hilang | Muat ulang versi draf dan riwayat, pilih ulang satu berkas `proof_file` melalui multipart. Periksa batas 5 MiB, format, izin direktori dan bucket privat. Jangan membuat laporan ganda. |
| Hash pending atau tidak ditemukan | Cocokkan jaringan, alamat publik, bytecode, signer dan receipt. Periksa hash berkas dahulu. Jangan edit SQLite, mengirim transaksi, menyalakan node atau mencabut tanpa izin. |
| Nominal atau callback berbeda | Pisahkan sandbox dan produksi. Bandingkan ID event tersensor, nominal bulat, waktu, status sesi dan audit. Jangan menyetel status PAID manual. |
| DB terkunci atau data demo kosong | Periksa direktori kerja, path proses, proses penulis, ruang disk dan keberadaan WAL. Jangan hapus WAL/SHM atau reset. Seeder melewati data domain yang sudah ada. Ulangi di salinan baru. |
| npm ci atau compile gagal | Pastikan Node 24, lockfile di direktori yang benar, akses registry/compiler dan modul SQLite native. Jangan menghapus lockfile atau melakukan pembaruan massal. Lihat baseline T1 dan T2 sebelum menilai regresi. |

## Inventaris GitHub dan rancangan publikasi

[TERVERIFIKASI: GitHub MCP get_repo, get_repo_collaborator_permission, search_issues, search_prs dan GitHub REST publik, 16 Desember 2026] Repository publik. CLI `gh` tidak tersedia. MCP mengonfirmasi akses admin pemilik. Daftar lengkap kolaborator tidak dapat diperoleh melalui operasi yang tersedia, permintaan publik memberi 401. Visibilitas atau keberadaan Project belum terkonfirmasi. Tidak ada perubahan remote.

| Inventaris | Hasil dan tindakan yang diusulkan |
|---|---|
| [Issues](https://github.com/RifkyTirta16/ZakatChain/issues) | Pencarian `repo:RifkyTirta16/ZakatChain is:issue` tidak mengembalikan issue pada saat audit. Periksa ulang semua status sebelum menerbitkan. |
| [Pull requests](https://github.com/RifkyTirta16/ZakatChain/pulls) | 13 PR ditemukan. #2–#11 digabung, #12 ditutup tanpa merge. Dua terbuka di bawah. |
| [PR #1](https://github.com/RifkyTirta16/ZakatChain/pull/1) | Penghapusan toolchain backend, status merge saat dilihat `dirty`. Cocokkan dua berkas terhadap main dan SE1. Jangan gabung atau tutup otomatis. |
| [PR #13](https://github.com/RifkyTirta16/ZakatChain/pull/13) | Dependabot, status saat dilihat `unstable`. Deskripsi merinci tujuh pembaruan blockchain dan tiga frontend. Periksa lima berkas, hasil CI dan irisan [#12](https://github.com/RifkyTirta16/ZakatChain/pull/12). Pakai satu kartu PR dengan checklist CH1 dan SE2 bila sesuai. Jangan menyimpulkan risiko backend sudah tertutup. |
| Label dan milestone | Label tersedia saat dibaca antara lain `bug`, `dependencies`, `documentation`, `enhancement`, `javascript` dan `accessibility`. Daftar milestone semua status kosong. |

### Rancangan Project “ZakatChain — Stabilitas dan serah terima”

[ASUMSI] Usulkan tampilan board privat untuk tim. Kolom menggunakan field Status. Tambahkan field ID, area, prioritas, poin, milestone, assignee, reviewer, dependensi, alasan terblokir dan tautan bukti tersensor. Board privat tidak melindungi isi issue publik.

| Status | Kartu awal | Syarat berpindah |
|---|---|---|
| Backlog | 18 kartu lain pada [TASKS.md](TASKS.md) | Dependensi terpenuhi, lingkup dan akses cukup. |
| To Do | AU1 (A), CH1 (B) | Penulis mengambil satu kartu dan mengonfirmasi basis. |
| In Progress | Kosong | Ada perubahan lokal dan bukti reproduksi. Maksimal satu per orang. |
| In Review | Kosong | Diff, hasil tes dan risiko tersedia untuk anggota lain. |
| Testing | Kosong | Reviewer mengulang skenario dari checkout bersih. Kegagalan kembali ke In Progress. |
| Done | Kosong | Acceptance criteria, D0 dan syarat tiap kartu terpenuhi. |

- **Label area** — `area:frontend`, `area:backend`, `area:chain`, `area:database`, `area:auth`, `area:security`, `area:qa`, `area:deployment`, `area:docs`.
- **Label prioritas** — `priority:critical` untuk penghambat paling mendesak, `priority:high` untuk risiko rilis, `priority:medium` untuk kualitas dan operasi, `priority:low` untuk penyempurnaan opsional. Gunakan `blocked` untuk hambatan akses. Pakai label bawaan bila maknanya cocok.
- **M1 · Keandalan dasar** — gelombang 1–5. Tes T1–T3 lulus, risiko paket dinilai, guard CLI teruji dan CI menjalankan semua suite.
- **M2 · Pemulihan dan integrasi** — gelombang 6–7. Restore, hak signer, auth dan Storage memiliki bukti pengujian sesuai izin.
- **M3 · Validasi produk dan operasi** — gelombang 8–10. Tampilan HP, cakupan data, onboarding, pemantauan, demo dan keputusan rilis terdokumentasi. Tanggal ditetapkan bersama setelah kapasitas diketahui.

### Menjaga daftar tetap sinkron

1. Periksa ID dan lingkup pada seluruh issue sebelum menambah pekerjaan. Gunakan kembali issue yang sesuai. Cocokkan hasil dengan PR yang masih terbuka.
2. Perbarui status kartu saat mulai, meminta review, menguji dan menyelesaikan tugas. Cantumkan bukti tersensor.
3. Pastikan akun A dan B terverifikasi sebelum assignment. Persetujuan publikasi handover tidak mencakup perubahan akses, merge, deploy, email atau pemindahan dana.

## Kriteria membuka rilis

[ASUMSI] **Tunda jika satu syarat wajib belum terbukti.** Simpan bukti untuk SHA kandidat dan minta keputusan terpisah untuk lingkungan produksi.

- [ ] T1, T2, T3 dan CI lulus pada kandidat. Hasil T4 telah ditinjau. Critical tertutup, risiko High tersisa punya mitigasi dan keputusan tertulis.
- [ ] T5 dan T7 mencakup keempat peran. MFA, reset, isolasi pemilik, privasi ekspor, bucket dan bukti diuji di staging berizin.
- [ ] Callback sandbox sah dan duplikat, kegagalan provider, saldo, audit dan rekonsiliasi telah dibandingkan tanpa dana nyata.
- [ ] T6 mencakup SQLite, objek dan kunci. Target waktu dan kehilangan data terpenuhi. Pemulihan versi aplikasi tidak membatalkan histori hash.
- [ ] Proxy HTTPS, CORS, cookie, pemantauan, respons insiden, jaringan, bytecode, signer, kewenangan pencabutan dan batas kapasitas telah disetujui. Berhenti saat saldo menyimpang, sesi bocor atau bukti hilang.
- [ ] A dan B mampu menjalankan demo dan pemulihan mandiri. Klaim presentasi membedakan bukti pencatatan hash, pemeriksaan manusia dan verifikasi statistik parsial.

## Kesiapan, pemantauan & ambang alarm (`OP2` #31)

[TERVERIFIKASI: backend/blockchain/index.ts, backend/blockchain/utils/readiness.ts, backend/blockchain/tests/op2ReadinessMonitoring.test.ts, frontend/vite.config.ts]

### Topologi aman satu proses
- **Backend (`index.ts`):** Jalankan **satu proses Node** per SQLite (karena antrean transaksi SQLite, rate limiter, refresh token, dan antrean nonce RPC berada di memori proses). Default bind kini **`127.0.0.1`** (`HOST=127.0.0.1`); letakkan di belakang reverse proxy TLS (Nginx/Caddy) dengan `TRUST_PROXY=1` (atau `loopback`) dan `CORS_ORIGIN` eksplisit. Tangani restart dengan `SIGTERM` agar server menutup koneksi dan handle SQLite WAL secara bersih (`exit 0`).
- **Frontend dev (`vite.config.ts`):** Default bind kini **`127.0.0.1`** (tidak lagi terbuka ke LAN/internet secara bawaan). Gunakan `VITE_LAN_PREVIEW=true` atau `VITE_DEV_HOST=<ip>` hanya saat latihan LAN lokal berizin.

### Liveness vs Readiness (tanpa PII / rahasia)
| Endpoint | Makna | Respons normal | Kondisi berhenti / alarm |
|---|---|---|---|
| `GET /health` | Proses Node hidup (*liveness*) | `200` (`{ "status": "ok" }`, `Cache-Control: no-store`) | Non-200 atau timeout -> proses mati/hang; restart terkendali. |
| `GET /health/ready` | Layanan siap melayani trafik (*readiness*) | `200` (`status: ready` atau `degraded` bila RPC putus namun DB/config/storage sehat) | **`503` (`status: not_ready`)** bila `database=unavailable`, `config=incomplete`, atau `storage=misconfigured` -> **hentikan pengalihan trafik**, jangan izinkan penulisan baru. |

### Ambang alarm, pemilik & respons awal (tanpa membuka PII)
| Sinyal | Ambang `[ASUMSI]` | Pemilik awal | Tindakan aman (tanpa mencetak PII/secret) |
|---|---|---|---|
| `GET /health/ready` = `503` | ≥ 2 probe gagal berturut-turut (30 dtk) | Anggota B (cadangan A) | Cek `checks.{database,config,storage}`, ruang disk/WAL, dan log error generik server; tahan rilis/trafik sampai `200`. |
| `checks.blockchain = degraded` / `queues.pendingBlockchain` | `pendingBlockchain > 10` atau `degraded > 15 menit` | Anggota B | Cek `GET /api/admin/blockchain/telemetry` (sesi Admin/Auditor), verifikasi RPC/saldo gas/signer; jangan retry sebelum memenuhi kondisi berhenti `CH2`. |
| Kegagalan callback pembayaran / selisih rekonsiliasi | ≥ 1 selisih saldo atau 3 webhook error/15 mnt | Anggota A | Bandingkan `GET /api/reconciliation/three-way` & `payment_events` tanpa mengubah status manual; hentikan promo/pembayaran bila saldo menyimpang. |
| Ruang disk & ukuran `-wal` | Disk terpakai ≥ 80% atau `-wal > 100 MiB` | Anggota A | Hentikan proses berlebih, verifikasi backup `.backup` di luar repo (`T6`), lalu restart bersih (`SIGTERM`) agar WAL checkpoint. |
| Kegagalan Storage bukti (`storage=misconfigured` / upload `503`) | ≥ 1 kegagalan berulang | Anggota B | Verifikasi driver (`local` vs `supabase`) & ketersediaan bucket; draf tetap aman terenkripsi sampai masalah teratasi. |

### Prosedur rollback operasional
1. Ambil snapshot SQLite konsisten (`.backup`) + manifest bukti di luar repo (`TESTING.md` T6).
2. Hentikan proses API dengan `SIGTERM` (verifikasi keluar bersih).
3. Kembalikan kode/lockfile ke SHA rilis sebelumnya (`git checkout <sha-sebelumnya>` + `npm ci` bila lockfile berubah; migrasi SQLite bersifat aditif).
4. Nyalakan ulang satu proses, verifikasi `GET /health` (`200`) dan `GET /health/ready` (`200`), lalu uji asap non-destruktif (`T5`).
