// Migrasi sekali jalan (tercatat): pengaturan Laporan HPP Accounting Lite 2 untuk bagan rekening ADI,
// mengikuti lembar HPP di LK PT. Adi Perkasa Indotama:
//   persediaan awal (bahan baku, bahan baku lokal, bahan lokal, barang dalam proses, barang jadi)
//   + PEMBELIAN + BIAYA BOP - persediaan akhir = HARGA POKOK PENJUALAN.
// Jalankan setelah adi_report_settings_v1.mjs:
//   node modules/accounting_lite_2/migrations/adi_hpp_settings_v1.mjs [--db=<berkas .db>] [--force]
// Menulis hanya ke database modul: settings 'accounting_hpp_layout' (dibaca accountingHpp di app.mjs; database
// tanpa pengaturan ini, termasuk Cahaya di app.db, tetap memakai perhitungan bawaan) dan pemetaan report_kind='hpp'.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATION_KEY = 'accounting_lite_2_adi_hpp_settings_v1';
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
const target = args.db || join(process.cwd(), 'data', 'accounting-lite-2', 'accounting-lite-2.db');

const LAYOUT = {
  inventory_accounts: ['01.03.00.00.00.0000', '01.03.06.00.00.0000', '01.06.00.00.00.0000', '01.05.00.00.00.0000', '01.04.00.00.00.0000'],
  group_by_section: true,
};
const MAPPINGS = [
  // 05.11 PEMBELIAN BAHAN BAKU LOKAL tidak dipetakan: di ADI hanya dipakai sebagai kliring (kredit), seperti 05.05,
  // dan LK tidak memasukkannya ke pembelian.
  ['PEMBELIAN', ['05.03.01.00.00.0000', '05.03.02.00.00.0000', '05.12.00.00.00.0000', '05.02.02.00.00.0000', '05.02.03.00.00.0000',
    '05.08.00.00.00.0000', '05.09.00.00.00.0000', '05.10.00.00.00.0000', '05.03.03.00.00.0000']],
  ['BIAYA BOP', ['05.02.01.02.00.0000', '05.02.01.03.00.0000', '05.02.01.04.00.0000', '05.02.01.05.00.0000', '05.02.01.06.00.0000', '05.02.01.07.00.0000',
    '05.02.01.08.00.0000', '05.02.01.09.00.0000', '05.02.01.10.00.0000', '05.02.01.11.00.0000', '05.02.01.12.00.0000']],
];

if (!existsSync(target)) throw new Error(`Database Accounting Lite 2 tidak ditemukan: ${target}`);
const db = new DatabaseSync(target);
try {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
  if (!db.prepare("SELECT 1 FROM settings WHERE key='accounting_lite_2_adi_report_settings_v1'").get()) throw new Error('Jalankan adi_report_settings_v1.mjs terlebih dahulu.');
  const done = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (done && !args.force) throw new Error(`Migrasi ${MIGRATION_KEY} sudah pernah dijalankan. Tidak ada data yang diubah.`);
  const accounts = new Set(db.prepare('SELECT account_code FROM accounting_accounts').all().map(row => row.account_code));
  const missing = [...LAYOUT.inventory_accounts, ...MAPPINGS.flatMap(([, codes]) => codes)].filter(code => !accounts.has(code));
  const layout = { ...LAYOUT, inventory_accounts: LAYOUT.inventory_accounts.filter(code => accounts.has(code)) };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("DELETE FROM accounting_report_mappings WHERE report_kind='hpp'").run();
    const insert = db.prepare("INSERT INTO accounting_report_mappings (report_kind,account_code,section_name,sort_order,enabled,updated_by,updated_at) VALUES ('hpp',?,?,?,1,'adi-hpp-settings-v1',CURRENT_TIMESTAMP)");
    let order = 0, count = 0;
    for (const [section, codes] of MAPPINGS) for (const code of codes) { order++; if (accounts.has(code)) { insert.run(code, section, order); count++; } }
    db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('accounting_hpp_layout',?)").run(JSON.stringify(layout));
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify({ applied_at: new Date().toISOString(), mappings: count, missing }));
    db.exec('COMMIT');
    console.log(JSON.stringify({ applied: true, inventory_accounts: layout.inventory_accounts, hpp_mappings: count, missing }));
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
} finally { db.close(); }
