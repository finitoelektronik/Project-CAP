// Chatbot WhatsApp — membalas chat masuk dari pengetahuan yang diimpor, tanpa AI.
// Mesin jawab (normalisasi + BM25) ada di engine.mjs. Modul ini hanya menulis tabel chatbot_*.
// Pesan masuk & pengiriman balasan memakai layanan modul WhatsApp:
//   whatsapp.langganan_pesan_masuk(handler) dan whatsapp.kirim_balasan({ phone, message, sent_by }).
// Modul chatbot dimuat sebelum whatsapp (urutan abjad), jadi layanan diambil secara lazy.
import { buildIndex, search, parseKnowledge, tokenize, binaryReason } from './engine.mjs';
import { readXlsx, xlsxKnowledge } from './xlsx.mjs';
import { setupFolderSchema, createFolderSync } from './folder-sync.mjs';

const SUBSCRIBE_SERVICE = 'whatsapp.langganan_pesan_masuk';
const SEND_SERVICE = 'whatsapp.kirim_balasan';
const MAX_IMPORT_CHARS = 3_000_000, MAX_IMPORT_ENTRIES = 5000;
const DEFAULT_FALLBACK = 'Terima kasih sudah menghubungi kami. Pertanyaan Anda akan dijawab oleh admin kami secepatnya.';

export async function register(ctx) {
  const { db, json, readJson } = ctx;

  db.exec(`CREATE TABLE IF NOT EXISTS chatbot_imports (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, source_type TEXT NOT NULL DEFAULT 'teks', format TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS chatbot_knowledge (
  id INTEGER PRIMARY KEY, import_id INTEGER REFERENCES chatbot_imports(id) ON DELETE CASCADE,
  question TEXT NOT NULL DEFAULT '', answer TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_by TEXT NOT NULL DEFAULT ''
) STRICT;
CREATE INDEX IF NOT EXISTS idx_chatbot_knowledge_import ON chatbot_knowledge(import_id);
CREATE TABLE IF NOT EXISTS chatbot_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), auto_reply INTEGER NOT NULL DEFAULT 0, threshold REAL NOT NULL DEFAULT 0.45,
  fallback_mode TEXT NOT NULL DEFAULT 'message', fallback_message TEXT NOT NULL DEFAULT '',
  min_gap_seconds INTEGER NOT NULL DEFAULT 30, max_per_hour INTEGER NOT NULL DEFAULT 10,
  hours_enabled INTEGER NOT NULL DEFAULT 0, hours_start TEXT NOT NULL DEFAULT '08:00', hours_end TEXT NOT NULL DEFAULT '17:00',
  max_age_minutes INTEGER NOT NULL DEFAULT 15,
  updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE TABLE IF NOT EXISTS chatbot_replies (
  id INTEGER PRIMARY KEY, phone TEXT NOT NULL, profile_name TEXT NOT NULL DEFAULT '', wa_message_id TEXT NOT NULL DEFAULT '',
  incoming TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', reply TEXT NOT NULL DEFAULT '',
  knowledge_id INTEGER, score REAL NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
CREATE INDEX IF NOT EXISTS idx_chatbot_replies_phone ON chatbot_replies(phone, created_at);
CREATE INDEX IF NOT EXISTS idx_chatbot_replies_message ON chatbot_replies(wa_message_id);`);
  db.prepare('INSERT OR IGNORE INTO chatbot_settings (id, fallback_message) VALUES (1, ?)').run(DEFAULT_FALLBACK);
  setupFolderSchema(db);

  const clip = (value, max) => String(value ?? '').slice(0, max);
  const username = user => String(user?.username || '');
  const isMaster = user => user?.role === 'master';
  const settings = () => db.prepare('SELECT * FROM chatbot_settings WHERE id=1').get();

  // ---- Indeks pencarian di memori, dibangun ulang setelah pengetahuan berubah ----
  let index = null;
  const invalidate = () => { index = null; };
  const folderSync = createFolderSync({ db, log: (...args) => ctx.log(...args), invalidate });
  function folderStatus() {
    const s = settings();
    let report = null;
    try { report = s.folder_last_report ? JSON.parse(s.folder_last_report) : null; } catch { report = null; }
    const files = db.prepare('SELECT status, COUNT(*) AS total FROM chatbot_source_files WHERE root=? GROUP BY status').all(s.folder_path);
    return { path: s.folder_path, sync_hours: s.folder_sync_hours, last_sync_at: s.folder_last_sync_at, running: folderSync.running, report,
      files: Object.fromEntries(files.map(row => [row.status, row.total])) };
  }
  const currentIndex = () => {
    if (!index) index = buildIndex(db.prepare(`SELECT k.id, k.question, k.answer, k.import_id, COALESCE(i.name, 'Manual') AS import_name
      FROM chatbot_knowledge k LEFT JOIN chatbot_imports i ON i.id = k.import_id WHERE k.active=1 ORDER BY k.id`).all());
    return index;
  };

  // Jawaban untuk satu pesan. matched=false bila skor di bawah ambang.
  function answer(text) {
    const setting = settings();
    const result = search(currentIndex(), text, 3);
    const best = result.candidates[0] || null;
    const matched = Boolean(best && best.score >= setting.threshold);
    return {
      matched, threshold: setting.threshold,
      reply: matched ? best.entry.answer : (setting.fallback_mode === 'message' ? setting.fallback_message : ''),
      fallback_mode: setting.fallback_mode,
      best: best ? { id: best.entry.id, score: best.score } : null,
      tokens: result.tokens.map(item => item.corrected ? `${item.original}→${item.token}` : item.token),
      candidates: result.candidates.map(item => ({ id: item.entry.id, question: item.entry.question, answer: item.entry.answer, import_name: item.entry.import_name, score: item.score, bm25: item.bm25, matched: item.matched })),
    };
  }

  // ---- Layanan WhatsApp (lazy) ----
  let subscribed = false, unsubscribe = null, subscribeError = '';
  const sendService = () => ctx.services.use(SEND_SERVICE);
  function trySubscribe() {
    if (subscribed) return true;
    const subscribe = ctx.services.use(SUBSCRIBE_SERVICE);
    if (typeof subscribe !== 'function') return false;
    try {
      const result = subscribe(event => handleIncoming(event));
      unsubscribe = typeof result === 'function' ? result : null;
      subscribed = true; subscribeError = '';
      ctx.log('Berlangganan pesan masuk WhatsApp.');
    } catch (error) { subscribeError = error.message; }
    return subscribed;
  }
  function serviceStatus() {
    trySubscribe();
    const canSend = typeof sendService() === 'function';
    return { subscribed, can_send: canSend, ready: subscribed && canSend, error: subscribeError,
      note: subscribed && canSend ? '' : 'WhatsApp belum menyediakan layanan balasan.' };
  }

  // ---- Balas otomatis ----
  const logReply = db.prepare(`INSERT INTO chatbot_replies (phone, profile_name, wa_message_id, incoming, status, reason, reply, knowledge_id, score, error)
    VALUES (?,?,?,?,?,?,?,?,?,?)`);
  const minutesOf = value => { const [h, m] = String(value).split(':').map(Number); return h * 60 + m; };
  function withinHours(setting, now = new Date()) {
    if (!setting.hours_enabled) return true;
    const minute = now.getHours() * 60 + now.getMinutes(), start = minutesOf(setting.hours_start), end = minutesOf(setting.hours_end);
    return start <= end ? minute >= start && minute < end : minute >= start || minute < end; // mendukung lewat tengah malam
  }
  const sqlAge = sentAt => { const time = Date.parse(`${String(sentAt || '').replace(' ', 'T')}Z`); return Number.isFinite(time) ? (Date.now() - time) / 60000 : 0; };

  // Pesan dari nomor yang sama diproses berurutan agar jeda & batas per jam dihitung benar.
  const queues = new Map();
  function handleIncoming(event) {
    const phone = String(event?.phone || '').replace(/\D/g, '');
    if (!phone) return Promise.resolve();
    const previous = queues.get(phone) || Promise.resolve();
    const next = previous.then(() => processIncoming({ ...event, phone })).catch(error => ctx.log('Balas otomatis gagal:', error.message));
    queues.set(phone, next);
    next.finally(() => { if (queues.get(phone) === next) queues.delete(phone); });
    return next;
  }

  async function processIncoming(event) {
    const setting = settings();
    if (!setting.auto_reply) return { status: 'off' };
    const phone = event.phone, body = clip(event.body, 4096), messageId = clip(event.wa_message_id, 200), profile = clip(event.profile_name, 120);
    if (messageId && db.prepare('SELECT 1 FROM chatbot_replies WHERE wa_message_id=? LIMIT 1').get(messageId)) return { status: 'duplicate' };
    const skip = reason => { logReply.run(phone, profile, messageId, body, 'skipped', reason, '', null, 0, ''); return { status: 'skipped', reason }; };
    if (event.type !== 'text') return skip(`Jenis pesan ${event.type || 'tidak dikenal'} tidak dibalas.`);
    if (!body.trim()) return skip('Pesan kosong.');
    if (setting.max_age_minutes > 0 && sqlAge(event.sent_at) > setting.max_age_minutes) return skip(`Pesan lebih lama dari ${setting.max_age_minutes} menit.`);
    if (!withinHours(setting)) return skip(`Di luar jam aktif ${setting.hours_start}–${setting.hours_end}.`);
    if (setting.min_gap_seconds > 0) {
      const recent = db.prepare(`SELECT 1 FROM chatbot_replies WHERE phone=? AND status IN ('sent','fallback') AND created_at > datetime('now', ?) LIMIT 1`).get(phone, `-${setting.min_gap_seconds} seconds`);
      if (recent) return skip(`Jeda minimal ${setting.min_gap_seconds} detik per nomor.`);
    }
    if (setting.max_per_hour > 0) {
      const count = db.prepare(`SELECT COUNT(*) AS total FROM chatbot_replies WHERE phone=? AND status IN ('sent','fallback') AND created_at > datetime('now','-1 hour')`).get(phone).total;
      if (count >= setting.max_per_hour) return skip(`Batas ${setting.max_per_hour} balasan per jam untuk nomor ini tercapai.`);
    }
    const result = answer(body), score = result.best?.score || 0, knowledgeId = result.matched ? result.best.id : null;
    if (!result.matched) {
      if (setting.fallback_mode !== 'message' || !result.reply) return skip(`Skor ${score.toFixed(2)} di bawah ambang ${setting.threshold} — tidak membalas.`);
      // Pesan cadangan cukup sekali per jam per nomor agar tidak mengganggu.
      const sentFallback = db.prepare(`SELECT 1 FROM chatbot_replies WHERE phone=? AND status='fallback' AND created_at > datetime('now','-1 hour') LIMIT 1`).get(phone);
      if (sentFallback) return skip(`Skor ${score.toFixed(2)} di bawah ambang; pesan cadangan sudah dikirim dalam 1 jam terakhir.`);
    }
    const send = sendService();
    if (typeof send !== 'function') {
      logReply.run(phone, profile, messageId, body, 'failed', 'Layanan kirim WhatsApp belum tersedia.', result.reply, knowledgeId, score, 'Layanan kirim WhatsApp belum tersedia.');
      return { status: 'failed' };
    }
    let sent;
    try { sent = await send({ phone, message: result.reply, sent_by: 'chatbot' }); }
    catch (error) { sent = { ok: false, error: error.message }; }
    const status = !sent?.ok ? 'failed' : result.matched ? 'sent' : 'fallback';
    const reason = result.matched ? `Cocok dengan entri #${knowledgeId} (skor ${score.toFixed(2)}).` : `Skor ${score.toFixed(2)} di bawah ambang ${setting.threshold} — pesan cadangan.`;
    logReply.run(phone, profile, messageId, body, status, reason, clip(result.reply, 4096), knowledgeId, score, sent?.ok ? '' : clip(sent?.error || 'Pengiriman gagal.', 300));
    return { status, reason };
  }

  // ---- Pengetahuan ----
  function listKnowledge(url) {
    const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const importId = url.searchParams.get('import_id');
    const where = [], params = [];
    if (importId === 'manual') where.push('k.import_id IS NULL');
    else if (importId) { where.push('k.import_id = ?'); params.push(Number(importId)); }
    if (q) { where.push("(lower(k.question) LIKE ? ESCAPE '\\' OR lower(k.answer) LIKE ? ESCAPE '\\')"); const like = `%${q.replace(/[\\%_]/g, char => `\\${char}`)}%`; params.push(like, like); }
    const entries = db.prepare(`SELECT k.id, k.import_id, COALESCE(i.name, 'Manual') AS import_name, COALESCE(i.source_type, '') AS source_type, k.question, k.answer, k.active, k.updated_at, k.updated_by,
      k.source_key, k.manual_edit, k.sync_state, k.sync_note
      FROM chatbot_knowledge k LEFT JOIN chatbot_imports i ON i.id = k.import_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY k.id DESC LIMIT 1000`).all(...params);
    const total = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(active),0) AS active FROM chatbot_knowledge').get();
    return { entries, imports: listImports(), total: total.total, active: total.active };
  }
  const listImports = () => db.prepare(`SELECT i.id, i.name, i.source_type, i.format, i.created_by, i.created_at, COUNT(k.id) AS entries, COALESCE(SUM(k.active),0) AS active
    FROM chatbot_imports i LEFT JOIN chatbot_knowledge k ON k.import_id = i.id GROUP BY i.id ORDER BY i.id DESC`).all();

  // .xlsx dikirim browser sebagai base64; hanya sheet bertabel Pertanyaan/Jawaban yang dipakai.
  // data.sheets (opsional) = daftar nama sheet yang dipilih pengguna.
  function parseXlsx(data) {
    const buffer = Buffer.from(String(data.file_base64 || ''), 'base64');
    if (!buffer.length) throw new Error('Berkas .xlsx kosong.');
    if (buffer.length > MAX_IMPORT_CHARS) throw new Error('Berkas .xlsx terlalu besar (maks. ±3 MB).');
    const sheets = xlsxKnowledge(readXlsx(buffer));
    const chosen = Array.isArray(data.sheets) ? new Set(data.sheets.map(String)) : null;
    const report = sheets.map(sheet => ({ name: sheet.name, usable: sheet.usable, reason: sheet.reason || '', header_row: sheet.header_row || null,
      count: sheet.entries.length, ignored: sheet.ignored, selected: sheet.usable && (!chosen || chosen.has(sheet.name)) }));
    const used = sheets.filter((sheet, i) => report[i].selected);
    const entries = used.flatMap(sheet => sheet.entries.map(entry => ({ question: clip(entry.question, 1000), answer: clip(entry.answer, 4000) })));
    return { format: 'xlsx', entries, ignored: used.reduce((sum, sheet) => sum + sheet.ignored, 0), sheets: report };
  }

  function importKnowledge(data, user) {
    const isXlsx = /\.xlsx$/i.test(String(data.file_name || '')) || data.format === 'xlsx';
    if (/\.(xls|xlsm|xlsb|ods|docx?|pdf)$/i.test(String(data.file_name || ''))) throw new Error('Format berkas ini tidak didukung. Simpan sebagai .xlsx (Excel) atau gunakan .txt, .md, .csv, .json.');
    let parsed;
    if (isXlsx) parsed = parseXlsx(data);
    else {
      const text = String(data.text ?? '');
      if (text.length > MAX_IMPORT_CHARS) throw new Error('Teks impor terlalu besar (maks. ±3 MB).');
      parsed = parseKnowledge(text, { format: String(data.format || 'auto'), fileName: String(data.file_name || '') });
    }
    const sheetInfo = parsed.sheets ? { sheets: parsed.sheets } : {};
    if (data.preview && isXlsx && !parsed.entries.length) return { preview: true, format: parsed.format, ignored: parsed.ignored, count: 0, entries: [], ...sheetInfo };
    if (!parsed.entries.length) throw new Error(isXlsx ? 'Tidak ada sheet terpilih yang berisi kolom Pertanyaan dan Jawaban.' : 'Tidak ada entri pengetahuan yang dapat dibaca dari teks ini.');
    if (parsed.entries.length > MAX_IMPORT_ENTRIES) throw new Error(`Maksimal ${MAX_IMPORT_ENTRIES} entri per impor.`);
    if (data.preview) return { preview: true, format: parsed.format, ignored: parsed.ignored, count: parsed.entries.length, entries: parsed.entries.slice(0, 20), ...sheetInfo };
    const name = clip(String(data.name || data.file_name || '').trim() || `Impor ${new Date().toLocaleString('id-ID')}`, 120);
    const sourceType = data.file_name ? 'berkas' : 'teks';
    db.exec('BEGIN');
    try {
      const importId = Number(db.prepare('INSERT INTO chatbot_imports (name, source_type, format, created_by) VALUES (?,?,?,?)').run(name, sourceType, parsed.format, username(user)).lastInsertRowid);
      const insert = db.prepare('INSERT INTO chatbot_knowledge (import_id, question, answer, updated_by) VALUES (?,?,?,?)');
      for (const entry of parsed.entries) insert.run(importId, entry.question, entry.answer, username(user));
      db.exec('COMMIT');
      invalidate();
      return { ok: true, import_id: importId, name, format: parsed.format, count: parsed.entries.length, ignored: parsed.ignored, ...sheetInfo, ...listKnowledge(new URL('http://x/')) };
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  function saveEntry(id, data, user) {
    const current = id ? db.prepare('SELECT * FROM chatbot_knowledge WHERE id=?').get(id) : null;
    if (id && !current) throw new Error('Entri pengetahuan tidak ditemukan.');
    const question = clip(String(data.question ?? current?.question ?? '').trim(), 1000);
    const answerText = clip(String(data.answer ?? current?.answer ?? '').trim(), 4000);
    const active = data.active === undefined ? (current ? current.active : 1) : (data.active ? 1 : 0);
    if (!answerText) throw new Error('Jawaban wajib diisi.');
    const binary = binaryReason(`${question}\n${answerText}`);
    if (binary) throw new Error(`Entri tidak dapat disimpan: ${binary}.`);
    if (!tokenize(`${question} ${answerText}`).length) throw new Error('Entri tidak berisi kata yang dapat dicocokkan.');
    // Entri hasil sinkron folder yang isinya diubah pengguna ditandai manual_edit agar sinkron berikutnya tidak menimpanya.
    const edited = current && current.source_key && (question !== current.question || answerText !== current.answer);
    if (current) db.prepare(`UPDATE chatbot_knowledge SET question=?, answer=?, active=?, updated_at=CURRENT_TIMESTAMP, updated_by=?,
      manual_edit=CASE WHEN ? THEN 1 ELSE manual_edit END, sync_note=CASE WHEN ? THEN '' ELSE sync_note END WHERE id=?`).run(question, answerText, active, username(user), edited ? 1 : 0, edited ? 1 : 0, id);
    else db.prepare('INSERT INTO chatbot_knowledge (import_id, question, answer, active, updated_by) VALUES (NULL,?,?,?,?)').run(question, answerText, active, username(user));
    invalidate();
  }

  function saveSettings(data, user) {
    const current = settings();
    const number = (value, fallback, min, max) => { const n = Number(value ?? fallback); if (!Number.isFinite(n) || n < min || n > max) throw new Error(`Nilai harus antara ${min} dan ${max}.`); return n; };
    const time = (value, fallback) => { const text = String(value ?? fallback).trim(); if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error('Jam aktif memakai format JJ:MM, mis. 08:00.'); return text; };
    const mode = String(data.fallback_mode ?? current.fallback_mode);
    if (!['message', 'silent'].includes(mode)) throw new Error('Pilihan pesan cadangan tidak dikenal.');
    const fallbackMessage = clip(String(data.fallback_message ?? current.fallback_message).trim(), 1000);
    if (mode === 'message' && !fallbackMessage) throw new Error('Isi pesan cadangan atau pilih "tidak membalas".');
    const next = {
      auto_reply: data.auto_reply === undefined ? current.auto_reply : (data.auto_reply ? 1 : 0),
      threshold: number(data.threshold, current.threshold, 0.05, 1),
      fallback_mode: mode, fallback_message: fallbackMessage,
      min_gap_seconds: Math.round(number(data.min_gap_seconds, current.min_gap_seconds, 0, 86400)),
      max_per_hour: Math.round(number(data.max_per_hour, current.max_per_hour, 0, 1000)),
      hours_enabled: data.hours_enabled === undefined ? current.hours_enabled : (data.hours_enabled ? 1 : 0),
      hours_start: time(data.hours_start, current.hours_start), hours_end: time(data.hours_end, current.hours_end),
      max_age_minutes: Math.round(number(data.max_age_minutes, current.max_age_minutes, 0, 1440)),
    };
    db.prepare(`UPDATE chatbot_settings SET auto_reply=?, threshold=?, fallback_mode=?, fallback_message=?, min_gap_seconds=?, max_per_hour=?,
      hours_enabled=?, hours_start=?, hours_end=?, max_age_minutes=?, updated_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=1`)
      .run(next.auto_reply, next.threshold, next.fallback_mode, next.fallback_message, next.min_gap_seconds, next.max_per_hour,
        next.hours_enabled, next.hours_start, next.hours_end, next.max_age_minutes, username(user));
    if (next.auto_reply) trySubscribe();
  }

  function status(user) {
    const counts = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(active),0) AS active FROM chatbot_knowledge').get();
    const today = db.prepare(`SELECT status, COUNT(*) AS total FROM chatbot_replies WHERE created_at >= date('now') GROUP BY status`).all();
    const { folder_last_report, ...plain } = settings();
    return { settings: plain, can_edit_settings: isMaster(user), whatsapp: serviceStatus(), knowledge: counts, today: Object.fromEntries(today.map(row => [row.status, row.total])), folder: folderStatus() };
  }

  const replies = url => {
    const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
    const statusFilter = String(url.searchParams.get('status') || '');
    const rows = statusFilter
      ? db.prepare('SELECT * FROM chatbot_replies WHERE status=? ORDER BY id DESC LIMIT ?').all(statusFilter, limit)
      : db.prepare('SELECT * FROM chatbot_replies ORDER BY id DESC LIMIT ?').all(limit);
    return { replies: rows };
  };

  // Layanan baca untuk modul lain: jawaban chatbot untuk sebuah teks (tidak mengirim apa pun).
  ctx.services.provide('jawab', text => answer(String(text ?? '')));

  return {
    async routes({ req, res, url, user, path }) {
      const method = req.method;
      if (path === '/status' && method === 'GET') return json(res, 200, status(user)), true;
      if (path === '/settings' && method === 'PUT') {
        if (!isMaster(user)) return json(res, 403, { error: 'Hanya akun master yang dapat mengubah pengaturan chatbot.' }), true;
        saveSettings(await readJson(req), user);
        return json(res, 200, status(user)), true;
      }
      if (path === '/knowledge' && method === 'GET') return json(res, 200, listKnowledge(url)), true;
      if (path === '/knowledge' && method === 'POST') { saveEntry(null, await readJson(req), user); return json(res, 200, listKnowledge(url)), true; }
      const entryMatch = path.match(/^\/knowledge\/(\d+)$/);
      if (entryMatch && method === 'PUT') { saveEntry(Number(entryMatch[1]), await readJson(req), user); return json(res, 200, listKnowledge(url)), true; }
      if (entryMatch && method === 'DELETE') {
        const removed = db.prepare('DELETE FROM chatbot_knowledge WHERE id=?').run(Number(entryMatch[1]));
        if (!removed.changes) throw new Error('Entri pengetahuan tidak ditemukan.');
        invalidate();
        return json(res, 200, listKnowledge(url)), true;
      }
      if (path === '/import' && method === 'POST') return json(res, 200, importKnowledge(await readJson(req, 8_000_000), user)), true;
      const importMatch = path.match(/^\/imports\/(\d+)$/);
      if (importMatch && method === 'DELETE') {
        const id = Number(importMatch[1]);
        db.exec('BEGIN');
        try {
          db.prepare('DELETE FROM chatbot_knowledge WHERE import_id=?').run(id);
          // Berkas folder yang impornya dihapus akan dibaca ulang pada sinkron berikutnya.
          db.prepare('DELETE FROM chatbot_source_files WHERE import_id=?').run(id);
          const removed = db.prepare('DELETE FROM chatbot_imports WHERE id=?').run(id);
          if (!removed.changes) throw new Error('Impor tidak ditemukan.');
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        invalidate();
        return json(res, 200, listKnowledge(url)), true;
      }
      if (importMatch && method === 'PUT') {
        const data = await readJson(req), id = Number(importMatch[1]);
        if (data.active !== undefined) db.prepare('UPDATE chatbot_knowledge SET active=?, updated_at=CURRENT_TIMESTAMP, updated_by=? WHERE import_id=?').run(data.active ? 1 : 0, username(user), id);
        if (data.name !== undefined) { const name = clip(String(data.name).trim(), 120); if (!name) throw new Error('Nama impor wajib diisi.'); db.prepare('UPDATE chatbot_imports SET name=? WHERE id=?').run(name, id); }
        invalidate();
        return json(res, 200, listKnowledge(url)), true;
      }
      // Uji chatbot: hanya menghitung jawaban, tidak mengirim apa pun ke WhatsApp.
      if (path === '/test' && method === 'POST') {
        const message = clip(String((await readJson(req)).message || '').trim(), 4096);
        if (!message) throw new Error('Tulis pertanyaan untuk diuji.');
        return json(res, 200, answer(message)), true;
      }
      if (path === '/replies' && method === 'GET') return json(res, 200, replies(url)), true;
      // Folder produk: pengaturan & sinkron hanya untuk akun master.
      if (path === '/folder' && method === 'GET') return json(res, 200, folderStatus()), true;
      if (path === '/folder' && method === 'PUT') {
        if (!isMaster(user)) return json(res, 403, { error: 'Hanya akun master yang dapat mengubah folder produk.' }), true;
        const data = await readJson(req);
        const folder = String(data.folder_path ?? settings().folder_path).trim();
        if (folder.length > 400 || /[\u0000<>|"?*]/.test(folder)) throw new Error('Path folder tidak valid.');
        if (folder && !/^(\\\\[^\\]+\\[^\\]+|[A-Za-z]:\\)/.test(folder)) throw new Error('Gunakan path UNC (\\\\server\\share\\…) atau path drive (D:\\…).');
        const hours = Number(data.folder_sync_hours ?? settings().folder_sync_hours);
        if (!Number.isInteger(hours) || hours < 0 || hours > 720) throw new Error('Interval sinkron otomatis 0–720 jam (0 = mati).');
        db.prepare('UPDATE chatbot_settings SET folder_path=?, folder_sync_hours=?, updated_by=?, updated_at=CURRENT_TIMESTAMP WHERE id=1').run(folder.replace(/[\\/]+$/, '') || folder, hours, username(user));
        return json(res, 200, folderStatus()), true;
      }
      if (path === '/folder/sync' && method === 'POST') {
        if (!isMaster(user)) return json(res, 403, { error: 'Hanya akun master yang dapat menjalankan sinkron folder.' }), true;
        const report = await folderSync.sync('manual');
        return json(res, 200, { ...folderStatus(), report }), true;
      }
      return false;
    },
    // Coba berlangganan pesan masuk sampai modul WhatsApp selesai dimuat (tiap 2 detik, lalu tiap 30 detik).
    startup() {
      let attempts = 0;
      const attempt = () => {
        if (trySubscribe()) return;
        attempts++;
        setTimeout(attempt, attempts < 30 ? 2_000 : 30_000).unref?.();
      };
      setTimeout(attempt, 500).unref?.();
      folderSync.startAuto();
    },
    // Untuk uji skrip (tidak dipakai inti).
    _test: { handleIncoming, answer, trySubscribe, withinHours, folderSync },
  };
}
