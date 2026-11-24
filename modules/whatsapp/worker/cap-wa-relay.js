// CAP WhatsApp Relay — Cloudflare Worker (modul WhatsApp CAP).
//
// Kegunaan: CAP berjalan di LAN kantor sehingga Meta tidak dapat memanggil webhook CAP
// secara langsung. Worker ini menjadi alamat webhook publik (https://<nama>.workers.dev):
//   1. Meta  -> Worker : verifikasi (GET) dan notifikasi pesan (POST) disimpan ke D1.
//   2. CAP   -> Worker : CAP menarik notifikasi (GET /pull) lalu menghapusnya (POST /ack).
// Pesan tetap tertampung walaupun komputer CAP sedang mati (disimpan maksimal 30 hari).
//
// Pemasangan (Cloudflare Dashboard → Workers & Pages → Create → Worker → Edit code):
//   - Tempel seluruh isi berkas ini, Deploy.
//   - Settings → Bindings → Add → D1 database, nama variabel: DB (buat database baru, mis. cap-wa-relay).
//   - Settings → Variables and Secrets:
//       VERIFY_TOKEN (Text/Secret) : sama dengan Verify token yang diisi di Meta.
//       RELAY_KEY    (Secret)      : kunci acak panjang; diisi juga di CAP (Kotak Masuk → Pengaturan).
//       APP_SECRET   (Secret, opsional) : App Secret Meta; notifikasi palsu langsung ditolak di Worker.
// Tabel D1 dibuat otomatis pada permintaan pertama.

const MAX_BODY = 1024 * 1024;     // batas satu notifikasi (Meta jauh di bawah ini)
const KEEP_DAYS = 30;             // notifikasi yang tidak pernah diambil CAP dibuang setelah 30 hari
const PULL_LIMIT_MAX = 100;
const WAIT_MAX_SECONDS = 25;      // batas long-poll /pull?wait=
const WAIT_STEP_MS = 1000;        // jeda pengecekan D1 selama menunggu

let schemaReady = false;
async function ensureSchema(db) {
  if (schemaReady) return;
  await db.prepare(`CREATE TABLE IF NOT EXISTS relay_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    body TEXT NOT NULL,
    signature TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`).run();
  schemaReady = true;
}

const text = (status, body) => new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

// Perbandingan string dengan waktu konstan.
function sameText(a, b) {
  const x = new TextEncoder().encode(String(a ?? '')), y = new TextEncoder().encode(String(b ?? ''));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function validSignature(secret, rawBytes, header) {
  const given = String(header || '');
  if (!given.startsWith('sha256=')) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, rawBytes));
  const hex = [...mac].map(byte => byte.toString(16).padStart(2, '0')).join('');
  return sameText(`sha256=${hex}`, given);
}

function authorized(request, env) {
  const header = request.headers.get('Authorization') || '';
  const key = header.startsWith('Bearer ') ? header.slice(7) : '';
  return Boolean(env.RELAY_KEY) && String(env.RELAY_KEY).length >= 16 && sameText(key, env.RELAY_KEY);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (!env.DB) return text(500, 'Binding D1 "DB" belum dipasang pada Worker.');
    await ensureSchema(env.DB);

    // ---- Dari Meta: verifikasi webhook ----
    if (request.method === 'GET' && url.searchParams.has('hub.mode')) {
      const ok = url.searchParams.get('hub.mode') === 'subscribe' && env.VERIFY_TOKEN && sameText(url.searchParams.get('hub.verify_token'), env.VERIFY_TOKEN);
      return ok ? text(200, url.searchParams.get('hub.challenge') || '') : text(403, 'Token verifikasi tidak cocok.');
    }

    // ---- Dari Meta: notifikasi pesan ----
    if (request.method === 'POST' && (path === '/' || path === '/webhook')) {
      const raw = new Uint8Array(await request.arrayBuffer());
      if (raw.length > MAX_BODY) return text(413, 'Notifikasi terlalu besar.');
      const signature = request.headers.get('X-Hub-Signature-256') || '';
      if (env.APP_SECRET && !(await validSignature(env.APP_SECRET, raw, signature))) return text(401, 'Tanda tangan tidak valid.');
      const body = new TextDecoder().decode(raw);
      try { JSON.parse(body); } catch { return text(400, 'JSON tidak valid.'); }
      await env.DB.prepare('INSERT INTO relay_events (body, signature) VALUES (?, ?)').bind(body, signature).run();
      // Pembersihan ringan tanpa menunda balasan ke Meta.
      ctx.waitUntil(env.DB.prepare(`DELETE FROM relay_events WHERE received_at < datetime('now', ?)`).bind(`-${KEEP_DAYS} days`).run());
      return text(200, 'EVENT_RECEIVED');
    }

    // ---- Dari CAP (wajib Authorization: Bearer RELAY_KEY) ----
    if (path === '/pull' || path === '/ack' || path === '/health') {
      if (!authorized(request, env)) return json(401, { error: 'Kunci relay tidak cocok.' });
      if (path === '/health' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT COUNT(*) AS pending FROM relay_events').first();
        return json(200, { ok: true, pending: row?.pending || 0, verify_token_set: Boolean(env.VERIFY_TOKEN), app_secret_set: Boolean(env.APP_SECRET) });
      }
      if (path === '/pull' && request.method === 'GET') {
        const limit = Math.min(PULL_LIMIT_MAX, Math.max(1, Number(url.searchParams.get('limit')) || 50));
        // Long-poll: ?wait=N (maks 25 detik) menahan jawaban sampai ada notifikasi baru, sehingga CAP
        // menerima chat ±1 detik setelah masuk tanpa harus bertanya berulang kali.
        const wait = Math.min(WAIT_MAX_SECONDS, Math.max(0, Number(url.searchParams.get('wait')) || 0));
        const deadline = Date.now() + wait * 1000;
        let results = [];
        for (;;) {
          ({ results = [] } = await env.DB.prepare('SELECT id, body, signature, received_at FROM relay_events ORDER BY id LIMIT ?').bind(limit).all());
          if (results.length || Date.now() >= deadline || request.signal?.aborted) break;
          await new Promise(resolve => setTimeout(resolve, WAIT_STEP_MS));
        }
        return json(200, { events: results, waited: wait > 0 });
      }
      if (path === '/ack' && request.method === 'POST') {
        const data = await request.json().catch(() => ({}));
        const ids = (Array.isArray(data.ids) ? data.ids : []).map(Number).filter(id => Number.isInteger(id) && id > 0).slice(0, PULL_LIMIT_MAX);
        if (ids.length) await env.DB.prepare(`DELETE FROM relay_events WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).run();
        return json(200, { ok: true, deleted: ids.length });
      }
      return json(405, { error: 'Metode tidak didukung.' });
    }

    if (request.method === 'GET' && path === '/') return text(200, 'CAP WhatsApp Relay aktif.');
    return text(404, 'Tidak ditemukan.');
  },
};
