// Migrasi sekali jalan (tercatat): konversi database akuntansi ADI (PT. Adi Perkasa Indotama) dari backup
// SQL Server lama ke database Accounting Lite 2 (data/accounting-lite-2/accounting-lite-2.db).
//
// Bukan kode server: dijalankan manual satu kali, lalu tercatat di settings modul (MIGRATION_KEY) dan
// accounting_import_audits. Menjalankan ulang ditolak kecuali dengan --force pada database yang sama.
//
// Persiapan (SQL Server lokal): restore setiap .bak sebagai database staging, misalnya
//   RESTORE DATABASE [ADI_Accounting_2025_Staging] FROM DISK=N'C:\Work\Backup\adiperkasa2025.bak' WITH MOVE ...
// Pemakaian:
//   node modules/accounting_lite_2/migrations/adi_import_v1.mjs [--db=<berkas .db>] [--server=(local)] [--apply]
// Tanpa --apply hanya ringkasan (dry run). Dengan --apply: salinan database dibuat lebih dulu di
// data/accounting-lite-2/accounting-backups/, lalu rekening & data akuntansi Accounting Lite 2 DIGANTI data ADI.
// Hanya tabel accounting_* dan settings di database modul yang disentuh; app.db tidak dibuka.
//
// Aturan konversi:
// - Sumber per tahun: backup 2021 memuat buku 2021 dan 2022; backup lain memuat tahunnya sendiri. Baris yang
//   tanggalnya di luar tahun sumber dilewati (dilaporkan), karena buku tahun itu ada di backup tahunnya.
// - Nomor bukti diberi awalan tahun ("2025/<noBukti>") agar tidak bentrok lintas tahun (sama seperti impor
//   Cahaya). Jurnal saldo awal "SA2025", "SA2025/BB-IRON", "SA_2023/BB" ditulis seragam "SA_2025..." dan
//   bertanggal 1 Januari, sehingga dikenali laporan: SA agregat = saldo awal, SA rincian ("SA_2025/...")
//   = rincian audit/kartu barang yang tidak dijumlahkan lagi di Neraca.
// - legacy_line_id = tahun*100000000 + id DetailTransaksi (id lama unik per database, tidak lintas tahun).
// - Nilai debet/kredit negatif dipindah ke sisi lawan; baris bernilai nol dilewati.
// - Rekening: gabungan semua tahun, nama/atribut dari tahun terbaru. Rekening persediaan (kode 01.*) yang di
//   sumber bertipe "HPP" dijadikan "Neraca" karena di CAP tipe menentukan laporan (Neraca vs Laba Rugi).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATION_KEY = 'accounting_lite_2_adi_import_v1';
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
const ROOT = process.cwd();
const target = args.db || join(ROOT, 'data', 'accounting-lite-2', 'accounting-lite-2.db');
const server = args.server || '(local)';
const SOURCES = [
  { database: 'ADI_Accounting_2021_Staging', file: 'adiperkasa2021.bak', years: ['2021', '2022'] },
  { database: 'ADI_Accounting_2023_Staging', file: 'adiperkasa2023.bak', years: ['2023'] },
  { database: 'ADI_Accounting_2024_Staging', file: 'adiperkasa2024.bak', years: ['2024'] },
  { database: 'ADI_Accounting_2025_Staging', file: 'adiperkasa2025.bak', years: ['2025'] },
  { database: 'ADI_Accounting_2026_Staging', file: 'adiperkasa2026.bak', years: ['2026'] },
];
const sqlcmd = 'C:\\Program Files\\Microsoft SQL Server\\Client SDK\\ODBC\\170\\Tools\\Binn\\SQLCMD.EXE';

function runSql(database, query) {
  const result = spawnSync(sqlcmd, ['-S', server, '-d', database, '-E', '-y', '0', '-w', '65535', '-f', '65001', '-Q', `SET NOCOUNT ON; ${query}`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 300000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${database}: ${result.stderr || result.stdout || 'sqlcmd gagal'}`);
  const raw = String(result.stdout || '').replace(/\r?\n/g, '').trim();
  return raw ? JSON.parse(raw) : [];
}
const iso = column => `CASE WHEN ${column} IS NULL THEN '' ELSE CONVERT(varchar(33),${column},126) END`;
function readSource(source) {
  const q = sql => runSql(source.database, `${sql} FOR JSON PATH, INCLUDE_NULL_VALUES`);
  return {
    accounts: q(`SELECT noRek,nama,tingkat,induk,status,keterangan,userID,${iso('tanggal')} tanggal,tipe,subtipe,CAST(kelompok AS int) kelompok,lawanRek FROM dbo.Rekening`),
    journals: q(`SELECT noBukti,uraian,jumlah,${iso('tanggal')} tanggal,userID,jenis FROM dbo.Transaksi`),
    lines: q(`SELECT id,noBukti,Keterangan,noRek,debet,kredit,${iso('waktu')} waktu FROM dbo.DetailTransaksi`),
    items: q('SELECT kode,nama,JenisBarang,KodeDebetPenjualan,KodeKreditPenjualan,KodeDebetPembelian,KodeKreditPembelian,Keterangan FROM dbo.Barang'),
    suppliers: q('SELECT kode,nama,alamat,asal,keterangan FROM dbo.Supplier'),
    inventory: q(`SELECT noBukti,BC23,noContainer,${iso('Tanggal')} Tanggal,KodeSupplier,kursTipe,kursValue,beaMasuk,totalAmount,totalPembelian,tipeTransaksi,keterangan FROM dbo.TransaksiBarang`),
    inventoryLines: q('SELECT id,noBukti,kodeBarang,jumlah,hargaSatuan,total,kursTipe,kursValue FROM dbo.DetailTransaksiBarang'),
  };
}

const text = value => (value === null || value === undefined ? '' : String(value).trim());
const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const key = value => text(value).toUpperCase();
const yearOf = value => text(value).slice(0, 4);
// "SA2025", "SA 2025", "SA_2025/BB" → "SA_2025", "SA_2025/BB"; nomor lain apa adanya.
export function normalizedVoucher(value) {
  const voucher = text(value), match = /^SA[ _-]?(\d{4})(.*)$/i.exec(voucher);
  return match ? `SA_${match[1]}${match[2]}` : voucher;
}
const isOpening = voucher => /^SA_\d{4}/.test(voucher);

function convert(sources) {
  const accounts = new Map(), items = new Map(), suppliers = new Map(), years = [], skipped = [], adjustments = [];
  for (const source of sources) {
    const data = source.data;
    for (const row of data.accounts) accounts.set(text(row.noRek), row);
    for (const row of data.items) items.set(key(row.kode), row);
    for (const row of data.suppliers) suppliers.set(key(row.kode), row);
    for (const year of source.years) {
      const journals = data.journals.filter(row => yearOf(row.tanggal) === year);
      const vouchers = new Set(journals.map(row => key(row.noBukti)));
      const lines = data.lines.filter(row => vouchers.has(key(row.noBukti)));
      const inventory = data.inventory.filter(row => yearOf(row.Tanggal) === year);
      const inventoryVouchers = new Set(inventory.map(row => key(row.noBukti)));
      const inventoryLines = data.inventoryLines.filter(row => inventoryVouchers.has(key(row.noBukti)));
      years.push({ year, source, journals, lines, inventory, inventoryLines });
    }
    const outside = data.journals.filter(row => !source.years.includes(yearOf(row.tanggal)));
    for (const row of outside) skipped.push(`${source.file}: Transaksi ${text(row.noBukti)} bertanggal ${text(row.tanggal).slice(0, 10)} di luar tahun ${source.years.join('/')}`);
    const outsideInventory = data.inventory.filter(row => !source.years.includes(yearOf(row.Tanggal)));
    for (const row of outsideInventory) skipped.push(`${source.file}: TransaksiBarang ${text(row.noBukti)} bertanggal ${text(row.Tanggal).slice(0, 10)} di luar tahun ${source.years.join('/')}`);
  }
  for (const entry of years) {
    const sums = entry.lines.reduce((sum, row) => ({ debit: sum.debit + num(row.debet), credit: sum.credit + num(row.kredit) }), { debit: 0, credit: 0 });
    entry.totals = sums;
    const byVoucher = new Map();
    for (const row of entry.lines) byVoucher.set(key(row.noBukti), (byVoucher.get(key(row.noBukti)) || 0) + num(row.debet) - num(row.kredit));
    entry.unbalanced = [...byVoucher].filter(([, diff]) => Math.abs(diff) >= 0.005).map(([voucher, diff]) => ({ voucher, diff: Math.round(diff * 100) / 100 }));
  }
  return { accounts, items, suppliers, years, skipped, adjustments };
}

function snapshot(db, file) {
  const folder = join(file, '..', 'accounting-backups');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const out = join(folder, `sebelum-impor-adi-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`);
  return out;
}

function apply(db, converted) {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const result = { years: {}, accounts: 0, reclassified: 0, items: 0, suppliers: 0, negative_lines: 0, zero_lines: 0 };
  db.exec('PRAGMA foreign_keys=ON');
  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Kosongkan data akuntansi modul (rekening salinan Cahaya ikut dihapus atas persetujuan pemilik).
    const clear = ['accounting_inventory_fifo_allocations', 'accounting_inventory_fifo_batches', 'accounting_inventory_document_item_journals', 'accounting_inventory_document_extra_lines', 'accounting_inventory_document_lines', 'accounting_inventory_documents', 'accounting_invoice_lines', 'accounting_invoices', 'accounting_pib_lines', 'accounting_pib_transactions', 'accounting_year_close_request_lines', 'accounting_year_close_requests', 'accounting_year_closings', 'accounting_journal_year_locks', 'accounting_journal_lines', 'accounting_journal_entries', 'accounting_journal_archives', 'accounting_legacy_inventory_lines', 'accounting_legacy_inventory_transactions', 'accounting_legacy_items', 'accounting_legacy_suppliers', 'accounting_supplier_payable_mappings', 'accounting_items', 'accounting_suppliers', 'accounting_report_mappings', 'accounting_report_special_lines', 'accounting_annual_account_metadata', 'accounting_account_audit', 'accounting_import_audits', 'accounting_accounts'];
    const existing = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
    result.cleared = {};
    for (const name of clear) if (existing.has(name)) result.cleared[name] = Number(db.prepare(`DELETE FROM "${name}"`).run().changes);

    // 2. Rekening.
    const account = db.prepare("INSERT INTO accounting_accounts (account_code,account_name,level_name,parent_code,account_status,description,account_type,account_subtype,is_group,counter_account_code,legacy_user_id,legacy_date,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'legacy')");
    for (const [code, row] of [...converted.accounts].sort((a, b) => a[0].localeCompare(b[0]))) {
      let type = text(row.tipe);
      if (code.startsWith('01.') && type === 'HPP') { type = 'Neraca'; result.reclassified++; }
      const counter = text(row.lawanRek);
      account.run(code, text(row.nama), text(row.tingkat), text(row.induk), text(row.status), text(row.keterangan), type, text(row.subtipe), num(row.kelompok) ? 1 : 0, /tidak ada/i.test(counter) ? '' : counter, text(row.userID), text(row.tanggal).replace('T', ' ').slice(0, 23));
      result.accounts++;
    }
    // 3. Barang & supplier (tabel lama untuk kartu stok, tabel CAP untuk cadangan SQL Server 2008).
    const legacyItem = db.prepare('INSERT INTO accounting_legacy_items (item_code,item_name,item_type,debit_sales_code,credit_sales_code,debit_purchase_code,credit_purchase_code,description) VALUES (?,?,?,?,?,?,?,?)');
    const capItem = db.prepare('INSERT INTO accounting_items (item_code,item_name,item_type,debit_sales_code,credit_sales_code,debit_purchase_code,credit_purchase_code,description) VALUES (?,?,?,?,?,?,?,?)');
    for (const row of converted.items.values()) { const values = [text(row.kode), text(row.nama), text(row.JenisBarang), text(row.KodeDebetPenjualan), text(row.KodeKreditPenjualan), text(row.KodeDebetPembelian), text(row.KodeKreditPembelian), text(row.Keterangan)]; legacyItem.run(...values); capItem.run(...values); result.items++; }
    const legacySupplier = db.prepare('INSERT INTO accounting_legacy_suppliers (supplier_code,supplier_name,address,origin,description) VALUES (?,?,?,?,?)');
    const capSupplier = db.prepare('INSERT INTO accounting_suppliers (supplier_code,supplier_name,address,origin,description) VALUES (?,?,?,?,?)');
    for (const row of converted.suppliers.values()) { const values = [text(row.kode), text(row.nama), text(row.alamat), text(row.asal), text(row.keterangan)]; legacySupplier.run(...values); capSupplier.run(...values); result.suppliers++; }

    // 4. Jurnal per tahun.
    const journal = db.prepare("INSERT INTO accounting_journal_entries (voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,source,created_at,updated_at) VALUES (?,?,?,?,?,?,'legacy',?,?)");
    const line = db.prepare('INSERT INTO accounting_journal_lines (journal_id,account_code,description,debit,credit,legacy_line_id,legacy_timestamp,created_at) VALUES (?,?,?,?,?,?,?,?)');
    const inventory = db.prepare('INSERT INTO accounting_legacy_inventory_transactions (voucher_number,bc23,container_number,transaction_date,supplier_code,exchange_type,exchange_value,import_duty,total_amount,total_purchase,transaction_type,description) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    const inventoryLine = db.prepare('INSERT INTO accounting_legacy_inventory_lines (legacy_line_id,voucher_number,item_code,quantity,unit_price,total,exchange_type,exchange_value) VALUES (?,?,?,?,?,?,?,?)');
    const audit = db.prepare('INSERT INTO accounting_import_audits (source_name,account_count,journal_count,journal_line_count,total_debit,total_credit,notes) VALUES (?,?,?,?,?,?,?)');
    for (const entry of converted.years) {
      const { year } = entry, ids = new Map();
      let debit = 0, credit = 0, count = 0;
      for (const row of entry.journals) {
        const original = text(row.noBukti), normalized = normalizedVoucher(original), voucher = `${year}/${normalized}`;
        const date = isOpening(normalized) ? `${year}-01-01` : text(row.tanggal).slice(0, 10);
        const id = Number(journal.run(voucher, date, text(row.uraian), num(row.jumlah), text(row.jenis), text(row.userID), now, now).lastInsertRowid);
        ids.set(key(original), id);
      }
      for (const row of entry.lines) {
        let d = num(row.debet), c = num(row.kredit);
        if (d < 0 || c < 0) { result.negative_lines++; [d, c] = [Math.max(d, 0) + Math.max(-c, 0), Math.max(c, 0) + Math.max(-d, 0)]; }
        if (d === 0 && c === 0) { result.zero_lines++; continue; }
        if (d > 0 && c > 0) { const net = d - c; [d, c] = net >= 0 ? [net, 0] : [0, -net]; if (d === 0 && c === 0) { result.zero_lines++; continue; } }
        const journalId = ids.get(key(row.noBukti));
        line.run(journalId, text(row.noRek), text(row.Keterangan), d, c, Number(year) * 100000000 + Number(row.id), text(row.waktu).replace('T', ' ').slice(0, 23), now);
        debit += d; credit += c; count++;
      }
      for (const row of entry.inventory) {
        const voucher = `${year}/${normalizedVoucher(row.noBukti)}`;
        inventory.run(voucher, text(row.BC23), text(row.noContainer), text(row.Tanggal).slice(0, 10), text(row.KodeSupplier), text(row.kursTipe), num(row.kursValue), num(row.beaMasuk), num(row.totalAmount), num(row.totalPembelian), row.tipeTransaksi === null || row.tipeTransaksi === undefined ? null : Number(row.tipeTransaksi), text(row.keterangan));
      }
      for (const row of entry.inventoryLines) inventoryLine.run(Number(row.id) || 0, `${year}/${normalizedVoucher(row.noBukti)}`, text(row.kodeBarang), num(row.jumlah), num(row.hargaSatuan), num(row.total), text(row.kursTipe), num(row.kursValue));
      const notes = `Impor ADI ${year} dari ${entry.source.file} (${entry.source.database}); nomor bukti diprefiks ${year}/, jurnal SA ditulis SA_${year}... bertanggal ${year}-01-01.${entry.unbalanced.length ? ` Jurnal tidak seimbang di sumber: ${entry.unbalanced.map(item => `${item.voucher} (${item.diff})`).join(', ')}.` : ''}`;
      audit.run(`ADI${year}/${entry.source.file}`, converted.accounts.size, entry.journals.length, count, debit, credit, notes);
      result.years[year] = { journals: entry.journals.length, lines: count, debit: Math.round(debit * 100) / 100, credit: Math.round(credit * 100) / 100, inventory: entry.inventory.length, inventory_lines: entry.inventoryLines.length, unbalanced: entry.unbalanced };
    }
    // 5. Format kode rekening ADI: 2.2.2.2.2.4 (01.01.02.01.00.0000).
    if (existing.has('accounting_account_code_settings')) db.prepare("UPDATE accounting_account_code_settings SET segment_lengths='2.2.2.2.2.4',updated_by='adi-import-v1',updated_at=CURRENT_TIMESTAMP").run();
    const problems = db.prepare('PRAGMA foreign_key_check').all();
    if (problems.length) throw new Error(`Referensi tidak valid setelah impor: ${JSON.stringify(problems.slice(0, 3))}`);
    db.prepare('INSERT OR REPLACE INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify({ applied_at: new Date().toISOString(), years: Object.keys(result.years), skipped: converted.skipped }));
    db.exec('COMMIT');
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
  return result;
}

if (!existsSync(target)) throw new Error(`Database Accounting Lite 2 tidak ditemukan: ${target}`);
for (const source of SOURCES) source.data = readSource(source);
const converted = convert(SOURCES);
const summary = { target, accounts: converted.accounts.size, items: converted.items.size, suppliers: converted.suppliers.size, skipped: converted.skipped, years: converted.years.map(entry => ({ year: entry.year, source: entry.source.file, journals: entry.journals.length, lines: entry.lines.length, inventory: entry.inventory.length, debit: Math.round(entry.totals.debit * 100) / 100, credit: Math.round(entry.totals.credit * 100) / 100, unbalanced: entry.unbalanced })) };
if (!args.apply) { console.log(JSON.stringify({ dry_run: true, ...summary }, null, 1)); process.exit(0); }
const db = new DatabaseSync(target);
try {
  db.exec('PRAGMA busy_timeout=5000');
  const done = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (done && !args.force) throw new Error(`Migrasi ${MIGRATION_KEY} sudah pernah dijalankan (${done.value.slice(0, 80)}). Tidak ada data yang diubah.`);
  const backup = snapshot(db, target);
  const result = apply(db, converted);
  console.log(JSON.stringify({ applied: true, backup, ...result, skipped: converted.skipped }, null, 1));
} finally { db.close(); }
