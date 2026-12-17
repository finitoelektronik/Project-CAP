// Migrasi sekali jalan (tercatat): ganti jurnal & transaksi barang TAHUN 2026 Accounting Lite 2 (ADI) dengan
// isi backup baru adiperkasa2026.bak (cadangan ke-2 di berkas itu, 17-12-2026). Tahun 2021-2025 tidak disentuh.
//
// Persiapan: restore cadangan ke-2 berkas .bak ke database staging, misalnya
//   RESTORE DATABASE [ADI_Accounting_2026_Staging_20261217] FROM DISK=N'C:\Work\Backup\adiperkasa2026.bak' WITH FILE=2, MOVE ...
// Pemakaian:
//   node modules/accounting_lite_2/migrations/adi_import_2026_v2.mjs [--db=<berkas .db>] [--staging=<nama db>] [--apply]
// Tanpa --apply hanya ringkasan. Dengan --apply: salinan database dibuat di accounting-backups/ lebih dulu.
//
// Aturan sama dengan adi_import_v1 + adi_code_format_v1:
// - kode rekening sumber 2.2.2.2.2.4 diubah ke format database (2.2.2.3.3.4, segmen 4 & 5 diberi nol di depan);
// - nomor bukti "2026/<noBukti>", jurnal saldo awal "SA2026..." ditulis "SA_2026..." bertanggal 2026-01-01;
// - legacy_line_id = 2026*100000000 + id; debet/kredit negatif dipindah sisi; baris nol dilewati.
// - Rekening baru ditambahkan (persediaan 01.* bertipe HPP dijadikan Neraca); nama rekening yang berubah di
//   sumber ikut diperbarui; tipe/induk rekening lama tidak diubah. Barang & supplier: tambah atau perbarui.
// Hanya database modul yang disentuh; app.db tidak dibuka.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATION_KEY = 'accounting_lite_2_adi_import_2026_v2';
const YEAR = '2026';
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, ...rest] = arg.replace(/^--/, '').split('='); return [key, rest.length ? rest.join('=') : true]; }));
const target = args.db || join(process.cwd(), 'data', 'accounting-lite-2', 'accounting-lite-2.db');
const staging = args.staging || 'ADI_Accounting_2026_Staging_20261217';
const server = args.server || '(local)';
const sqlcmd = 'C:\\Program Files\\Microsoft SQL Server\\Client SDK\\ODBC\\170\\Tools\\Binn\\SQLCMD.EXE';

function runSql(query) {
  const result = spawnSync(sqlcmd, ['-S', server, '-d', staging, '-E', '-y', '0', '-w', '65535', '-f', '65001', '-Q', `SET NOCOUNT ON; ${query} FOR JSON PATH, INCLUDE_NULL_VALUES`], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 300000 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${staging}: ${result.stderr || result.stdout || 'sqlcmd gagal'}`);
  const raw = String(result.stdout || '').replace(/\r?\n/g, '').trim();
  return raw ? JSON.parse(raw) : [];
}
const iso = column => `CASE WHEN ${column} IS NULL THEN '' ELSE CONVERT(varchar(33),${column},126) END`;
const text = value => (value === null || value === undefined ? '' : String(value).trim());
const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
const key = value => text(value).toUpperCase();
const OLD = /^(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{2})\.(\d{4})$/;
const code = value => { const v = text(value), m = OLD.exec(v); return m ? `${m[1]}.${m[2]}.${m[3]}.0${m[4]}.0${m[5]}.${m[6]}` : v; };
const voucherOf = value => { const v = text(value), m = /^SA[ _-]?(\d{4})(.*)$/i.exec(v); return `${YEAR}/${m ? `SA_${m[1]}${m[2]}` : v}`; };
const isOpening = value => /^SA[ _-]?\d{4}/i.test(text(value));

const data = {
  accounts: runSql(`SELECT noRek,nama,tingkat,induk,status,keterangan,userID,${iso('tanggal')} tanggal,tipe,subtipe,CAST(kelompok AS int) kelompok,lawanRek FROM dbo.Rekening`),
  journals: runSql(`SELECT noBukti,uraian,jumlah,${iso('tanggal')} tanggal,userID,jenis FROM dbo.Transaksi WHERE YEAR(tanggal)=${YEAR}`),
  lines: runSql(`SELECT d.id,d.noBukti,d.Keterangan,d.noRek,d.debet,d.kredit,${iso('d.waktu')} waktu FROM dbo.DetailTransaksi d JOIN dbo.Transaksi t ON t.noBukti=d.noBukti WHERE YEAR(t.tanggal)=${YEAR}`),
  items: runSql('SELECT kode,nama,JenisBarang,KodeDebetPenjualan,KodeKreditPenjualan,KodeDebetPembelian,KodeKreditPembelian,Keterangan FROM dbo.Barang'),
  suppliers: runSql('SELECT kode,nama,alamat,asal,keterangan FROM dbo.Supplier'),
  inventory: runSql(`SELECT noBukti,BC23,noContainer,${iso('Tanggal')} Tanggal,KodeSupplier,kursTipe,kursValue,beaMasuk,totalAmount,totalPembelian,tipeTransaksi,keterangan FROM dbo.TransaksiBarang WHERE YEAR(Tanggal)=${YEAR}`),
  inventoryLines: runSql(`SELECT d.id,d.noBukti,d.kodeBarang,d.jumlah,d.hargaSatuan,d.total,d.kursTipe,d.kursValue FROM dbo.DetailTransaksiBarang d JOIN dbo.TransaksiBarang t ON t.noBukti=d.noBukti WHERE YEAR(t.Tanggal)=${YEAR}`),
};
const sourceTotals = data.lines.reduce((s, r) => ({ debit: s.debit + num(r.debet), credit: s.credit + num(r.kredit) }), { debit: 0, credit: 0 });

if (!existsSync(target)) throw new Error(`Database Accounting Lite 2 tidak ditemukan: ${target}`);
const db = new DatabaseSync(target);
try {
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON');
  const done = db.prepare('SELECT value FROM settings WHERE key=?').get(MIGRATION_KEY);
  if (done) throw new Error(`Migrasi ${MIGRATION_KEY} sudah pernah dijalankan. Tidak ada data yang diubah.`);
  const format = db.prepare('SELECT segment_lengths FROM accounting_account_code_settings WHERE id=1').get()?.segment_lengths;
  if (format !== '2.2.2.3.3.4') throw new Error(`Format kode database ${format}, bukan 2.2.2.3.3.4. Jalankan adi_code_format_v1 dulu.`);
  const existing = new Map(db.prepare('SELECT account_code,account_name FROM accounting_accounts').all().map(r => [r.account_code, r.account_name]));
  const newAccounts = data.accounts.filter(r => !existing.has(code(r.noRek)));
  const renamed = data.accounts.filter(r => existing.has(code(r.noRek)) && existing.get(code(r.noRek)) !== text(r.nama));
  const current = db.prepare(`SELECT COUNT(*) n FROM accounting_journal_entries WHERE substr(transaction_date,1,4)='${YEAR}'`).get().n;
  const summary = {
    target, staging, journals_source: data.journals.length, lines_source: data.lines.length,
    debit_source: Math.round(sourceTotals.debit * 100) / 100, credit_source: Math.round(sourceTotals.credit * 100) / 100,
    journals_current_2026: Number(current), new_accounts: newAccounts.map(r => `${code(r.noRek)} ${text(r.nama)}`), renamed_accounts: renamed.length,
    inventory_source: data.inventory.length, inventory_lines_source: data.inventoryLines.length,
  };
  if (!args.apply) { console.log(JSON.stringify({ dry_run: true, ...summary }, null, 1)); process.exit(0); }

  const folder = join(dirname(target), 'accounting-backups');
  if (!existsSync(folder)) mkdirSync(folder, { recursive: true });
  const backup = join(folder, `sebelum-impor-2026-v2-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
  db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
  if (!existsSync(backup)) throw new Error('Salinan cadangan gagal dibuat. Tidak ada data yang diubah.');

  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  const result = { backup, deleted: {}, inserted: {} };
  db.exec('BEGIN IMMEDIATE');
  try {
    // 1. Rekening: tambah yang baru, perbarui nama yang berubah.
    const addAccount = db.prepare("INSERT INTO accounting_accounts (account_code,account_name,level_name,parent_code,account_status,description,account_type,account_subtype,is_group,counter_account_code,legacy_user_id,legacy_date,source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'legacy')");
    for (const r of newAccounts) {
      const c = code(r.noRek), counter = text(r.lawanRek);
      addAccount.run(c, text(r.nama), text(r.tingkat), code(r.induk), text(r.status), text(r.keterangan), c.startsWith('01.') && text(r.tipe) === 'HPP' ? 'Neraca' : text(r.tipe), text(r.subtipe), num(r.kelompok) ? 1 : 0, /tidak ada/i.test(counter) ? '' : code(counter), text(r.userID), text(r.tanggal).replace('T', ' ').slice(0, 23));
    }
    const rename = db.prepare('UPDATE accounting_accounts SET account_name=?,updated_at=CURRENT_TIMESTAMP WHERE account_code=?');
    for (const r of renamed) rename.run(text(r.nama), code(r.noRek));
    result.inserted.accounts = newAccounts.length; result.renamed_accounts = renamed.length;
    // 2. Barang & supplier: tambah atau perbarui (kode rekening barang ikut format baru).
    for (const table of ['accounting_legacy_items', 'accounting_items']) {
      const up = db.prepare(`INSERT INTO ${table} (item_code,item_name,item_type,debit_sales_code,credit_sales_code,debit_purchase_code,credit_purchase_code,description) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(item_code) DO UPDATE SET item_name=excluded.item_name,item_type=excluded.item_type,debit_sales_code=excluded.debit_sales_code,credit_sales_code=excluded.credit_sales_code,debit_purchase_code=excluded.debit_purchase_code,credit_purchase_code=excluded.credit_purchase_code,description=excluded.description`);
      for (const r of data.items) up.run(text(r.kode), text(r.nama), text(r.JenisBarang), code(r.KodeDebetPenjualan), code(r.KodeKreditPenjualan), code(r.KodeDebetPembelian), code(r.KodeKreditPembelian), text(r.Keterangan));
    }
    for (const table of ['accounting_legacy_suppliers', 'accounting_suppliers']) {
      const up = db.prepare(`INSERT INTO ${table} (supplier_code,supplier_name,address,origin,description) VALUES (?,?,?,?,?) ON CONFLICT(supplier_code) DO UPDATE SET supplier_name=excluded.supplier_name,address=excluded.address,origin=excluded.origin,description=excluded.description`);
      for (const r of data.suppliers) up.run(text(r.kode), text(r.nama), text(r.alamat), text(r.asal), text(r.keterangan));
    }
    // 3. Hapus data 2026 lama (anak lebih dulu).
    const yearJournals = `SELECT id FROM accounting_journal_entries WHERE substr(transaction_date,1,4)='${YEAR}'`;
    const yearInventory = `SELECT voucher_number FROM accounting_legacy_inventory_transactions WHERE substr(transaction_date,1,4)='${YEAR}'`;
    result.deleted.journal_lines = Number(db.prepare(`DELETE FROM accounting_journal_lines WHERE journal_id IN (${yearJournals})`).run().changes);
    result.deleted.journals = Number(db.prepare(`DELETE FROM accounting_journal_entries WHERE substr(transaction_date,1,4)='${YEAR}'`).run().changes);
    result.deleted.inventory_lines = Number(db.prepare(`DELETE FROM accounting_legacy_inventory_lines WHERE voucher_number IN (${yearInventory})`).run().changes);
    result.deleted.inventory = Number(db.prepare(`DELETE FROM accounting_legacy_inventory_transactions WHERE substr(transaction_date,1,4)='${YEAR}'`).run().changes);
    // 4. Jurnal 2026 baru.
    const journal = db.prepare("INSERT INTO accounting_journal_entries (voucher_number,transaction_date,description,amount,transaction_type,legacy_user_id,source,created_at,updated_at) VALUES (?,?,?,?,?,?,'legacy',?,?)");
    const line = db.prepare('INSERT INTO accounting_journal_lines (journal_id,account_code,description,debit,credit,legacy_line_id,legacy_timestamp,created_at) VALUES (?,?,?,?,?,?,?,?)');
    const ids = new Map();
    for (const r of data.journals) ids.set(key(r.noBukti), Number(journal.run(voucherOf(r.noBukti), isOpening(r.noBukti) ? `${YEAR}-01-01` : text(r.tanggal).slice(0, 10), text(r.uraian), num(r.jumlah), text(r.jenis), text(r.userID), now, now).lastInsertRowid));
    let debit = 0, credit = 0, lines = 0, skipped = 0;
    for (const r of data.lines) {
      let d = num(r.debet), c = num(r.kredit);
      if (d < 0 || c < 0) [d, c] = [Math.max(d, 0) + Math.max(-c, 0), Math.max(c, 0) + Math.max(-d, 0)];
      if (d > 0 && c > 0) { const net = d - c; [d, c] = net >= 0 ? [net, 0] : [0, -net]; }
      if (d === 0 && c === 0) { skipped++; continue; }
      line.run(ids.get(key(r.noBukti)), code(r.noRek), text(r.Keterangan), d, c, Number(YEAR) * 100000000 + Number(r.id), text(r.waktu).replace('T', ' ').slice(0, 23), now);
      debit += d; credit += c; lines++;
    }
    result.inserted.journals = data.journals.length; result.inserted.journal_lines = lines; result.zero_lines_skipped = skipped;
    // 5. Transaksi barang 2026 baru.
    const inv = db.prepare('INSERT INTO accounting_legacy_inventory_transactions (voucher_number,bc23,container_number,transaction_date,supplier_code,exchange_type,exchange_value,import_duty,total_amount,total_purchase,transaction_type,description) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    for (const r of data.inventory) inv.run(voucherOf(r.noBukti), text(r.BC23), text(r.noContainer), text(r.Tanggal).slice(0, 10), text(r.KodeSupplier), text(r.kursTipe), num(r.kursValue), num(r.beaMasuk), num(r.totalAmount), num(r.totalPembelian), r.tipeTransaksi === null || r.tipeTransaksi === undefined ? null : Number(r.tipeTransaksi), text(r.keterangan));
    const invLine = db.prepare('INSERT INTO accounting_legacy_inventory_lines (legacy_line_id,voucher_number,item_code,quantity,unit_price,total,exchange_type,exchange_value) VALUES (?,?,?,?,?,?,?,?)');
    for (const r of data.inventoryLines) invLine.run(Number(r.id) || 0, voucherOf(r.noBukti), text(r.kodeBarang), num(r.jumlah), num(r.hargaSatuan), num(r.total), text(r.kursTipe), num(r.kursValue));
    result.inserted.inventory = data.inventory.length; result.inserted.inventory_lines = data.inventoryLines.length;
    // 6. Pemeriksaan & catatan.
    if (Math.abs(debit - credit) > 0.01) throw new Error(`Jurnal 2026 tidak seimbang (debit ${debit}, kredit ${credit}).`);
    if (Math.abs(debit - Math.max(sourceTotals.debit, 0)) > 0.01 && !data.lines.some(r => num(r.debet) < 0 || num(r.kredit) < 0)) throw new Error('Total debit berbeda dengan sumber.');
    const problems = db.prepare('PRAGMA foreign_key_check').all();
    if (problems.length) throw new Error(`Referensi tidak valid: ${JSON.stringify(problems.slice(0, 3))}`);
    result.totals = { debit: Math.round(debit * 100) / 100, credit: Math.round(credit * 100) / 100 };
    db.prepare("INSERT OR REPLACE INTO accounting_import_audits (source_name,account_count,journal_count,journal_line_count,total_debit,total_credit,notes) VALUES (?,?,?,?,?,?,?)").run(`ADI${YEAR}/adiperkasa2026.bak#2-20261217`, data.accounts.length, data.journals.length, lines, debit, credit, `Jurnal ${YEAR} diganti dari ${staging} (cadangan ke-2 adiperkasa2026.bak, 17-12-2026); ${result.deleted.journals} jurnal lama dihapus. Salinan sebelum: ${backup}`);
    db.prepare('INSERT INTO settings (key,value) VALUES (?,?)').run(MIGRATION_KEY, JSON.stringify({ applied_at: new Date().toISOString(), staging, backup, deleted: result.deleted, inserted: result.inserted, new_accounts: summary.new_accounts }));
    db.exec('COMMIT');
  } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
  console.log(JSON.stringify({ applied: true, ...summary, ...result }, null, 1));
} finally { db.close(); }
