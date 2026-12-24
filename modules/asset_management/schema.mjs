// Skema tabel milik modul Aset Perusahaan. Nama tabel, kolom, dan indeks sama dengan yang dulu dibuat app.mjs.
// Aman dijalankan berulang: pada database yang sudah sesuai tidak ada data maupun struktur yang berubah.

const sourceLinesTable = (name, clause = '') => `CREATE TABLE ${clause}${name} (
  id INTEGER PRIMARY KEY, journal_id INTEGER NOT NULL, journal_line_id INTEGER NOT NULL UNIQUE,
  transaction_date TEXT NOT NULL, voucher_number TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
  debit_amount REAL NOT NULL CHECK(debit_amount>=0), source_hash TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'unallocated'
    CHECK(status IN ('unallocated','partial','allocated','review','not_asset')),
  not_asset_reason TEXT NOT NULL DEFAULT '', synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;`;

const allocationsTable = (name, clause = '') => `CREATE TABLE ${clause}${name} (
  id INTEGER PRIMARY KEY, source_line_id INTEGER NOT NULL REFERENCES asset_source_lines(id), asset_id INTEGER NOT NULL REFERENCES assets(id),
  allocated_amount REAL NOT NULL CHECK(allocated_amount>=0), allocated_quantity REAL NOT NULL DEFAULT 1 CHECK(allocated_quantity>0),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','void')), notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, voided_by TEXT NOT NULL DEFAULT '', voided_at TEXT, void_reason TEXT NOT NULL DEFAULT '',
  UNIQUE(source_line_id,asset_id,status)
) STRICT;`;

const ASSET_COLUMNS = {
  brand: "TEXT NOT NULL DEFAULT ''",
  model: "TEXT NOT NULL DEFAULT ''",
  serial_number: "TEXT NOT NULL DEFAULT ''",
  supplier_reference: "TEXT NOT NULL DEFAULT ''",
  useful_life_months: 'INTEGER',
  damage_state: "TEXT NOT NULL DEFAULT ''",
  damage_reason: "TEXT NOT NULL DEFAULT ''",
  damage_reported_at: 'TEXT',
  replacement_asset_id: 'INTEGER',
};

// Versi awal modul menandai journal_id sebagai UNIQUE, padahal satu jurnal dapat memiliki beberapa baris aset.
// Tabel dibuat ulang tanpa aturan itu dengan seluruh isi antrian dan alokasi dipertahankan.
function migrateUniqueJournal(db) {
  const schema = String(db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='asset_source_lines'").get()?.sql || '');
  if (!/journal_id\s+INTEGER\s+NOT\s+NULL\s+UNIQUE/i.test(schema) && !/UNIQUE\s*\(\s*journal_id\s*\)/i.test(schema)) return false;
  const foreignKeys = Number(db.prepare('PRAGMA foreign_keys').get().foreign_keys);
  db.exec('PRAGMA foreign_keys=OFF');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(`${sourceLinesTable('asset_source_lines_migrated')}
INSERT INTO asset_source_lines_migrated SELECT id,journal_id,journal_line_id,transaction_date,voucher_number,description,debit_amount,source_hash,status,not_asset_reason,synced_at,created_at,updated_at FROM asset_source_lines;
${allocationsTable('asset_allocations_migrated')}
INSERT INTO asset_allocations_migrated SELECT id,source_line_id,asset_id,allocated_amount,allocated_quantity,status,notes,created_by,created_at,voided_by,voided_at,void_reason FROM asset_allocations;
DROP TABLE asset_allocations;
DROP TABLE asset_source_lines;
ALTER TABLE asset_source_lines_migrated RENAME TO asset_source_lines;
ALTER TABLE asset_allocations_migrated RENAME TO asset_allocations;
CREATE INDEX idx_asset_source_status ON asset_source_lines(status,transaction_date DESC);
CREATE INDEX idx_asset_alloc_source ON asset_allocations(source_line_id,status);`);
      db.exec('COMMIT');
    } catch (error) {
      // Koneksi dipakai bersama inti: jangan tinggalkan transaksi terbuka bila perpindahan gagal.
      try { db.exec('ROLLBACK'); } catch {}
      throw error;
    }
  } finally {
    db.exec(`PRAGMA foreign_keys=${foreignKeys ? 'ON' : 'OFF'}`);
  }
  return true;
}

export function ensureSchema(db) {
  db.exec(`${sourceLinesTable('asset_source_lines', 'IF NOT EXISTS ')}
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY, asset_code TEXT NOT NULL UNIQUE, source_kind TEXT NOT NULL CHECK(source_kind IN ('accounting','manual')),
  asset_class TEXT NOT NULL, asset_name TEXT NOT NULL, quantity REAL NOT NULL DEFAULT 1 CHECK(quantity>0),
  acquisition_date TEXT, in_service_date TEXT, acquisition_cost REAL, condition TEXT NOT NULL DEFAULT 'good',
  lifecycle_status TEXT NOT NULL DEFAULT 'stored' CHECK(lifecycle_status IN ('active','stored','in_repair','lost','disposed','sold')),
  current_user TEXT NOT NULL DEFAULT '', current_location TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
${allocationsTable('asset_allocations', 'IF NOT EXISTS ')}
CREATE TABLE IF NOT EXISTS asset_audit_log (
  id INTEGER PRIMARY KEY, action TEXT NOT NULL, entity_type TEXT NOT NULL, entity_id INTEGER, detail_json TEXT NOT NULL DEFAULT '{}',
  actor TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_asset_source_status ON asset_source_lines(status,transaction_date DESC);
CREATE INDEX IF NOT EXISTS idx_assets_status ON assets(lifecycle_status,asset_class);
CREATE INDEX IF NOT EXISTS idx_asset_alloc_source ON asset_allocations(source_line_id,status);`);
  const migrated = migrateUniqueJournal(db);
  const existing = db.prepare('PRAGMA table_info(assets)').all().map(column => column.name);
  for (const [name, definition] of Object.entries(ASSET_COLUMNS)) {
    if (!existing.includes(name)) db.exec(`ALTER TABLE assets ADD COLUMN ${name} ${definition}`);
  }
  db.exec(`CREATE TABLE IF NOT EXISTS asset_transfer_history (
  id INTEGER PRIMARY KEY, asset_id INTEGER NOT NULL REFERENCES assets(id), transfer_date TEXT NOT NULL,
  previous_user TEXT NOT NULL DEFAULT '', new_user TEXT NOT NULL DEFAULT '', previous_location TEXT NOT NULL DEFAULT '', new_location TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_asset_transfer_history_asset ON asset_transfer_history(asset_id,transfer_date DESC);`);
  return { migrated };
}