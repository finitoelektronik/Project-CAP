import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';

// Resi Online Shop: pelaporan kendala (dengan gambar/video) dan data scan resi.
// Dipindahkan dari app.mjs; alamat lama /api/online-shop/* diambil alih lewat legacy_api di module.json.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS online_shop_reports (
  id INTEGER PRIMARY KEY,
  input_date TEXT NOT NULL,
  store_name TEXT NOT NULL,
  product_name TEXT NOT NULL,
  marketplace TEXT NOT NULL,
  issue_notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_online_shop_reports_filter ON online_shop_reports(input_date,store_name,product_name);
CREATE TABLE IF NOT EXISTS online_shop_report_media (
  id INTEGER PRIMARY KEY,
  report_id INTEGER NOT NULL REFERENCES online_shop_reports(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  media_type TEXT NOT NULL CHECK(media_type IN ('image','video')),
  mime_type TEXT NOT NULL,
  media_data BLOB NOT NULL,
  original_size INTEGER NOT NULL DEFAULT 0,
  stored_size INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_online_shop_report_media_report ON online_shop_report_media(report_id);
CREATE TABLE IF NOT EXISTS online_shop_scan_resi (
  id INTEGER PRIMARY KEY,
  tracking_number TEXT NOT NULL COLLATE NOCASE UNIQUE,
  scan_date TEXT NOT NULL,
  shipping_status TEXT NOT NULL DEFAULT 'Menunggu sinkronisasi',
  completed_date TEXT,
  source_sheet TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_online_shop_scan_resi_filter ON online_shop_scan_resi(scan_date,shipping_status);
CREATE TABLE IF NOT EXISTS online_shop_scan_imports (
  id INTEGER PRIMARY KEY,
  original_name TEXT NOT NULL,
  file_data BLOB NOT NULL,
  imported_count INTEGER NOT NULL DEFAULT 0,
  duplicate_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;`;

const MAX_SCAN_FILE = 15 * 1024 * 1024;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const text = (value, max) => String(value || '').trim().slice(0, max);
const matching = (value, pattern) => (pattern.test(String(value || '')) ? String(value) : '');
const safeFileName = value => String(value).replace(/[^\w .()\-]/g, '_').slice(0, 180);
const removeFiles = (...files) => { for (const file of files) if (existsSync(file)) unlinkSync(file); };
const monthEnd = value => { const [year, month] = value.split('-').map(Number); return `${value}-${String(new Date(year, month, 0).getDate()).padStart(2, '0')}`; };

function reportFilters(params = {}) {
  return { start: matching(params.start, DATE), end: matching(params.end, DATE), store: text(params.store, 120), product: text(params.product, 160) };
}

function scanFilters(params = {}) {
  const period = ['month', 'year', 'range'].includes(String(params.period || '')) ? String(params.period) : 'month';
  const month = matching(params.month, MONTH), year = matching(params.year, /^\d{4}$/);
  const startMonth = matching(params.start_month, MONTH), endMonth = matching(params.end_month, MONTH);
  const status = text(params.status, 80), tracking = String(params.tracking || '').trim().toUpperCase().slice(0, 120);
  const page = Math.max(1, Number.parseInt(params.page, 10) || 1);
  let start = '', end = '';
  if (period === 'month' && month) { start = `${month}-01`; end = monthEnd(month); }
  if (period === 'year' && year) { start = `${year}-01-01`; end = `${year}-12-31`; }
  if (period === 'range' && startMonth && endMonth) {
    if (startMonth > endMonth) throw new Error('Bulan akhir harus sama atau setelah bulan mulai.');
    start = `${startMonth}-01`; end = monthEnd(endMonth);
  }
  return { period, month, year, start_month: startMonth, end_month: endMonth, start, end, status, tracking, page };
}

// Jawaban pengguna atas tahun yang tidak tertulis di berkas, misalnya "11:2026,12:2026".
function givenYears(value) {
  const years = {};
  for (const item of String(value || '').split(',').filter(Boolean)) {
    const match = item.match(/^([1-9]|1[0-2]):(20\d{2})$/);
    if (!match) throw new Error('Tahun harus berupa empat angka antara 2000 dan 2099.');
    years[match[1]] = Number(match[2]);
  }
  return years;
}

export async function register(ctx) {
  const { db, json, readJson, readBuffer } = ctx;
  const script = name => join(ctx.ROOT, 'scripts', name);
  db.exec(SCHEMA);

  function reportData(params) {
    const filters = reportFilters(params);
    const where = "WHERE (?='' OR input_date>=?) AND (?='' OR input_date<=?) AND (?='' OR store_name=?) AND (?='' OR product_name=?)";
    const args = [filters.start, filters.start, filters.end, filters.end, filters.store, filters.store, filters.product, filters.product];
    const reports = db.prepare(`SELECT id,input_date,store_name,product_name,marketplace,issue_notes,created_at FROM online_shop_reports ${where} ORDER BY input_date DESC,id DESC`).all(...args);
    const media = db.prepare(`SELECT id,report_id,original_name,media_type,mime_type,original_size,stored_size FROM online_shop_report_media WHERE report_id IN (SELECT id FROM online_shop_reports ${where}) ORDER BY id`).all(...args);
    const mediaByReport = new Map();
    for (const item of media) { const list = mediaByReport.get(item.report_id) || []; list.push(item); mediaByReport.set(item.report_id, list); }
    const distinct = column => db.prepare(`SELECT DISTINCT ${column} AS value FROM online_shop_reports WHERE trim(${column})<>'' ORDER BY ${column} COLLATE NOCASE`).all().map(item => item.value);
    return { filters, reports: reports.map(item => ({ ...item, media: mediaByReport.get(item.id) || [] })), choices: { stores: distinct('store_name'), products: distinct('product_name') } };
  }

  function saveReport(data) {
    const store = text(data.store_name, 120), product = text(data.product_name, 160), marketplace = text(data.marketplace, 80), notes = text(data.issue_notes, 2000);
    if (!store || !product || !marketplace) throw new Error('Nama toko, nama barang, dan marketplace wajib diisi.');
    const id = Number(db.prepare("INSERT INTO online_shop_reports (input_date,store_name,product_name,marketplace,issue_notes) VALUES (date('now','localtime'),?,?,?,?)").run(store, product, marketplace, notes).lastInsertRowid);
    return { id, input_date: db.prepare('SELECT input_date FROM online_shop_reports WHERE id=?').get(id).input_date };
  }

  // Gambar dikompres; bila kompresi gagal, berkas asli tetap disimpan.
  function saveMedia(reportId, buffer, name, mimeType) {
    const report = db.prepare('SELECT id FROM online_shop_reports WHERE id=?').get(Number(reportId));
    if (!report) throw new Error('Laporan tidak ditemukan.');
    const safeName = safeFileName(name || 'berkas');
    const isImage = /\.(png|jpe?g|webp)$/i.test(safeName), isVideo = /\.(mp4|mov|webm|m4v)$/i.test(safeName);
    if (!isImage && !isVideo) throw new Error('Unggah gambar PNG/JPG/WEBP atau video MP4/MOV/WEBM.');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Berkas belum dipilih.');
    let stored = buffer, storedMime = mimeType.slice(0, 80) || 'application/octet-stream', storedName = safeName;
    if (isImage) {
      const source = join(tmpdir(), `cap-online-image-${randomUUID()}${extname(safeName) || '.jpg'}`), output = `${source}.jpg`;
      try {
        writeFileSync(source, buffer);
        const result = ctx.runPython(script('compress_online_shop_image.py'), [source, output]);
        if (!result.error && result.status === 0 && existsSync(output)) { stored = readFileSync(output); storedMime = 'image/jpeg'; storedName = `${safeName.replace(/\.[^.]+$/, '')}.jpg`; }
      } finally { removeFiles(source, output); }
    }
    const type = isImage ? 'image' : 'video';
    const id = Number(db.prepare('INSERT INTO online_shop_report_media (report_id,original_name,media_type,mime_type,media_data,original_size,stored_size) VALUES (?,?,?,?,?,?,?)').run(report.id, storedName, type, storedMime, stored, buffer.length, stored.length).lastInsertRowid);
    return { id, report_id: report.id, original_name: storedName, media_type: type, mime_type: storedMime, original_size: buffer.length, stored_size: stored.length };
  }

  function exportFile(prefix, extension, payload, scriptName, message) {
    const source = join(tmpdir(), `${prefix}-${randomUUID()}.json`), output = join(tmpdir(), `${prefix}-${randomUUID()}.${extension}`);
    try {
      writeFileSync(source, JSON.stringify(payload));
      const result = ctx.runPython(script(scriptName), [source, output]);
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || message);
      return readFileSync(output);
    } finally { removeFiles(source, output); }
  }
  const exportExcel = params => exportFile('cap-online-shop', 'xlsx', reportData(params), 'export_online_shop_reports.py', 'Excel pelaporan tidak dapat dibuat.');
  const exportVideos = params => exportFile('cap-online-shop-video', 'zip', { database: join(ctx.DATA, 'app.db'), filters: reportFilters(params) }, 'export_online_shop_videos.py', 'Video tidak dapat diekspor.');

  function scanData(params) {
    const filters = scanFilters(params), pageSize = 50;
    const where = "WHERE (?='' OR scan_date>=?) AND (?='' OR scan_date<=?) AND (?='' OR shipping_status=?) AND (?='' OR tracking_number LIKE '%'||?||'%')";
    const args = [filters.start, filters.start, filters.end, filters.end, filters.status, filters.status, filters.tracking, filters.tracking];
    const total = Number(db.prepare(`SELECT COUNT(*) AS count FROM online_shop_scan_resi ${where}`).get(...args).count);
    const pages = Math.max(1, Math.ceil(total / pageSize)), page = Math.min(filters.page, pages);
    const records = db.prepare(`SELECT id,tracking_number,scan_date,shipping_status,completed_date,source_sheet FROM online_shop_scan_resi ${where} ORDER BY scan_date DESC,id DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize);
    const statuses = db.prepare("SELECT DISTINCT shipping_status AS value FROM online_shop_scan_resi WHERE trim(shipping_status)<>'' ORDER BY shipping_status COLLATE NOCASE").all().map(item => item.value);
    return { filters: { ...filters, page }, records, statuses, pagination: { page, pageSize, total, pages } };
  }

  function importScans(buffer, name, years) {
    const originalName = safeFileName(name || 'scan-resi.xlsx');
    if (!/\.xlsx$/i.test(originalName)) throw new Error('Gunakan berkas Excel .xlsx.');
    if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error('Berkas Excel belum dipilih.');
    if (buffer.length > MAX_SCAN_FILE) throw new Error('Ukuran berkas maksimal 15 MB.');
    const yearByMonth = givenYears(years);
    const source = join(tmpdir(), `cap-scan-resi-${randomUUID()}.xlsx`), resultFile = `${source}.json`;
    try {
      writeFileSync(source, buffer);
      const result = ctx.runPython(script('import_online_shop_scans.py'), [source, resultFile, String(name || originalName), JSON.stringify(yearByMonth)], 'openpyxl');
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error(result.stderr || 'Berkas scan resi tidak dapat diproses.');
      const payload = JSON.parse(readFileSync(resultFile, 'utf8')), rows = Array.isArray(payload.records) ? payload.records : [];
      const skipped = payload.skipped || [];
      // Tahun tidak ditebak: impor berhenti tanpa menyimpan sampai pengguna mengisinya.
      if (payload.year_required?.length) return { error: 'Tahun scan tidak tertulis pada nama sheet atau nama berkas.', year_required: payload.year_required, skipped };
      if (!rows.length) throw Object.assign(new Error('Tidak ada nomor resi valid yang ditemukan pada berkas.'), { skipped });
      const existing = db.prepare('SELECT 1 FROM online_shop_scan_resi WHERE tracking_number=?');
      // Resi yang sudah ada tetap satu baris dengan tanggal scan paling awal.
      const insert = db.prepare(`INSERT INTO online_shop_scan_resi (tracking_number,scan_date,source_sheet) VALUES (?,?,?)
        ON CONFLICT(tracking_number) DO UPDATE SET scan_date=MIN(online_shop_scan_resi.scan_date,excluded.scan_date),
          source_sheet=CASE WHEN excluded.scan_date<online_shop_scan_resi.scan_date THEN excluded.source_sheet ELSE online_shop_scan_resi.source_sheet END,
          updated_at=CURRENT_TIMESTAMP`);
      const saveImport = db.prepare('INSERT INTO online_shop_scan_imports (original_name,file_data,imported_count,duplicate_count) VALUES (?,?,?,?)');
      return db.transaction(() => {
        let imported = 0, duplicates = 0;
        for (const row of rows) {
          if (existing.get(row.tracking_number)) duplicates++; else imported++;
          insert.run(row.tracking_number, row.scan_date, row.source_sheet);
        }
        saveImport.run(originalName, buffer, imported, duplicates);
        return { imported, duplicates, total: rows.length, sheets: payload.sheets || [], skipped };
      })();
    } finally { removeFiles(source, resultFile); }
  }

  const sendDownload = (res, file, type, name) => { res.writeHead(200, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"` }); res.end(file); };

  async function handle({ req, res, url, path }) {
    const params = Object.fromEntries(url.searchParams), get = req.method === 'GET', post = req.method === 'POST';
    const fileName = fallback => decodeURIComponent(url.searchParams.get('name') || fallback);
    if (path === '/reports' && get) return json(res, 200, reportData(params));
    if (path === '/scans' && get) return json(res, 200, scanData(params));
    if (path === '/scans/import' && post) {
      const result = importScans(await readBuffer(req, MAX_SCAN_FILE), fileName('scan-resi.xlsx'), params.years);
      return json(res, result.year_required ? 409 : 201, result);
    }
    if (path === '/reports' && post) return json(res, 201, saveReport(await readJson(req)));
    const upload = path.match(/^\/reports\/(\d+)\/media$/);
    if (upload && post) return json(res, 201, saveMedia(upload[1], await readBuffer(req), fileName('berkas'), req.headers['content-type'] || 'application/octet-stream'));
    const media = path.match(/^\/media\/(\d+)$/);
    if (media && get) {
      const item = db.prepare('SELECT mime_type,media_data FROM online_shop_report_media WHERE id=?').get(media[1]);
      if (!item) return json(res, 404, { error: 'Media tidak ditemukan.' });
      res.writeHead(200, { 'Content-Type': item.mime_type, 'Cache-Control': 'private, max-age=3600' });
      return res.end(item.media_data);
    }
    if (path === '/export.xlsx' && get) return sendDownload(res, exportExcel(params), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'pelaporan-online-shop.xlsx');
    if (path === '/export-videos.zip' && get) return sendDownload(res, exportVideos(params), 'application/zip', 'video-pelaporan-online-shop.zip');
    return json(res, 404, { error: 'Endpoint tidak ditemukan.' });
  }

  return {
    async routes(request) {
      const { res, user, path } = request;
      // Inti meloloskan pemegang salah satu submodul, jadi hak tiap submodul diperiksa di sini.
      const permission = path.startsWith('/scans') ? 'online_shop_scan' : 'online_shop_reporting';
      if (!ctx.canAccess(user, permission)) { json(res, 403, { error: 'Akun ini tidak memiliki akses ke modul tersebut.' }); return true; }
      try {
        await handle(request);
      } catch (error) {
        // Bentuk galat dipertahankan sama dengan app.mjs (tanpa kolom "module" dari inti).
        if (error.code === 'ENOENT') json(res, 404, { error: 'Halaman tidak ditemukan.' });
        else json(res, 400, { error: error.message || 'Terjadi kesalahan.', ...(error.skipped && { skipped: error.skipped }) });
      }
      return true;
    },
  };
}