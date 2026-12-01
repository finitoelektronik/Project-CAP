// Migrasi sekali jalan (tercatat): ubah format kode rekening Accounting Lite 2 (ADI)
// dari 2.2.2.2.2.4 (01.01.02.01.00.0000) menjadi 2.2.2.3.3.4 (01.01.02.001.000.0000).
// Segmen ke-4 dan ke-5 diberi satu nol di depan; segmen lain tetap. Konversi satu-satu, urutan kode tidak berubah.
//   node modules/accounting_lite_2/migrations/adi_code_format_v1.mjs [--db=<berkas .db>] [--apply]
// Tanpa --apply hanya ringkasan. Dengan --apply: salinan database dibuat lebih dulu di accounting-backups/.
// Hanya database modul yang disentuh: setiap kolom teks di tabel accounting_* yang nilainya PERSIS berupa kode
// 2.2.2.2.2.4 (rekening, induk, jurnal, pemetaan laporan, barang, dsb.), pengaturan format kode, dan daftar
// rekening persediaan di settings 'accounting_hpp_layout'. Teks bebas (keterangan, arsip, catatan migrasi) tidak diubah.
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATION_KEY = 'accounting_lite_2_adi_code_format_v1';
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
const target = args.db || join(process.cwd(), 'data', 'accounting-lite-2', 'accounting-lite-2.db');
const OLD = /^(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{4})$/;
const OLD_GLOB = '[0-9][0-9].[0-9][0-9].[0-9][0-9].[0-9][0-9].[0-9][0-9].[0-9][0-9][0-9][0-9]';
export const convertCode = value => { const match = OLD.exec(String(value ?? '')); return match ? `${match[1]}.${match[2]}.${match[3]}.0${match[4]}.0${match[5]}.${match[6]}` : value; };

if (!existsSync(target)) throw new Error(`Database Accounting Lite 2 tidak ditemukan: ${target}`);
const db = new DatabaseSync(target);
try {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
  const done = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (done) throw new Error(`Migrasi ${MIGRATION_KEY} sudah pernah dijalankan. Tidak ada data yang diubah.`);
  const format = db.prepare('SELECT segment_lengths FROM accounting_account_code_settings WHERE id=1').get()?.segment_lengths;
  if (format !== '2.2.2.2.2.4') throw new Error(`Format kode saat ini ${format}, bukan 2.2.2.2.2.4. Tidak ada data yang diubah.`);
  const codes = db.prepare('SELECT account_code FROM accounting_accounts').all().map(row => row.account_code);
  const bad = codes.filter(code => !OLD.test(code));
  if (bad.length) throw new Error(`${bad.length} rekening tidak berformat 2.2.2.2.2.4 (contoh ${bad.slice(0, 3).join(', ')}).`);
  const converted = new Set(codes.map(convertCode));
  if (converted.size !== codes.length) throw new Error('Konversi menghasilkan kode kembar.');

  // Kolom yang akan diubah: semua kolom teks accounting_* yang berisi kode utuh.
  const columns = [];
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'accounting\\_%' ESCAPE '\\'").all()) {
    for (const column of db.prepare(`PRAGMA table_info("${name}")`).all()) {
      const count = Number(db.prepare(`SELECT COUNT(*) n FROM "${name}" WHERE typeof("${column.name}")='text' AND "${column.name}" GLOB '${OLD_GLOB}'`).get().n);
      if (count) columns.push({ table: name, column: column.name, count });
    }
  }
  const examples = codes.slice(0, 1).concat(['01.01.02.01.00.0000', '05.02.01.00.00.0001', '01.03.16.01.00.0001']).filter(code => codes.includes(code)).map(code => `${code} -> ${convertCode(code)}`);
  const summary = { target, accounts: codes.length, columns, examples };
  if (!args.apply) { console.log(JSON.stringify({ dry_run: true, ...summary }, null, 1)); process.exit(0); }

  const folder = join(dirname(target), 'accounting-backups');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const backup = join(folder, `sebelum-format-kode-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  if (!existsSync(backup)) throw new Error('Salinan cadangan gagal dibuat. Tidak ada data yang diubah.');

  db.function('adi_code', { deterministic: true }, value => convertCode(value));
  const before = db.prepare('SELECT ROUND(SUM(debit),2) d, ROUND(SUM(credit),2) k, COUNT(*) n FROM accounting_journal_lines').get();
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('PRAGMA defer_foreign_keys=ON');
    const changed = {};
    for (const { table, column } of columns) changed[`${table}.${column}`] = Number(db.prepare(`UPDATE "${table}" SET "${column}"=adi_code("${column}") WHERE typeof("${column}")='text' AND "${column}" GLOB '${OLD_GLOB}'`).run().changes);
    const layout = db.prepare("SELECT value FROM settings WHERE key='accounting_hpp_layout'").get();
    if (layout) { const parsed = JSON.parse(layout.value); parsed.inventory_accounts = (parsed.inventory_accounts || []).map(convertCode); db.prepare("UPDATE settings SET value=? WHERE key='accounting_hpp_layout'").run(JSON.stringify(parsed)); changed['settings.accounting_hpp_layout'] = parsed.inventory_accounts.length; }
    db.prepare("UPDATE accounting_account_code_settings SET segment_lengths='2.2.2.3.3.4',updated_by='adi-code-format-v1',updated_at=CURRENT_TIMESTAMP WHERE id=1").run();
    const problems = db.prepare('PRAGMA foreign_key_check').all();
    if (problems.length) throw new Error(`Referensi tidak valid: ${JSON.stringify(problems.slice(0, 3))}`);
    const left = codes.length - Number(db.prepare("SELECT COUNT(*) n FROM accounting_accounts WHERE account_code GLOB '[0-9][0-9].[0-9][0-9].[0-9][0-9].[0-9][0-9][0-9].[0-9][0-9][0-9].[0-9][0-9][0-9][0-9]'").get().n);
    if (left) throw new Error(`${left} rekening belum berformat baru.`);
    const after = db.prepare('SELECT ROUND(SUM(debit),2) d, ROUND(SUM(credit),2) k, COUNT(*) n FROM accounting_journal_lines').get();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Total jurnal berubah setelah konversi.');
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify({ applied_at: new Date().toISOString(), from: '2.2.2.2.2.4', to: '2.2.2.3.3.4', backup, changed }));
    db.exec('COMMIT');
    console.log(JSON.stringify({ applied: true, backup, changed, journal_totals: after, examples }, null, 1));
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
} finally { db.close(); }
