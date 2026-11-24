// WhatsApp Business — Kotak Masuk.
// Meta mengirim setiap chat yang masuk ke nomor bisnis (Phone Number ID di pengaturan
// WhatsApp) ke webhook CAP: /api/whatsapp/webhook. Pesan disimpan di tabel milik modul
// ini lalu ditampilkan di tab "Kotak Masuk" (submenu WhatsApp).
//
// Webhook harus dapat dibuka Meta tanpa login CAP, sehingga app.mjs meneruskannya ke
// layanan `whatsapp.webhook` sebelum pemeriksaan sesi. Rute baca kotak masuk diteruskan
// app.mjs ke layanan `whatsapp.inbox` setelah memeriksa hak akses whatsapp/whatsapp_external.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const TEXT_LIMIT = 4096;

export async function register(ctx) {
  const { db, json, readJson, readBuffer } = ctx;

  db.exec(`CREATE TABLE IF NOT EXISTS whatsapp_inbox_messages (
  id INTEGER PRIMARY KEY, wa_message_id TEXT NOT NULL UNIQUE, phone TEXT NOT NULL, profile_name TEXT NOT NULL DEFAULT '',
  phone_number_id TEXT NOT NULL DEFAULT '', type TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', media_id TEXT NOT NULL DEFAULT '',
  media_mime TEXT NOT NULL DEFAULT '', media_filename TEXT NOT NULL DEFAULT '', context_id TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, read_at TEXT, read_by TEXT NOT NULL DEFAULT '',
  raw TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbox_phone ON whatsapp_inbox_messages(phone, sent_at);
CREATE INDEX IF NOT EXISTS idx_whatsapp_inbox_unread ON whatsapp_inbox_messages(read_at);
CREATE TABLE IF NOT EXISTS whatsapp_inbox_settings (
  id INTEGER PRIMARY KEY CHECK(id=1), verify_token TEXT NOT NULL DEFAULT '', app_secret TEXT NOT NULL DEFAULT '',
  last_event_at TEXT, last_event_note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
) STRICT;
INSERT OR IGNORE INTO whatsapp_inbox_settings (id) VALUES (1);`);
  // Balasan dari Kotak Masuk disimpan di tabel yang sama (direction='out') agar tampil dalam percakapan.
  const inboxColumns = db.prepare('PRAGMA table_info(whatsapp_inbox_messages)').all().map(column => column.name);
  if (!inboxColumns.includes('direction')) db.exec("ALTER TABLE whatsapp_inbox_messages ADD COLUMN direction TEXT NOT NULL DEFAULT 'in'");
  if (!inboxColumns.includes('sent_by')) db.exec("ALTER TABLE whatsapp_inbox_messages ADD COLUMN sent_by TEXT NOT NULL DEFAULT ''");
  if (!inboxColumns.includes('error')) db.exec("ALTER TABLE whatsapp_inbox_messages ADD COLUMN error TEXT NOT NULL DEFAULT ''");
  // Relay Cloudflare Worker: dipakai bila CAP hanya dapat diakses dari LAN (Meta tidak dapat memanggil CAP langsung).
  const settingColumns = db.prepare('PRAGMA table_info(whatsapp_inbox_settings)').all().map(column => column.name);
  // waba_id: WhatsApp Business Account pemilik nomor, untuk membaca daftar template dari Meta.
  for (const [name, type] of [['relay_url', "TEXT NOT NULL DEFAULT ''"], ['relay_key', "TEXT NOT NULL DEFAULT ''"], ['relay_last_pull_at', 'TEXT'], ['relay_last_error', "TEXT NOT NULL DEFAULT ''"], ['waba_id', "TEXT NOT NULL DEFAULT ''"]])
    if (!settingColumns.includes(name)) db.exec(`ALTER TABLE whatsapp_inbox_settings ADD COLUMN ${name} ${type}`);
  // Token verifikasi awal dibuat acak agar webhook tidak pernah aktif dengan token kosong.
  if (!db.prepare('SELECT verify_token FROM whatsapp_inbox_settings WHERE id=1').get().verify_token)
    db.prepare('UPDATE whatsapp_inbox_settings SET verify_token=? WHERE id=1').run(`cap-${randomBytes(12).toString('hex')}`);

  const inboxSetting = () => db.prepare('SELECT * FROM whatsapp_inbox_settings WHERE id=1').get();
  const apiSetting = () => db.prepare('SELECT phone_number_id, access_token, api_version FROM whatsapp_settings WHERE id=1').get() || {};
  const noteEvent = note => db.prepare('UPDATE whatsapp_inbox_settings SET last_event_at=CURRENT_TIMESTAMP, last_event_note=? WHERE id=1').run(String(note).slice(0, 300));
  const sqlTime = seconds => { const value = Number(seconds); const date = Number.isFinite(value) && value > 0 ? new Date(value * 1000) : new Date(); return date.toISOString().slice(0, 19).replace('T', ' '); };
  const clip = (value, max = TEXT_LIMIT) => String(value ?? '').slice(0, max);

  // Ringkasan isi pesan per jenis (teks, media, lokasi, tombol, reaksi, ...).
  function messageContent(message) {
    const type = String(message.type || 'unknown');
    const media = message[type] && typeof message[type] === 'object' ? message[type] : {};
    switch (type) {
      case 'text': return { type, body: clip(message.text?.body) };
      case 'image': case 'video': case 'audio': case 'document': case 'sticker':
        return { type, body: clip(media.caption), media_id: clip(media.id, 200), media_mime: clip(media.mime_type, 120), media_filename: clip(media.filename, 200) };
      case 'location': { const loc = message.location || {}; return { type, body: clip([loc.name, loc.address, loc.latitude !== undefined ? `${loc.latitude}, ${loc.longitude}` : ''].filter(Boolean).join(' · ')) }; }
      case 'contacts': return { type, body: clip((message.contacts || []).map(item => [item.name?.formatted_name, ...(item.phones || []).map(phone => phone.phone)].filter(Boolean).join(' ')).join('; ')) };
      case 'button': return { type, body: clip(message.button?.text || message.button?.payload) };
      case 'interactive': { const reply = message.interactive?.button_reply || message.interactive?.list_reply || {}; return { type, body: clip([reply.title, reply.description].filter(Boolean).join(' — ')) }; }
      case 'reaction': return { type, body: clip(message.reaction?.emoji || '(reaksi dihapus)'), context_id: clip(message.reaction?.message_id, 200) };
      case 'order': return { type, body: clip(`${(message.order?.product_items || []).length} produk dipesan${message.order?.text ? ` · ${message.order.text}` : ''}`) };
      case 'system': return { type, body: clip(message.system?.body) };
      default: return { type, body: clip(message.errors?.[0]?.title || message.errors?.[0]?.message || 'Jenis pesan belum didukung WhatsApp Cloud API.') };
    }
  }

  const insertMessage = db.prepare(`INSERT OR IGNORE INTO whatsapp_inbox_messages
    (wa_message_id, phone, profile_name, phone_number_id, type, body, media_id, media_mime, media_filename, context_id, sent_at, raw)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);

  // ---- Langganan pesan masuk (layanan `whatsapp.langganan_pesan_masuk`) ----
  // Handler dipanggil asinkron setelah pesan tersimpan agar webhook tetap cepat menjawab Meta.
  // Galat handler hanya dicatat; penyimpanan pesan tidak pernah gagal karena pelanggan.
  const incomingHandlers = new Set();
  function notifyIncoming(event) {
    for (const handler of incomingHandlers) {
      setImmediate(() => {
        Promise.resolve().then(() => handler({ ...event }))
          .catch(error => ctx.log?.('Pelanggan pesan masuk gagal:', error?.message || error));
      });
    }
  }
  function subscribeIncoming(handler) {
    if (typeof handler !== 'function') throw new Error('Pelanggan pesan masuk harus berupa fungsi.');
    incomingHandlers.add(handler);
    return () => { incomingHandlers.delete(handler); };
  }

  // ---- Fungsi kirim dari app.mjs (diatur sekali lewat layanan `whatsapp.atur_pengirim`) ----
  // send(phone, { message, image }) -> { ok, error, code }; memakai jalur kirim yang sama dengan Kotak Masuk
  // sehingga setiap pengiriman tercatat di whatsapp_message_log (kuota).
  let sender = null;

  function storePayload(payload) {
    const registered = String(apiSetting().phone_number_id || '');
    let stored = 0, skipped = 0, statuses = 0;
    for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        if (change?.field !== 'messages') continue;
        const value = change.value || {}, numberId = String(value.metadata?.phone_number_id || '');
        // Hanya chat untuk nomor yang terdaftar di pengaturan API yang disimpan.
        if (registered && numberId && numberId !== registered) { skipped += (value.messages || []).length; continue; }
        const names = new Map((value.contacts || []).map(item => [String(item.wa_id || ''), String(item.profile?.name || '')]));
        statuses += (value.statuses || []).length;
        for (const message of value.messages || []) {
          if (!message?.id || !message?.from) continue;
          const content = messageContent(message), phone = String(message.from).replace(/\D/g, '');
          const result = insertMessage.run(clip(message.id, 200), phone, clip(names.get(String(message.from)) || '', 120), numberId, content.type,
            content.body || '', content.media_id || '', content.media_mime || '', content.media_filename || '',
            content.context_id || clip(message.context?.id, 200), sqlTime(message.timestamp), clip(JSON.stringify(message), 20000));
          if (result.changes) { stored++; notifyIncoming({ phone, profile_name: clip(names.get(String(message.from)) || '', 120), type: content.type, body: content.body || '', wa_message_id: clip(message.id, 200), sent_at: sqlTime(message.timestamp) }); }
        }
      }
    }
    return { stored, skipped, statuses };
  }

  const validSignature = (secret, raw, header) => {
    const given = String(header || '');
    if (!given.startsWith('sha256=')) return false;
    const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`);
    const actual = Buffer.from(given);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  };

  // Webhook publik untuk Meta (GET = verifikasi, POST = notifikasi pesan).
  async function webhook({ req, res, url }) {
    const setting = inboxSetting();
    if (req.method === 'GET') {
      const mode = url.searchParams.get('hub.mode'), token = url.searchParams.get('hub.verify_token'), challenge = url.searchParams.get('hub.challenge') || '';
      if (mode === 'subscribe' && setting.verify_token && token === setting.verify_token) {
        noteEvent('Verifikasi webhook Meta berhasil.');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end(challenge);
      }
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Token verifikasi tidak cocok.');
    }
    if (req.method !== 'POST') { res.writeHead(405); return res.end(); }
    const raw = await readBuffer(req, 3 * 1024 * 1024);
    const result = processNotification(raw, req.headers['x-hub-signature-256']);
    res.writeHead(result.status, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end(result.message);
  }

  // Satu notifikasi Meta (langsung dari webhook atau ditarik dari relay Worker).
  function processNotification(raw, signature, via = '') {
    const setting = inboxSetting();
    if (setting.app_secret && !validSignature(setting.app_secret, raw, signature)) {
      noteEvent(`Ditolak${via}: tanda tangan X-Hub-Signature-256 tidak cocok dengan App Secret.`);
      return { status: 401, message: 'Tanda tangan tidak valid.' };
    }
    let payload;
    try { payload = JSON.parse(raw.toString('utf8') || '{}'); } catch { return { status: 400, message: 'JSON tidak valid.' }; }
    const result = storePayload(payload);
    if (result.stored) bumpInbox();
    noteEvent(`${result.stored} pesan baru${via}${result.skipped ? `, ${result.skipped} untuk nomor lain dilewati` : ''}${result.statuses ? `, ${result.statuses} status pengiriman` : ''}.`);
    return { status: 200, message: 'EVENT_RECEIVED' };
  }

  // ---- Relay Cloudflare Worker: CAP menarik notifikasi yang ditampung Worker ----
  // Long-poll: satu permintaan /pull?wait=25 ditahan Worker sampai ada chat baru (±1 detik), lalu langsung diulang.
  const RELAY_WAIT_SECONDS = 25, RELAY_IDLE_MS = 15_000, RELAY_ERROR_MS = 15_000, RELAY_REJECT_KEEP_MS = 60 * 60 * 1000;
  const relayBase = setting => String(setting.relay_url || '').replace(/\/+$/, '');
  async function relayFetch(setting, path, options = {}, timeoutMs = 20_000) {
    const response = await fetch(`${relayBase(setting)}${path}`, {
      ...options, signal: AbortSignal.timeout(timeoutMs),
      headers: { Authorization: `Bearer ${setting.relay_key}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error || `Relay menjawab HTTP ${response.status}.`);
    return data;
  }
  let relayBusy = false;
  async function pullRelay(waitSeconds = 0) {
    const setting = inboxSetting();
    if (relayBusy || !setting.relay_url || !setting.relay_key) return { skipped: true };
    relayBusy = true;
    let processed = 0;
    try {
      // Ambil per 50 sampai antrean kosong (dibatasi 20 putaran per siklus). Hanya putaran pertama yang menunggu.
      for (let round = 0; round < 20; round++) {
        const wait = round === 0 ? waitSeconds : 0;
        const { events = [] } = await relayFetch(setting, `/pull?limit=50${wait ? `&wait=${wait}` : ''}`, {}, (wait + 20) * 1000);
        if (!events.length) break;
        const done = [];
        let rejected = 0, dropped = 0;
        for (const event of events) {
          const result = processNotification(Buffer.from(String(event.body || ''), 'utf8'), event.signature, ' (via relay)');
          // Tanda tangan tidak cocok = App Secret di CAP kemungkinan salah: notifikasi DIBIARKAN di relay
          // agar tidak hilang dan diproses ulang setelah App Secret dibetulkan. JSON rusak tetap dibuang.
          // Yang ditolak lebih dari 1 jam dibuang: kiriman palsu tidak boleh menyumbat antrean selamanya.
          const age = Date.now() - Date.parse(`${String(event.received_at || '').replace(' ', 'T')}Z`);
          if (result.status !== 401) done.push(event.id);
          else if (age > RELAY_REJECT_KEEP_MS) { done.push(event.id); dropped++; }
          else rejected++;
        }
        if (done.length) await relayFetch(setting, '/ack', { method: 'POST', body: JSON.stringify({ ids: done }) });
        processed += done.length - dropped;
        if (dropped) noteEvent(`${dropped} notifikasi relay bertanda tangan salah dibuang (lebih dari 1 jam).`);
        if (rejected) {
          const note = `${rejected} notifikasi menunggu di relay karena tanda tangan tidak cocok — periksa App Secret di pengaturan webhook (App settings → Basic → App secret).`;
          db.prepare('UPDATE whatsapp_inbox_settings SET relay_last_pull_at=CURRENT_TIMESTAMP, relay_last_error=? WHERE id=1').run(note);
          return { processed, error: note };
        }
        if (events.length < 50) break;
      }
      db.prepare("UPDATE whatsapp_inbox_settings SET relay_last_pull_at=CURRENT_TIMESTAMP, relay_last_error='' WHERE id=1").run();
      return { processed };
    } catch (error) {
      db.prepare('UPDATE whatsapp_inbox_settings SET relay_last_pull_at=CURRENT_TIMESTAMP, relay_last_error=? WHERE id=1').run(clip(error.message, 300));
      return { processed, error: error.message };
    } finally { relayBusy = false; }
  }

  // Loop latar: long-poll terus selama relay aktif. Worker versi lama (tanpa ?wait) menjawab seketika,
  // jadi bila jawaban kosong datang terlalu cepat, loop beristirahat agar tidak membanjiri Worker.
  let relayLoopRunning = false;
  async function relayLoop() {
    if (relayLoopRunning) return;
    relayLoopRunning = true;
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms).unref?.());
    for (;;) {
      const setting = inboxSetting();
      if (!setting.relay_url || !setting.relay_key) { await pause(RELAY_IDLE_MS); continue; }
      const started = Date.now();
      const result = await pullRelay(RELAY_WAIT_SECONDS).catch(error => ({ error: error.message }));
      if (result.error) { await pause(RELAY_ERROR_MS); continue; }
      if (result.skipped) { await pause(1_000); continue; }
      if (!result.processed && Date.now() - started < 5_000) await pause(RELAY_IDLE_MS);
    }
  }

  // ---- Pemberitahuan ke browser: GET /api/whatsapp/inbox/wait?v=<versi> ditahan sampai kotak masuk berubah ----
  let inboxVersion = Date.now();
  const inboxWaiters = new Set();
  function bumpInbox() {
    inboxVersion++;
    for (const wake of inboxWaiters) wake();
    inboxWaiters.clear();
  }
  // Dilepas saat kotak masuk berubah, setelah ms, atau saat browser memutus koneksi (res 'close').
  function waitInboxChange(version, res, ms = 25_000) {
    if (String(version) !== String(inboxVersion)) return Promise.resolve();
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); inboxWaiters.delete(done); res.off?.('close', done); resolve(); };
      const timer = setTimeout(done, ms);
      inboxWaiters.add(done);
      res.on?.('close', done);
    });
  }

  // ---- Daftar template Meta (dipakai dropdown Pesan External; tersedia juga sebagai layanan baca) ----
  // Hanya template berstatus APPROVED. Disimpan di memori 5 menit agar tidak memanggil Meta setiap buka halaman.
  const TEMPLATE_CACHE_MS = 5 * 60 * 1000;
  let templateCache = { key: '', at: 0, data: null };
  const templateVariables = text => new Set((String(text || '').match(/\{\{\s*([^}]+?)\s*\}\}/g) || []).map(item => item.replace(/[{}\s]/g, ''))).size;
  async function listTemplates(refresh = false) {
    const api = apiSetting(), wabaId = String(inboxSetting().waba_id || '');
    if (!api.access_token) return { waba_id: wabaId, templates: [], error: 'Access token WhatsApp Business belum diatur.' };
    if (!wabaId) return { waba_id: '', templates: [], error: 'WhatsApp Business Account ID (WABA ID) belum diisi.' };
    const key = `${wabaId}:${api.api_version}`;
    if (!refresh && templateCache.key === key && Date.now() - templateCache.at < TEMPLATE_CACHE_MS) return templateCache.data;
    const templates = [];
    let next = `https://graph.facebook.com/${api.api_version || 'v22.0'}/${encodeURIComponent(wabaId)}/message_templates?fields=name,language,status,category,components&limit=100`;
    for (let page = 0; next && page < 10; page++) {
      const response = await fetch(next, { headers: { Authorization: `Bearer ${api.access_token}` }, signal: AbortSignal.timeout(20_000) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.error) throw new Error(`Daftar template tidak dapat diambil dari Meta: ${data?.error?.message || `HTTP ${response.status}`}`);
      for (const item of data.data || []) {
        if (item.status !== 'APPROVED') continue;
        const components = item.components || [];
        const body = components.find(part => part.type === 'BODY')?.text || '';
        const header = components.find(part => part.type === 'HEADER');
        templates.push({
          name: item.name, language: item.language, category: item.category, body: clip(body, 1024),
          variables: templateVariables(body),
          header_format: header?.format || '', header_variables: header?.format === 'TEXT' ? templateVariables(header.text) : 0,
          has_buttons: components.some(part => part.type === 'BUTTONS'),
        });
      }
      next = data.paging?.next || '';
    }
    templates.sort((a, b) => a.name.localeCompare(b.name) || a.language.localeCompare(b.language));
    const result = { waba_id: wabaId, templates, fetched_at: new Date().toISOString() };
    templateCache = { key, at: Date.now(), data: result };
    return result;
  }

  // Nama kontak dari daftar Internal dan Prospek (hanya baca).
  function contactDirectory() {
    const map = new Map();
    for (const row of db.prepare('SELECT name, phone FROM whatsapp_external_contacts').all()) map.set(row.phone, { name: row.name, source: 'Prospek' });
    for (const row of db.prepare('SELECT name, phone FROM whatsapp_contacts').all()) map.set(row.phone, { name: row.name, source: 'Internal' });
    return map;
  }

  function settingsSummary(user) {
    const setting = inboxSetting(), api = apiSetting();
    return {
      api_ready: Boolean(api.phone_number_id && api.access_token),
      phone_number_id: api.phone_number_id || '',
      last_event_at: setting.last_event_at, last_event_note: setting.last_event_note,
      has_app_secret: Boolean(setting.app_secret),
      relay_active: Boolean(setting.relay_url && setting.relay_key),
      relay_last_pull_at: setting.relay_last_pull_at, relay_last_error: setting.relay_last_error,
      ...(user?.role === 'master' ? { verify_token: setting.verify_token, relay_url: setting.relay_url, has_relay_key: Boolean(setting.relay_key) } : {}),
    };
  }

  function conversations(user, query = '') {
    const directory = contactDirectory();
    const rows = db.prepare(`SELECT m.phone, g.profile_name, m.type, m.body, m.direction, m.sent_at AS last_at, g.last_in_at, g.total, g.unread
      FROM whatsapp_inbox_messages m
      JOIN (SELECT phone, MAX(id) AS last_id, COUNT(*) AS total, SUM(read_at IS NULL) AS unread, MAX(CASE WHEN direction='in' THEN sent_at END) AS last_in_at,
        COALESCE((SELECT profile_name FROM whatsapp_inbox_messages p WHERE p.phone=w.phone AND p.direction='in' ORDER BY p.id DESC LIMIT 1), '') AS profile_name
        FROM whatsapp_inbox_messages w GROUP BY phone) g ON g.last_id = m.id
      ORDER BY m.sent_at DESC, m.id DESC LIMIT 1000`).all();
    const needle = String(query || '').trim().toLowerCase();
    // Pencarian isi pesan mencakup seluruh riwayat chat, bukan hanya pesan terakhir.
    const bodyMatches = needle ? new Set(db.prepare("SELECT DISTINCT phone FROM whatsapp_inbox_messages WHERE lower(body) LIKE ? ESCAPE '\\'").all(`%${needle.replace(/[\\%_]/g, char => `\\${char}`)}%`).map(row => row.phone)) : null;
    const list = rows.map(row => { const contact = directory.get(row.phone); return { ...row, contact_name: contact?.name || '', contact_source: contact?.source || '' }; })
      .filter(row => !needle || row.phone.includes(needle.replace(/\D/g, '') || needle) || row.contact_name.toLowerCase().includes(needle) || row.profile_name.toLowerCase().includes(needle) || bodyMatches.has(row.phone));
    const unread = db.prepare('SELECT COUNT(*) AS total FROM whatsapp_inbox_messages WHERE read_at IS NULL').get().total;
    return { conversations: list, unread, settings: settingsSummary(user) };
  }

  function messages(phone) {
    const clean = String(phone || '').replace(/\D/g, '');
    if (!clean) throw new Error('Nomor percakapan wajib dipilih.');
    const rows = db.prepare(`SELECT * FROM (SELECT id, wa_message_id, phone, profile_name, direction, sent_by, error, type, body, media_id, media_mime, media_filename, context_id, sent_at, received_at, read_at, read_by
      FROM whatsapp_inbox_messages WHERE phone=? ORDER BY sent_at DESC, id DESC LIMIT 500) ORDER BY sent_at, id`).all(clean);
    const contact = contactDirectory().get(clean), inbound = rows.filter(row => row.direction === 'in');
    return { phone: clean, contact_name: contact?.name || '', contact_source: contact?.source || '', profile_name: inbound.at(-1)?.profile_name || '', last_in_at: inbound.at(-1)?.sent_at || null, messages: rows };
  }

  // Balas dari Kotak Masuk: hanya ke nomor yang pernah mengirim chat dan masih dalam jendela 24 jam
  // (Meta menolak pesan bebas di luar jendela). Pengiriman memakai layanan kirim WhatsApp dari app.mjs
  // sehingga tercatat juga di whatsapp_message_log (kuota).
  // Jendela 24 jam: pesan bebas hanya boleh ke nomor yang mengirim chat dalam 24 jam terakhir.
  function windowError(phone) {
    const lastIn = db.prepare("SELECT sent_at FROM whatsapp_inbox_messages WHERE phone=? AND direction='in' ORDER BY sent_at DESC LIMIT 1").get(phone);
    if (!lastIn) return 'Nomor ini belum pernah mengirim chat ke nomor bisnis.';
    if (Date.parse(`${lastIn.sent_at.replace(' ', 'T')}Z`) + 24 * 60 * 60 * 1000 < Date.now()) return 'Di luar jendela 24 jam: kontak belum membalas dalam 24 jam terakhir. Gunakan template dari Pesan External.';
    return '';
  }
  const recordOutgoing = (phone, sentBy, result, type, body, filename = '') => {
    db.prepare(`INSERT INTO whatsapp_inbox_messages (wa_message_id, phone, direction, sent_by, error, type, body, media_filename, sent_at, read_at, read_by)
      VALUES (?,?,?,?,?,?,?,?,?,CURRENT_TIMESTAMP,?)`).run(`cap-out-${randomBytes(10).toString('hex')}`, phone, 'out', clip(sentBy, 120),
      result.ok ? '' : clip(result.error, 300), type, clip(body), filename, sqlTime(Date.now() / 1000), clip(sentBy, 120));
    bumpInbox();
  };

  async function reply(data, user, send = sender) {
    if (typeof send !== 'function') throw new Error('Layanan kirim WhatsApp belum tersedia.');
    const phone = String(data.phone || '').replace(/\D/g, '');
    const blocked = windowError(phone);
    if (blocked) throw new Error(blocked);
    const message = String(data.message || '').trim();
    const result = await send(phone, { message, image: data.image || null });
    const type = data.image?.data ? 'image' : 'text';
    recordOutgoing(phone, String(user?.username || ''), result, type, message, type === 'image' ? clip(data.image?.name, 200) : '');
    if (!result.ok) throw new Error(`Balasan gagal dikirim: ${result.error}`);
    return { ok: true, thread: messages(phone) };
  }

  // Layanan `whatsapp.kirim_balasan` untuk modul lain (mis. chatbot): teks bebas dalam jendela 24 jam.
  // Tidak pernah melempar galat untuk kegagalan kirim; hasilnya { ok, error }.
  async function sendReply({ phone, message, sent_by } = {}) {
    try {
      const clean = String(phone || '').replace(/\D/g, '');
      const text = String(message ?? '').trim().slice(0, TEXT_LIMIT);
      const by = String(sent_by || 'modul').trim() || 'modul';
      if (!clean) return { ok: false, error: 'Nomor tujuan wajib diisi.' };
      if (!text) return { ok: false, error: 'Isi pesan kosong.' };
      if (typeof sender !== 'function') return { ok: false, error: 'Layanan kirim WhatsApp belum tersedia.' };
      const blocked = windowError(clean);
      if (blocked) return { ok: false, error: blocked };
      let result;
      try { result = await sender(clean, { message: text, image: null }); }
      catch (error) { result = { ok: false, error: error?.message || String(error) }; }
      result = { ok: Boolean(result?.ok), error: result?.ok ? '' : String(result?.error || 'Pengiriman gagal.') };
      recordOutgoing(clean, by, result, 'text', text);
      return result;
    } catch (error) {
      ctx.log?.('kirim_balasan gagal:', error?.message || error);
      return { ok: false, error: error?.message || String(error) };
    }
  }

  async function media(mediaId, res) {
    const row = db.prepare('SELECT media_mime, media_filename FROM whatsapp_inbox_messages WHERE media_id=? LIMIT 1').get(mediaId);
    if (!row) return json(res, 404, { error: 'Media tidak ditemukan di kotak masuk.' });
    const api = apiSetting();
    if (!api.access_token) return json(res, 400, { error: 'Access token WhatsApp Business belum diatur.' });
    const headers = { Authorization: `Bearer ${api.access_token}` };
    const info = await fetch(`https://graph.facebook.com/${api.api_version || 'v22.0'}/${encodeURIComponent(mediaId)}`, { headers });
    const meta = await info.json().catch(() => ({}));
    if (!info.ok || !meta.url) return json(res, 502, { error: `Media tidak dapat diambil dari Meta: ${meta?.error?.message || `HTTP ${info.status}`}. Media WhatsApp hanya tersedia sekitar 30 hari.` });
    const file = await fetch(meta.url, { headers });
    if (!file.ok) return json(res, 502, { error: `Unduhan media dari Meta gagal (HTTP ${file.status}).` });
    const buffer = Buffer.from(await file.arrayBuffer());
    const name = (row.media_filename || `whatsapp-${mediaId}`).replace(/[^\w.\- ]+/g, '_');
    res.writeHead(200, { 'Content-Type': meta.mime_type || row.media_mime || 'application/octet-stream', 'Content-Length': buffer.length, 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, max-age=3600' });
    return res.end(buffer);
  }

  // Rute /api/whatsapp/inbox/... (login & hak akses sudah diperiksa app.mjs).
  async function inbox({ req, res, url, user, send = sender }) {
    const path = url.pathname.replace(/^\/api\/whatsapp\/inbox/, '') || '/';
    if (path === '/reply' && req.method === 'POST') return json(res, 200, await reply(await readJson(req, 8_000_000), user, send));
    if (path === '/' && req.method === 'GET') return json(res, 200, conversations(user, url.searchParams.get('q')));
    if (path === '/templates' && req.method === 'GET') {
      try { return json(res, 200, { ...(await listTemplates(url.searchParams.get('refresh') === '1')), can_edit_waba: user?.role === 'master' }); }
      catch (error) { return json(res, 200, { waba_id: String(inboxSetting().waba_id || ''), templates: [], error: error.message, can_edit_waba: user?.role === 'master' }); }
    }
    if (path === '/waba' && req.method === 'PUT') {
      if (user?.role !== 'master') return json(res, 403, { error: 'Hanya akun master yang dapat mengubah WABA ID.' });
      const raw = String((await readJson(req)).waba_id || '').trim(), wabaId = raw.replace(/[\s.-]/g, '');
      if (wabaId && !/^\d{8,25}$/.test(wabaId)) throw new Error('WABA ID berupa angka 8–25 digit (WhatsApp Manager → URL bagian asset_id / waba_id).');
      db.prepare('UPDATE whatsapp_inbox_settings SET waba_id=?, updated_at=CURRENT_TIMESTAMP WHERE id=1').run(wabaId);
      templateCache = { key: '', at: 0, data: null };
      try { return json(res, 200, { ...(await listTemplates(true)), can_edit_waba: true }); }
      catch (error) { return json(res, 200, { waba_id: wabaId, templates: [], error: error.message, can_edit_waba: true }); }
    }
    if (path === '/wait' && req.method === 'GET') {
      await waitInboxChange(url.searchParams.get('v'), res);
      if (res.writableEnded || res.destroyed) return undefined;
      return json(res, 200, { version: inboxVersion });
    }
    if (path === '/messages' && req.method === 'GET') return json(res, 200, messages(url.searchParams.get('phone')));
    if (path === '/read' && req.method === 'POST') {
      const data = await readJson(req), phone = String(data.phone || '').replace(/\D/g, '');
      if (!phone) throw new Error('Nomor percakapan wajib dipilih.');
      const marked = db.prepare('UPDATE whatsapp_inbox_messages SET read_at=CURRENT_TIMESTAMP, read_by=? WHERE phone=? AND read_at IS NULL').run(String(user?.username || ''), phone);
      if (marked.changes) bumpInbox();
      return json(res, 200, conversations(user));
    }
    const mediaMatch = path.match(/^\/media\/([A-Za-z0-9_.-]{1,200})$/);
    if (mediaMatch && req.method === 'GET') return media(mediaMatch[1], res);
    if (path === '/settings' && req.method === 'PUT') {
      if (user?.role !== 'master') return json(res, 403, { error: 'Hanya akun master yang dapat mengubah pengaturan webhook.' });
      const data = await readJson(req), current = inboxSetting();
      const token = String(data.verify_token ?? current.verify_token).trim();
      if (!/^[A-Za-z0-9_.-]{8,120}$/.test(token)) throw new Error('Token verifikasi 8–120 karakter: huruf, angka, titik, garis bawah, atau minus.');
      const secret = data.clear_app_secret ? '' : (String(data.app_secret || '').trim() || current.app_secret);
      if (secret && !/^[A-Za-z0-9]{16,128}$/.test(secret)) throw new Error('App Secret Meta tidak valid (huruf/angka, biasanya 32 karakter).');
      let relayUrl = String(data.relay_url ?? current.relay_url).trim().replace(/\/+$/, '');
      if (relayUrl && !/^https:\/\/[A-Za-z0-9.-]+(:\d+)?(\/[A-Za-z0-9._~\/-]*)?$/.test(relayUrl)) throw new Error('Alamat relay harus berupa alamat HTTPS, mis. https://cap-wa-relay.nama.workers.dev');
      const relayKey = data.clear_relay ? '' : (String(data.relay_key || '').trim() || current.relay_key);
      if (data.clear_relay) relayUrl = '';
      if (relayKey && !/^[A-Za-z0-9_.-]{16,200}$/.test(relayKey)) throw new Error('Kunci relay 16–200 karakter: huruf, angka, titik, garis bawah, atau minus.');
      if (relayUrl && !relayKey) throw new Error('Kunci relay wajib diisi bila alamat relay diisi.');
      db.prepare("UPDATE whatsapp_inbox_settings SET verify_token=?, app_secret=?, relay_url=?, relay_key=?, relay_last_error='', updated_at=CURRENT_TIMESTAMP WHERE id=1").run(token, secret, relayUrl, relayKey);
      if (relayUrl) await pullRelay();
      return json(res, 200, conversations(user));
    }
    // Tes sambungan relay sekaligus tarik pesan yang menunggu (master saja).
    if (path === '/relay-test' && req.method === 'POST') {
      if (user?.role !== 'master') return json(res, 403, { error: 'Hanya akun master yang dapat mengetes relay.' });
      const setting = inboxSetting();
      if (!setting.relay_url || !setting.relay_key) throw new Error('Alamat dan kunci relay belum disimpan.');
      const health = await relayFetch(setting, '/health');
      const pulled = await pullRelay();
      if (pulled.error) throw new Error(pulled.error);
      return json(res, 200, { ...conversations(user), relay_test: { pending_before: health.pending || 0, processed: pulled.processed || 0, verify_token_set: Boolean(health.verify_token_set), app_secret_set: Boolean(health.app_secret_set) } });
    }
    return json(res, 404, { error: 'Rute kotak masuk WhatsApp tidak ditemukan.' });
  }

  // ---- Layanan (dipanggil lewat ctx.services.use('whatsapp.<nama>')) ----
  // Khusus inti (app.mjs):
  //   webhook({ req, res, url })            webhook publik Meta.
  //   inbox({ req, res, url, user, send? }) rute /api/whatsapp/inbox/... setelah cek hak akses.
  //   atur_pengirim(sendFn)                 dipanggil sekali setelah loadModules; sendFn(phone, { message, image }) -> { ok, error, code }.
  // Untuk modul lain:
  //   daftar_template(refresh?)             template Meta APPROVED (baca).
  //   jumlah_belum_dibaca()                 jumlah chat belum dibaca (baca).
  //   langganan_pesan_masuk(handler)        -> unsubscribe(). handler({ phone, profile_name, type, body, wa_message_id, sent_at })
  //                                         dipanggil asinkron untuk setiap pesan masuk BARU yang tersimpan (webhook/relay).
  //   kirim_balasan({ phone, message, sent_by }) -> { ok, error }  teks bebas (maks 4096) ke nomor yang chat dalam 24 jam;
  //                                         dicatat di kotak masuk (direction='out', sent_by) dan di whatsapp_message_log.
  // Modul dimuat urut abjad; ambil layanan saat dipakai (atau di startup), bukan saat register bila modul dimuat lebih dulu.
  ctx.services.provide('webhook', webhook);
  ctx.services.provide('inbox', inbox);
  ctx.services.provide('atur_pengirim', fn => { sender = typeof fn === 'function' ? fn : null; return Boolean(sender); });
  ctx.services.provide('daftar_template', (refresh = false) => listTemplates(refresh));
  ctx.services.provide('jumlah_belum_dibaca', () => db.prepare('SELECT COUNT(*) AS total FROM whatsapp_inbox_messages WHERE read_at IS NULL').get().total);
  ctx.services.provide('langganan_pesan_masuk', subscribeIncoming);
  ctx.services.provide('kirim_balasan', sendReply);
  return {
    // Penarik relay (long-poll) berjalan di latar; timer memakai unref() agar tidak menahan proses saat server dimatikan.
    startup() {
      setTimeout(() => relayLoop().catch(error => ctx.log?.('Loop relay berhenti:', error.message)), 3_000).unref?.();
    },
  };
}
