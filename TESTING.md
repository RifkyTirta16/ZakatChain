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

**Rencana uji lengkap.** Hentikan penulisan demo, cocokkan snapshot DB dengan manifest hash berkas, versi objek privat dan referensi versi kunci di brankas. Pulihkan ke lokasi baru yang tidak terhubung ke provider aktif. Buka draf dan bukti sintetis, bandingkan hitungan, hash dan hak akses, ukur durasi serta kehilangan maksimum. Uji migrasi dua kali pada salinan. Jangan menyalin hanya file utama saat WAL aktif. Jangan memulihkan ke DB sumber.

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
