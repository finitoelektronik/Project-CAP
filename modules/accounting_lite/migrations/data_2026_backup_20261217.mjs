// Migrasi data sekali jalan: ganti data Accounting 2026 Februari–Desember dengan isi
// akuntansi2026CAPBJ.bak set cadangan 17-12-2026 (perubahan data beberapa bulan sebelumnya).
//
// Bukan kode yang berjalan saat server start. Dipicu akun master dari Accounting Lite >
// Pengaturan > Cadangan & Pemulihan (pratinjau lalu terapkan), lalu tercatat di settings
// (MIGRATION_KEY) sehingga tidak dapat dijalankan dua kali.
//
// Logika sama dengan scripts/import_accounting_2026_february_onward.mjs:
// - Januari tidak disentuh; jurnal, dokumen stok, invoice, PIB, dan FIFO Februari–Desember diganti.
// - Jurnal dan dokumen stok menjadi input baru (source 'manual'), voucher diberi awalan "2026/".
// - Rekening, barang, supplier dari sumber hanya ditambah bila belum ada.
// Tambahan: 10 jurnal LABARUGI (Laba bulan Jan–Okt) dengan nominal hasil hitung ulang data baru dan
// pemetaan laporan untuk dua rekening baru (01.01.004.005 PIUTANG PPH 21, 05.01.090 BIAYA AKSES BENEFIT).
//
// Data sumber dibawa paket di migrations/data/ (tidak disimpan di repositori kode).
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATION_KEY = 'accounting_lite_data_2026_backup_20261217';
export const TITLE = 'Ganti data 2026 (Feb–Des) dengan backup akuntansi2026CAPBJ.bak 17-12-2026';
export const CONFIRM_TEXT = 'GANTI-DATA-2026';
const DATA_FILE = fileURLToPath(new URL('./data/akuntansi2026-backup-20261217.json.gz', import.meta.url));
const SOURCE_NAME = 'CAP2026/akuntansi2026CAPBJ.bak (backup 17-12-2026) · Februari–terakhir sebagai input baru';
const START = '2026-02-01', END = '2027-01-01';

const text = value => value == null ? '' : String(value).trim();
const number = value => Number(value || 0);
const sqlDate = value => String(value || '').slice(0, 10);
const placeholders = list => list.map(() => '?').join(',');

function accountCode(value) {
  const parts = text(value).split('.');
  if (parts.length !== 6 || parts.some(part => !/^\d+$/.test(part))) throw new Error(`Kode rekening sumber tidak valid: ${value}`);
  return parts.map((part, index) => part.padStart([2, 2, 3, 3, 3, 4][index], '0')).join('.');
}

let cached = null;
function loadData() {
  if (cached) return cached;
  if (!existsSync(DATA_FILE)) throw new Error('Berkas data migrasi tidak ditemukan. Pasang paket Cahaya Accounting 1.9.4 yang membawa data ini.');
  const data = JSON.parse(gunzipSync(readFileSync(DATA_FILE)).toString('utf8'));
  if (data.format !== 'cap-accounting-data-migration/v1') throw new Error('Format berkas data migrasi tidak dikenal.');
  cached = data;
  return data;
}

function appliedRecord(db) {
  const row = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (!row) return null;
  try { return JSON.parse(row.value); } catch { return { applied_at: String(row.value) }; }
}

function sourceAudit(source) {
  const debit = source.lines.reduce((sum, row) => sum + number(row.debet), 0);
  const credit = source.lines.reduce((sum, row) => sum + number(row.kredit), 0);
  if (!source.journals.length) throw new Error('Data sumber tidak berisi jurnal.');
  if (Math.abs(debit - credit) > 0.01) throw new Error(`Jurnal sumber tidak seimbang: debit ${debit}, kredit ${credit}.`);
  const vouchers = new Set(source.journals.map(row => text(row.noBukti)));
  for (const row of source.lines) if (!vouchers.has(text(row.noBukti))) throw new Error(`Detail jurnal tanpa header: ${text(row.noBukti)}.`);
  for (const row of source.inventory) if (!vouchers.has(text(row.noBukti))) throw new Error(`Transaksi stok tanpa jurnal sumber: ${text(row.noBukti)}.`);
  const inventoryVouchers = new Set(source.inventory.map(row => text(row.noBukti)));
  for (const row of source.inventoryLines) if (!inventoryVouchers.has(text(row.noBukti))) throw new Error(`Detail stok tanpa header: ${text(row.noBukti)}.`);
  return { debit, credit, lines: source.lines.filter(row => number(row.debet) || number(row.kredit)).length };
}

function targetSummary(db) {
  const journals = db.prepare('SELECT COUNT(*) total, MIN(transaction_date) first_date, MAX(transaction_date) last_date FROM accounting_journal_entries WHERE transaction_date>=? AND transaction_date<?').get(START, END);
  const lines = db.prepare('SELECT COUNT(*) total, COALESCE(SUM(l.debit),0) debit, COALESCE(SUM(l.credit),0) credit FROM accounting_journal_lines l JOIN accounting_journal_entries j ON j.id=l.journal_id WHERE j.transaction_date>=? AND j.transaction_date<?').get(START, END);
  const documents = db.prepare('SELECT COUNT(*) total FROM accounting_inventory_documents WHERE transaction_date>=? AND transaction_date<?').get(START, END);
  return { journals: { total: number(journals.total), first_date: journals.first_date, last_date: journals.last_date }, lines: { total: number(lines.total), debit: number(lines.debit), credit: number(lines.credit) }, documents: number(documents.total) };
}

function januaryState(db) {
  const row = db.prepare("SELECT COUNT(DISTINCT j.id) journals, ROUND(COALESCE(SUM(l.debit),0),2) debit FROM accounting_journal_entries j JOIN accounting_journal_lines l ON l.journal_id=j.id WHERE j.transaction_date>='2026-01-01' AND j.transaction_date<'2026-02-01'").get();
  return { journals: number(row.journals), debit: number(row.debit) };
}

function legacyOpeningRows(db) {
  return db.prepare(`SELECT l.item_code,
    COALESCE(SUM(CASE WHEN h.transaction_type=3 THEN l.quantity ELSE -l.quantity END),0) quantity,
    COALESCE(SUM(CASE WHEN h.transaction_type=3 THEN l.total ELSE -l.total END),0) value
    FROM accounting_legacy_inventory_lines l
    JOIN accounting_legacy_inventory_transactions h ON h.voucher_number=l.voucher_number
    WHERE h.transaction_date<'${START}'
    GROUP BY l.item_code
    HAVING COALESCE(SUM(CASE WHEN h.transaction_type=3 THEN l.quantity ELSE -l.quantity END),0)>0.000001
    ORDER BY l.item_code`).all().map(row => ({ ...row, quantity: number(row.quantity), value: number(row.value) }));
}

// Kekurangan stok sumber (barang keluar sebelum saldo pembukanya tercatat) diberi batch pembuka sistem.
function fifoShortfalls(db, source) {
  const available = new Map(legacyOpeningRows(db).map(row => [row.item_code, [{ date: '1900-01-01', quantity: row.quantity }]]));
  const byVoucher = new Map();
  for (const row of source.inventoryLines) { const list = byVoucher.get(text(row.noBukti)) || []; list.push(row); byVoucher.set(text(row.noBukti), list); }
  const short = [];
  for (const header of source.inventory) {
    const purchase = number(header.tipeTransaksi) === 3;
    for (const line of byVoucher.get(text(header.noBukti)) || []) {
      const item = text(line.kodeBarang), quantity = number(line.jumlah), layers = available.get(item) || [];
      if (purchase) { layers.push({ date: sqlDate(header.Tanggal), quantity }); available.set(item, layers); continue; }
      let required = quantity;
      for (const layer of layers.sort((a, b) => a.date.localeCompare(b.date))) { const used = Math.min(required, layer.quantity); layer.quantity -= used; required -= used; if (required <= 0.000001) break; }
      if (required > 0.000001) short.push({ voucher: text(header.noBukti), date: sqlDate(header.Tanggal), item_code: item, shortage: required, unit_price: number(line.hargaSatuan) });
    }
  }
  return short;
}

// Data Februari–Desember yang bukan berasal dari backup (akan ikut terganti), untuk ditampilkan di pratinjau.
function nonBackupData(db) {
  const journals = db.prepare("SELECT voucher_number, transaction_date, description, amount FROM accounting_journal_entries WHERE transaction_date>=? AND transaction_date<? AND voucher_number NOT LIKE '2026/%' ORDER BY transaction_date, voucher_number").all(START, END);
  const pibs = db.prepare('SELECT aju_number, transaction_date, status FROM accounting_pib_transactions WHERE transaction_date>=? AND transaction_date<? ORDER BY transaction_date').all(START, END);
  const invoices = db.prepare('SELECT COUNT(*) n FROM accounting_invoices WHERE transaction_date>=? AND transaction_date<?').get(START, END);
  return { journals, pibs, invoices: number(invoices.n) };
}

export function migrationStatus(db) {
  const applied = appliedRecord(db);
  return { key: MIGRATION_KEY, title: TITLE, confirm_text: CONFIRM_TEXT, applied: Boolean(applied), applied_info: applied, data_available: existsSync(DATA_FILE) };
}

export function planMigration(db) {
  const data = loadData(), source = data.source_rows, expected = sourceAudit(source);
  const applied = appliedRecord(db), january = januaryState(db), warnings = [], blockers = [];
  if (applied) blockers.push(`Migrasi ini sudah dijalankan pada ${applied.applied_at || '-'}.`);
  if (january.journals !== data.january.journals || Math.abs(january.debit - data.january.debit) > 0.01) blockers.push(`Data Januari 2026 di server ini (${january.journals} jurnal, debit ${january.debit}) berbeda dari saat data disiapkan (${data.january.journals} jurnal, debit ${data.january.debit}); nominal LABARUGI tidak dapat dijamin.`);
  const manualBefore = number(db.prepare("SELECT COUNT(*) n FROM accounting_inventory_documents WHERE transaction_date<? AND description<>'__LEGACY_FIFO_OPENING__'").get(START).n);
  if (manualBefore) blockers.push(`Ditemukan ${manualBefore} dokumen stok operasional sebelum Februari; migrasi dibatalkan agar Januari tidak berubah.`);
  const others = nonBackupData(db);
  if (others.pibs.length) warnings.push(`${others.pibs.length} PIB Februari–Desember akan dihapus beserta jurnal dan dokumen BRM-nya: ${others.pibs.map(row => row.aju_number).join(', ')}.`);
  const nonProfit = others.journals.filter(row => !/^LABARUGI\//.test(row.voucher_number));
  if (nonProfit.length) warnings.push(`${nonProfit.length} jurnal Februari–Desember yang tidak berasal dari backup akan dihapus (misalnya ${nonProfit.slice(0, 5).map(row => row.voucher_number).join(', ')}).`);
  if (others.invoices) warnings.push(`${others.invoices} invoice Februari–Desember akan dihapus.`);
  const shortfalls = fifoShortfalls(db, source);
  return {
    key: MIGRATION_KEY, title: TITLE, confirm_text: CONFIRM_TEXT, source: data.source, can_apply: !blockers.length, blockers, warnings,
    current: targetSummary(db),
    incoming: { journals: source.journals.length + data.profit_journals.length, journal_lines: expected.lines + data.profit_journals.length * 2, backup_debit: expected.debit, backup_credit: expected.credit, stock_documents: source.inventory.length, stock_lines: source.inventoryLines.length, first_date: sqlDate(source.journals[0].tanggal), last_date: sqlDate(source.journals.at(-1).tanggal) },
    profit_journals: data.profit_journals, report_mappings: data.report_mappings, fifo_shortfalls: shortfalls.length,
    replaced_non_backup: others,
  };
}

function copyMasters(db, source) {
  const account = db.prepare("INSERT OR IGNORE INTO accounting_accounts (account_code,account_name,level_name,parent_code,account_status,description,account_type,account_subtype,is_group,counter_account_code,legacy_user_id,legacy_date,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'manual')");
  const item = db.prepare("INSERT OR IGNORE INTO accounting_items (item_code,item_name,item_type,debit_sales_code,credit_sales_code,debit_purchase_code,credit_purchase_code,description,source) VALUES (?,?,?,?,?,?,?,?, 'manual')");
  const supplier = db.prepare("INSERT OR IGNORE INTO accounting_suppliers (supplier_code,supplier_name,address,origin,description,source) VALUES (?,?,?,?,?, 'manual')");
  const added = { accounts: 0, items: 0, suppliers: 0 };
  for (const row of source.accounts) added.accounts += number(account.run(accountCode(row.noRek), text(row.nama), text(row.tingkat), row.induk ? accountCode(row.induk) : '', text(row.status), text(row.keterangan), text(row.tipe), text(row.subtipe), number(row.kelompok) ? 1 : 0, row.lawanRek ? accountCode(row.lawanRek) : '', text(row.userID), text(row.tanggal)).changes);
  for (const row of source.items) added.items += number(item.run(text(row.kode), text(row.nama), text(row.JenisBarang), row.KodeDebetPenjualan ? accountCode(row.KodeDebetPenjualan) : '', row.KodeKreditPenjualan ? accountCode(row.KodeKreditPenjualan) : '', row.KodeDebetPembelian ? accountCode(row.KodeDebetPembelian) : '', row.KodeKreditPembelian ? accountCode(row.KodeKreditPembelian) : '', text(row.Keterangan)).changes);
  for (const row of source.suppliers) added.suppliers += number(supplier.run(text(row.kode), text(row.nama), text(row.alamat), text(row.asal), text(row.keterangan)).changes);
  return added;
}

function deleteTargetRange(db) {
  const deleteIn = (table, column, ids) => { for (let i = 0; i < ids.length; i += 500) { const part = ids.slice(i, i + 500); db.prepare(`DELETE FROM ${table} WHERE ${column} IN (${placeholders(part)})`).run(...part); } };
  const pibIds = db.prepare('SELECT id FROM accounting_pib_transactions WHERE transaction_date>=? AND transaction_date<?').all(START, END).map(row => row.id);
  deleteIn('accounting_pib_lines', 'pib_id', pibIds); deleteIn('accounting_pib_transactions', 'id', pibIds);
  const invoiceIds = db.prepare('SELECT id FROM accounting_invoices WHERE transaction_date>=? AND transaction_date<?').all(START, END).map(row => row.id);
  deleteIn('accounting_invoice_lines', 'invoice_id', invoiceIds); deleteIn('accounting_invoices', 'id', invoiceIds);
  const docIds = db.prepare("SELECT id FROM accounting_inventory_documents WHERE (transaction_date>=? AND transaction_date<?) OR description IN ('__LEGACY_FIFO_OPENING__','__LEGACY_FIFO_SHORTFALL__')").all(START, END).map(row => row.id);
  db.exec('DELETE FROM accounting_inventory_fifo_allocations');
  db.exec('DELETE FROM accounting_inventory_fifo_batches');
  for (const table of ['accounting_inventory_document_extra_lines', 'accounting_inventory_document_item_journals', 'accounting_inventory_document_journal_overrides']) {
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table)) deleteIn(table, 'document_id', docIds);
  }
  deleteIn('accounting_inventory_document_lines', 'document_id', docIds); deleteIn('accounting_inventory_documents', 'id', docIds);
  db.prepare("DELETE FROM accounting_journal_lines WHERE journal_id IN (SELECT id FROM accounting_journal_entries WHERE voucher_number='SYS-FIFO-20260131')").run();
  db.prepare("DELETE FROM accounting_journal_entries WHERE voucher_number='SYS-FIFO-20260131'").run();
  const journalIds = db.prepare('SELECT id FROM accounting_journal_entries WHERE transaction_date>=? AND transaction_date<?').all(START, END).map(row => row.id);
  deleteIn('accounting_journal_lines', 'journal_id', journalIds);
  db.prepare('DELETE FROM accounting_journal_entries WHERE transaction_date>=? AND transaction_date<?').run(START, END);
  db.prepare('DELETE FROM accounting_import_audits WHERE source_name=?').run(SOURCE_NAME);
}

function insertJournals(db, source) {
  const header = db.prepare("INSERT INTO accounting_journal_entries (voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,source) VALUES (?,?,?,?,?,?, 'manual')");
  const line = db.prepare('INSERT INTO accounting_journal_lines (journal_id,account_code,description,debit,credit,legacy_line_id,legacy_timestamp) VALUES (?,?,?,?,?,?,?)');
  const ids = new Map();
  for (const row of source.journals) ids.set(text(row.noBukti), Number(header.run(`2026/${text(row.noBukti)}`, sqlDate(row.tanggal), text(row.uraian), number(row.jumlah), text(row.jenis), text(row.userID)).lastInsertRowid));
  for (const row of source.lines) {
    const journalId = ids.get(text(row.noBukti)), debit = number(row.debet), credit = number(row.kredit);
    if (!journalId) throw new Error(`Jurnal target tidak ditemukan untuk ${text(row.noBukti)}.`);
    if (!debit && !credit) continue;
    if (debit && credit) throw new Error(`Detail jurnal memiliki dua sisi: ${text(row.noBukti)}.`);
    line.run(journalId, accountCode(row.noRek), text(row.Keterangan), debit, credit, null, text(row.waktu));
  }
  return ids;
}

function insertFifoOpening(db, shortfalls) {
  const opening = legacyOpeningRows(db).map(row => ({ ...row, description: '__LEGACY_FIFO_OPENING__' }));
  for (const row of shortfalls) opening.push({ item_code: row.item_code, quantity: number(row.shortage), value: number(row.shortage) * number(row.unit_price), description: '__LEGACY_FIFO_SHORTFALL__' });
  if (!opening.length) return { documents: 0, shortfalls: 0 };
  const journalId = Number(db.prepare("INSERT INTO accounting_journal_entries (voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,source) VALUES ('SYS-FIFO-20260131','1900-01-01','__LEGACY_FIFO_OPENING__',0,'Saldo FIFO Sistem','system','manual')").run().lastInsertRowid);
  const doc = Number(db.prepare("INSERT INTO accounting_inventory_documents (document_number,transaction_date,transaction_kind,supplier_code,payment_mode,counter_account_code,description,reference_number,journal_id,created_by) VALUES ('SYS-FIFO-20260131','1900-01-01','adjustment_in','','','','__LEGACY_FIFO_OPENING__','',?, 'system')").run(journalId).lastInsertRowid);
  const line = db.prepare('INSERT INTO accounting_inventory_document_lines (document_id,item_code,quantity,unit_price,total_amount) VALUES (?,?,?,?,?)');
  const batch = db.prepare('INSERT INTO accounting_inventory_fifo_batches (item_code,receipt_line_id,receipt_date,original_quantity,remaining_quantity,unit_cost) VALUES (?,?,?,?,?,?)');
  for (const row of opening) { const unit = row.value / row.quantity, lineId = Number(line.run(doc, row.item_code, row.quantity, unit, row.value).lastInsertRowid); batch.run(row.item_code, lineId, '1900-01-01', row.quantity, row.quantity, unit); }
  return { documents: opening.length, shortfalls: shortfalls.length };
}

function insertOperationalStock(db, source, journalIds) {
  const header = db.prepare('INSERT INTO accounting_inventory_documents (document_number,transaction_date,transaction_kind,supplier_code,payment_mode,counter_account_code,description,reference_number,journal_id,created_by) VALUES (?,?,?,?,?,?,?,?,?,?)');
  const line = db.prepare('INSERT INTO accounting_inventory_document_lines (document_id,item_code,quantity,unit_price,total_amount) VALUES (?,?,?,?,?)');
  const byVoucher = new Map();
  for (const row of source.inventory) {
    const voucher = text(row.noBukti), journalId = journalIds.get(voucher);
    if (!journalId) throw new Error(`Dokumen stok ${voucher} tidak memiliki jurnal target.`);
    const kind = number(row.tipeTransaksi) === 3 ? 'purchase' : 'sale';
    byVoucher.set(voucher, { id: Number(header.run(`2026/${voucher}`, sqlDate(row.Tanggal), kind, text(row.KodeSupplier), '', '', text(row.keterangan), '', journalId, 'import-2026').lastInsertRowid), date: sqlDate(row.Tanggal), kind });
  }
  const result = [];
  for (const row of source.inventoryLines) {
    const headerRow = byVoucher.get(text(row.noBukti));
    if (!headerRow) throw new Error(`Detail stok tanpa dokumen target: ${text(row.noBukti)}.`);
    const lineId = Number(line.run(headerRow.id, text(row.kodeBarang), number(row.jumlah), number(row.hargaSatuan), number(row.total)).lastInsertRowid);
    result.push({ lineId, ...headerRow, item_code: text(row.kodeBarang), quantity: number(row.jumlah), unit_price: number(row.hargaSatuan) });
  }
  return result;
}

function buildFifo(db, stockLines) {
  const batch = db.prepare('INSERT INTO accounting_inventory_fifo_batches (item_code,receipt_line_id,receipt_date,original_quantity,remaining_quantity,unit_cost) VALUES (?,?,?,?,?,?)');
  const update = db.prepare('UPDATE accounting_inventory_fifo_batches SET remaining_quantity=remaining_quantity-? WHERE id=?');
  const allocation = db.prepare('INSERT INTO accounting_inventory_fifo_allocations (issue_line_id,batch_id,quantity,unit_cost) VALUES (?,?,?,?)');
  const layersOf = db.prepare('SELECT id,remaining_quantity,unit_cost FROM accounting_inventory_fifo_batches WHERE item_code=? AND remaining_quantity>0.000001 AND receipt_date<=? ORDER BY receipt_date,id');
  for (const row of stockLines.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id || a.lineId - b.lineId)) {
    if (row.kind === 'purchase') { batch.run(row.item_code, row.lineId, row.date, row.quantity, row.quantity, row.unit_price); continue; }
    let required = row.quantity;
    for (const layer of layersOf.all(row.item_code, row.date)) {
      const used = Math.min(required, number(layer.remaining_quantity));
      if (used <= 0.000001) continue;
      update.run(used, layer.id); allocation.run(row.lineId, layer.id, used, number(layer.unit_cost));
      required -= used; if (required <= 0.000001) break;
    }
    if (required > 0.000001) throw new Error(`Stok ${row.item_code} tidak cukup saat membangun FIFO ${row.date}.`);
  }
}

function insertProfitJournals(db, rows) {
  const header = db.prepare("INSERT INTO accounting_journal_entries (voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,source) VALUES (?,?,?,?, 'Jurnal Umum', ?, 'manual')");
  const line = db.prepare('INSERT INTO accounting_journal_lines (journal_id,account_code,description,debit,credit) VALUES (?,?,?,?,?)');
  for (const row of rows) {
    const id = Number(header.run(row.voucher, row.date, row.description, row.amount, '888').lastInsertRowid);
    line.run(id, row.debit_account, row.description, row.amount, 0);
    line.run(id, row.credit_account, row.description, 0, row.amount);
  }
}

function insertMappings(db, rows, username) {
  let added = 0;
  const exists = db.prepare('SELECT 1 FROM accounting_report_mappings WHERE report_kind=? AND account_code=?');
  const insert = db.prepare("INSERT INTO accounting_report_mappings (report_kind,account_code,section_name,sort_order,enabled,updated_by,updated_at) VALUES (?,?,?,?,1,?,CURRENT_TIMESTAMP)");
  for (const row of rows) if (!exists.get(row.report_kind, row.account_code)) { insert.run(row.report_kind, row.account_code, row.section_name, row.sort_order, username); added++; }
  return added;
}

export function applyMigration(db, { user, dataDir }) {
  if (user?.role !== 'master') throw new Error('Migrasi data hanya dapat dijalankan akun master.');
  const plan = planMigration(db);
  if (!plan.can_apply) throw new Error(plan.blockers.join(' '));
  const data = loadData(), source = data.source_rows, expected = sourceAudit(source), shortfalls = fifoShortfalls(db, source);
  const folder = join(dataDir, 'accounting-backups');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const snapshot = join(folder, `sebelum-migrasi-data-2026-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${snapshot.replace(/'/g, "''")}'`);
  const fkBefore = new Set(db.prepare('PRAGMA foreign_key_check').all().map(row => `${row.table}:${row.rowid}:${row.parent}`));
  db.exec('PRAGMA foreign_keys=OFF');
  db.exec('BEGIN IMMEDIATE');
  try {
    const masters = copyMasters(db, source);
    deleteTargetRange(db);
    const journalIds = insertJournals(db, source);
    const opening = insertFifoOpening(db, shortfalls);
    buildFifo(db, insertOperationalStock(db, source, journalIds));
    const backupOnly = targetSummary(db);
    if (backupOnly.journals.total !== source.journals.length || backupOnly.lines.total !== expected.lines) throw new Error('Jumlah jurnal atau detail hasil migrasi tidak sesuai data sumber.');
    if (Math.abs(backupOnly.lines.debit - expected.debit) > 0.01 || Math.abs(backupOnly.lines.credit - expected.credit) > 0.01) throw new Error('Nominal debit/kredit hasil migrasi tidak sesuai data sumber.');
    if (backupOnly.documents !== source.inventory.length) throw new Error('Jumlah dokumen stok hasil migrasi tidak sesuai data sumber.');
    insertProfitJournals(db, data.profit_journals);
    const mappings = insertMappings(db, data.report_mappings, user?.username || '888');
    const fkNew = db.prepare('PRAGMA foreign_key_check').all().filter(row => !fkBefore.has(`${row.table}:${row.rowid}:${row.parent}`));
    if (fkNew.length) throw new Error(`Pemeriksaan relasi gagal (${fkNew.length} baris, misalnya ${fkNew.slice(0, 3).map(row => `${row.table} ${row.rowid} → ${row.parent}`).join('; ')}).`);
    const result = { applied_at: new Date().toISOString(), applied_by: user?.username || '', source: data.source, snapshot, masters_added: masters, fifo_opening: opening, profit_journals: data.profit_journals.length, mappings_added: mappings, result: targetSummary(db) };
    db.prepare('INSERT INTO accounting_import_audits (source_name,account_count,journal_count,journal_line_count,total_debit,total_credit,notes) VALUES (?,?,?,?,?,?,?)').run(SOURCE_NAME, source.accounts.length, source.journals.length, expected.lines, expected.debit, expected.credit, `Migrasi ${MIGRATION_KEY} oleh ${user?.username || '-'}: ${START} s.d. ${sqlDate(source.journals.at(-1).tanggal)} diganti dari backup 17-12-2026; Januari dipertahankan; ${shortfalls.length} kekurangan stok sumber diberi batch pembuka sistem; ${data.profit_journals.length} jurnal LABARUGI dihitung ulang; ${mappings} pemetaan laporan ditambah.`);
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify(result));
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    error.message = `${error.message} Tidak ada data yang diubah.`;
    throw error;
  } finally {
    try { db.exec('PRAGMA foreign_keys=ON'); } catch {}
  }
}
