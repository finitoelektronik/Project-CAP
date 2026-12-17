// Backend modul Accounting Lite 2: fungsi sama dengan Accounting Lite (accounting_lite), tetapi memakai
// database SQLite terpisah: data/accounting-lite-2/accounting-lite-2.db.
//
// Database modul ini:
// - Dibuat saat modul pertama kali dimuat. Struktur tabel accounting_* disalin dari database CAP (app.db),
//   lalu PENGATURAN disalin satu kali (migrasi tercatat 'accounting_lite_2_seed_v1' di tabel settings modul):
//   daftar rekening (tanpa saldo tampilan), format kode rekening, pemetaan laporan, pengaturan PIB,
//   profil invoice, profil & pengaturan laporan tahunan, kunci tahun jurnal, dan nama aplikasi.
//   Jurnal, stok, invoice, PIB, barang, supplier, dan pelanggan TIDAK disalin (kosong).
// - Setiap start, tabel/kolom/indeks accounting_* yang baru ditambahkan Accounting Lite ikut dibuat di sini
//   (hanya struktur, tanpa data) agar fungsi tetap sama.
// - app.db dilampirkan (ATTACH) sebagai cap_core hanya agar tabel inti (akun pengguna, hak akses) tetap
//   terbaca oleh kode bersama. Tabel accounting_* dan settings selalu milik database modul ini.
// Rute /api/accounting-lite-2/* dilayani app.mjs dengan kode Accounting Lite yang sama, dijalankan terhadap
// database ini (layanan accounting_lite_2.database). Rute di sini: /api/modules/accounting_lite_2/*.
//
// Cadangan  : GET  /backup/years                → daftar tahun dan jumlah data
//             GET  /backup/download?year=2026&format=sql2008&database=akuntansi
//                  → skrip T-SQL SQL Server 2008 berstruktur akuntansi.mdf (legacy.mjs)
//             GET  /backup/download?year=2026&format=sqlite → berkas SQLite tabel accounting_* (lengkap)
// Pemulihan : POST /restore/preview?year=2026   → periksa berkas tanpa mengubah data (akun master)
//             POST /restore/apply?year=2026&confirm=PULIHKAN-2026 → ganti data tahun itu (akun master)
//             Berkas diterima: SQLite cadangan ini, skrip SQL Server 2008 berstruktur akuntansi.mdf
//             (cadangan ini atau SSMS Generate Scripts), atau skrip tabel accounting_*.
//
// Pemulihan hanya menyentuh tabel accounting_*: data transaksi tahun terpilih diganti isi berkas,
// data master (rekening, barang, supplier, pemetaan laporan, dsb.) hanya ditambah bila belum ada.
// Dari format SQL Server 2008 hanya jurnal dan transaksi barang lama yang diganti; dokumen stok,
// FIFO, invoice, dan PIB CAP tidak tersentuh. Kode rekening tidak pernah dikonversi.
// Sebelum mengubah data, salinan lengkap database dibuat di data/accounting-lite-2/accounting-backups/.
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sqlName, sqlServerType, sqlValue, encodeScript, decodeScript, parseInsertScript } from './tsql.mjs';
import { buildLegacyScript, legacyToCapTables, isLegacyTables } from './legacy.mjs';

export const BACKUP_FORMAT = 'cap-accounting-backup/v1';
export const SQLITE_FORMAT = 'cap-accounting-sqlite/v1';

// Tabel master: dicadangkan utuh; saat pemulihan hanya baris yang belum ada yang ditambahkan.
export const MASTER_TABLES = [
  'accounting_account_code_settings',
  'accounting_accounts',
  'accounting_account_audit',
  'accounting_items',
  'accounting_suppliers',
  'accounting_supplier_payable_mappings',
  'accounting_report_mappings',
  'accounting_report_special_lines',
  'accounting_invoice_profiles',
  'accounting_invoice_customers',
  'accounting_pib_settings',
  'accounting_annual_account_metadata',
  'accounting_annual_report_profile',
  'accounting_import_audits',
  'accounting_journal_archives',
  'accounting_legacy_items',
  'accounting_legacy_suppliers',
];

const DOCS_OF_YEAR = "SELECT id FROM accounting_inventory_documents WHERE substr(transaction_date,1,4)=:year";
const DOC_LINES_OF_YEAR = `SELECT id FROM accounting_inventory_document_lines WHERE document_id IN (${DOCS_OF_YEAR})`;

// Tabel per tahun, urutan induk → anak. `where` menentukan baris milik tahun :year.
export const YEAR_TABLES = [
  { name: 'accounting_journal_entries', where: 'substr(transaction_date,1,4)=:year' },
  { name: 'accounting_journal_lines', where: "journal_id IN (SELECT id FROM accounting_journal_entries WHERE substr(transaction_date,1,4)=:year)" },
  { name: 'accounting_invoices', where: 'substr(transaction_date,1,4)=:year' },
  { name: 'accounting_inventory_documents', where: 'substr(transaction_date,1,4)=:year' },
  { name: 'accounting_inventory_document_lines', where: `document_id IN (${DOCS_OF_YEAR})` },
  { name: 'accounting_inventory_document_extra_lines', where: `document_id IN (${DOCS_OF_YEAR})` },
  { name: 'accounting_inventory_document_item_journals', where: `document_id IN (${DOCS_OF_YEAR})` },
  { name: 'accounting_inventory_fifo_batches', where: `receipt_line_id IN (${DOC_LINES_OF_YEAR})` },
  { name: 'accounting_inventory_fifo_allocations', where: `issue_line_id IN (${DOC_LINES_OF_YEAR})` },
  { name: 'accounting_invoice_lines', where: "invoice_id IN (SELECT id FROM accounting_invoices WHERE substr(transaction_date,1,4)=:year)" },
  { name: 'accounting_pib_transactions', where: 'substr(transaction_date,1,4)=:year' },
  { name: 'accounting_pib_lines', where: "pib_id IN (SELECT id FROM accounting_pib_transactions WHERE substr(transaction_date,1,4)=:year)" },
  { name: 'accounting_year_closings', where: 'closing_year=:yearNumber' },
  { name: 'accounting_year_close_requests', where: 'closing_year=:yearNumber' },
  { name: 'accounting_year_close_request_lines', where: 'request_id IN (SELECT id FROM accounting_year_close_requests WHERE closing_year=:yearNumber)' },
  { name: 'accounting_journal_year_locks', where: 'journal_year=:yearNumber' },
  { name: 'accounting_annual_report_year_settings', where: 'report_year=:yearNumber' },
  { name: 'accounting_legacy_inventory_transactions', where: 'substr(transaction_date,1,4)=:year' },
  { name: 'accounting_legacy_inventory_lines', where: "voucher_number IN (SELECT voucher_number FROM accounting_legacy_inventory_transactions WHERE substr(transaction_date,1,4)=:year)" },
];

const INFO_TABLE = 'cap_backup_info';
const INSERT_BATCH = 100;   // SQL Server 2008: maksimum 1000 baris per VALUES
const GO_EVERY = 1000;      // batch kecil agar SSMS 2008 tidak kehabisan memori

function validYear(value) {
  const year = String(value || '').trim();
  if (!/^\d{4}$/.test(year)) throw new Error('Tahun tidak valid. Gunakan 4 digit, misalnya 2026.');
  return year;
}

function tableExists(db, name) {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

function columnsOf(db, name) {
  return db.prepare(`PRAGMA table_info(${quote(name)})`).all();
}

function quote(name) { return '"' + String(name).replace(/"/g, '""') + '"'; }

// node:sqlite menolak parameter bernama yang tidak dipakai kueri, jadi hanya kunci yang muncul yang dikirim.
function yearParams(year, sql = ':year :yearNumber') {
  const params = {};
  if (/:year\b/.test(sql)) params.year = year;
  if (/:yearNumber\b/.test(sql)) params.yearNumber = Number(year);
  return params;
}

export function availableYears(db) {
  const rows = tableExists(db, 'accounting_journal_entries')
    ? db.prepare("SELECT substr(transaction_date,1,4) year, COUNT(*) journals FROM accounting_journal_entries WHERE transaction_date GLOB '[0-9][0-9][0-9][0-9]*' GROUP BY 1").all()
    : [];
  const docs = tableExists(db, 'accounting_inventory_documents')
    ? db.prepare("SELECT substr(transaction_date,1,4) year, COUNT(*) documents FROM accounting_inventory_documents WHERE transaction_date GLOB '[0-9][0-9][0-9][0-9]*' GROUP BY 1").all()
    : [];
  const map = new Map();
  for (const row of rows) map.set(row.year, { year: row.year, journals: Number(row.journals), documents: 0 });
  for (const row of docs) { const entry = map.get(row.year) || { year: row.year, journals: 0, documents: 0 }; entry.documents = Number(row.documents); map.set(row.year, entry); }
  return [...map.values()].sort((a, b) => b.year.localeCompare(a.year));
}

function yearRowCount(db, table, year) {
  if (!tableExists(db, table.name)) return 0;
  return Number(db.prepare(`SELECT COUNT(*) n FROM ${quote(table.name)} WHERE ${table.where}`).get(yearParams(year, table.where)).n);
}

// ---------- Cadangan ----------

export function buildBackupScript(db, yearInput, { moduleVersion = '', createdBy = '' } = {}) {
  const year = validYear(yearInput);
  const database = `CAP_Accounting_${year}`;
  const createdAt = new Date().toISOString();
  const chunks = [];
  const counts = {};
  const out = text => chunks.push(text);

  const sections = [
    ...MASTER_TABLES.filter(name => tableExists(db, name)).map(name => ({ name, kind: 'master', where: '', params: {} })),
    ...YEAR_TABLES.filter(table => tableExists(db, table.name)).map(table => ({ name: table.name, kind: 'year', where: table.where, params: yearParams(year, table.where) })),
  ];
  for (const section of sections) {
    counts[section.name] = Number(db.prepare(`SELECT COUNT(*) n FROM ${quote(section.name)}${section.where ? ` WHERE ${section.where}` : ''}`).get(section.params).n);
  }
  const journals = counts.accounting_journal_entries || 0;
  const totals = tableExists(db, 'accounting_journal_lines')
    ? db.prepare(`SELECT COALESCE(SUM(debit),0) debit, COALESCE(SUM(credit),0) credit FROM accounting_journal_lines WHERE ${YEAR_TABLES[1].where}`).get(yearParams(year, YEAR_TABLES[1].where))
    : { debit: 0, credit: 0 };

  out(`-- CAP Analytics - Cadangan database Accounting Lite tahun ${year}\r\n`);
  out(`-- Format ${BACKUP_FORMAT}; dibuat ${createdAt}${createdBy ? ` oleh ${createdBy.replace(/[\r\n]/g, ' ')}` : ''}.\r\n`);
  out(`-- Jalankan di SQL Server 2008 atau lebih baru:\r\n`);
  out(`--   SSMS : File > Open > berkas ini, lalu Execute (F5)\r\n`);
  out(`--   sqlcmd -S <server> -E -i "<berkas>.sql"\r\n`);
  out(`-- Skrip membuat database [${database}] bila belum ada dan mengganti isi tabel di dalamnya.\r\n`);
  out(`-- Untuk mendapatkan berkas .mdf/.ldf (Attach), lepaskan database ini lewat SSMS: Tasks > Detach.\r\n`);
  out(`-- Berkas ini dapat dipulihkan kembali di CAP: Accounting Lite > Pengaturan > Cadangan & Pemulihan.\r\n`);
  out(`SET NOCOUNT ON;\r\nGO\r\n`);
  out(`IF DB_ID(N'${database}') IS NULL CREATE DATABASE ${sqlName(database)};\r\nGO\r\n`);
  out(`USE ${sqlName(database)};\r\nGO\r\n`);

  const info = [
    ['format', BACKUP_FORMAT], ['module', 'accounting_lite_2'], ['module_version', moduleVersion], ['year', year],
    ['created_at', createdAt], ['created_by', createdBy], ['journal_count', String(journals)],
    ['total_debit', String(Number(totals.debit))], ['total_credit', String(Number(totals.credit))],
    ['table_counts', JSON.stringify(counts)],
  ];
  out(`IF OBJECT_ID(N'[dbo].[${INFO_TABLE}]', N'U') IS NOT NULL DROP TABLE [dbo].[${INFO_TABLE}];\r\n`);
  out(`CREATE TABLE [dbo].[${INFO_TABLE}] ([info_key] NVARCHAR(100) NOT NULL PRIMARY KEY, [info_value] NVARCHAR(MAX) NULL);\r\n`);
  out(`INSERT INTO [dbo].[${INFO_TABLE}] ([info_key],[info_value]) VALUES\r\n${info.map(([key, value]) => `(${sqlValue(key)},${sqlValue(value)})`).join(',\r\n')};\r\nGO\r\n`);

  for (const section of sections) {
    const columns = columnsOf(db, section.name);
    const keys = columns.filter(column => column.pk).sort((a, b) => a.pk - b.pk);
    const target = `[dbo].${sqlName(section.name)}`;
    out(`\r\n-- ${section.name} (${section.kind === 'master' ? 'master, seluruh baris' : `tahun ${year}`}): ${counts[section.name]} baris\r\n`);
    out(`IF OBJECT_ID(N'${target.replace(/'/g, "''")}', N'U') IS NOT NULL DROP TABLE ${target};\r\n`);
    const definitions = columns.map(column => `  ${sqlName(column.name)} ${sqlServerType(column)}${column.pk ? ' NOT NULL' : ' NULL'}`);
    if (keys.length) definitions.push(`  PRIMARY KEY (${keys.map(column => sqlName(column.name)).join(', ')})`);
    out(`CREATE TABLE ${target} (\r\n${definitions.join(',\r\n')}\r\n);\r\nGO\r\n`);
    if (!counts[section.name]) continue;
    const columnList = columns.map(column => sqlName(column.name)).join(',');
    const select = db.prepare(`SELECT ${columns.map(column => quote(column.name)).join(',')} FROM ${quote(section.name)}${section.where ? ` WHERE ${section.where}` : ''} ORDER BY ${keys.length ? keys.map(column => quote(column.name)).join(',') : 'rowid'}`);
    let batch = [], written = 0;
    const flush = () => {
      if (!batch.length) return;
      out(`INSERT INTO ${target} (${columnList}) VALUES\r\n${batch.join(',\r\n')};\r\n`);
      written += batch.length;
      batch = [];
      if (written % GO_EVERY === 0) out('GO\r\n');
    };
    for (const row of select.iterate(section.params)) {
      batch.push('(' + columns.map(column => sqlValue(row[column.name])).join(',') + ')');
      if (batch.length >= INSERT_BATCH) flush();
    }
    flush();
    if (written % GO_EVERY !== 0) out('GO\r\n');
  }
  out(`\r\n-- Selesai. ${journals} jurnal, total debit ${Number(totals.debit)}, total kredit ${Number(totals.credit)}.\r\n`);
  out(`SELECT [info_key],[info_value] FROM [dbo].[${INFO_TABLE}];\r\nGO\r\n`);
  return { year, database, filename: `CAP-Accounting-${year}.sql`, buffer: encodeScript(chunks.join('')), counts, journals, totals: { debit: Number(totals.debit), credit: Number(totals.credit) } };
}

// ---------- Cadangan SQLite (aplikasi CAP) ----------

// Berkas SQLite berisi tabel accounting_* dengan struktur sama seperti server: master seluruh baris,
// tabel tahunan hanya baris tahun terpilih. Dapat dipulihkan kembali tanpa kehilangan data CAP.
export function buildSqliteBackup(db, yearInput, { moduleVersion = '', createdBy = '', tempDir }) {
  const year = validYear(yearInput);
  if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });
  const file = join(tempDir, `cadangan-${year}-${process.pid}-${Date.now()}.db`);
  const output = new DatabaseSync(file);
  try {
    output.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA foreign_keys=OFF;');
    const sections = [
      ...MASTER_TABLES.filter(name => tableExists(db, name)).map(name => ({ name, where: '' })),
      ...YEAR_TABLES.filter(table => tableExists(db, table.name)).map(table => ({ name: table.name, where: table.where })),
    ];
    const counts = {};
    output.exec('BEGIN');
    for (const section of sections) {
      const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name=?").get(section.name).sql;
      output.exec(sql);
      const columns = columnsOf(db, section.name).map(column => column.name);
      const insert = output.prepare(`INSERT INTO ${quote(section.name)} (${columns.map(quote).join(',')}) VALUES (${columns.map(() => '?').join(',')})`);
      let count = 0;
      for (const row of db.prepare(`SELECT ${columns.map(quote).join(',')} FROM ${quote(section.name)}${section.where ? ` WHERE ${section.where}` : ''}`).iterate(yearParams(year, section.where))) {
        insert.run(...columns.map(column => row[column]));
        count++;
      }
      counts[section.name] = count;
    }
    for (const index of db.prepare("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL AND tbl_name IN (" + sections.map(() => '?').join(',') + ')').all(...sections.map(section => section.name))) output.exec(index.sql);
    const totals = db.prepare(`SELECT COALESCE(SUM(debit),0) debit, COALESCE(SUM(credit),0) credit FROM accounting_journal_lines WHERE ${YEAR_TABLES[1].where}`).get(yearParams(year, YEAR_TABLES[1].where));
    output.exec(`CREATE TABLE ${INFO_TABLE} (info_key TEXT PRIMARY KEY, info_value TEXT)`);
    const info = output.prepare(`INSERT INTO ${INFO_TABLE} (info_key,info_value) VALUES (?,?)`);
    for (const [key, value] of [['format', SQLITE_FORMAT], ['module', 'accounting_lite_2'], ['module_version', moduleVersion], ['year', year], ['created_at', new Date().toISOString()], ['created_by', createdBy], ['journal_count', String(counts.accounting_journal_entries || 0)], ['total_debit', String(Number(totals.debit))], ['total_credit', String(Number(totals.credit))], ['table_counts', JSON.stringify(counts)]]) info.run(key, String(value));
    output.exec('COMMIT');
    output.close();
    return { year, filename: `CAP-Accounting-${year}.sqlite`, buffer: readFileSync(file), journals: counts.accounting_journal_entries || 0, totals: { debit: Number(totals.debit), credit: Number(totals.credit) } };
  } finally {
    try { output.close(); } catch {}
    try { rmSync(file, { force: true }); } catch {}
  }
}

function isSqliteFile(buffer) {
  return buffer.length >= 16 && buffer.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000';
}

// Membaca tabel accounting_* dan cap_backup_info dari berkas SQLite cadangan ke bentuk yang sama dengan hasil parse skrip.
function readSqliteTables(buffer, tempDir) {
  if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });
  const file = join(tempDir, `pemulihan-${process.pid}-${Date.now()}.db`);
  writeFileSync(file, buffer);
  let source;
  try {
    source = new DatabaseSync(file, { readOnly: true });
    const integrity = source.prepare('PRAGMA quick_check').get();
    if (Object.values(integrity || {})[0] !== 'ok') throw new Error('Berkas SQLite rusak (quick_check gagal).');
    const tables = new Map();
    const names = source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'accounting\\_%' ESCAPE '\\' OR name=?)").all(INFO_TABLE).map(row => row.name);
    for (const name of names) {
      const columns = source.prepare(`PRAGMA table_info(${quote(name)})`).all().map(column => column.name);
      const rows = source.prepare(`SELECT * FROM ${quote(name)}`).all().map(row => { const record = {}; for (const column of columns) record[column.toLowerCase()] = row[column]; return record; });
      tables.set(name.toLowerCase(), { name, columns: columns.map(column => column.toLowerCase()), rows });
    }
    return tables;
  } catch (error) {
    if (/file is not a database|malformed/i.test(error.message)) throw new Error('Berkas bukan database SQLite yang valid.');
    throw error;
  } finally {
    try { source?.close(); } catch {}
    try { rmSync(file, { force: true }); } catch {}
  }
}

// ---------- Pemulihan ----------

function readInfo(tables) {
  const entry = tables.get(INFO_TABLE);
  const info = {};
  if (!entry) return info;
  for (const row of entry.rows) if (row.info_key !== undefined && row.info_key !== null) info[String(row.info_key)] = row.info_value === null ? null : String(row.info_value);
  return info;
}

const yearWhere = name => YEAR_TABLES.find(table => table.name === name).where;

// Memeriksa berkas (SQLite, skrip SQL Server 2008 berstruktur akuntansi.mdf, atau skrip tabel accounting_*)
// dan menyiapkan rencana pemulihan; tidak mengubah database.
export function planRestore(db, buffer, yearInput, { tempDir } = {}) {
  const year = validYear(yearInput);
  if (!buffer || !buffer.length) throw new Error('Berkas pemulihan kosong.');
  const warnings = [];
  let tables, sourceFormat, replaceTables = YEAR_TABLES.map(table => table.name);
  if (isSqliteFile(buffer)) {
    tables = readSqliteTables(buffer, tempDir || join(process.cwd(), 'data', 'accounting-backups', 'tmp'));
    sourceFormat = 'sqlite';
  } else {
    const parsed = parseInsertScript(decodeScript(buffer));
    if (!parsed.statements) throw new Error('Berkas tidak berisi data. Gunakan cadangan SQLite (.sqlite) atau skrip SQL Server berisi INSERT (cadangan ini atau SSMS Generate Scripts dengan data).');
    tables = parsed.tables;
    sourceFormat = 'sql';
    const needed = new Set([...MASTER_TABLES, ...YEAR_TABLES.map(table => table.name), 'transaksi', 'detailtransaksi', 'rekening', 'barang', 'supplier', 'transaksibarang', 'detailtransaksibarang']);
    const blocking = parsed.skipped.filter(item => needed.has(item.table));
    if (blocking.length) throw new Error(`INSERT ke ${blocking[0].table} pada baris ${blocking[0].line} tidak dapat dibaca: ${blocking[0].error}`);
    const ignoredInserts = [...new Set(parsed.skipped.map(item => item.table || '?'))].filter(name => name !== 'pengguna');
    if (ignoredInserts.length) warnings.push(`INSERT tanpa nilai tetap ke ${ignoredInserts.join(', ')} dilewati (tidak dibutuhkan untuk pemulihan).`);
  }
  const info = readInfo(tables);
  if (info.year && info.year !== year) throw new Error(`Berkas ini adalah cadangan tahun ${info.year}, bukan ${year}.`);

  let legacy = false;
  if (sourceFormat === 'sql' && isLegacyTables(tables)) {
    legacy = true;
    const converted = legacyToCapTables(db, tables, year, { yearWhere });
    warnings.push(...converted.warnings);
    tables = converted.tables;
    replaceTables = converted.replaceTables;
    sourceFormat = 'sql2008_akuntansi';
    if (!info.format) warnings.push('Berkas berstruktur database akuntansi tanpa catatan cadangan CAP (misalnya hasil SSMS). Tahun diambil dari pilihan Anda dan setiap Transaksi diperiksa tanggalnya.');
  } else if (!info.format) {
    warnings.push('Berkas tidak memuat catatan cadangan CAP (cap_backup_info). Tahun diambil dari pilihan Anda dan setiap jurnal diperiksa tanggalnya.');
  }
  if (!legacy) {
    const known = new Set([...MASTER_TABLES, ...YEAR_TABLES.map(table => table.name), INFO_TABLE]);
    const ignored = [...tables.keys()].filter(name => !known.has(name));
    if (ignored.length) warnings.push(`Tabel berikut diabaikan karena bukan milik Accounting Lite: ${ignored.slice(0, 10).join(', ')}${ignored.length > 10 ? ', …' : ''}.`);
  }

  const prepared = [];
  const plan = (name, kind) => {
    const entry = tables.get(name);
    if (!tableExists(db, name)) { if (entry?.rows.length) warnings.push(`Tabel ${name} belum ada di server ini; ${entry.rows.length} baris dilewati.`); return; }
    const columns = columnsOf(db, name).map(column => column.name);
    const lowerToReal = new Map(columns.map(column => [column.toLowerCase(), column]));
    const entryColumns = entry ? entry.columns.map(column => String(column).toLowerCase()) : [];
    const used = entryColumns.filter(column => lowerToReal.has(column));
    const unknown = entryColumns.filter(column => !lowerToReal.has(column));
    if (unknown.length) warnings.push(`Kolom ${unknown.join(', ')} di ${name} tidak dikenal dan diabaikan.`);
    if (entry && entry.rows.length && !used.length) throw new Error(`Tabel ${name} di berkas tidak memiliki kolom yang cocok.`);
    const rows = entry ? entry.rows.map(row => { const record = {}; for (const [key, value] of Object.entries(row)) record[key.toLowerCase()] = value; return record; }) : [];
    prepared.push({ name, kind, columns: used.map(column => lowerToReal.get(column)), sourceColumns: used, rows, present: Boolean(entry) });
  };
  for (const name of MASTER_TABLES) plan(name, 'master');
  for (const table of YEAR_TABLES) if (replaceTables.includes(table.name)) plan(table.name, 'year');

  const journalPlan = prepared.find(item => item.name === 'accounting_journal_entries');
  if (!journalPlan || !journalPlan.present) throw new Error('Berkas tidak memuat data jurnal (accounting_journal_entries atau Transaksi), jadi tidak dapat dipakai untuk memulihkan data tahunan.');
  const wrongYear = journalPlan.rows.filter(row => String(row.transaction_date || '').slice(0, 4) !== year);
  if (wrongYear.length) throw new Error(`${wrongYear.length} jurnal di berkas bukan tahun ${year} (contoh: ${wrongYear[0].voucher_number || wrongYear[0].id} tanggal ${wrongYear[0].transaction_date}).`);
  if (!legacy) {
    const missingYearTables = YEAR_TABLES.filter(table => tableExists(db, table.name) && !tables.has(table.name) && yearRowCount(db, table, year) > 0).map(table => table.name);
    if (missingYearTables.length) warnings.push(`Berkas tidak memuat tabel ${missingYearTables.join(', ')}; data tahun ${year} di tabel tersebut akan dikosongkan.`);
  }
  const accountCodes = new Set(db.prepare('SELECT account_code FROM accounting_accounts').all().map(row => row.account_code));
  for (const row of prepared.find(item => item.name === 'accounting_accounts')?.rows || []) accountCodes.add(String(row.account_code));
  const unknownCodes = [...new Set((prepared.find(item => item.name === 'accounting_journal_lines')?.rows || []).map(row => String(row.account_code)).filter(code => !accountCodes.has(code)))];
  if (unknownCodes.length) throw new Error(`${unknownCodes.length} kode rekening di detail jurnal tidak ada di master maupun berkas (contoh: ${unknownCodes.slice(0, 3).join(', ')}).`);

  const accountPlan = prepared.find(item => item.name === 'accounting_accounts');
  const existingCodes = new Set(db.prepare('SELECT account_code FROM accounting_accounts').all().map(row => row.account_code));
  const newAccounts = (accountPlan?.rows || []).map(row => String(row.account_code)).filter(code => !existingCodes.has(code));
  if (newAccounts.length) warnings.push(`${newAccounts.length} rekening di berkas belum ada di CAP dan akan ditambahkan apa adanya (contoh: ${newAccounts.slice(0, 3).join(', ')}). Kode rekening tidak dikonversi; pastikan formatnya sesuai sebelum memulihkan.`);
  const linesPlan = prepared.find(item => item.name === 'accounting_journal_lines');
  const fileTotals = (linesPlan?.rows || []).reduce((sum, row) => ({ debit: sum.debit + Number(row.debit || 0), credit: sum.credit + Number(row.credit || 0) }), { debit: 0, credit: 0 });
  if (info.total_debit && Math.abs(Number(info.total_debit) - fileTotals.debit) > 0.01) warnings.push(`Total debit berkas (${fileTotals.debit}) berbeda dengan catatan cadangan (${info.total_debit}); berkas mungkin sudah diubah.`);

  const summary = prepared.map(item => ({
    table: item.name,
    kind: item.kind,
    file_rows: item.rows.length,
    current_rows: item.kind === 'year' ? yearRowCount(db, YEAR_TABLES.find(table => table.name === item.name), year) : Number(db.prepare(`SELECT COUNT(*) n FROM ${quote(item.name)}`).get().n),
  }));
  const locked = tableExists(db, 'accounting_journal_year_locks') && Boolean(db.prepare('SELECT 1 FROM accounting_journal_year_locks WHERE journal_year=?').get(Number(year)));
  const closed = tableExists(db, 'accounting_year_closings') && Boolean(db.prepare('SELECT 1 FROM accounting_year_closings WHERE closing_year=?').get(Number(year)));
  if (locked) warnings.push(`Jurnal tahun ${year} sedang dikunci; pemulihan tetap mengganti datanya.`);
  if (closed) warnings.push(`Tahun ${year} sudah Tutup Buku; periksa kembali saldo awal tahun berikutnya setelah pemulihan.`);
  return {
    year, info, warnings, prepared, summary, source_format: sourceFormat, replace_tables: replaceTables,
    file_totals: { debit: Math.round(fileTotals.debit * 100) / 100, credit: Math.round(fileTotals.credit * 100) / 100 },
    file_journals: journalPlan.rows.length,
  };
}

function snapshotDatabase(db, dataDir, year, username) {
  const folder = join(dataDir, 'accounting-backups');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = join(folder, `sebelum-pemulihan-${year}-${stamp}-${String(username || 'user').replace(/[^A-Za-z0-9_-]/g, '')}.db`);
  db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

function foreignKeyProblems(db) {
  const problems = [];
  for (const name of [...MASTER_TABLES, ...YEAR_TABLES.map(table => table.name)]) {
    if (!tableExists(db, name)) continue;
    for (const row of db.prepare(`PRAGMA foreign_key_check(${quote(name)})`).all()) problems.push(`${row.table} baris ${row.rowid} → ${row.parent}`);
  }
  return problems;
}

export function applyRestore(db, buffer, yearInput, { user, dataDir, tempDir }) {
  const plan = planRestore(db, buffer, yearInput, { tempDir });
  const { year } = plan;
  const replace = YEAR_TABLES.filter(table => plan.replace_tables.includes(table.name));
  const snapshot = snapshotDatabase(db, dataDir, year, user?.username);
  const before = new Set(foreignKeyProblems(db));
  const result = { year, source_format: plan.source_format, snapshot, deleted: {}, inserted: {}, master_added: {}, warnings: plan.warnings };
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('PRAGMA defer_foreign_keys=ON');
    // 1. Hapus data tahun terpilih (hanya tabel yang dipulihkan), anak lebih dulu.
    for (const table of [...replace].reverse()) {
      if (!tableExists(db, table.name)) continue;
      result.deleted[table.name] = Number(db.prepare(`DELETE FROM ${quote(table.name)} WHERE ${table.where}`).run(yearParams(year, table.where)).changes);
    }
    // 2. Master: tambah yang belum ada. 3. Tahunan: masukkan seluruh baris berkas.
    for (const item of plan.prepared) {
      if (!item.rows.length || !item.columns.length) continue;
      const verb = item.kind === 'master' ? 'INSERT OR IGNORE' : 'INSERT';
      const statement = db.prepare(`${verb} INTO ${quote(item.name)} (${item.columns.map(quote).join(',')}) VALUES (${item.columns.map(() => '?').join(',')})`);
      let changed = 0;
      for (const row of item.rows) {
        try {
          changed += Number(statement.run(...item.sourceColumns.map(column => { const value = row[column]; return value === undefined ? null : value instanceof Uint8Array ? Buffer.from(value) : value; })).changes);
        } catch (error) {
          const id = row.id ?? row.voucher_number ?? row.account_code ?? row.item_code ?? '';
          throw new Error(`Gagal memasukkan ${item.name}${id !== '' ? ` (${id})` : ''}: ${error.message}${/UNIQUE/i.test(error.message) ? ' — ID ini sudah dipakai data tahun lain.' : ''}`);
        }
      }
      if (item.kind === 'master') result.master_added[item.name] = changed;
      else result.inserted[item.name] = changed;
    }
    // 4. Semua baris tahunan dari berkas harus benar-benar milik tahun terpilih.
    for (const table of replace) {
      if (!tableExists(db, table.name)) continue;
      const owned = yearRowCount(db, table, year);
      if (owned !== (result.inserted[table.name] || 0)) throw new Error(`${table.name}: ${(result.inserted[table.name] || 0) - owned} baris di berkas tidak terkait dengan tahun ${year}.`);
    }
    // 5. Sisa stok FIFO dihitung ulang dari alokasi (sisa = awal − teralokasi).
    if (tableExists(db, 'accounting_inventory_fifo_batches') && tableExists(db, 'accounting_inventory_fifo_allocations')) {
      result.fifo_recalculated = Number(db.prepare(`UPDATE accounting_inventory_fifo_batches SET remaining_quantity=original_quantity-COALESCE((SELECT SUM(quantity) FROM accounting_inventory_fifo_allocations a WHERE a.batch_id=accounting_inventory_fifo_batches.id),0) WHERE ABS(remaining_quantity-(original_quantity-COALESCE((SELECT SUM(quantity) FROM accounting_inventory_fifo_allocations a WHERE a.batch_id=accounting_inventory_fifo_batches.id),0)))>1e-9`).run().changes);
    }
    const added = foreignKeyProblems(db).filter(problem => !before.has(problem));
    if (added.length) throw new Error(`Pemulihan dibatalkan: ${added.length} referensi tidak ditemukan, misalnya ${added.slice(0, 3).join('; ')}. Data lain di server merujuk ke baris yang tidak ada di berkas.`);
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    error.message = `${error.message} Tidak ada data yang diubah.`;
    throw error;
  }
  const lines = db.prepare(`SELECT COALESCE(SUM(debit),0) debit, COALESCE(SUM(credit),0) credit FROM accounting_journal_lines WHERE ${YEAR_TABLES[1].where}`).get(yearParams(year, YEAR_TABLES[1].where));
  result.totals = { debit: Number(lines.debit), credit: Number(lines.credit) };
  return result;
}

// ---------- Database modul ----------

const MODULE_FOLDER = 'accounting-lite-2';
const DATABASE_FILE = 'accounting-lite-2.db';
const CORE_SCHEMA = 'cap_core';
const SEED_KEY = 'accounting_lite_2_seed_v1';
const ACCOUNTING_NAME = /^accounting_[a-z0-9_]+$/i;

// Pengaturan Accounting Lite yang disalin SEKALI saat database modul dibuat (urutan induk → anak).
// Tabel accounting_* lain (jurnal, stok, FIFO, invoice, PIB, barang, supplier, pelanggan, audit, arsip) tetap kosong.
const SEED_TABLES = [
  'accounting_account_code_settings',
  'accounting_accounts',
  'accounting_report_mappings',
  'accounting_report_special_lines',
  'accounting_pib_settings',
  'accounting_invoice_profiles',
  'accounting_annual_report_profile',
  'accounting_annual_report_year_settings',
  'accounting_annual_account_metadata',
  'accounting_journal_year_locks',
  'accounting_runtime_repairs',
];
// Kolom yang dikosongkan saat penyalinan: saldo tampilan rekening adalah data, bukan pengaturan.
const SEED_OVERRIDES = { accounting_accounts: { display_opening_amount: '0', display_opening_side: "''" } };
const SEED_SETTINGS = ['accounting_module_name'];

const sqlString = value => "'" + String(value).replace(/'/g, "''") + "'";

function schemaObjects(db, schema, type) {
  return db.prepare(`SELECT name, tbl_name, sql FROM ${schema}.sqlite_master WHERE type=? AND sql IS NOT NULL AND tbl_name LIKE 'accounting\\_%' ESCAPE '\\' ORDER BY name`).all(type)
    .filter(item => ACCOUNTING_NAME.test(item.tbl_name));
}

function tableIn(db, schema, name) {
  return Boolean(db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type='table' AND name=?`).get(name));
}

// CREATE TABLE/INDEX/TRIGGER dari app.db dijalankan tepat di database modul (schema main).
function inMain(sql, kind) {
  const pattern = new RegExp(`^(\\s*CREATE\\s+(?:UNIQUE\\s+)?${kind}\\s+(?:IF\\s+NOT\\s+EXISTS\\s+)?)`, 'i');
  if (!pattern.test(sql)) throw new Error(`Definisi ${kind} tidak dikenali: ${String(sql).slice(0, 80)}`);
  return sql.replace(pattern, '$1main.');
}

// Menyamakan struktur accounting_* dengan Accounting Lite di app.db: tabel, kolom, indeks, dan trigger yang
// belum ada dibuat. Tidak pernah menghapus, mengubah, atau menyalin baris data.
function syncStructure(db, log) {
  const existing = type => new Set(db.prepare('SELECT name FROM main.sqlite_master WHERE type=?').all(type).map(row => row.name));
  const tables = existing('table');
  const created = [];
  for (const table of schemaObjects(db, CORE_SCHEMA, 'table')) {
    if (!tables.has(table.name)) { db.exec(inMain(table.sql, 'TABLE')); created.push(table.name); continue; }
    const have = new Set(db.prepare(`PRAGMA main.table_info(${quote(table.name)})`).all().map(column => column.name.toLowerCase()));
    for (const column of db.prepare(`PRAGMA ${CORE_SCHEMA}.table_info(${quote(table.name)})`).all()) {
      if (have.has(column.name.toLowerCase())) continue;
      const definition = [quote(column.name), column.type || ''];
      if (column.dflt_value !== null) definition.push('DEFAULT', column.dflt_value);
      if (column.notnull && column.dflt_value !== null) definition.push('NOT NULL');
      try { db.exec(`ALTER TABLE main.${quote(table.name)} ADD COLUMN ${definition.join(' ')}`); created.push(`${table.name}.${column.name}`); }
      catch (error) { log(`kolom ${table.name}.${column.name} tidak dapat ditambahkan: ${error.message}`); }
    }
  }
  for (const [type, kind] of [['index', 'INDEX'], ['trigger', 'TRIGGER']]) {
    const names = existing(type);
    for (const item of schemaObjects(db, CORE_SCHEMA, type)) {
      if (names.has(item.name)) continue;
      try { db.exec(inMain(item.sql, kind)); created.push(item.name); }
      catch (error) { log(`${type} ${item.name} tidak dapat dibuat: ${error.message}`); }
    }
  }
  return created;
}

// Migrasi sekali jalan yang tercatat: salin pengaturan dari Accounting Lite. Tabel yang sudah berisi tidak ditimpa.
function seedSettingsOnce(db) {
  if (db.prepare('SELECT 1 FROM main.settings WHERE key=?').get(SEED_KEY)) return null;
  const copied = {};
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('PRAGMA defer_foreign_keys=ON');
    for (const name of SEED_TABLES) {
      if (!tableIn(db, 'main', name) || !tableIn(db, CORE_SCHEMA, name)) continue;
      if (Number(db.prepare(`SELECT COUNT(*) n FROM main.${quote(name)}`).get().n)) continue;
      const target = new Set(db.prepare(`PRAGMA main.table_info(${quote(name)})`).all().map(column => column.name));
      const columns = db.prepare(`PRAGMA ${CORE_SCHEMA}.table_info(${quote(name)})`).all().map(column => column.name).filter(column => target.has(column));
      if (!columns.length) continue;
      const overrides = SEED_OVERRIDES[name] || {};
      const values = columns.map(column => (column in overrides ? overrides[column] : quote(column)));
      copied[name] = Number(db.prepare(`INSERT INTO main.${quote(name)} (${columns.map(quote).join(',')}) SELECT ${values.join(',')} FROM ${CORE_SCHEMA}.${quote(name)}`).run().changes);
    }
    const setting = db.prepare(`INSERT OR IGNORE INTO main.settings (key,value) SELECT key,value FROM ${CORE_SCHEMA}.settings WHERE key=?`);
    for (const key of SEED_SETTINGS) if (tableIn(db, CORE_SCHEMA, 'settings')) setting.run(key);
    db.prepare('INSERT INTO main.settings (key,value) VALUES (?,?)').run(SEED_KEY, JSON.stringify({ applied_at: new Date().toISOString(), copied }));
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
  return copied;
}

export function openModuleDatabase({ DATA, log = () => {} }) {
  const folder = join(DATA, MODULE_FOLDER);
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, DATABASE_FILE));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec(`ATTACH DATABASE ${sqlString(join(DATA, 'app.db'))} AS ${CORE_SCHEMA}`);
    db.exec('CREATE TABLE IF NOT EXISTS main.settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
    const created = syncStructure(db, log);
    if (created.length) log(`struktur database disamakan dengan Accounting Lite: ${created.length} objek baru`);
    const copied = seedSettingsOnce(db);
    if (copied) log(`pengaturan Accounting Lite disalin: ${Object.entries(copied).map(([name, count]) => `${name}=${count}`).join(', ') || 'tidak ada'}`);
    return { db, folder };
  } catch (error) {
    try { db.close(); } catch {}
    throw error;
  }
}

// ---------- Pulihkan database lengkap ----------
//
// Mengganti SELURUH database modul (rekening, jurnal, pemetaan laporan, pengaturan) dengan berkas database
// Accounting Lite 2 lain, misalnya hasil konversi di komputer lain. Berbeda dengan pemulihan per tahun yang
// hanya menambah data master yang belum ada. app.db tidak disentuh: berkas yang memuat tabel inti ditolak.
// Database lama disalin utuh ke accounting-backups/ sebelum diganti.
export const FULL_RESTORE_CONFIRM = 'GANTI-DATABASE';
const REQUIRED_TABLES = ['accounting_accounts', 'accounting_journal_entries', 'accounting_journal_lines', 'settings'];
const CORE_TABLES = ['app_users', 'app_sessions', 'uploads', 'order_lines'];

export function summarizeModuleDatabase(db, schema = 'main') {
  const has = name => Boolean(db.prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type='table' AND name=?`).get(name));
  const one = (sql, fallback = null) => { try { return db.prepare(sql).get(); } catch { return fallback; } };
  return {
    accounts: has('accounting_accounts') ? Number(db.prepare(`SELECT COUNT(*) n FROM ${schema}.accounting_accounts`).get().n) : 0,
    journals_per_year: has('accounting_journal_entries') ? Object.fromEntries(db.prepare(`SELECT substr(transaction_date,1,4) y, COUNT(*) n FROM ${schema}.accounting_journal_entries WHERE transaction_date GLOB '[0-9][0-9][0-9][0-9]*' GROUP BY 1 ORDER BY 1`).all().map(row => [row.y, Number(row.n)])) : {},
    journal_lines: has('accounting_journal_lines') ? Number(db.prepare(`SELECT COUNT(*) n FROM ${schema}.accounting_journal_lines`).get().n) : 0,
    app_name: has('settings') ? (one(`SELECT value FROM ${schema}.settings WHERE key='accounting_module_name'`)?.value || '') : '',
    code_format: has('accounting_account_code_settings') ? (one(`SELECT segment_lengths FROM ${schema}.accounting_account_code_settings WHERE id=1`)?.segment_lengths || '') : '',
    migrations: has('settings') ? db.prepare(`SELECT key FROM ${schema}.settings WHERE key LIKE 'accounting_lite_2_%' ORDER BY key`).all().map(row => row.key) : [],
  };
}

// Menyimpan berkas unggahan ke folder sementara dan memeriksanya; mengembalikan path berkas sementara.
function stageUploadedDatabase(buffer, tempDir) {
  if (!buffer || !buffer.length) throw new Error('Berkas database kosong.');
  if (!isSqliteFile(buffer)) throw new Error('Berkas bukan database SQLite. Pilih berkas accounting-lite-2.db.');
  if (!existsSync(tempDir)) mkdirSync(tempDir, { recursive: true });
  const file = join(tempDir, `pulih-lengkap-${process.pid}-${Date.now()}.db`);
  writeFileSync(file, buffer);
  let source;
  try {
    source = new DatabaseSync(file, { readOnly: true });
    if (Object.values(source.prepare('PRAGMA quick_check').get() || {})[0] !== 'ok') throw new Error('Berkas database rusak (quick_check gagal).');
    const tables = new Set(source.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    const core = CORE_TABLES.filter(name => tables.has(name));
    if (core.length) throw new Error(`Berkas ini berisi tabel inti CAP (${core.join(', ')}), jadi bukan database Accounting Lite 2. Database utama tidak boleh dipakai di sini.`);
    const missing = REQUIRED_TABLES.filter(name => !tables.has(name));
    if (missing.length) throw new Error(`Berkas bukan database Accounting Lite 2: tabel ${missing.join(', ')} tidak ada.`);
    return { file, summary: summarizeModuleDatabase(source) };
  } catch (error) {
    try { source?.close(); } catch {}
    try { rmSync(file, { force: true }); } catch {}
    if (/file is not a database|malformed/i.test(error.message)) throw new Error('Berkas bukan database SQLite yang valid.');
    throw error;
  } finally {
    try { source?.close(); } catch {}
  }
}

export function planFullRestore(db, buffer, { tempDir }) {
  const staged = stageUploadedDatabase(buffer, tempDir);
  try { rmSync(staged.file, { force: true }); } catch {}
  const current = summarizeModuleDatabase(db), file = staged.summary, warnings = [];
  if (!file.accounts) warnings.push('Berkas tidak memiliki rekening.');
  if (!Object.keys(file.journals_per_year).length) warnings.push('Berkas tidak memiliki jurnal.');
  if (current.journal_lines) warnings.push(`Seluruh data Accounting Lite 2 di server (${current.accounts} rekening, ${current.journal_lines} baris jurnal) akan diganti isi berkas. Salinan database lama dibuat otomatis.`);
  return { current, file, warnings, confirm_text: FULL_RESTORE_CONFIRM };
}

function moveIfExists(from, to) { if (existsSync(from)) renameSync(from, to); }

// Mengganti berkas database modul. `state` = { db, folder } yang sedang dipakai; mengembalikan state baru.
export function applyFullRestore(state, buffer, { ctx, user, tempDir, extraSettings = {} }) {
  const staged = stageUploadedDatabase(buffer, tempDir);
  const folder = state.folder, target = join(folder, DATABASE_FILE), backups = join(folder, 'accounting-backups');
  if (!existsSync(backups)) mkdirSync(backups, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-'), who = String(user?.username || 'user').replace(/[^A-Za-z0-9_-]/g, '');
  const snapshot = join(backups, `sebelum-pulih-lengkap-${stamp}-${who}.db`);
  const incoming = join(folder, `${DATABASE_FILE}.incoming`);
  try {
    // 1. Salinan utuh database lama (konsisten, tanpa -wal).
    state.db.exec(`VACUUM INTO ${sqlString(snapshot)}`);
    if (!existsSync(snapshot)) throw new Error('Salinan database lama gagal dibuat.');
    // 2. Berkas baru ditulis ulang sebagai satu berkas mandiri; penanda seed dipastikan ada agar pengaturan
    //    Accounting Lite tidak disalin lagi ke tabel yang kosong saat modul dibuka.
    rmSync(incoming, { force: true });
    const source = new DatabaseSync(staged.file);
    try {
      source.exec('PRAGMA journal_mode=DELETE');
      source.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
      source.prepare('INSERT OR IGNORE INTO settings (key,value) VALUES (?,?)').run(SEED_KEY, JSON.stringify({ applied_at: new Date().toISOString(), note: 'pulih-lengkap' }));
      source.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run('accounting_lite_2_full_restore_last', JSON.stringify({ restored_at: new Date().toISOString(), by: user?.username || '', snapshot }));
      for (const [key, value] of Object.entries(extraSettings)) source.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(key, String(value));
      source.exec(`VACUUM INTO ${sqlString(incoming)}`);
    } finally { source.close(); }
  } finally {
    try { rmSync(staged.file, { force: true }); } catch {}
  }
  // 3. Tukar berkas: tutup database lama, pindahkan ke accounting-backups/, pasang berkas baru, buka ulang.
  const replaced = join(backups, `diganti-${stamp}.db`);
  state.db.close();
  try {
    moveIfExists(target, replaced);
    moveIfExists(`${target}-wal`, `${replaced}-wal`);
    moveIfExists(`${target}-shm`, `${replaced}-shm`);
    renameSync(incoming, target);
    const next = openModuleDatabase(ctx);
    return { state: next, snapshot, summary: summarizeModuleDatabase(next.db) };
  } catch (error) {
    // Kembalikan berkas lama bila berkas baru tidak dapat dipasang/dibuka.
    try { if (existsSync(target)) rmSync(target, { force: true }); } catch {}
    try { moveIfExists(replaced, target); moveIfExists(`${replaced}-wal`, `${target}-wal`); moveIfExists(`${replaced}-shm`, `${target}-shm`); } catch {}
    const previous = openModuleDatabase(ctx);
    error.restoredState = previous;
    error.message = `${error.message} Database lama dipakai kembali; tidak ada data yang berubah.`;
    throw error;
  }
}

// ---------- Pindah data ADI lewat paket (sekali jalan, tercatat) ----------
//
// Paket khusus "PINDAH-DATA-ADI" membawa berkas database di transfer/ (pengecualian atas izin pemilik aplikasi;
// paket update biasa tidak pernah membawa database). Setiap paket pindah data punya kunci dan nama berkas sendiri
// (TRANSFERS, terbaru lebih dulu). Saat modul dimuat, hanya berkas TERBARU yang ada yang dipasang, SEKALI, dengan
// cara yang sama seperti "Pulihkan database lengkap" (database lama disalin ke accounting-backups/), lalu dicatat
// di data/accounting-lite-2/<kunci>.done dan di settings database baru. Semua berkas bawaan (termasuk yang lebih
// lama dan tidak dipasang) lalu dihapus dari folder modul. Kunci yang sudah tercatat tidak dipasang ulang, tetapi
// kunci baru tetap dipasang walaupun paket lama sudah pernah dipasang.
const TRANSFERS = [
  { key: 'accounting_lite_2_adi_transfer_v2', file: 'adi-accounting-lite-2-v2.db', label: 'PINDAH-DATA-ADI 1.0.6 (jurnal 2026 per 17-12-2026)' },
  { key: 'accounting_lite_2_adi_transfer_v1', file: 'adi-accounting-lite-2.db', label: 'PINDAH-DATA-ADI 1.0.5' },
];
const TRANSFER_DIR = fileURLToPath(new URL('./transfer/', import.meta.url));

export function applyBundledTransferOnce(ctx, state, { transferDir = TRANSFER_DIR } = {}) {
  const present = TRANSFERS.map(item => ({ ...item, path: join(transferDir, item.file) })).filter(item => existsSync(item.path));
  if (!present.length) return state;
  const removeBundles = () => { for (const item of present) { try { rmSync(item.path, { force: true }); } catch (error) { ctx.log?.(`berkas pindah data ${item.file} tidak dapat dihapus: ${error.message}`); } } };
  const recorded = key => existsSync(join(state.folder, `${key}.done`)) || Boolean(state.db.prepare('SELECT 1 FROM main.settings WHERE key=?').get(key));
  const newest = present[0];
  if (recorded(newest.key)) { removeBundles(); return state; }
  const tempDir = join(state.folder, 'accounting-backups', 'tmp');
  const result = applyFullRestore(state, readFileSync(newest.path), {
    ctx, user: { username: 'paket-pindah-data' }, tempDir,
    extraSettings: { [newest.key]: JSON.stringify({ applied_at: new Date().toISOString(), source: `paket CAP-Accounting-Lite-2 ${newest.label}` }) },
  });
  writeFileSync(join(result.state.folder, `${newest.key}.done`), JSON.stringify({ applied_at: new Date().toISOString(), package: newest.label, snapshot: result.snapshot, summary: result.summary }, null, 2));
  removeBundles();
  ctx.log?.(`pindah data ADI (${newest.label}) dipasang: ${result.summary.accounts} rekening, ${result.summary.journal_lines} baris jurnal; salinan database lama: ${result.snapshot}`);
  return result.state;
}

// ---------- Registrasi modul ----------

export async function register(ctx) {
  const { json, readBuffer } = ctx;
  let state = openModuleDatabase(ctx);
  const { folder } = state;
  try { state = applyBundledTransferOnce(ctx, state); }
  catch (error) {
    if (error.restoredState) state = error.restoredState;
    ctx.log(`pindah data ADI gagal, database lama tetap dipakai: ${error.message}`);
  }
  // Inti memakai layanan ini untuk menjalankan rute /api/accounting-lite-2/* terhadap database modul.
  // Selalu membaca state terbaru karena "Pulihkan database lengkap" dapat mengganti berkas database.
  ctx.services.provide('database', () => state.db);
  const isMaster = user => user?.role === 'master';
  const tempDir = join(folder, 'accounting-backups', 'tmp');
  const send = (res, backup, type) => {
    res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${backup.filename}"`, 'Content-Length': backup.buffer.length, 'Cache-Control': 'no-store' });
    res.end(backup.buffer);
  };
  return {
    async routes({ req, res, url, user, path }) {
      if ((path === '/restore-full/preview' || path === '/restore-full/apply') && req.method === 'POST') {
        if (!isMaster(user)) { json(res, 403, { error: 'Pemulihan database hanya dapat dilakukan akun master.' }); return true; }
        if (path === '/restore-full/apply' && url.searchParams.get('confirm') !== FULL_RESTORE_CONFIRM) { json(res, 400, { error: `Ketik ${FULL_RESTORE_CONFIRM} untuk menyetujui penggantian database.` }); return true; }
        const buffer = await readBuffer(req, 200 * 1024 * 1024);
        if (path === '/restore-full/preview') { json(res, 200, planFullRestore(state.db, buffer, { tempDir })); return true; }
        try {
          const result = applyFullRestore(state, buffer, { ctx, user, tempDir });
          state = result.state;
          ctx.log(`pulih database lengkap oleh ${user?.username || '-'}; salinan database lama: ${result.snapshot}`);
          json(res, 200, { snapshot: result.snapshot, summary: result.summary });
        } catch (error) {
          if (error.restoredState) state = error.restoredState;
          throw error;
        }
        return true;
      }
      const db = state.db;
      if (path === '/backup/years' && req.method === 'GET') {
        json(res, 200, { years: availableYears(db), can_restore: isMaster(user), formats: [{ id: 'sql2008', label: 'SQL Server 2008 (struktur akuntansi.mdf)' }, { id: 'sqlite', label: 'SQLite (aplikasi CAP, lengkap)' }] });
        return true;
      }
      if (path === '/backup/download' && req.method === 'GET') {
        const year = validYear(url.searchParams.get('year'));
        const format = url.searchParams.get('format') || 'sql2008';
        const options = { moduleVersion: ctx.manifest?.version || '', createdBy: user?.username || '' };
        let backup;
        if (format === 'sqlite') {
          backup = buildSqliteBackup(db, year, { ...options, tempDir });
          send(res, backup, 'application/vnd.sqlite3');
        } else if (format === 'sql2008') {
          backup = buildLegacyScript(db, year, { ...options, databaseName: url.searchParams.get('database') || 'akuntansi', yearWhere });
          send(res, backup, 'application/sql; charset=utf-16le');
        } else if (format === 'cap_sql') {
          backup = buildBackupScript(db, year, options);
          send(res, backup, 'application/sql; charset=utf-16le');
        } else {
          json(res, 400, { error: 'Format cadangan tidak dikenal.' });
          return true;
        }
        ctx.log(`cadangan ${format} tahun ${year} diunduh oleh ${user?.username || '-'} (${backup.journals} jurnal, ${backup.buffer.length} byte)`);
        return true;
      }
      if ((path === '/restore/preview' || path === '/restore/apply') && req.method === 'POST') {
        if (!isMaster(user)) { json(res, 403, { error: 'Pemulihan database hanya dapat dilakukan akun master.' }); return true; }
        const year = validYear(url.searchParams.get('year'));
        const buffer = await readBuffer(req);
        if (path === '/restore/preview') {
          const plan = planRestore(db, buffer, year, { tempDir });
          json(res, 200, { year: plan.year, info: plan.info, warnings: plan.warnings, summary: plan.summary, source_format: plan.source_format, file_totals: plan.file_totals, file_journals: plan.file_journals, confirm_text: `PULIHKAN-${plan.year}` });
          return true;
        }
        if (url.searchParams.get('confirm') !== `PULIHKAN-${year}`) { json(res, 400, { error: `Ketik PULIHKAN-${year} untuk menyetujui pemulihan.` }); return true; }
        const result = applyRestore(db, buffer, year, { user, dataDir: folder, tempDir });
        ctx.log(`pemulihan ${result.source_format} tahun ${year} oleh ${user?.username || '-'}; salinan sebelum pemulihan: ${result.snapshot}`);
        json(res, 200, result);
        return true;
      }
      return false;
    },
  };
}
