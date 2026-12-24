// Skema tabel milik modul Keuangan. Nama tabel, kolom, dan indeks sama dengan yang dulu dibuat app.mjs.
// Aman dijalankan berulang: pada database yang sudah berisi tabel ini tidak ada baris yang berubah.

// payment_log_id merujuk riwayat pembayaran milik modul Gaji gudang. Modul ini hanya menyimpan kolomnya.
const PETTY_CASH = `CREATE TABLE IF NOT EXISTS petty_cash_transactions (
  id INTEGER PRIMARY KEY,
  transaction_date TEXT NOT NULL,
  category TEXT NOT NULL,
  other_category TEXT NOT NULL DEFAULT '',
  person_name TEXT NOT NULL DEFAULT '',
  source_number TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL CHECK(amount>=0),
  source_file TEXT NOT NULL DEFAULT '',
  payment_log_id INTEGER REFERENCES payroll_payment_logs(id),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_petty_cash_transactions_date ON petty_cash_transactions(transaction_date);
CREATE INDEX IF NOT EXISTS idx_petty_cash_transactions_category ON petty_cash_transactions(category);`;

const OFFICE_STOCK = `CREATE TABLE IF NOT EXISTS office_stock_items (
  id INTEGER PRIMARY KEY,
  item_name TEXT NOT NULL UNIQUE,
  default_unit_price REAL NOT NULL DEFAULT 0 CHECK(default_unit_price>=0),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS office_stock_transactions (
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES office_stock_items(id),
  transaction_date TEXT NOT NULL,
  transaction_type TEXT NOT NULL CHECK(transaction_type IN ('in','out')),
  quantity REAL NOT NULL CHECK(quantity>0),
  unit_price REAL NOT NULL DEFAULT 0 CHECK(unit_price>=0),
  person_name TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_office_stock_transactions_item_date ON office_stock_transactions(item_id,transaction_date,id);
CREATE INDEX IF NOT EXISTS idx_office_stock_transactions_date ON office_stock_transactions(transaction_date,id);`;

const INITIAL_ITEMS = [
  ['SUPERPELL', 7500], ['CLING', 3500], ['SUNLIGHT', 16500], ['BANTEX', 15000], ['KERANJANG FILE', 15000],
  ['BOLPOIN HITAM', 2500], ['BOLPOIN MERAH', 2500], ['BOLPOIN BIRU', 2500], ['AMPLOP PUTIH', 145], ['AMPLOP COKLAT', 660],
  ['PENGGARIS BESI', 4500], ['NOTA K2', 4000], ['KWITANSI', 3000], ['GLUE STICK', 12000], ['SPIDOL KECIL', 2000],
  ['GUNTING', 10500], ['TIPE-X KERTAS', 9000], ['ISI STAPLES KECIL', 2000], ['ISI STAPLES BESAR', 3000],
  ['ISI CUTTER BESAR', 9000], ['STAPLES', 10000], ['BATERAI ABC', 2000], ['KLIP ATOM', 0],
];

// Kartu stok Excel awal: barang, tanggal, jenis, jumlah, harga satuan, nama.
const INITIAL_TRANSACTIONS = [
  ['SUPERPELL', '2026-10-04', 'in', 1, 7500, 'Saldo awal'], ['SUPERPELL', '2026-10-05', 'in', 4, 7500, ''],
  ['CLING', '2026-10-05', 'in', 3, 3500, ''],
  ['SUNLIGHT', '2026-10-05', 'in', 1, 16500, ''], ['SUNLIGHT', '2026-10-16', 'out', 1, 16500, 'Bella'],
  ['BANTEX', '2026-10-04', 'in', 4, 15000, 'Saldo awal'], ['BANTEX', '2026-10-05', 'in', 12, 15000, ''],
  ['KERANJANG FILE', '2026-10-05', 'in', 10, 15000, ''], ['KERANJANG FILE', '2026-10-05', 'out', 1, 10500, 'Bella'],
  ['BOLPOIN HITAM', '2026-10-04', 'in', 2, 2500, 'Saldo awal'], ['BOLPOIN HITAM', '2026-10-05', 'in', 36, 2500, ''], ['BOLPOIN HITAM', '2026-10-21', 'out', 1, 2500, 'Aster'],
  ['BOLPOIN MERAH', '2026-10-05', 'in', 3, 2500, ''],
  ['BOLPOIN BIRU', '2026-10-05', 'in', 5, 2500, ''], ['BOLPOIN BIRU', '2026-10-05', 'out', 1, 2500, 'Miftah'],
  ['AMPLOP PUTIH', '2026-10-05', 'in', 100, 145, ''], ['AMPLOP PUTIH', '2026-10-06', 'out', 100, 145, 'Aster'],
  ['AMPLOP COKLAT', '2026-10-05', 'in', 50, 660, ''],
  ['PENGGARIS BESI', '2026-10-05', 'in', 1, 4500, ''], ['PENGGARIS BESI', '2026-10-05', 'out', 1, 4500, 'Miftah'],
  ['NOTA K2', '2026-10-05', 'in', 2, 4000, ''],
  ['KWITANSI', '2026-10-05', 'in', 1, 3000, ''],
  ['GLUE STICK', '2026-10-05', 'in', 2, 12000, ''],
  ['SPIDOL KECIL', '2026-10-05', 'in', 3, 2000, ''],
  ['GUNTING', '2026-10-04', 'in', 2, 10500, 'Saldo awal'], ['GUNTING', '2026-10-13', 'out', 1, 10500, 'Resti'],
  ['TIPE-X KERTAS', '2026-10-04', 'in', 4, 9000, 'Saldo awal'],
  ['ISI STAPLES KECIL', '2026-10-04', 'in', 15, 2000, 'Saldo awal'], ['ISI STAPLES KECIL', '2026-10-13', 'out', 1, 2000, 'Resti'],
  ['ISI STAPLES BESAR', '2026-10-04', 'in', 11, 3000, 'Saldo awal'],
  ['ISI CUTTER BESAR', '2026-10-04', 'in', 9, 9000, 'Saldo awal'], ['ISI CUTTER BESAR', '2026-10-13', 'out', 3, 9000, 'Esty'],
  ['STAPLES', '2026-10-04', 'in', 1, 10000, 'Saldo awal'], ['STAPLES', '2026-10-13', 'out', 1, 10000, 'Resti'],
  ['BATERAI ABC', '2026-10-04', 'in', 12, 2000, 'Saldo awal'], ['BATERAI ABC', '2026-10-20', 'out', 1, 2000, 'Koko'], ['BATERAI ABC', '2026-10-21', 'out', 2, 2000, 'Resti'],
];

function seedOfficeStock(db) {
  const addItem = db.prepare('INSERT INTO office_stock_items (item_name,default_unit_price) VALUES (?,?)');
  const addTransaction = db.prepare("INSERT INTO office_stock_transactions (item_id,transaction_date,transaction_type,quantity,unit_price,person_name,notes) VALUES (?,?,?,?,?,?,'Impor kartu stok Excel')");
  const ids = new Map(INITIAL_ITEMS.map(([name, price]) => [name, addItem.run(name, price).lastInsertRowid]));
  for (const [name, ...values] of INITIAL_TRANSACTIONS) addTransaction.run(ids.get(name), ...values);
}

export function ensureSchema(db) {
  const exists = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  db.exec(PETTY_CASH);
  const columns = db.prepare('PRAGMA table_info(petty_cash_transactions)').all().map(column => column.name);
  if (!columns.includes('payment_log_id')) db.exec('ALTER TABLE petty_cash_transactions ADD COLUMN payment_log_id INTEGER');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_petty_cash_payment_log ON petty_cash_transactions(payment_log_id) WHERE payment_log_id IS NOT NULL');

  // Data awal hanya diisi bersamaan dengan pembuatan tabel. Tabel yang sudah ada, termasuk yang dibuat dan
  // diisi kode lama app.mjs pada start yang sama, tidak pernah diisi ulang.
  const fresh = !exists('office_stock_items') && !exists('office_stock_transactions');
  if (!fresh) { db.exec(OFFICE_STOCK); return { seeded: false }; }
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(OFFICE_STOCK);
    seedOfficeStock(db);
    db.exec('COMMIT');
  } catch (error) {
    // Koneksi dipakai bersama inti: jangan tinggalkan transaksi terbuka.
    try { db.exec('ROLLBACK'); } catch {}
    throw error;
  }
  return { seeded: true };
}
