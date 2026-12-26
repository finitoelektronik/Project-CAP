"""Build a data-free CAP Core module package from the current source files."""
import hashlib
import json
import shutil
import sys
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
VERSION = "1.0.29"
PACKAGE_DIR = ROOT / "release" / f"package-cap-core-{VERSION}"
OUTPUT = ROOT / "release" / f"CAP-Core-Update-{VERSION}.zip"
FILES = (
    (ROOT / "app.mjs", "payload/app.mjs", "app.mjs"),
    (ROOT / "modules" / "_core" / "module-loader.mjs", "payload/modules/_core/module-loader.mjs", "modules/_core/module-loader.mjs"),
    (ROOT / "modules" / "_core" / "module-password.mjs", "payload/modules/_core/module-password.mjs", "modules/_core/module-password.mjs"),
    (ROOT / "modules" / "_core" / "module-recovery.mjs", "payload/modules/_core/module-recovery.mjs", "modules/_core/module-recovery.mjs"),
    (ROOT / "public" / "core" / "installer-storage.js", "payload/public/core/installer-storage.js", "public/core/installer-storage.js"),
    (ROOT / "scripts" / "cap_recovery_runner.cjs", "payload/scripts/cap_recovery_runner.cjs", "scripts/cap_recovery_runner.cjs"),
    (ROOT / "scripts" / "CAP-Recovery.ps1", "payload/scripts/CAP-Recovery.ps1", "scripts/CAP-Recovery.ps1"),
    (ROOT / "public" / "core" / "module-password.js", "payload/public/core/module-password.js", "public/core/module-password.js"),
    (ROOT / "modules" / "README.md", "payload/modules/README.md", "modules/README.md"),
    (ROOT / "public" / "app.js", "payload/public/app.js", "public/app.js"),
    (ROOT / "public" / "index.html", "payload/public/index.html", "public/index.html"),
    (ROOT / "public" / "core" / "language.js", "payload/public/core/language.js", "public/core/language.js"),
    (ROOT / "public" / "core" / "lang-zh.js", "payload/public/core/lang-zh.js", "public/core/lang-zh.js"),
    (ROOT / "CONTEXT.md", "payload/CONTEXT.md", "CONTEXT.md"),
)
TITLE = "Pengaman pemasangan modul dan pemulihan database"
DESCRIPTION = (
    "Urutan: paket ini lebih dahulu, tunggu CAP terbuka normal, lalu modul lain satu per satu. Baru di 1.0.29: kesehatan server "
    "diperiksa sampai 90 detik; pemasangan yang gagal hanya mengembalikan kode dan tidak menimpa database aktif; pemulihan database "
    "dilakukan sesudah server berhenti dan salinannya terbukti sehat, database lama disimpan; satu pemasangan pada satu waktu; ruang "
    "disk diperiksa lebih dahulu; snapshot lama dapat dipindahkan ke folder arsip (Pasang modul, Penyimpanan snapshot); CAP Recovery "
    "hanya memakai snapshot yang sehat. Database tidak diubah. Termasuk isi 1.0.28: filter kategori dashboard pengeluaran menampilkan "
    "transaksinya, kartu stok bulanan menghitung mutasi di hari terakhir bulan (layar dan Excel), dan keterangan bahasa di "
    "Pengaturan akun diperbarui. Data tersimpan tidak diubah. "
    "Termasuk isi 1.0.27: Pengaturan akun (tombol Akun) berisi pilihan bahasa Indonesia atau Mandarin yang tersimpan per akun; "
    "menu, dashboard, judul halaman, submenu, dan dialog akun ikut diterjemahkan. Password masuk modul (opsional) tersedia di "
    "Pasang modul dan tidak aktif sampai diisi akun master. Database: menambah kolom app_users.language (bawaan Indonesia) dan "
    "tabel password modul; data lama tidak diubah. "
    "Termasuk isi 1.0.26: daftar tanggal merah hitungan gaji dapat dibaca modul Gaji gudang dan Penggunaan air (2026 dan 2027). "
    "Jangan memasang Retur 1.7.2 atau yang lebih lama sesudah paket ini, karena paket itu membawa app.mjs dan "
    "public/app.js lama yang menimpa inti. Termasuk isi 1.0.24: mengembalikan berkas inti yang tertimpa Retur 1.7.2 (submenu Gudang "
    "tampil lagi); server menunggu bila database sedang dikunci saat mulai, dan dapat mulai dengan database kosong; galat "
    "yang mematikan server dicatat di startup-error.log. Cocok dengan Retur 1.7.2 yang terpasang. "
    "Termasuk isi 1.0.23: dashboard langsung lebar penuh dan lengkap saat pertama dibuka; tombol header dilipat ke Menu saat "
    "jendela mengecil; inti mendukung modul yang dipisah dari app.mjs (bila modulnya belum dipasang, kode lama tetap "
    "dipakai) dan perhitungan gaji serta rekap retur lebih cepat. Pasang Retur 1.7.2 lebih dahulu, lalu setelah paket ini "
    "pasang modul Gaji gudang dan Rekap kegiatan gudang. Migrasi database: tidak ada, hanya indeks dan tabel "
    "baru bila belum ada. "
    "Termasuk isi 1.0.22: akun berjabatan 'Super Admin' (ditetapkan master) berkewenangan seperti master di modul yang "
    "dimilikinya dan dapat mengatur akun lain sebatas modul tersebut; pengaturan sistem (pemasang modul, cadangan/"
    "pemulihan database, restart, identitas aplikasi) tetap khusus master. Submodul semua modul (termasuk modul di "
    "modules/<id>/ seperti Finito Operational) dikelompokkan di bawah induknya; modul dapat mendaftarkan 'submodules' "
    "di module.json. Hak akses modul yang sudah ada tidak berubah. Migrasi database: tidak ada. "
    "app.mjs dibangun dari source yang sama dengan Retur Online 1.7.2: pasang Retur 1.7.2 lebih dahulu. "
    "Termasuk isi 1.0.21: nama pengguna dan kata sandi tidak lagi bisa muncul di link halaman login. Form login memakai "
    "POST, dan server mengalihkan POST / serta link lama berisi username/password ke halaman bersih (303) tanpa membaca "
    "isinya. Berkas tambahan: public/index.html. Migrasi database: tidak ada. "
    "Termasuk isi 1.0.20: sesi login disimpan di database (tabel baru app_sessions) sehingga pengguna tidak keluar sendiri "
    "saat server dimulai ulang atau modul dipasang; masa berlaku 12 jam sejak aktivitas terakhir. Logout dan hapus "
    "pengguna tetap langsung mengakhiri sesi. Migrasi: hanya CREATE TABLE IF NOT EXISTS app_sessions saat start, "
    "tidak ada data lama yang diubah. Setelah pemasangan semua pengguna perlu masuk sekali lagi. "
    "Bagian Kotak Masuk WhatsApp di app.mjs hanya aktif bila modul whatsapp terpasang; tanpa modul itu dilewati. "
    "Termasuk isi 1.0.19: (1) kerangka pemuat modul inti - modul di modules/<id>/ (module.json, server.mjs, public/) dimuat saat start, "
    "rute /api/modules/<id>/... dengan pemeriksaan login & hak akses oleh inti, aset /modules/<id>/..., registri layanan "
    "antar-modul, modul yang gagal dimuat dilewati tanpa menghentikan inti/modul lain, status di /api/core/modules (master). "
    "Saat ini belum ada modul yang dipindah, sehingga perilaku aplikasi tidak berubah. (2) Gaji gudang tidak lagi membuat "
    "atau mengubah transaksi Kas Kecil saat log pembayaran gaji disimpan; transaksi Kas Kecil lama tetap tersimpan. "
    "Berkas yang diganti: app.mjs, modules/_core/module-loader.mjs (baru), modules/README.md (baru), public/app.js, CONTEXT.md. "
    "Migrasi database: tidak ada. Dampak pada data yang ada: tidak ada (diverifikasi: 25 API baca identik, struktur dan isi "
    "116 tabel identik setelah start pada salinan database). app.mjs ini memuat backend semua fitur terbaru (WhatsApp 1.1.1, "
    "Retur 1.0.1, Piutang Jakarta 1.0.19); pasang paket modul tersebut lebih dahulu bila belum, lalu paket inti ini terakhir. "
    "Verifikasi: aplikasi terbuka normal, log pembayaran gaji tersimpan tanpa menambah Kas Kecil. "
    "Rollback: gunakan pemulihan snapshot dari Pemasang Modul bila health check gagal."
)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    if PACKAGE_DIR.exists():
        shutil.rmtree(PACKAGE_DIR)
    if OUTPUT.exists():
        OUTPUT.unlink()
    manifest_files = []
    for source, package_source, target in FILES:
        if not source.is_file():
            raise FileNotFoundError(source)
        destination = PACKAGE_DIR / package_source
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)
        manifest_files.append({"source": package_source, "target": target, "sha256": digest(source)})
    manifest = {
        "format": "cap-module/v1",
        "id": "cap_core_update",
        "title": TITLE,
        "version": VERSION,
        "description": DESCRIPTION,
        "permissions": ["cap_core_update"],
        "files": manifest_files,
        "migrations": [],
    }
    (PACKAGE_DIR / "cap-module.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    with zipfile.ZipFile(OUTPUT, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for item in sorted(PACKAGE_DIR.rglob("*")):
            if item.is_file():
                archive.write(item, item.relative_to(PACKAGE_DIR).as_posix())
    print(OUTPUT)


if __name__ == "__main__":
    main()
