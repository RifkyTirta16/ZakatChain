# Phase 4.5 · DB-01 dan DB-02 — Audit backend sebelum PostgreSQL dan Sepolia

20 Desember 2026 · Audit baca-saja dan simulasi sintetis terisolasi · Ruang lingkup D0, DB1, CH2, OP1–3, AU2, SE3 di `TASKS.md`. DB-01 adalah nama langkah roadmap, terpisah dari kartu DB1 (pemulihan).

**Keputusan pengguna** — Pertahankan arsip lokal terpisah. Gunakan data sintetis baru untuk staging dan demo Sepolia. Jangan masukkan akun, sesi, bukti, laporan, receipt atau antrean lokal ke staging. Laporan lama yang bermasalah tetap menjadi bahan investigasi. Tidak ada persetujuan untuk menimpa hash atau menandai ulang status.

**Rekomendasi** — Uji awal DB-02 lulus. Lanjutkan dengan pengujian driver dan skema terisolasi setelah persetujuan. Tunda penggunaan PostgreSQL aktif dan pengiriman ke Sepolia. Tujuan akhirnya adalah satu proses Vite lokal, dengan Express di server HTTPS, Supabase untuk database, Auth dan Storage privat, serta RPC Sepolia untuk kontrak. Blockchain membuktikan pencatatan hash. Pemeriksaan penyaluran di dunia nyata tetap tanggung jawab auditor.

## 1. Bukti awal

[TERVERIFIKASI: git rev-parse, git diff --exit-code, T1 dan T3] Kode yang diuji di `4f7f7f491e36eb6ad3f5c88125741e95902ae928` identik dengan `origin/main` setelah PR #62 di `8cf8af7544845d5c33952bee2d049c376d985608`. Tree `d84be12326ed2f5b145fd9ecfb3db7432a2d3e09`.

| Pemeriksaan | Hasil | Batas bukti |
|---|---|---|
| T1 di salinan git archive, Node 24, tanpa konfigurasi privat, SQLite sementara | `cd backend && npx tsc --noEmit && npm test` lulus 7 operasional dan 158 inti, 0 dilewati | Termasuk uji HTTP, konkurensi webhook, rollback audit, CH2, DB1 dan OP3 lokal. Belum dengan driver PostgreSQL |
| T3 di salinan yang sama | `cd blockchain && npx hardhat compile --force && npm test` lulus 27/27 | Hardhat dalam memori. Belum menguji alamat, bytecode atau receipt publik |
| Supabase MCP list_projects dan list_tables | Proyek yang dipilih aktif, PostgreSQL 17. Tidak ada tabel yang dikembalikan pada skema public, app, private | Hanya metadata tiga skema, tanpa kesimpulan tentang skema lain, RLS atau izin koneksi server |
| SQLite baca-saja pada `backend/database.sqlite` | 16 tabel, 26 indeks bernama di luar sqlite_*, 6 trigger, 1 view. quick_check ok, foreign_key_check 0 pelanggaran | Hanya berkas di path ini. Tidak memeriksa isi `backend/.env` untuk mencari target runtime lain |
| Pemeriksaan agregat lokal | 33 event pembayaran. Indeks unik provider_tx_id tersedia, 0 kelompok ID non-NULL duplikat. 0 tautan transaksi ke kampanye/mustahik yang hilang. 0 nominal pecahan atau melampaui rentang integer aman JS pada transaksi, alokasi, donasi, pembayaran dan nominal kampanye | Tidak membuktikan kebenaran nominal atau kelengkapan riwayat |

### Laporan lokal tidak boleh masuk antrean Sepolia

[TERVERIFIKASI: backend/blockchain/utils/recordIntegrity.ts:27–108, backend/blockchain/utils/proofStorage.ts:40–47,153–158] Pemeriksaan dengan koneksi SQLite readOnly, `checkRecord`, `canRegisterReport` dan pembacaan digest berkas di `backend/uploads/`. Status blockchain di bawah berasal dari SQLite saja.

| Jumlah | Status lokal | Bukti | Hasil integritas | Registrasi baru |
|---:|---|---|---|---|
| 2 | CONFIRMED | REJECTED, dua berkas sesuai digest masing-masing | MISMATCH | Ditolak |
| 1 | PENDING_BLOCKCHAIN | REJECTED, tanpa berkas | MISMATCH | Ditolak |
| 1 | CONFIRMED | PENDING, tanpa berkas | MATCH v2 untuk isi laporan | Ditolak |

[TERVERIFIKASI: backend/blockchain/utils/recordIntegrity.ts:87–108] Tiga perbedaan sudah ada sebelum migrasi. Ketiganya tanpa salt dan tidak cocok dengan kedua format pembanding tanpa salt yang diterima saat ini. Penyebab belum diketahui. Tidak ada dasar menyimpulkan manipulasi. Kesamaan digest berkas tidak menjamin kesamaan seluruh laporan. Tidak ada laporan yang memenuhi syarat registrasi baru. Jangan mengirim ulang atau menyalin status CONFIRMED lokal sebagai bukti Sepolia.

**Batas arsip** — Jaga SQLite bersama WAL bila ada, berkas privat dan versi kunci yang benar. Sebelum pekerjaan yang menulis data, lakukan backup konsisten di luar repo dan latihan restore sesuai T6 di `TESTING.md`. Pisahkan kredensial, lokasi data, bucket dan antrean setiap lingkungan. Tidak ada backup baru, perpindahan berkas, perubahan status, atau penyalinan data pribadi selama audit.

## 2. Batas kompatibilitas blockchain

[TERVERIFIKASI: backend/blockchain/controllers/transactionController.ts:199–274, backend/blockchain/utils/crypto.ts:4–37, backend/blockchain/services/chainWriteService.ts:23–103]

1. Validasi pasangan mustahik dan nama, simpan bukti privat di luar transaksi SQL, periksa ulang saat menulis. Dalam satu transaksi, simpan laporan dan alokasi, finalisasi versi draf, hitung audit hash, catat audit lalu commit. Kegagalan harus membatalkan perubahan terkait.
2. Pertahankan representasi nilai, ID laporan, urutan alokasi berdasarkan ID, catatan nullable, teks timestamp, salt, ID kampanye dan mustahik, URL serta digest bukti. Pertahankan cabang format lama. Urutan kunci objek dinormalkan oleh aplikasi, urutan array tetap berarti.
3. Setelah commit, gunakan tepat `ethers.id(auditHash)` pada string hash dan ID laporan untuk registrasi. Bedakan audit hash, kunci bytes32 kontrak, serta hash transaksi jaringan. Catat pengiriman dan konfirmasi terpisah bersama audit. Jangan menunggu RPC dalam transaksi SQL.
4. [TERVERIFIKASI: backend/blockchain/services/chainSyncService.ts:110–169,218–292, blockchain/contracts/ZakatVerify.sol:65–95] Tolak bukti ditolak dan laporan dicabut. Cek keadaan kontrak serta receipt sebelum retry. Registrar boleh mendaftarkan, hanya owner boleh mencabut. Pencabutan harus tetap berlaku. Bila RPC berhasil dan DB gagal, rekonsiliasi dahulu.
5. [TERVERIFIKASI: backend/blockchain/sync_local_chain.ts:66–68,113–122] Replay dibatasi pada Hardhat 31337. Jangan memperluas skrip ini ke Sepolia.

[TERVERIFIKASI: uji fungsi recordHash pada objek sintetis dengan dua alokasi] Kontrol identik menghasilkan hash sama. Empat variasi terpisah menghasilkan hash berbeda saat nominal angka menjadi string, timestamp berubah menjadi Date, timestamp menjadi ISO, atau urutan alokasi dibalik. Ini simulasi tipe di Node, belum perjalanan pulang-pergi melalui PostgreSQL. [Dokumentasi tipe node-postgres](https://node-postgres.com/features/types) menjelaskan konversi tanggal. Simpan representasi teks asli untuk hash. Jangan membentuknya kembali dari zona waktu sesi.

## 3. Peta pekerjaan migrasi

[TERVERIFIKASI: penelusuran statis TS terlacak di backend/blockchain/ selain tests/] Ada 18 pemanggilan runInTransaction di 15 berkas, 21 penggunaan .lastID di 9 berkas, 10 penggunaan .changes di 6 berkas, serta 1 .prepare di pengendali impor. Angka mencakup seeder dan skrip. Ini jumlah kemunculan, bukan jumlah query unik.

| Area dan sumber | Risiko | Syarat penerimaan yang diusulkan |
|---|---|---|
| Koneksi — `backend/blockchain/index.ts:132–167`, `backend/blockchain/models/db.ts:335–383`, `backend/blockchain/types/express.d.ts:7` | Antrean per koneksi dan BEGIN IMMEDIATE mengatur urutan penulisan saat ini | Satu klien dari pool per transaksi termasuk fungsi audit, rollback dan pelepasan klien saat gagal. Pertahankan isolasi permintaan, larangan transaksi bersarang dan pembatasan operasi serentak |
| Skema — `backend/blockchain/models/db.ts:35–333` | Inisialisasi otomatis SQLite memakai PRAGMA, AUTOINCREMENT, DATETIME, REAL dan flag angka | Migrasi versi terpisah dari start server. Uji 16 tabel, kunci asing, indeks unik, check draf, enam perlindungan laporan/alokasi dan view. Tolak downgrade, penghapusan serta pemindahan alokasi ke/dari laporan terkunci |
| Donasi, pembayaran, kampanye, event dan audit — `backend/blockchain/utils/paymentSettlement.ts:57–97` | Dua webhook dapat membaca status sama | Kunci baris berurutan atau update bersyarat dengan pengecekan jumlah baris. Jaga provider_tx_id unik. Dua webhook valid serentak menghasilkan satu kredit, satu hasil final, tanpa audit ganda. Gagal audit membatalkan semuanya |
| Laporan, alokasi dan draf — `backend/blockchain/controllers/distributionDraftController.ts:44–74`, `backend/blockchain/controllers/proofController.ts:27–54` | Pembacaan sebelum penulisan dapat berlomba saat kunci SQLite hilang | Uji dua finalisasi satu versi, perubahan nama mustahik saat unggah, dan persetujuan bukti bersamaan dengan pencabutan. Gunakan kunci atau syarat versi dalam transaksi. Jangan biarkan hasil persetujuan menimpa pencabutan |
| Users, profil, sesi dan MFA — `backend/blockchain/utils/authSession.ts:82–151`, `backend/blockchain/controllers/mfaController.ts:44–88`, `backend/blockchain/controllers/profileController.ts:12–32` | ID mengikat data terenkripsi, sesi memakai epoch milidetik | Pertahankan role server, token_version, UUID Supabase yang unik, konteks kunci dan satu kali penggunaan MFA. Uji hanya dengan identitas sintetis. Sesi lokal tidak dibawa ke staging |
| Pemetaan, anomali, laporan dan rekonsiliasi — `backend/blockchain/controllers/mappingController.ts:164,349–353`, `backend/blockchain/controllers/explorerController.ts:109–121`, `backend/blockchain/controllers/reconciliationController.ts:9–12,121–173` | SQL khusus SQLite dan perubahan bentuk hasil API | Port parameter ? ke parameter bernomor, lastID ke RETURNING, changes ke rowCount. Uji batas WIB versus UTC, perbandingan NULL, LIKE, flag 0/1, kapitalisasi alias camelCase dan hasil SUM/COUNT. Jangan konversi uang lewat pembulatan diam-diam |
| Kesiapan — `backend/blockchain/utils/readiness.ts:65–100`, `backend/blockchain/utils/runtimeEnv.ts:72–110` | PRAGMA foreign_keys gagal di PostgreSQL. RPC yang bermasalah dapat tetap memberi status degraded | Uji versi skema dan izin aktual per driver, batas waktu pool dan antrean. Gagal konfigurasi harus berhenti tanpa fallback ke SQLite produksi. Periksa kesiapan chain terpisah dari HTTP 200 |

**Rancangan yang disarankan.** Pisahkan skema operasional dari Data API dan gunakan role server berizin minimum tanpa akses langsung browser. Pertahankan Supabase Auth dan bucket privat. Jika ada skema terekspos, tinjau grant dan RLS. Pilih koneksi TLS langsung untuk server persisten yang mendukung IPv6 atau pooler sesi untuk IPv4 saja. Gunakan [panduan koneksi Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres), [pengamanan Data API](https://supabase.com/docs/guides/api/securing-your-api) dan [transaksi node-postgres](https://node-postgres.com/features/transactions). Driver dan dependensi belum dipilih untuk instalasi.

## 4. DB-02 · Uji kompatibilitas data sintetis

[TERVERIFIKASI: pgresult2.log dari runtest.sh dan backend/db02.mjs di salinan sementara, 20 Desember 2026] SQLite :memory: memakai initDb dari aplikasi. PostgreSQL 18.4 berjalan lewat soket Unix privat, TCP mati, koneksi lokal peer. Tabel PostgreSQL sementara hanya memodelkan bagian laporan dan alokasi yang dibutuhkan. ROLLBACK menghapus tabel uji dan server telah dihentikan. Tidak ada kunci, RPC publik, data dari arsip, atau penulisan Supabase. Skrip sementara di luar Git.

**Metode untuk pengujian ulang.** Buat laporan berikut di SQLite dengan ID eksplisit tidak berurutan. Simpan hash dengan fungsi aplikasi. Salin hanya fixture melalui COPY ke kolom bertipe BIGINT untuk nominal dan ID, TEXT untuk timestamp asli, kolom teks nullable, dan FK alokasi ke ID laporan. Baca via psql dengan keluaran JSON, zona waktu Asia/Jakarta dan alokasi diurutkan menurut ID. Bandingkan objek setelah baca, hitung ulang hash, bandingkan kunci ethers.id dan hasil checkRecord serta canRegisterReport. Untuk format lama tanpa ID gunakan pembanding legacy asli. Bukti sintetis berupa PNG 1×1.

| Variasi | Integritas SQLite dan PostgreSQL | Layak registrasi menurut pemeriksaan bukti |
|---|---|---|
| v2, donatur/ID opsional NULL | MATCH | Ya |
| v2, Rp1 triliun, dua alokasi dimasukkan terbalik, Unicode dan batas tahun WIB | MATCH | Ya |
| v2, Rp1 dan teks kosong | MATCH | Ya |
| Format lama dengan ID dan salt | LEGACY_MATCH | Ya |
| Format lama dengan ID tanpa salt | LEGACY_MATCH | Ya |
| Format lama tanpa ID, bukti ditolak dan tidak tersedia | LEGACY_MATCH | Tidak |
| v2 dicabut, bukti ditolak | MATCH | Tidak |

**Hasil** — 7/7 objek, hash dan kunci kontrak identik. Enam kontrol negatif menghasilkan hash berbeda sesuai harapan. PostgreSQL mengembalikan nominal atau ID sebagai teks, atau timestamp sebagai waktu berzona pada tiga kontrol. Tiga lainnya membalik urutan alokasi, mengganti URL bukti atau mengosongkan donatur. Kelayakan pada tabel hanya menguji fungsi pemeriksaan bukti. Penolakan mandiri terhadap REVOKED diuji di CH2 terpisah.

**Yang belum terbukti** — psql dengan JSON dapat mengembalikan angka dalam rentang aman. Driver Node bisa mengembalikan BIGINT sebagai teks. Ulangi seluruh variasi melalui driver sesungguhnya, termasuk penolakan integer di luar rentang aman, sebelum menerima adaptor. Belum menguji migrasi 16 tabel, transaksi serentak PostgreSQL, Supabase 17 atau verifikasi jaringan publik.

## 5. Dari staging sampai hanya frontend lokal

Urutan usulan setelah persetujuan tahap terkait.

1. **Lanjutkan DB-02 dengan adaptor lokal.** Jalankan fixture yang sama melalui driver Node untuk SQLite dan PostgreSQL terisolasi. Bandingkan hash, kunci kontrak, urutan audit, bentuk JSON, status dan saldo sebelum beralih. Nol perbedaan tak terjelaskan. Uji nominal batas atas, NULL, banyak alokasi, dua request paralel, rollback dan pemulihan. Hindari dua sistem menerima penulisan nyata bersamaan.
2. **Staging privat.** Verifikasi izin skema, isolasi Auth/Storage, backup dan restore. Gunakan pasangan identitas serta bukti buatan khusus staging. Uji ulang T1, T3, T7, termasuk kegagalan Storage, RPC, dan DB setelah receipt. Pastikan data lama tidak ikut dalam daftar retry.
3. **Express di server.** [TERVERIFIKASI: backend/package.json:4, backend/blockchain/index.ts:33–34,63–116,246–253] Jalankan npm start di layanan Node persisten dengan HTTPS, port sesuai host, trust proxy dan origin yang spesifik. Gunakan satu penulis blockchain per signer karena antrean nonce hanya dalam proses di `backend/blockchain/utils/web3.ts:192–205`. Simpan kunci hanya di server. Pisahkan owner dari registrar.
4. **Sepolia setelah persetujuan deploy.** [TERVERIFIKASI: backend/blockchain/models/db.ts:89–107,228–238, backend/blockchain/utils/web3.ts:250–284] Baris transaksi tidak menyimpan chain ID atau alamat kontrak. Probe memeriksa keberadaan kode, tidak menjamin identitas bytecode. Ikat lingkungan ke satu jaringan dan deployment. Pastikan chain ID 11155111, alamat, bytecode, owner, registrar dan dana uji sesuai sebelum membuka penulisan. Jika salah, hentikan penulisan. Verifikasi kontrak di explorer. Uji satu laporan fiktif, receipt, verifikasi independen, pencabutan owner dan rekonsiliasi. Jangan menulis identitas atau alasan privat ke event. [Sepolia adalah testnet](https://ethereum.org/developers/docs/networks/).
5. **Frontend saja di laptop.** [TERVERIFIKASI: frontend/src/utils/api.ts:3–16, frontend/vite.config.ts:10–19, frontend/src/web3.ts:13–31, frontend/src/pages/admin/NetworkMonitorPage.tsx:55–68] Saat dev, VITE_API_URL tidak mengganti proxy. Arahkan /api dan /uploads melalui Vite ke Express HTTPS. Cocokkan origin, cookie Secure, HttpOnly, SameSite dan tautan pemulihan dengan URL frontend yang diuji. Jangan melemahkan CSRF atau memakai wildcard. Atur chain ID, alamat dan RPC publik baca-saja tanpa rahasia di browser. Hentikan API lokal dan Hardhat saat uji penerimaan. Dari `frontend/` jalankan hanya `npm run dev`, uji login/MFA, draf, unggah, akses bukti sesuai role, konfirmasi dan explorer. Pastikan tidak ada koneksi ke port lokal 5000 atau 8545.

**Batas rilis dan pembatalan.** Jika perbandingan gagal, hentikan penulis baru, simpan bukti uji, rekonsiliasi receipt yang mungkin sudah ada dan pulihkan versi staging yang tervalidasi. Rollback database tidak membatalkan transaksi publik. Jangan arahkan staging ke arsip lokal. Tinjauan silang D0, izin staging, pemilihan hosting dan persetujuan deploy masih diperlukan.
