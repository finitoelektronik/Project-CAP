// Kas Kecil: pencatatan, impor Excel dan gambar rekap, serta ekspor Excel.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { parseCashImage } from './cash-image.mjs';

const CATEGORIES = ['pdam', 'atk', 'bbm', 'gaji', 'gudang', 'listrik', 'packing', 'perawatan kendaraan', 'lakban', 'bubble', 'ekspedisi', 'entertain', 'wifi', 'online', 'kbkb', 'isi ulang galon', 'rumah tangga', 'parkir', 'lainnya'];
const INSERT = 'INSERT INTO petty_cash_transactions (transaction_date,category,other_category,person_name,source_number,description,amount,source_file) VALUES (?,?,?,?,?,?,?,?)';
const DUPLICATE = 'SELECT id FROM petty_cash_transactions WHERE transaction_date=? AND category=? AND other_category=? AND person_name=? AND source_number=? AND description=? AND amount=? LIMIT 1';

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const removeFiles = (...files) => { for (const file of files) if (existsSync(file)) unlinkSync(file); };
const temporaryFile = (prefix, extension) => join(tmpdir(), `${prefix}-${randomUUID()}${extension}`);
const values = item => [item.transaction_date, item.category, item.other_category, item.person_name, item.source_number, item.description, item.amount];

// Kategori di luar daftar disimpan sebagai "lainnya" dengan nama aslinya di other_category.
function normalize(input, sourceFile = '') {
  const transactionDate = String(input.transaction_date || '').trim();
  const rawCategory = String(input.category || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const amount = Number(input.amount ?? input.nominal);
  const person = text(input.person_name ?? input.name, 120), number = text(input.source_number ?? input.no, 120), description = text(input.description ?? input.keterangan, 1000);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transactionDate)) throw new Error('Tanggal transaksi wajib diisi dengan format yang valid.');
  if (!rawCategory) throw new Error('Kategori wajib dipilih.');
  if (!Number.isFinite(amount) || amount < 0) throw new Error('Nominal harus berupa angka nol atau lebih.');
  const category = CATEGORIES.includes(rawCategory) ? rawCategory : 'lainnya';
  let other = '';
  if (rawCategory === 'lainnya') other = text(input.other_category || '', 120);
  else if (category === 'lainnya') other = text(input.other_category || input.category || '', 120);
  if (category === 'lainnya' && !other) throw new Error('Nama kategori lainnya wajib diisi.');
  return { transaction_date: transactionDate, category, other_category: other, person_name: person, source_number: number, description, amount: Math.round(amount), source_file: String(sourceFile || '').slice(0, 255) };
}

export function createPettyCash(ctx) {
  const { db } = ctx;
  const script = name => join(ctx.ROOT, 'scripts', name);
  const label = row => (row.category === 'lainnya' ? row.other_category || 'Lainnya' : row.category);

  function report(start = '', end = '') {
    const rows = db.prepare("SELECT * FROM petty_cash_transactions WHERE (?='' OR transaction_date>=?) AND (?='' OR transaction_date<=?) ORDER BY transaction_date DESC,id DESC").all(start, start, end, end);
    const categories = new Map();
    for (const row of rows) categories.set(label(row), (categories.get(label(row)) || 0) + row.amount);
    return {
      summary: { total: rows.reduce((sum, row) => sum + row.amount, 0), count: rows.length, categories: categories.size },
      records: rows,
      byCategory: [...categories.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total),
    };
  }

  function create(input) {
    const item = normalize(input);
    const result = db.prepare(INSERT).run(...values(item), item.source_file);
    return { id: Number(result.lastInsertRowid), ...item };
  }

  async function update(id, readInput) {
    const existing = db.prepare('SELECT source_file FROM petty_cash_transactions WHERE id=?').get(id);
    if (!existing) throw new Error('Transaksi Kas Kecil tidak ditemukan.');
    const item = normalize(await readInput(), existing.source_file);
    db.prepare('UPDATE petty_cash_transactions SET transaction_date=?,category=?,other_category=?,person_name=?,source_number=?,description=?,amount=?,updated_at=CURRENT_TIMESTAMP WHERE id=?').run(...values(item), id);
    return { id: Number(id), ...item };
  }

  function remove(id) {
    if (!db.prepare('DELETE FROM petty_cash_transactions WHERE id=?').run(id).changes) throw new Error('Transaksi Kas Kecil tidak ditemukan.');
    return { ok: true };
  }

  // Semua baris disimpan atau tidak sama sekali; baris yang sudah tercatat dilewati.
  function saveImported(items, fileName) {
    const duplicate = db.prepare(DUPLICATE), insert = db.prepare(INSERT);
    let inserted = 0, duplicates = 0;
    db.exec('BEGIN');
    try {
      for (const raw of items) {
        const item = normalize(raw, fileName);
        if (duplicate.get(...values(item))) { duplicates++; continue; }
        insert.run(...values(item), item.source_file);
        inserted++;
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { inserted, duplicates, total: items.length };
  }

  function importExcel(fileData, fileName) {
    const extension = extname(fileName).toLowerCase();
    if (!['.xlsx', '.xls'].includes(extension)) throw new Error('Unggah berkas Excel .xlsx atau .xls.');
    const source = temporaryFile('cap-kas-kecil', extension), output = `${source}.json`;
    try {
      writeFileSync(source, fileData);
      const result = ctx.runPython(script('extract_petty_cash_excel.py'), [source, output]);
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || 'Excel Kas Kecil tidak dapat diproses.');
      const items = JSON.parse(readFileSync(output, 'utf8')).items || [];
      if (!items.length) throw new Error('Tidak ada transaksi Kas Kecil yang ditemukan pada Excel.');
      return saveImported(items, fileName);
    } finally { removeFiles(source, output); }
  }

  function importImage(fileData, fileName) {
    const extension = extname(fileName).toLowerCase();
    if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) throw new Error('Unggah gambar PNG, JPG, atau WEBP.');
    if (!Buffer.isBuffer(fileData) || !fileData.length) throw new Error('Gambar belum dipilih.');
    const ocr = ctx.ocrStatus();
    if (!ocr.ready) throw new Error(ocr.message);
    const source = temporaryFile('cap-rekap-kas', extension);
    try {
      writeFileSync(source, fileData);
      const result = spawnSync(ocr.executable, [source, 'stdout', '-l', ocr.indonesian ? 'ind+eng' : 'eng', '--psm', '4', 'tsv'], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, timeout: 60000 });
      if (result.error?.code === 'ETIMEDOUT') throw new Error('Pembacaan gambar melebihi 60 detik. Gunakan gambar yang lebih kecil atau jelas.');
      if (result.error || result.status !== 0) throw new Error(result.stderr || 'Gambar rekap tidak dapat dibaca.');
      const items = parseCashImage(result.stdout);
      if (!items.length) throw new Error('Tidak ada baris transaksi yang terbaca. Pastikan gambar memuat kolom Tanggal, Nama, No., Keterangan, dan Nominal dengan jelas.');
      return saveImported(items, fileName);
    } finally { removeFiles(source); }
  }

  function exportExcel(start = '', end = '') {
    const data = report(start, end), source = temporaryFile('cap-kas-kecil-export', '.json'), output = temporaryFile('cap-kas-kecil-export', '.xlsx');
    const period = start || end ? `${start || 'Awal data'} s.d. ${end || 'Akhir data'}` : 'Semua periode';
    try {
      writeFileSync(source, JSON.stringify({ period, total: data.summary.total, records: data.records.map(row => ({ ...row, category_label: label(row) })) }));
      const result = ctx.runPython(script('export_petty_cash_excel.py'), [source, output], 'openpyxl');
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || 'Excel pengeluaran tidak dapat dibuat.');
      return readFileSync(output);
    } finally { removeFiles(source, output); }
  }

  return { report, create, update, remove, importExcel, importImage, exportExcel };
}
