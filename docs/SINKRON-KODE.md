# Sinkron kode CAP antar komputer lokal

Beberapa komputer pengembang/penguji (mis. komputer utama dan komputer co editor) memakai
**kode aplikasi yang sama** lewat GitHub, tetapi **database masing-masing sendiri**.

| Diselaraskan otomatis | Tidak pernah ikut |
| --- | --- |
| Semua kode yang sudah **di-commit** di cabang `main` (inti dan modul) | `data/` (database, cadangan), `runtime/`, `release/`, token, kredensial |

Struktur database tetap ikut selaras: migrasi tabel dijalankan oleh kode inti/modul saat server mulai.

## Cara kerja

Tugas terjadwal Windows **"CAP Sinkron Kode"** menjalankan `scripts/Install-CAP-Code-Sync.ps1 -RunOnce`
tiap 5 menit:

1. ambil commit baru dari GitHub (hanya fast-forward);
2. kirim commit lokal yang belum ada di GitHub;
3. bila kedua komputer punya commit baru, commit lokal ditaruh di atas commit GitHub (rebase) — hanya
   saat tidak ada perubahan yang belum di-commit;
4. server `node --watch` memuat ulang kode baru dengan sendirinya; sesi login tetap berlaku.

Pengaman: perubahan yang belum di-commit tidak pernah di-commit/dikirim otomatis dan tidak pernah
ditimpa; bentrok dibatalkan dan dicatat. Catatan ada di `runtime\code-sync.log`
(`TARIK`, `KIRIM`, `REBASE`, `TERTUNDA`, `BENTROK`, `GAGAL`).

## Pemasangan di komputer co editor (sekali)

1. Pasang **Git for Windows** dan **Node.js 24**.
2. Ambil kode:
   ```powershell
   git clone https://github.com/finitoelektronik/Project-CAP.git "$env:USERPROFILE\Documents\Project CAP"
   ```
   Saat pertama `git push`/sinkron, login GitHub di jendela browser yang muncul (akun yang punya akses repo).
3. Isi database sendiri di `data\app.db`: salin dari cadangan server utama atau dari komputer lain
   (jangan lewat git). Tanpa itu aplikasi membuat database kosong.
4. Jalankan server dengan `Run-CAP-Server.ps1` (memakai `node --watch app.mjs`).
5. Pasang sinkron otomatis:
   ```powershell
   & ".\scripts\Install-CAP-Code-Sync.ps1"
   ```
   Hapus dengan `-Uninstall`; sinkron manual sekali dengan `-RunOnce`.

## Aturan kerja agar tetap selaras

- Pekerjaan baru tersinkron setelah **di-commit**. Commit per modul sesuai kunci sesi (`CLAUDE.md`).
- Jangan mengubah baris yang sama di dua komputer pada waktu bersamaan; bila log menulis `BENTROK`,
  selesaikan manual (`git pull --rebase`) lalu sinkron berjalan lagi.
- Bekerja di cabang lain selain `main` membuat sinkron dilewati sampai kembali ke `main`.
