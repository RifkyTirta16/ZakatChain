# Kontribusi ZakatChain

[ASUMSI] Alur tim selama serah terima. Gunakan [HANDOVER.md](HANDOVER.md) untuk pemilihan basis, [TASKS.md](TASKS.md) untuk kriteria penerimaan, dan [AGENTS.md](AGENTS.md) untuk batas kerja AI. Penulis dan reviewer adalah dua orang berbeda. Keduanya bergantian tanpa harus menunggu pengembang utama untuk keputusan teknis rutin.

## Sebelum mengubah berkas

1. Pilih satu ID, baca status, risiko dan dependensinya. Cocokkan perilaku dengan [ARCHITECTURE.md](ARCHITECTURE.md). Nyatakan lingkup, berkas, risiko, cara menguji dan mengembalikan versi. Sepakati dengan rekan jika berkas bersinggungan.
2. Mulai dari checkout bersih dan SHA yang disepakati. Jika ada perubahan orang lain, berhenti dan pisahkan pekerjaan. Jangan menimpa, menghapus atau menyimpan sementara pekerjaan mereka secara sepihak.
3. Gunakan `feat/`, `fix/` atau `chore/` diikuti ID dan deskripsi ringkas. Branch Codex memakai `codex/`. Jangan commit langsung ke main. Contoh dari basis yang telah disetujui untuk AU1 berikut hanya menyentuh tes setelah persetujuan perubahan terkait Auth.

```bash
git status -sb
git log -1 --oneline
git switch -c fix/au1-session-tests
# edit dan jalankan pemeriksaan yang relevan
git add -- backend/blockchain/tests/auth.test.ts
git diff --cached --stat
git diff --cached --check
git diff --cached
git commit -m "test(auth): cover cookie sessions and invalidated roles"
git status --short
```

Tinjau diff secara privat setelah memeriksa daftar berkas. Jangan menyalin output yang mengandung data sensitif ke chat atau issue. Gunakan `type(scope): description` dalam bahasa Inggris, misalnya `fix(ui): keep transparency charts within the viewport`. Gunakan commit terpisah untuk perubahan perilaku, refactor yang disetujui dan pembaruan dependensi yang tidak berkaitan.

## Batas perubahan

[TERVERIFIKASI: AGENTS.md bagian 1, 6, 11, 12 dan 17] Untuk pekerjaan agen, minta persetujuan setelah rencana jika menyentuh lebih dari tiga berkas, autentikasi, role, skema, pembayaran, rekonsiliasi, kontrak atau blockchain. Penambahan dependensi, penghapusan, pemindahan dan perluasan lingkup juga memerlukan izin. Pisahkan izin menulis kode dari izin mengubah layanan atau data.

- TypeScript strict, validasi Zod, kueri parameter, status HTTP konsisten, pemeriksaan hak di server dan audit perubahan penting. Migrasi aditif dengan backup dan latihan restore. Dilarang mengutak-atik data tersegel untuk meluluskan tes.
- Gunakan `frontend/src/utils/api.ts`, TanStack Query, `frontend/src/utils/format.ts` dan `frontend/src/components/ui/badgeStatus.ts`. Teks UI berbahasa Indonesia. Uji kondisi kosong, memuat, gagal, mobile dan keyboard. Ikuti [DESIGN.md](DESIGN.md).
- Jangan mengubah serialisasi hash lama, ABI, arti status, alur tanda tangan atau aturan akses tanpa analisis kompatibilitas. Jangan menaruh PII pada blockchain, log, issue, fixture atau tangkapan layar. Gunakan data sintetis.
- Untuk dependensi, sertakan alasan, maintainer, dampak ukuran, versi, lockfile, advisory dan alternatif. Jangan melonggarkan tes, menonaktifkan middleware atau mengubah fixture agar menyembunyikan regresi.

## Checklist review

Gunakan [TESTING.md](TESTING.md) pada basis dan kandidat. Tulis apa yang gagal sejak awal dan apa yang baru gagal. Verifikasi lint, tipe dan build secara terpisah dari tes. Periksa log agar tidak mengandung rahasia sebelum membagikan ringkasan. Bila izin publikasi belum ada, siapkan isi PR lokal berikut.

```text
[ID] Judul singkat
Tujuan dan batas perubahan
SHA dasar dan kandidat
Berkas serta kontrak API atau data yang terpengaruh
Reproduksi dan hasil sebelum perubahan
Hasil sesudah perubahan, perintah, jumlah tes, skenario belum diuji
Risiko privasi, keamanan, kompatibilitas dan mitigasi
Cara mengembalikan versi tanpa menghapus data
Bukti tersensor dan nama reviewer yang sudah dikonfirmasi
```

- [ ] Reviewer lain menguji checkout bersih dan minimal satu kasus gagal yang diharapkan. Semua kriteria kartu diperiksa.
- [ ] Tidak ada konfigurasi aktif, kunci, DB, lampiran, log atau hasil build masuk commit. Update dokumentasi dan memori relevan.
- [ ] Setelah izin publikasi, gunakan draft PR ke basis yang disepakati. Tautkan issue yang benar. Pindah ke siap review saat bukti tersedia. Hindari approval mandiri. Patuhi aturan branch aktual.
- [ ] Jika harus membatalkan perubahan bersama, siapkan PR revert terpisah. Jangan force push atau reset histori. Revert kode tidak memulihkan DB, objek atau transaksi on-chain. Hentikan penulisan terdampak dan gunakan prosedur pemulihan berizin.
