// Sinkron pengetahuan dari folder produk (mis. \\192.168.100.2\Online Shop). Hanya MEMBACA folder.
// - Pindai rekursif; baca .docx/.txt/.md/.csv/.xlsx; lewati berkas sementara Word (~$*), foto, video.
// - Satu impor per berkas (chatbot_imports.source_type='folder'); entri ditandai source_key per bagian.
// - Sinkron ulang hanya memproses berkas yang mtime/ukurannya berubah.
// - Berkas hilang → entrinya dinonaktifkan (sync_state='missing'); muncul lagi → diaktifkan kembali.
// - Entri yang diedit manual (manual_edit=1) tidak pernah ditimpa; perbedaan dicatat di sync_note.
// - Kebijakan toko yang berulang di banyak docx disimpan sekali di impor "Kebijakan toko (folder produk)".
import { readdir, stat, readFile } from 'node:fs/promises';
import { join, relative, extname, basename, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { readDocx } from './docx.mjs';
import { readXlsx, xlsxKnowledge } from './xlsx.mjs';
import { productEntries, policyEntries } from './product-docs.mjs';
import { parseKnowledge } from './engine.mjs';

export const DEFAULT_FOLDER = '\\\\192.168.100.2\\Online Shop';
const READABLE = new Set(['.docx', '.txt', '.md', '.csv', '.xlsx']);
const MAX_FILES = 20_000, MAX_DEPTH = 10, MAX_FILE_BYTES = 10 * 1024 * 1024;
const hash = text => createHash('sha1').update(String(text)).digest('hex').slice(0, 16);

export function setupFolderSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS chatbot_source_files (
  id INTEGER PRIMARY KEY, root TEXT NOT NULL, rel_path TEXT NOT NULL, mtime_ms INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0,
  import_id INTEGER, status TEXT NOT NULL DEFAULT 'ok', error TEXT NOT NULL DEFAULT '', entries INTEGER NOT NULL DEFAULT 0,
  product_code TEXT NOT NULL DEFAULT '', policy_json TEXT NOT NULL DEFAULT '{}', synced_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(root, rel_path)
) STRICT;`);
  const knowledge = db.prepare('PRAGMA table_info(chatbot_knowledge)').all().map(column => column.name);
  for (const [name, type] of [['source_key', "TEXT NOT NULL DEFAULT ''"], ['manual_edit', 'INTEGER NOT NULL DEFAULT 0'], ['sync_state', "TEXT NOT NULL DEFAULT ''"], ['sync_note', "TEXT NOT NULL DEFAULT ''"]])
    if (!knowledge.includes(name)) db.exec(`ALTER TABLE chatbot_knowledge ADD COLUMN ${name} ${type}`);
  const settings = db.prepare('PRAGMA table_info(chatbot_settings)').all().map(column => column.name);
  for (const [name, type] of [['folder_path', `TEXT NOT NULL DEFAULT '${DEFAULT_FOLDER.replace(/'/g, "''")}'`], ['folder_sync_hours', 'INTEGER NOT NULL DEFAULT 0'], ['folder_last_sync_at', 'TEXT'], ['folder_last_report', "TEXT NOT NULL DEFAULT ''"]])
    if (!settings.includes(name)) db.exec(`ALTER TABLE chatbot_settings ADD COLUMN ${name} ${type}`);
}

const accessError = (path, error) => new Error(`Folder tidak dapat dibuka oleh server: ${path} (${error.code && !String(error.message).startsWith(error.code) ? `${error.code}: ` : ''}${error.message}). `
  + 'Server CAP berjalan sebagai administrator/layanan; akun itu mungkin belum punya akses ke share jaringan ini. '
  + 'Pastikan share dapat dibuka oleh akun yang menjalankan server (atau simpan kredensial share untuk akun tersebut).');

async function walk(root, report) {
  const files = [];
  const visit = async (directory, depth) => {
    let items;
    try { items = await readdir(directory, { withFileTypes: true }); }
    catch (error) { if (depth === 0) throw accessError(root, error); report.errors.push({ path: relative(root, directory) || '.', error: `Folder tidak dapat dibaca: ${error.code || error.message}` }); return; }
    for (const item of items) {
      if (item.name.startsWith('.') || item.name.startsWith('~$')) { if (item.isFile()) report.skipped++; continue; }
      const full = join(directory, item.name);
      if (item.isDirectory()) { if (depth < MAX_DEPTH) await visit(full, depth + 1); continue; }
      if (!item.isFile()) continue;
      if (!READABLE.has(extname(item.name).toLowerCase())) { report.skipped++; continue; }
      if (files.length >= MAX_FILES) { report.errors.push({ path: '.', error: `Lebih dari ${MAX_FILES} berkas; sisanya tidak dipindai.` }); return; }
      files.push(full);
    }
  };
  await visit(root, 0);
  return files;
}

// Isi satu berkas → { entries: [{ key, question, answer }], policies, code }
async function parseFile(full, rel) {
  const ext = extname(full).toLowerCase(), buffer = await readFile(full);
  if (buffer.length > MAX_FILE_BYTES) throw new Error('Berkas lebih dari 10 MB.');
  const keyed = list => list.map(entry => ({ key: `e:${hash((entry.question || '').split('\n')[0].toLowerCase() || entry.answer)}`, ...entry }));
  if (ext === '.docx') {
    // Struktur: <Kategori>\<KODE>\<deskripsi>\berkas.docx → kode = nama folder produk.
    const parts = rel.split(sep);
    const code = parts.length >= 3 ? parts[1] : basename(full, ext).replace(/^deskripsi\s*/i, '');
    const top = parts.length >= 3 ? parts[0] : '';
    const result = productEntries(readDocx(buffer), { code, topFolder: top });
    return { entries: result.entries.map(entry => ({ ...entry, key: `p:${entry.key}` })), policies: result.policies, code: result.code, note: result.skippedBlocks.length ? `blok produk lain dilewati: ${result.skippedBlocks.join(', ')}` : '' };
  }
  if (ext === '.xlsx') return { entries: keyed(xlsxKnowledge(readXlsx(buffer)).flatMap(sheet => sheet.entries)), policies: {}, code: '' };
  const parsed = parseKnowledge(buffer.toString('utf8'), { fileName: basename(full) });
  return { entries: keyed(parsed.entries), policies: {}, code: '' };
}

export function createFolderSync({ db, log = () => {}, invalidate = () => {} }) {
  let running = null;

  const settings = () => db.prepare('SELECT folder_path, folder_sync_hours, folder_last_sync_at, folder_last_report FROM chatbot_settings WHERE id=1').get();
  const ensureImport = (id, name, format) => {
    if (id && db.prepare('SELECT 1 FROM chatbot_imports WHERE id=?').get(id)) { db.prepare('UPDATE chatbot_imports SET name=?, format=? WHERE id=?').run(name, format, id); return id; }
    return Number(db.prepare("INSERT INTO chatbot_imports (name, source_type, format, created_by) VALUES (?, 'folder', ?, 'sinkron folder')").run(name, format).lastInsertRowid);
  };

  // Menyamakan entri satu impor dengan hasil baca terbaru. Mengembalikan hitungan perubahan.
  function applyEntries(importId, entries) {
    const counts = { added: 0, updated: 0, removed: 0, kept_manual: 0, unchanged: 0 };
    const existing = new Map(db.prepare('SELECT * FROM chatbot_knowledge WHERE import_id=?').all(importId).map(row => [row.source_key, row]));
    const seen = new Set();
    for (const entry of entries) {
      if (seen.has(entry.key)) continue;
      seen.add(entry.key);
      const row = existing.get(entry.key);
      if (!row) { db.prepare("INSERT INTO chatbot_knowledge (import_id, question, answer, source_key, updated_by) VALUES (?,?,?,?, 'sinkron folder')").run(importId, entry.question, entry.answer, entry.key); counts.added++; continue; }
      const revive = row.sync_state === 'missing';
      if (row.manual_edit) {
        const differs = row.question !== entry.question || row.answer !== entry.answer;
        db.prepare('UPDATE chatbot_knowledge SET sync_note=?, sync_state=?, active=CASE WHEN ? THEN 1 ELSE active END WHERE id=?')
          .run(differs ? 'Berkas sumber berubah; entri ini diedit manual sehingga tidak ditimpa.' : '', '', revive ? 1 : 0, row.id);
        if (differs) counts.kept_manual++; else counts.unchanged++;
        continue;
      }
      if (row.question !== entry.question || row.answer !== entry.answer) {
        db.prepare("UPDATE chatbot_knowledge SET question=?, answer=?, sync_note='', sync_state='', active=CASE WHEN ? THEN 1 ELSE active END, updated_at=CURRENT_TIMESTAMP, updated_by='sinkron folder' WHERE id=?").run(entry.question, entry.answer, revive ? 1 : 0, row.id);
        counts.updated++;
      } else {
        if (revive) db.prepare("UPDATE chatbot_knowledge SET active=1, sync_state='' WHERE id=?").run(row.id);
        counts.unchanged++;
      }
    }
    for (const [key, row] of existing) {
      if (seen.has(key)) continue;
      if (row.manual_edit) { db.prepare("UPDATE chatbot_knowledge SET sync_note='Bagian ini tidak ada lagi di berkas sumber.' WHERE id=?").run(row.id); counts.kept_manual++; }
      else { db.prepare('DELETE FROM chatbot_knowledge WHERE id=?').run(row.id); counts.removed++; }
    }
    return counts;
  }

  async function run(trigger = 'manual') {
    const folder = String(settings()?.folder_path || '').trim();
    const report = { trigger, folder, started_at: new Date().toISOString(), finished_at: null, files_found: 0, read: 0, unchanged: 0, skipped: 0, missing: 0,
      added: 0, updated: 0, removed: 0, deactivated: 0, kept_manual: 0, policy_entries: 0, errors: [], files: [], error: '' };
    try {
      if (!folder) throw new Error('Path folder produk belum diisi.');
      try { const info = await stat(folder); if (!info.isDirectory()) throw Object.assign(new Error('bukan folder'), { code: 'ENOTDIR' }); }
      catch (error) { throw accessError(folder, error); }
      const files = await walk(folder, report);
      report.files_found = files.length;
      const known = new Map(db.prepare('SELECT * FROM chatbot_source_files WHERE root=?').all(folder).map(row => [row.rel_path, row]));
      const seen = new Set();
      for (const full of files) {
        const rel = relative(folder, full);
        seen.add(rel);
        let info;
        try { info = await stat(full); } catch (error) { report.errors.push({ path: rel, error: error.code || error.message }); continue; }
        const mtime = Math.round(info.mtimeMs), row = known.get(rel);
        const importAlive = row?.import_id && db.prepare('SELECT 1 FROM chatbot_imports WHERE id=?').get(row.import_id);
        if (row && row.status === 'ok' && row.mtime_ms === mtime && row.size === info.size && importAlive) { report.unchanged++; continue; }
        try {
          const parsed = await parseFile(full, rel);
          if (!parsed.entries.length) throw new Error('Tidak ada teks yang dapat dijadikan pengetahuan.');
          db.exec('BEGIN');
          try {
            const label = parsed.code ? `Folder: ${parsed.code} — ${basename(full)}` : `Folder: ${rel}`;
            const importId = ensureImport(importAlive ? row.import_id : null, label.slice(0, 120), extname(full).slice(1).toLowerCase());
            const counts = applyEntries(importId, parsed.entries);
            db.prepare(`INSERT INTO chatbot_source_files (root, rel_path, mtime_ms, size, import_id, status, error, entries, product_code, policy_json, synced_at)
              VALUES (?,?,?,?,?,'ok','',?,?,?,CURRENT_TIMESTAMP)
              ON CONFLICT(root, rel_path) DO UPDATE SET mtime_ms=excluded.mtime_ms, size=excluded.size, import_id=excluded.import_id, status='ok', error='',
              entries=excluded.entries, product_code=excluded.product_code, policy_json=excluded.policy_json, synced_at=CURRENT_TIMESTAMP`)
              .run(folder, rel, mtime, info.size, importId, parsed.entries.length, parsed.code || '', JSON.stringify(parsed.policies || {}));
            db.exec('COMMIT');
            for (const name of ['added', 'updated', 'removed', 'kept_manual']) report[name] += counts[name];
            report.read++;
            report.files.push({ path: rel, code: parsed.code || '', entries: parsed.entries.length, ...counts, note: parsed.note || '' });
          } catch (error) { db.exec('ROLLBACK'); throw error; }
        } catch (error) {
          report.errors.push({ path: rel, error: error.message });
          db.prepare(`INSERT INTO chatbot_source_files (root, rel_path, mtime_ms, size, status, error) VALUES (?,?,?,?,'error',?)
            ON CONFLICT(root, rel_path) DO UPDATE SET mtime_ms=excluded.mtime_ms, size=excluded.size, status='error', error=excluded.error, synced_at=CURRENT_TIMESTAMP`)
            .run(folder, rel, mtime, info.size, String(error.message).slice(0, 300));
        }
      }
      // Berkas yang hilang dari folder: entrinya dinonaktifkan (yang diedit manual dibiarkan aktif).
      for (const [rel, row] of known) {
        if (seen.has(rel) || row.status === 'missing') continue;
        report.missing++;
        if (row.import_id) report.deactivated += Number(db.prepare("UPDATE chatbot_knowledge SET active=0, sync_state='missing' WHERE import_id=? AND manual_edit=0 AND active=1").run(row.import_id).changes);
        db.prepare("UPDATE chatbot_source_files SET status='missing', synced_at=CURRENT_TIMESTAMP WHERE id=?").run(row.id);
      }
      // Kebijakan toko gabungan dari semua berkas yang masih ada.
      const groups = db.prepare("SELECT policy_json FROM chatbot_source_files WHERE root=? AND status='ok'").all(folder).map(row => { try { return JSON.parse(row.policy_json); } catch { return {}; } });
      const policies = policyEntries(groups);
      const policyImport = db.prepare("SELECT id FROM chatbot_imports WHERE source_type='folder' AND format='kebijakan' LIMIT 1").get()?.id;
      if (policies.length || policyImport) {
        db.exec('BEGIN');
        try {
          const id = ensureImport(policyImport, 'Kebijakan toko (folder produk)', 'kebijakan');
          const counts = applyEntries(id, policies);
          db.exec('COMMIT');
          for (const name of ['added', 'updated', 'removed', 'kept_manual']) report[name] += counts[name];
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      report.policy_entries = policies.length;
    } catch (error) {
      report.error = error.message;
    } finally {
      report.finished_at = new Date().toISOString();
      report.files = report.files.slice(0, 200);
      report.errors = report.errors.slice(0, 200);
      db.prepare('UPDATE chatbot_settings SET folder_last_sync_at=CURRENT_TIMESTAMP, folder_last_report=? WHERE id=1').run(JSON.stringify(report));
      invalidate();
      log(`Sinkron folder (${trigger}): ${report.read} dibaca, ${report.unchanged} tidak berubah, +${report.added} ~${report.updated} -${report.removed}, ${report.errors.length} galat${report.error ? ` — ${report.error}` : ''}`);
    }
    return report;
  }

  return {
    // Hanya satu sinkron berjalan; panggilan kedua menunggu hasil yang sama.
    sync(trigger) { if (!running) running = run(trigger).finally(() => { running = null; }); return running; },
    get running() { return Boolean(running); },
    // Sinkron otomatis: diperiksa tiap 10 menit, berjalan bila sudah lewat N jam (0 = mati). Tidak menahan start server.
    startAuto() {
      const tick = () => {
        try {
          const setting = settings(), hours = Number(setting?.folder_sync_hours || 0);
          const last = setting?.folder_last_sync_at ? Date.parse(`${setting.folder_last_sync_at.replace(' ', 'T')}Z`) : 0;
          if (hours > 0 && !running && Date.now() - last >= hours * 3600_000) this.sync('otomatis').catch(() => {});
        } catch (error) { log('Sinkron otomatis gagal:', error.message); }
        setTimeout(tick, 10 * 60_000).unref?.();
      };
      setTimeout(tick, 60_000).unref?.();
    },
  };
}
