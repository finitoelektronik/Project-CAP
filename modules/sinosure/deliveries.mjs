// Code client, pengiriman, impor Excel pengiriman, dan folder WeDrive lokal Sinosure.
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from './text.mjs';

const DEFAULT_WEDRIVE_FOLDER = 'C:\\Users\\adits\\Documents\\WXWork\\1688857318935380\\WeDrive\\巍星电子\\CAHAYA财务部-Finance Department';

export function createDeliveries({ db, ROOT, runPython }) {
  const wedriveFolder = process.env.SINOSURE_WEDRIVE_FOLDER || DEFAULT_WEDRIVE_FOLDER;

  const clientCodes = () => db.prepare('SELECT * FROM sinosure_client_codes ORDER BY sequence_code').all().map(row => ({ ...row, id: Number(row.id) }));

  function saveClientCode(data, id = '') {
    const value = key => text(data[key]).slice(0, key === 'company_name' ? 180 : 100);
    if (!value('sequence_code')) throw new Error('Nomor urut wajib diisi.');
    if (!value('company_name')) throw new Error('Nama perusahaan wajib diisi.');
    const values = ['sequence_code', 'company_name', 'buyer_code', 'brand', 'customer_name', 'insured_company'].map(value);
    if (id) {
      if (!db.prepare('SELECT id FROM sinosure_client_codes WHERE id=?').get(id)) throw new Error('Code client tidak ditemukan.');
      db.prepare('UPDATE sinosure_client_codes SET sequence_code=?,company_name=?,buyer_code=?,brand=?,customer_name=?,insured_company=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...values, id);
      return Number(id);
    }
    return Number(db.prepare('INSERT INTO sinosure_client_codes(sequence_code,company_name,buyer_code,brand,customer_name,insured_company) VALUES (?,?,?,?,?,?)').run(...values).lastInsertRowid);
  }

  function removeClientCode(id) {
    if (!db.prepare('DELETE FROM sinosure_client_codes WHERE id=?').run(id).changes) throw new Error('Code client tidak ditemukan.');
  }

  const list = () => db.prepare('SELECT d.*,c.sequence_code,c.company_name FROM sinosure_deliveries d LEFT JOIN sinosure_client_codes c ON c.id=d.client_code_id ORDER BY d.ship_date DESC,d.id DESC').all();

  function save(data, id = '') {
    const field = key => text(data[key]), number = key => Number(data[key]) || 0;
    const values = [Number(data.client_code_id) || null, field('ship_date'), field('invoice_number'), field('pi_number'), field('product_model'), number('quantity'), number('unit_price_cny'), number('unit_price_idr'), number('total_cny'), number('total_idr'), field('payment_terms'), field('insured_status'), field('remarks')];
    if (!values[1] || !values[2] || !values[4]) throw new Error('Tanggal kirim, nomor invoice, dan model produk wajib diisi.');
    if (id) {
      db.prepare('UPDATE sinosure_deliveries SET client_code_id=?,ship_date=?,invoice_number=?,pi_number=?,product_model=?,quantity=?,unit_price_cny=?,unit_price_idr=?,total_cny=?,total_idr=?,payment_terms=?,insured_status=?,remarks=?,manually_edited=1,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...values, id);
      return Number(id);
    }
    // MASALAH LAMA dari app.mjs, sengaja dipertahankan pada pemindahan ini: satu tanda tanya berlebih di VALUES,
    // sehingga tambah pengiriman manual selalu dijawab 400 "16 values for 15 columns".
    return Number(db.prepare("INSERT INTO sinosure_deliveries(client_code_id,source_key,review_status,ship_date,invoice_number,pi_number,product_model,quantity,unit_price_cny,unit_price_idr,total_cny,total_idr,payment_terms,insured_status,remarks) VALUES (?,'','normal',?,?,?,?,?,?,?,?,?,?,?,?,?)").run(...values).lastInsertRowid);
  }

  const remove = id => db.prepare('DELETE FROM sinosure_deliveries WHERE id=?').run(id);

  function readWorkbook(file) {
    const source = join(tmpdir(), `sinosure-delivery-${randomUUID()}.xlsx`), output = `${source}.json`;
    try {
      writeFileSync(source, file);
      const result = runPython(join(ROOT, 'scripts', 'extract_sinosure_deliveries.py'), [source, output], 'openpyxl');
      if (result.status !== 0) throw new Error(result.stderr || 'Workbook pengiriman tidak dapat dibaca.');
      return JSON.parse(readFileSync(output, 'utf8')).items || [];
    } finally {
      if (existsSync(source)) unlinkSync(source);
      if (existsSync(output)) unlinkSync(output);
    }
  }

  // Baris yang pernah diedit di CAP tidak ditimpa, hanya ditandai "review".
  function importWorkbook(file) {
    const items = readWorkbook(file), clients = new Map(clientCodes().map(row => [row.sequence_code, row]));
    let created = 0, updated = 0, review = 0, unlinked = 0;
    const find = db.prepare('SELECT * FROM sinosure_deliveries WHERE source_key=?');
    const insert = db.prepare('INSERT INTO sinosure_deliveries(client_code_id,source_key,review_status,ship_date,invoice_number,pi_number,product_model,quantity,unit_price_cny,unit_price_idr,total_cny,total_idr,payment_terms,insured_status,remarks) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
    const update = db.prepare('UPDATE sinosure_deliveries SET client_code_id=?,review_status=?,ship_date=?,invoice_number=?,pi_number=?,product_model=?,quantity=?,unit_price_cny=?,unit_price_idr=?,total_cny=?,total_idr=?,payment_terms=?,insured_status=?,remarks=?,updated_at=CURRENT_TIMESTAMP WHERE id=?');
    const markReview = db.prepare("UPDATE sinosure_deliveries SET review_status='review' WHERE id=?");
    for (const item of items) {
      const client = clients.get(item.client_sequence), key = [item.client_sequence, item.ship_date, item.invoice_number, item.product_model].join('|'), existing = find.get(key);
      const values = [client?.id || null, client ? 'normal' : 'unlinked', item.ship_date, item.invoice_number, item.pi_number, item.product_model, item.quantity, item.unit_price_cny, item.unit_price_idr, item.total_cny, item.total_idr, item.payment_terms, item.insured_status, item.remarks];
      if (!client) unlinked++;
      if (!existing) { insert.run(values[0], key, ...values.slice(1)); created++; }
      else if (existing.manually_edited) { markReview.run(existing.id); review++; }
      else { update.run(...values, existing.id); updated++; }
    }
    return { created, updated, review, unlinked, total: items.length };
  }

  function wedriveFiles() {
    if (!existsSync(wedriveFolder)) throw new Error('Folder WeDrive Sinosure tidak ditemukan. Pastikan WeCom sudah menyinkronkan folder Finance Department.');
    const selected = new Set(db.prepare('SELECT source_path FROM sinosure_delivery_sync_files').all().map(row => row.source_path));
    return readdirSync(wedriveFolder, { withFileTypes: true })
      .filter(entry => entry.isFile() && /\.xlsx$/i.test(entry.name) && !entry.name.startsWith('~$') && /(sinosure|中信保)/i.test(entry.name))
      .map(entry => {
        const source_path = join(wedriveFolder, entry.name), stats = statSync(source_path);
        return { name: entry.name, source_path, size: stats.size, modified_at: new Date(stats.mtimeMs).toISOString(), selected: selected.has(source_path) };
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  function selectWedriveFiles(paths) {
    const allowed = new Set(wedriveFiles().map(file => file.source_path)), selected = [...new Set((Array.isArray(paths) ? paths : []).map(item => String(item)))];
    if (selected.some(path => !allowed.has(path))) throw new Error('Salah satu file tidak lagi tersedia di folder WeDrive.');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM sinosure_delivery_sync_files');
      const insert = db.prepare('INSERT INTO sinosure_delivery_sync_files(source_path) VALUES (?)');
      for (const path of selected) insert.run(path);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return wedriveFiles();
  }

  // Berkas dengan ukuran dan waktu ubah yang sama seperti impor terakhir dilewati.
  function syncWedrive() {
    const files = wedriveFiles().filter(file => file.selected);
    if (!files.length) throw new Error('Pilih minimal satu file pada Pengaturan WeDrive sebelum sinkronisasi.');
    const total = { imported: 0, created: 0, updated: 0, review: 0, unlinked: 0 };
    const previous = db.prepare('SELECT file_size,file_mtime_ms FROM sinosure_delivery_imports WHERE source_path=?');
    const save = db.prepare('INSERT INTO sinosure_delivery_imports(source_path,file_size,file_mtime_ms,status,message,created_count,updated_count,imported_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(source_path) DO UPDATE SET file_size=excluded.file_size,file_mtime_ms=excluded.file_mtime_ms,status=excluded.status,message=excluded.message,created_count=excluded.created_count,updated_count=excluded.updated_count,imported_at=CURRENT_TIMESTAMP');
    for (const file of files) {
      const stats = statSync(file.source_path), modified = Math.floor(stats.mtimeMs), old = previous.get(file.source_path);
      if (old && Number(old.file_size) === stats.size && Number(old.file_mtime_ms) === modified) continue;
      try {
        const result = importWorkbook(readFileSync(file.source_path));
        save.run(file.source_path, stats.size, modified, 'success', `${result.total} baris dibaca`, result.created, result.updated);
        total.imported++;
        for (const key of ['created', 'updated', 'review', 'unlinked']) total[key] += result[key];
      } catch (error) {
        save.run(file.source_path, stats.size, modified, 'failed', String(error.message || error).slice(0, 1000), 0, 0);
        throw new Error(`Gagal membaca ${file.name}: ${error.message || error}`);
      }
    }
    return { folder: wedriveFolder, scanned: files.length, ...total };
  }

  const wedriveStatus = () => db.prepare('SELECT source_path,imported_at,status,message,created_count,updated_count FROM sinosure_delivery_imports ORDER BY imported_at DESC LIMIT 10').all();

  return { wedriveFolder, clientCodes, saveClientCode, removeClientCode, list, save, remove, importWorkbook, wedriveFiles, selectWedriveFiles, syncWedrive, wedriveStatus };
}
