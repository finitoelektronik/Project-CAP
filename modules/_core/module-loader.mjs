// Pemuat modul CAP Analytics (inti).
// Lokasi modules/_core/ dipakai karena Pemasang Modul hanya menerima target app.mjs,
// CONTEXT.md, public/, scripts/, dan modules/. Folder berawalan "_" tidak dimuat sebagai modul.
//
// Setiap modul tinggal di modules/<id>/ dan terdiri dari:
//   module.json      manifest: id, title, version, permission, frontend
//   server.mjs       opsional; export async function register(ctx) -> { routes, startup }
//   public/          opsional; aset tampilan, disajikan di /modules/<id>/...
//
// Prinsip isolasi:
// - Modul yang gagal dimuat atau gagal saat rute dijalankan TIDAK menghentikan inti
//   maupun modul lain; kegagalannya dicatat dan dapat dilihat di /api/core/modules.
// - Rute modul hanya di bawah /api/modules/<id>/...; inti memeriksa login dan hak akses
//   modul sebelum meneruskan permintaan.
// - Modul tidak mengimpor modul lain. Kebutuhan lintas modul memakai ctx.services:
//   modul pemilik menyediakan layanan (umumnya baca saja), modul lain memakainya.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize, extname, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const MODULE_ID = /^[a-z][a-z0-9_]{1,80}$/;
const ASSET_PATH = /^[A-Za-z0-9_./-]+$/;

export function createModuleRuntime() {
  const modules = new Map();
  const failed = [];
  const services = new Map();
  return { modules, failed, services };
}

function serviceRegistry(runtime, ownerId) {
  return {
    // Modul pemilik mendaftarkan layanan: ctx.services.provide('baca_kontak', fn)
    provide(name, handler) {
      if (!/^[a-z][a-z0-9_]{1,60}$/.test(String(name || ''))) throw new Error(`Nama layanan tidak valid: ${name}`);
      if (typeof handler !== 'function') throw new Error(`Layanan ${name} harus berupa fungsi.`);
      runtime.services.set(`${ownerId}.${name}`, { owner: ownerId, handler });
    },
    // Modul lain memakai layanan: ctx.services.use('whatsapp.kirim_pesan')
    use(fullName) {
      const entry = runtime.services.get(String(fullName || ''));
      return entry ? entry.handler : null;
    },
    list() { return [...runtime.services.keys()].sort(); },
  };
}

function frontendList(manifest) {
  const frontend = manifest.frontend || {};
  const clean = values => (Array.isArray(values) ? values : []).map(String).filter(value => ASSET_PATH.test(value) && !value.includes('..'));
  return { scripts: clean(frontend.scripts), styles: clean(frontend.styles) };
}

// Submodul dari module.json: "submodules": [{ "key": "<permission>_nama", "label": "Nama" }].
// Kunci wajib berawalan permission modul itu sendiri agar modul tidak dapat mengaku sebagai induk modul lain.
function submoduleList(manifest, permission) {
  const seen = new Set();
  return (Array.isArray(manifest.submodules) ? manifest.submodules : []).map(item => ({ key: String(item?.key || ''), label: String(item?.label || '').trim().slice(0, 80) }))
    .filter(item => MODULE_ID.test(item.key) && item.key.startsWith(`${permission}_`) && !seen.has(item.key) && seen.add(item.key));
}

// Alamat API lama milik modul yang dipindahkan dari app.mjs. Modul mengambil alih alamatnya sendiri dengan
// "legacy_api": ["/api/erp"] di module.json; alamat yang bukan miliknya diabaikan. Selama belum diambil alih
// (atau bila modul gagal dimuat), permintaan tetap diteruskan ke app.mjs.
const LEGACY_API_OWNERS = {
  '/api/erp': 'server',
  '/api/wecom-excel': 'wecom_excel',
  '/api/assets': 'asset_management',
  '/api/online-shop': 'online_shop',
  '/api/finance': 'finance',
  '/api/sinosure': 'sinosure',
  '/api/maturity-reminders': 'maturity_reminders',
  '/api/jakarta-receivables': 'maturity_reminders',
};
function legacyApiList(manifest, log) {
  return [...new Set((Array.isArray(manifest.legacy_api) ? manifest.legacy_api : []).map(String))].filter(prefix => {
    if (Object.hasOwn(LEGACY_API_OWNERS, prefix) && LEGACY_API_OWNERS[prefix] === manifest.id) return true;
    log.error(`[modul ${manifest.id}] legacy_api "${prefix}" diabaikan karena bukan milik modul ini.`);
    return false;
  });
}

// Mencocokkan alamat dengan modul: /api/modules/<id>/... atau alamat lama yang sudah diambil alih modul.
function matchModuleRequest(runtime, pathname) {
  const match = pathname.match(/^\/api\/modules\/([a-z][a-z0-9_]{1,80})(\/.*)?$/);
  if (match) return { record: runtime.modules.get(match[1]), path: match[2] || '/' };
  for (const record of runtime.modules.values()) {
    if (!record.routes) continue;
    const prefix = record.legacyApi.find(item => pathname === item || pathname.startsWith(`${item}/`));
    if (prefix) return { record, path: pathname.slice(prefix.length) || '/' };
  }
  return null;
}

// Daftar hak akses modul untuk inti: kunci induk, induk tiap submodul, dan nama tampilannya.
export function moduleAccessCatalog(runtime) {
  const catalog = { roots: [], parents: {}, labels: {} };
  for (const record of runtime.modules.values()) {
    if (!MODULE_ID.test(record.permission)) continue;
    if (!catalog.roots.includes(record.permission)) catalog.roots.push(record.permission);
    if (!catalog.labels[record.permission]) catalog.labels[record.permission] = String(record.manifest.title || record.permission);
  }
  for (const record of runtime.modules.values()) for (const item of record.submodules) {
    if (catalog.roots.includes(item.key)) continue;
    catalog.parents[item.key] = record.permission;
    if (item.label) catalog.labels[item.key] = item.label;
  }
  return catalog;
}

// Memuat semua modul yang ada di <root>/modules. Folder yang diawali "_" atau "." dilewati.
export async function loadModules(runtime, { root, context, log = console }) {
  const directory = join(root, 'modules');
  if (!existsSync(directory)) return runtime;
  const entries = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('_') && !entry.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const base = join(directory, entry.name), manifestPath = join(base, 'module.json');
    if (!existsSync(manifestPath)) continue;
    try {
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (manifest.id !== entry.name || !MODULE_ID.test(manifest.id)) throw new Error('id pada module.json harus sama dengan nama folder (huruf kecil, angka, garis bawah).');
      const record = { id: manifest.id, manifest, base, permission: String(manifest.permission || manifest.id), submodules: submoduleList(manifest, String(manifest.permission || manifest.id)), frontend: frontendList(manifest), legacyApi: legacyApiList(manifest, log), routes: null, loadedAt: new Date().toISOString() };
      const serverFile = join(base, 'server.mjs');
      if (existsSync(serverFile)) {
        const imported = await import(pathToFileURL(serverFile).href);
        if (typeof imported.register !== 'function') throw new Error('server.mjs harus mengekspor fungsi register(ctx).');
        const moduleContext = { ...context, id: manifest.id, manifest, services: serviceRegistry(runtime, manifest.id), log: (...args) => log.log(`[modul ${manifest.id}]`, ...args) };
        const api = (await imported.register(moduleContext)) || {};
        record.routes = typeof api.routes === 'function' ? api.routes : null;
        if (typeof api.startup === 'function') await api.startup();
      }
      runtime.modules.set(manifest.id, record);
    } catch (error) {
      runtime.failed.push({ id: entry.name, error: error.message, at: new Date().toISOString() });
      log.error(`[modul ${entry.name}] gagal dimuat: ${error.message}`);
    }
  }
  return runtime;
}

// Tag <script>/<link> untuk index.html dari modul yang berhasil dimuat.
export function moduleHeadTags(runtime) {
  const tags = [];
  for (const record of runtime.modules.values()) {
    const version = encodeURIComponent(String(record.manifest.version || '0'));
    for (const style of record.frontend.styles) tags.push(`<link rel="stylesheet" href="/modules/${record.id}/${style}?v=${version}">`);
    for (const script of record.frontend.scripts) tags.push(`<script src="/modules/${record.id}/${script}?v=${version}"></script>`);
  }
  return tags.join('');
}

// Menyajikan aset /modules/<id>/<berkas> dari modules/<id>/public/. Mengembalikan false bila bukan aset modul.
export function serveModuleAsset(runtime, { pathname, res, mime }) {
  const match = pathname.match(/^\/modules\/([a-z][a-z0-9_]{1,80})\/(.+)$/);
  if (!match) return false;
  const record = runtime.modules.get(match[1]);
  const relative = decodeURIComponent(match[2]);
  if (!record || !ASSET_PATH.test(relative) || relative.includes('..')) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Tidak ditemukan.'); return true; }
  const publicDir = join(record.base, 'public');
  const file = normalize(join(publicDir, relative));
  if (!file.startsWith(publicDir + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Tidak ditemukan.'); return true; }
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0', Pragma: 'no-cache' });
  res.end(readFileSync(file));
  return true;
}

// Meneruskan /api/modules/<id>/... (dan alamat lama milik modul) ke modul. Mengembalikan false bila bukan rute modul.
export async function handleModuleRequest(runtime, { req, res, url, user, canAccess, json, withModuleAuthority = account => account, passwordGate = null }) {
  const match = matchModuleRequest(runtime, url.pathname);
  if (!match) return false;
  const record = match.record;
  if (!record || !record.routes) { json(res, 404, { error: 'Modul tidak ditemukan atau tidak memiliki rute.' }); return true; }
  if (!canAccess(user, record.permission)) { json(res, 403, { error: 'Akun ini tidak memiliki akses ke modul tersebut.' }); return true; }
  if (passwordGate?.block({ record, req, res, url })) return true;
  try {
    // Super Admin diteruskan sebagai master hanya untuk modul yang dimilikinya.
    const handled = await record.routes({ req, res, url, user: withModuleAuthority(user, record.permission), path: match.path });
    if (!handled && !res.headersSent) json(res, 404, { error: 'Rute modul tidak ditemukan.' });
  } catch (error) {
    if (!res.headersSent) json(res, 400, { error: error.message || 'Terjadi kesalahan pada modul.', module: record.id });
  }
  return true;
}

// Ringkasan status untuk akun master.
export function moduleRuntimeStatus(runtime) {
  return {
    loaded: [...runtime.modules.values()].map(record => ({ id: record.id, title: record.manifest.title || record.id, version: record.manifest.version || '', permission: record.permission, has_routes: Boolean(record.routes), legacy_api: record.legacyApi, frontend: record.frontend, loaded_at: record.loadedAt })),
    failed: runtime.failed,
    services: [...runtime.services.keys()].sort(),
  };
}
