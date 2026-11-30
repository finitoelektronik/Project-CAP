// Format SQL Server 2008 dengan struktur database akuntansi lama (akuntansi.mdf).
// - buildLegacyScript : data Accounting satu tahun → skrip T-SQL yang membuat database berstruktur
//                       akuntansi.mdf (tabel, kunci, indeks, relasi, stored procedure).
// - legacyToCapTables : skrip/ekspor database akuntansi (Transaksi, DetailTransaksi, ...) → baris tabel CAP.
// Kode rekening dipakai apa adanya (tidak dikonversi antara format 2-2-3-3-3-4 dan 2-2-2-2-2-4).
import { readFileSync } from 'node:fs';
import { sqlName, sqlValue, encodeScript } from './tsql.mjs';

export const LEGACY_FORMAT = 'cap-accounting-akuntansi2008/v1';
// Baris DetailTransaksi yang dibuat di CAP (tanpa id lama) diberi id OFFSET + id baris CAP agar
// tidak bentrok dengan id lama dan dapat dikenali kembali saat dipulihkan.
export const CAP_LINE_OFFSET = 900000000000;

const N50 = 'nvarchar(50)', NMAX = 'nvarchar(max)', MONEY = 'money', DT = 'datetime';
// Struktur persis akuntansi.mdf (tanpa sysdiagrams).
export const LEGACY_TABLES = [
  { name: 'Pengguna', pk: 'PK_Account', key: ['userID'], columns: [['userID', N50, false], ['nama', NMAX, false], ['password', N50, false], ['alamat', NMAX], ['telepon', N50], ['hak', 'int', false]] },
  { name: 'Rekening', pk: 'PK_Rekening', key: ['noRek'], columns: [['noRek', N50, false], ['nama', NMAX], ['tingkat', N50], ['induk', N50], ['status', N50], ['keterangan', NMAX], ['userID', N50], ['tanggal', DT], ['tipe', NMAX], ['subtipe', NMAX], ['kelompok', 'bit', true, '((0))'], ['lawanRek', N50]] },
  { name: 'Supplier', pk: 'PK_Supplier', key: ['kode'], columns: [['kode', N50, false], ['nama', NMAX], ['alamat', NMAX], ['asal', NMAX], ['keterangan', NMAX]] },
  { name: 'Barang', pk: 'PK_Barang', key: ['kode'], columns: [['kode', N50, false], ['nama', NMAX], ['JenisBarang', N50], ['KodeDebetPenjualan', N50], ['KodeKreditPenjualan', N50], ['KodeDebetPembelian', N50], ['KodeKreditPembelian', N50], ['Keterangan', NMAX]] },
  { name: 'Transaksi', pk: 'PK_Transaksi', key: ['noBukti'], columns: [['noBukti', N50, false], ['uraian', NMAX], ['jumlah', MONEY, false], ['tanggal', DT, false], ['userID', N50, false], ['jenis', N50, false]] },
  { name: 'DetailTransaksi', pk: 'PK_DetailTransaksi', key: ['id'], columns: [['noBukti', N50, false], ['Keterangan', NMAX], ['noRek', N50, false], ['debet', MONEY], ['kredit', MONEY], ['waktu', DT, false], ['id', 'bigint IDENTITY(1,1)', false]] },
  { name: 'TransaksiBarang', pk: 'PK_Import', key: ['noBukti'], columns: [['noBukti', N50, false], ['BC23', NMAX], ['noContainer', NMAX], ['Tanggal', DT], ['KodeSupplier', N50], ['kursTipe', N50], ['kursValue', MONEY], ['beaMasuk', MONEY], ['totalAmount', 'int'], ['totalPembelian', MONEY], ['tipeTransaksi', 'int'], ['keterangan', NMAX]] },
  { name: 'DetailTransaksiBarang', pk: 'PK_DetailImport', key: ['id', 'noBukti'], columns: [['id', 'bigint', false], ['noBukti', N50, false], ['kodeBarang', N50, false], ['jumlah', 'int'], ['hargaSatuan', MONEY], ['total', MONEY], ['kursTipe', N50], ['kursValue', MONEY]] },
  { name: 'Neraca', columns: [['NoRek', N50], ['debet', MONEY], ['kredit', MONEY], ['nama', NMAX], ['tingkat', N50], ['induk', N50], ['tipe', NMAX], ['subtipe', NMAX], ['lawanRek', NMAX], ['idNeraca', NMAX], ['langkah', 'int']] },
  { name: 'SettingRekening', pk: 'PK_SettingRekening', key: ['id_setting'], columns: [['id_setting', N50, false], ['jenis', 'smallint', false], ['keadaan', 'bit', false, '((1))']] },
  { name: 'DetailSettingRekening', pk: 'PK_DetailSettingRekening', key: ['id_setting', 'noRek'], columns: [['id_setting', N50, false], ['noRek', N50, false]] },
  { name: 'Settings', pk: 'PK_Settings', key: ['NamaField'], columns: [['NamaField', N50, false], ['IsiField', NMAX]] },
  { name: 'LogTransaksi', pk: 'PK_LogTransaksi', key: ['waktu'], columns: [['noBuktiAwal', N50, false], ['uraianAwal', NMAX], ['jumlahAwal', MONEY, false], ['tanggalAwal', DT, false], ['userIDAwal', N50, false], ['jenisAwal', N50, false], ['noBuktiAkhir', N50, false], ['uraianAkhir', NMAX], ['jumlahAkhir', MONEY, false], ['tanggalAkhir', DT, false], ['userIDAkhir', N50, false], ['jenisAkhir', N50, false], ['waktu', DT, false]] },
  { name: 'LogDetailTransaksi', pk: 'PK_LogDetailTransaksi', key: ['waktu'], columns: [['noBuktiAwal', N50, false], ['noRekAwal', N50, false], ['debetAwal', MONEY], ['kreditAwal', MONEY], ['noBuktiAkhir', N50, false], ['noRekAkhir', N50, false], ['debetAkhir', MONEY], ['kreditAkhir', MONEY], ['waktu', DT, false]] },
  { name: 'LogRekening', pk: 'PK_LogRekening_1', key: ['waktu'], columns: [['noRekAwal', N50, false], ['namaAwal', NMAX], ['tingkatAwal', N50], ['indukAwal', N50], ['statusAwal', N50], ['keteranganAwal', NMAX], ['userIDAwal', N50], ['tanggalAwal', DT], ['tipeAwal', 'bit'], ['kelompokAwal', 'bit'], ['noRekAkhir', N50, false], ['namaAkhir', NMAX], ['tingkatAkhir', N50], ['indukAkhir', N50], ['statusAkhir', N50], ['keteranganAkhir', NMAX], ['userIDAkhir', N50], ['tanggalAkhir', DT], ['tipeAkhir', 'bit'], ['kelompokAkhir', 'bit'], ['lawanAwal', N50], ['lawanAkhir', N50], ['waktu', DT, false]] },
  { name: 'TempDetailTransaksi', pk: 'PK_TempDetailTransaksi_1', key: ['waktu'], columns: [['noBukti', N50, false], ['noRek', N50, false], ['debet', MONEY], ['kredit', MONEY], ['waktu', DT, false]] },
];
const LEGACY_INDEXES = [
  ['IX_Barang', 'Barang', 'KodeDebetPembelian'], ['IX_Barang_1', 'Barang', 'KodeDebetPenjualan'],
  ['IX_Barang_2', 'Barang', 'KodeKreditPembelian'], ['IX_Barang_3', 'Barang', 'KodeKreditPenjualan'],
];
const LEGACY_FOREIGN_KEYS = [
  ['FK_Rekening_Pengguna', 'Rekening', 'userID', 'Pengguna', 'userID', ''],
  ['FK_DetailTransaksi_Rekening', 'DetailTransaksi', 'noRek', 'Rekening', 'noRek', 'ON UPDATE CASCADE'],
  ['FK_DetailTransaksi_Transaksi', 'DetailTransaksi', 'noBukti', 'Transaksi', 'noBukti', ''],
  ['FK_TransaksiBarang_Supplier', 'TransaksiBarang', 'KodeSupplier', 'Supplier', 'kode', 'ON UPDATE CASCADE'],
  ['FK_TransaksiBarang_Transaksi', 'TransaksiBarang', 'noBukti', 'Transaksi', 'noBukti', 'ON UPDATE CASCADE', 'disabled'],
  ['FK_DetailTransaksiBarang_TransaksiBarang', 'DetailTransaksiBarang', 'noBukti', 'TransaksiBarang', 'noBukti', 'ON DELETE CASCADE ON UPDATE CASCADE'],
];
const PROCEDURE_FILE = new URL('./legacy/akuntansi-2008-procedures.sql', import.meta.url);

// ---------- Nilai ----------

const pad = (value, size = 2) => String(value).padStart(size, '0');
// Tanggal ISO 8601 dengan "T" tidak bergantung pada SET DATEFORMAT/bahasa SQL Server.
export function isoDateTime(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(\.\d{1,3})?)?/.exec(String(value || '').trim());
  if (!match || match[1] === '0000') return null;
  // Milidetik dipertahankan apa adanya (datetime SQL Server menyimpan hingga 3 digit).
  return `${match[1]}-${match[2]}-${match[3]}T${match[4] || '00'}:${match[5] || '00'}:${match[6] || '00'}${match[7] || ''}`;
}
const dateValue = value => { const iso = isoDateTime(value); return iso ? `'${iso}'` : 'NULL'; };
const money = value => { const number = Number(value); return value === null || value === undefined || value === '' || !Number.isFinite(number) ? 'NULL' : String(Math.round(number * 10000) / 10000); };
const int = value => { const number = Number(value); return value === null || value === undefined || value === '' || !Number.isFinite(number) ? 'NULL' : String(Math.round(number)); };
const text = value => (value === null || value === undefined ? 'NULL' : sqlValue(String(value)));
const textOrNull = value => (value === null || value === undefined || String(value) === '' ? 'NULL' : sqlValue(String(value)));
const numericJenis = value => (/^\d{1,9}$/.test(String(value ?? '').trim()) ? String(value).trim() : '1');

function safeDatabaseName(value) {
  const name = String(value || 'akuntansi').trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(name)) throw new Error('Nama database SQL Server hanya boleh huruf, angka, dan garis bawah (maks. 100), diawali huruf.');
  return name;
}

// ---------- Penulisan skrip ----------

export function buildLegacyScript(db, year, { databaseName = 'akuntansi', moduleVersion = '', createdBy = '', yearWhere }) {
  const database = safeDatabaseName(databaseName);
  const createdAt = new Date().toISOString();
  const journals = db.prepare(`SELECT id,voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,created_at FROM accounting_journal_entries WHERE ${yearWhere('accounting_journal_entries')} ORDER BY transaction_date,id`).all({ year });
  const lines = db.prepare(`SELECT l.id,j.voucher_number,l.account_code,l.description,l.debit,l.credit,l.legacy_line_id,l.legacy_timestamp,l.created_at,j.transaction_date FROM accounting_journal_lines l JOIN accounting_journal_entries j ON j.id=l.journal_id WHERE ${yearWhere('accounting_journal_lines').replace(/journal_id IN/g, 'l.journal_id IN')} ORDER BY l.id`).all({ year });
  const accounts = db.prepare('SELECT * FROM accounting_accounts ORDER BY account_code').all();
  const suppliers = db.prepare('SELECT * FROM accounting_suppliers ORDER BY supplier_code').all();
  const items = db.prepare('SELECT * FROM accounting_items ORDER BY item_code').all();
  const legacyInventory = db.prepare(`SELECT * FROM accounting_legacy_inventory_transactions WHERE ${yearWhere('accounting_legacy_inventory_transactions')} ORDER BY transaction_date,voucher_number`).all({ year });
  const legacyInventoryLines = db.prepare(`SELECT * FROM accounting_legacy_inventory_lines WHERE ${yearWhere('accounting_legacy_inventory_lines')} ORDER BY voucher_number,legacy_line_id,id`).all({ year });
  const documents = db.prepare(`SELECT d.*,j.voucher_number journal_voucher FROM accounting_inventory_documents d JOIN accounting_journal_entries j ON j.id=d.journal_id WHERE ${yearWhere('accounting_inventory_documents').replace(/transaction_date/g, 'd.transaction_date')} ORDER BY d.transaction_date,d.id`).all({ year });
  const documentLines = db.prepare(`SELECT * FROM accounting_inventory_document_lines WHERE ${yearWhere('accounting_inventory_document_lines')} ORDER BY document_id,id`).all({ year });

  const warnings = [];
  const supplierCodes = new Set(suppliers.map(row => String(row.supplier_code).toUpperCase()));
  const vouchers = new Set(journals.map(row => String(row.voucher_number).toUpperCase().trimEnd()));
  if (vouchers.size !== journals.length) throw new Error('Ada nomor bukti kembar (beda huruf besar/kecil atau spasi) pada tahun ini; SQL Server tidak dapat menyimpannya sebagai kunci Transaksi.');

  // Pengguna: hanya userID yang dirujuk Rekening (wajib karena FK_Rekening_Pengguna).
  // Kata sandi dibuat acak oleh SQL Server saat skrip dijalankan; tidak ada kredensial di berkas.
  const users = new Map();
  for (const row of accounts) { const id = String(row.legacy_user_id || '').trim(); if (id && !users.has(id.toUpperCase())) users.set(id.toUpperCase(), id); }

  const chunks = [];
  const out = value => chunks.push(value);
  const insertRows = (table, columns, rows, { identity = false } = {}) => {
    if (!rows.length) return;
    const target = `[dbo].${sqlName(table)}`, list = columns.map(sqlName).join(',');
    if (identity) out(`SET IDENTITY_INSERT ${target} ON;\r\n`);
    for (let index = 0; index < rows.length; index += 100) {
      out(`INSERT INTO ${target} (${list}) VALUES\r\n${rows.slice(index, index + 100).map(values => `(${values.join(',')})`).join(',\r\n')};\r\n`);
      if ((index + 100) % 1000 === 0 && index + 100 < rows.length) { out(identity ? `SET IDENTITY_INSERT ${target} OFF;\r\nGO\r\nSET IDENTITY_INSERT ${target} ON;\r\n` : 'GO\r\n'); }
    }
    if (identity) out(`SET IDENTITY_INSERT ${target} OFF;\r\n`);
    out('GO\r\n');
  };

  const totals = lines.reduce((sum, row) => ({ debit: sum.debit + Number(row.debit || 0), credit: sum.credit + Number(row.credit || 0) }), { debit: 0, credit: 0 });
  out(`-- CAP Analytics - Cadangan Accounting tahun ${year} dalam struktur database akuntansi lama (akuntansi.mdf)\r\n`);
  out(`-- Format ${LEGACY_FORMAT}; dibuat ${createdAt}${createdBy ? ` oleh ${String(createdBy).replace(/[\r\n]/g, ' ')}` : ''}.\r\n`);
  out(`-- Jalankan di SQL Server 2008 atau lebih baru: SSMS (File > Open, lalu Execute) atau\r\n`);
  out(`--   sqlcmd -S <server> -E -i "<berkas>.sql"\r\n`);
  out(`-- Membuat database [${database}] bila belum ada. Skrip BERHENTI bila [${database}] sudah berisi Transaksi,\r\n`);
  out(`-- sehingga database yang sedang dipakai tidak tertimpa. Untuk .mdf/.ldf: SSMS > Tasks > Detach.\r\n`);
  out(`-- Tabel Pengguna hanya berisi userID yang dirujuk Rekening dengan kata sandi acak; atur ulang sebelum dipakai.\r\n`);
  out(`-- Kode rekening memakai format CAP apa adanya.\r\n`);
  out(`SET NOCOUNT ON;\r\nGO\r\n`);
  out(`IF DB_ID(N'${database}') IS NULL CREATE DATABASE ${sqlName(database)};\r\nGO\r\n`);
  out(`USE ${sqlName(database)};\r\nGO\r\n`);
  // IF bersarang: pernyataan yang merujuk dbo.Transaksi hanya dikompilasi bila tabelnya ada.
  out(`IF OBJECT_ID(N'[dbo].[Transaksi]', N'U') IS NOT NULL\r\nBEGIN\r\n  IF EXISTS (SELECT 1 FROM [dbo].[Transaksi])\r\n  BEGIN\r\n    RAISERROR(N'Database ${database} sudah berisi Transaksi. Skrip dihentikan agar data tidak tertimpa. Pakai nama database lain atau database kosong.', 16, 1);\r\n    SET NOEXEC ON;\r\n  END\r\nEND\r\nGO\r\n`);
  out(`IF (SELECT compatibility_level FROM sys.databases WHERE name = DB_NAME()) <> 100 EXEC(N'ALTER DATABASE ${sqlName(database)} SET COMPATIBILITY_LEVEL = 100');\r\nGO\r\n`);

  // Bersihkan objek lama (database kosong / sisa percobaan), relasi lebih dulu.
  for (const [name, child] of [...LEGACY_FOREIGN_KEYS].reverse()) out(`IF OBJECT_ID(N'[dbo].[${name}]', N'F') IS NOT NULL ALTER TABLE [dbo].${sqlName(child)} DROP CONSTRAINT ${sqlName(name)};\r\n`);
  for (const table of [...LEGACY_TABLES].reverse()) out(`IF OBJECT_ID(N'[dbo].[${table.name}]', N'U') IS NOT NULL DROP TABLE [dbo].${sqlName(table.name)};\r\n`);
  out(`IF OBJECT_ID(N'[dbo].[cap_backup_info]', N'U') IS NOT NULL DROP TABLE [dbo].[cap_backup_info];\r\nGO\r\n`);

  // Stored procedure dibuat sebelum tabel (beberapa merujuk kolom yang sudah tidak ada).
  // Hanya komentar kepala berkas yang dibuang; komentar di atas CREATE PROCEDURE adalah bagian definisi asli.
  const procedureText = readFileSync(PROCEDURE_FILE, 'utf8').replace(/\r\n/g, '\n');
  const procedures = procedureText.slice(procedureText.search(/^[^-\n]/m)).split(/^\s*GO\s*$/m).map(block => block.trim()).filter(block => /CREATE\s+PROCEDURE/i.test(block));
  for (const body of procedures) {
    const name = /CREATE\s+PROCEDURE\s+(?:\[?dbo\]?\.)?\[?([A-Za-z0-9_]+)\]?/i.exec(body)?.[1];
    if (name) out(`IF OBJECT_ID(N'[dbo].[${name}]', N'P') IS NOT NULL DROP PROCEDURE [dbo].${sqlName(name)};\r\nGO\r\n`);
    // EXEC(N'...') agar prosedur tidak dikompilasi saat skrip dihentikan pengaman (SET NOEXEC ON).
    // EXEC() hanya menerima literal/variabel, jadi baris baru ditulis langsung (badan prosedur tidak memuat baris "GO").
    out(`EXEC(N'${body.replace(/\r?\n/g, '\r\n').replace(/'/g, "''")}');\r\nGO\r\n`);
  }

  for (const table of LEGACY_TABLES) {
    const columns = table.columns.map(([name, type, nullable = true, def]) => `  ${sqlName(name)} ${type} ${nullable ? 'NULL' : 'NOT NULL'}${def ? ` CONSTRAINT ${sqlName(`DF_${table.name}_${name}`)} DEFAULT ${def}` : ''}`);
    if (table.pk) columns.push(`  CONSTRAINT ${sqlName(table.pk)} PRIMARY KEY CLUSTERED (${table.key.map(sqlName).join(', ')})`);
    out(`CREATE TABLE [dbo].${sqlName(table.name)} (\r\n${columns.join(',\r\n')}\r\n);\r\n`);
  }
  out(`CREATE TABLE [dbo].[cap_backup_info] ([info_key] nvarchar(100) NOT NULL PRIMARY KEY, [info_value] nvarchar(max) NULL);\r\nGO\r\n`);
  const info = [['format', LEGACY_FORMAT], ['module', 'accounting_lite_2'], ['module_version', moduleVersion], ['year', year], ['created_at', createdAt], ['created_by', createdBy], ['journal_count', String(journals.length)], ['total_debit', String(totals.debit)], ['total_credit', String(totals.credit)]];
  insertRows('cap_backup_info', ['info_key', 'info_value'], info.map(([key, value]) => [sqlValue(key), sqlValue(String(value))]));

  // Data
  out(`INSERT INTO [dbo].[Pengguna] ([userID],[nama],[password],[hak])\r\nSELECT v.id, v.id, CONVERT(nvarchar(50), NEWID()), 0 FROM (VALUES ${[...users.values()].map(id => `(${sqlValue(id)})`).join(',') || "(N'')"}) v(id) WHERE v.id <> N'';\r\nGO\r\n`);
  insertRows('Rekening', ['noRek', 'nama', 'tingkat', 'induk', 'status', 'keterangan', 'userID', 'tanggal', 'tipe', 'subtipe', 'kelompok', 'lawanRek'], accounts.map(row => [
    text(row.account_code), text(row.account_name), text(row.level_name), text(row.parent_code), text(row.account_status), text(row.description),
    textOrNull(String(row.legacy_user_id || '').trim()), dateValue(row.legacy_date), text(row.account_type), text(row.account_subtype), row.is_group ? '1' : '0', text(row.counter_account_code),
  ]));
  insertRows('Supplier', ['kode', 'nama', 'alamat', 'asal', 'keterangan'], suppliers.map(row => [text(row.supplier_code), text(row.supplier_name), text(row.address), text(row.origin), text(row.description)]));
  insertRows('Barang', ['kode', 'nama', 'JenisBarang', 'KodeDebetPenjualan', 'KodeKreditPenjualan', 'KodeDebetPembelian', 'KodeKreditPembelian', 'Keterangan'], items.map(row => [
    text(row.item_code), text(row.item_name), text(row.item_type), text(row.debit_sales_code), text(row.credit_sales_code), text(row.debit_purchase_code), text(row.credit_purchase_code), text(row.description),
  ]));
  insertRows('Transaksi', ['noBukti', 'uraian', 'jumlah', 'tanggal', 'userID', 'jenis'], journals.map(row => [
    text(row.voucher_number), text(row.description), money(row.amount ?? 0), dateValue(row.transaction_date) === 'NULL' ? "'1900-01-01T00:00:00'" : dateValue(row.transaction_date),
    sqlValue(String(row.legacy_user_id || '').trim() || '1'), sqlValue(numericJenis(row.transaction_type)),
  ]));
  insertRows('DetailTransaksi', ['id', 'noBukti', 'Keterangan', 'noRek', 'debet', 'kredit', 'waktu'], lines.map(row => [
    String(row.legacy_line_id !== null && row.legacy_line_id !== undefined && row.legacy_line_id !== '' ? Number(row.legacy_line_id) : CAP_LINE_OFFSET + Number(row.id)),
    text(row.voucher_number), text(row.description), text(row.account_code), money(row.debit), money(row.credit),
    [row.legacy_timestamp, row.created_at, row.transaction_date].map(isoDateTime).find(Boolean) ? `'${[row.legacy_timestamp, row.created_at, row.transaction_date].map(isoDateTime).find(Boolean)}'` : "'1900-01-01T00:00:00'",
  ]), { identity: true });

  // TransaksiBarang: transaksi barang lama + dokumen stok CAP (nomor bukti = nomor bukti jurnal).
  const emptySupplier = supplierCodes.has('');
  const supplierOrNull = code => { const value = String(code || '').trim(); if (!value) return emptySupplier ? "N''" : 'NULL'; if (!supplierCodes.has(value.toUpperCase())) { warnings.push(`Supplier ${value} tidak ada di master; KodeSupplier dikosongkan.`); return 'NULL'; } return sqlValue(value); };
  const inventoryRows = [], inventoryLineRows = [], used = new Set();
  for (const row of legacyInventory) {
    used.add(String(row.voucher_number).toUpperCase().trimEnd());
    inventoryRows.push([text(row.voucher_number), text(row.bc23 ?? ''), text(row.container_number ?? ''), dateValue(row.transaction_date), supplierOrNull(row.supplier_code), text(row.exchange_type ?? ''), money(row.exchange_value), money(row.import_duty), int(row.total_amount), money(row.total_purchase), int(row.transaction_type), text(row.description ?? '')]);
  }
  for (const row of legacyInventoryLines) inventoryLineRows.push([int(row.legacy_line_id ?? 0), text(row.voucher_number), text(row.item_code), int(row.quantity), money(row.unit_price), money(row.total), text(row.exchange_type ?? ''), money(row.exchange_value)]);
  const linesByDocument = new Map();
  for (const row of documentLines) { if (!linesByDocument.has(row.document_id)) linesByDocument.set(row.document_id, []); linesByDocument.get(row.document_id).push(row); }
  for (const document of documents) {
    const voucher = String(document.journal_voucher);
    if (used.has(voucher.toUpperCase().trimEnd())) { warnings.push(`Dokumen stok ${voucher} sudah ada sebagai transaksi barang lama; dilewati.`); continue; }
    used.add(voucher.toUpperCase().trimEnd());
    const docLines = linesByDocument.get(document.id) || [];
    const quantity = docLines.reduce((sum, row) => sum + Number(row.quantity || 0), 0), total = docLines.reduce((sum, row) => sum + Number(row.total_amount || 0), 0);
    const kind = String(document.transaction_kind || '');
    inventoryRows.push([sqlValue(voucher), text(document.reference_number ?? ''), "N''", dateValue(document.transaction_date), supplierOrNull(document.supplier_code), "N'RUPIAH'", '1', '0', int(quantity), money(total), kind === 'sale' || kind.endsWith('_out') || kind === 'issue' ? '4' : '3', text(document.description ?? '')]);
    docLines.forEach((row, index) => inventoryLineRows.push([String(index), sqlValue(voucher), text(row.item_code), int(row.quantity), money(row.unit_price), money(row.total_amount), "N''", '1']));
  }
  insertRows('TransaksiBarang', ['noBukti', 'BC23', 'noContainer', 'Tanggal', 'KodeSupplier', 'kursTipe', 'kursValue', 'beaMasuk', 'totalAmount', 'totalPembelian', 'tipeTransaksi', 'keterangan'], inventoryRows);
  insertRows('DetailTransaksiBarang', ['id', 'noBukti', 'kodeBarang', 'jumlah', 'hargaSatuan', 'total', 'kursTipe', 'kursValue'], inventoryLineRows);

  for (const [name, table, column] of LEGACY_INDEXES) out(`CREATE NONCLUSTERED INDEX ${sqlName(name)} ON [dbo].${sqlName(table)} (${sqlName(column)});\r\n`);
  // Sama seperti akuntansi.mdf: FK_TransaksiBarang_Transaksi ada tetapi nonaktif (NOCHECK).
  for (const [name, child, column, parent, parentColumn, actions, state] of LEGACY_FOREIGN_KEYS) out(`ALTER TABLE [dbo].${sqlName(child)} WITH ${state === 'disabled' ? 'NOCHECK' : 'CHECK'} ADD CONSTRAINT ${sqlName(name)} FOREIGN KEY (${sqlName(column)}) REFERENCES [dbo].${sqlName(parent)} (${sqlName(parentColumn)})${actions ? ' ' + actions : ''};\r\n${state === 'disabled' ? `ALTER TABLE [dbo].${sqlName(child)} NOCHECK CONSTRAINT ${sqlName(name)};\r\n` : ''}`);
  out('GO\r\n');
  out(`SELECT N'Transaksi' tabel, COUNT(*) baris FROM [dbo].[Transaksi] UNION ALL SELECT N'DetailTransaksi', COUNT(*) FROM [dbo].[DetailTransaksi] UNION ALL SELECT N'TransaksiBarang', COUNT(*) FROM [dbo].[TransaksiBarang] UNION ALL SELECT N'DetailTransaksiBarang', COUNT(*) FROM [dbo].[DetailTransaksiBarang] UNION ALL SELECT N'Rekening', COUNT(*) FROM [dbo].[Rekening];\r\n`);
  out(`SELECT SUM(debet) total_debet, SUM(kredit) total_kredit FROM [dbo].[DetailTransaksi];\r\nGO\r\nSET NOEXEC OFF;\r\nGO\r\n`);
  return {
    filename: `CAP-Accounting-${year}-SQL2008.sql`, buffer: encodeScript(chunks.join('')), database, warnings: [...new Set(warnings)],
    journals: journals.length, totals,
  };
}

// ---------- Pembacaan (pemulihan) ----------

const low = value => String(value ?? '').toLowerCase();
const str = value => (value === null || value === undefined ? '' : String(value));
const num = value => { const number = Number(value); return Number.isFinite(number) ? number : 0; };
const dateOnly = value => (isoDateTime(value) || '').slice(0, 10);

export function isLegacyTables(tables) {
  return tables.has('transaksi') && tables.has('detailtransaksi') && !tables.has('accounting_journal_entries');
}

// Mengubah tabel akuntansi (hasil parse, kolom huruf kecil) menjadi baris tabel CAP untuk tahun `year`.
// ID jurnal dipertahankan berdasarkan nomor bukti agar dokumen stok/invoice/PIB CAP tetap merujuk jurnal yang sama.
export function legacyToCapTables(db, tables, year, { yearWhere }) {
  const rows = name => tables.get(name)?.rows || [];
  const warnings = [];
  const transaksi = rows('transaksi');
  const wrong = transaksi.filter(row => dateOnly(row.tanggal).slice(0, 4) !== year);
  if (wrong.length) throw new Error(`${wrong.length} Transaksi di berkas bukan tahun ${year} (contoh: ${str(wrong[0].nobukti)} tanggal ${str(wrong[0].tanggal)}).`);

  const existingJournals = new Map(db.prepare(`SELECT id,voucher_number,transaction_type,legacy_user_id,source,created_at,updated_at FROM accounting_journal_entries WHERE ${yearWhere('accounting_journal_entries')}`).all({ year }).map(row => [String(row.voucher_number).toUpperCase().trimEnd(), row]));
  const existingLines = new Map(db.prepare(`SELECT id,legacy_line_id,created_at FROM accounting_journal_lines WHERE legacy_line_id IS NOT NULL AND ${yearWhere('accounting_journal_lines')}`).all({ year }).map(row => [Number(row.legacy_line_id), row]));
  const capLineCreated = new Map(db.prepare(`SELECT id,created_at FROM accounting_journal_lines WHERE legacy_line_id IS NULL AND ${yearWhere('accounting_journal_lines')}`).all({ year }).map(row => [Number(row.id), row.created_at]));
  const capDocumentVouchers = new Set(db.prepare(`SELECT j.voucher_number FROM accounting_inventory_documents d JOIN accounting_journal_entries j ON j.id=d.journal_id WHERE ${yearWhere('accounting_inventory_documents').replace(/transaction_date/g, 'd.transaction_date')}`).all({ year }).map(row => String(row.voucher_number).toUpperCase().trimEnd()));
  const existingLegacyLines = new Map(db.prepare(`SELECT id,voucher_number,legacy_line_id FROM accounting_legacy_inventory_lines WHERE ${yearWhere('accounting_legacy_inventory_lines')}`).all({ year }).map(row => [`${String(row.voucher_number).toUpperCase()}|${row.legacy_line_id}`, row.id]));

  // ID baru diambil di atas ID tertinggi agar tidak bentrok dengan data tahun lain.
  let nextJournal = Number(db.prepare('SELECT COALESCE(MAX(id),0) n FROM accounting_journal_entries').get().n) + 1;
  let nextLine = Number(db.prepare('SELECT COALESCE(MAX(id),0) n FROM accounting_journal_lines').get().n) + 1;
  let nextLegacyLine = Number(db.prepare('SELECT COALESCE(MAX(id),0) n FROM accounting_legacy_inventory_lines').get().n) + 1;

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const journalIdByVoucher = new Map();
  const journals = transaksi.map(row => {
    const voucher = str(row.nobukti), key = voucher.toUpperCase().trimEnd(), existing = existingJournals.get(key);
    if (journalIdByVoucher.has(key)) throw new Error(`Nomor bukti ${voucher} muncul lebih dari sekali di berkas.`);
    const id = existing ? Number(existing.id) : nextJournal++;
    journalIdByVoucher.set(key, id);
    const jenis = str(row.jenis), userId = str(row.userid);
    return {
      id, voucher_number: voucher, transaction_date: dateOnly(row.tanggal), description: str(row.uraian), amount: num(row.jumlah),
      transaction_type: existing && jenis === '1' && !/^\d+$/.test(str(existing.transaction_type)) ? existing.transaction_type : jenis,
      legacy_user_id: existing && userId === '1' && !str(existing.legacy_user_id) ? existing.legacy_user_id : userId,
      source: existing ? existing.source : 'legacy',
      created_at: existing ? existing.created_at : now, updated_at: existing ? existing.updated_at : now,
    };
  });
  const lines = rows('detailtransaksi').map(row => {
    const journalId = journalIdByVoucher.get(str(row.nobukti).toUpperCase().trimEnd());
    if (!journalId) throw new Error(`DetailTransaksi ${str(row.id)} merujuk nomor bukti ${str(row.nobukti)} yang tidak ada di Transaksi.`);
    const legacyId = row.id === null || row.id === undefined || row.id === '' ? null : Number(row.id);
    const capNative = legacyId !== null && legacyId >= CAP_LINE_OFFSET;
    const reuse = !capNative && legacyId !== null ? existingLines.get(legacyId) : null;
    const id = capNative ? legacyId - CAP_LINE_OFFSET : reuse ? Number(reuse.id) : nextLine++;
    const created = capNative ? capLineCreated.get(id) : reuse?.created_at;
    return {
      id, journal_id: journalId, account_code: str(row.norek), description: str(row.keterangan), debit: num(row.debet), credit: num(row.kredit),
      // Baris CAP: waktu = legacy_timestamp bila ada; bila waktu sama dengan created_at, itu isian pengganti saat ekspor.
      legacy_line_id: capNative ? null : legacyId,
      legacy_timestamp: capNative && created && isoDateTime(row.waktu) === isoDateTime(created) ? '' : (isoDateTime(row.waktu) || ''),
      created_at: created || now,
    };
  });

  const accounts = rows('rekening').map(row => ({
    account_code: str(row.norek), account_name: str(row.nama), level_name: str(row.tingkat), parent_code: str(row.induk), account_status: str(row.status),
    description: str(row.keterangan), account_type: str(row.tipe), account_subtype: str(row.subtipe), is_group: num(row.kelompok) ? 1 : 0,
    counter_account_code: str(row.lawanrek), legacy_user_id: str(row.userid), legacy_date: isoDateTime(row.tanggal) || '', source: 'legacy',
  }));
  const items = rows('barang').map(row => ({
    item_code: str(row.kode), item_name: str(row.nama), item_type: str(row.jenisbarang), debit_sales_code: str(row.kodedebetpenjualan), credit_sales_code: str(row.kodekreditpenjualan),
    debit_purchase_code: str(row.kodedebetpembelian), credit_purchase_code: str(row.kodekreditpembelian), description: str(row.keterangan),
  }));
  const suppliers = rows('supplier').map(row => ({ supplier_code: str(row.kode), supplier_name: str(row.nama), address: str(row.alamat), origin: str(row.asal), description: str(row.keterangan) }));

  // Transaksi barang yang merupakan dokumen stok CAP tidak dipulihkan dari format lama (dokumen CAP tetap).
  let skipped = 0;
  const inventory = [];
  for (const row of rows('transaksibarang')) {
    const key = str(row.nobukti).toUpperCase().trimEnd();
    if (capDocumentVouchers.has(key)) { skipped++; continue; }
    if (dateOnly(row.tanggal).slice(0, 4) !== year && !journalIdByVoucher.has(key)) throw new Error(`TransaksiBarang ${str(row.nobukti)} bukan tahun ${year}.`);
    inventory.push({
      voucher_number: str(row.nobukti), bc23: str(row.bc23), container_number: str(row.nocontainer), transaction_date: dateOnly(row.tanggal), supplier_code: str(row.kodesupplier),
      exchange_type: str(row.kurstipe), exchange_value: num(row.kursvalue), import_duty: num(row.beamasuk), total_amount: num(row.totalamount), total_purchase: num(row.totalpembelian),
      transaction_type: row.tipetransaksi === null || row.tipetransaksi === undefined ? null : Number(row.tipetransaksi), description: str(row.keterangan),
    });
  }
  const inventoryVouchers = new Set(inventory.map(row => row.voucher_number.toUpperCase().trimEnd()));
  const inventoryLines = rows('detailtransaksibarang').filter(row => inventoryVouchers.has(str(row.nobukti).toUpperCase().trimEnd())).map(row => {
    const legacyId = Number(row.id ?? 0), key = `${str(row.nobukti).toUpperCase()}|${legacyId}`;
    return {
      id: existingLegacyLines.get(key) ?? nextLegacyLine++, legacy_line_id: legacyId, voucher_number: str(row.nobukti), item_code: str(row.kodebarang),
      quantity: num(row.jumlah), unit_price: num(row.hargasatuan), total: num(row.total), exchange_type: str(row.kurstipe), exchange_value: num(row.kursvalue),
    };
  });
  if (skipped) warnings.push(`${skipped} TransaksiBarang adalah dokumen stok CAP dan tidak diubah (dokumen stok, FIFO, invoice, dan PIB CAP tetap seperti sekarang).`);

  const table = list => { const columns = [...new Set(list.flatMap(row => Object.keys(row)))]; return { columns, rows: list }; };
  const capTables = new Map([
    ['accounting_accounts', table(accounts)],
    ['accounting_items', table(items)],
    ['accounting_legacy_items', table(items)],
    ['accounting_suppliers', table(suppliers)],
    ['accounting_legacy_suppliers', table(suppliers)],
    ['accounting_journal_entries', table(journals)],
    ['accounting_journal_lines', table(lines)],
    ['accounting_legacy_inventory_transactions', table(inventory)],
    ['accounting_legacy_inventory_lines', table(inventoryLines)],
  ]);
  return { tables: capTables, warnings, replaceTables: ['accounting_journal_entries', 'accounting_journal_lines', 'accounting_legacy_inventory_transactions', 'accounting_legacy_inventory_lines'] };
}
