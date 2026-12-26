// Skema tabel milik modul Sinosure. Nama tabel, kolom, dan indeks sama dengan yang dulu dibuat app.mjs.
// Aman dijalankan berulang: pada database yang sudah berisi tabel ini tidak ada baris yang berubah.
const TABLES = `CREATE TABLE IF NOT EXISTS sinosure_partners (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, short_code TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_client_codes (
  id INTEGER PRIMARY KEY, sequence_code TEXT NOT NULL UNIQUE, company_name TEXT NOT NULL, buyer_code TEXT NOT NULL DEFAULT '', brand TEXT NOT NULL DEFAULT '', customer_name TEXT NOT NULL DEFAULT '', insured_company TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_client_codes_company ON sinosure_client_codes(company_name);
CREATE TABLE IF NOT EXISTS sinosure_deliveries (
  id INTEGER PRIMARY KEY, client_code_id INTEGER REFERENCES sinosure_client_codes(id), source_key TEXT NOT NULL DEFAULT '', review_status TEXT NOT NULL DEFAULT 'normal' CHECK(review_status IN ('normal','unlinked','review')), manually_edited INTEGER NOT NULL DEFAULT 0, ship_date TEXT NOT NULL DEFAULT '', invoice_number TEXT NOT NULL DEFAULT '', pi_number TEXT NOT NULL DEFAULT '', product_model TEXT NOT NULL DEFAULT '', quantity REAL NOT NULL DEFAULT 0, unit_price_cny REAL NOT NULL DEFAULT 0, unit_price_idr REAL NOT NULL DEFAULT 0, total_cny REAL NOT NULL DEFAULT 0, total_idr REAL NOT NULL DEFAULT 0, payment_terms TEXT NOT NULL DEFAULT '', insured_status TEXT NOT NULL DEFAULT '', remarks TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_deliveries_ship_date ON sinosure_deliveries(ship_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sinosure_deliveries_source_key ON sinosure_deliveries(source_key) WHERE source_key<>'';
CREATE TABLE IF NOT EXISTS sinosure_delivery_imports (
  source_path TEXT PRIMARY KEY, file_size INTEGER NOT NULL DEFAULT 0, file_mtime_ms INTEGER NOT NULL DEFAULT 0,
  imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, status TEXT NOT NULL DEFAULT 'success', message TEXT NOT NULL DEFAULT '',
  created_count INTEGER NOT NULL DEFAULT 0, updated_count INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_delivery_sync_files (
  source_path TEXT PRIMARY KEY, enabled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_wecom_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), corp_id TEXT NOT NULL DEFAULT '', corp_secret TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '', space_id TEXT NOT NULL DEFAULT '', folder_id TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_wecom_sync_files (
  file_id TEXT PRIMARY KEY, file_name TEXT NOT NULL DEFAULT '', enabled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_sync_sources (
  category TEXT PRIMARY KEY CHECK(category IN ('deliveries','contract_verification','requirement_documents')),
  source_type TEXT NOT NULL DEFAULT 'local' CHECK(source_type IN ('local','wecom','manual')),
  source_path TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_sync_activity (
  id INTEGER PRIMARY KEY, category TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('import','export','review','conflict','failed','retry')),
  source_type TEXT NOT NULL DEFAULT '', file_name TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'success', message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_sync_activity_created ON sinosure_sync_activity(created_at DESC);
CREATE TABLE IF NOT EXISTS sinosure_sync_reviews (
  id INTEGER PRIMARY KEY, category TEXT NOT NULL, file_name TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  resolved_at TEXT, resolved_by TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_document_exports (
  id INTEGER PRIMARY KEY, document_id INTEGER NOT NULL REFERENCES sinosure_documents(id) ON DELETE CASCADE,
  target_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','exported','failed')),
  message TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, exported_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_document_exports_status ON sinosure_document_exports(status,created_at);
CREATE TABLE IF NOT EXISTS sinosure_contract_wedrive_folders (
  contract_id INTEGER PRIMARY KEY, folder_id TEXT NOT NULL, folder_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_contracts (
  id INTEGER PRIMARY KEY, so_number TEXT NOT NULL UNIQUE, contract_number TEXT NOT NULL DEFAULT '', buyer_name TEXT NOT NULL, brand TEXT NOT NULL DEFAULT '',
  partner_id INTEGER REFERENCES sinosure_partners(id), status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','complete','revision','cancelled','replaced')),
  relation_type TEXT NOT NULL DEFAULT '' CHECK(relation_type IN ('','addition','replacement')), parent_contract_id INTEGER REFERENCES sinosure_contracts(id),
  tt_same_entity INTEGER NOT NULL DEFAULT 1, notes TEXT NOT NULL DEFAULT '', source_snapshot_id INTEGER, created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sinosure_contract_number ON sinosure_contracts(contract_number) WHERE contract_number<>'';
CREATE INDEX IF NOT EXISTS idx_sinosure_contracts_status ON sinosure_contracts(status,updated_at DESC);
CREATE TABLE IF NOT EXISTS sinosure_contract_lines (
  id INTEGER PRIMARY KEY, contract_id INTEGER NOT NULL REFERENCES sinosure_contracts(id) ON DELETE CASCADE, category TEXT NOT NULL DEFAULT '', factory_model TEXT NOT NULL DEFAULT '', customer_model TEXT NOT NULL DEFAULT '', quantity REAL NOT NULL DEFAULT 0, remaining_quantity REAL NOT NULL DEFAULT 0, unit_price REAL NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_documents (
  id INTEGER PRIMARY KEY, contract_id INTEGER NOT NULL REFERENCES sinosure_contracts(id) ON DELETE CASCADE, document_type TEXT NOT NULL CHECK(document_type IN ('mou','nib','npwp','tt_proof','power_of_attorney','other')), original_name TEXT NOT NULL, mime_type TEXT NOT NULL DEFAULT 'application/octet-stream', file_data BLOB NOT NULL, version INTEGER NOT NULL, uploaded_by TEXT NOT NULL DEFAULT '', uploaded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, revision_note TEXT NOT NULL DEFAULT '', UNIQUE(contract_id,document_type,version)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_documents_contract ON sinosure_documents(contract_id,document_type,version DESC);
CREATE TABLE IF NOT EXISTS sinosure_snapshots (
  id INTEGER PRIMARY KEY, file_name TEXT NOT NULL, file_data BLOB NOT NULL, row_count INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1, imported_by TEXT NOT NULL DEFAULT '', imported_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS sinosure_import_conflicts (
  id INTEGER PRIMARY KEY, snapshot_id INTEGER NOT NULL REFERENCES sinosure_snapshots(id) ON DELETE CASCADE, contract_id INTEGER NOT NULL REFERENCES sinosure_contracts(id) ON DELETE CASCADE, incoming_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, resolved_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_sinosure_conflicts_open ON sinosure_import_conflicts(resolved_at,created_at DESC);`;

// Kolom yang ditambahkan setelah versi pertama tabel pengiriman.
const DELIVERY_COLUMNS = [
  ['source_key', "TEXT NOT NULL DEFAULT ''"],
  ['review_status', "TEXT NOT NULL DEFAULT 'normal'"],
  ['manually_edited', 'INTEGER NOT NULL DEFAULT 0'],
];

// Code client awal: nomor urut, perusahaan, kode buyer, merek, pelanggan, perusahaan tertanggung.
const INITIAL_CLIENT_CODES = [
  ['L001','PT.CAHAYA ANUGERAH PRIMANIAGA','IDN/001728702','FINITO ELSTON','周总','巍星'],
  ['L002','MENARA ANUGERAH SENTOSA INDONESIA','IDN/001865382','中性','MASI','巍星'],
  ['L003','PT ADI PERKASA INDOTAMA','IDN/001728704','FINITO ELSTON','周总','巍星'],
  ['L004','CV.KAWAN SEJAHTERA INDONESIA','IDN/001892959','QUALITY','','巍星'],
  ['L005','ASA MULTIMEDIA','IDN/001907710','JUPITER','','巍星'],
  ['L006','CV PILARINDO SUKSES SEJAHTERA','IDN/001910278','POLAX','','巍星'],
  ['L007','P.T. JAHAYA BERSAUDARA SENTOSA','IDN/977790','PHOENIX','','巍星'],
  ['L008','MULIA AUDIO INDONESIA','IDN/001930248','','','巍星'],
  ['L009','SIGMA BERJAYA','IDN/001930106','','','巍星'],
  ['L010','ANEKA TEKNIK SOLO','IDN/001930295','','','巍星'],
  ['L011','SEMANGAT ALAM JABAR','IDN/001930067','','','巍星'],
  ['L012','VERDO','','','',''],
  ['L013','GENTA HARMONI','IDN/001947148','','','巍星'],
  ['L014','CV.MITRA PERKASA ELEKTRIK','IDN/001947153','','','巍星'],
  ['L015','CV.ELECTRA','IDN/001947155','','','巍星'],
  ['L016','PT.TRI JAYA MANDIRI BORNEO','IDN/001947142','','','巍星'],
  ['L017','PT PUTRA MAHKOTA INDONESIA','IDN/001947143','','','巍星'],
  ['L018','C.V. MITRA ELEKTRIK BERSAMA','IDN/831888','','','巍星'],
  ['L019','NOGOSOSTRO BAJINTEN','IDN/001763078','','','巍星'],
  ['L020','PT.SANUTAMA BUMI ARTO','已提交待审批','','','巍星'],
];

const SEEDS = {
  sinosure_wecom_settings: db => db.exec('INSERT INTO sinosure_wecom_settings(id) VALUES(1)'),
  sinosure_sync_sources: db => db.exec("INSERT INTO sinosure_sync_sources(category,source_type,source_path) VALUES ('deliveries','local',''),('contract_verification','manual',''),('requirement_documents','wecom','')"),
  sinosure_client_codes: db => {
    const insert = db.prepare('INSERT INTO sinosure_client_codes(sequence_code,company_name,buyer_code,brand,customer_name,insured_company) VALUES (?,?,?,?,?,?)');
    for (const row of INITIAL_CLIENT_CODES) insert.run(...row);
  },
};

// Data awal hanya diisi ketika tabelnya baru dibuat, sehingga baris yang dihapus pengguna tidak kembali.
// Mengembalikan nama tabel yang baru diisi.
export function ensureSchema(db) {
  const exists = name => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
  const seeded = Object.keys(SEEDS).filter(name => !exists(name));
  db.exec('BEGIN IMMEDIATE');
  try {
    // Tabel versi lama harus mendapat kolom source_key sebelum indeksnya dibuat.
    if (exists('sinosure_deliveries')) {
      const columns = db.prepare('PRAGMA table_info(sinosure_deliveries)').all().map(column => column.name);
      for (const [name, type] of DELIVERY_COLUMNS) if (!columns.includes(name)) db.exec(`ALTER TABLE sinosure_deliveries ADD COLUMN ${name} ${type}`);
    }
    db.exec(TABLES);
    for (const name of seeded) SEEDS[name](db);
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return seeded;
}