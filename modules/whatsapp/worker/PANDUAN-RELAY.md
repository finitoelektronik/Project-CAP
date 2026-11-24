# Relay WhatsApp lewat Cloudflare Worker

Dipakai bila CAP hanya bisa diakses dari LAN kantor. Meta tidak dapat memanggil CAP
langsung, jadi notifikasi chat dikirim ke Worker (alamat publik `https://….workers.dev`).
CAP lalu menarik notifikasinya setiap 15 detik. Selama komputer CAP mati, pesan ditampung
di Worker (maksimal 30 hari) dan masuk ke CAP begitu komputer menyala lagi.

```
HP pelanggan → Meta → Worker (D1) ← CAP menarik tiap 15 detik → Kotak Masuk CAP
```

Biaya: gratis (paket Workers Free: 100.000 permintaan/hari; CAP memakai ±6.000/hari).

## 1. Buat kunci relay

Jalankan di PowerShell, lalu simpan hasilnya (dipakai di langkah 3 dan 5):

```powershell
-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | ForEach-Object {[char]$_})
```

## 2. Buat Worker

1. Cloudflare Dashboard → **Workers & Pages** (Compute) → **Create** → **Start with Hello World** / **Create Worker**.
2. Nama: `cap-wa-relay` → **Deploy**.
3. **Edit code** → hapus semua isi, tempel seluruh isi `cap-wa-relay.js` → **Deploy**.
4. Catat alamatnya, mis. `https://cap-wa-relay.<akun>.workers.dev`.

## 3. Database dan variabel Worker

Di halaman Worker → **Settings**:

1. **Bindings → Add → D1 database** → **Create new**, nama `cap-wa-relay` →
   Variable name: **`DB`** → Save.
2. **Variables and Secrets → Add**:
   | Nama | Tipe | Isi |
   |---|---|---|
   | `VERIFY_TOKEN` | Secret | Verify token dari CAP (Kotak Masuk → Pengaturan webhook Meta) |
   | `RELAY_KEY` | Secret | Kunci dari langkah 1 |
   | `APP_SECRET` | Secret (opsional, disarankan) | Meta for Developers → App settings → Basic → App secret |
3. Save / Deploy.

Cek: buka alamat Worker di browser → harus tampil `CAP WhatsApp Relay aktif.`

## 4. Meta

WhatsApp → Configuration → Webhook → Edit:

- Callback URL: `https://cap-wa-relay.<akun>.workers.dev`
- Verify token: sama dengan `VERIFY_TOKEN`
- **Verify and save**, lalu **Webhook fields → messages → Subscribe**.

## 5. CAP

Login akun master → **WhatsApp → Kotak Masuk → Pengaturan webhook Meta**:

- **Alamat Worker relay**: alamat Worker dari langkah 2.
- **Kunci relay**: kunci dari langkah 1.
- (Disarankan) **App Secret**: sama dengan `APP_SECRET` di Worker.
- **Simpan**, lalu klik **Tes relay** → harus muncul "Relay tersambung".

Kirim chat dari HP ke nomor bisnis; dalam ±15 detik chat muncul di Kotak Masuk.

## Masalah umum

| Gejala | Penyebab |
|---|---|
| Meta: "callback URL or verify token couldn't be validated" | `VERIFY_TOKEN` di Worker beda dengan yang diisi di Meta, atau Worker belum di-Deploy |
| Worker: `Binding D1 "DB" belum dipasang` | Langkah 3.1 belum dilakukan / nama variabel bukan `DB` |
| CAP: "Kunci relay tidak cocok" | `RELAY_KEY` di Worker beda dengan Kunci relay di CAP |
| CAP: "Ditolak (via relay): tanda tangan…" | App Secret di CAP salah/beda dengan aplikasi Meta |
| Kolom relay tidak muncul di CAP | Muat ulang halaman (Ctrl+F5) atau restart CAP (`Restart-CAP-Analytics.cmd`) |

Pengiriman pesan (pengingat, balasan) tetap langsung dari CAP ke Meta; relay hanya untuk pesan masuk.
