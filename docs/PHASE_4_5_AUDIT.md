# Phase 4.5 · DB-01 sampai DB-07 — Audit backend sebelum PostgreSQL dan Sepolia

20–21 Desember 2026 · Audit baca-saja dan simulasi sintetis terisolasi · Ruang lingkup D0, DB1, CH2, OP1–3, AU2, SE3 di `TASKS.md`. DB-01 adalah nama langkah roadmap, terpisah dari kartu DB1 (pemulihan).

**Keputusan pengguna** — Pertahankan arsip lokal terpisah. Gunakan data sintetis baru untuk staging dan demo Sepolia. Jangan masukkan akun, sesi, bukti, laporan, receipt atau antrean lokal ke staging. Laporan lama yang bermasalah tetap menjadi bahan investigasi. Tidak ada persetujuan untuk menimpa hash atau menandai ulang status.

**Rekomendasi** — Express terhubung ke staging lewat TLS dalam uji DB-07 (§10). Selesaikan review D0 dan pengujian lintas layanan sebelum mengubah konfigurasi server atau mengirim transaksi ke Sepolia. Tujuan akhirnya adalah satu proses Vite lokal, dengan Express di server HTTPS, Supabase untuk database, Auth dan Storage privat, serta RPC Sepolia untuk kontrak. Blockchain membuktikan pencatatan hash. Pemeriksaan penyaluran di dunia nyata tetap tanggung jawab auditor.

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

**Rancangan yang disarankan.** Pisahkan skema operasional dari Data API dan gunakan role server berizin minimum tanpa akses langsung browser. Pertahankan Supabase Auth dan bucket privat. Jika ada skema terekspos, tinjau grant dan RLS. Pilih koneksi TLS langsung untuk server persisten yang mendukung IPv6 atau pooler sesi untuk IPv4 saja. Gunakan [panduan koneksi Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres), [pengamanan Data API](https://supabase.com/docs/guides/api/securing-your-api) dan [transaksi node-postgres](https://node-postgres.com/features/transactions). DB-03 menggunakan pg tanpa mengaktifkan koneksi Supabase.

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

**Batas uji DB-02** — psql dengan JSON dapat mengembalikan angka dalam rentang aman. Driver Node bisa mengembalikan BIGINT sebagai teks. Uji ulang dengan driver dibahas di §5. Belum menguji migrasi 16 tabel, transaksi serentak PostgreSQL, Supabase 17 atau verifikasi jaringan publik.

## 5. DB-03 · Adapter PostgreSQL melalui driver Node

[TERVERIFIKASI: basis 22707a5, backend/blockchain/models/db.ts, backend/blockchain/models/postgresAdapter.ts, backend/package.json dan backend/package-lock.json] pg dan @types/pg dikunci pada 8.23.1. Aplikasi tetap memakai initDb SQLite. Adapter hanya terbuka lewat konstruksi eksplisit PostgresDatabase. Tidak ada pembacaan otomatis URL Supabase, migrasi saat startup atau fallback dari PostgreSQL ke SQLite.

- Sediakan host, port, database, user dan password melalui konfigurasi sisi server. Koneksi TCP memverifikasi sertifikat TLS dan menerima CA bila diperlukan. Soket Unix hanya untuk NODE_ENV=test. Pool dibatasi empat klien secara default. Panggil close saat berhenti.
- Gunakan runInTransaction bersama metode get, all, run, exec dan prepare. Semua operasi dari adapter yang sama dalam callback memakai satu klien SERIALIZABLE, termasuk audit. Transaksi bersarang ditolak. Kesalahan diteruskan sesudah rollback. Tidak ada retry otomatis atas callback yang mungkin melakukan efek eksternal.
- SQL statis aplikasi mendukung parameter ? atau parameter PostgreSQL bernomor. Jangan mencampur keduanya. Gunakan jsonb_exists untuk operator JSON. Pemetaan lastID memakai RETURNING id pada daftar tabel ber-ID numerik yang dipakai saat ini. changes berasal dari rowCount. prepare menyediakan antarmuka run dan finalize untuk impor, tanpa pernyataan bernama di server.
- Parser lokal pool menolak integer yang melampaui batas aman. BIGINT dan NUMERIC bulat dalam rentang aman menjadi angka, pecahan NUMERIC tetap teks. Tanggal dikembalikan sebagai teks. Pertahankan timestamp asli laporan dalam kolom teks karena representasi timestamp berzona dapat berubah.
- Belum ada penerjemahan umum SQL SQLite seperti PRAGMA, strftime dan IS ?. Jangan sambungkan server ke PostgreSQL sebelum skema, trigger, dialek SQL, readiness serta penanganan konflik konkurensi tervalidasi.

### Cara mengulang pengujian

[TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.test.ts, backend/blockchain/tests/postgresAdapter.integration.ts] Jalankan di salinan terisolasi tanpa konfigurasi privat. Selain T1 biasa, jalankan tes integrasi secara eksplisit. Tes ini memerlukan Linux dengan PostgreSQL lokal, pg_config, initdb, pg_ctl dan pengguna non-root. Tes membuat cluster terpisah dengan autentikasi peer dan soket Unix di direktori privat sementara. TCP dimatikan. Cluster dihentikan dan direktori tes dibersihkan setelah pengujian.

```bash
cd backend
npm ci
npx tsc --noEmit
npm run test:postgres
npm test
```

| Pemeriksaan DB-03 | Hasil pada Node 24.19.0 dan PostgreSQL 18.4 |
|---|---|
| npm ci, TypeScript, npm audit backend | Instalasi dan kompilasi lulus. Audit melaporkan 0 kerentanan saat diperiksa |
| T1 | 168/168, termasuk tiga uji adapter tanpa server. Baseline sebelumnya 165/165 |
| npm run test:postgres | 12/12 terpisah. Tujuh kasus kesetaraan isi, urutan alokasi, hash, kunci kontrak dan kelayakan. Lima tes lain mencakup tipe dan ID, isolasi, pembatalan, pembayaran berulang serta pencabutan |
| T3 dan laporan gas | 27/27 pada masing-masing eksekusi suite yang sama |
| HTTP Express dengan SQLite sementara dan RPC nonaktif | POST /api/transactions memberi 401, 403, 400, 409 dan 201 sesuai skenario. 201 tidak membuktikan konfirmasi jaringan |

[TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.integration.ts] Pengujian memanggil fungsi aplikasi tanpa perubahan, termasuk hashNewRecord, checkRecord, applyProviderSettlement dan recordChainChange. Konfirmasi sintetis diikuti pencabutan menjaga kunci kontrak dan menolak konfirmasi kembali. Webhook diuji dua kali berurutan. Persaingan dua webhook PostgreSQL masih perlu diuji. Skema tes hanya subset dan belum membuktikan proteksi trigger, TLS eksternal, Supabase 17, atau deployment Sepolia.

## 6. DB-04 · Skema privat di PostgreSQL sementara

[TERVERIFIKASI: basis 02bb43967ff93572bdcfa412e381eb1ec9b4da4d, backend/blockchain/models/postgresSchema.sql, backend/blockchain/tests/postgresAdapter.integration.ts dan backend/blockchain/tests/postgresSchemaCases.ts] Pengujian memakai PostgreSQL 18.4 di Linux, SQLite dalam memori dan data sintetis. Skema baru menggantikan potongan DDL sementara dalam tes DB-03. Kode server, adapter, aturan hash, signer, kontrak dan rekonsiliasi tetap sama.

**Cara mengulang.** Ikuti §5 dengan tambahan pg_dump dan pg_restore dari direktori pg_config --bindir. Jalankan `npm run test:postgres` dari `backend/` sebagai pengguna non-root. Tes membuat dua database di cluster sementara tanpa TCP. Autentikasi peer dipetakan ke pengguna OS saat ini. Setelah tes, cluster dihentikan dan lokasi sementaranya dibersihkan. Tidak memerlukan kunci atau koneksi Supabase. Jangan menjalankan bootstrap ini terhadap database aktif. Bootstrap mensyaratkan skema kosong, role khusus yang sudah ada, dan pemanggilan dalam satu transaksi. Tidak ada DROP, TRUNCATE atau penggantian objek lama.

| Pemeriksaan DB-04 | Hasil dan batasan |
|---|---|
| Struktur dibandingkan dengan hasil initDb | Sama untuk nama tabel dan kolom, primary key, target 12 foreign key, 26 indeks bernama beserta urutan kolom dan keunikan, serta nama 6 trigger. Ada 16 tabel dan 1 view sealed_distribution_ids. Tidak menambah FK pada campaign_id dan mustahik_id laporan yang divalidasi melalui aplikasi. |
| Tipe | Nominal uang dan ID numerik BIGINT, flag SMALLINT 0/1, data tingkat kemiskinan DOUBLE PRECISION, timestamp laporan berupa teks UTC sampai detik. Kolom waktu lain memakai TIMESTAMPTZ atau epoch milidetik untuk sesi. |
| Hak akses | Skema zakatchain terpisah dari public. Seluruh 16 tabel memakai RLS dengan kebijakan untuk zc_backend, tanpa superuser atau BYPASSRLS. Role tersebut mendapat izin operasi spesifik, tanpa hak DDL atau penghapusan laporan. Hanya auth_sessions dan poverty_stats mengizinkan DELETE bagi API. zc_browser ditolak, termasuk ketika diberi SELECT sementara pada kampanye dalam transaksi yang dibatalkan. Kebijakan memisahkan akses server dan browser, sementara otorisasi per pengguna tetap di Express. |
| Registrasi serta pencabutan | Tujuh perbandingan isi laporan, urutan alokasi, hash, kunci kontrak dan kelayakan lulus. Riwayat audit konfirmasi dan pencabutan sama dalam urutan ID pada kedua database. Database menolak penulisan ulang 13 kolom terkunci, penghapusan, penurunan status, status NULL dan pengaktifan ulang REVOKED. |
| Alokasi | Uji INSERT, UPDATE, pemindahan dari atau ke laporan tersegel dan DELETE ditolak. Trigger mengunci kedua induk menurut ID. Sesi lain benar-benar teramati menunggu melalui pg_blocking_pids lalu ditolak setelah laporan terkunci. |
| Konsistensi | Dua finalisasi pada versi draf yang sama hanya berhasil sekali. Kegagalan FK saat menulis audit membatalkan laporan dan alokasi. Pembayaran duplikat berurutan menghasilkan saldo dan status sama dengan SQLite. Dua INSERT paralel dengan ID provider sama hanya menghasilkan satu event. Dua referensi NULL diterima. Uji ini belum menyimulasikan dua webhook HTTP PostgreSQL bersamaan. |
| Pemulihan | pg_dump format custom melalui memori dan pg_restore satu transaksi ke database kedua. Laporan tercabut, hash, referensi berkas, akses dan larangan aktivasi ulang tetap terjaga. PNG sintetis yang sama dibaca dari direktori uji. Dump database tidak mencadangkan byte bukti atau role cluster. |

[TERVERIFIKASI: npx tsc --noEmit, npm run test:postgres, npm test, Hardhat dan curl] TypeScript lulus, integrasi PostgreSQL 20/20 (DB-03 12/12), T1 168/168, T3 27/27 dan tes gas atas 27 kasus yang sama. HTTP Express dengan SQLite sintetis dan RPC tidak aktif mengembalikan 401, 403, 400, 409 dan 201 sesuai skenario. Tidak ada transaksi publik.

**Batas rilis.** Ini bootstrap pengujian, belum menjadi migrasi Supabase. Review izin dan schema exposure secara terpisah sebelum staging. Pastikan search_path backend dibatasi ke skema aplikasi, role migrator terpisah, serta identitas sequence diselaraskan jika suatu hari mengimpor ID eksplisit. Uji URI/TLS, autentikasi, readiness, query khusus SQLite, konkurensi webhook, pemulihan arsip bukti dan kesetaraan respons HTTP pada PostgreSQL 17 masih diperlukan. Skema sementara dapat dibuang utuh tanpa mengubah pengaturan server aktif.

## 7. DB-04.5 · Perbandingan HTTP Express dengan dua database

[TERVERIFIKASI: basis lokal 764cd7374140df06de5279276537f44d72f2a703, backend/blockchain/index.ts, backend/blockchain/tests/postgresHttpCases.ts] Server biasa tetap memakai SQLite. Hanya proses `NODE_ENV=test` yang dapat meminjam koneksi dari pengujian. Di salinan terisolasi jalankan `cd backend && npm run test:postgres` dengan Node 24, curl dan perangkat PostgreSQL lokal. Pengujian membuat cluster sementara melalui soket Unix, database zc_http terpisah, SQLite dalam memori dan server HTTP loopback. Data dan kunci dibuat khusus untuk pengujian.

| Skenario | Bukti dari backend/blockchain/tests/postgresHttpCases.ts |
|---|---|
| Kesiapan | PostgreSQL kosong memberi 503. Sesudah bootstrap, role aplikasi lolos pemeriksaan skema, RLS, izin dasar, 12 FK tervalidasi dan 6 trigger aktif. Kedua database memberi HTTP 200 dengan RPC tidak tersedia. |
| Auth dan akses | Pendaftaran lokal, login USER, MFA ADMIN dengan faktor sintetis, penolakan tiket pra-sesi. curl menguji 200, 401, 403 dan 400. Bukti bisa diunduh oleh ADMIN dan ditolak untuk USER. |
| Waktu dan rekonsiliasi | Donasi Rp90.000 dikurangi penyaluran Rp40.000 memberi Rp50.000 di Desember 2025 UTC. Pada 31 Desember pukul 17.00 UTC peta dan BSZ sudah memakai 2026 WIB. Hasil rekonsiliasi tiga arah, indikator admin, arus kas dan perbandingan wilayah cocok. |
| Pembayaran | Pencarian dengan kapitalisasi berbeda untuk pembayaran, mustahik dan laporan. Konfirmasi sandbox Rp150.000 dua kali menghasilkan satu event konfirmasi dan total donor Rp240.000. |
| Integritas | Draf kedaluwarsa versinya ditolak 409. Tanpa bukti, 400 dan draf bertahan. Dengan PNG, 201, hash MATCH dan PENDING_BLOCKCHAIN. Pengulangan finalisasi memberi 409. Tidak ada signer atau transaksi jaringan. |

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas] Node 24.19.0 dan PostgreSQL 18.4. T1 169/169 (7 operasional dan 162 inti), PostgreSQL 21/21 termasuk satu skenario HTTP gabungan, T3 dan pengukuran gas 27/27 kasus yang sama. Peringatan koneksi RPC diharapkan dalam simulasi ini. Diff terhadap 8cf8af7 tidak menyentuh kontrak, layanan chain, fungsi hash atau settlement.

**Batas bukti** — Kesetaraan diuji untuk respons dan bidang terpilih. T7 lintas layanan, Supabase PostgreSQL 17, TLS, pooler, Auth email, Storage privat nyata dan Sepolia belum diuji di tahap ini. Uji ulang izin setelah setiap perubahan skema. Pemeriksaan kesiapan tidak mengaudit isi kebijakan RLS. Belum ada review silang D0.

## 8. DB-05 · Konkurensi dan pemulihan di PostgreSQL terisolasi

[TERVERIFIKASI: basis 55804024ba6511302f27ab0c320d377d496baf76, backend/blockchain/tests/postgresConcurrencyCases.ts] Kartu BE1, SE3, AU2, CH2 dan OP3, lingkup lokal. Pada kode awal PostgreSQL membatalkan penulisan serentak di tingkat SERIALIZABLE. Dua webhook sah memberi HTTP 200 dan 500 walaupun saldo hanya bertambah sekali. Persetujuan bukti yang didahului pencabutan memberi HTTP 500 walaupun status akhir sudah benar. Tes mengamati penulis menunggu kunci melalui pg_stat_activity dan pg_blocking_pids sebelum melepas penghalang.

[TERVERIFIKASI: backend/blockchain/models/postgresAdapter.ts, backend/blockchain/utils/paymentSettlement.ts, backend/blockchain/controllers/proofController.ts] Untuk penyelesaian pembayaran dan persetujuan bukti, ulangi seluruh transaksi SQL setelah rollback akibat SQLSTATE 40001, maksimal dua pengulangan. Setiap percobaan membaca ulang data termasuk status final dan event terdahulu. Tidak ada retry umum untuk transaksi lain, SQLite, kegagalan koneksi yang hasil commit-nya tidak pasti, pembacaan Storage jarak jauh, atau RPC. Jika tiga percobaan gagal, error diteruskan. Validasi, perubahan saldo, pemeriksaan hash dan otorisasi tetap berlaku.

| Skenario sintetis | Hasil setelah perbaikan |
|---|---|
| BE1 / OP3 | Tanda tangan salah 401, nominal salah 409. Enam webhook identik sah mendapat 200, satu EVENT_PROCESSED dan lima ALREADY_PROCESSED. Saldo bertambah Rp250.000 sekali, satu event dan satu audit. |
| SE3 / CH2 | Pencabutan menunggu penulisan audit, persetujuan membaca versi lama dan terblokir saat UPDATE. Setelah pencabutan commit, persetujuan memberi 409. Hash tetap sama, status REVOKED dan REJECTED, tanpa audit persetujuan. |
| Batas retry | Abort 40001 berulang berhenti pada percobaan ketiga. Transaksi biasa dan error 22012 masing-masing satu percobaan. Tidak ada audit dari transaksi gagal. |
| AU2 | Dua login email simulasi memakai UUID terverifikasi yang sama. Satu akun USER, metadata ADMIN diabaikan, rute staf 403. Setelah versi token berubah kedua sesi ditolak 401. |
| CH2 / OP3 | Simulasi kegagalan FK aktor audit saat menyimpan konfirmasi membatalkan perubahan status. Hash transaksi pengiriman tetap tersimpan. Receipt sukses tanpa hash terlihat memberi 409. Saat registry simulasi mengembalikan hash terkait, rekonsiliasi memberi 200, CONFIRMED dan MATCH. Hanya audit pengiriman dan rekonsiliasi yang tersimpan. RPC simulasi hanya menerima pembacaan. |

[TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.integration.ts, backend/blockchain/tests/postgresHttpCases.ts, backend/blockchain/tests/postgresRecoveryCases.ts] Ulangi dengan `cd backend && npm run test:postgres` di salinan terisolasi. Cluster menggunakan soket Unix privat, database zc_races terpisah, data sintetis, Auth simulasi dan RPC loopback. Server biasa tetap SQLite.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff 5580402] TypeScript lulus. T1 169/169 (7 operasional dan 162 inti). PostgreSQL 18.4 lulus 27/27 pada dua cluster terpisah termasuk lima subtes DB-05. T3 27/27, laporan gas untuk 27 kasus yang sama. Tidak ada perubahan kontrak, layanan blockchain atau fungsi hash. Review silang D0 masih diperlukan.

**Batas bukti** — Simulasi kegagalan penyimpanan menguji rollback sesudah pengiriman tercatat. Putus koneksi saat COMMIT dengan hasil tidak pasti, gangguan jaringan publik, PostgreSQL 17 Supabase, SMTP, pooler dan Storage nyata belum diuji pada DB-05. Jangan mengulang otomatis pengiriman transaksi saat status belum diketahui. Pembatalan perubahan ini cukup dengan kembali ke versi API terdahulu jika diperlukan, tanpa migrasi skema.

## 9. DB-06 · PostgreSQL 17 di Supabase staging

[TERVERIFIKASI: basis ce55da58df466523e0db0829f98442e291e94454, Supabase get_cost, get_project, list_tables, list_migrations, execute_sql, 21 Desember 2026] Pengguna menyetujui proyek baru jika gratis. Biaya pembuatan yang dilaporkan saat itu USD 0 per bulan. Proyek zakatchain-db06-staging di Singapura menjalankan PostgreSQL 17.12. Sebelum pemasangan, tidak ada skema zakatchain, role zc_backend, tabel public, akun Auth, bucket Storage atau migrasi pengguna. Proyek ini tetap tersedia dengan skema kosong. Arsip SQLite dan proyek utama tetap terpisah.

**Pemasangan satu kali.** [TERVERIFIKASI: backend/blockchain/tests/postgresStagingCases.ts, backend/blockchain/models/postgresSchema.sql] Migrasi Supabase `20261220172201_db06_private_zakatchain_staging` berasal dari `stagingBootstrap()` pada revisi DB-06. Fungsi membungkus DDL DB-04 dengan pemeriksaan target kosong, pembuatan role NOLOGIN dan pembatasan izin. Tidak ada kredensial aplikasi baru. Jangan menjalankan ulang bootstrap pada skema yang sudah terpasang. Untuk mereproduksi DDL historis gunakan kedua berkas dari commit DB-06.

| Pemeriksaan Supabase | Hasil |
|---|---|
| Katalog | 16 tabel privat, 16 tabel dengan RLS aktif, 16 kebijakan api_only khusus zc_backend, 12 FK tervalidasi, enam trigger aktif, satu view security_invoker. Tidak ada tabel aplikasi di public. |
| Akses | anon, authenticated dan service_role tidak memiliki akses skema atau keanggotaan zc_backend. SELECT langsung pada laporan ditolak pada ketiganya. zc_backend tidak dapat login, membuat role atau melewati RLS. Uji operasional memakai SET LOCAL ROLE. |
| BE1 | Event provider duplikat ditolak, perubahan kedua dibatalkan. Saldo sintetis tetap Rp125.000 dengan satu event. Ini uji constraint SQL. Webhook HTTP dan enam pengiriman serentak diuji lokal di DB-05. |
| CH2 / SE3 | Laporan sintetis dengan dua alokasi. Edit nominal dan penambahan alokasi setelah finalisasi ditolak. UPDATE alokasi ditolak oleh izin tabel. Kegagalan FK audit membatalkan konfirmasi. Setelah simulasi pencabutan, REVOKED tidak dapat dikembalikan ke CONFIRMED. |
| Paritas hash | Hasil baca PostgreSQL dari transaksi uji dan kedua alokasi berurutan diperiksa memakai recordHash dan ethers.id yang sama dengan backend. Hash v2 dan kunci kontrak cocok. Hanya digest PNG sintetis dan referensi berkas yang ikut diuji. Tidak ada unggahan dan tidak ada RPC. |
| OP3 | Dua pemeriksaan setelah rollback menunjukkan jumlah baris di 16 tabel = 0 dan sequence terpakai = 0. Auth dan Storage tetap kosong. Supabase get_issues tidak menampilkan peringatan atau temuan kritis dan get_advisors security tidak mengembalikan lint saat pemeriksaan. |

**Cara verifikasi.** [TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.integration.ts, backend/blockchain/tests/postgresStagingCases.ts] Di salinan terisolasi, `cd backend && npm run test:postgres` menjalankan latihan DB-06 di awal setup cluster lokal, lalu membuang skema dan role latihan melalui rollback sebelum rangkaian DB-03 hingga DB-05. Tes rutin tidak menghubungi Supabase. Pada staging yang diizinkan, pastikan target, role, versi dan 16 tabel kosong, lalu jalankan seluruh `stagingTransaction` sebagai satu permintaan SQL. Blok memakai ID sintetis eksplisit, subtransaksi, SAVEPOINT dan ROLLBACK luar. Berikan objek db06 hasil SELECT ke `verifyStaging` dan periksa kembali jumlah baris serta sequence dalam permintaan terpisah. Jangan menjalankan potongan INSERT atau UPDATE sendiri.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff ce55da5] T1 169/169, latihan SQL DB-06 dan 27/27 tes PostgreSQL lokal 18.4, T3 27/27 dan gas pada 27 kasus yang sama. Tidak ada perubahan kode runtime, kontrak, layanan blockchain atau aturan hash.

**Batas DB-06.** Uji hosted memakai konektor SQL Supabase. Express tetap memakai SQLite. Koneksi pg dari server melalui TLS/pooler, backup dan restore hosted, Auth email, Storage privat dan T7 lintas layanan nyata belum diuji pada proyek ini. Review silang D0 belum tercatat. Tidak ada migrasi data lama, pergantian konfigurasi server, deploy atau transaksi blockchain. Untuk menghentikan latihan, biarkan role tetap NOLOGIN. Penghapusan proyek atau skema memerlukan izin terpisah.

## 10. DB-07 · Express ke PostgreSQL Supabase staging

[TERVERIFIKASI: basis 06b308e39b53afb756cebd60a2b9f8c23628622f, backend/blockchain/tests/postgresStagingHttp.ts, npm run test:postgres:staging, 21 Desember 2026] Uji HTTP loopback menggunakan Express dan adapter pg aplikasi, terhubung langsung ke PostgreSQL 17.12 proyek zakatchain-db06-staging melalui IPv6 port 5432. Sertifikat dan nama host diverifikasi dengan [CA Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement). TLS 1.3 dikonfirmasi oleh openssl dan pg_stat_ssl. Host di luar target ditolak sebelum pembacaan kredensial. Tidak ada perubahan konfigurasi server biasa.

**Akses sementara.** [TERVERIFIKASI: Supabase list_migrations, execute_sql] Migrasi 20261220173141 membuat zc_db07_test dengan satu koneksi, NOINHERIT, batas waktu kata sandi sepuluh menit dan izin SET ROLE zc_backend. Kata sandi acak hanya berada dalam memori proses dan pipe. DDL menggunakan verifikator SCRAM dari libpq. Perlakukan riwayat migrasi sebagai privat. Migrasi 20261220173207 mengatur NOLOGIN, PASSWORD NULL, batas koneksi nol, mencabut keanggotaan dan mereset opsi role. Pemeriksaan sesudah tes mengonfirmasi nol sesi, tanpa akses skema atau keanggotaan backend. Role zc_backend tetap NOLOGIN.

| Skenario T7 terbatas | Bukti pada koneksi staging |
|---|---|
| Kesiapan dan akses | curl 200, 401, 403 dan 400 sesuai kasus. Pemeriksaan database ok. Registrasi lokal sintetis, sesi USER dan MFA ADMIN dengan tiket pra-sesi yang ditolak pada rute privat. |
| Donasi, peta dan rekonsiliasi | Pembacaan BSZ memakai ID donasi hasil INSERT. Tahun WIB dan periode UTC sesuai fixture. Saldo Desember Rp50.000. Konfirmasi sandbox berulang menghasilkan satu event. |
| Draf dan integritas | Versi lama 409, tanpa bukti 400 dan draf tetap ada. Finalisasi PNG 201, verifikasi MATCH, status PENDING_BLOCKCHAIN, tanpa tx_hash. Pengulangan 409. Satu audit finalisasi. Unduhan ADMIN 200 dan USER 403. |
| Pembatalan | Permintaan berurutan memakai satu transaksi luar SERIALIZABLE di satu klien. Transaksi internal menggunakan savepoint khusus tes. Setelah rollback, koneksi TLS kedua dan pemeriksaan SQL terpisah menemukan nol baris di 16 tabel. Sembilan sequence terpakai, tanpa reset ID. Nol akun Supabase Auth dan nol bucket. |

**Mengulang secara terkendali.** Perlu izin baru untuk akses staging dan role berumur pendek. Pastikan proyek DB-06 kosong, hak role sesuai pemeriksaan skrip, dan tidak ada penulis lain. Dari salinan terisolasi di backend, sediakan ZC_DB07_PROJECT_REF untuk target yang disetujui dan ZC_DB07_CA_FILE untuk CA resmi. Gunakan pengelola rahasia untuk mengalirkan sandi sekali pakai lewat stdin ke `npm run test:postgres:staging`. Jangan menuliskannya ke argumen, log atau Git. Setelah berhasil atau gagal, nonaktifkan login, kosongkan sandi, cabut keanggotaan, periksa sesi dan jumlah baris melalui koneksi terpisah. Tes rutin tidak menghubungi staging.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff 06b308e] T1 169/169, PG lokal 27/27 dan T3 27/27. Pengukuran gas mencakup 27 kasus yang sama. Tidak ada perubahan kontrak, hash, layanan blockchain atau kode runtime.

**Batas DB-07.** RPC sengaja nonaktif. Login lokal sintetis, bukti di direktori sementara dan pembayaran sandbox. Supabase Auth email, Storage hosted, pooler, konkurensi cloud, commit permanen, backup dan pemulihan hosted belum diuji. Driver pg 8.23.1 memperingatkan bahwa kueri yang tumpang tindih pada satu klien perlu diurutkan sebelum beralih ke pg 9. Review silang D0 masih diperlukan.

## 11. DB-08 · Auth, Storage privat dan PostgreSQL di Supabase staging

[TERVERIFIKASI: basis cd18684f1d275e4dfc211d23efe205fe5e76f310, backend/blockchain/tests/postgresStagingHttp.ts, backend/blockchain/tests/supabaseStagingCases.ts, backend/blockchain/tests/supabaseStagingFixtures.ts, npm run test:supabase:staging] Pada 21 Desember 2026, Express di loopback memakai tiga layanan proyek terpisah zakatchain-db06-staging. PostgreSQL 17 diakses lewat TLS 1.3 dengan role terbatas DB-07. Server biasa tetap memakai SQLite.

| Pemeriksaan T7 | Hasil pengulangan |
| --- | --- |
| AU2 dan sesi | Dua akun sintetis terkonfirmasi lewat Auth Admin tanpa mengirim email. Login email memetakan UUID dan profil ke USER walau metadata memuat ADMIN. Perubahan role satu akun hanya di transaksi uji membatalkan sesi lama. Login ADMIN meminta MFA 202, tiket ditolak 401 pada rute privat, TOTP diterima. Kedua sesi aplikasi ditolak 401 setelah logout. |
| SE3 dan bukti | Satu PNG di bucket privat. Unduhan melalui Express menghasilkan 401 tanpa sesi, 403 untuk USER, 200 untuk ADMIN dengan no-store, isi identik dan hash sesuai. Akses Storage langsung lewat jalur publik, anonim dengan publishable key serta token USER masing-masing 400. Pengulangan finalisasi 409 menyisakan satu objek teracu, nol objek yatim dan nol berkas hilang. |
| Integritas | [TERVERIFIKASI: backend/blockchain/tests/postgresHttpCases.ts] BSZ, peta, rekonsiliasi dan sandbox lulus. Satu konfirmasi pembayaran dan satu audit finalisasi. Pemeriksaan laporan MATCH, PENDING_BLOCKCHAIN dan tx_hash kosong. RPC loopback nonaktif, tanpa signer atau deploy. |
| Pembersihan | [TERVERIFIKASI: Supabase execute_sql, query_logs, Dashboard API Keys] Putaran pertama menyisakan satu PNG setelah DELETE 400. Berkas 68 byte dicocokkan sebelum dihapus bersama bucket uji. Setelah header JSON dibatasi ke permintaan berisi data, pengulangan penuh lulus. Koneksi kedua memeriksa rollback 16 tabel. Nol baris aplikasi, akun, identitas, sesi Auth, bucket dan objek. Sembilan sequence telah terpakai. Kunci sementara dicabut, role uji NOLOGIN tanpa keanggotaan atau sesi aktif. |

**Cara mengulang dengan izin staging.** Ikuti prasyarat DB-07 di salinan terisolasi dan pastikan Auth serta Storage kosong. Buat satu secret key khusus pengujian di proyek yang sama. Dari `backend/` gunakan `npm run test:supabase:staging` dengan tiga baris stdin dari pengelola rahasia, berurutan sandi PostgreSQL sementara, publishable key dan secret key staging. Jangan memakai argumen, log atau berkas konfigurasi aktif untuk nilai tersebut. Host di luar target DB-06 ditolak sebelum koneksi. Tes rutin tetap lokal.

**Jika proses terputus.** Rollback SQL tidak membersihkan Auth atau Storage. Periksa akun dan bucket acak milik putaran tersebut. Cocokkan identitas dan isi bukti sintetis sebelum membersihkannya lewat API resmi. Jangan menghapus objek lain atau memodifikasi tabel internal. Selalu cabut kunci dan akses role DB-07, lalu periksa ulang jumlah data dan sesi secara independen.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff cd18684] TypeScript lulus, T1 169/169, PostgreSQL lokal 27/27, T3 27/27 dan laporan gas atas 27 kasus yang sama. Kode runtime, kontrak dan aturan hash tetap. Peringatan pg tentang kueri bersamaan pada satu klien masih muncul. DB-08 belum mencakup pengiriman email, origin HTTPS untuk Express, konkurensi cloud, pemulihan hosted, commit permanen atau review silang D0.

## 12. DB-09 · Konkurensi dan pemulihan logis di staging

[TERVERIFIKASI: basis 37847556ef8215a357d3923a886cee9e9e9b979a, backend/blockchain/tests/postgresStagingDrill.ts, backend/blockchain/tests/postgresConcurrencyCases.ts, npm run test:postgres:drill] Pada 21 Desember 2026, Express loopback memakai beberapa koneksi TLS 1.3 langsung ke PostgreSQL 17.12 di zakatchain-db06-staging. Dua skema privat sekali pakai berasal dari DDL DB-04, masing-masing dengan 16 tabel RLS, 12 FK tervalidasi dan satu role non-pemilik. Setiap login terbatas pada skema uji masing-masing untuk data aplikasi. Commit sintetis memungkinkan koneksi lain melihat hasilnya.

| Skenario | Hasil |
| --- | --- |
| BE1 dan OP3 | Dua penulis teramati menunggu kunci baris. Enam webhook bertanda tangan sah mendapat 200, satu diproses dan lima dikenali sebagai duplikat. Saldo Rp250.000, satu event dan satu audit kredit. Tanda tangan salah 401, nominal salah 409. |
| SE3 dan CH2 | Pencabutan sintetis mengantre lebih dulu pada baris laporan. Persetujuan bersamaan mendapat 409. Status akhir REVOKED dan REJECTED, hash tidak berubah. Perubahan nominal dan aktivasi ulang setelah pemulihan ditolak dengan SQLSTATE 23514. RPC dan signer publik tidak digunakan. |
| Koneksi | Klien menutup koneksi setelah menulis saldo nol sebelum COMMIT. Pembacaan dengan penguncian melalui sesi lain menemukan saldo Rp250.000. Hasil COMMIT yang kehilangan respons belum diuji. |
| DB1, T6 dan T7 | Setelah penulis berhenti, pg_dump mengambil data skema sumber di memori. psql memulihkannya dalam satu transaksi pada skema kedua yang kosong. Jumlah dan sidik jari isi 16 tabel cocok, 18 baris tanpa kehilangan dan 12 nilai sequence cocok. Sumber diperiksa ulang setelah uji. |
| Draf dan bukti | Draf dapat dibaca pemilik melalui API. Anonim 401, USER 403, konteks pemilik dan kunci yang salah gagal membuka draf. Sebelum PNG disalin hasilnya UNAVAILABLE, setelah pemulihan MATCH. Laporan tetap tidak layak didaftarkan ulang. |

[TERVERIFIKASI: backend/blockchain/tests/postgresStagingBackup.ts, npm run test:postgres:drill] Pemulihan dan verifikasi memakan **3.929 ms di staging** dan 142 ms di cluster lokal. Pengukuran dimulai setelah snapshot selesai dan mencakup pengembalian bukti serta pemeriksaan sumber. [ASUMSI: TESTING.md T6] Sasaran latihan 15 menit dan nol kehilangan dari snapshot tercapai untuk sampel ini. Hasil tersebut belum mengukur pemulihan seluruh proyek, PITR, kegagalan regional atau volume produksi. Login lokal sintetis, kunci acak proses uji dan PNG sementara dipakai untuk mengisolasi PostgreSQL. Supabase Auth dan Storage tidak dicadangkan di tahap ini.

### Mengulang hanya setelah persetujuan

1. Pastikan proyek DB-06 kosong, tanpa penulis lain, kedua nama skema dan role belum ada. Gunakan salinan terisolasi dari `backend/`, Node 24, curl, pg_dump dan psql versi 18. Buat penanda acak 32 digit heksadesimal unik. Jalankan `NODE_ENV=test node --import tsx blockchain/tests/postgresStagingDrill.ts --plan "$MARKER"` untuk menghasilkan JSON SQL secara luring. Simpan bagian cleanup untuk putaran yang sama.
2. Tinjau provision dan cleanup dari `backend/blockchain/tests/postgresStagingDrill.sql`. Terapkan provision secara atomik hanya di staging yang disetujui. Aktifkan login sementara zc_db09_writer dan zc_db09_recovery dengan dua sandi acak berbeda masing-masing 48 byte berbentuk heksadesimal, masa berlaku 12 menit. Pertahankan NOINHERIT, batas koneksi, RLS dan isolasi search_path. Jangan memberikan akses ke skema zakatchain.
3. Pastikan ZC_DB09_LOCAL_SOCKET tidak disetel untuk staging. Tetapkan ZC_DB07_PROJECT_REF dan ZC_DB07_CA_FILE seperti DB-07. Alirkan sandi penulis, sandi pemulihan dan penanda melalui tiga baris stdin ke `npm run test:postgres:drill` tanpa menulis rahasia ke log. Jalur soket Unix hanya untuk cluster latihan terisolasi. [Panduan pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) menjelaskan pemakaian INSERT dengan RLS. Skrip hanya mendukung dump yang baru dibuat dari fixture terkontrol.
4. Pada hasil apa pun, tutup koneksi. Pastikan pemilik, penanda, dan daftar objek tepat sebelum menerapkan cleanup putaran ini. Jika tidak cocok, hentikan penghapusan dan selidiki. Cek kembali sesi, role, skema dan jumlah baris secara independen. Jangan memakai cleanup terhadap objek lain.

[TERVERIFIKASI: Supabase execute_sql, list_migrations, get_advisors] Pemeriksaan terpisah menemukan satu audit pembayaran dan satu laporan dicabut di kedua skema. Setelah pembersihan tidak tersisa skema, role atau sesi DB-09. Skema asli tetap 16 tabel RLS, nol baris dan sembilan sequence pernah terpakai. Akun, bucket dan objek tetap nol. Riwayat migrasi mencatat persiapan dan pembersihan.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff 3784755] T1 169/169, PG lokal 27/27, T3 dan gas masing-masing 27/27. Host yang tidak disetujui ditolak sebelum koneksi. Tidak ada perubahan runtime atau kontrak. Review D0 masih diperlukan sebelum keputusan rilis.

## 13. DB-10 · Pilihan PostgreSQL saat Express dimulai

[TERVERIFIKASI: basis 97fe618ccb7807ac5531383b4a1c352210ee6821, backend/blockchain/index.ts, backend/blockchain/models/runtimeDatabase.ts, backend/blockchain/utils/readiness.ts] Proses Express memilih satu driver. Tanpa konfigurasi staging, SQLite tetap dibuka saat diperlukan. Mode PostgreSQL memeriksa host DB-06, TLS, role, search_path, hak audit, 16 tabel dengan RLS, 12 FK dan enam trigger pelindung sebelum membuka port. Kegagalan startup menghentikan proses. Server tidak mencoba SQLite setelah kegagalan PostgreSQL.

### Hasil OP1, OP2 dan T7

[TERVERIFIKASI: backend/blockchain/tests/runtimeDatabase.test.ts, backend/blockchain/tests/postgresRuntimeStaging.ts, npm run test:postgres:runtime, Supabase execute_sql] Express dijalankan sebagai proses Node dengan NODE_ENV=staging, tanpa injeksi database tes. Pada 21 Desember 2026, PostgreSQL staging memakai versi 17.12.

| Pemeriksaan | Hasil |
| --- | --- |
| Konfigurasi | Empat tes lokal meliputi pemilihan SQLite, target ambigu, host asing, TLS tidak aman dan penolakan sebelum listen. Tidak ada berkas SQLite di target yang ditolak. |
| Skema zakatchain | Role sementara mewarisi hak aplikasi zc_backend. Skrip hanya mengirim GET. Kesiapan database ok, blockchain degraded sesuai RPC nonaktif. Empat permintaan kampanye bersamaan mendapat 200. Tanpa sesi 401, ID tidak valid 400. |
| Isolasi | Keanggotaan zc_backend dicabut dan akses role ke zakatchain diperiksa sebelum uji tulis. Kedua mode menolak search_path yang tidak sesuai sebelum listen. |
| Skema zc_db10 | Satu akun USER lokal sintetis dan satu audit registrasi. Akses transaksi ditolak 403. Setelah SIGTERM dan startup ulang dengan kunci uji yang sama, sesi lama mengembalikan USER yang sama. Setelah logout sesi ditolak 401. |
| Pembersihan | Verifikasi setelah SIGTERM menunjukkan nol koneksi role dan nol sesi pengguna aktif. Skema dan role latihan dihapus setelah pemeriksaan penanda. Skema asli tetap 16 tabel RLS, nol baris, sembilan sequence pernah terpakai. Nol akun Auth, bucket dan objek. |

### Mengulang di staging yang disetujui

1. Pastikan staging DB-06 kosong dan tidak ada penulis lain. Gunakan salinan terisolasi, CA resmi dengan path absolut dan koneksi langsung port 5432. Periksa [panduan koneksi Supabase](https://supabase.com/docs/guides/database/connecting-to-postgres). Jangan gunakan role postgres, URL database generik atau kredensial proyek aktif.
2. Setelah persetujuan, buat role zc_db10_runtime berumur pendek dengan batas empat koneksi, tanpa hak administrasi. Tandai kepemilikan putaran. Untuk uji GET, berikan keanggotaan zc_backend dengan INHERIT TRUE dan SET FALSE, search_path hanya zakatchain. Dari direktori backend tetapkan ZC_PG_PROJECT_REF dan ZC_PG_CA_FILE. Alirkan sandi acak melalui stdin ke `npm run test:postgres:runtime -- --read`. Role ini memiliki hak aplikasi, sehingga pembatasan GET berlaku pada skenario uji.
3. Setelah semua koneksi ditutup, cabut keanggotaan tersebut. Buat skema latihan zc_db10 dari `backend/blockchain/models/postgresSchema.sql` dengan nama skema dan role khusus uji. Batasi akses skema, tabel, sequence dan fungsi dari PUBLIC, anon, authenticated dan service_role. Periksa penanda, RLS, search_path khusus zc_db10 dan ketiadaan hak pada zakatchain. Jalankan `npm run test:postgres:runtime -- --write-fixture` dengan sandi melalui stdin. Skrip menyiapkan ENV_FILE kosong, direktori unggahan dan kunci lokal acak untuk kedua proses.
4. Setelah uji berhasil atau gagal, tutup proses, nonaktifkan login dan periksa kepemilikan serta sesi. Bersihkan hanya objek uji yang disetujui. Periksa ulang kondisi awal melalui koneksi independen. Jangan memindahkan arsip, membuka RPC atau menjalankan seeder.

**Batas konfigurasi.** [TERVERIFIKASI: backend/.env.example, backend/blockchain/models/runtimeDatabase.ts] Untuk proses biasa dengan izin staging, sediakan ENV_FILE khusus, NODE_ENV=staging, DATABASE_DRIVER=postgres, ZC_PG_PROJECT_REF, ZC_PG_CA_FILE, ZC_PG_PASSWORD dari pengelola rahasia, JWT_SECRET acak, AUTH_ENCRYPTION_KEY acak 64 digit heksadesimal dan UPLOAD_DIR absolut untuk bukti lokal. Gunakan BLOCKCHAIN_RPC_URL=http://127.0.0.1:1 dan bind loopback. Kosongkan DATABASE_PATH, DATABASE_URL, signer, alamat kontrak dan kredensial DOKU. ZC_PG_SCHEMA bawaan zakatchain. Batasi CORS ke satu origin loopback. Setelah role uji dicabut, akses baru memerlukan provisioning ulang. Untuk kembali ke SQLite, hentikan proses dan mulai ulang dengan konfigurasi lokal asli tanpa variabel ZC_PG_*. Tidak ada migrasi otomatis atau sinkronisasi dua arah. CLI tetap memakai SQLite.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff 97fe618] T1 173/173, PG lokal 27/27, T3 serta gas 27/27. Kontrak, layanan blockchain, aturan hash dan pembayaran tidak berubah. Latihan ini belum menguji origin HTTPS, pemulihan terpadu Auth dan Storage, failover setelah COMMIT atau review silang D0.

## 14. DB-11 · Pemulihan terpadu di Supabase staging

[TERVERIFIKASI: basis 106cf43df2110192dad0ca534b8384f948a90606, backend/blockchain/tests/supabaseRecoveryCases.ts, npm run test:supabase:recovery] Pada 21 Desember 2026, Express lokal menggunakan dua skema privat PostgreSQL 17.12 lewat TLS 1.3 pada proyek DB-06. Penulis dihentikan sebelum pengambilan snapshot. Kedua akun, draf, laporan, gambar dan pembayaran sandbox seluruhnya sintetis.

| Pemeriksaan | Hasil setelah pemulihan |
| --- | --- |
| PostgreSQL | Jumlah dan sidik jari isi 16 tabel cocok sebelum penulisan baru, termasuk 23 baris dan 12 nilai sequence. Sumber tetap identik setelah tes. |
| Auth | Kedua akun dibuat ulang dengan UUID dan metadata yang sama serta sandi acak baru. Cookie yang sudah logout tetap ditolak 401. Donor tetap USER. ADMIN masuk dengan faktor MFA semula tanpa pendaftaran ulang. |
| Draf | Pemilik dapat membaca isian. Anonim mendapat 401 dan donor 403. Kunci acak lain serta konteks pemilik yang salah gagal mendekripsi. |
| Storage | Bukti belum ada di bucket kedua menghasilkan UNAVAILABLE. Setelah PNG dikembalikan dengan nama yang sama, byte, SHA-256 dan hash laporan cocok. Akses langsung publik, anonim dan donor ditolak. Inventaris menemukan satu objek tanpa berkas hilang atau yatim. |
| BE1 | Konfirmasi pertama menghasilkan PAID. Setelah pemulihan, konfirmasi yang sama menghasilkan ALREADY_PROCESSED, satu pembayaran CONFIRMED, satu event SANDBOX_CONFIRMED dan total Rp150.000. |
| CH2 | Simulasi status lokal tetap REVOKED dan REJECTED. Permintaan rekonsiliasi oleh ADMIN ditolak 409. Tidak ada signer, pengiriman transaksi, atau perubahan kontrak. |

[TERVERIFIKASI: backend/blockchain/utils/paymentSettlement.ts:85–93,118–124, Supabase execute_sql] Percobaan pertama berhenti karena tes mengharapkan PAID pada pengulangan. Database menunjukkan satu donasi terkonfirmasi dan satu event konfirmasi. Setelah pembersihan, uji ulang dengan ekspektasi duplikat yang benar lulus tanpa mengubah logika pembayaran.

[TERVERIFIKASI: backend/blockchain/tests/supabaseStagingFixtures.ts, backend/blockchain/tests/postgresStagingBackup.ts] Waktu **10.673 ms** dihitung mulai sebelum restore SQL hingga verifikasi ulang sumber, termasuk pembuatan ulang identitas dan pemeriksaan HTTP. [ASUMSI: TESTING.md T6] Sampel ini memenuhi sasaran latihan 15 menit tanpa kehilangan baris snapshot. Pengukuran mengecualikan persiapan skema, pembuatan snapshot dan pembersihan. [Cadangan database Supabase](https://supabase.com/docs/guides/platform/backups) tidak memuat isi objek Storage. PNG disalin terpisah di memori. Kunci enkripsi tetap tersedia dalam proses uji. Latihan tidak memulihkan sandi lama, seluruh layanan Auth, kunci yang hilang, PITR atau proyek lain.

### Mengulang hanya setelah persetujuan

1. Ikuti §12 langkah 1–2 dengan penanda baru per putaran. Pastikan Auth dan Storage kosong. Gunakan kunci sementara hanya untuk proyek DB-06. Skrip menghapus dan membuat ulang dua identitas uji dan membuat dua bucket privat.
2. Gunakan koneksi langsung dan CA seperti §12 langkah 3 tanpa soket lokal. Dari direktori backend jalankan `npm run test:supabase:recovery` dengan lima baris stdin dari proses tepercaya. Urutannya sandi penulis, sandi pemulihan, penanda, kunci publik dan kunci rahasia sementara. Jangan menulis nilainya ke argumen, berkas, terminal atau log.
3. Pada hasil apa pun, pastikan pembersihan akun, objek dan bucket selesai. Jalankan pemeriksaan dan pembersihan terbatas §12 langkah 4. Cabut kunci sementara. Jika proses terputus, periksa kepemilikan setiap objek sebelum bertindak dan hentikan bila identitasnya meragukan.

[TERVERIFIKASI: Supabase execute_sql, Dashboard API Keys] Setelah kedua putaran, nol skema dan role uji, akun, identitas, sesi Auth, bucket dan objek. Kunci sementara sudah dicabut. Skema zakatchain tetap kosong dengan 16 tabel RLS dan sembilan sequence pernah terpakai.

[TERVERIFIKASI: npx tsc --noEmit, npm test, npm run test:postgres, npx hardhat compile --force, npm run test:gas, git diff 106cf43] T1 173/173, PostgreSQL lokal 27/27, T3 dan gas masing-masing 27/27. Host asing ditolak sebelum koneksi. Kode runtime tetap sama dan SQLite tetap bawaan. Status rilis HOLD sampai review D0 dan pemeriksaan lingkungan tujuan.

## 15. OP2 dan OP3 · Railway untuk frontend lokal

[TERVERIFIKASI: 6aa28d1, backend/blockchain/models/runtimeDatabase.ts, backend/blockchain/index.ts, frontend/vite.config.ts] Railway dan Render memakai PostgreSQL staging, bucket privat, origin tunggal `http://127.0.0.1:5173`, token proxy dan RPC nonaktif. Identitas host parsial atau campuran menggagalkan startup. Session Pooler Singapura memakai port 5432, maksimum dua koneksi per proses dan verifikasi CA. Koneksi langsung tetap untuk proses lokal. Setelah Enforce SSL diaktifkan pada staging, pg_stat_ssl menunjukkan TLS 1.3 di sisi database. Startup memeriksa hak role, skema dan RLS.

[TERVERIFIKASI: backend/blockchain/tests/runtimeDatabase.test.ts, npm test, npm run test:postgres, npm run test:gas, npx tsc, npm run lint, npm run build] Pada 6aa28d1, T1 lulus 7 tes operasi dan 169 tes inti, PostgreSQL lokal 27/27, frontend 20/20, kontrak dan gas 27/27. Kontrak, logika hash, layanan blockchain dan aturan pembayaran sama dengan 638bf5f. Pada Express loopback dengan identitas Railway simulasi dan Supabase staging, liveness 200, akses langsung ke readiness, kampanye dan bukti 403, readiness dan kampanye bertoken 200, bukti dan profil tanpa sesi 401. Uji ini belum membuktikan jalur dari Railway.

[TERVERIFIKASI: Dashboard Render dan Railway, 21 Desember 2026] Render meminta kartu sehingga layanan tidak dibuat. Proyek Railway zakatchain-staging dibuka pada Trial dengan batas 30 hari atau kredit US$5. Pantau pemakaian dan status layanan sebelum demo. Jangan upgrade atau memasukkan kartu. [Railway Free](https://docs.railway.com/pricing/free-plan) dapat menidurkan layanan dan menghentikannya ketika kredit habis. Region otomatis.

### Hasil aktivasi pada 21 Desember 2026

[TERVERIFIKASI: git diff 6aa28d1 c86b132 -- backend frontend blockchain, railway service status, Dashboard Railway] Ekspor 120 berkas backend dari 6aa28d1 identik dengan c86b132. Unggah manual dengan CLI 5.91.2 berhasil pada satu layanan zakatchain-staging. Lingkungan bawaan Railway bernama `production`, tetapi aplikasi memakai NODE_ENV=staging dan hanya terhubung ke Supabase staging. Status SUCCESS, port 8080. Push Git berikutnya tidak otomatis memperbarui layanan ini. Token deploy sementara dicabut, formulir lokal ditutup dan berkas impor sementara dihapus.

[TERVERIFIKASI: GET HTTPS dan npm run dev dari frontend] GET /health 200. Tanpa token, /health/ready, /api/campaigns, /api/auth/me dan /uploads/fixture.png mengembalikan 403. Dengan token, readiness 200, database, konfigurasi dan Storage ok, blockchain degraded, antrean nol. Vite pada `http://127.0.0.1:5173` mendapat 200 untuk kampanye, 401 untuk profil dan bukti tanpa sesi, serta 404 untuk origin asing. Hasil sama setelah port 5000 dan 8545 kosong. Konfigurasi privat Vite berada di luar Git pada laptop uji. Cukup jalankan `npm run dev` dari direktori `frontend` di laptop itu. Pengujian ini belum mencakup login, MFA, unggah atau transaksi dari host.

### Prosedur aktivasi staging

1. Gunakan satu layanan zakatchain-staging pada proyek privat. Ekspor hanya direktori backend yang sudah diuji dari branch `tirta/railway-staging` dengan git archive. Gunakan token proyek sementara untuk satu lingkungan. Jalankan CLI dari direktori ekspor backend. Jangan mengirim direktori kerja laptop. Cabut token deploy sesudah verifikasi atau jika proses terhenti.
2. Gunakan [Railpack Node 24](https://railpack.com/languages/node) dengan RAILPACK_NODE_VERSION=24 dan RAILPACK_PRUNE_DEPS=false karena tsx dipakai saat startup. Atur NODE_ENV=staging, DATABASE_DRIVER=postgres, HOST=0.0.0.0, TRUST_PROXY=1. Railway menyediakan PORT dan [identitas proyek, lingkungan dan layanan](https://docs.railway.com/variables/reference). Pertahankan ZC_PG_SCHEMA=zakatchain, PROOF_STORAGE_DRIVER=supabase, SUPABASE_PROOF_BUCKET=zc-staging-proofs dan BLOCKCHAIN_RPC_URL=http://127.0.0.1:1. Gunakan origin Vite di atas untuk CORS_ORIGIN, PUBLIC_FRONTEND_URL serta AUTH_REDIRECT_ORIGIN. Jangan pasang signer, alamat kontrak, DOKU atau URL database generik.
3. Gunakan [variabel layanan Railway](https://docs.railway.com/guides/variables) untuk konfigurasi staging. Tetapkan ENV_FILE=/dev/null. Saat startup, dekode sertifikat publik ZC_CA_BASE64 ke berkas sementara dengan izin privat, ekspor path absolut ZC_PG_CA_FILE lalu jalankan `node --import tsx blockchain/index.ts`. Pertahankan kunci enkripsi staging untuk membuka data yang sudah ada. Sediakan ZC_PROXY_TOKEN unik berupa 32 byte acak heksadesimal. Jangan memasukkan rahasia ke Git, argumen, log atau variabel VITE_*.
4. Pastikan GET /health mengembalikan 200, akses langsung /api, /uploads dan /health/ready tanpa token ditolak 403, serta readiness bertoken menunjukkan database, konfigurasi dan Storage ok. Blockchain tetap degraded. Periksa status deployment Railway sebelum mengaktifkan proxy.
5. Di luar repo, simpan JSON privat di `~/.config/zakatchain/railway-proxy.json` dengan izin 0600. Isi target dengan origin HTTPS *.up.railway.app milik layanan yang sudah diverifikasi dan token dengan nilai ZC_PROXY_TOKEN. Jalankan `npm run dev` dari frontend. Akses melalui 127.0.0.1:5173 saja. Pastikan kampanye mengembalikan 200 dan bukti tanpa sesi mendapat 401 sebelum menghentikan API lokal. Ulangi setelah port 5000 berhenti.
6. Untuk kembali ke backend lokal, hentikan Vite dan nonaktifkan berkas proxy di luar repo. Mulai kembali backend dengan konfigurasi staging lokal yang disimpan terpisah, periksa kesiapan lalu jalankan ulang Vite. Hentikan layanan cloud jika diperlukan setelah memastikan tidak ada penulisan yang belum selesai. Gunakan hanya data sintetis. Rilis produksi, review D0 dan Sepolia tetap terpisah.

## 16. Dari staging sampai hanya frontend lokal

Urutan usulan setelah persetujuan tahap terkait.

1. **Kompatibilitas API lokal.** Tinjau bukti DB-05 hingga DB-11 bersama reviewer lain. Lengkapi T7 lintas layanan pada lingkungan berizin. Jangan membuka jalur produksi sebelum bukti kesiapan lengkap.
2. **Staging privat.** Gunakan hasil §14 sebagai acuan. Setelah persetujuan, uji pemulihan kunci dari penyimpanan terpisah dan kegagalan Storage, RPC, serta DB setelah receipt pada host tujuan. Pastikan data lama tidak ikut dalam daftar retry.
3. **Express di server.** [TERVERIFIKASI: backend/package.json:4, backend/blockchain/index.ts:33–34,63–116,246–253] Jalankan npm start di layanan Node persisten dengan HTTPS, port sesuai host, trust proxy dan origin yang spesifik. Gunakan satu penulis blockchain per signer karena antrean nonce hanya dalam proses di `backend/blockchain/utils/web3.ts:192–205`. Simpan kunci hanya di server. Pisahkan owner dari registrar.
4. **Sepolia setelah persetujuan deploy.** [TERVERIFIKASI: backend/blockchain/models/db.ts:89–107,228–238, backend/blockchain/utils/web3.ts:250–284] Baris transaksi tidak menyimpan chain ID atau alamat kontrak. Probe memeriksa keberadaan kode, tidak menjamin identitas bytecode. Ikat lingkungan ke satu jaringan dan deployment. Pastikan chain ID 11155111, alamat, bytecode, owner, registrar dan dana uji sesuai sebelum membuka penulisan. Jika salah, hentikan penulisan. Verifikasi kontrak di explorer. Uji satu laporan fiktif, receipt, verifikasi independen, pencabutan owner dan rekonsiliasi. Jangan menulis identitas atau alasan privat ke event. [Sepolia adalah testnet](https://ethereum.org/developers/docs/networks/).
5. **Frontend saja di laptop.** [TERVERIFIKASI: frontend/src/utils/api.ts:3–16, frontend/vite.config.ts:10–19, frontend/src/web3.ts:13–31, frontend/src/pages/admin/NetworkMonitorPage.tsx:55–68] Saat dev, VITE_API_URL tidak mengganti proxy. Arahkan /api dan /uploads melalui Vite ke Express HTTPS. Cocokkan origin, cookie Secure, HttpOnly, SameSite dan tautan pemulihan dengan URL frontend yang diuji. Jangan melemahkan CSRF atau memakai wildcard. Atur chain ID, alamat dan RPC publik baca-saja tanpa rahasia di browser. Hentikan API lokal dan Hardhat saat uji penerimaan. Dari `frontend/` jalankan hanya `npm run dev`, uji login/MFA, draf, unggah, akses bukti sesuai role, konfirmasi dan explorer. Pastikan tidak ada koneksi ke port lokal 5000 atau 8545.

**Batas rilis dan pembatalan.** Jika perbandingan gagal, hentikan penulis baru, simpan bukti uji, rekonsiliasi receipt yang mungkin sudah ada dan pulihkan versi staging yang tervalidasi. Rollback database tidak membatalkan transaksi publik. Jangan arahkan staging ke arsip lokal. Persetujuan hosting hanya mencakup staging privat di §15. Tinjauan silang D0 dan persetujuan terpisah untuk produksi atau Sepolia masih diperlukan.
