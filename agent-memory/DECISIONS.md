# Decisions Snapshot

- Root `DEC-001` accepted: `blockchain/` is the canonical contract workspace; legacy copies remain until integration confirms safe removal.
- Root `DEC-003` accepted: audit-hash pipeline must not be changed incompatibly; existing record-ID-aware hashing is current source behavior.
- Root `DEC-005` accepted: donation attribution comes from authenticated principal; client must not select donor identity.
- 2026-11-12 audit implementation: campaign-less payment session input is allowed to match the general payment form. This does **not** make general donation persistence complete; linked `donations` row and trusted payment integration remain backlog.
- No real network/contract deployment decision was made. Contract registration authorization remains a product/security decision.
- 2026-11-18 (branch `fix/amil-create-transaction`): `POST /api/transactions` diubah dari role `['USER','ADMIN']` menjadi `['AMIL','ADMIN']`. Alasan: AMIL adalah pembuat catatan distribusi (petugas lapangan yang mengunggah bukti penyaluran); USER/donor biasa tidak membuat catatan distribusi, hanya donasi. Alternatif yang ditolak: tetap USER+ADMIN (menyalahartikan peran donor sebagai pembuat catatan penyaluran) atau menambah role baru (tidak perlu, AMIL sudah ada). Verifikasi: npm test 69/69; curl AMIL 201, USER 403, anonim 401.
- 2026-11-18 (branch fix/hardhat-tests, user-approved "perbaiki sampai benar-benar sesuai"): contract/test mismatch resolved in favor of the TESTS' invariants (they encode the product trust model): revocation is sticky (re-register after revoke reverts), revoke preserves exists + original timestamp, zero-hash rejected, revert messages unified to "Only owner can call this function"/"Report already registered"/"Report already revoked"/"Report does not exist"/"Report hash must not be zero". Duplicate check precedes ownership check (verifyReport is already public view, so no new info leak). Alternative rejected: bending tests to the old contract, which would have blessed the non-sticky revocation P0. Deployed-contract caveat recorded in KNOWN_ISSUES.
- 2026-11-22 (Root `DEC-007`, branch `fix/audit-packages-1-2-3`): `contracts/` (legacy `ZakatAuditRegistry`) dan direktori kosong `backend/contracts/` dihapus setelah konfirmasi nol import dan persetujuan user. `blockchain/` adalah satu-satunya workspace Hardhat/kontrak kanonik (`18/18` tes lulus).

## DEC-008 — 2026-12-12 — Supabase Auth untuk akun email

Pertahankan username lokal, ID, role dan relasi donasi lama. Gunakan Auth API Supabase dari Express untuk akun email baru. Petakan UUID terverifikasi ke akun lokal terpisah dengan role awal `USER`. Hindari penggabungan otomatis berdasarkan metadata atau nama yang sama karena dapat memindahkan hak akses dan riwayat akun. Pemeriksaan identitas daring menambah latensi dan memerlukan Supabase tersedia untuk sesi email. Sesi berakhir bersama access token, tanpa menyimpan refresh token.

## DEC-009 — 2026-12-12 — Isolasi transaksi pada koneksi SQLite bersama

Gunakan antrean per koneksi dan AsyncLocalStorage untuk mengenali perintah milik transaksi aktif. Mengantrekan BEGIN saja masih memungkinkan kueri dari permintaan lain masuk ke transaksi yang sama. Pencatatan audit wajib untuk mutasi Phase 1. Jika audit gagal, batalkan mutasi lokal. Tidak ada transaksi SQL yang menunggu penambangan blok. Pemulihan setelah RPC sukses namun pencatatan lokal gagal menggunakan rekonsiliasi atau sinkronisasi ulang status pencabutan. Alternatif memindahkan semua data ke PostgreSQL ditunda ke fase migrasi.

## DEC-010 — 2026-12-12 — Versi hash laporan dan keterbatasan BSZ

Pakai penanda versi pada salt acak untuk laporan baru. Pertahankan hash arsip agar referensi yang sudah tercatat tetap berlaku. Periksa berkas dan hitung ulang isi laporan sesuai format asal sebelum menyatakan kecocokan. Status on-chain saja tidak memastikan persetujuan auditor maupun kebenaran distribusi fisik. Karena donasi dan penyaluran terkait melalui program, BSZ terkonfirmasi hanya dapat menampilkan konteks penyaluran program sejak waktu donasi. Jangan menyimpulkan penyaluran individual.

## DEC-011 — 2026-12-13 — Sesi server dan MFA untuk dua jalur login

Wajibkan TOTP di lapisan Express untuk ADMIN dan AUDITOR. MFA yang hanya diterapkan di penyedia email tidak mencakup akun username lama. Pemeriksaan ini berlaku pada API ZakatChain dan tidak mengubah tingkat autentikasi sesi Supabase di luar aplikasi. Tiket tahap pertama tidak memberi akses data. Kode pemulihan hanya mengizinkan pemasangan ulang yang wajib dikonfirmasi dengan TOTP baru.

Perbarui desain sesi DEC-008 dengan referensi ke sesi SQLite dan simpan token penyedia terenkripsi di server. Konsekuensinya adalah login ulang saat migrasi dan kewajiban menjaga kunci enkripsi terpisah dari cadangan database. Gunakan PKCE untuk reset email tanpa memberi sesi aplikasi otomatis. Penyegaran saat ini mengasumsikan satu proses Node. Beberapa proses memerlukan koordinasi lintas proses sebelum diaktifkan.

## DEC-012 — 2026-12-14 — Profil pribadi menurut jenis akun

[TERVERIFIKASI: backend/blockchain/controllers/profileController.ts, backend/blockchain/tests/profile.test.ts] Akun email membaca dan mengubah metadata Supabase dengan token pemilik sesi. Untuk mendukung akun username tanpa membuat akun email baru, simpan kontak lokal di tabel local_profiles terpisah. Enkripsi mengikat isi ke ID pengguna. Pertahankan kunci enkripsi saat memulihkan cadangan dan enkripsi ulang kontak sebelum mengganti kunci.

Hanya nama lengkap dan nomor HP yang bisa diubah. Nomor HP belum diverifikasi. Hak akses tetap mengikuti SQLite. Log audit hanya mencatat tindakan beserta identitas internal dan informasi permintaan. Perubahan lokal dan audit berada dalam satu transaksi. Untuk Supabase, catat permintaan sebelum memanggil layanan eksternal dan catat keberhasilan setelah respons terkonfirmasi. Kedua sistem tidak berbagi transaksi.

## DEC-013 — 2026-12-14 — Bukti privat di disk dan Supabase Storage

[TERVERIFIKASI: backend/blockchain/utils/proofStorage.ts, backend/blockchain/utils/recordIntegrity.ts] Driver mengatur tujuan unggahan baru. Nama dengan awalan sb- dan 32 digit heksadesimal menandai objek Supabase agar pembacaan tetap menuju asalnya saat driver diganti. Memindahkan arsip dengan mengubah proof_url akan mengubah hash laporan. Karena itu pertahankan URL serta disk lama. Kegagalan Storage membatalkan unggahan tanpa berpindah penyimpanan.

Express memeriksa sesi dan role sebelum mengirim berkas yang tercatat dan cocok dengan hash. Pendekatan ini menjaga alur akses akun lokal dan Supabase serta menghindari tautan unduh yang bisa diteruskan. Biayanya adalah transfer berkas melalui backend dan unduhan saat pengecekan integritas. Untuk persetujuan dan pencatatan status blockchain, baca objek sebelum transaksi SQLite, lalu periksa ulang data dan alokasi di dalam transaksi. SQLite dan Storage tidak memiliki transaksi bersama. Pembersihan saat rollback bisa gagal sehingga objek tanpa referensi perlu ditinjau.

## DEC-014 — 2026-12-15 — Draf privat dan laporan final

[TERVERIFIKASI: backend/blockchain/controllers/transactionController.ts, backend/blockchain/tests/proofStorage.test.ts] Simpan isian draf terenkripsi di tabel terpisah untuk mencegah laporan parsial masuk agregat, rekonsiliasi, dan antrean audit. Alternatif status draf di tabel transaksi memerlukan perubahan semua kueri pembaca. Berkas baru dikirim saat finalisasi untuk menghindari penyimpanan lampiran sementara. Kunci data inti segera setelah hash dibuat agar isinya tetap sama selama proses RPC. Verifikasi bukti untuk setiap pendaftaran baru, termasuk pemulihan lokal. Pertahankan riwayat lama tanpa penggantian hash. Pencabutan administratif dan penilaian auditor tetap terpisah dari isi laporan.

## DEC-015 — 2026-12-21 — PostgreSQL khusus runtime staging

[TERVERIFIKASI: backend/blockchain/models/runtimeDatabase.ts, backend/blockchain/index.ts, docs/PHASE_4_5_AUDIT.md §13] Express memilih satu driver saat startup. SQLite tetap bawaan untuk menjaga arsip lokal. PostgreSQL memerlukan pilihan eksplisit, host staging yang disetujui, TLS dengan CA, role terbatas serta pemeriksaan skema sebelum listen. Jika gagal, hentikan startup agar sesi, pembayaran dan audit tidak terpisah di dua database. Perubahan driver memerlukan restart dengan konfigurasi terpisah. Tidak ada migrasi arsip, perubahan CLI atau deploy blockchain.
