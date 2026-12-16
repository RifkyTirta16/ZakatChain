# Status ZakatChain · 16 Desember 2026

[TERVERIFIKASI: git rev-parse HEAD, git ls-files, git rev-list --left-right --count origin/main...b459f1e] Audit kode `b459f1e`, 222 berkas terlacak sebelum handover. GitHub `main` saat dibaca berada di `d5b7509`. Dua commit khusus main dan satu khusus lokal. Audit tidak mencakup perubahan yang mungkin muncul di GitHub setelah pemeriksaan. Lihat [HANDOVER.md](HANDOVER.md) sebelum memilih basis kerja.

**Keputusan teknis yang disarankan [ASUMSI]** — lanjutkan pengembangan dan demo terisolasi. Tunda penggunaan dana, data penerima atau jaringan nyata. Alasan utama adalah 26 tes API gagal, tes UI terhenti saat kompilasi, serta risiko dependensi dan pemulihan yang belum ditutup. [Hasil dan prosedur](TESTING.md) · [Temuan](KNOWN_ISSUES.md) · [Penanggung jawab](TASKS.md).

## Batas audit

[TERVERIFIKASI: git ls-files, backend/blockchain/index.ts, frontend/src/MainApp.tsx, .github/workflows/ci.yml] Tiga paket npm independen. Audit mencakup hubungan rute, 17 modul router, 21 controller, model SQLite, konfigurasi, komponen UI terkait, seeder, kontrak, workflow dan lockfile. Pengujian dilakukan pada salinan terisolasi. Tidak ada pembacaan nilai konfigurasi aktif atau pemeriksaan isi data produksi. Pemetaan source tidak memberi jaminan semua cabang kode sudah dieksekusi.

**Cara membaca tabel** — *Lokal* berarti langkah tersebut diamati langsung. *Tes* berarti ada pengujian otomatis dengan cakupan terbatas. *Kode* berarti jalur tersedia di sumber. *Terhambat* menandai pengujian gagal atau syarat penerimaan yang belum terpenuhi. Keterangan dalam kolom bukti adalah [TERVERIFIKASI: pemeriksaan path yang tercantum dan pengujian T1–T6 di TESTING.md]. Kolom terakhir berisi pekerjaan berikutnya.

| Fitur | Status dan bukti pada snapshot | Yang belum terbukti atau harus diperbaiki |
|---|---|---|
| Beranda, program, kalkulator, verifikasi, transparansi | Lokal T5. `frontend/src/MainApp.tsx:202–212`, `backend/blockchain/tests/publicTransparency.test.ts` lulus. | Tampilan transparansi melebar di HP. Uji keyboard, CSV dan data kosong. |
| Navigasi dan proteksi rute | Lokal, `/new-record` mengarah ke login. `frontend/src/components/layout/navConfig.ts` menetapkan akses UI. | Suite RBAC terhambat di `frontend/tests/rbacAndStatus.test.ts:5`. Cek semua deep link per peran. |
| Login lokal, logout, sesi dan perubahan peran | Lokal USER/AMIL lulus T5. `backend/blockchain/middleware/auth.ts` memeriksa sesi. | Suite auth dan integrasi merah. Perlu uji pergantian peran dan penolakan akses lama. |
| Email, nama, HP, profil dan akun lama | Tes `backend/blockchain/tests/supabaseAuth.test.ts` dan `backend/blockchain/tests/profile.test.ts` lulus dengan provider simulasi. | Belum diuji ke tenant aktif. Kontak HP belum diverifikasi, jangan dipakai untuk otorisasi. |
| MFA dan pemulihan | Tes `backend/blockchain/tests/phaseTwo.test.ts` lulus. Dua templat ada di `backend/confirmSignup.html` dan `backend/resetPassword.html`. | SMTP, pemasangan templat, redirect dan penerimaan email belum diverifikasi. Hilang perangkat dan kode sekaligus perlu prosedur. |
| Kampanye, donasi, histori dan tanda terima | Lokal daftar kampanye. Kode `backend/blockchain/controllers/donationController.ts` dan `frontend/src/components/payment/DonationReceiptDrawer.tsx`. | Uji menyeluruh mutasi program, isolasi antar-donor dan jejak donasi belum lulus. |
| QRIS, sandbox dan DOKU | Tes `backend/blockchain/tests/paymentIntegrity.test.ts` lulus. `backend/blockchain/tests/paymentWebhook.test.ts` terhambat. | Enam kegagalan callback/status. Belum ada pembuktian penyelesaian dana oleh provider. |
| Mustahik, alokasi dan draf | Lokal T5 dan tes `backend/blockchain/tests/transaction.test.ts`. `frontend/src/pages/NewDistributionRecord.tsx` menyimpan isian draf. | Uji ulang dua tab, akses antar-Amil, finalisasi lintas perangkat dan kegagalan jaringan. |
| Lampiran privat dan penguncian | Lokal tanpa berkas ditolak. Tes `backend/blockchain/tests/upload.test.ts`, `backend/blockchain/tests/proofStorage.test.ts` dan `backend/blockchain/tests/database.test.ts` lulus. | Uji kebijakan bucket nyata, pemulihan objek dan file tertinggal. Arsip lama dapat tidak lengkap. |
| Verifikasi bukti, audit, anomali dan rekonsiliasi | Tes `backend/blockchain/tests/phaseOne.test.ts` lulus. `backend/blockchain/tests/endpoints.test.ts` terhambat. | Audit manual tetap diperlukan. Konfirmasi perilaku penolakan, agregat dan persetujuan. |
| Peta, rekomendasi dan selisih porsi | Lokal T5 dan tes `backend/blockchain/tests/povertyMapping.test.ts` lulus. | Verifikasi BPS parsial. Bedakan simulasi prioritas dari perbandingan porsi nasional pada platform. |
| Explorer, graph dan monitoring | Kode `frontend/src/pages/OnChainExplorer.tsx`, `frontend/src/pages/EvidenceGraph.tsx` dan `backend/blockchain/utils/web3.ts`. | Tes kegagalan RPC merah. Kecocokan alamat, ABI, bytecode dan signer aktif belum diuji. |
| Kontrak, registrasi dan pencabutan | Tes `blockchain/test/ZakatVerify.test.cjs` 27/27. | Belum menguji deploy, replay atau transaksi jaringan eksternal. Hash tercatat tidak membuktikan kejadian di lapangan. |
| Dasbor, ekspor dan administrasi | Kode `backend/blockchain/controllers/dashboardController.ts`, `backend/blockchain/controllers/exportController.ts` dan `backend/blockchain/controllers/userController.ts`. | Uji peran, privasi agregat dan konsistensi lintas halaman masih diperlukan. |
| Operasi | Lokal T6. `.github/workflows/ci.yml` menjalankan pemeriksaan tipe, build UI, lint UI dan tes kontrak. | Belum menjalankan suite API atau UI di CI. Belum ada bukti kesiapan staging, beban, pemulihan lengkap atau rollback. |

## Akses dan kepemilikan

[TERVERIFIKASI: GitHub MCP get_repo, get_repo_collaborator_permission, search_issues, search_prs] [RifkyTirta16/ZakatChain](https://github.com/RifkyTirta16/ZakatChain) publik. Pemilik memiliki akses admin. Identitas, hak tulis dan hak review dua anggota aktif belum terbukti. Jangan mengartikan daftar kontributor sebagai daftar kolaborator. Tidak ada perubahan remote selama handover.
