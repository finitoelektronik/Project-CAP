# Modul Chatbot WhatsApp (`chatbot`)

Membalas chat WhatsApp yang masuk secara otomatis dari pengetahuan yang diimpor. **Tanpa AI**: jawaban dipilih
dengan pencocokan kata (BM25), sehingga gratis, berjalan offline, dan hasilnya dapat dijelaskan.

```text
modules/chatbot/
  module.json        manifest (permission: chatbot)
  server.mjs         tabel, rute /api/modules/chatbot/..., balas otomatis
  engine.mjs         normalisasi Bahasa Indonesia, BM25, pembaca format impor (tanpa database)
  xlsx.mjs           pembaca .xlsx (dan unzip bersama) tanpa dependensi (node:zlib)
  docx.mjs           pembaca .docx (word/document.xml) tanpa dependensi
  product-docs.mjs   deskripsi produk (.docx) → entri per bagian + kebijakan toko
  folder-sync.mjs    sinkron folder produk (pindai, baca berkas berubah, laporan, sinkron otomatis)
  public/chatbot.js  tampilan (menu Chatbot + kartu dasbor)
  public/chatbot.css
```

Tabel milik modul: `chatbot_imports`, `chatbot_knowledge`, `chatbot_settings`, `chatbot_replies` (log),
`chatbot_source_files` (berkas folder yang sudah dibaca: path, mtime, ukuran, status).

## Folder produk (sinkron)

Tab **Balas otomatis → Folder produk** (ubah & sinkron: akun master). Bawaan `\\192.168.100.2\Online Shop`.
Tombol **Sinkronkan sekarang** memindai folder secara rekursif dan **hanya membaca**: `.docx`, `.txt`, `.md`, `.csv`,
`.xlsx`. Berkas sementara Word (`~$*.docx`), foto, video, dan berkas lain dilewati (dihitung "dilewati").

- Struktur yang dikenali: `<Kategori>\<KODE>\<deskripsi>\berkas.docx`. **Nama folder produk** dipakai sebagai kode
  (nama berkas sering tidak konsisten); nilai `Tipe : …` di docx (mis. `ID-300`, `FAD 888 LM`) jadi alias.
- Tiap docx → beberapa entri per bagian dengan pertanyaan memuat kode & kategori: deskripsi ("F16C itu antena apa"),
  keunggulan, spesifikasi, kelengkapan/isi paket, fungsi, cara pasang, jumlah TV ("F16C untuk berapa tv"), ukuran VESA,
  beban maksimal, ukuran TV, jarak jangkauan. Blok produk lain di dalam docx (mis. CFX1450 di docx CF2660) dilewati
  karena produk itu punya folder sendiri.
- Kebijakan toko yang berulang (pengiriman, jam admin, klaim garansi) digabung sekali ke impor
  **Kebijakan toko (folder produk)**.
- Satu impor per berkas (`Folder: KODE — berkas.docx`). Sinkron ulang hanya membaca berkas yang mtime/ukurannya berubah.
  Berkas yang hilang → entrinya dinonaktifkan (tanda "berkas sumber hilang"), aktif lagi bila berkas kembali.
- Entri hasil sinkron yang **diubah** pengguna ditandai "diedit manual" dan tidak pernah ditimpa; bila sumbernya berubah,
  muncul catatan di entri. Untuk berhenti memakai satu berkas, **nonaktifkan** impornya — impor folder yang dihapus akan
  dibuat ulang pada sinkron berikutnya.
- Sinkron otomatis opsional: isi interval jam (0 = mati). Diperiksa tiap 10 menit di latar (`setTimeout().unref()`),
  tidak menahan start server.
- Laporan sinkron: berkas ditemukan/dibaca/tidak berubah/dilewati/hilang, entri baru/diperbarui/dihapus/dinonaktifkan,
  dan galat per berkas.

**Akses share jaringan.** Server CAP berjalan sebagai administrator/layanan. Proses itu bisa tidak memakai kredensial
share milik pengguna Windows yang sedang login, sehingga sinkron gagal dengan pesan
"Folder tidak dapat dibuka oleh server: …". Solusi: beri akses share untuk akun yang menjalankan server (mis. simpan
kredensial share dengan `cmdkey /add:192.168.100.2 /user:… /pass` dari jendela yang dijalankan sebagai administrator),
atau salin folder ke drive lokal dan isi path drive (mis. `D:\Online Shop`).

**Kode produk di pencocokan.** Token kode (1–5 huruf + 2–4 angka, mis. `f16c`, `el1011`, `cf1442`) disatukan dari
berbagai penulisan (`F16C`, `f16c`, `F 16C`, `EL101-1`, `EL-101-1`, `EL 101-1`), berbobot 3×, dan entri yang
pertanyaannya memuat kode produk **lain** diturunkan skornya (×0,35) sehingga "F16C bisa buat berapa tv?" tidak tertukar
dengan produk lain. Kode yang tidak ada di pengetahuan membuat skor rendah → pesan cadangan.

## Format impor

Tempel teks atau unggah `.xlsx`, `.txt`, `.md`, `.csv`, `.json` (maks. ±3 MB, 5.000 entri per impor). Setiap impor diberi nama
dan dapat dinonaktifkan atau dihapus sekaligus; tiap entri juga dapat diubah, dinonaktifkan, atau dihapus.

**Tanya-jawab** — baris `T:` (atau `Q:`, `Tanya:`, `Pertanyaan:`) lalu `J:` (`A:`, `Jawab:`, `Jawaban:`).
Beberapa baris `T:` berturut-turut = variasi pertanyaan untuk jawaban yang sama. Jawaban boleh beberapa baris.

```text
T: Berapa ongkir ke Surabaya?
T: ongkos kirim surabaya
J: Ongkir ke Surabaya mulai Rp15.000, estimasi 2–3 hari kerja.
```

**Excel (.xlsx)** — dibaca langsung di server tanpa dependensi (`xlsx.mjs`: ZIP dibuka dengan `node:zlib`, lalu
`workbook.xml`, `sharedStrings.xml`, dan XML sheet dibaca). Di setiap sheet, baris judul tabel dicari otomatis di 20 baris
pertama: baris yang punya kolom berisi "Pertanyaan"/"question" dan "Jawaban"/"answer" (baris judul/keterangan di atasnya
diabaikan). Kolom "Kata kunci / variasi" (opsional) dipecah di ` / `, `;`, `|`, atau baris baru, dan tiap bagiannya
menjadi variasi pertanyaan. Sheet tanpa kolom tanya-jawab dilewati dan tercatat di laporan impor. Setelah berkas
dipilih, pratinjau langsung menampilkan daftar sheet untuk dicentang. Contoh struktur:

```text
baris 2  FAQ Umum                                     ← judul (diabaikan)
baris 3  50 tanya-jawab • …                           ← keterangan (diabaikan)
baris 4  Prioritas | Topik | Pertanyaan | Kata kunci / variasi | Jawaban siap salin
baris 5  1 | Stok | Apakah stoknya masih ada? | masih ready / ready kak | Halo, Kak! …
```

**CSV** — kolom `pertanyaan,jawaban` (pemisah `,` `;` atau tab; baris judul opsional). Variasi pertanyaan dipisah `|`.

**JSON** — `[{"pertanyaan": "...", "jawaban": "..."}]` (juga `question/answer`, `q/a`; `pertanyaan` boleh berupa daftar
variasi). Daftar string = teks bebas.

**Teks bebas / Markdown** — dipecah per paragraf (dipisah baris kosong). Judul Markdown (`## Jam buka`) menjadi
pertanyaan untuk paragraf di bawahnya.

## Cara kerja pencocokan

1. Normalisasi: huruf kecil, tanpa tanda baca, huruf berulang dirapikan, singkatan chat diganti (`brp`→berapa,
   `gmn`→bagaimana, `ongkir`→ongkos kirim, …), kata henti & sapaan dibuang (`kak`, `min`, `ya`, `dong`, …),
   partikel akhir dipangkas hanya bila sisa katanya cukup panjang (`-nya` ≥ 3 huruf: harganya→harga; `-lah/-kah/-pun`
   ≥ 5 huruf: walaupun→walau) dan tidak ada di daftar pengecualian, sehingga setelah, sekolah, masalah, salah, telah,
   olah, kalah, langkah tetap utuh. Salah ketik satu huruf dipadankan ke kosakata pengetahuan.
   Kata tanya/negasi (tidak, berapa, bagaimana, kapan, …) berbobot setengah; kata yang tidak ada di pengetahuan sama
   sekali (mis. nama kota) mengurangi skor dengan setengah bobot kata langka.
2. Peringkat BM25 atas pertanyaan (bobot 2×) + jawaban.
3. Skor 0–1 = porsi kata penting (berbobot IDF) dari pesan yang ditemukan, terutama di pertanyaan entri.
   Skor ≥ ambang (bawaan 0,45) → jawaban entri. Di bawah ambang → pesan cadangan atau tidak membalas (pengaturan).

Tab **Uji chatbot** menampilkan jawaban, skor, dan 3 kandidat teratas tanpa mengirim apa pun ke WhatsApp.

## Balas otomatis

Memakai layanan modul WhatsApp (diambil saat tersedia, karena `chatbot` dimuat sebelum `whatsapp`):

- `whatsapp.langganan_pesan_masuk(handler)` → handler menerima `{ phone, profile_name, type, body, wa_message_id, sent_at }`
- `whatsapp.kirim_balasan({ phone, message, sent_by: 'chatbot' })` → `{ ok, error }`

Bawaan **nonaktif**; hanya akun master yang dapat mengubah pengaturan. Aturan: hanya pesan `text`; jeda minimal per
nomor; batas balasan per nomor per jam; jam aktif opsional (jam komputer server); pesan yang lebih lama dari N menit
(mis. antrean relay) dilewati; pesan cadangan paling banyak sekali per jam per nomor; pesan yang sama tidak dibalas dua
kali. Setiap balasan/lewat/gagal dicatat di `chatbot_replies` dan tampil di tab **Log balasan**.

Bila layanan WhatsApp belum ada, modul tetap berfungsi untuk impor & uji dan menampilkan status
"WhatsApp belum menyediakan layanan balasan".

Layanan yang disediakan modul ini: `chatbot.jawab(teks)` — hanya menghitung jawaban, tidak mengirim apa pun.
