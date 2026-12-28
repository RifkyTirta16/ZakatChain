# Pengujian dan cara mengulangi audit

[TERVERIFIKASI: git archive b459f1e, node -v, npm -v] Baseline 16 Desember 2026, Linux, Node 24.19.0, npm 11.19.0. Hasil di bawah berasal dari salinan bersih. Langkah bertanda **rencana** adalah uji penerimaan berikutnya. Jangan menyamakan tes simulasi dengan keberhasilan provider.

## T0 · Salinan sekali pakai

Gunakan Bash di root checkout dengan semua perubahan kandidat sudah di-commit lokal. Arsip hanya memuat berkas Git. Jangan menyalin konfigurasi aktif. Pastikan shell tidak mewarisi akun provider, URL layanan, signer atau path operasional. Buat akun uji dengan data fiktif saja. Jangan menyalin log mentah ke GitHub.

```bash
set -o pipefail
umask 077
git status -sb
git rev-parse HEAD
d=$(mktemp -d)
git archive HEAD | tar -x -C "$d"
cd "$d" || exit 1
node -v
npm -v
for w in backend frontend blockchain; do
  (cd "$w" && npm ci --no-audit --no-fund) || exit 1
done
```

Hentikan jika instalasi gagal. Ketiga instalasi berhasil saat audit. SQLite memerlukan modul native. Uji pemuatan dengan `(cd backend && node -e "require('sqlite3')")`. Untuk compiler Hardhat, izinkan pengunduhan compiler yang disetujui saat cache kosong. Jalankan T1–T4 sebelum membuat konfigurasi demo. Jalankan setiap blok dari root salinan sementara.

## T1 · API dan SQLite

```bash
(
  cd backend || exit 1
  export NODE_ENV=test DATABASE_PATH=:memory: UPLOAD_DIR="$PWD/test-uploads"
  export PROOF_STORAGE_DRIVER=local BLOCKCHAIN_PRIVATE_KEY='' BLOCKCHAIN_RPC_URL=http://127.0.0.1:1
  npx tsc --noEmit && npm test
)
```

[TERVERIFIKASI: backend/package.json, npx tsc --noEmit, npm test] TypeScript lulus. 17 berkas, 133 tes, **107 lulus, 26 gagal, 0 dilewati**. Kelompok gagal berikut menunjukkan gejala saat audit. Dugaan penyebab dipisahkan di [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

| Berkas | Gagal | Contoh hasil aktual dan harapan lama |
|---|---:|---|
| `backend/blockchain/tests/apiIntegration.test.ts` | 10 | 401 saat tes mengharapkan 403, 201 atau 200. Ada juga 400 saat mengharapkan 404. |
| `backend/blockchain/tests/auth.test.ts` | 7 | Daftar 400 vs 201, login 401 vs 200, identitas atau respons middleware belum tersedia saat assertion. |
| `backend/blockchain/tests/paymentWebhook.test.ts` | 6 | Webhook 400 vs 200/409, status, idempotensi, terminal, kedaluwarsa, DOKU 401 vs 200. |
| `backend/blockchain/tests/endpoints.test.ts` | 3 | Review bukti 409 vs 200, penanganan RPC gagal, agregasi dashboard/mustahik/anomali dan rekonsiliasi. |

Untuk isolasi, ganti `npm test` dalam blok T1 dengan `node --import tsx --test blockchain/tests/paymentIntegrity.test.ts blockchain/tests/paymentWebhook.test.ts` atau pilih berkas terkait. Simpan kode keluar, nama kasus dan selisih nilai tanpa isi sensitif. Jangan mengubah ekspektasi hanya untuk menghilangkan kegagalan. Agen mengikuti batas pengulangan di [AGENTS.md](AGENTS.md).

## T2 · Antarmuka

```bash
(cd frontend && npx tsc -b && npm run lint && npm run build)
(cd frontend && npm test)
```

[TERVERIFIKASI: frontend/package.json, frontend/tests/rbacAndStatus.test.ts:5] Pemeriksaan tipe, lint dan build lulus. `npm test` keluar 2 saat kompilasi dengan `TS2307: Cannot find module '../src/utils/status'`. Runner lengkap belum mengeksekusi assertion. Pemeriksaan tambahan berikut menghasilkan **12 lulus** (3 format, 5 zakat, 4 wilayah) dengan tsx milik backend. Ini tidak menguji RBAC.

```bash
(cd backend && for f in ../frontend/tests/{format,zakat,regions}.test.ts; do
  node --import tsx "$f" || exit 1
done)
```

## T3 · Kontrak dalam memori

```bash
(cd blockchain && npm run compile && npm test)
```

[TERVERIFIKASI: blockchain/test/ZakatVerify.test.cjs, npm run compile, npm test] Satu berkas Solidity dikompilasi, target Paris. **27 lulus** di Hardhat sementara. Periksa hak registrar/owner, hash nol, duplikat, pencabutan permanen dan transfer kepemilikan. Hasil tidak memverifikasi alamat atau bytecode jaringan luar. Jangan menjalankan `node:local` atau skrip deploy sebagai bagian T3.

## T4 · Dependensi

[TERVERIFIKASI: npm audit --json dan npm audit --omit=dev --json] Jalankan saat akses registry diizinkan. Simpan laporan di luar Git. Enam perintah keluar 1 selama audit. Periksa bahwa JSON berisi `metadata.vulnerabilities` dan tidak berisi error koneksi. Angka dapat berubah saat advisory diperbarui.

```bash
for w in backend frontend blockchain; do
  (cd "$w" && npm audit --json > "../$w.audit.json")
  (cd "$w" && npm audit --omit=dev --json > "../$w.runtime.json")
done
```

| Paket | Semua, Critical / High / Moderate / Low | Tanpa dev, urutan sama |
|---|---|---|
| backend | 6 → 0 / 3 / 3 / 0 | 4 → 0 / 3 / 1 / 0 |
| frontend | 5 → 0 / 4 / 1 / 0 | 4 → 0 / 4 / 0 / 0 |
| blockchain | 60 → 1 / 18 / 21 / 20 | 2 → 0 / 2 / 0 / 0 |

Lihat [cara npm menghitung dependensi dan metavulnerabilities](https://docs.npmjs.com/cli/v11/commands/npm-audit/). Kelompokkan temuan berdasarkan ID advisory saat menilai dampaknya. Dilarang menjalankan `npm audit fix --force`. Cocokkan `npm explain <paket>`, lockfile, penggunaan runtime dan CI. Lakukan perbaikan terarah dalam PR terpisah dengan persetujuan.

## T5 · Smoke test lokal dan browser

[TERVERIFIKASI: seed pada DB sementara, curl, HTTP dengan cookie, Chromium headless] Audit menjalankan Express dari ekspor `app` pada loopback port sementara dengan `NODE_ENV=test` dan menyajikan build statis bersama API. Untuk mengulangi lewat Vite gunakan langkah 1–3 [README.md](README.md) dari salinan T0, lewati instalasi yang sudah dilakukan. Port berikut untuk demo. Jangan menampilkan header cookie.

```bash
base=http://127.0.0.1:5173/api
curl -fsS http://127.0.0.1:5000/health
curl -so /dev/null -w '%{http_code}\n' "$base/campaigns"
curl -so /dev/null -w '%{http_code}\n' "$base/transactions/drafts"
curl -so /dev/null -w '%{http_code}\n' -H 'Content-Type: application/json' -d '{}' "$base/auth/login"
curl -so /dev/null -w '%{http_code}\n' -H 'Origin: https://other.invalid' "$base/campaigns"
```

| Uji aktual | Hasil |
|---|---|
| Health, kampanye, draf anonim, login kosong, origin lain | 200, 200, 401, 400, 403 |
| Login username, me, logout USER dan AMIL pada sesi terpisah | 200. Draf USER 403, AMIL 200. |
| AMIL finalisasi isian sah tanpa lampiran | 400 |
| GET `/api/mapping/stats?level=city` dengan sesi | 514 wilayah |
| Chromium 390 dan 1366 px, `/`, `/campaigns`, `/transparency`, `/calculator`, `/verify` | Konten muncul. `/new-record` anonim diarahkan ke login. |
| `/transparency` 360, 390 dan 412 px | Lebar dokumen 485 px. Periksa `document.documentElement.scrollWidth` terhadap `innerWidth` setelah grafik dimuat. |

## T6 · Pemulihan

[TERVERIFIKASI: sqlite3 .backup, PRAGMA integrity_check, PRAGMA foreign_key_check] Salinan DB demo dibuka ulang, hasil `ok`, nol pelanggaran FK, 3 transaksi dan 552 baris wilayah. Ulangi hanya terhadap demo dengan path standar dari root. [SQLite Backup API](https://www.sqlite.org/backup.html) menyediakan snapshot konsisten untuk database. Arsip objek dan kunci memerlukan prosedur sendiri.

```bash
umask 077
out=$(mktemp -d)
sqlite3 -readonly backend/database.sqlite ".backup '$out/recovered.sqlite'"
sqlite3 -readonly "$out/recovered.sqlite" 'PRAGMA integrity_check; PRAGMA foreign_key_check; SELECT count(*) FROM transactions; SELECT count(*) FROM poverty_stats;'
```

**Runbook pemulihan terkoordinasi (`DB1` #24) — dapat diulang tanpa akses data produksi.**

- **Sasaran pemulihan `[ASUMSI]`:**
  - **RTO (waktu pulih):** ≤ 15 menit untuk memulihkan SQLite, direktori bukti lokal/manifest, verifikasi `PRAGMA`, dan uji asap API pada target baru.
  - **RPO (batas kehilangan):** `0` untuk snapshot terkoordinasi sebelum migrasi/rilis; ≤ 24 jam untuk jadwal backup harian otomatis.
- **Aturan keras:** Jangan menyalin file `.sqlite` mentah saat WAL aktif (wajib `sqlite3 ... ".backup '...'"` atau `VACUUM INTO`). Jangan pernah menyimpan nilai mentah `AUTH_ENCRYPTION_KEY` di manifest atau Git — simpan hanya sidik jari SHA-256 non-reversibel (`keyFingerprint`) untuk pencocokan kunci sebelum boot. Jangan memulihkan langsung menimpa DB sumber dan jangan menghapus berkas yatim secara otomatis.
- **Latihan otomatis terisolasi (direkomendasikan untuk Anggota B):**
  ```bash
  (cd backend && NODE_ENV=test DATABASE_PATH=':memory:' PROOF_STORAGE_DRIVER=local BLOCKCHAIN_PRIVATE_KEY='' BLOCKCHAIN_RPC_URL='http://127.0.0.1:1' node --import tsx --test blockchain/tests/dbRecoveryDrill.test.ts)
  ```
- **Latihan manual di luar repo (tanpa data produksi):**
  1. Siapkan lokasi sumber sementara (`src_db`, `src_uploads`, `AUTH_ENCRYPTION_KEY` acak 64 hex) lalu isi data demo dengan `npm run seed:demo -- --db "$src_db" --upload-dir "$src_uploads"`.
  2. Ambil snapshot terkoordinasi ke folder `snap` (`umask 077`): `sqlite3 -readonly "$src_db" ".backup '$snap/backup.sqlite'"`, salin `$src_uploads` ke `$snap/uploads`, dan catat SHA-256 tiap berkas (`sha256sum "$snap/uploads/"* > "$snap/proofs.sha256"`).
  3. Pulihkan ke folder baru `restored` (`DATABASE_PATH=$restored/restored.sqlite`, `UPLOAD_DIR=$restored/uploads`), cocokkan `sha256sum -c "$snap/proofs.sha256"`, lalu jalankan `PRAGMA integrity_check;` (`ok`) dan `PRAGMA foreign_key_check;` (0 baris).
  4. Jalankan inisialisasi `initDb` dua kali pada DB hasil pulih untuk memastikan migrasi aditif idempoten, lalu cocokkan jumlah baris tabel domain, verifikasi hash bukti (`v2` & arsip lama), keterbacaan draf/profil terenkripsi, RBAC, serta uji simulasi kegagalan (`AUTH_ENCRYPTION_KEY` salah & berkas bukti dihapus/diubah pada salinan).
- **[TERVERIFIKASI: `backend/blockchain/tests/dbRecoveryDrill.test.ts`, basis `d69534f`, SQLite `3.46.1`]:**
  - Snapshot online saat WAL aktif (`-wal` ada) + manifest SHA-256 + deteksi berkas yatim baca-saja + restore ke target terisolasi setelah direktori sumber dihapus + `initDb()` 2x berturut-turut: **`PRAGMA integrity_check = ok`**, **`PRAGMA foreign_key_check = 0`**, jumlah baris 11 tabel domain cocok 100% (`RPO = 0`), bukti `v2` (`MATCH`) & arsip `v1` (`LEGACY_MATCH`) lulus, draf & profil terenkripsi terbaca oleh pemilik sah dan tertolak lintas pemilik (`AAD`), durasi latihan otomatis **`< 1` detik** (`107.9 ms` drill inti, `469.4 ms` drill HTTP T7 penuh — jauh di bawah sasaran RTO 15 menit).
  - Simulasi kegagalan pada salinan: `AUTH_ENCRYPTION_KEY` salah terdeteksi via mismatch sidik jari, `unseal` gagal deterministik, dan HTTP `GET /api/transactions/drafts` mengembalikan `500` generik tanpa membocorkan plaintext/kunci; berkas bukti hilang -> `UNAVAILABLE`, berkas diubah 1 byte -> `MISMATCH`, dan `canRegisterReport` -> `false`.

## T7 · Matriks penerimaan berikutnya

[ASUMSI] Gunakan akun fiktif terpisah. Ulangi operasi privat tanpa sesi, role salah, data salah dan data sah. Awali dengan simulasi. Setiap uji provider, email keluar, deploy dan penulisan chain memerlukan izin tersendiri.

| Skenario | Langkah dan hasil yang harus dicatat |
|---|---|
| Auth dan profil | Daftar email, konfirmasi, cek USER, ubah kontak sendiri, logout. Verifikasi tiket MFA untuk kedua jenis Admin/Auditor, kode salah, pemulihan sekali pakai, PKCE beda browser ditolak, sesi lama gugur setelah reset/perubahan role. |
| Program dan donor | Amil membuat dan menutup program, USER berdonasi di sandbox, donor kedua tidak melihat riwayat pertama. Uji callback sah dua kali, nominal berbeda, tanda tangan salah dan kedaluwarsa. Cocokkan event, donasi, saldo dan audit tepat satu kali. |
| Draf dan bukti | Buat draf dua tab. Pastikan pemilik lain ditolak, versi lama 409. Uji JPG/PNG/PDF fiktif, berkas kosong, format salah, >5 MiB, Storage putus. Kegagalan mempertahankan draf. Keberhasilan menghasilkan satu laporan terkunci. Cocokkan jumlah alokasi. |
| Audit | Auditor menyetujui, menolak dengan alasan dan memeriksa log. Uji berkas hilang atau hash tidak sesuai pada fixture. Bandingkan anomali, riwayat, ekspor dan dashboard. Pastikan data publik dan CSV tidak menampilkan kontak atau bukti. |
| Chain dan rekonsiliasi | Dengan RPC simulasi, uji pending, timeout, receipt terlambat, retry, confirmed dan revoked. Cocokkan ID, hash, event, audit dan perilaku registry saat registrar mencoba mencabut. Pastikan tidak ada laporan ganda. |
| Peta | Periksa 38 dan 514, data kosong, nama ambigu, batas tahun WIB, pencabutan dan pembagi nasional per tingkat. Bandingkan manual satu contoh. |
| Operasi dan UI | Uji deep link, kosong, lambat, error, keyboard, modal, refresh dan layar 360–1366 px tiap peran. Uji proksi HTTPS, hilangnya DB/Storage dan restart hanya di staging terisolasi. |

Catat SHA, lingkungan, role, langkah, harapan, aktual, jumlah lulus/gagal dan bukti tersensor pada PR. Tandai skenario yang belum dijalankan. Lihat [kriteria rilis](HANDOVER.md).

### DB2 #28 · Cakupan dan rekonsiliasi Maret 2026

[TERVERIFIKASI: basis 1caa21c075e2c02a54b247d4aa8215e5e930f0e3, T1 dan T7 peta lokal, 18 Desember 2026]

| Tingkat | Kode unik | Cocok sebagian | Belum terverifikasi per wilayah | Penduduk miskin (jiwa) |
|---|---:|---:|---:|---:|
| Provinsi | 38 | 3 | 35 | 22.929.690 |
| Kabupaten/kota | 514 | 0 | 514 | 22.930.120 |

Daftar per baris berada di `backend/blockchain/data/poverty_provinces_38.json` dan `backend/blockchain/data/poverty_cities.json`. Baca kode wilayah sebagai teks. Dua digit awal kode kabupaten/kota menunjuk provinsi induk dalam snapshot ini. Kolom `source_name` mencatat asal olahan, bulan dan status. Kolom `source_url` hanya diisi bila ada publikasi pembanding yang cocok, dan bernilai null di SQLite untuk 549 baris lainnya. Keterangan verifikasi parsial pada olahan awal tidak merinci wilayah mana yang diperiksa.

Jumlah pada `poverty.poor_population_thousand` dalam ribu jiwa dikali 1.000 untuk mendapatkan jiwa di SQLite. Angka kemiskinan dalam persen, garis kemiskinan dalam rupiah per kapita per bulan, P1 dan P2 berupa indeks. Kecocokan berikut hanya berlaku untuk indikator yang disebutkan dalam rilis BPS 5 Agustus 2026. Tidak ada baris yang dinyatakan terverifikasi penuh.

| Kode dan publikasi BPS | Indikator yang cocok | Batas pengecekan jumlah |
|---|---|---|
| 12 · [Sumatera Utara](https://sumut.bps.go.id/id/pressrelease/2026/08/05/1442/persentase-penduduk-miskin-provinsi-sumatera-utara-maret-2026-turun-0-14-persen-poin-menjadi-7-10-persen.html) | 7,10% dan Rp743.301 | 1,11 juta dalam abstraksi, presisi tidak cukup untuk memeriksa satuan jiwa |
| 13 · [Sumatera Barat](https://sumbar.bps.go.id/id/pressrelease/2026/08/05/1451/persentase-penduduk-miskin-maret-2026-sebesar-5-27-persen.html) | 5,27% dan 311,14 ribu jiwa | Cocok sampai dua desimal ribu jiwa |
| 33 · [Jawa Tengah](https://jateng.bps.go.id/id/pressrelease/2026/08/05/1676/kemiskinan-provinsi-jawa-tengah-maret-2026.html) | 9,21% dan Rp596.676 | 3,29 juta dalam abstraksi, presisi tidak cukup untuk memeriksa satuan jiwa |

#### Selisih menurut provinsi

Hitung jumlah kabupaten/kota dikurangi angka provinsi dalam jiwa. Ada 25 nilai positif (+470), 3 negatif (−40) dan 10 nol. Selisih bersih **+430 jiwa**. Contoh hitung manual Kalimantan Utara, 8.490 + 4.730 + 11.990 + 1.400 + 13.950 = 40.560 jiwa, lebih tinggi 20 dari 40.540 jiwa. Tidak ada angka yang disesuaikan.

**Penyebab belum diketahui.** [ASUMSI] Jika setiap nilai dibulatkan ke 0,01 ribu jiwa terdekat dari populasi dasar yang sama, galat maksimum tiap nilai adalah 5 jiwa. Seluruh selisih berada dalam batas 5 × (jumlah kabupaten/kota + 1). Kesesuaian ini tidak membuktikan metode pembulatan. [Rilis BPS nasional](https://www.bps.go.id/id/pressrelease/2026/08/05/2594/persentase-penduduk-miskin-maret-2026-turun-menjadi-8-07-persen-.html) menyebut 22,93 juta jiwa. Kedua total cocok pada presisi itu. Untuk menelusuri penyebab, diperlukan tabel sebelum pembulatan dan metode agregasi per tingkat.

| Kode · Provinsi | Banyak kab/kota | Provinsi (jiwa) | Agregat kab/kota (jiwa) | Selisih (jiwa) |
|---|---:|---:|---:|---:|
| 11 · Aceh | 23 | 713.780 | 713.790 | +10 |
| 12 · Sumatera Utara | 33 | 1.110.370 | 1.110.400 | +30 |
| 13 · Sumatera Barat | 19 | 311.140 | 311.180 | +40 |
| 14 · Riau | 12 | 470.800 | 470.820 | +20 |
| 15 · Jambi | 11 | 253.730 | 253.730 | 0 |
| 16 · Sumatera Selatan | 17 | 869.970 | 869.980 | +10 |
| 17 · Bengkulu | 10 | 250.110 | 250.100 | -10 |
| 18 · Lampung | 15 | 831.890 | 831.890 | 0 |
| 19 · Bangka Belitung | 7 | 74.610 | 74.640 | +30 |
| 21 · Kepulauan Riau | 7 | 111.220 | 111.240 | +20 |
| 31 · DKI Jakarta | 6 | 432.620 | 432.620 | 0 |
| 32 · Jawa Barat | 27 | 3.436.480 | 3.436.500 | +20 |
| 33 · Jawa Tengah | 35 | 3.285.430 | 3.285.480 | +50 |
| 34 · DI Yogyakarta | 5 | 408.870 | 408.880 | +10 |
| 35 · Jawa Timur | 38 | 3.712.230 | 3.712.210 | -20 |
| 36 · Banten | 8 | 746.730 | 746.740 | +10 |
| 51 · Bali | 9 | 162.010 | 162.010 | 0 |
| 52 · Nusa Tenggara Barat | 10 | 628.500 | 628.520 | +20 |
| 53 · Nusa Tenggara Timur | 22 | 1.037.640 | 1.037.660 | +20 |
| 61 · Kalimantan Barat | 14 | 313.370 | 313.370 | 0 |
| 62 · Kalimantan Tengah | 14 | 146.710 | 146.710 | 0 |
| 63 · Kalimantan Selatan | 13 | 165.410 | 165.440 | +30 |
| 64 · Kalimantan Timur | 10 | 200.640 | 200.650 | +10 |
| 65 · Kalimantan Utara | 5 | 40.540 | 40.560 | +20 |
| 71 · Sulawesi Utara | 15 | 164.780 | 164.780 | 0 |
| 72 · Sulawesi Tengah | 13 | 345.060 | 345.080 | +20 |
| 73 · Sulawesi Selatan | 24 | 669.630 | 669.630 | 0 |
| 74 · Sulawesi Tenggara | 17 | 293.470 | 293.480 | +10 |
| 75 · Gorontalo | 6 | 150.600 | 150.610 | +10 |
| 76 · Sulawesi Barat | 6 | 148.060 | 148.050 | -10 |
| 81 · Maluku | 11 | 281.540 | 281.560 | +20 |
| 82 · Maluku Utara | 10 | 77.850 | 77.870 | +20 |
| 91 · Papua | 9 | 165.980 | 165.990 | +10 |
| 92 · Papua Barat | 7 | 98.460 | 98.460 | 0 |
| 93 · Papua Selatan | 4 | 100.610 | 100.620 | +10 |
| 94 · Papua Tengah | 8 | 321.280 | 321.290 | +10 |
| 95 · Papua Pegunungan | 8 | 300.060 | 300.070 | +10 |
| 96 · Papua Barat Daya | 6 | 97.510 | 97.510 | 0 |

#### Bukti uji tersensor dan batas presentasi

- [TERVERIFIKASI: T0–T1] Salinan Git terisolasi, Node 26.15.0, dependensi dari instalasi sementara dengan lockfile identik. TypeScript lulus sebelum dan sesudah. `node --import tsx --test blockchain/tests/povertyMapping.test.ts` dari backend naik dari 3/3 ke 7/7. `npm test` naik dari 148/148 ke 152/152, tanpa tes dilewati.
- [TERVERIFIKASI: npm run seed:poverty -- --db pada SQLite sementara baru] Impor 38 dan 514, integrity_check ok. Hitung independen dengan Decimal dari JSON dan SQL berikut. Perbandingan per kode dengan basis Git menunjukkan 552 baris tetap identik di luar metadata sumber. Populasi dan sumber sesuai dengan SQLite.
- [TERVERIFIKASI: curl lokal dengan sesi uji] Impor tanpa token 401, USER 403, AMIL dengan daftar kosong 400, AMIL dengan 552 baris 200.
- [TERVERIFIKASI: T7 peta melalui pengujian backend] Cakupan data kosong, nama ambigu, batas tahun WIB, pencabutan, pembagi terpisah untuk semua wilayah dan penanda simulasi. Tampilan browser belum diuji.

```sql
SELECT level, COUNT(DISTINCT region_code), COUNT(source_url), SUM(poor_population)
FROM poverty_stats GROUP BY level;
```

**Presentasi.** Pilih satu tingkat untuk setiap total dan pembagi. Jangan jumlahkan kedua tingkat atau memakai data cadangan sebagai angka Maret 2026. Sebutkan cakupan parsial dan selisih yang belum dijelaskan. Skor, target dan saran alokasi merupakan simulasi. Jangan gunakan hasil ini untuk menetapkan hak penerima atau menyimpulkan dampak. Reviewer B perlu memeriksa sumber, hitungan dan risiko tersisa sebelum D0.

### AU2 #26 · Bukti lokal dan rencana T7 autentikasi

[TERVERIFIKASI: git archive 1caa21c075e2c02a54b247d4aa8215e5e930f0e3 backend, T1, 18 Desember 2026] Node 26.15.0, SQLite sementara, Express loopback, Supabase simulasi. Cache offline tidak lengkap dan instalasi pertama belum memuat modul native. Setelah npm ci dan pembangunan ulang sqlite3 di salinan sementara, manifest dikembalikan ke versi Git. Tidak ada perubahan dependensi di repo.

| Pemeriksaan | Hasil tersensor |
|---|---|
| npm test pada basis | 148/148 lulus |
| Regresi sebelum perbaikan | 21/22 lulus. Provider gagal logout global setelah reset, API menjawab 200 padahal diharapkan 503. |
| Kandidat AU2, npx tsc --noEmit dan npm test | Kompilasi lulus, 149/149 lulus, 0 dilewati |
| node --import tsx --test blockchain/tests/{phaseTwo,supabaseAuth,profile}.test.ts (Bash dari backend) | 22/22 lulus. Reset normal 200, kegagalan logout global 503, sesi lokal lama 401 pada keduanya. PKCE salah dan pemakaian ulang ditolak. MFA, pemasangan ulang dan profil diuji dengan simulasi. |

Jika logout global gagal setelah sandi berubah, jangan ulangi reset otomatis. Eskalasikan ke operator untuk memeriksa pencabutan di provider. Respons lokal tidak membuktikan semua token provider telah berakhir.

**T7 tertunda.** Anggota A perlu izin staging dan pengiriman email khusus. Reviewer B memeriksa bukti berikut sebelum D0.

1. Cocokkan akun fiktif, kotak masuk yang disetujui, domain pengirim, SMTP, templat aktif, Site URL dan daftar redirect dengan origin staging. Hentikan jika ada tujuan produksi atau tujuan yang belum disetujui.
2. Daftar dan konfirmasi melalui kotak masuk uji. Catat penerimaan dan kecocokan tujuan akhir. Login baru harus mendapat USER. Ubah kontak sendiri, pastikan role tetap dan akses staf ditolak.
3. Pertahankan dua sesi uji. Coba pemulihan di browser berbeda, tautan rusak, kedaluwarsa dan sudah dipakai. Pastikan sandi tidak berubah pada penolakan. Gunakan permintaan baru untuk reset sah di browser asal. Periksa sesi lama dan tiket lama ditolak, refresh provider gagal dan reset tidak membuat sesi aplikasi.
4. Ulangi untuk ADMIN dan AUDITOR lokal serta email sesuai jenis login. Uji MFA salah, benar dan pemakaian ulang. Setelah reset email, login tetap meminta MFA. Periksa kontak tidak mengubah wewenang.
5. Simpan hanya SHA, waktu, alias akun, role, skenario, hasil harapan dan aktual, status HTTP, keputusan petugas dan review. Jangan lampirkan pesan email, alamat, tautan, kode, token, cookie, QR atau log mentah.

#### Draf pemulihan MFA · menunggu persetujuan dua petugas

- Jika cadangan tersedia, pemilik memasangkannya melalui tantangan MFA dan membuktikan penguasaan autentikator baru. Pastikan cadangan lama tidak dapat digunakan kembali.
- Jika autentikator dan cadangan hilang, petugas pertama membuka insiden terbatas, memverifikasi identitas melalui prosedur organisasi yang sudah disetujui dan mencatat permintaan tanpa rahasia. Kontak profil dan keberhasilan reset sandi tidak cukup untuk memberi akses.
- Petugas kedua secara independen memeriksa identitas, akun, mandat serta risiko pengambilalihan. Catat dua keputusan terpisah. Bila bukti kurang atau tidak ada mekanisme pemulihan resmi yang diaudit, hentikan pemulihan dan eskalasikan ke penanggung jawab keamanan. Jangan menghapus faktor lewat SQL, menurunkan role atau menonaktifkan MFA.
- Hanya setelah mekanisme dan izin tersedia, uji pencabutan sesi serta tiket, pemasangan ulang oleh pemilik dan penolakan faktor lama di staging. Kedua petugas memeriksa audit, role tetap, login baru wajib MFA dan pemberitahuan lewat kanal tepercaya sebelum menutup insiden. Jika pemeriksaan gagal, pertahankan status terblokir.

#### AU2 · Audit backend lokal 20 Desember 2026

[TERVERIFIKASI: basis `8cf8af7544845d5c33952bee2d049c376d985608`, `backend/blockchain/tests/recoveryOrigin.test.ts`, curl loopback] Semua panggilan autentikasi eksternal disimulasikan.

- Baseline autentikasi 22/22. Sebelum perbaikan, simulasi mode staging menerima origin HTTP lokal (202). Setelah perbaikan, konfigurasi yang sama menghasilkan 503 tanpa permintaan ke provider atau cookie pemulihan.
- `AUTH_REDIRECT_ORIGIN` memuat skema, host dan port opsional. Garis miring penutup boleh ada. Tolak kredensial, path tambahan, query dan fragmen. HTTP hanya berlaku untuk localhost atau 127.0.0.1 dalam mode development atau test eksplisit. Konfigurasi tanpa mode memerlukan HTTPS.
- Dua belas kasus dalam satu tes HTTP. Curl menghasilkan 202 untuk HTTPS sah dengan provider simulasi, 400 untuk input kosong dan 401 untuk identitas tanpa sesi. Permintaan pemulihan bersifat publik. Uji role tetap ada di suite MFA.
- [TERVERIFIKASI: Node 26.15.0, npx tsc --noEmit, npm test] Kompilasi lulus. Arsip awal hanya berisi backend sehingga satu tes ABI gagal membaca sumber kontrak (164/165). Setelah menyertakan sumber kontrak dari SHA yang sama, suite kandidat lulus 7/7 operasi dan 159/159 inti. Tidak ada deploy atau transaksi.
- Untuk pengulangan berizin, periksa origin HTTPS non-loopback milik tim, tujuan reset yang sama di daftar izin provider dan cookie Secure melalui proksi. [TERVERIFIKASI: `backend/blockchain/utils/authSession.ts:34–36`] Cookie Secure memerlukan NODE_ENV=production. Pisahkan host, akun dan data staging dari produksi. Validasi format origin tidak membuktikan kepemilikan domain atau pengiriman email.
- Keputusan SOP kehilangan autentikator dan cadangan masih tertunda. Catat ID insiden tersensor, dua keputusan independen, waktu, hasil pencabutan sesi dan tiket, bukti pemasangan ulang serta keputusan Reviewer B. Tanpa mekanisme resmi dan kedua persetujuan, hentikan pemulihan. Pengujian lokal ini tidak memenuhi T7 staging.

#### Bukti uji live parsial pada tenant Supabase aktif (tersensor · `108bbbf`)

[TERVERIFIKASI: basis 108bbbf, DB SQLite sementara terisolasi + Express loopback + tenant Supabase aktif, 19 Desember 2026 02:49–03:02 WIB] Seluruh rahasia, alamat email, kata sandi, tautan, kode PKCE, cookie, dan token disensor; tidak ada data yang ditulis ke `backend/database.sqlite` aktif.

| Waktu (WIB) | Alias & Role | Skenario | Harapan | Aktual (HTTP / Hasil) | Status |
|---|---|---|---|---|---|
| 02:49 | N/A | Audit templat `confirmSignup.html` & `resetPassword.html` + probe baca-saja `/auth/v1/settings` | `{{ .ConfirmationURL }}` ada, `0` `<script>`/`localhost`, `/auth/v1/settings` `200`, `email=true`, `mailer_autoconfirm=false` | `200`, `email_provider_enabled=true`, `disable_signup=false`, `mailer_autoconfirm=false`; catatan: `AUTH_REDIRECT_ORIGIN` masih `http:` loopback lokal | Lulus (origin lokal) |
| 02:49 | N/A | Suite regresi terarah `auth`, `phaseTwo`, `supabaseAuth`, `profile` pada `108bbbf` | Semua lulus | **38/38 lulus** (`1,99 dtk`) | Lulus |
| 02:54 | `uji_email_1` (`USER`) | Login akun email terkonfirmasi → `/api/auth/me` → cek rute staf | `200` (`USER`), `/api/transactions` & `/api/admin/overview` `403` | `200` (`USER`), `403` / `403` | Lulus |
| 02:54 | `uji_email_1` (`USER`) | `GET`/`PATCH /api/auth/profile` live ke metadata Supabase + cek `audit_logs` | `200`, role tetap `USER`, rute staf tetap `403`, `0` PII di `audit_logs` | `200`, role `USER`, `403`, `AUDIT_PII_LEAKED=false` | Lulus |
| 02:54 | `uji_email_1` (`USER`) | 2 sesi paralel aktif (`s1`, `s2`), `POST /api/auth/forgot-password`, reset lintas browser (tanpa cookie PKCE) & kode rusak di browser asal | `s1/s2=200`, `forgot-password=202` + cookie PKCE + email diterima, reset ilegal `400`, sesi/sandi utuh | `s1/s2=200`, `202` + email diterima di kotak masuk uji (dikonfirmasi 02:58 WIB), reset lintas browser `400`, kode rusak `400`, `s1/s2=200` | Lulus |
| 02:56 | `uji_email_1` (`ADMIN`/`AUDITOR` email) & `au2_local_{admin,auditor}` | Login wajib MFA, tiket pending, TOTP salah, TOTP sah (Base32 `otpauth://`), replay TOTP, kode cadangan + ganti faktor + tolak cadangan lama, edit profil | `202`, pending `401`, salah `401`, sah `200`, replay `401`, cadangan `202→200→401`, role tetap | Seluruh 4 peran lulus (`202/401/401/200/401/202/200/401`) | Lulus |
| 03:02 | `uji_email_1` (`USER` & `AUDITOR` pasca reset sandi nyata) | Login sandi lama vs sandi baru, preservasi faktor MFA, `POST /api/auth/logout`, dan cek pencabutan token provider pada 2 sesi pra-reset | Sandi lama `401`, sandi baru `200`/`202` (MFA utuh), logout `200→401`, refresh token lama ditolak provider (`2/2`) | Sandi lama `401`, sandi baru `200` (`USER`) & `202` (`AUDITOR`, faktor lama utuh tanpa setup baru), logout `200→401`; **catatan:** 2 sesi pra-reset masih aktif di provider (`0/2` ditolak) saat reset terjadi di luar sesi server sementara yang memicu `scope=global` | Sebagian (temuan dicatat) |
| 03:08 | `uji_email_1` (`USER`, live Supabase + UI `/reset-password`) | Pembersihan query URL oleh `PasswordRecovery.tsx`, penolakan tautan kedaluwarsa/terpakai (`error_code=otp_expired`), dan panggilan live `logoutEmail(token, true)` (`POST /auth/v1/logout?scope=global`) terhadap 2 sesi paralel (`s1`, `s2`) + `s3` | Tautan `otp_expired` ditolak UI tanpa mengubah sandi, URL `/reset-password` dibersihkan, `scope=global` sukses menolak seluruh access & refresh token lama (`2/2` + `s3`) | `PasswordRecovery.tsx` membersihkan query via `replaceState` & menolak tautan `otp_expired`; `GLOBAL_LOGOUT_API_CALL` sukses; **`oldAccessRejected=2/2`**, **`oldRefreshRejected=2/2`**, **`s3RefreshRejected=true`** | Lulus |

**Status `#26 AU2` tetap tertunda (`In Progress`):** seluruh alur teknis auth/email/MFA/`scope=global` sudah terverifikasi live pada tenant Supabase aktif (origin lokal), namun penutupan resmi masih menunggu (1) pengulangan pada origin **staging HTTPS** (bukan `http:` loopback) dan (2) persetujuan **SOP pemulihan MFA 2 petugas** + review Anggota B.

#### AU2 #26 · Audit kompatibilitas Railway dan PostgreSQL lokal

[TERVERIFIKASI: 6e1e2e7, Node 26.15.0, PostgreSQL 18.7] Dari backend, `tsc --noEmit` lulus, `npm test` 186/186 (7 operasi + 179 inti), `npm run test:postgres` 27/27. Subset phaseTwo, profile, supabaseAuth dan runtimeDatabase 30/30, termasuk dalam regresi. Tidak mengakses staging.

- **Reset sandi terblokir pada konfigurasi hosted.** [TERVERIFIKASI: backend/blockchain/models/runtimeDatabase.ts:13–21,41–70 dan backend/blockchain/utils/supabaseAuth.ts:96–111] Mode staging mengunci origin frontend, CORS dan redirect ke loopback HTTP. Dalam proses lokal terisolasi, panggil requestPasswordRecovery dengan origin tersebut dan fetch simulasi penghitung. Hasil 503 sebelum panggilan provider (0). HTTP loopback hanya diterima pada development/test. Mengganti redirect saja ke HTTPS ditolak saat startup. Sepakati origin frontend HTTPS dengan owner, selaraskan validasi ketiga origin dan daftar redirect provider, periksa cookie Secure serta CSRF, pertahankan pembatasan proxy. Jangan melonggarkan validasi HTTP.
- **MFA serentak.** [TERVERIFIKASI: backend/blockchain/tests/phaseTwo.test.ts:95–105, backend/blockchain/controllers/mfaController.ts:99–110, backend/blockchain/models/postgresAdapter.ts:21–36,159] Eksperimen terpisah di salinan sementara. Gunakan cluster Unix socket tanpa TCP, DB baru per kasus, peran zc_backend dan backend/blockchain/models/postgresSchema.sql sesuai harness integrasi. Ganti fixture SQLite pada salinan phaseTwo, profile dan supabaseAuth dengan PostgresDatabase. Provider disimulasikan. Dari 22 kasus, 17 lulus, 4 gagal, 1 dilewati karena trigger RAISE khusus SQLite pada backend/blockchain/tests/profile.test.ts:104. Dua verifikasi simultan dengan tiket dan kode sama menghasilkan 200/503 alih-alih 200/401 pada ADMIN dan AUDITOR lokal maupun email. PostgreSQL mencatat empat konflik serialisasi. Tidak terlihat dua respons sukses. Pernyataan uji setelah kegagalan tersebut belum dievaluasi pada empat kasus ini.

#### AU2-02 · Verifikasi MFA serentak pada PostgreSQL

[TERVERIFIKASI: perubahan lokal berbasis 6e1e2e7, backend/blockchain/tests/postgresConcurrencyCases.ts, runMfaRaces] Dari backend dengan biner PostgreSQL lokal, jalankan `npm run test:postgres`. Harness membuat cluster sementara tanpa TCP. Uji menahan penulisan faktor hingga dua transaksi menunggu lock setelah membaca tiket yang sama. Provider email disimulasikan.

- Sebelum perbaikan, keempat kombinasi ADMIN/AUDITOR dan lokal/email memberi 200 dan 503. Setelah perbaikan semuanya memberi 200 dan 401. Respons gagal tidak menerbitkan cookie sesi, tiket yang diulang ditolak, satu sesi aktif dapat mengakses rute privat dan satu audit MFA_ENROLLED tercatat.
- Verifikasi mengulang seluruh transaksi lokal hanya untuk SQLSTATE 40001, maksimal tiga percobaan termasuk yang pertama. Tiket dibaca ulang pada setiap percobaan. Pengiriman respons berada di luar transaksi. Tidak ada panggilan provider dalam operasi yang diulang.
- `tsc --noEmit` lulus, `npm test` 186/186 (7 + 179), `npm run test:postgres` 32/32 termasuk satu induk dan empat subtes baru, tanpa kasus dilewati. Cakupan konkurensi baru terbatas pada pemasangan faktor. T7 HTTPS, AU2-01, SOP dua petugas dan review B masih tertunda.

### SE3 #27 · Bukti live bucket privat Supabase Storage, matriks 5 peran & fallback lokal

[TERVERIFIKASI: basis 083d859, Supabase MCP execute_sql/get_advisors, T1 proofStorage+upload 17/17, dan uji live DB sementara terisolasi terhadap bucket privat `zakat-proofs-staging`, 19 Desember 2026 03:22–03:35 WIB] Seluruh kunci rahasia server Storage, URL proyek, token, dan cookie disensor; tidak ada data yang ditulis ke `backend/database.sqlite` aktif dan tidak ada objek remote yang dihapus.

| Skenario (`TASKS.md` SE3) | Harapan | Aktual terverifikasi | Status |
|---|---|---|---|
| T1 `proofStorage.test.ts` + `upload.test.ts` pada `083d859` | Semua lulus | **17/17 lulus** (`1,17 dtk`) | Lulus |
| Kebijakan bucket privat `zakat-proofs-staging` & RLS (`storage.buckets`/`storage.objects`) | `public=false`, limit 5 MB, MIME `jpeg/png/pdf`, RLS aktif, `0` policy publik/`anon`/`authenticated` | `public=false`, `file_size_limit=5242880`, `allowed_mime_types=['image/jpeg','image/png','application/pdf']`, `rls_enabled=true` (keduanya), `0` policy publik, `0` temuan Storage di `get_advisors(security)` | Lulus |
| `/health/ready` & unggah PNG sintetis 1×1 piksel oleh `AMIL` (`POST /api/transactions`) | `storage=ok`, `201`, nama `/uploads/sb-[32-hex].png`, SHA-256 cocok | `/health/ready` `200` (`storage=ok`), `POST /api/transactions` `201`, nama `sb-...png` valid, `file_hash` cocok 100%, objek nyata tercatat di `storage.objects` | Lulus |
| Akses langsung ke objek nyata `sb-...png` di Supabase Storage (tanpa backend) | URL publik, `anon`, JWT `USER` ditolak; daftar objek `USER` kosong `[]` | `publicUrl=400`, `anonDirect=400`, `userJwtDirect=400`, `userJwtListEmpty=true` (`[]` meski ada 3 objek nyata di bucket) | Lulus |
| Matriks 5 peran via backend (`/uploads/<remote>`, `/uploads/<arsip-lokal>`, `GET /api/proofs/orphans`) | Anonim `401/401/401`, `USER` `403/403/403`, `AMIL` `200/200/403`, `AUDITOR` `200/200/200`, `ADMIN` `200/200/200` + `Cache-Control: private, no-store` + SHA-256 byte cocok | Persis sama: Anonim `401/401/401`, `USER` `403/403/403`, `AMIL` `200/200/403`, `AUDITOR` `200/200/200`, `ADMIN` `200/200/200`; `Cache-Control: private, no-store`; SHA-256 byte remote & lokal cocok 100% | Lulus |
| Verifikasi hash bukti remote live (`PATCH /api/proofs/verify/:id` oleh `AUDITOR`) | `200`, hash byte remote diverifikasi | **`200`** (`APPROVED`) | Lulus |
| Audit objek yatim baca-saja (`GET /api/proofs/orphans`, 2× panggil) | `readOnly=true`, deteksi yatim lokal & remote, `0` objek dihapus | `200`, `readOnly=true`, `localOrphansCount=1`, `remoteChecked=true`, `remoteTotalBefore=3` === `remoteTotalAfter=3` (`remoteReferenced=1`, `2` yatim remote terdeteksi, `remoteMissingCount=0`, **`0` penghapusan**) | Lulus |
| Simulasi kegagalan penyimpanan (bucket tidak valid) & fallback parameter | `GET /api/proofs/orphans` `503`, `?includeRemote=false` tetap `200` | `badBucketOrphansHttp=503`, `includeRemoteFalseFallbackHttp=200` | Lulus |
| Latihan kembali ke penyimpanan lokal (`PROOF_STORAGE_DRIVER`: `supabase -> local`) | Unggahan baru tersimpan lokal (`201`), arsip lokal lama + bukti remote historis + bukti lokal baru semuanya terbaca `200` tanpa mengubah `proof_url` | `newLocalUploadHttp=201` (`newUploadIsLocal=true`), `readLegacyLocal=200`, `readHistoricalRemote=200`, `readNewLocal=200`, `0` perubahan `proof_url` | Lulus |

**Catatan akhir `#27 SE3`:** Seluruh kriteria teknis Storage privat, perbandingan akses langsung vs backend, audit objek yatim baca-saja, simulasi gagal, dan latihan kembali ke lokal telah lulus live pada bucket privat `zakat-proofs-staging`; tersisa hanya peninjauan independen oleh reviewer kedua untuk D0.

### OP3 #32 · Latihan rilis, uji beban ringan & rollback terisolasi

#### OP3 · Regresi backend dan dua versi lokal, 21 Desember 2026

[TERVERIFIKASI: basis kandidat `56db171561c949e2c3fc1ce31126dcc66ec0d8c9`, pembanding `8cf8af7544845d5c33952bee2d049c376d985608`, Node 26.15.0, SQLite sementara, Express loopback dan stub JSON-RPC]

| Pemeriksaan | Bukti tersensor |
|---|---|
| Baseline tanpa patch | TypeScript lulus, OP3 2/2, backend 169/169. |
| Kandidat | TypeScript lulus, OP3 8/8, backend 175/175 (7 operasi dan 168 inti, 0 dilewati). Enam kasus baru mempertahankan isi DB dan berkas bukti kandidat tanpa menerbitkan target pemulihan. |
| Penolakan baru | Sidik jari kunci berbeda, berkas bukti hilang, manifest tanpa bukti yang dirujuk DB, DB terpotong, DB hilang, serta pelanggaran FK sintetis meskipun checksum DB cocok. |
| Latihan lintas versi | Satu skenario tambahan dijalankan terpisah dengan kedua arsip. Skema awal dari versi pembanding, 24 baca dan 6 callback identik pada kandidat menghasilkan 30 respons 200, satu kenaikan saldo dan satu event tambahan. P95 gabungan 219,7 ms. |
| Pemulihan | Server versi pembanding membuka hasil pemulihan. Waktu sejak awal pemulihan hingga readiness 200 sebesar 984,7 ms pada pengulangan terakhir (sasaran DB1 ≤ 15 menit). Health dan daftar distribusi publik 200. Jumlah baris tujuh tabel, saldo, daftar hash transaksi dan isi bukti cocok dengan snapshot. |

Helper latihan memeriksa sidik jari kunci, checksum DB dan bukti, integritas SQLite, foreign key, hubungan bukti lokal dengan laporan dan inventaris. Pemeriksaan DB bersifat baca-saja. Salinan dibuat di direktori baru dan diperiksa ulang sebelum server beralih. DB dan bukti kandidat tetap tersedia. Manifest berada di memori proses tes. Pencocokan sidik jari tidak menguji dekripsi seluruh data.

**Batas hasil.** Snapshot dibuat tanpa penulis aktif. Saldo setelah pemulihan kembali dari 750.000 ke 500.000 sesuai snapshot. Event kandidat setelah snapshot tidak ikut dipulihkan. Jangan menyimpulkan RPO nol untuk transaksi setelah snapshot. Sebelum latihan staging, sepakati penghentian tulis dan rekonsiliasi event yang masuk sesudah snapshot bersama Reviewer B. Waktu lokal mengecualikan instalasi dan pergantian infrastruktur. Hasil hanya mencakup SQLite, berkas lokal dan dua versi backend dalam satu proses uji. Tidak ada provider aktif, PostgreSQL, Storage jarak jauh atau transaksi chain.

#### OP3 · Rekonsiliasi pascasnapshot pada SQLite sementara

[TERVERIFIKASI: basis PR #67 `bca87d9`, backend/blockchain/tests/op3PostSnapshot.test.ts, 21 Desember 2026] Dua skenario terpisah memakai donasi dan sesi pembayaran yang sudah ada dalam snapshot dengan status PENDING. Hanya hasil pembayaran yang tiba kemudian. Kandidat menerima satu notifikasi sintetis. Setelah rollback ke lokasi baru, pemeriksaan kesiapan HTTP 200 tetap menyisakan satu event yang hilang dalam kedua kasus.

| Hasil provider simulasi | Saldo kandidat | Saldo setelah rollback | Saldo setelah pengiriman ulang | Status akhir pembayaran dan donasi |
|---|---:|---:|---:|---|
| SUCCESS | Rp750.000 | Rp500.000 | Rp750.000 | CONFIRMED |
| FAILED | Rp500.000 | Rp500.000 | Rp500.000 | FAILED |

1. Bandingkan event berdasarkan identitas provider, donasi, sesi, hasil dan nominal donasi. Periksa juga status kedua tabel, saldo, jumlah baris, audit, hash laporan dan isi berkas bukti. Saldo saja tidak mendeteksi event FAILED yang hilang.
2. Tanda tangan salah ditolak 401. Nominal salah dan identitas event yang sudah dimiliki donasi lain ditolak 409. Inventaris hasil rollback tetap sama dengan snapshot.
3. Dalam setiap skenario, provider simulasi mengirim enam notifikasi bertanda tangan secara serentak ke endpoint aplikasi. Satu diproses dan lima dikenali sebagai duplikat. Satu pengiriman tambahan juga dikenali sebagai duplikat. Hasil akhir menambahkan tepat satu event dan satu catatan audit terhadap snapshot. Inventaris bisnis cocok dengan kandidat dan sumber tetap utuh.

[TERVERIFIKASI: Node 26.15.0, npx tsc --noEmit, node --import tsx --test dan npm test] Kompilasi lulus. Baseline OP3 8/8, kandidat OP3 10/10, gabungan OP3 dan tes integritas serta webhook pembayaran 28/28. Backend 177/177 (7 operasi dan 170 inti), 0 dilewati. Dua skenario baru juga lulus 2/2 secara terpisah dengan versi pemulihan `8cf8af7`. Gunakan angka dari masing-masing eksekusi secara terpisah karena cakupannya beririsan. Pengujian lokal menggunakan kembali dependensi sementara setelah memastikan lockfile masing-masing versi identik.

**Batas.** Perbandingan inventaris bersifat baca-saja. Perubahan status hanya melalui endpoint lokal. Simulasi mengasumsikan data notifikasi yang tepercaya tersedia untuk pengiriman ulang. Pengujian ini tidak memulihkan sesi atau donasi yang baru dibuat sesudah snapshot, tidak membuktikan kemampuan pengiriman ulang provider nyata, dan tidak memasang mekanisme rekonsiliasi otomatis pada produksi. Jangan menggunakan notifikasi atau rahasia produksi untuk latihan.

**Mengulang dari root Git** setelah patch tersimpan di HEAD. Gunakan shell Bash bersih seperti T0. Gunakan hanya kedua arsip tepercaya. Saat pengujian dengan npm 12.2.3, skrip instalasi sqlite3, bcrypt dan esbuild diizinkan hanya pada manifest sementara sebelum npm ci. Manifest dikembalikan ke versi Git sebelum tes. Tanpa `OP3_COMPARE_PREVIOUS=1`, tes rutin memakai satu versi aplikasi. Hentikan bila pembanding tidak tersedia.

```bash
(
  set -euo pipefail
  umask 077
  d=$(mktemp -d)
  mkdir "$d/prior"
  git archive HEAD backend blockchain | tar -x -C "$d"
  git archive 8cf8af7544845d5c33952bee2d049c376d985608 backend | tar -x -C "$d/prior"
  for w in "$d/backend" "$d/prior/backend"; do
    (cd "$w" && npm ci --no-audit --no-fund && node -e "require('sqlite3')")
  done
  cd "$d/backend"
  export NODE_ENV=test DATABASE_PATH=:memory: UPLOAD_DIR="$d/test-uploads"
  export PROOF_STORAGE_DRIVER=local BLOCKCHAIN_RPC_URL=http://127.0.0.1:1 BLOCKCHAIN_PRIVATE_KEY=''
  npx tsc --noEmit
  node --import tsx --test blockchain/tests/op3ReleaseRollbackDrill.test.ts blockchain/tests/op3PostSnapshot.test.ts
  OP3_COMPARE_PREVIOUS=1 node --import tsx --test blockchain/tests/op3PostSnapshot.test.ts
  OP3_COMPARE_PREVIOUS=1 node --import tsx --test --test-name-pattern="isolated release upgrade" blockchain/tests/op3ReleaseRollbackDrill.test.ts
  npm test
)
```

#### Riwayat 19 Desember 2026 · metode lama telah diganti dengan pemulihan ke lokasi baru

[TERVERIFIKASI: basis f2be023, backend/blockchain/tests/op3ReleaseRollbackDrill.test.ts, 19 Desember 2026] Latihan dijalankan pada salinan terisolasi (direktori sementara SQLite WAL + arsip bukti lokal + stub JSON-RPC sehat + server HTTP Express loopback `127.0.0.1` nyata, tanpa menyentuh server staging/produksi, dana nyata, atau jaringan publik).

| Pemeriksaan terisolasi | Perintah / Skenario | Hasil terverifikasi |
|---|---|---|
| Latihan rilis + beban ringan + rollback | `cd backend && npx tsc --noEmit && NODE_ENV=test node --import tsx --test blockchain/tests/op3ReleaseRollbackDrill.test.ts` | **2/2 lulus** (skenario rilis→beban→rollback serta gerbang kesiapan & tolak bukti rusak); suite backend penuh **163/163 lulus** |
| Snapshot terkoordinasi pra-rilis (`v1`) | `sqlite3 .backup` + salin `uploads/` + manifest SHA-256 + sidik jari kunci (tanpa rahasia) | `campaigns.current_amount=500000`, `donations=2`, `payments=2`, `payment_events=1`, `transactions=1`, `audit_logs=1`, `proofs=1` |
| Uji beban ringan & idempotensi kandidat (`v2`) | Probe `/health/ready` (`200 ready`) sebelum & sesudah burst 24 permintaan baca serentak (`/health`, `/api/public/transparency`, `/api/public/distributions`, `/api/campaigns`) + 6 callback `POST /api/payments/webhook` bertanda tangan identik serentak | **0 respons `5xx`**, seluruh 30 permintaan `200`, saldo kampanye naik tepat sekali (`500000 -> 750000`), `payment_events` bertambah tepat 1 (`1 -> 2`), **0 duplikasi saldo/event** |
| Penghentian bersih & rollback ke `v1` | Hasil historis simulasi pemulihan snapshot SQLite dan bukti `v1` → `PRAGMA integrity_check=ok` & `foreign_key_check=0` → boot `v1` & cek `/health/ready` (`200`) | **Paritas 100%** dengan baseline `v1` (`0` duplikasi pembayaran, laporan, objek bukti, atau hash on-chain; SHA-256 bukti & `tx_hash` terkonfirmasi utuh); total durasi rollback jauh di bawah target RTO `DB1` (`≤ 15 menit`) |
| Gerbang pra-cutover & bukti snapshot rusak | Kandidat tanpa `JWT_SECRET` / `storage=misconfigured` → `/health/ready` `503` (sedangkan `/health` tetap `200`); 1 byte diubah pada bukti snapshot → rollback menolak sebelum menyentuh target | **Fail-closed lulus** (cutover tertahan & korupsi bukti terdeteksi deterministik) |

**Batas kejujuran (`D0`):** Simulasi terisolasi di atas **tidak** menggantikan latihan rilis dan rollback pada host staging berizin (`T7` lintas layanan nyata, reverse proxy HTTPS/TLS, kapasitas beban staging, serta review independen Anggota B). Status rilis ke staging/produksi tetap **TUNDA (HOLD)** — lihat keputusan rinci di [HANDOVER.md](HANDOVER.md).
