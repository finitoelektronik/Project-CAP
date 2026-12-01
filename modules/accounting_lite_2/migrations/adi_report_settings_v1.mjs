// Migrasi sekali jalan (tercatat): pengaturan laporan Accounting Lite 2 untuk bagan rekening ADI
// (format 2.2.2.2.2.4) agar Neraca dan Laba Rugi tersusun seperti LK PT. Adi Perkasa Indotama.
// Jalankan setelah adi_import_v1.mjs:
//   node modules/accounting_lite_2/migrations/adi_report_settings_v1.mjs [--db=<berkas .db>] [--force]
// Hanya mengganti accounting_report_mappings dan accounting_report_special_lines di database modul.
//
// Dasar pemetaan (dari jurnal ADI dan LK 2021-2026):
// - 04.07 PENJUALAN = penjualan; 04.01 "PENDAPATAN PENJUALAN" dipakai sebagai HPP perpetual (sisi debit).
// - Pembelian (05.03, 05.02.02 freight, 05.02.03 bea masuk, 05.11) dipindahkan ke persediaan lewat kredit 05.05;
//   biaya produksi (05.02.01.*) dipindahkan lewat kredit 05.02.01.01 BOP STOK. Sisa rekening kliring ini
//   (mis. retur pembelian yang tidak masuk persediaan) ikut menjadi HPP, sama seperti LK yang menghitung
//   HPP secara periodik (persediaan awal + pembelian + BOP - persediaan akhir).
// - Baris "HARGA POKOK PENJUALAN" dari Laporan HPP CAP dimatikan: Laporan HPP CAP hanya mengenali rekening
//   persediaan bernama PERSEDIAAN BARANG JADI / BAHAN PENOLONG, sehingga untuk ADI nilainya tidak lengkap.
// - Saldo yang tidak punya baris sendiri dijumlahkan ke rekening induk terdekat yang dipetakan (baris "LAIN").
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATION_KEY = 'accounting_lite_2_adi_report_settings_v1';
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
const target = args.db || join(process.cwd(), 'data', 'accounting-lite-2', 'accounting-lite-2.db');

const BALANCE = [
  ['AKTIVA', ['01.01.01.00.00.0000', '01.01.02.01.00.0000', '01.01.02.02.00.0000', '01.01.02.03.00.0000', '01.01.02.00.00.0000', '01.01.03.00.00.0000',
    '01.01.04.01.00.0000', '01.01.04.02.00.0000', '01.01.04.03.00.0000', '01.01.04.00.00.0000', '01.01.05.01.00.0000', '01.01.05.02.00.0000', '01.01.05.00.00.0000',
    '01.01.06.00.00.0000', '01.01.00.00.00.0000', '01.03.00.00.00.0000', '01.03.06.00.00.0000', '01.06.00.00.00.0000', '01.05.00.00.00.0000', '01.04.00.00.00.0000',
    '01.02.01.00.00.0000', '01.02.03.00.00.0000', '01.02.04.00.00.0000', '01.02.02.00.00.0000', '01.02.00.00.00.0000', '01.00.00.00.00.0000']],
  ['PASIVA', ['02.03.00.00.00.0000', '02.04.00.00.00.0000', '02.05.01.00.00.0000', '02.05.02.00.00.0000', '02.05.03.00.00.0000', '02.05.04.00.00.0000',
    '02.05.05.00.00.0000', '02.05.06.00.00.0000', '02.05.00.00.00.0000', '02.06.01.00.00.0000', '02.06.00.00.00.0000', '02.09.00.00.00.0000', '02.10.00.00.00.0000',
    '02.11.00.00.00.0000', '02.01.00.00.00.0000', '02.02.00.00.00.0000', '02.07.00.00.00.0000', '02.08.00.00.00.0000', '02.00.00.00.00.0000',
    '03.02.00.00.00.0000', '03.01.00.00.00.0000', '03.03.00.00.00.0000', '03.06.00.00.00.0000', '03.05.00.00.00.0000', '03.04.00.00.00.0000', '03.00.00.00.00.0000']],
];
const INCOME_FIXED = [
  ['PENJUALAN', ['04.07.00.00.00.0000', '04.06.00.00.00.0000']],
  ['HARGA POKOK PENJUALAN', ['04.01.00.00.00.0000', '05.03.00.00.00.0000', '05.02.02.00.00.0000', '05.02.03.00.00.0000', '05.02.01.00.00.0001', '05.05.00.00.00.0000',
    '05.11.00.00.00.0000', '05.12.00.00.00.0000', '05.04.00.00.00.0000', '05.06.00.00.00.0000', '05.08.00.00.00.0000', '05.09.00.00.00.0000', '05.10.00.00.00.0000']],
];
const INCOME_OTHER = ['04.03.00.00.00.0000', '04.04.00.00.00.0000', '04.05.00.00.00.0000', '04.02.00.00.00.0000', '05.07.00.00.00.0000', '05.02.00.00.00.0000', '04.00.00.00.00.0000', '05.00.00.00.00.0000'];
// Laporan HPP CAP: hanya rekening pembelian & BOP (rekening persediaan bahan baku/lokal belum dikenali kode bersama).
const HPP = ['05.03.01.00.00.0000', '05.03.02.00.00.0000', '05.03.03.00.00.0000', '05.11.00.00.00.0000', '05.02.02.00.00.0000', '05.02.03.00.00.0000',
  '05.02.01.03.00.0000', '05.02.01.04.00.0000', '05.02.01.07.00.0000', '05.02.01.08.00.0000', '05.02.01.09.00.0000', '05.02.01.11.00.0000', '05.02.01.12.00.0000'];

if (!existsSync(target)) throw new Error(`Database Accounting Lite 2 tidak ditemukan: ${target}`);
const db = new DatabaseSync(target);
try {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
  if (!db.prepare("SELECT 1 FROM settings WHERE key='accounting_lite_2_adi_import_v1'").get()) throw new Error('Jalankan adi_import_v1.mjs terlebih dahulu.');
  const done = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (done && !args.force) throw new Error(`Migrasi ${MIGRATION_KEY} sudah pernah dijalankan. Tidak ada data yang diubah.`);
  const accounts = new Map(db.prepare('SELECT account_code,account_type FROM accounting_accounts').all().map(row => [row.account_code, row.account_type]));
  const rows = [], missing = [];
  const add = (kind, section, code, order) => { if (!accounts.has(code)) { missing.push(`${kind}:${code}`); return; } rows.push([kind, code, section, order]); };
  let order = 0;
  for (const [section, codes] of BALANCE) for (const code of codes) add('balance', section, code, order++);
  order = 0;
  for (const [section, codes] of INCOME_FIXED) for (const code of codes) add('income', section, code, order++);
  const admin = [...accounts.keys()].filter(code => /^05\.01\.\d\d\.00\.00\.0000$/.test(code) && code !== '05.01.00.00.00.0000').sort();
  for (const code of [...admin, '05.01.00.00.00.0000']) add('income', 'BEBAN ADMINISTRASI DAN UMUM', code, order++);
  for (const code of INCOME_OTHER) add('income', 'PENGHASILAN & BEBAN LAIN-LAIN', code, order++);
  order = 0;
  for (const code of HPP) add('hpp', 'PEMBELIAN', code, order++);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('DELETE FROM accounting_report_mappings; DELETE FROM accounting_report_special_lines;');
    const insert = db.prepare("INSERT INTO accounting_report_mappings (report_kind,account_code,section_name,sort_order,enabled,updated_by,updated_at) VALUES (?,?,?,?,1,'adi-report-settings-v1',CURRENT_TIMESTAMP)");
    for (const row of rows) insert.run(...row);
    const special = db.prepare("INSERT INTO accounting_report_special_lines (report_kind,source_kind,section_name,label,sort_order,enabled,updated_by,updated_at) VALUES (?,?,?,?,?,?,'adi-report-settings-v1',CURRENT_TIMESTAMP)");
    special.run('balance', 'period_profit', 'PASIVA', 'LABA/RUGI TAHUN BERJALAN', 999999, 1);
    special.run('income', 'hpp_report', 'HARGA POKOK PENJUALAN', 'HARGA POKOK PENJUALAN (LAPORAN HPP)', 999, 0);
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify({ applied_at: new Date().toISOString(), mappings: rows.length, missing }));
    db.exec('COMMIT');
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  console.log(JSON.stringify({ applied: true, mappings: rows.length, by_kind: rows.reduce((sum, row) => ({ ...sum, [row[0]]: (sum[row[0]] || 0) + 1 }), {}), missing }));
} finally { db.close(); }
