# Modul CAP Analytics

Setiap modul tinggal di folder `modules/<id>/` dan dimuat oleh inti (`modules/_core/module-loader.mjs`) saat server start.
Folder yang diawali `_` (misalnya `_template`) atau `.` tidak dimuat.

```text
modules/<id>/
  module.json     manifest modul (wajib)
  server.mjs      backend modul (opsional)
  public/         aset tampilan (opsional), disajikan di /modules/<id>/...
  migrations/     SQL migrasi sekali jalan untuk tabel milik modul (opsional)
```

## module.json

```json
{
  "id": "contoh_modul",
  "title": "Contoh Modul",
  "version": "1.0.0",
  "permission": "contoh_modul",
  "frontend": { "scripts": ["contoh.js"], "styles": ["contoh.css"] }
}
```

- `id` sama dengan nama folder; huruf kecil, angka, garis bawah.
- `permission` adalah kunci hak akses yang diperiksa inti sebelum rute modul dijalankan (bawaan: `id`).
- `frontend` berisi berkas di `public/` yang dimuat otomatis di halaman aplikasi.

## server.mjs

```js
export async function register(ctx) {
  // ctx.db, ctx.json, ctx.readJson, ctx.readBuffer, ctx.canAccess, ctx.services, ctx.log, ctx.id
  ctx.db.exec(`CREATE TABLE IF NOT EXISTS contoh_modul_catatan (id INTEGER PRIMARY KEY, isi TEXT NOT NULL) STRICT;`);
  ctx.services.provide('jumlah_catatan', () => ctx.db.prepare('SELECT COUNT(*) n FROM contoh_modul_catatan').get().n);
  return {
    async routes({ req, res, url, user, path }) {
      if (path === '/catatan' && req.method === 'GET') { ctx.json(res, 200, ctx.db.prepare('SELECT * FROM contoh_modul_catatan').all()); return true; }
      return false; // inti menjawab 404
    },
  };
}
```

- Rute modul diakses di `/api/modules/<id>/...`; inti sudah memeriksa login dan hak akses.
- Modul gagal dimuat atau melempar galat → hanya modul itu yang terdampak; status terlihat di `/api/core/modules` (akun master).

## Memindahkan modul lama dari app.mjs

Tambahkan alamat API lamanya di `module.json`, misalnya `"legacy_api": ["/api/erp"]`. Permintaan ke `/api/erp/login-form`
lalu diterima modul sebagai `path === '/login-form'`, sama seperti `/api/modules/server/login-form`.

- Hanya alamat yang tercatat sebagai milik modul itu di `modules/_core/module-loader.mjs` yang diterima.
- Bila modul belum terpasang atau gagal dimuat, permintaan tetap diteruskan ke `app.mjs`.
- Pertahankan nama tabel, bentuk jawaban, kode status, dan hak akses. `CREATE TABLE IF NOT EXISTS` ikut pindah ke modul.
- Inti hanya memeriksa `permission` modul. Hak submodul yang dulu diperiksa app.mjs harus diperiksa modul.
- Pembaca gambar (OCR) dipasang dan dikelola inti; modul memakainya lewat `ctx.ocrStatus()` (`ready`, `executable`, `indonesian`, `message`).
- Hapus kode lama dari `app.mjs` hanya setelah jawaban lama dan baru dibandingkan pada salinan database.

## Aturan

1. Modul hanya membuat dan menulis tabel berawalan id modulnya sendiri.
2. Modul tidak mengimpor berkas modul lain. Data modul lain dibaca lewat `ctx.services.use('<modul>.<layanan>')`.
3. WhatsApp Business menyediakan layanan pengiriman pesan & log bersama untuk modul yang memiliki pengingat.
4. Perbaikan data berupa migrasi sekali jalan, bukan kode yang berjalan setiap start.
5. Paket upgrade modul hanya berisi `modules/<id>/`.

## Super Admin

Akun biasa berjabatan "Super Admin" (hanya ditetapkan akun master) diperlakukan inti seperti master **di modul yang
dimilikinya**: modul menerima `user.role === 'master'` dengan `user.super_admin === true`. Modul cukup memeriksa
`user.role` seperti biasa dan tidak perlu menangani super admin secara khusus. Untuk memeriksa modul lain selalu pakai
`ctx.canAccess(user, modul)`, jangan hanya `user.role`. Fungsi tingkat sistem tetap khusus master.

## Password masuk modul

Modul berawalan `finito` (id atau judul) dan modul dengan `"password_gate": true` di `module.json` dapat dikunci dengan
password tambahan. Inti (`modules/_core/module-password.mjs`) menjawab 423 pada semua rute modul sampai sesi login itu
memasukkan password yang benar. Password diisi/diganti hanya oleh akun master lewat **Pasang modul** dan disimpan
sebagai hash; sebelum diisi, modul tetap terbuka. Rute lama di `app.mjs` dan layanan `ctx.services` tidak ikut dikunci.

## Submodul (wajib untuk modul yang memiliki sub-menu)

Daftarkan sub-menu di `module.json` agar tampil rapi di bawah induknya pada Kelola pengguna:

```json
"permission": "contoh_modul",
"submodules": [
  { "key": "contoh_modul_laporan", "label": "Laporan" },
  { "key": "contoh_modul_kas", "label": "Kas" }
]
```

- `key` wajib berawalan `<permission>_`; kunci lain diabaikan inti.
- Akun yang memegang induk otomatis memiliki semua submodul. Akun yang memegang satu submodul dapat melewati pintu
  masuk modul, jadi setiap rute submodul harus memeriksa `ctx.canAccess(user, 'contoh_modul_laporan')`.
- Elemen menu memakai `data-module` (induk) dan `data-submodule` (submodul).

## Bahasa tampilan (Indonesia / Mandarin)

Pilihan bahasa disimpan per akun oleh inti. Inti menerjemahkan menu, judul halaman (`.view > header`), submenu, dan dashboard.
Modul menambah kamusnya sendiri di JavaScript modul: `window.CapLanguage?.add({ 'Teks asli': '译文' })`.
Untuk isi halaman, bungkus teks dengan `window.CapLanguage?.t('Teks asli') ?? 'Teks asli'`; `CapLanguage.current` bernilai `id` atau `zh`.
Cara lain: beri atribut `data-translate` pada wadah halaman/dialog modul, maka teks yang sama persis dengan kunci kamus diterjemahkan
otomatis. Beri `data-no-translate` pada data pengguna (nama, catatan). `<option>` harus memiliki `value`, dan kode modul tidak boleh
membaca kembali teks tampilan (`textContent`) dari area itu.
