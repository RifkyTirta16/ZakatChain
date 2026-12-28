# Session Log

## 2026-12-22 — Deploy ZakatVerify Sepolia & Integrasi Railway Staging
- [TERVERIFIKASI: blockchain npm test 27/27, Etherscan V2, 4 tx Sepolia] Deploy `ZakatVerify.sol` ke Ethereum Sepolia (`11155111`) di `0x156c9910cb71de95C167a9731eE352A69E83fF5D` (tx `0xa36d5def364c97aa9680f009300b0753c053219e7e2d16b8515bf7f47644a975`, bytecode exact match), terverifikasi di Etherscan V2 (`#code`, `#readContract`); Sourcify gagal 404 karena API v1 deprecated di hardhat-verify 2.1.4.
- [TERVERIFIKASI: setRegistrar, registerReport, revokeReport, staticCall] Memisahkan `owner()` (`0x32F54E7938a5d5d2652ee6a1f432Da6eF03F4f93`) dan hot-signer `registrar()` (`0xE803833cD5e1017DB45512CC13FBAb3DD26e24d4`, tersimpan privat 0600 di `~/.config/zakatchain/sepolia-registrar.env`). Smoke test sintetis non-PII lulus penuh termasuk penolakan revoke oleh registrar dan sticky revocation.
- [TERVERIFIKASI: a4555c8, backend tsc + npm test 177/177, Railway deployment e6f41ede, live HTTPS] Memperbarui guard fail-closed di `backend/blockchain/models/runtimeDatabase.ts` + `runtimeDatabase.test.ts` untuk Sepolia ter-pin + registrar khusus di Railway, memasang env Sepolia (khusus registrar) + `frontend/.env.local` (publik baca-saja), dan memverifikasi live HTTPS Railway: `/health` 200, tanpa token 403, `/health/ready` 200 (`blockchain: healthy`), `/api/public/network` 200 (`Sepolia Testnet`), serta lookup explorer live ke Sepolia.

## 2026-12-21 — OP2/OP3 · Aktivasi Railway
- [TERVERIFIKASI: railway service status, docs/PHASE_4_5_AUDIT.md §15] Ekspor backend 6aa28d1 identik dengan c86b132. Deployment manual SUCCESS, Supabase staging dan Storage siap. Diff kontrak serta layanan blockchain terhadap 638bf5f kosong.
- [TERVERIFIKASI: GET HTTPS, npm run dev, ss] Tanpa token 403. Lewat Vite, kampanye 200, profil dan bukti tanpa sesi 401, origin asing 404 sebelum dan sesudah penghentian layanan lokal. Antrean nol, RPC tetap nonaktif.
- [TERVERIFIKASI: Dashboard Railway, stat] Token deploy dicabut, salinan impor dihapus, proxy privat 0600. Pemeriksaan HTTPS lulus kembali setelah pencabutan. Uji login dan unggah melalui Railway masih tertunda.

## 2026-12-21 — OP2/OP3 · Persiapan Railway tanpa kartu
- [TERVERIFIKASI: 6aa28d1] backend/blockchain/models/runtimeDatabase.ts, backend/blockchain/index.ts, backend/blockchain/tests/runtimeDatabase.test.ts dan frontend/vite.config.ts menambah validasi Railway serta proxy lokal. Diff kontrak dan layanan chain terhadap 638bf5f kosong.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §15] T1 176/176, PG 27/27, T2 20/20, kontrak dan gas masing-masing 27/27. TypeScript, lint, build, pemeriksaan bundel setelah build dan GET dari loopback ke staging lulus.
- [TERVERIFIKASI: Dashboard Railway] Proyek privat dibuat pada Trial setelah Render meminta kartu. Pengujian HTTPS dari host masih diperlukan sebelum menghentikan API lokal.

## 2026-12-21 — OP2/OP3 · Persiapan Render Free Singapura
- [TERVERIFIKASI: 463fc1e, Supabase pg_stat_ssl] Koneksi pooler ke PostgreSQL semula tanpa SSL. Setelah Enforce SSL aktif, TLS 1.3, role dan kesiapan database lulus.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §15] T1 175/175, PG 27/27, T2 20/20, T3 dan gas 27/27. TypeScript, lint, build dan uji konfigurasi proxy lulus.
- [TERVERIFIKASI: Dashboard Render] Login untuk pemasangan rahasia dan verifikasi HTTPS masih tertunda. Konfigurasi sementara tetap memakai API lokal.

## 2026-12-21 — Phase 4.5 DB-11 · Pemulihan terpadu
- [TERVERIFIKASI: backend/blockchain/tests/supabaseRecoveryCases.ts, npm run test:supabase:recovery] Pemulihan 23 baris, 16 tabel dan 12 sequence, identitas dengan sandi baru, MFA, draf dan PNG privat lulus. Ekspektasi duplikat diperbaiki menjadi ALREADY_PROCESSED sesuai backend/blockchain/utils/paymentSettlement.ts.
- [TERVERIFIKASI: Supabase execute_sql, Dashboard API Keys] Satu kredit dan satu laporan dicabut. Setelah pembersihan kondisi awal cocok dan kunci sementara dicabut.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §14] TypeScript lulus, T1 173/173, PG lokal, T3 dan gas masing-masing 27/27. Kode runtime tetap. Review D0 dan pengujian host tujuan belum dilakukan.

## 2026-12-21 — Phase 4.5 DB-10 · Pemilihan database saat startup
- [TERVERIFIKASI: backend/blockchain/models/runtimeDatabase.ts, backend/blockchain/index.ts] PostgreSQL khusus staging dengan pemeriksaan TLS, hak dan skema sebelum listen. SQLite tetap bawaan. Tidak ada perubahan logika blockchain.
- [TERVERIFIKASI: backend/blockchain/tests/postgresRuntimeStaging.ts, Supabase execute_sql] GET di zakatchain, lalu akses dicabut sebelum tulis di zc_db10. Sesi bertahan setelah restart dan ditolak setelah logout. Role dan skema uji sudah dihapus.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §13] T1 173/173, PostgreSQL lokal 27/27, T3 dan gas 27/27. Review D0 dan pemulihan terpadu masih tertunda.

## 2026-12-21 — Phase 4.5 DB-09 · Konkurensi dan pemulihan staging
- [TERVERIFIKASI: backend/blockchain/tests/postgresConcurrencyCases.ts, backend/blockchain/tests/postgresStagingDrill.ts] Enam webhook sah satu kredit, persetujuan setelah pencabutan 409, putus sebelum commit tidak mengubah saldo.
- [TERVERIFIKASI: backend/blockchain/tests/postgresStagingBackup.ts, npm run test:postgres:drill] Pemulihan dan verifikasi lokal 142 ms, Supabase TLS 3.929 ms. Isi 16 tabel dan 12 sequence cocok, draf privat terbaca pemilik, PNG MATCH, REVOKED tetap.
- [TERVERIFIKASI: Supabase execute_sql, docs/PHASE_4_5_AUDIT.md §12] Dua skema dan role latihan dihapus, skema asli tetap kosong. T1 169/169, PG 27/27, T3 dan gas 27/27. Tanpa perubahan runtime atau deploy.

## 2026-12-21 — Phase 4.5 DB-08 · Integrasi Supabase staging
- [TERVERIFIKASI: backend/blockchain/tests/supabaseStagingCases.ts, backend/blockchain/tests/postgresStagingHttp.ts] Dua login email sintetis, profil, MFA ADMIN, unduhan privat, penolakan akses langsung, MATCH dan PENDING_BLOCKCHAIN lulus bersama di PostgreSQL TLS.
- [TERVERIFIKASI: backend/blockchain/tests/supabaseStagingFixtures.ts, Supabase query_logs, execute_sql, Dashboard API Keys] DELETE awal 400, sisa PNG diverifikasi dan dibersihkan. Header JSON hanya untuk permintaan berisi data. Uji ulang dari kosong lulus, rollback dan pembersihan terverifikasi, kunci dicabut dan role nonaktif.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §11] T1 169/169, PG lokal 27/27, T3 dan gas 27/27. Peringatan pg lama masih muncul. Tanpa email, perubahan runtime atau deploy.

## 2026-12-21 — Phase 4.5 DB-07 · Express dan Supabase staging
- [TERVERIFIKASI: backend/blockchain/tests/postgresStagingHttp.ts, backend/blockchain/tests/postgresHttpCases.ts] TLS dengan CA dan hostname tervalidasi. MFA lokal, akses bukti, BSZ dinamis, sandbox, rekonsiliasi, hash MATCH dan PENDING_BLOCKCHAIN.
- [TERVERIFIKASI: Supabase execute_sql, list_migrations] Rollback diverifikasi pada koneksi baru. Nol baris di 16 tabel, nol sesi role uji. NOLOGIN, sandi dikosongkan dan keanggotaan dicabut.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §10] T1 169/169, PG 27/27, T3 dan gas 27/27. Peringatan pg untuk kueri bersamaan pada satu klien. Tidak ada deploy atau perubahan runtime.

## 2026-12-21 — Phase 4.5 DB-06 · Supabase staging
- [TERVERIFIKASI: Supabase list_migrations, docs/PHASE_4_5_AUDIT.md §9] Proyek Singapura terpisah pada biaya tercantum USD 0/bulan. Migrasi db06_private_zakatchain_staging, 16 tabel privat, role NOLOGIN.
- [TERVERIFIKASI: backend/blockchain/tests/postgresStagingCases.ts] Tes lokal awal membedakan penolakan UPDATE alokasi karena izin dari penolakan INSERT oleh trigger. Uji staging memakai SAVEPOINT dan ROLLBACK eksplisit. Dua pengecekan ulang mengonfirmasi nol baris dan sequence tak terpakai.
- [TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.integration.ts, npm test, npm run test:postgres, git diff ce55da5] Hash v2 dan kunci kontrak cocok, T1 169/169, PG 27/27, T3 dan gas 27/27. Tanpa perubahan runtime atau deploy. Review D0 dan uji koneksi langsung masih diperlukan.

## 2026-12-21 · OP3 #32 · basis 56db171
- [TERVERIFIKASI: backend/blockchain/tests/op3ReleaseRollbackDrill.test.ts, backend/blockchain/tests/op3Fixture.ts, backend/blockchain/tests/op3Snapshot.ts] Validasi kunci, DB dan bukti sebelum pemulihan ke lokasi baru. Fixture FK terisolasi setelah proteksi alokasi final menolak perubahan.
- [TERVERIFIKASI: TESTING.md] TypeScript lulus, backend 169/169 menjadi 175/175. OP3 8/8, lintas versi 8cf8af7 dan 56db171 lulus 1/1, waktu sampai siap 984,7 ms.
- AGENTS.md dan HANDOVER.md diperbarui. HOLD, belum ada akses staging, deploy, push atau merge. Perlu rekonsiliasi event setelah snapshot dan review B.

## 2026-12-21 · OP3 #32 · rekonsiliasi pascasnapshot
- [TERVERIFIKASI: backend/blockchain/tests/op3PostSnapshot.test.ts] Satu event hilang saat readiness 200, termasuk FAILED tanpa selisih saldo. Simulasi ulang bertanda tangan tidak menggandakan saldo atau audit.
- [TERVERIFIKASI: TESTING.md, basis bca87d9] TypeScript lulus, OP3 10/10, gabungan pembayaran 28/28, backend 177/177 dan dua versi 2/2.
- HANDOVER.md dan AGENTS.md diperbarui. HOLD untuk sesi baru setelah snapshot, review dan latihan staging. Tidak ada perubahan aplikasi.

## 2026-12-21 — Phase 4.5 DB-05 · Konflik dan pemulihan PostgreSQL
- [TERVERIFIKASI: backend/blockchain/tests/postgresConcurrencyCases.ts] Sebelumnya webhook duplikat dan approval yang beradu dengan pencabutan menghasilkan 500. Sesudah perbaikan enam webhook 200 dengan satu kredit, approval 409 dan pencabutan tetap berlaku.
- [TERVERIFIKASI: backend/blockchain/models/postgresAdapter.ts, backend/blockchain/utils/paymentSettlement.ts, backend/blockchain/controllers/proofController.ts] Dua pengulangan maksimal untuk abort 40001 di dua jalur tersebut. Tanpa retry RPC.
- [TERVERIFIKASI: backend/blockchain/tests/postgresRecoveryCases.ts] Satu akun USER untuk dua login simulasi, rekonsiliasi setelah kegagalan audit tanpa pengiriman ulang.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §8] TypeScript lulus, T1 169/169, PostgreSQL 27/27 dua kali, T3 dan gas 27/27. Review D0 tertunda, tanpa staging atau deploy.

## 2026-12-21 — Phase 4.5 DB-04.5 · HTTP Express
- [TERVERIFIKASI: backend/blockchain/index.ts, backend/blockchain/utils/readiness.ts] Koneksi PostgreSQL hanya untuk pengujian, skema kosong ditolak 503.
- [TERVERIFIKASI: backend/blockchain/models/sqlDialect.ts, backend/blockchain/models/postgresAdapter.ts] Periode UTC/WIB, pencocokan NULL, alias dan pencarian pada query aplikasi.
- [TERVERIFIKASI: backend/blockchain/tests/postgresHttpCases.ts, docs/PHASE_4_5_AUDIT.md §7] TypeScript, T1 169/169, PostgreSQL 21/21, T3 dan gas 27/27. Uji MFA, pembayaran sandbox berulang, draf, bukti, hash MATCH dan antrean saat RPC mati. Review silang masih diperlukan.

## 2026-12-20 — Phase 4.5 DB-04 · PostgreSQL terisolasi
- [TERVERIFIKASI: backend/blockchain/models/postgresSchema.sql] 16 tabel, 12 FK, 26 indeks bernama, 6 trigger, view dan RLS khusus backend.
- [TERVERIFIKASI: backend/blockchain/tests/postgresAdapter.integration.ts, backend/blockchain/tests/postgresSchemaCases.ts] 20/20 integrasi, termasuk penguncian alokasi, draf serentak, hak akses, audit dan pemulihan pg_dump/pg_restore.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §6] TypeScript, T1 168/168, T3 dan gas 27/27, curl SQLite 401/403/400/409/201. Tidak mengubah kode blockchain, Supabase atau database aktif.

## 2026-12-20 — Phase 4.5 DB-03 · adapter PostgreSQL
- [TERVERIFIKASI: backend/package.json, backend/package-lock.json] pg dan @types/pg 8.23.1 terpasang. Binding sqlite3 dibangun ulang setelah instalasi tanpa skrip. npm ci terisolasi dan audit backend lulus.
- [TERVERIFIKASI: backend/blockchain/models/db.ts, backend/blockchain/models/postgresAdapter.ts] Pool eksplisit, parameter terikat, parser lokal dan transaksi memakai satu klien. Default tetap SQLite.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §5] TypeScript, T1 168/168, integrasi pg 12/12, T3 dan gas 27/27, curl 401/403/400/409/201. Tidak ada perubahan kontrak, aturan hash, DB aktif, atau transaksi publik.

## 2026-12-20 — Phase 4.5 DB-01 · audit sebelum migrasi
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md] Tree 4f7f7f4 identik dengan main 8cf8af7. T1 165/165, T3 27/27. Supabase hanya dibaca metadatanya.
- SQLite readOnly menunjukkan tiga MISMATCH berstatus bukti REJECTED, satu MATCH tanpa lampiran. Tidak ada yang lolos canRegisterReport. Penyebab selisih belum diketahui.
- Pengguna memilih arsip tetap lokal, staging sintetis terpisah. Belum memigrasi, mengubah hash, melakukan deploy atau mengirim transaksi.
- [TERVERIFIKASI: docs/PHASE_4_5_AUDIT.md §4] DB-02 SQLite dan PostgreSQL 18.4 via psql, 7/7 cocok, 6/6 perubahan terdeteksi. Tabel sementara di-rollback dan server dihentikan. Driver Node dan Supabase 17 belum diuji.

**2026-12-20 · Phase 4 · basis a2f07e5** [TERVERIFIKASI: T1–T3, curl]
- frontend/src/hooks/useDistributionForm.ts dan frontend/src/components/distribution/distributionFormUtils.ts melepas ID jika nama berubah dan membatasi input. Regresi di frontend/tests/distributionForm.test.ts.
- backend/blockchain/controllers/transactionController.ts memeriksa pasangan dua kali. backend/blockchain/tests/transaction.test.ts menguji 404/409.
- Setelah sandbox membatasi proses Node, uji terisolasi lulus API 165, UI 20, kontrak 27 termasuk uji ulang gas. TypeScript, build, lint lulus. curl 401/403/400/409/201 dengan RPC nonaktif. Review D0 tertunda.

## 2026-12-20 · AU2 #26 · basis 8cf8af7
- [TERVERIFIKASI: backend/blockchain/utils/supabaseAuth.ts, backend/blockchain/tests/recoveryOrigin.test.ts] HTTP loopback dibatasi ke development/test. Regresi 202 menjadi 503 tanpa panggilan provider.
- [TERVERIFIKASI: TESTING.md] TypeScript dan 166/166 tes lulus setelah melengkapi arsip uji dengan sumber kontrak. Peta tes di AGENTS.md diperbarui.
- Hanya simulasi lokal. T7 HTTPS, SOP dua petugas dan review B tertunda.
- [TERVERIFIKASI: git merge-file, 21 Desember 2026] Entri AU2 di kedua log ditempatkan setelah Phase 4 agar tidak bertabrakan dengan catatan Phase 4.5 di main 56db171.

## 2026-12-20 — DOC2 #33 · Integrasi dari 79a2bb6
- [TERVERIFIKASI: git merge-base dan perbandingan isi Git] Peta e85292d, explorer 4acd7b0, distribusi 18c96c4, pembayaran 8ccf555, transaksi efc6527. Perbedaan lintas branch hanya pada dokumentasi dan memori.
- [TERVERIFIKASI: npm test, tsc, lint, build, Hardhat] API 164/164, frontend 17/17, kontrak 27/27 dan laporan gas 27/27. Tidak ada perubahan Solidity, implementasi hash atau skema.
- [TERVERIFIKASI: curl, Chromium] HTTP 200/400/401/403 di loopback. Tiga halaman tampil pada 390 dan 1366 px dengan API simulasi. Tidak menguji layanan eksternal.

## 2026-12-20 — DOC2 #33 backend #2 · 79a2bb6
- [TERVERIFIKASI: git diff, wc -l] backend/blockchain/controllers/transactionController.ts 735 → 324 baris. backend/blockchain/services/chainSyncService.ts mengatur rekonsiliasi dan pencabutan, backend/blockchain/services/chainWriteService.ts menangani antrean, receipt dan perubahan status dengan audit.
- [TERVERIFIKASI: npx tsc --noEmit, npm test] TypeScript lulus. Daftar 164 tes backend sama sebelum dan sesudah dan semua lulus. Hardhat dalam memori 27/27. Berkas kontrak, hash, rute dan middleware tidak berubah.
- [TERVERIFIKASI: curl] Loopback dengan SQLite sementara dan AMIL fiktif: daftar 200, ID salah 400, tanpa sesi 401, reconcile dan revoke 403. Tidak ada deploy jaringan. Review silang tertunda.
## 2026-12-20 — DOC2 · Modularisasi `paymentController.ts` (`refactor/payment-controller-modularization`)
- [TERVERIFIKASI: origin/main 79a2bb6, wc -l, npx tsc --noEmit, paymentWebhook+paymentIntegrity+apiIntegration 31/31, backend npm test 164/164] Memecah `backend/blockchain/controllers/paymentController.ts` (735 -> 296 baris) ke `utils/paymentHelpers.ts` (222), `controllers/paymentSandboxController.ts` (127), dan `controllers/paymentAdminController.ts` (153) serta memperbarui `routes/paymentRoutes.ts` tanpa mengubah path/alias, RBAC, HMAC/replay, maupun settlement atomik.
- [TERVERIFIKASI: AGENTS.md, ARCHITECTURE.md, agent-memory/ARCHITECTURE.md] Peta berkas dan catatan `DOC2` disinkronkan.
## 2026-12-19 — DOC2 · Modularisasi `PovertyMapping.tsx` (`refactor/poverty-mapping-modularization`)
- [TERVERIFIKASI: origin/main 79a2bb6, wc -l, npx tsc -b, oxlint 0/0 pada 97 berkas, vite build 1.99s, npm test 17/17] Memecah `frontend/src/pages/PovertyMapping.tsx` (654 -> 168 baris) ke custom hook `frontend/src/hooks/usePovertyMapping.ts` (206 baris) dan 4 komponen presentasional `<200` baris (`PovertySummarySection.tsx` 110, `PovertyFilterToolbar.tsx` 133, `PovertyMapCanvas.tsx` 169, `PovertyPriorityList.tsx` 104) dengan seluruh perilaku dan invariant level/cakupan BPS tetap terjaga.
- [TERVERIFIKASI: AGENTS.md, ARCHITECTURE.md, agent-memory/ARCHITECTURE.md] Peta berkas dan catatan `DOC2` disinkronkan; commit lokal tanpa push.
## 2026-12-19 — DOC2 · Modularisasi `OnChainExplorer.tsx` (`refactor/onchain-explorer-modularization`)
- [TERVERIFIKASI: origin/main 79a2bb6, wc -l, npx tsc -b, oxlint 0/0 pada 96 berkas, vite build, npm test 17/17] Memecah `frontend/src/pages/OnChainExplorer.tsx` (615 -> 164 baris) ke custom hook `frontend/src/hooks/useExplorerActions.ts` (256 baris) dan 3 komponen presentasional `<200` baris (`ExplorerVerificationCard.tsx` 118, `ExplorerRevokePanel.tsx` 55, `ExplorerTransactionsTable.tsx` 180) dengan seluruh status `badgeStatus.ts`, RBAC Admin, dan `ON_CHAIN_NOTE` tetap terjaga.
## 2026-12-19 — DOC2 · Modularisasi `NewDistributionRecord.tsx` (`refactor/distribution-record-modularization`)
- [TERVERIFIKASI: origin/main 79a2bb6, wc -l, npx tsc -b, oxlint 0/0 pada 98 berkas, vite build, npm test 17/17] Memecah `frontend/src/pages/NewDistributionRecord.tsx` (773 -> 150 baris) ke custom hook `frontend/src/hooks/useDistributionForm.ts` (259 baris), util murni `frontend/src/components/distribution/distributionFormUtils.ts` (144 baris), dan 4 komponen presentasional `<200` baris (`DistributionBasicFields.tsx` 163, `DistributionRegionSection.tsx` 182, `DistributionProofUploader.tsx` 108, `DistributionResultBanner.tsx` 87) dengan seluruh invariant draf privat, validasi alokasi multi-wilayah, dan finalisasi bukti wajib tetap terjaga.
- [TERVERIFIKASI: AGENTS.md, ARCHITECTURE.md, agent-memory/ARCHITECTURE.md] Peta berkas dan catatan `DOC2` disinkronkan.

## 2026-12-19 — SE3 #27 · Verifikasi live bucket privat Supabase Storage, matriks 5 peran & fallback lokal (`083d859`)
- [TERVERIFIKASI: Supabase MCP execute_sql/get_advisors, T1 proofStorage+upload 17/17, TESTING.md, KNOWN_ISSUES.md, PROJECT_STATE.md, HANDOVER.md] Membuat bucket privat `zakat-proofs-staging` (`public: false`, 5 MB, MIME `jpeg/png/pdf`, RLS aktif, `0` policy publik) dan menjalankan uji live T7 terisolasi: unggah PNG sintetis `201` (`file_hash` cocok), akses langsung publik/`anon`/JWT `USER` ditolak (`400`, list `[]`), matriks 5 peran backend lulus (`Anonim 401`, `USER 403`, `AMIL 200/403`, `AUDITOR & ADMIN 200/200`), verifikasi SHA-256 remote `200`, audit `GET /api/proofs/orphans` baca-saja (`3 -> 3`, `0` hapus), simulasi gagal bucket (`503` / `?includeRemote=false` `200`), dan fallback `supabase -> local` tanpa mengubah `proof_url`. Seluruh berkas `/tmp/zakat-se3-live` dihapus bersih. Siap review Anggota B untuk D0.

## 2026-12-19 — AU2 #26 · Verifikasi live `logout?scope=global`, penolakan `otp_expired` & pembersihan URL (`7388a28`)
- [TERVERIFIKASI: TESTING.md, KNOWN_ISSUES.md, frontend/src/components/auth/PasswordRecovery.tsx:20-22, backend/blockchain/utils/supabaseAuth.ts:138-140] Memverifikasi bahwa `PasswordRecovery.tsx` langsung membersihkan query URL via `window.history.replaceState` dan menolak tautan kedaluwarsa/terpakai (`error_code=otp_expired`) tanpa mengubah sandi, serta panggilan live `logoutEmail(s3, true)` (`POST /auth/v1/logout?scope=global`) menolak `2/2` access token lama, `2/2` refresh token lama, dan refresh token `s3` di tenant Supabase aktif (berkas sementara `/tmp/zakat-au2-global` dihapus bersih).

## 2026-12-19 — AU2 #26 · Bukti uji live parsial tenant Supabase & penyegaran KNOWN_ISSUES.md (`108bbbf`)
- [TERVERIFIKASI: TESTING.md, KNOWN_ISSUES.md, agent-memory/ACTIVE_TASK.md] Mendokumentasikan hasil uji live tersensor (`uji_email_1`, DB sementara terisolasi sudah dihapus) terhadap tenant Supabase aktif: `/auth/v1/settings` `200`, `38/38` regresi auth, isolasi peran `USER`/`403`, update profil live tanpa kebocoran PII `audit_logs`, penerimaan email reset sandi nyata, penolakan reset lintas-browser & kode rusak `400`, MFA 4 peran + rotasi kode cadangan, sandi lama `401` vs sandi baru `200`/`202` dengan faktor MFA tetap terjaga, serta catatan terbuka uji `scope=global` melalui `POST /api/auth/reset-password`, origin staging HTTPS, dan SOP MFA 2 petugas.
- [TERVERIFIKASI: KNOWN_ISSUES.md] Menyegarkan daftar temuan dari basis lama `b459f1e` ke `108bbbf` (17 kartu tertutup, 3 gerbang staging `#26`/`#27`/`#32` dan risiko operasi tersisa dirangkum jelas).

## 2026-12-19 — CH2 #25 · Pencabutan dan replay lokal
- [TERVERIFIKASI: backend/blockchain/controllers/transactionController.ts] Gagal membaca owner menghasilkan 503 sebelum antrean transaksi. Sinkronisasi status yang sudah dicabut tetap berjalan.
- [TERVERIFIKASI: backend/blockchain/sync_local_chain.ts] Hash REVOKED yang hilang dilewati agar tidak pernah aktif lagi saat replay. Laporan lain tetap diproses, lalu status keluar 1. Riwayat tersebut tidak muncul di node baru.
- [TERVERIFIKASI: backend/blockchain/tests/chainGovernanceAndRetry.test.ts, T1, T3] Basis cca3ebc, TypeScript lulus, RPC simulasi CH2 4/4, backend 7+157 lulus dengan paralelisme terbatas, Hardhat test:gas 27/27. Tanpa deploy jaringan.

## 2026-12-19 — OP3 #32 · Latihan rilis, beban ringan & rollback terisolasi (`feat/op3-isolated-release-rollback-drill`)
- [TERVERIFIKASI: origin/main f2be023, backend/blockchain/tests/op3ReleaseRollbackDrill.test.ts, op2ReadinessMonitoring.test.ts, TESTING.md, HANDOVER.md, PROJECT_STATE.md, AGENTS.md] Menambahkan suite latihan rilis dan rollback terisolasi (`op3ReleaseRollbackDrill.test.ts`, 2/2 lulus: skenario rilis→beban 30 permintaan + 6 webhook serentak→rollback `v1` dengan paritas tabel/bukti/hash 100% tanpa duplikasi; gerbang kesiapan `503` fail-closed & deteksi korupsi bukti snapshot), memperlonggar batas tunggu start dingin `op2ReadinessMonitoring.test.ts` (12 dtk -> 30 dtk) agar tidak rapuh saat eksekusi paralel di runner padat, menyegarkan `PROJECT_STATE.md`, dan menerbitkan laporan keputusan rilis internal **TUNDA (HOLD)** pada `HANDOVER.md`.
- [TERVERIFIKASI: batas D0] Simulasi terisolasi tidak dianggap memenuhi kriteria host staging berizin; sisa 3 gerbang staging (`#26 AU2`, `#27 SE3`, `#32 OP3`) dan peninjauan Anggota B tetap tercatat terbuka.

## 2026-12-19 — QA2 · Stabilitas tes OP1 dan OP2
- [TERVERIFIKASI: f2be023, npm test] Awal 159/161. OP1 menerima stderr kosong, OP2 melewati batas kesiapan 12 detik. Uji kedua berkas secara paralel 6/7 walau suite dua proses pernah lulus 161/161.
- [ASUMSI] Tekanan memori memperlambat startup. Sinyal kegagalan CLI awal tidak tercatat.
- [TERVERIFIKASI: backend/package.json, npm test] OP1 dan OP2 serial 7/7 lalu kelompok lain maksimal dua berkas bersamaan 154/154. Daftar 161 kasus identik, tanpa perubahan timeout dan assertion.

## 2026-12-19 — DOC2 #33 · Peta modul berisiko, pembaruan status proyek & panduan demo tim (`docs/doc2-demo-guide-and-module-map`)
- [TERVERIFIKASI: origin/main 450308d, PROJECT_STATE.md, ARCHITECTURE.md, agent-memory/ARCHITECTURE.md] Menyegarkan `PROJECT_STATE.md` dari snapshot lama `b459f1e` ke basis `450308d` (M1 10/10 + FE2 + DB1 + DOC1 + OP2), memetakan 5 modul besar berisiko lengkap dengan pemanggil (termasuk temuan bahwa UI aktif hanya memanggil `POST /payments/session`), invariant, tes karakterisasi, peninjau A/B, dan proposal refactor terpisah tanpa mengubah kode produksi.
- [TERVERIFIKASI: simulasi demo T5/T7 terisolasi] Latihan 1 melewati 4 babak end-to-end (`/health/ready` + `/public/distributions` non-PII + `/explorer/verify`, donasi QRIS sandbox `demo_muzakki` -> `/donations/me/overview`, draf + penolakan tanpa bukti `400` + finalisasi PNG `demo_amil`, peta 38 provinsi / 514 kabupaten/kota terpisah + blokir lintas peran `403`). Commit lokal tanpa push.

## 2026-12-18 · DB2 #28
- [TERVERIFIKASI: basis 1caa21c, TESTING.md bagian DB2] Metadata sumber per baris, validasi seed dan penanda simulasi pada API peta. Angka asli 552 wilayah tetap.
- [TERVERIFIKASI: Decimal dan SQLite sementara] Provinsi 22.929.690 jiwa, kabupaten/kota 22.930.120 jiwa. Selisih +430 belum dapat dijelaskan.
- [TERVERIFIKASI: T1 dan T7 backend] TypeScript lulus, peta 7/7, backend 152/152. Review B tertunda. Tidak ada push atau PR.

## 2026-12-18 · AU2 #26
- [TERVERIFIKASI: basis 1caa21c, backend/blockchain/controllers/recoveryController.ts] Kegagalan logout global setelah reset kini menghasilkan 503 dengan keterangan sandi sudah berubah.
- [TERVERIFIKASI: backend/blockchain/tests/supabaseAuth.test.ts, T1] Regresi awal 200 vs 503, lalu fokus 22/22, TypeScript lulus, npm test 148/148 menjadi 149/149.
- TESTING.md memuat bukti tersensor dan draf dua petugas. T7 dan review B tertunda.

## 2026-12-18 — CH2 #25 · Validasi replay, pencabutan & hak signer (`feat/ch2-chain-governance-and-retry`)
- [TERVERIFIKASI: origin/main 1caa21c, backend/blockchain/controllers/transactionController.ts, blockchain/hardhat.config.cjs, ARCHITECTURE.md, agent-memory/ARCHITECTURE.md] Menambahkan pemeriksaan `contract.owner()` sebelum `revokeReport` (`403 OWNER_AUTHORITY_REQUIRED` bila server memakai `registrar`, sembari tetap mendukung sinkronisasi `REVOKED` pasca pencabutan `owner` cold/multisig), menampilkan kegagalan exit code `sync:local-chain` pada hook lokal `hardhat.config.cjs`, dan mendokumentasikan matriks hak + kondisi berhenti retry secara sinkron. `ZakatVerify.sol` tidak diubah (ABI/bytecode identik).
- [TERVERIFIKASI: blockchain npm run compile && npm test 27/27, backend tsc --noEmit, chainGovernanceAndRetry.test.ts 3/3, npm test 151/151] Seluruh tes kontrak (27/27), ABI parity, simulasi outage/duplikat/mempool/receipt/sticky-revoke/registrar-fast-fail/owner-sync/telemetri (3/3), dan full backend suite (151/151) lulus tanpa menyentuh node jaringan luar. Commit lokal tanpa push.

## 2026-12-19 — CH1 · Dependabot #80 (1371d40)
- [TERVERIFIKASI: GitHub Project 2, PR #1 dan #55] Sudah ada 14 kartu Done sesuai issue completed. PR #1 ditutup tanpa merge dengan persetujuan pemilik. PR #55 sudah masuk main.
- [TERVERIFIKASI: git diff, npm ci, npm ls --all] blockchain/hardhat.config.cjs memuat plugin langsung. blockchain/package.json dan blockchain/package-lock.json memakai hardhat-gas-reporter 2.3.0 dan glob 14.0.9. Toolbox, tugas TypeChain dan coverage dilepas.
- [TERVERIFIKASI: npx hardhat compile --force, npm test, npm run test:gas] Solidity 0.8.24, optimizer 200. Kedua mode 27/27. ABI dan kedua bytecode cocok dengan keluaran 0f19664 yang pohonnya sama dengan 1371d40. Bantuan verify dan ignition tersedia.
- [TERVERIFIKASI: npm audit --json, npm audit --omit=dev --json] Perkakas blockchain 36 → 18 paket terdampak. Sisa satu advisory Low GHSA-848j-6mx2-7j84 melalui network-helpers dan @ethersproject/signing-key. Runtime 0.
- [TERVERIFIKASI: git diff, git merge-tree] Sinkronisasi PR #57 dengan main 9c441d1 mempertahankan catatan SE3 dan CH1 serta isi blockchain dari 45d6a54.

## 2026-12-19 — SE3 #27 · Privasi Storage, audit objek yatim baca-saja & latihan fallback lokal (`feat/se3-storage-privacy-orphan-audit`)
- [TERVERIFIKASI: origin/main 1371d40, backend/blockchain/utils/proofStorage.ts, controllers/proofController.ts, routes/proofRoutes.ts, tests/proofStorage.test.ts] Menambahkan `inspectOrphanProofs` (baca-saja, 0 penghapusan, paginasi `POST /object/list/<bucket>`, wajib `public: false`) dan endpoint `GET /api/proofs/orphans` khusus `ADMIN`+`AUDITOR` (`Cache-Control: private, no-store`, membungkus kegagalan jaringan/outage menjadi `503` generik).
- [TERVERIFIKASI: npx tsc --noEmit, proofStorage+upload 17/17, npm test 153/153] Matriks 5 peran lulus (Anonim `401`, `USER` `403`, `AMIL` `200`/`403`, `AUDITOR` & `ADMIN` `200`/`200`), objek remote rusak ditolak `409`, deteksi objek yatim lokal+remote + missing berjalan tanpa hapus (`deletes=0`), dan latihan fallback `supabase -> local` mempertahankan arsip lokal lama, remote historis, dan unggahan baru tanpa mengubah `proof_url`. Uji bucket staging Supabase nyata tetap tertunda sesuai syarat izin `SE3`. Commit lokal tanpa push.

## 2026-12-19 — Tindak lanjut CH1 dan SE1 (450308d)
- [TERVERIFIKASI: npm explain, npm ls --all] Override terarah di backend/package.json dan blockchain/package.json beserta kedua lockfile. ws 7.5.14 untuk Hardhat dan 8.23.3 untuk ethers, viem, providers. Tidak ada dependensi langsung baru.
- [TERVERIFIKASI: npm audit --json, npm audit --omit=dev --json] Backend 2 → 0, frontend tetap 0. Blockchain 50 → 36 paket terdampak (High 12 → 0, Moderate 16 → 19, Low 22 → 17), advisory unik 16 → 2. Semua runtime 0. Sisa dev GHSA-c6wh-w8c3-cv3g pada glob lama dan GHSA-848j-6mx2-7j84 pada elliptic.
- [TERVERIFIKASI: npm ci, npx tsc --noEmit, npm test, curl] Backend 150/150, HTTP lokal 200/200/401/400/403. Pengamatan awal event Nodemon tidak meyakinkan. Uji proses terpisah membuktikan skrip baru dijalankan saat berkas berubah.
- [TERVERIFIKASI: hardhat compile --force, npm test, npm run test:gas, hardhat test --parallel] 27/27 pada ketiga mode. ABI dan bytecode identik untuk Solidity 0.8.24. API glob lama berupa fungsi sementara glob 14 mengekspor objek. Tinjau pembaruan paket induk secara terpisah.

## 2026-12-19 — OP2 #31 · Tetapkan pemeriksaan kesiapan, loopback bind & pemantauan (`feat/op2-readiness-monitoring`)
- [TERVERIFIKASI: origin/main b85b255, backend/blockchain/utils/readiness.ts, index.ts, frontend/vite.config.ts, HANDOVER.md] Menambahkan `GET /health/ready` non-PII/non-secret (`200 ready`/`degraded` vs `503 not_ready`) dengan `GET /health` tetap kompatibel `{ status: 'ok' }`, graceful shutdown `SIGTERM`/`SIGINT` yang menutup server & SQLite, pembatasan default host bind ke `127.0.0.1` pada Express (`HOST`) & Vite dev (`VITE_LAN_PREVIEW`), serta runbook ambang alarm, pemilik, dan rollback di `HANDOVER.md`.
- [TERVERIFIKASI: backend tsc --noEmit, op2ReadinessMonitoring.test.ts 2/2, npm test 150/150, frontend T2 17/17] Semua skenario simulasi dependensi gagal (config, storage, DB, RPC), restart bersih pasca `SIGTERM`, full backend suite, serta build/lint/test frontend lulus tanpa regresi. Commit lokal tanpa push.

## 2026-12-18 · DOC1 #30
- [TERVERIFIKASI: git rev-parse HEAD pada basis 1caa21c, README.md, HANDOVER.md] Checkout main, petunjuk konfigurasi dan pemeriksaan Git. Tiga contoh dilacak dan 13 path privat diabaikan.
- [TERVERIFIKASI: T0, T5] Node 24.19.0, npm 11.17.0, tiga instalasi dan SQLite lulus. Login awal 503 di mode test tanpa ENV_FILE, pengulangan eksplisit lulus pada DB baru, Vite dan Chrome headless.
- Pengulangan Anggota B tertunda. Tidak ada push atau PR.

## 2026-12-18 — DB1 #24 · Latih pemulihan database WAL, kunci & bukti (`feat/db1-recovery-drill`)
- [TERVERIFIKASI: origin/main d69534f, backend/blockchain/tests/dbRecoveryDrill.test.ts, TESTING.md] Menambahkan suite latihan pemulihan terisolasi dan memperbarui runbook `TESTING.md` (T6) dengan sasaran RTO (≤15 menit) & RPO (`0` snapshot terkoordinasi / ≤24 jam harian) yang dapat diulang Anggota B tanpa akses data produksi.
- [TERVERIFIKASI: sqlite3 3.46.1, npx tsc --noEmit, node --import tsx --test, npm test] `tsc --noEmit` 0 error; `dbRecoveryDrill.test.ts` lulus **2/2** (`107.9 ms` drill inti WAL->snapshot->restore->`initDb` 2x->integritas/FK/hash/draf/profil/orphan + simulasi kunci salah & berkas hilang/tampered; `469.4 ms` drill HTTP T7 penuh); full backend `npm test` naik menjadi **148/148 lulus (0 gagal, 0 dilewati)**. Commit lokal tanpa push.

## 2026-12-18 — QA2 #23 · Perbaiki kutip YAML `:memory:` pada CI (`fix/qa2-ci-yaml-quote`)
- [TERVERIFIKASI: GitHub Actions runs 50304251405, 50304459940, 50307292265] Semua run pasca PR #46 gagal seketika dengan 0 job karena `.github/workflows/ci.yml:45` menulis `DATABASE_PATH: :memory:` tanpa kutip (ditolak parser YAML).
- [TERVERIFIKASI: python3 yaml.safe_load, git diff --cached --check] Menambahkan tanda kutip pada `DATABASE_PATH: ':memory:'` dan `BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:1'`, serta mencatat pelajaran di `agent-memory/LESSONS_LEARNED.md`. Commit lokal menunggu izin push untuk membuktikan run GitHub Actions hijau aktual.

## 2026-12-18 — SE1 #18 & SE2 #19 · Tutup risiko paket runtime API & verifikasi dependensi browser/router (`fix/se1-se2-runtime-advisories`)
- [TERVERIFIKASI: origin/main c2ef057, npm audit --omit=dev, npm explain] Pada basis `c2ef057` (pasca PR #46), `frontend/` (`SE2`) sudah **0 vulnerabilities** (`--omit=dev` & penuh: `react-router-dom@7.18.7`, `viem@2.58.13`, `ws@8.23.1`, `vite@8.4.4`), sedangkan `backend/` (`SE1`) menyisakan 3 High `--omit=dev` dari `ethers@6.17.0 -> ws@8.21.0` (advisory 1251030) dan `sqlite3@6.0.1`/`node-gyp@12.4.0 -> tar@7.5.22` (<=8.0.1).
- [TERVERIFIKASI: backend/package.json, backend/package-lock.json, npm ci, npm audit] Menambahkan `overrides` minimal (`ws@^8.23.3`, `tar@^8.1.9`) tanpa paket baru; `backend` `--omit=dev` menjadi **0 vulnerabilities** (full menyisakan 2 Moderate dev-only `nodemon@3.1.14 -> minimatch@10.2.6`, keputusan risiko: diterima tertulis khusus dev karena tidak masuk runtime produksi). Jalur rollback: `git revert <sha>` atau `git checkout c2ef057 -- backend/package.json backend/package-lock.json && npm ci`.
- [TERVERIFIKASI: sqlite3, ethers, tar, tsc, npm test, build, Chromium T5] `npm ci` backend (198 paket) & frontend (228 paket) bersih; binding `sqlite3` (3.46.1), `tar.extract`, `ws.WebSocket`, dan `ethers@6.17.0` lulus; backend `tsc --noEmit` 0 error & `npm test` **146/146**; frontend `tsc -b`, `oxlint` 0/0 (92 file), `vite build` 1.23s (`dist` 1.753.964 B vs 1.756.216 B sebelumnya, -2.252 B) & `npm test` **17/17**; Chromium T5 terhadap bundle produksi `dist/` + API SE1 lulus **5/5** (`/transparency`, anonim `/new-record -> /login`, login `demo_amil` redirect `/new-record`, lintas peran `/roles` ditolak, logout + re-guard `/new-record -> /login`, `runtimeErrors=0`). Commit lokal tanpa push.

## 2026-12-18 — Integrasi FE2 + BE2 (#20) + OP1 (#22) + QA2 (#23) & `.gitattributes` (`chore/integrate-fe2-be2-op1-qa2`)
- [TERVERIFIKASI: git merge-base origin/main 870fa58] Menggabungkan `fix/fe2-transparency-mobile-width` (`c1df7f0`), `fix/be2-api-integration-tests` (`195d179`), dan `fix/op1-cli-config-guards` (`73b8fb1`) ke satu branch integrasi tanpa konflik kode, dengan seluruh entri `agent-memory/` dipertahankan utuh.
- [TERVERIFIKASI: .github/workflows/ci.yml, .gitattributes] Mengaktifkan `npm test` pada job `backend` (terisolasi `:memory:`, `PROOF_STORAGE_DRIVER=local`, `BLOCKCHAIN_PRIVATE_KEY=''`, `BLOCKCHAIN_RPC_URL=http://127.0.0.1:1`, `UPLOAD_DIR` temp) dan job `frontend` di CI (`QA2` #23), serta menambahkan `.gitattributes` (`merge=union` untuk `ACTIVE_TASK.md` dan `SESSION_LOG.md`).
- [TERVERIFIKASI: T0–T3 tanpa backend/.env] Backend `tsc --noEmit` 0 error & `npm test` **146/146**; Frontend `tsc -b` 0 error, `oxlint` 0/0 (92 file), `vite build` 1.26s & `npm test` **17/17**; Blockchain `hardhat compile` & `npm test` **27/27** (total **190/190**); simulasi kegagalan `node --test` mengembalikan exit code `9` (non-zero). Menunggu review PR dan log run GitHub Actions.

## 2026-12-18 — OP1 #22 · Amankan konfigurasi CLI, upload & demo terhadap salah target (`fix/op1-cli-config-guards`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `870fa58` tanpa menyentuh checkout utama maupun worktree Codex.
- [TERVERIFIKASI: backend/blockchain/utils/runtimeEnv.ts, loadEnv.ts, index.ts, middleware/upload.ts, utils/proofStorage.ts, seed_demo.ts, sync_local_chain.ts, seed_poverty.ts] Memindahkan pemuatan `.env` ke impor pertama `index.ts` dan awal semua CLI (`seed_demo`, `sync_local_chain`, `seed_poverty`), menyelesaikan `UPLOAD_DIR` secara dinamis tanpa pembuatan direktori prematur saat impor, mewajibkan opt-in eksplisit untuk RPC lokal (`--anchor-local-chain` di `seed_demo`, `--confirm-local-replay`/`ALLOW_LOCAL_CHAIN_REPLAY=1` di `sync_local_chain`), dan menolak target produksi/ambigu baik dari proses maupun `.env` serta konflik keduanya.
- [TERVERIFIKASI: npx tsc --noEmit, op1ConfigGuards.test.ts 5/5, npm test 136/146] `tsc --noEmit` 0 error; suite baru `op1ConfigGuards.test.ts` lulus 5/5 (termasuk 2 lokasi sementara API+upload+CLI, simulasi produksi tanpa jaringan/tulis berkas, dan perangkap HTTP RPC lokal dengan 0 hit tanpa opt-in); full backend `npm test` 136/146 (0 regresi; 10 gagal tersisa adalah baseline `BE2` pada `870fa58`). `backend/uploads` tidak tercemar.

## 2026-12-18 — BE2 #20 · Perbarui tes integrasi API ke cookie sesi & MFA (`fix/be2-api-integration-tests`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `870fa58` tanpa menyentuh checkout utama, worktree Codex, maupun satu pun berkas produksi backend.
- [TERVERIFIKASI: backend/blockchain/tests/apiIntegration.test.ts] Sepuluh kegagalan sebelumnya disebabkan helper tes lama memakai token Bearer, kata sandi lemah (`supersecret1`), tidak menyelesaikan enrollment TOTP MFA `ADMIN`/`AUDITOR`, fixture bukti tanpa multipart/hash autentik, webhook tanpa `amount`, dan sisipan `transaction_allocations` setelah `audit_hash` tersegel (tertolak trigger immutability `DEC-014`).
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, npm test] `tsc --noEmit` 0 error; `apiIntegration.test.ts` lulus **13/13** (termasuk penolakan tiket MFA tertunda `401`, penolakan lintas akun `/donations/donor/:id` & `/uploads/*` `403`, serta pencabutan cookie sesi lama `401` setelah ubah peran & sandi); full backend `npm test` lulus **141/141 (0 gagal, 0 dilewati)**.

## 2026-12-18 — FE2 · Perbaiki lebar halaman transparansi pada HP (`fix/fe2-transparency-mobile-width`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `4566a39` tanpa menyentuh checkout utama maupun worktree Codex.
- [TERVERIFIKASI: Chromium headless sebelum/sesudah] Akar overflow horizontal pada `frontend/src/pages/public/PublicTransparencyPage.tsx` (`scrollWidth=442 px` pada viewport 360/390/412 px dengan data aktif) berasal dari grid 12-kolom (`Kebijakan Dana`, `Distribusi Dana per Kategori`, `Ringkasan Program`) yang tidak memiliki `min-w-0` sehingga judul program `truncate` dan `ResponsiveContainer` mendorong lebar track grid.
- [TERVERIFIKASI: frontend/src/pages/public/PublicTransparencyPage.tsx] Menambahkan `grid-cols-1`, `min-w-0`, `flex-wrap` header/persentase, `minWidth={0}` pada `ResponsiveContainer`, dan `tickFormatter` label XAxis (tanpa `overflow-hidden` pada kartu grafik sehingga tooltip tidak terpotong).
- [TERVERIFIKASI: npx tsc -b, npm run lint, vite build, npm test, Chromium] T2 penuh lulus (`tsc -b` 0 error, `oxlint` 0/0 pada 92 file, `vite build` 1.69s, `npm test` 17/17). Pengukuran Chromium 360/390/412/1366 px (mode data penuh & kosong) semuanya `overflow=false` (`353/383/405/1359 px`) dengan 4 batang grafik tampil utuh.

## 2026-12-18 — PR #37, pemulihan CI dan konflik
- [TERVERIFIKASI: GitHub Actions 50296659222, 50294598461, 50296324938] npm ci menolak Ignition 3 pada Hardhat 2.30.0. blockchain/package.json dan blockchain/package-lock.json memakai Toolbox 5, Ignition Ethers 0.15.17 dan Lodash 4.18.1 khusus ignition-core 0.15.15.
- [TERVERIFIKASI: npm ci, npm ls --all, npm test, npm run test:gas] Kontrak 27/27 dan gas 27/27. Solidity 0.8.24, ABI dan bytecode sama. Pembaruan semver dan Vite 8.4.4 dari #40 dipertahankan. Frontend 17/17, lint, tipe dan build lulus.
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, npm test] AU1, BE1 dan QA1 dari #42 serta #43 memakai fixture bukti bersama pada backend/blockchain/tests/endpoints.test.ts untuk QA1. Tujuh berkas tes terarah 84/84, backend penuh 131/141, sepuluh kegagalan tersisa di backend/blockchain/tests/apiIntegration.test.ts.
- [TERVERIFIKASI: npm audit --json] Tidak ada Critical pada tiga paket. High tersisa di backend (3) dan blockchain (12). CI tidak menjalankan suite backend dan frontend penuh.

## 2026-12-18 — QA1 #21 (basis 4566a39)
- [TERVERIFIKASI: backend/blockchain/tests/endpoints.test.ts, node --import tsx --test] endpoints dan phaseOne 26/29 → 32/32. Hash dan path rekaan memicu pemeriksaan integritas lebih awal. Fixture kini memakai bukti sintetis dan hash aplikasi. Bukti berubah/hilang 409 tanpa audit sukses. RPC simulasi membedakan CHAIN_UNAVAILABLE dan NOT_FOUND_ON_CHAIN.
- [TERVERIFIKASI: SQLite uji] Dengan donasi terkonfirmasi Rp2.000.000, laporan disetujui dan terkonfirmasi Rp1.000.000 serta pending Rp300.000, saldo Rp1.000.000 dan total operasional Rp1.300.000. Ditolak Rp200.000 dan dicabut Rp500.000 dikecualikan. Perubahan bukti setelah pencabutan memicu satu AUDIT_INTEGRITY.
- [TERVERIFIKASI: audit_logs pada SQLite uji] Dua UPDATE_PROOF_STATUS, tiga SCAN_ANOMALIES (0, 1, 0), satu RECONCILE_TRANSACTION dan satu RUN_RECONCILIATION pada skenario terpisah. Tanpa transaksi jaringan.
- [TERVERIFIKASI: npx tsc --noEmit, npm test] TypeScript lulus. Backend 113/136 lulus, 0 dilewati. Kegagalan di apiIntegration (10), auth (7) dan paymentWebhook (6) sesuai kelompok lama TESTING.md T1.

## 2026-12-18 — BE1 #16 · Buktikan penyelesaian pembayaran tepat sekali (`fix/be1-payment-webhook-tests`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `ae43c78` tanpa menyentuh checkout utama maupun worktree Codex.
- [TERVERIFIKASI: backend/blockchain/tests/paymentWebhook.test.ts] Keenam kegagalan berasal dari fixture lama sebelum hardening keamanan pembayaran (tanpa `amount` wajib pada `SUCCESS`, tanpa `req.user` & baris `donations` pada `getPaymentStatus`, tanpa pasangan `donations` pada sesi kedaluwarsa, dan timestamp DOKU usang `2026-11-21T03:00:00Z`). Tidak ditemukan regresi pada `paymentController.ts`, `paymentSettlement.ts`, maupun `doku.ts`.
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, npm test] `tsc --noEmit` 0 error; `paymentWebhook.test.ts` (10/10) + `paymentIntegrity.test.ts` (8/8) = **18/18 lulus**; full `npm test` naik dari 107/133 ke **113/133** (0 gagal di paymentWebhook, 0 regresi baru). Membuktikan idempotensi saldo, `payment_events`, `audit_logs`, penolakan nominal berbeda (409), sesi terminal/kedaluwarsa (409), signature/timestamp tidak sah (401), dan kepemilikan sesi (403). Commit lokal tanpa push ke GitHub.

## 2026-12-18 — QA1 #21 · Pisahkan kegagalan review bukti, RPC, dan agregat (`fix/qa1-endpoints-tests`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `4566a39` tanpa menyentuh checkout utama maupun worktree Codex.
- [TERVERIFIKASI: backend/blockchain/tests/endpoints.test.ts] Ketiga kegagalan berasal dari fixture lama tanpa berkas bukti & `audit_hash` v2 yang autentik (bukan regresi controller). Menambahkan helper `seedAuthenticTransaction` dengan `persistUpload` + `createAuditSalt` + `hashNewRecord` serta pengujian eksplisit penolakan 409 bukti rusak, pembedaan status explorer (`INTEGRITY_MISMATCH`, `INTEGRITY_UNAVAILABLE`, `CHAIN_UNAVAILABLE`, `NOT_FOUND_ON_CHAIN`), dan verifikasi agregat/audit Paket 5 dengan RPC simulasi.
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, npm test] `tsc --noEmit` 0 error; `endpoints.test.ts` (19/19) + `phaseOne.test.ts` (10/10) = **29/29 lulus**; full `npm test` naik dari 107/133 ke **110/133** (0 gagal di `endpoints.test.ts`, 0 regresi baru). Commit lokal tanpa push ke GitHub.

## 2026-12-18 — FE1 #17 · Pulihkan suite navigasi & status UI (`fix/fe1-rbac-status-tests`)
- [TERVERIFIKASI: git rev-parse origin/main] Bekerja pada worktree terisolasi dari basis `ae43c78` tanpa menyentuh staged files Codex di checkout utama.
- [TERVERIFIKASI: frontend/tests/rbacAndStatus.test.ts, frontend/src/components/ui/badgeStatus.ts, frontend/src/components/layout/navConfig.ts] Menghapus impor `../src/utils/status` yang usang, menambahkan 4 status verifikasi server (`PROOF_PENDING`, `INTEGRITY_MISMATCH`, `INTEGRITY_UNAVAILABLE`, `HASH_ONLY`) ke `badgeStatus.ts`, dan memperbaiki `canAccessPath()` agar rute publik (`/`, `/transparency`, `/calculator`, `/programs`, `/campaigns/:id`, `/verify`) dievaluasi sebelum `NAV_ITEMS` serta menolak traversal (`..`, `\`) dan rute auth (`/forgot-password`, `/reset-password`).
- [TERVERIFIKASI: npx tsc -b, npm run lint, npm run build, npm test] T2 penuh lulus: `tsc -b` 0 error, `oxlint` 0 warning / 0 error (92 file), `vite build` sukses (`12.83s`), `npm test` 4 berkas lulus **17/17**.
- [TERVERIFIKASI: Chromium headless T5] 20/20 skenario deep link dan post-login redirect lulus untuk anonim, `USER`, `AMIL`, `AUDITOR`, dan `ADMIN` (termasuk 403 lintas peran dan redirect `/login`). Commit lokal tanpa push ke GitHub.

## 2026-12-18 — Integrasi AU1, CH1 dan Vite #85
- [TERVERIFIKASI: git diff ae43c78] Hanya backend/blockchain/tests/auth.test.ts, blockchain/package-lock.json, frontend/package-lock.json dan dua catatan memori berubah.
- [TERVERIFIKASI: git rev-parse, git diff] Ketiga berkas teknis identik dengan branch sumber. Semua entri memori dipertahankan.
- [TERVERIFIKASI: GitHub Actions] CI #35 dan #36 lulus secara terpisah. Hasil integrasi dan persetujuan pemilik diperiksa pada PR gabungan.

## 2026-12-18 — Vite GHSA-p4f5-76q4-ffq7 (basis ae43c78)
- [TERVERIFIKASI: git diff, npm ls] frontend/package-lock.json memperbarui Vite 8.3.4 → 8.3.7, Rolldown 1.2.14 → 1.2.18 beserta 15 varian, PostCSS 8.5.32 dan @oxc-project/types 0.156.0. Tanpa paket baru dan konfigurasi LAN tetap.
- [TERVERIFIKASI: npm audit --json, npm audit --omit=dev --json] Critical 1 → 0. Tersisa 4 High dan 1 Moderate, termasuk 4 High tanpa dev.
- [TERVERIFIKASI: npx tsc -b, npm run lint, npm run build, HTTP loopback] Tipe, lint dan build lulus. Ukuran dist 1.756.309 → 1.756.216 byte. Beranda, /transparency, /src/main.tsx dan /@vite/client HTTP 200.
- [TERVERIFIKASI: TESTING.md T2, npm test, node --test] Suite penuh berhenti dengan TS2307 di frontend/tests/rbacAndStatus.test.ts:5 sesuai baseline FE1. Tes format, wilayah dan zakat terpisah lulus 12/12.

## 2026-12-18 — CH1 #15 (basis ae43c78)
- [TERVERIFIKASI: npm explain cross-spawn, git diff] Hanya entri cross-spawn 7.0.6 → 7.1.2 pada blockchain/package-lock.json dari jalur Hardhat → Mocha → glob → foreground-child. Pembaruan lain di PR #13 tetap terpisah.
- [TERVERIFIKASI: npm audit --json, npm audit --omit=dev --json] Critical 1 → 0, High 18 → 18 (17 advisory High unik tersisa). Tanpa dev masih dua paket High dari satu advisory ws GHSA-37g9-w4hg-h9qr.
- [TERVERIFIKASI: npm ci, npm run compile, npm test, npx hardhat compile --force, npm run test:gas] 27/27 sebelum dan sesudah, gas 27/27. Solidity 0.8.24, ABI dan dua bentuk bytecode identik. Uji hanya di Hardhat dalam memori.

## 2026-12-18 — AU1, pengujian sesi dan MFA (#14)
- [TERVERIFIKASI: git rev-parse origin/main, node --import tsx --test] Sebelum perubahan di ae43c78, backend/blockchain/tests/auth.test.ts lulus 5/12. Sesudah perubahan 16/16, bersama phaseTwo dan supabaseAuth 33/33 pada SQLite sementara.
- [TERVERIFIKASI: backend/blockchain/tests/auth.test.ts] Rute Express memeriksa cookie HttpOnly, token Bearer, tiket MFA kedua peran, kedaluwarsa, perubahan role/versi dan logout. Tidak ada perubahan kode aplikasi.
- [TERVERIFIKASI: npx tsc --noEmit, curl] TypeScript lulus. Login dan sesi valid 200, input salah 400, tanpa sesi atau setelah logout 401, akses daftar donasi sebagai USER 403.
- [TERVERIFIKASI: npm test] Backend 118/137 lulus. Sisa 19 kegagalan sesuai kelompok sebelumnya di apiIntegration (10), paymentWebhook (6) dan endpoints (3). Lihat BE2, BE1 dan QA1.

## 2026-12-16 — Persiapan publikasi handover
- [TERVERIFIKASI: git fetch origin main] Branch codex/publish-handover memakai basis d5b7509 dan mempertahankan kode di main.
- [TERVERIFIKASI: git diff --cached --stat] Perubahan terbatas pada dokumentasi dan tiga contoh konfigurasi.
- [TERVERIFIKASI: GitHub MCP search_issues, search_prs] Sebelum publikasi tidak ada issue yang ditemukan. PR #1 dan #13 menjadi rujukan tugas dependensi.

## 2026-12-16 — Serah terima tim (codex/team-handover)
- [TERVERIFIKASI: git diff, git ls-files] Dokumentasi di root, panduan agen, memori dan tiga contoh konfigurasi untuk frontend, backend dan blockchain.
- [TERVERIFIKASI: TESTING.md T0–T4] Instalasi bersih, backend 107 lulus dan 26 gagal, TS2307 di suite UI, build/lint/tipe lulus, kontrak 27/27. Audit npm menemukan risiko di tiga paket.
- [TERVERIFIKASI: TESTING.md T5–T6] Smoke HTTP dan Chromium, overflow halaman transparansi pada HP, SQLite demo dipulihkan dan FK bersih.
- [TERVERIFIKASI: GitHub MCP, TASKS.md] Dua PR terbuka. Dua puluh kartu lokal dengan A dan B masing-masing 37 poin. Publikasi memerlukan izin.

## 2026-12-15 — Sinkronisasi GitHub
- [TERVERIFIKASI: git log, git diff --check] Enam commit fitur belum ada di origin sebelum sinkronisasi. Konfigurasi aktif, basis data, dan lampiran lokal tidak disertakan.
- [TERVERIFIKASI: git push --atomic] feat/phase-three-proof-storage, feat/poverty-map-2026, codex/distribution-gap-2026, codex/local-lan-preview, codex/fix-proof-upload dan codex/distribution-drafts terkirim.
- [TERVERIFIKASI: git status -sb] Branch aktif melacak origin/codex/distribution-drafts. Tidak ada penggabungan ke main.

## 2026-12-15 — Draf dan finalisasi penyaluran
- [TERVERIFIKASI: backend/blockchain/models/db.ts, sqlite3] Cadangan dengan WAL, migrasi diuji dua kali pada salinan sebelum penerapan. Integritas dan FK lulus. Tabel lama tidak berubah.
- [TERVERIFIKASI: backend/blockchain/controllers/distributionDraftController.ts, backend/blockchain/controllers/transactionController.ts] Draf pemilik terenkripsi, versi atomik, bukti wajib dan penguncian data inti. Registrasi ulang tanpa bukti diblokir.
- [TERVERIFIKASI: frontend/src/pages/NewDistributionRecord.tsx, Chromium, curl] Uji draf sampai finalisasi di server terisolasi, lebar 390 px. HTTP 200/400/401/403. Server uji dihentikan.
- [TERVERIFIKASI: node --test, tsc, build, lint] 77 tes terpilih dan 3 tes endpoint transaksi lulus. Sebelum perubahan 13 dari 32 tes lama di backend/blockchain/tests/endpoints.test.ts dan backend/blockchain/tests/apiIntegration.test.ts gagal. Suite lama lengkap belum diuji ulang.

## 2026-12-15 — Lampiran penyaluran
- [TERVERIFIKASI: Chromium, frontend/src/pages/NewDistributionRecord.tsx] Header JSON menghilangkan isi File. Formulir kini memakai postForm, menandai lampiran dan menampilkan status dari server.
- [TERVERIFIKASI: backend/blockchain/utils/validation.ts, backend/blockchain/controllers/transactionController.ts] Tolak berkas palsu di body atau penanda tanpa berkas sebelum menyimpan. Laporan tanpa lampiran yang disengaja tetap didukung.
- [TERVERIFIKASI: backend/blockchain/tests/proofStorage.test.ts, curl, tsc, build, lint] 31 tes lulus. HTTP 201/400/401/403. Chromium pada API lokal terisolasi memverifikasi byte dan hash JPG, PNG, PDF simulasi. Tidak ada perubahan laporan aktif.

## 2026-12-15 — Pengujian LAN
- [TERVERIFIKASI: curl] Vite menerima koneksi LAN tetapi API semula menolak origin LAN dengan 403.
- [TERVERIFIKASI: git check-ignore, ss] Perbarui CORS_ORIGIN hanya pada konfigurasi lokal di luar Git dan mulai ulang nodemon pengguna. Server simulasi ditutup.
- [TERVERIFIKASI: curl] API publik 200, login kosong 400, tanpa sesi 401, origin asing 403. Belum menguji kredensial dari perangkat kedua.

## 2026-12-15 — Selisih porsi 2026
- [TERVERIFIKASI: backend/blockchain/controllers/mappingController.ts] Perbandingan per tingkat nasional, penyebut tetap saat filter, lokasi ambigu dikecualikan.
- [TERVERIFIKASI: frontend/src/pages/PovertyMapping.tsx, frontend/src/components/mapping/ProvinceDetailCard.tsx, README.md] Cakupan, selisih, asumsi simulasi dan metode.
- [TERVERIFIKASI: backend/blockchain/tests/povertyMapping.test.ts, curl, tsc, build, lint] Tiga tes lulus, API 200/400/401/403, dua laporan lokal di 38 provinsi dan 514 kabupaten/kota secara agregat.

## 2026-12-15 — Pemetaan Maret 2026
- [TERVERIFIKASI: backend/blockchain/seed_poverty.ts, sqlite3] Dua impor percobaan, backup lokal lalu pembaruan poverty_stats. Seluruh 552 baris cocok dengan Excel, tabel lain identik.
- [TERVERIFIKASI: frontend/src/utils/cityCoords.ts, frontend/src/pages/PovertyMapping.tsx] 514 titik administratif dan keterangan verifikasi sebagian. Selisih agregat 430 jiwa dipertahankan.
- [TERVERIFIKASI: curl, tsc, build, lint, node --import tsx] API 200/400/401/403 dan enam tes pemetaan lulus. npm test frontend terhambat TS2307 lama di frontend/tests/rbacAndStatus.test.ts:5.

## 2026-12-14 — Phase 3 · bukti privat
- [TERVERIFIKASI: backend/blockchain/utils/proofStorage.ts, backend/blockchain/index.ts] Unggahan lokal atau Supabase privat, akses staf dan pemeriksaan hash sebelum unduh. Berkas lama tetap di disk.
- [TERVERIFIKASI: backend/blockchain/utils/recordIntegrity.ts, backend/blockchain/controllers/proofController.ts, backend/blockchain/controllers/transactionController.ts] Baca objek sebelum transaksi SQLite, periksa kembali referensi dan isi laporan di dalam transaksi. Bersihkan objek baru bila penyimpanan laporan gagal.
- [TERVERIFIKASI: npx tsc --noEmit, node --test, curl] 71/71 tes lulus dari 10 berkas termasuk enam tes Storage simulasi. HTTP 201, 400, 401, 403, 200, 503 sesuai skenario. Signer dimatikan saat uji.
- [TERVERIFIKASI: npx tsc -b, npm run build, npm run lint] Frontend lulus. Uji bucket nyata, pemeriksaan kebijakan Storage dan aktivasi masih tertunda.

## 2026-12-14 — Edit profil pribadi
- [TERVERIFIKASI: backend/blockchain/controllers/profileController.ts, backend/blockchain/utils/supabaseAuth.ts] GET dan PATCH /api/auth/profile memakai pemilik sesi. Profil lokal terenkripsi dan profil email memakai metadata Supabase. Audit tidak menyimpan nilai kontak.
- [TERVERIFIKASI: cmp, sqlite3] Cadangan cocok sebelum migrasi backend/blockchain/models/db.ts. Sesudah migrasi ada 13 akun, pemeriksaan integritas dan kunci asing lulus.
- [TERVERIFIKASI: npx tsc --noEmit, node --test, curl] 59/59 tes dalam delapan berkas lulus setelah izin port loopback. Termasuk backend/blockchain/tests/profile.test.ts, simulasi Supabase dan uji login ulang akun lokal.
- [TERVERIFIKASI: npx tsc -b, npm run build, npm run lint, Chromium] frontend/src/pages/shared/ProfileIdentity.tsx di frontend/src/pages/shared/ProfilePage.tsx lulus alur lengkapi, validasi, batal, edit dan login ulang pada 375 dan 1366 piksel dengan API lokal. Ikon keluar di sisi kanan navigasi 375 piksel tampak terpotong. Tombol keluar di halaman tetap terlihat.

## 2026-12-14 — Data diri pendaftar
- [TERVERIFIKASI: frontend/src/components/auth/RegisterPage.tsx:90, backend/blockchain/utils/validation.ts:368] Nama lengkap dan nomor HP wajib pada pendaftaran email melalui aplikasi.
- [TERVERIFIKASI: backend/blockchain/utils/supabaseAuth.ts:70, backend/blockchain/controllers/authController.ts:173, frontend/src/pages/shared/ProfilePage.tsx:29] Data kontak dari metadata Supabase tampil di profil pemilik sesi. Nomor HP hanya untuk kontak.
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, curl] 55/55 tes terpilih lulus. Simulasi Supabase mencakup pendaftaran, penolakan data tidak valid, akses profil dan kompatibilitas akun lama.
- [TERVERIFIKASI: npx tsc -b, npm run build, npm run lint, Chromium] Frontend lulus pemeriksaan dan uji pada lebar 375 dan 1366 piksel.

## 2026-12-13 — Checkpoint GitHub
- [TERVERIFIKASI: git show --stat 40fe2b6] Empat belas berkas tes yang sebelumnya di-stage beserta skrip dan konfigurasi pengujian disimpan sesuai permintaan pengguna.
- [TERVERIFIKASI: git diff --check, git push --dry-run --atomic] Tiga branch tujuan adalah feat/phase-two-auth, feat/password-visibility-emails dan feat/public-home-navigation. Branch terakhir mencakup seluruh pekerjaan.
- Publikasi ini tidak mencakup perubahan fungsional atau perbaikan suite tes lama. Lihat batas verifikasi di `agent-memory/KNOWN_ISSUES.md`.

## 2026-12-13 — Tampilan beranda dan navigasi publik
- `frontend/src/pages/public/LandingPage.tsx` menonjolkan bayar dan hitung zakat, menambahkan ilustrasi SVG, memisahkan pemeriksaan BSZ, serta membedakan pemuatan, data kosong dan kesalahan API.
- `frontend/src/components/layout/shells/PublicShell.tsx` merapikan navigasi, akses akun, menu keyboard dan tautan footer.
- [TERVERIFIKASI: npx tsc -b, npm run build, npm run lint, Chromium] Beranda diuji dari 320 sampai 1440 piksel. Simulasi mencakup navigasi seluler, FAQ, pencarian, nominal panjang, respons lambat, kosong dan gagal, serta pemulihan lewat kedua tombol coba lagi.
- Resend dan Phase 3 ditunda. Tidak ada perubahan backend atau pembayaran.

## 2026-12-13 — Visibilitas kata sandi dan email Auth
- `frontend/src/components/ui/Input.tsx` menyediakan tombol tampilkan atau sembunyikan pada setiap kolom sandi secara terpisah.
- `backend/confirmSignup.html` dan `backend/resetPassword.html` memakai tautan bawaan Supabase. Subjek tercatat di `README.md`.
- [TERVERIFIKASI: npx tsc -b, npm run build, npm run lint, Chromium] Delapan kolom diuji pada 375 dan 1366 piksel, dua templat pada 375 dan 640 piksel. Simulasi lokal tanpa pengiriman email.
- [TERVERIFIKASI: Dashboard Supabase → Authentication → Emails] Editor konfirmasi dan reset terkunci saat SMTP khusus nonaktif. Jalur pengirim yang dipilih adalah Resend.

## 2026-12-13 — Phase 2 · feat/phase-two-auth
- `backend/blockchain/utils/authSession.ts` dan `backend/blockchain/controllers/mfaController.ts` menegakkan sesi dan MFA untuk ADMIN/AUDITOR pada kedua jenis login.
- `frontend/src/components/auth/MfaChallenge.tsx` dan `frontend/src/components/auth/PasswordRecovery.tsx` menyediakan pemasangan, pemulihan dan reset email PKCE simulasi.
- [TERVERIFIKASI: npx tsc --noEmit, node --import tsx --test, curl, npx tsc -b, npm run build, npm run lint, Chromium] 54/54 tes terpilih lulus, UI diuji pada 375 dan 1366 piksel. Tidak ada email nyata.
- [TERVERIFIKASI: PRAGMA integrity_check, foreign_key_check] Cadangan sebelum migrasi, 13 akun tetap ada, dua tabel baru dan nol pelanggaran FK.

## 2026-12-12 — Push seluruh branch ke GitHub
- `git fetch origin` + `git push --all origin` mengunggah semua 30 branch lokal ke `origin` tanpa force push; GitHub membuat branch `feat/supabase-auth` dan `feat/web3-portfolio-audit-tests`.
- Verifikasi setelah fetch: tidak ada branch lokal yang hilang di origin; seluruh branch sama-nama menunjukkan `0 ahead / 0 behind`.
- Perubahan staged/unstaged/untracked yang ada sebelum push tetap lokal dan tidak ikut terkirim atau di-commit.

## 2026-12-12 — fix/phase-one-integrity
- `backend/blockchain/models/db.ts` mengisolasi transaksi. Audit wajib untuk mutasi Phase 1 dan `backend/blockchain/utils/paymentSettlement.ts` menyatukan pemeriksaan pembayaran.
- `backend/blockchain/utils/recordIntegrity.ts` dan `frontend/src/pages/PublicVerify.tsx` memeriksa cakupan hash dan menjelaskan batas laporan program untuk BSZ.
- [TERVERIFIKASI: node --import tsx --test] 42/42 pada enam berkas terpilih, termasuk 17 tes baru. curl 200/201/400/401/403/409 pada Express terisolasi, tsc, build, lint dan Chromium 375/1366 lulus.
- Verifikasi eksternal terbatas pada simulasi lokal. Tidak ada migrasi skema, pembayaran nyata atau transaksi blockchain. Perubahan pengguna yang sudah ada dipisahkan.

## 2026-12-12 — feat/supabase-auth
- `backend/blockchain/utils/supabaseAuth.ts`, middleware, controller, validasi dan migrasi SQLite menambahkan login email dan mempertahankan akses username lokal.
- `frontend/src/MainApp.tsx`, halaman auth dan RequireRole menunggu sesi server. Konfigurasi lokal diabaikan Git.
- `backend/blockchain/tests/supabaseAuth.test.ts` 4/4, curl 200/400/401/403, tsc kedua workspace, build, lint dan Chromium 375/1366 dengan API simulasi lulus. SQLite integrity_check ok, FK 0.
- Pengaturan Auth proyek HTTP 200. Email nyata belum dikirim. Suite lama terpisah sebelumnya gagal pada 5 berkas backend di sandbox dan impor modul status frontend.

## 2026-12-03 - Perbaikan Penuh Audit Keamanan, Tata Kelola Kontrak, Efisiensi Gas & Integrasi (`feat/web3-portfolio-audit-tests`)
- **Smart Contract & Workspace (`blockchain/`):** rewrite `ZakatVerify.sol` dengan `pragma solidity 0.8.24`, 1-slot packed struct (`uint64 timestamp`), `Ownable2Step`, peran `registrar` terdelegasi (`setRegistrar`), cek auth-first, `reportId != 0`, alasan revoke non-kosong, `calldata` string, dan optimizer `runs: 200` (`hardhat.config.cjs`); update `test/ZakatVerify.test.cjs` (**27/27 passing**, deploy `689,460`, `registerReport` avg `48,892`) serta bersihkannya metadata `zakatchain-blockchain` & `blockchain/README.md`/`AGENTS.md`.
- **Backend Hardening (`backend/`):** backup SQLite + tambah kolom `audit_salt` (`db.ts`, `transactionController.ts`), samakan `CONTRACT_ABI` & tambah telemetry `registrar()` (`web3.ts`), cegah status hijau palsu pada bukti `REJECTED`/`PENDING` (`explorerController.ts`), pasang RPC `withTimeout` (`explorerController.ts`, `anomalyController.ts`), naikkan tx wait ke `45s` + cek mempool/receipt (`transactionController.ts`), wajibkan `amount` & window timestamp pada webhook (`paymentController.ts`), batasi ukuran map memori (`rateLimit.ts`, `dokuPollCooldown`), cabut token admin di `seed_admin.ts --update`, filter `REVOKED` di `getPublicDistributions`, perbaiki `seed.ts`, serta hapus 17 devDependencies usang (`backend/package.json` & lockfile).
- **Frontend & Docs (`frontend/`, `README.md`, `ARCHITECTURE.md`, `agent-memory/*`):** validasi jalur `/uploads/*` + `<iframe sandbox="">` (`ProofsPage.tsx`, `TransactionDetailDrawer.tsx`), `maskRpcUrl` & UI `registrar()` (`web3.ts`, `.env.example`, `NetworkMonitorPage.tsx`), `bytes32 formattedHash` & `#readContract` (`PublicVerify.tsx`), sinkron `badgeStatus.ts` + prop `user` (`MainApp.tsx`, `OnChainExplorer.tsx`), dan selaraskan dokumentasi + status **RESOLVED** di `KNOWN_ISSUES.md`.
- **Verifikasi:** `blockchain` `hardhat compile --force` + `npm run test:gas` (`27/27`) + `npm ci --dry-run`; `backend` `npm ci --dry-run` (`0 vulnerabilities`) + `tsc --noEmit` + `PRAGMA integrity_check = ok` (`0` FK) + smoke test terisolasi `/tmp` (`ALL_ISOLATED_SMOKE_TESTS_PASSED`); `frontend` `tsc -b` + `oxlint` (`0/0`) + `vite build` (`✓ built in 1.38s`).

## 2026-12-02 - Audit Kritis Web3 Portfolio, Hardhat Test Suite, Konfigurasi Sepolia Etherscan V2 & Threat Model (`feat/web3-portfolio-audit-tests`)
- **Audit & Memori (`agent-memory/KNOWN_ISSUES.md`):** mengaudit lintas stack (`blockchain/`, `backend/`, `frontend/`, env/git history) tanpa mengubah `ZakatVerify.sol`/kode backend/frontend; mencatat temuan **High/Medium/Low** (single-owner EOA vs Multisig, 2-slot struct & optimizer off, `REJECTED` vs `VERIFIED` di explorer, timeout RPC publik/Sepolia, validasi nominal webhook, PDF `blob:` iframe sandbox) untuk PR hardening lanjutan.
- **Smart Contract Testing & Sepolia Verify (`blockchain/test/ZakatVerify.test.cjs`, `hardhat.config.cjs`, `.env.example`, `scripts/deploy.cjs`, `package.json`, `.github/workflows/ci.yml`):** menulis **28 unit test** Hardhat/Chai (deploy, register, zero/duplikat, sticky revoke, `transferOwnership`, edge cases, ABI), menambahkan script `test`/`test:gas`/`deploy:sepolia`/`verify:sepolia`, mengonfigurasi Etherscan V2 + Sourcify + 5 konfirmasi deploy non-lokal, serta menambahkan `npm test` ke GitHub Actions CI.
- **Dokumentasi Portofolio (`README.md`, `ARCHITECTURE.md`, `agent-memory/ARCHITECTURE.md`, `AGENTS.md`):** menambahkan **Threat Model & Security Assumptions** (rekomendasi **Safe Multisig** + `Ownable2Step` + `REGISTRAR`, derivasi `SHA-256 -> ethers.id -> bytes32`, Zero-PII), panduan test/Sepolia verify, dan tabel slot kontrak Sepolia terverifikasi.
- **Verifikasi:** `blockchain` `hardhat compile --force` (0 warnings), `npm test` (`28/28` passing), `npm run test:gas` (`28/28`, deploy `947,314`, register avg `71,479`), `hardhat verify --list-networks` (`sepolia 11155111`); `backend tsc --noEmit` bersih; `frontend tsc -b && oxlint (0/0) && vite build` bersih; diff bebas secret/DB/uploads.

## 2026-11-28 - Perombakan Global Enterprise UI/UX, Admin Command Center & Hardening Lintas Stack (`feat/ui-ux-enterprise-overhaul`)
- **Backend, Web3 & DB (`cb29fef`, `sync_local_chain.ts`):** tambah 7 indeks SQLite aditif, tutup kebocoran PII `/dashboard/stats` (`USER`), perbaiki `logout?all=true`, sinkronkan `donations.status = 'EXPIRED'`, cegah approval transaksi `REVOKED`, tambah `enqueueChainWrite` + `owner()` guard di `sync_local_chain.ts`, serta sediakan `/api/admin/overview`, `/api/admin/blockchain/telemetry`, `/api/reconciliation/three-way`, `/api/payments*`, `/api/transactions/:id`, `/api/transactions/reconcile-batch`, `/api/users/:id/unlock`, `/api/donations/me/overview`, `/api/public/distributions`, `/api/explorer/verify/lookup/:query`, dan `?meta=1`.
- **Frontend Muzakki & Publik (`384acf8`, `PublicTransparencyPage.tsx`, `MyDonationsPage.tsx`):** satukan 4 alur bayar menjadi `UnifiedPaymentFlow` + `PaymentSuccessCard` + `DonationReceiptDrawer`, perbaiki `DBG-01`..`DBG-08` (UTC `'Z'` WIB, `statusBadge` Bahasa Indonesia, `RequireRole` `authHydrating`, `EvidenceGraph` -> `/verify?query=`), dan lengkapi `/transparency` (kebijakan `87,5%` / `12,5%` + skor integritas + CSV anonim) serta `PublicVerify` progresif.
- **Frontend Admin Command Center & Build:** aktifkan `"strict": true` (`tsconfig.app.json`), pisahkan chunk `vite.config.ts` agar `/` bebas preload `vendor-web3` dan `recharts`, bangun `AdminHome` 4 tab + `PaymentWebhookMonitor` + `TransactionDetailDrawer` lintas modul, perbarui `ReconciliationPage` 3-arah, `RolesPermissionsPage` unlock, `NetworkMonitorPage`, `MustahikPage` (8 Asnaf), `PovertyMapping` (`PovertyImportModal.tsx` & fix zoom `DBG-18`), `NewDistributionRecord` (`DBG-17`), dan seluruh tabel terpaginasi.
- **Verifikasi:** `hardhat compile` bersih, `backend tsc --noEmit` `0` error, `frontend tsc -b` (`strict: true`) `0` error, `oxlint` `0/0` (84 file), `vite build` bersih (`dist/index.html` tanpa preload `vendor-web3`/chart), E2E live `:5000`+`:8545` + temp 4-role lulus 100%, serta verifikasi Chromium `browser` 9/9 skenario lulus (`0` console/page/HTTP 5xx error); merged & pushed ke `main`.

## 2026-11-23 - Publikasi GitHub, Panduan Setup Tim & Seeder Demo Aman (`docs/team-setup-and-demo-seed`)
- GitHub (`origin` -> `git@github.com:RifkyTirta16/ZakatChain.git`): memverifikasi seluruh riwayat 25 branch bersih dari `.env`/PII/secret lalu push `main` + semua 25 branch lokal ke GitHub; tetap mengecualikan `.env`, `database.sqlite*`, `uploads/`, dan `node_modules/` dari Git sesuai `AGENTS.md`.
- Onboarding Tim (`README.md`, `backend/blockchain/seed_demo.ts`, `backend/package.json`): menambah panduan setup langkah demi langkah, menambah script `npm run seed:demo` (data dummy fiktif non-PII, PNG bukti demo, opsional `--with-users` via `DEMO_PASSWORD`), serta menyinkronkan `AGENTS.md` & `agent-memory/PROJECT_STATE.md`.
- Verifikasi: uji terisolasi `seed_demo.ts` pada DB temp + idempotensi (`ok`, `0` FK error), `backend tsc --noEmit`, `frontend tsc -b` + `oxlint` (`0/0`) + `vite build`, `blockchain npx hardhat compile --force`, serta pengecekan live UI & chain.

## 2026-11-23 - Hardening Keamanan Publik (`feat/security-hardening`)
- Auth & Sesi (`db.ts`, `auth.ts`, `authController.ts`, `userController.ts`, `MainApp.tsx`, `api.ts`): migrasi ke cookie `HttpOnly; SameSite=Lax` (`zakat_session`), revokasi `token_version`, lockout 5 percobaan (`429`), validasi password kuat, CSP/HSTS/CSRF/attachment `/uploads`, validasi timestamp & nominal DOKU, paginasi terbatasi, `transferOwnership` pada `ZakatVerify.sol`, serta `0` kerentanan produksi (`npm audit --omit=dev`).

## 2026-11-23 - Selaraskan Navbar & Layout Portal Transparansi Muzakki (`fix/transparency-workspace-shell`)
- `MainApp.tsx` & `PublicTransparencyPage.tsx`: ubah rute `/transparency` dari `alwaysPublic(...)` menjadi `publicOrWorkspace(...)` agar saat login (khususnya peran `USER`/Muzakki) halaman Portal Transparansi tetap memakai `MuzakkiShell` / `ShellFrame` (sidebar & top bar konsisten dengan `/calculator`, `/campaigns`, `/verify`) tanpa double padding, sementara pengunjung anonim tetap memakai `PublicShell`.

## 2026-11-23 - Fix Autocomplete Username & Handler 401 Ubah Sandi (`fix/profile-password-autocomplete`)
- Frontend (`Input.tsx`, `ProfilePage.tsx`, `api.ts`): tambahkan input `username` terikat (`autoComplete="username"`) beserta `autoComplete="current-password"`/`"new-password"` pada form Ubah Kata Sandi agar password manager browser langsung mengaitkan sandi baru ke akun yang sedang login alih-alih meminta memilih akun peran tersimpan; kecualikan error salah sandi lama pada `/auth/password` agar `api.ts` tidak melogout pengguna pada `401`.

## 2026-11-23 - CORS Dev, Siklus Kampanye, Ubah Sandi, CI & Pembersihan Repo (`feat/lifecycle-cors-ci-cleanup`)
- Backend (`index.ts`, `validation.ts`, `campaignController.ts`, `campaignRoutes.ts`, `authController.ts`, `authRoutes.ts`, `apiIntegration.test.ts`): CORS dev menerima port loopback lokal dinamis (sambil tetap blokir origin eksternal `403`), tambah `PATCH /api/campaigns/:id` (AMIL/ADMIN + audit log) & `PATCH /api/auth/password` (`bcrypt`, min. 10 char + audit log).
- Frontend (`main.tsx`, `MainApp.tsx`, `queryClient.ts`, `vite.config.ts`, `CampaignDetail.tsx`, `ProfilePage.tsx`, `RolesPermissionsPage.tsx`, `DonationDrawer.tsx`, `EvidenceGraph.tsx`): cabut dependensi `wagmi` yang tidak terpakai, hapus seluruh cast `any` di frontend, tambah UI kelola program (AMIL/ADMIN), form ubah kata sandi, serta baris `/mustahik` di matriks RBAC.
- CI & Dokumen (`.github/workflows/ci.yml`, `ARCHITECTURE.md`, `AGENTS.md`, `agent-memory/*`): tambah CI GitHub Actions 3-job, hapus dump lama `docs/audit/integration-scan.txt` (13,3 MB), dan sinkronkan seluruh dokumen memori.

## 2026-11-23 - Paket 5 Integritas KPI, Jejak Audit, Anti-Loop Anomali & Isolasi Sesi (`fix/audit-package-5`)
- Backend KPI & audit (`dashboardController.ts`, `publicController.ts`, `mustahikController.ts`, `transactionController.ts`, `reconciliationController.ts`, `anomalyController.ts`): kecualikan transaksi `REJECTED`/`REVOKED` dari `pendingReports`/`categoryDistribution`/`total_received` & false-positive loop scan anomali; blokir `reconcileTransaction` untuk record `REJECTED`/`REVOKED` (HTTP `409`); catat `RECONCILE_TRANSACTION` & `RUN_RECONCILIATION` ke `audit_logs`.
- Frontend sesi & UI (`navConfig.ts`, `RequireRole.tsx`, `MainApp.tsx`, `OnChainExplorer.tsx`, `ProofsPage.tsx`): bersihkan cache `queryClient` saat login/logout, validasi `zakat_redirect` dengan `canAccessPath`, sembunyikan aksi `Catat ke Ethereum` untuk laporan `REJECTED`, dan tampilkan pesan error backend spesifik di `ProofsPage`.
- Verifikasi: backend `tsc --noEmit` + **82/82 passing**, frontend `tsc -b` + `oxlint` (**0/0**, 90 file) + `npm test` (**14/14 passing**) + `vite build`, blockchain `npm test` **18/18**, serta uji live `:5000` `/api/dashboard/stats` & `/api/public/transparency`.

## 2026-11-22 - Paket 4 Kota/Kabupaten, Konsolidasi Kontrak, Tes Unit Frontend & Merge ke `main`
- Konsolidasi kontrak (`DEC-007`): hapus workspace lama `contracts/` & direktori kosong `backend/contracts/`, menyisakan `blockchain/` sebagai satu-satunya workspace kanonik; perbarui `AGENTS.md`, `DECISIONS.md`, dan `agent-memory/DECISIONS.md`.
- Paket 4 Kota/Kabupaten: buat dataset 114 Kota/Kabupaten terkalibrasi (`backend/blockchain/data/poverty_cities.json`), perbarui `seed_poverty.ts`, tambah filter `?level=`/`?province=` & pencocokan kota presisi di `mappingController.ts`, tambah `cityCoords.ts`/`getRegionCoords` di `regions.ts`, serta antarmuka toggle `Provinsi (38)` / `Kota/Kabupaten` + drilldown di `PovertyMapping.tsx` & `ProvinceDetailCard.tsx`.
- Suite tes unit frontend: ekstrak logika zakat murni ke `frontend/src/utils/zakat.ts`, tambah `frontend/tsconfig.test.json` + 4 berkas tes di `frontend/tests/*.test.ts` (`14/14` passing via `npm test` tanpa dependency tambahan).

## 2026-11-22 - Audit Menyeluruh & Perbaikan Paket 1–3 (`fix/audit-packages-1-2-3`)
- Paket 1 (Backend, Chain Signer & Keamanan): tambah `BLOCKCHAIN_PRIVATE_KEY` lokal & `PAYMENT_WEBHOOK_SECRET` di `backend/.env`, perbaiki `CampaignSchema` (`deadline: null`), blokir `proofController` (`APPROVED` tanpa `proof_url` -> 409), normalkan wilayah + strip PII di `mappingController`, hapus `donor_id`/`payment_reference` publik di `campaignController`, tahan trace `PENDING` di `donationController`, isolasi upload test di `os.tmpdir()`, dan tambah `GET /api/public/network` + cache 5s `probeNetworkStatus` (`backend/blockchain/*`).
- Paket 2 (DB Hygiene & Konsistensi KPI): perbaiki data dummy (`campaigns` #1 + 2 kampanye aktif baru, 4 `mustahik`, koreksi label transaksi, status `REJECTED` jujur pada `#3`, penyeimbangan donasi -> `+Rp 9.350.000 BALANCED`), seragamkan `AmilHome`/`AuditorHome`/`StatCard` (tanpa elipsis)/`ImpactPanel`, dan migrasikan `EvidenceGraph` ke `useQuery` (`frontend/src/wagmiConfig.ts` cache 60s).
- Paket 3 (Penyederhanaan UI/UX Publik & Muzakki + Pembayaran Terpadu): pangkas kepadatan `LandingPage` & `DonorHome` (tinggi `/` mobile `9.003->5.229px`, jargon Web3 `37->2`; `/dashboard` Muzakki `2.533->1.174px` desktop, kartu `77->40`), rapikan `ShellFrame`/`PublicShell`/`navConfig`, lipat panduan DOKU Sandbox di `QrCodeBox`, perbaiki `JourneyTracker` `min-w-0` & `PopularCampaigns`, dan selaraskan polling + tombol Sandbox di `PaymentModal` & `CampaignDetail`.
- Verifikasi akhir: `blockchain npm test` 18 passing, `backend tsc` & `npm test` 81/81 pass, `frontend tsc -b` + `oxlint` (0/0) + `vite build`, uji live API/reconcile/Hardhat Blok #3 & verifikasi browser Chromium lintas 4 role (0 error JS, 0 `429`).

## 2026-11-21 - Integrasi DOKU Sandbox Checkout QRIS Resmi (`feat/doku-qris-sandbox`)
- Backend DOKU Client & Webhook (`utils/doku.ts`, `paymentController.ts`, `paymentRoutes.ts`, `.env.example`, `paymentWebhook.test.ts`): menyimpan kredensial sandbox di `backend/.env` saja, memanggil `POST /checkout/v1/payment` (`payment_method_types: ['QRIS']`, IPv4 `family: 4`), melakukan sinkronisasi otomatis lewat `GET /orders/v1/status/:invoiceNumber` saat polling `GET /api/payments/status/:sessionId`, dan menambah webhook resmi `POST /api/payments/doku/notify` dengan verifikasi HMAC-SHA256 (`applyProviderSettlement` idempoten) serta fallback simulator lokal.
- Frontend (`QrCodeBox.tsx`): mendeteksi URL DOKU Sandbox (`DOKU SANDBOX · BUKAN UANG ASLI`, link `1. Buka Halaman QRIS DOKU` + `2. Upload QR ke Simulator DOKU` (`https://sandbox.doku.com/qris-simulator/`), panduan *Download QR -> UPLOAD QR*, & toggle fallback simulator LAN).
- Verifikasi: backend `tsc` & **77/77 pass**, frontend `tsc -b` + `oxlint` (`0/0`, 84 file) + `vite build` (`1.56s`), serta uji live `/api/payments/session` + Chromium `/donate` (`DOKU-Checkout-Sandbox`, QRCodeSVG link `staging.doku.com`, `0` error).

## 2026-11-21 - Integrasi & Perbaikan Menyeluruh Pemetaan Kemiskinan 38 Provinsi (`feat/poverty-38-provinces`)
- Perbaikan kalibrasi skor prioritas & agregasi multi-wilayah (`mappingController.ts`, `apiIntegration.test.ts`): mengganti rumus lama yang membuat seluruh provinsi `CRITICAL` menjadi kalibrasi `normPoverty*0.55 + normDepth*0.20 + unreached*0.25` (9 CRITICAL, 16 WARNING, 13 STABLE), mengagregasi `transaction_allocations` dengan `LEFT JOIN`, mengecualikan transaksi `REJECTED`/`REVOKED`, serta menyatukan sumber kebenaran di backend.
- Perbaikan UI/UX Pemetaan Kemiskinan (`PovertyMapping.tsx`, `ProvinceDetailCard.tsx`): menghilangkan kalkulasi ganda `/transactions` di client, menambah 4 KPI ringkasan nasional, merapikan header 1 baris + toolbar, menambah mode warna `Indeks Kedalaman (P1)` & legenda sinkron, mengaktifkan kontrol zoom `+/-` + `Reset Peta Indonesia`, mengatur z-order pin bertepi putih agar provinsi padat di Jawa tidak saling menutupi, memperbaiki teks pendidikan bertumpuk memakai grid `MiniTile`, & menambah pintasan `Catat Penyaluran ke Wilayah Ini`.
- Verifikasi: backend `tsc` & **76/76 pass** (`apiIntegration.test.ts` uji kalibrasi & alokasi multi-wilayah), frontend `tsc -b` + `oxlint` (`0/0`, 84 file) + `vite build` (`1.40s`), serta uji Chromium `/mapping` (filter 9/16/13/38 cocok 100%, zoom control & detail tanpa teks dempet, `0` error).
- Skema DB & Backend (`db.ts`, `validation.ts`, `mappingController.ts`, `seed_poverty.ts`, `data/poverty_provinces_38.json`, `validation.test.ts`): backup DB terlebih dulu (`database.sqlite.bak-2026-11-21`), tambah migrasi aditif `level` & `indicators_json` pada `poverty_stats`, perluas `PovertyImportSchema` agar menerima format datar maupun format bersarang (P1/P2, pendidikan, sekolah, pekerjaan inkl. `null`, pangan, air/sanitasi), perbaiki `FALLBACK_POVERTY_STATS` & pencocokan nama provinsi pada `transactions`, dan seed ke-**38 provinsi** ke `database.sqlite`.
- Frontend Peta & Rincian (`utils/regions.ts`, `DistributionMap.tsx`, `components/mapping/ProvinceDetailCard.tsx`, `PovertyMapping.tsx`): satukan 38 koordinat/daftar kota di `regions.ts`, tampilkan **38 `CircleMarker` interaktif** di peta Nusantara beserta panel `ProvinceDetailCard` berisi seluruh indikator sosial ekonomi, dan dukung paste array JSON bersarang di modal impor.
- Verifikasi: backend `tsc` + `75/75` pass, frontend `tsc -b` + `oxlint` (`0/0`, 84 file) + `vite build` bersih, serta uji live API + Chromium `/mapping` (`38` marker terender, banner demonstrasi hilang, rincian Papua Pegunungan `95` & `N/A` DKI Jakarta `31` lolos `0` error).

## 2026-11-21 - Upgrade Visual Web3 Institusional & Sinkronisasi Fitur Per-Role (`feat/elegant-web3-ui-and-role-sync`)
- Visual Web3 × Islamic Fintech (`DESIGN.md`, `index.html`, `index.css`, `ui/*`, `PublicShell`, `ShellFrame`, `LandingPage`, `PublicVerify`): tambah `JetBrains Mono`, `.bg-crypto-grid`, `.bg-dot-matrix`, `.glass-dark-card`, `.hairline-elevated`, `Card variant="glass"`, perbaikan non-wrapping `StatCard` & header `PoweredByEthereum`, hero integrity terminal + Bento Grid 12-kolom (`Ethereum SHA-256 Registry`), serta sidebar per-role bermodel Aave/Safe/Ondo/ENS.
- Pemisahan & Sinkronisasi 4 Role (`navConfig.ts`, `DistributionMap.tsx`, `Campaigns.tsx`, `WelcomeCard.tsx`, `AmilHome.tsx`, `AuditorHome.tsx`, `AdminHome.tsx`): isolasi rute Muzakki khusus `USER` (`ADMIN` terblokir di `/donate`), tautan peta `USER -> /transparency`, CTA `Campaigns` berbasis role, panel donasi masuk + shortcut mustahik di `AmilHome`, log audit + rekonsiliasi read-only di `AuditorHome`, dan ringkasan peran akun + link `/explorer` di `AdminHome`.
- Pratinjau Bukti Terproteksi JWT (`ProofsPage.tsx`, `vite.config.ts`): tambah proxy `/uploads`, filter status & alasan tolak, dan modal `Lihat Bukti` via `apiClient.get(..., { responseType: 'blob' })`.
- Perbaikan Navbar Publik & Logo ETH Baru (`PublicShell.tsx`, `ShellFrame.tsx`, `frontend/src/assets/zakatchain-logo.png`): menghapus pill berlebih yang menyebabkan `PoweredByEthereum` menumpuk ke `"Beranda"` di breakpoint `2xl` (`1536px`), menata 3-zona simetris `shrink-0 whitespace-nowrap`, dan membuat emblem datar Rub el Hizb + berlian Ethereum RGBA transparan (`256x256`).
- Verifikasi: backend `75/75`, blockchain `18/18`, frontend `tsc -b` + `oxlint` (`0/0`, 83 file) + `vite build` (`1.41s`), uji Chromium 14 viewport-state navbar (`1920`–`390px`, `0` wrap/overlap) & 4 role (`USER`/`AMIL`/`AUDITOR`/`ADMIN`, modal `/uploads` `200 OK`, `ADMIN /donate` -> `403`, `0` error).

## 2026-11-20 - QRIS Scan-to-Pay Real SVG, Revoke On-Chain, Jejak Multi-Wilayah, Master Mustahik & BSZ
- QRIS Scan-to-Pay: pasang `qrcode.react@4.2.0` (`QrCodeBox` SVG + toggle IP LAN), tambah Vite `/api` proxy & `SandboxPayPage` (`/sandbox/pay/:sessionId`) dengan token HMAC (`getSandboxSessionInfo` & `scanConfirmSandboxPayment`). Diuji live 2 tab browser: konfirmasi di `/sandbox/pay` otomatis memperbarui `/donate` ke `PAID` dalam ~3 detik.
- Revoke & Multi-Wilayah: tambah tabel `transaction_allocations` + kolom `campaign_id`/`mustahik_id`/`revoke_*`, endpoint `PATCH /transactions/:id/revoke` (`ADMIN` + `audit_logs`) + UI `OnChainExplorer`/`PublicVerify`, form multi-wilayah `NewDistributionRecord`, serta `GET /donations/:id/trace` + visualisasi `Jejak Wilayah` & cetak `Bukti Setor Zakat (BSZ)` di `MyDonationsPage`.
- Master Mustahik: tambah tabel `mustahik`, `mustahikController`/`mustahikRoutes` (`AMIL`/`AUDITOR`/`ADMIN`), `MustahikPage` (`/mustahik`), dan dropdown mustahik di `NewDistributionRecord`. Verifikasi: backend `75/75`, blockchain `18/18`, frontend `tsc -b` + `oxlint` `0/0` (83 file) + `vite build` bersih.
- Fix `<Select>` / `DonationPayment` (`Zakat Umum` value `'GENERAL'` agar tidak bentrok dengan placeholder `value=""`) & tambah `npm run node:local` (`blockchain/scripts/start-local-node.cjs`) untuk auto-deploy `ZakatVerify` tiap Hardhat lokal dinyalakan ulang. Terverifikasi di browser `/donate` & `blockchain npm test` (`18 passing`).
- Auto-persistensi node lokal Hardhat: deploy `ZakatVerify` ke `0x5FbDB2315678afecb367f032d93F642f64180aa3` pada node aktif, tambah hook `TASK_NODE_SERVER_READY` di `blockchain/hardhat.config.cjs`, dan `backend/blockchain/sync_local_chain.ts` (`npm run sync:local-chain`) untuk memulihkan laporan `CONFIRMED`/`REVOKED` dari SQLite otomatis tiap `hardhat node` direstart (`backend` 75/75, `blockchain` 18/18, uji isolasi `--port 18545` lulus).

## 2026-11-20 - Hardening Risiko Produksi, Keamanan CORS/Auth, & Sinkronisasi ABI Kontrak
- CORS & Header (`backend/blockchain/index.ts`): HTTP `403` JSON pada origin ditolak, tolak wildcard `'*'`, matikan fallback localhost di production + log warning, tambah `x-powered-by` off & `nosniff`/`DENY`/`no-referrer`.
- Auth & Admin CLI (`middleware/auth.ts`, `authController.ts`, `seed_admin.ts`, `package.json`, `.env.example`): validasi `ALLOWED_ROLES` pada JWT, toggle `ALLOW_PUBLIC_REGISTRATION`, serta `npm run create:admin` (`ADMIN_USERNAME`/`ADMIN_PASSWORD` tervalidasi `RegisterSchema`, aman di produksi).
- Kontrak & ABI (`backend/blockchain/utils/web3.ts`, `explorerController.ts`, `frontend/src/web3.ts`): tambah `ReportRevoked` & sinkron `uint256 reportId`/`revokeReport`, hapus fallback Hardhat `0x5FbDB...` di mode produksi.
- Verifikasi: backend `tsc` & `74/74` tes lulus; blockchain `18/18` passing; frontend `tsc -b`, `oxlint` (`0/0`), `vite build` bersih.

## 2026-11-20 - Penyelesaian Item Minor Pra-Produksi, Chunk Splitting Vite (<500 kB), & Uji Browser Live
- Backend: tambah `app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY))` (default `'loopback'`) dan penanganan error pada callback `app.listen` di `backend/blockchain/index.ts`; hapus literal `'DONOR'` yang tidak dipakai dari `middleware/auth.ts`, `types/express.d.ts`, dan `tests/auth.test.ts`.
- Frontend: split vendor chunk di `vite.config.ts` (`vendor-react`, `vendor-web3`, `vendor-query`, `vendor-icons`, `vendor-map`, `vendor-charts`, `vendor-misc`) -> `index` `70.98 kB` dan nol peringatan `>500 kB`; rapikan lebar + format `YAxis` grafik batang `PublicTransparencyPage.tsx`.
- Verifikasi: backend `tsc` & `71/71` tes lulus; frontend `tsc -b`, `oxlint` `0/0`, `vite build` tanpa chunk warning; live browser (`/`, `/transparency`, `/calculator`, `/verify?id=1`, `/campaigns`, `/register`, `/donate` + `Simulasikan Bayar (Sandbox)` -> `PAID`) lulus 0 error.

## 2026-11-20 - Paket 1–3 Keamanan, Manajemen User, Retry On-Chain, Sandbox & Bundle Split
- Keamanan & bug backend: `?search=` OR fix (`transactionController.ts`), pembatasan `AMIL+AUDITOR+ADMIN` di `GET /transactions`, `GET /donations`, & `/uploads`, `audit_logs` pada `resolveAnomaly`, serta pencatatan "Zakat Umum" (`campaign_id=null`) + update `campaigns.current_amount` + `POST /payments/sandbox/confirm/:sessionId`.
- Fitur & UI: manajemen akun & role `ADMIN` (`userRoutes.ts`, `userController.ts`, `RolesPermissionsPage.tsx`), tombol `Catat ke Ethereum` di `OnChainExplorer.tsx`, tombol Sandbox dev di `DonationPayment.tsx`/`DonationDrawer.tsx`, pengalihan `ImpactPanel`/`ChainPanel` ke `/public/transparency`, dan `/analytics` di `navConfig.ts`.
- Kebersihan & bundle: route lazy-loading di `MainApp.tsx` (chunk awal `523.43 kB`), hapus `App.tsx\`` + `components/wattvision/` + token `wattvision` Tailwind. Verifikasi: backend `tsc` & `71/71` test lulus; frontend `tsc -b`, `oxlint` (`0` warnings/errors, 80 files), `vite build` bersih; uji live Chromium lulus.

## 2026-11-20 - Redesain Penuh Semua Item REDESIGN_TRACKER.md (Item 1 s/d 11) Selesai
- Item 1 (`pages/Campaigns.tsx`): Katalog kampanye Visual v2, Card rounded-2xl shadow-card, progress bar, nominal formatIDR, sisa hari daysLeft, DonationDrawer terintegrasi. Commit `76a4b41`.
- Item 2 (`pages/CampaignDetail.tsx`): Layout 2 kolom Visual v2, ON_CHAIN_NOTE, riwayat donasi ber-badge, sticky progress & preset nominal, QRIS generator. Commit `0787718`.
- Item 3 (`pages/DonationPayment.tsx`): 3-step wizard (Nominal -> QRIS -> Selesai), preset nominal buttons, copy feedback, auto-polling. Commit `5ffbe54`.
- Item 4 (`components/PaymentModal.tsx`): Modal rounded-3xl, escape key listener, ringkasan nominal, status badges, backdrop dismiss. Commit `efc396d`.
- Item 5 (`pages/NewDistributionRecord.tsx`): Form satu kolom, file upload live preview image & PDF indicator, pre-submission summary, inline validation. Commit `b8d7bad`.
- Item 6 (`pages/PublicVerify.tsx`): Input hash/ID besar, query param auto-search (?hash=/?id=), kartu hasil verifikasi, detail kriptografis, ON_CHAIN_NOTE. Commit `e3f7e14`.
- Item 7 (`pages/OnChainExplorer.tsx`): Explorer bukti on-chain, status filter dropdown, tabel shortHash dengan tombol salin ("Tersalin"), detail verifikasi expand/collapse, ON_CHAIN_NOTE. Commit `c77db3a`.
- Item 8 (`pages/EvidenceGraph.tsx`): Graf SVG dengan dot grid, pewarnaan node token (teal, green, gold, coral), panel detail node kanan, ON_CHAIN_NOTE. Commit `065bd9b`.
- Item 9 (`pages/PovertyMapping.tsx`): Peta Leaflet penuh, skala warna token (#EF6C4A, #FFD23F, #2BA8A2), panel statistik & gap wilayah, modal impor kemiskinan. Commit `173477a`.
- Item 10 (`components/auth/LoginPage.tsx`): Kartu login centered, username input, banner error token, tombol submit emas tunggal. Commit `935d006`.
- Item 11 (`components/Analytics.tsx`): Warna token resmi (#2BA8A2, #FFD23F, #EF6C4A, #5DADE2), Recharts BarChart & Donut (PieChart), kartu ringkasan, sumbu terformat, legend, tooltip formatIDR. Commit `fffcd2b`.
- Verifikasi akhir: `cd frontend && npx tsc -b` bersih (0 error), `npm run lint` 0 warnings 0 errors (65 files), `npm run build` sukses (built in 1.35s).

## 2026-11-20 - Redesain Pages/Campaigns.tsx (Item 1 REDESIGN_TRACKER.md)
- Campaigns.tsx: Redesain sesuai Visual v2 (bg-[#F6F8F8], Card rounded-2xl shadow-card, progress bar, nominal formatIDR, sisa hari daysLeft). Tombol Donasi membuka DonationDrawer langsung; modal Buat Kampanye disempurnakan dengan token styling.
- REDESIGN_TRACKER.md: Item 1 dicentang.
- Git: commit 76a4b41 "feat(ui): redesign Campaigns".
- Verifikasi: npx tsc -b bersih (0 error); npm run build sukses (built in 1.55s); oxlint 0 warnings 0 errors.

## 2026-11-20 - Tambah ActionPanel "Perlu tindakan" & Panel Status Sistem di Baris 0
- DonorHome.tsx: ActionPanel dipasang di baris 0 dengan data dinamis untuk ADMIN, AUDITOR, AMIL (bukti menunggu review via /transactions, anomali terbuka via /dashboard/stats, rekonsiliasi > 7 hari via /reconciliation/history). Tersembunyi untuk USER/publik.
- Panel Status Sistem: Khusus role ADMIN, menampilkan pemeriksaan infrastruktur deskriptif berbasis networkStatus dashboardController (arti Degraded: RPC connected tapi bytecode kontrak kosong, atau RPC unreachable/timeout).
- useDashboardData.ts: Transaction interface dilengkapi field proof_status?: string | null.
- Verifikasi: cd frontend && npx tsc -b bersih (0 error); npm run build sukses (built in 1.45s); oxlint 0 warnings 0 errors.

## 2026-11-20 - Tambah komponen 7 (Transparansi blockchain) dan 8 (Dampak sosial)
- ChainPanel.tsx: 5 transaksi on-chain terbaru (tx_hash, shortHash, tombol salin dengan umpan balik "Tersalin", Badge status, nomor blok, form cek keabsahan ke /verify, ON_CHAIN_NOTE wajib).
- ImpactPanel.tsx: metrik agregat riil (total tersalurkan tercatat, wilayah terjangkau, bukti terverifikasi hash), visualisasi donut Recharts (PieChart) distribusi per kategori dengan warna token (teal/gold/coral/sky), legenda, label, serta ON_CHAIN_NOTE wajib (tanpa klaim penerimaan di lapangan).
- DonorHome.tsx: slot placeholder 7 dan 8 digantikan komponen riil ChainPanel & ImpactPanel; helper PlaceholderSlot dihapus.
- Verifikasi: cd frontend && npx tsc -b bersih (0 error); npm run build sukses (built in 1.67s); npm run lint (oxlint) 0 warnings 0 errors.

## 2026-11-12

- Performed initial current-source audit and reconciled root docs dated 2026-11-08.
- Confirmed no Git metadata and inspected active SQLite schema/integrity read-only.
- Fixed general payment validation, trusted donor attribution, provider cleanup, integration DB isolation/fixtures, and backend type diagnostics.
- Added audit, security, and testing reports; initialized repo-scoped memory.
- Backend tests 67/67 and typecheck clean; frontend build passes; lint warnings remain; blockchain test discovery remains broken.
- Next focus: proof privacy/access policy, CORS/rate limits, and executable contract tests.
- Auth follow-up: live API reproduced HTTP 503 due to absent `.env` files. Made dotenv path backend-module-relative. Nodemon crash loop was fixed: missing `JWT_SECRET` now warns while server starts; verified `/health` 200 and protected route 503 on port 5017. Backend tests 67/67 and typecheck pass. Operator must configure a unique secret in `backend/.env` and restart to enable auth; no secret was generated or exposed.
- 2026-11-18 chore/slim-backend-deps: hapus 17 devDependencies Hardhat/TypeChain/chai/mocha/ts-node dari backend (tanpa import di backend/blockchain, grep word-boundary exit 1). dependencies runtime tak berubah; ethers/dotenv/tsx/typescript tetap. Verifikasi: npm test 68/68, /health 200, node_modules 513M->98M. Backup: /tmp/package.json.bak.
- 2026-11-18 fix/amil-create-transaction: POST /api/transactions kini AMIL+ADMIN (semula USER+ADMIN). Tes lama "distribution upload" dipromosikan ke AMIL; +1 tes regresi integrasi (AMIL 201, USER 403, anonim 401). npm test 69/69; curl terbukti. AGENTS.md bag.4 + DECISIONS.md diperbarui.
- 2026-11-18 docs/audit/HARDHAT_CONSOLIDATION.md (RENCANA saja, tidak ada file dipindah/dihapus): blockchain/ kanonik (18/18 tes), contracts/ = ZakatAuditRegistry (string key, no ACL, no tests, no consumers), backend/contracts/ kosong. Temuan: ABI frontend out-of-sync (reportId string vs uint256, tanpa revokeReport); fallback address hardcode sama di kedua sisi. Rencana 7 langkah bertahap + keputusan yang menunggu user.
- 2026-11-18 chore/chain-config: frontend chain config env-driven (VITE_API_URL/VITE_RPC_URL/VITE_CHAIN_ID, default Hardhat 31337 lokal); wagmi tidak lagi default Mainnet/Sepolia; frontend/.env.example dibuat. Verifikasi: tsc -b bersih, build sukses (bundle +230kB: definisi chain sepolia/mainnet terbawa via map), backend npm test 69/69. ARCHITECTURE.md diperbarui.
- 2026-11-18 ui/ component fixes (branch chore/chain-config): hapus kelas mati (skeleton/prose/gold-gradient/coral-gradient/bg-danger-50/text-muted-foreground/bg-gray-200), interpolasi Tailwind Skeleton diganti style inline, focus-visible ring untuk Input/Select/ErrorState button, min-h-[44px] semua elemen interaktif, Input/Select dapat label+id terhubung (useId). Verifikasi: tsc -b bersih, build sukses.
- 2026-11-18 badgeStatus.ts: pemetaan status bukti -> {tone,label} per DESIGN.md (8 status backend, fallback Diajukan) + konstanta ON_CHAIN_NOTE; export di ui/index.ts. utils/status.ts TIDAK disentuh. Verifikasi: tsc -b bersih, build sukses.

## 2026-11-18 - Role-based workspace shells (frontend)
- Created: components/layout/navConfig.ts (menu per role), RequireRole.tsx (redirect login + 403 ramah), RoleLayout.tsx; shells/ShellFrame.tsx (shared sidebar chrome, 3 tema: teal AMIL, slate AUDITOR compact, primary-dark ADMIN) + 4 wrappers; shells/PublicShell.tsx (navbar atas untuk DONOR/publik); pages/home/{DonorHome,AmilHome,AuditorHome,AdminHome}.tsx (dummy data).
- MainApp.tsx: inline Navigation lama diganti RoleLayout; "/" = home per role; semua route dibungkus RequireRole(rolesForPath); redirect pasca-login ke sessionStorage 'zakat_redirect'; placeholder utk /anomalies /proofs /reconciliation /audit /export (belum ada halaman).
- Verifikasi: npx tsc -b bersih; npm run build sukses; oxlint hanya 7 warning lama (tanpa temuan baru).
- Catatan: menu AMIL "Donasi Saya" USER memakai /donate; AuditorHome dst masih data dummy.

## 2026-11-18 - Home per role disambungkan ke data backend nyata
- DonorHome: GET /donations/donor/:id (user.id dari login, authController.ts:76) - total terkonfirmasi via formatIDR, riwayat 5 terakhir, EmptyState -> /campaigns.
- AmilHome: GET /transactions - antrean terbuka/perlu perbaikan, badge via proofBadge, aksi utama /new-record.
- AuditorHome: GET /anomalies + /transactions - anomali terbuka (kartu coral), pending review, hash on-chain, ON_CHAIN_NOTE, aksi /anomalies.
- AdminHome: GET /dashboard/stats + /reconciliation/history - kpi, networkStatus ( Healthy/Degraded/Unknown), status rekonsiliasi BALANCED/DEFICIT (reconciliationController.ts:31).
- Semua: TanStack Query, Skeleton/EmptyState/ErrorState+retry, tanpa endpoint baru, tanpa menyentuh backend/shell/halaman lain. tsc bersih, build sukses, oxlint 7 warning lama saja.

## 2026-11-18 - Redesign pages/Campaigns.tsx ke sistem token DESIGN.md
- useEffect+useState -> useQuery(['campaigns']) + useMutation utk create; logika API sama (GET/POST /campaigns, payload sama).
- Semua kelas wattvision-* dan hex/radial-gradient inline dihapus; pakai Card/Badge/Button/EmptyState/ErrorState/Skeleton + token gold/primary/cream/danger.
- 3 state: Skeleton grid, EmptyState(+muat ulang), ErrorState(+coba lagi); aksi utama tunggal "Lihat Detail" (gold); Buat Kampanye = sekunder ADMIN/AMIL.
- Perbaikan samping: bug template literal di className badge (baris 99 lama), Date saat render dipindah ke konstanta modul TODAY; ui/Input dipakai dgn hati-hati (tak meneruskan required/min/step -> input native bergaya token utk form).
- Verifikasi: tsc bersih, build sukses, oxlint 0 warning di Campaigns.tsx (sebelumnya 2), 5 warning lama di file lain.

## 2026-11-18 - Redesign pages/CampaignDetail.tsx ke sistem token DESIGN.md
- useEffect+useState(any) -> useQuery(['campaign', id]) + useMutation; endpoint sama: GET /campaigns/:id, POST /payment/generate (payload sama).
- Semua wattvision-* + alert() dihapus -> Card/Badge/Button/EmptyState/ErrorState/Skeleton + token; 3 state lengkap; aksi utama tunggal Generate QRIS (gold, loading state).
- BUG LAMA DIPERBAIKI: kode lama membaca paymentData.paymentReference yang TIDAK ADA di respons (paymentController.ts:36-48) -> QR menampilkan "undefined". Kini pakai qris_url utk kotak QR + session_id sbg referensi. Endpoint/payload TIDAK berubah.
- alert('Payment generation failed') -> pesan inline ramah (bedakan 401 "silakan masuk").
- Verifikasi: tsc bersih, build sukses, oxlint 0 warning di CampaignDetail (sebelumnya 2); 3 warning lama tersisa di file lain (PaymentModal x2, DonationPayment).

## 2026-11-18 - Redesign pages/DonationPayment.tsx ke sistem token DESIGN.md
- useState+useEffect polling -> useQuery(['payment-status']) refetchInterval 5000 (enabled saat step payment) + useMutation utk sesi; endpoint sama: POST /payments/session, GET /payments/status/:id.
- Semua wattvision-* dihapus -> Card/Button/ErrorState/Skeleton + token; 3 langkah wizard; aksi utama tunggal Lanjutkan Pembayaran (gold, loading).
- PERBAIKAN: polling lama abaikan FAILED/EXPIRED (poll diam selamanya); kini ErrorState + tombol buat sesi baru (status client PAID/PENDING/FAILED/EXPIRED, paymentController.ts:21-28). Img src qris_url (URL teks, bukan gambar) -> kotak payload teks seperti CampaignDetail.
- Catatan lint: setStep render-phase conditional dipilih (useEffect versi memicu set-state-in-effect); legal & bersyarat.
- Verifikasi: tsc bersih, build sukses, oxlint 0 warning di DonationPayment (sebelumnya 1); 2 warning lama tersisa (PaymentModal x2).

## 2026-11-18 - Fix 2 lint warning lama di PaymentModal.tsx
- Optional catch binding: "catch (error)" -> "catch" (2 lokus, baris 29 & 45) - parameter tidak dipakai; perilaku tidak berubah.
- OXLint kini NOL warning seluruh frontend (7 warning lama selesai akumulasi: Campaigns x2, CampaignDetail x2, DonationPayment x1, PaymentModal x2).
- Verifikasi: tsc bersih, build sukses, lint bersih.
- Catatan: PaymentModal masih gaya lama (hex hardcode #101010/#D4AF37, axios langsung bukan utils/api, alert()) - kandidat redesign berikutnya bila diminta.

## 2026-11-18 - Redesign components/PaymentModal.tsx ke sistem token DESIGN.md
- axios langsung + hardcode URL "http://localhost:5000/api" -> utils/api.ts (endpoint sama: POST /payments/create, GET /payments/verify/:paymentId).
- Hex #101010/#D4AF37/#FFD76A, gold-bg, gray-*, img src qrCodeUrl -> Card/Button/Badge + token cream/gold/primary; alert() -> pesan error inline.
- Tipe PaymentSession; status IDLE/PROCESSING/PAID/FAILED dipertahankan; verifikasi manual "Saya sudah bayar" sama.
- CATATAN: PaymentModal TIDAK dipakai di manapun (grep tanpa hasil) - komponen orphan; penghapusan butuh keputusan user (AGENTS.md 12).
- Verifikasi: tsc bersih, build sukses, lint nol warning; grep hex/wattvision/alert/axios = 0.

## 2026-11-18 - Redesign Dashboard.tsx (tracker item 1) + commit
- REDESIGN_TRACKER.md item 1 dicentang; Dashboard ditulis ulang: 4 kartu (donasi/distribusi/saldo/anomali), AreaChart+PieChart warna token (konstanta CHART dari DESIGN.md), tabel transaksi + filter dipertahankan, status via proofBadge (bukan blockchainTone), Skeleton/EmptyState/ErrorState ui/, aksi utama per role (AMIL Catat Distribusi -> /new-record; AUDITOR/ADMIN Tinjau Anomali -> /anomalies).
- Logika data TIDAK diubah: useQuery dashboard-stats & dashboard-transactions (30s), semua useMemo, endpoint.
- Duplikasi blok Status Integrasi + Metodologi (2x di file lama) dirapikan jadi 1x di kolom samping.
- Verifikasi: tsc bersih, build sukses, lint 0 warning, grep hex lama/wattvision = 0.
- COMMIT 52e5a05 "feat(ui): redesign Dashboard" pada branch redesign/all-pages (git add frontend tracker sesuai perintah user; ikut menyertakan file frontend lintas tugas: shell role, ui/, home/, redesign Campaigns/CampaignDetail/DonationPayment/PaymentModal - 36 file). Scan secret staged diff: bersih.
- BERHENTI sesuai instruksi; item berikutnya tracker: 2. components/Analytics.tsx.

## 2026-11-18 - Redesign Analytics.tsx (tracker item 2) + commit
- Bar (Rp) + Pie (%) ditulis ulang: warna token via CHART (DESIGN.md), Legend + label sumbu, 3 angka kunci (total, jumlah kategori, kategori terbesar), EmptyState saat data kosong (state baru; lama tidak punya).
- props `data` dipertahankan; tipe any[] -> {category?: string|null; amount: number}[]; agregasi reduce dipertahankan (useMemo).
- CATATAN: komponen ORPHAN - tidak diimpor halaman manapun (Dashboard baru punya grafik inline sendiri). Penghapusan/pemasangan = keputusan user.
- Verifikasi: tsc bersih, build sukses, lint 0 warning. COMMIT a6a6ea7 "feat(ui): redesign Analytics" (2 file). Scan secret staged: bersih.
- BERHENTI; item berikutnya tracker: 3. pages/Campaigns.tsx - SUDAH di-redesign di sesi sebelumnya (tinggal dicentang + disesuaikan tracker saat gilirannya).

## 2026-11-18 - Tracker item 3 Campaigns.tsx (penyesuaian ke tracker) + commit
- Halaman sudah diredesain sebelumnya; disesuaikan dgn tata letak tracker: filter status di header (client-side, opsi dinamis dr data), sisa hari dr deadline (daysLeft, NOW di level modul utk purity), garis aksen kiri via Card variant (ACTIVE default, lainnya highlight), tombol aksi "Donasi" (gold, ke /campaigns/:id).
- Tambah EmptyState utk hasil filter kosong + tombol reset filter. API & logika data tidak berubah.
- Verifikasi: tsc bersih, build sukses, lint 0 warning.
- COMMIT "feat(ui): redesign Campaigns" (Campaigns.tsx + tracker). Scan secret: tidak ada perubahan sensitif.
- BERHENTI; item berikutnya: 4. pages/CampaignDetail.tsx - juga sudah diredesain; verifikasi kesesuaian tracker saat gilirannya.

## 2026-11-20 - Fix login 400, seed 4 akun uji per role, uji matriks RBAC & audit sistem
- Memperbaiki kegagalan login HTTP 400 dengan memindahkan mount `app.use('/api/auth', ...)` ke setelah `express.json()` dan DB middleware di `backend/blockchain/index.ts`.
- Menambahkan `backend/blockchain/seed_test_users.ts`, script `seed:test-users` di `backend/package.json`, dan aturan ignore `.test-accounts.local` serta `database.sqlite.bak-*` di `.gitignore`.
- Memverifikasi `backend` (69/69 tes lulus), `frontend` (`tsc -b` & `npm run build` sukses), login curl 4 akun uji (`USER`, `AMIL`, `AUDITOR`, `ADMIN`), serta matriks 11 endpoint x 5 kondisi token.
- Mencatat hasil audit kontrak API, regresi redesain, konfigurasi, dan keamanan ke `agent-memory/KNOWN_ISSUES.md` serta memperbarui `AGENTS.md` dan `agent-memory/ACTIVE_TASK.md`.

## 2026-11-20 - Transformasi UI/UX Menyeluruh (Islamic Fintech × Modern Web3 + Ethereum Branding)
- Menambahkan endpoint publik read-only non-PII `GET /api/public/transparency`, helper `probeNetworkStatus()` di `backend/blockchain/utils/web3.ts`, serta memperbaiki isolasi store di `rateLimit.ts` dan alias field di `explorerController.ts` (70/70 tes backend lulus).
- Membangun sistem desain baru (`tailwind.config.js`, `index.html`, `index.css`, `components/ui/*`, `components/ethereum/*`), website publik 12-section (`LandingPage`, `ZakatCalculatorPage`, `PublicTransparencyPage`, `PublicVerify`, `Campaigns`, `RegisterPage`), serta dashboard & shell terpisah untuk Muzakki (`USER`), `AMIL`, `AUDITOR`, dan `ADMIN`.
- Memverifikasi `frontend` (`tsc -b`, `oxlint` 0 warnings/0 errors, `vite build`) dan live headless Chromium lintas rute publik, 4 akun uji role, serta 7 lebar layar (`1440px`–`360px`) dengan 0 overflow dan 0 error konsol (`docs/design/UI_TEST_REPORT.md`).

## 2026-11-23 - QA Lintas-Role & Perbaikan Cache QRIS + UI Polish (`fix/qris-cache-and-ui-polish`)
- Menjalankan audit penuh API/RBAC (`106/106` pass), browser live Publik/Muzakki, serta Chromium headless lintas seluruh rute & interaksi `ADMIN`, `AUDITOR`, `AMIL`, dan `USER`.
- Memperbaiki bug invalidasi cache `['donor-donations']` saat pembuatan sesi QRIS (`PENDING`) maupun pelunasan dengan helper bersama `invalidateDonationQueries` di `useDashboardData.ts`, `DonationPayment.tsx`, `PaymentModal.tsx`, `CampaignDetail.tsx`, `DonationDrawer.tsx`, dan `useDonation.ts`.
- Memperbaiki kondisi banner Zakat Umum (`selectedCampaignId === 'GENERAL'`) di `DonationPayment.tsx` serta padding `<select>` di `MyDonationsPage.tsx` (`py-2 leading-5`); verifikasi ulang lulus (`blockchain 18/18`, `backend 83/83`, `frontend 14/14` + `tsc -b` + `oxlint 0/0` + `vite build`, serta Chromium `0` route error/overflow).

## 2026-11-23 - Pembersihan File Orphan, Template, Backup, & Seluruh File Test (`chore/cleanup-unused-and-tests`)
- Menggabungkan tipe `Campaign` `DonationDrawer.tsx` ke `useDashboardData.ts` lalu menghapus `useDonation.ts`, `utils/status.ts`, `ChainPanel.tsx`, `ImpactPanel.tsx`, `DistributionMap.tsx`, aset Vite/geoJSON lama, `AGENTS.md.save`, `session-ses_e093.md`, `.integration/`, `backend/hardhat.config.cjs`, `backend/cache/`, `backend/seed_campaigns.ts`, backup SQLite lama, `blockchain/ignition/`, `send-op-tx.ts`, `deploy.ts`, 6 laporan lama di root, `seed_test_users.ts`/`.test-accounts.local`, serta seluruh folder test (`backend/blockchain/tests/`, `frontend/tests/`, `blockchain/test/`). Mempertahankan `backend/blockchain/` karena berisi seluruh server backend.
- Menyesuaikan `hardhat.config.cjs`, ketiga `package.json`, `.github/workflows/ci.yml`, dan `AGENTS.md`. Verifikasi: `hardhat compile` sukses, `backend tsc --noEmit` 0 error, `frontend tsc -b` + `oxlint` (0/0 pada 81 file) + `vite build` (1.56s) sukses, server live `:5000` & `:5173` sehat (`PRAGMA integrity_check = ok`, Chromium live 8 rute 0 error).

## 2026-11-23 - Perbaikan Auto-Sync Nonce Hardhat, `blockchain/tsconfig.json`, & Warning Solidity (`fix/blockchain-sync-and-config`)
- Memperbaiki kegagalan `NONCE_EXPIRED` pada `backend/blockchain/sync_local_chain.ts` saat memulihkan >1 transaksi berurutan ketika `hardhat node` dimulai ulang dengan `cacheTimeout: -1` dan pembacaan `getTransactionCount(..., 'pending')` eksplisit per transaksi.
- Menghapus `blockchain/tsconfig.json` kosong (menghilangkan `TS18003`) dan mengganti return variable `bool exists` -> `reportExists` di `blockchain/contracts/ZakatVerify.sol:46` untuk menghilangkan compiler shadowing warning.
- Verifikasi: `hardhat compile --force` sukses tanpa warning/error, `backend tsc --noEmit` 0 error, serta uji startup terisolasi `npx hardhat node --port 18545` sukses memulihkan 3 laporan + 1 status revoke secara berurutan ke Blok #2–#5.

## 2026-11-23 - Security Hardening Menyeluruh Sebelum Deploy Publik (`feat/security-hardening`)
- Menambal dependensi produksi (`npm audit fix --omit=dev` di backend/frontend -> `0 vulnerabilities`; `nodemon` dipindah ke `devDependencies`), menambah `transferOwnership` di `ZakatVerify.sol`, serta menambah kolom aditif `token_version`, `failed_login_attempts`, dan `locked_until` pada `users` (`db.ts`).
- Mengganti sesi `localStorage.zakat_token` menjadi cookie `HttpOnly; SameSite=Lax` (`auth.ts`, `authController.ts`, `MainApp.tsx`, `api.ts`, `navConfig.ts`, serta seluruh halaman frontend), menambah `/auth/me`, `/auth/logout`, pencabutan token saat ubah sandi/role, lockout akun brute-force + audit log, CSRF `Origin`/`Referer` guard, CSP/HSTS/Permissions-Policy, `/uploads` setelah DB middleware (`Content-Disposition: attachment` + `CSP: sandbox`, `ProofsPage.tsx` `baseURL` fix), validasi `amount`/timestamp DOKU + ownership `getPaymentStatus`, handling JSON rusak (`400`), serta pagination query.
- Verifikasi: `security_hardening_verify.mjs` (`ALL_SECURITY_AND_BROWSER_CHECKS_PASSED` lintas API + Chromium), `hardhat compile --force`, `backend tsc --noEmit`, `frontend tsc -b && oxlint (0/0) && vite build` lulus bersih.

[TERVERIFIKASI: 6e1e2e7, TESTING.md bagian AU2] Audit AU2 #26 lokal di codex/au2-postgres-railway-audit. Hanya dokumentasi.
T1 186/186, PostgreSQL 27/27. Eksperimen AU2 PostgreSQL 17 lulus, 4 gagal, 1 dilewati.
Reset hosted 503 sebelum provider. Belum ada akses staging.

[TERVERIFIKASI: basis 6e1e2e7, TESTING.md bagian AU2-02] AU2-02 memakai runWithSerializationRetry pada verifyMfa. Fixture HTTP bersama untuk SQLite dan PostgreSQL.
Empat kasus gagal sebelum perbaikan, lulus sesudahnya dengan satu sesi aktif dan satu audit per akun.
TypeScript lulus, backend 186/186 dan PostgreSQL 32/32. Tidak ada akses staging.
