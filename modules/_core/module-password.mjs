// Password masuk modul (inti).
// Setelah login CAP, pengguna wajib memasukkan password modul sebelum rute modul dijalankan.
// - Berlaku untuk modul Finito (id/judul berawalan "finito") dan modul lain yang meminta sendiri lewat
//   "password_gate": true di module.json. Pemeriksaan ada di pemuat modul, jadi kode modul tidak perlu diubah.
// - Password hanya disimpan sebagai hash. Hanya akun master asli (bukan Super Admin) yang dapat mengisi/mengganti.
// - Selama master belum mengisi password, modul terbuka seperti biasa.
// - Status terbuka terikat pada sesi login dan versi password: logout atau penggantian password menguncinya lagi.
import { createHash } from 'node:crypto';

const MAX_FAILURES = 5, BLOCK_MS = 5 * 60 * 1000, MIN_LENGTH = 6, MAX_LENGTH = 200;
const PREFIX = '/api/core/module-password';

export const usesPasswordGate = manifest => manifest?.password_gate === true || /^finito/i.test(String(manifest?.id || '')) || /^finito/i.test(String(manifest?.title || '').trim());

export function createModulePasswordGate({ db, runtime, passwordHash, passwordMatches, canAccess, json, readJson, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS core_module_passwords (
    module_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1,
    updated_by TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS core_module_unlocks (
    session_hash TEXT NOT NULL, module_id TEXT NOT NULL, version INTEGER NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY (session_hash, module_id));`);
  const UNLOCK_MS = 7 * 24 * 60 * 60 * 1000; // Batas atas; sesi login sendiri berakhir lebih dahulu.
  const failures = new Map();
  const tokenOf = (req, url) => String(req.headers['x-cap-token'] || url.searchParams.get('token') || '');
  const sessionHash = token => createHash('sha256').update(token).digest('hex');
  const setting = id => db.prepare('SELECT * FROM core_module_passwords WHERE module_id=?').get(id);
  const isMaster = user => user?.role === 'master' && !user.super_admin;
  const gated = () => [...runtime.modules.values()].filter(record => usesPasswordGate(record.manifest));
  const saveUnlock = (token, id, version) => {
    db.prepare('DELETE FROM core_module_unlocks WHERE expires<?').run(now());
    db.prepare('INSERT OR REPLACE INTO core_module_unlocks (session_hash,module_id,version,expires) VALUES (?,?,?,?)').run(sessionHash(token), id, version, now() + UNLOCK_MS);
  };
  const unlocked = (record, token) => {
    const saved = setting(record.id);
    if (!saved) return true;
    return Boolean(db.prepare('SELECT 1 FROM core_module_unlocks WHERE session_hash=? AND module_id=? AND version=? AND expires>=?').get(sessionHash(token), record.id, saved.version, now()));
  };

  return {
    // Dipanggil pemuat modul sebelum rute modul. true = permintaan sudah dijawab (ditolak).
    block({ record, req, res, url }) {
      if (!usesPasswordGate(record.manifest) || unlocked(record, tokenOf(req, url))) return false;
      req.resume?.();
      json(res, 423, { error: `Masukkan password modul ${record.manifest.title || record.id} terlebih dahulu.`, code: 'module_password_required', module: record.id });
      return true;
    },
    // Rute inti /api/core/module-password... ; mengembalikan false bila bukan rutenya.
    async handle({ req, res, url, user }) {
      if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
      const token = tokenOf(req, url);
      if (url.pathname === PREFIX && req.method === 'GET') {
        json(res, 200, { can_manage: isMaster(user), modules: gated().filter(record => canAccess(user, record.permission)).map(record => {
          const saved = setting(record.id);
          return { id: record.id, title: record.manifest.title || record.id, permission: record.permission, enabled: Boolean(saved), unlocked: unlocked(record, token), ...(isMaster(user) ? { updated_at: saved?.updated_at || null } : {}) };
        }) });
        return true;
      }
      const match = url.pathname.slice(PREFIX.length).match(/^\/([a-z][a-z0-9_]{1,80})(\/unlock)?$/);
      const record = match && gated().find(item => item.id === match[1]);
      if (!record) { json(res, 404, { error: 'Modul berpassword tidak ditemukan.' }); return true; }
      if (match[2] && req.method === 'POST') {
        if (!canAccess(user, record.permission)) { json(res, 403, { error: 'Akun ini tidak memiliki akses ke modul tersebut.' }); return true; }
        const key = `${user.id}:${record.id}`, password = String((await readJson(req))?.password ?? '');
        const attempt = failures.get(key);
        if (attempt?.until > now()) { json(res, 429, { error: `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil((attempt.until - now()) / 60000)} menit.` }); return true; }
        const saved = setting(record.id);
        if (saved && (password.length > MAX_LENGTH || !passwordMatches(password, saved.password_hash))) {
          const count = (attempt && !attempt.until ? attempt.count : 0) + 1;
          failures.set(key, { count, until: count >= MAX_FAILURES ? now() + BLOCK_MS : 0 });
          // Bukan 401: status 401 di antarmuka berarti sesi login berakhir.
          json(res, 403, { error: 'Password modul salah.' });
          return true;
        }
        failures.delete(key);
        if (saved) saveUnlock(token, record.id, saved.version);
        json(res, 200, { ok: true });
        return true;
      }
      if (!match[2] && req.method === 'PUT') {
        if (!isMaster(user)) { json(res, 403, { error: 'Hanya akun master yang dapat mengganti password modul.' }); return true; }
        const password = String((await readJson(req))?.password ?? '');
        if (password.length < MIN_LENGTH || password.length > MAX_LENGTH) { json(res, 400, { error: `Password modul minimal ${MIN_LENGTH} karakter.` }); return true; }
        db.prepare(`INSERT INTO core_module_passwords (module_id,password_hash,version,updated_by) VALUES (?,?,1,?)
          ON CONFLICT(module_id) DO UPDATE SET password_hash=excluded.password_hash,version=version+1,updated_by=excluded.updated_by,updated_at=CURRENT_TIMESTAMP`).run(record.id, passwordHash(password), user.username);
        db.prepare('DELETE FROM core_module_unlocks WHERE module_id=?').run(record.id);
        for (const key of failures.keys()) if (key.endsWith(`:${record.id}`)) failures.delete(key);
        json(res, 200, { ok: true });
        return true;
      }
      json(res, 405, { error: 'Metode tidak didukung.' });
      return true;
    },
  };
}
