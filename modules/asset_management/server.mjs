// Backend modul Aset Perusahaan. Melayani alamat lama /api/assets/* (legacy_api) dan /api/modules/asset_management/*.
// Login dan hak akses asset_management sudah diperiksa inti sebelum routes dipanggil.
import { ensureSchema } from './schema.mjs';
import { createAssets } from './assets.mjs';

export async function register(ctx) {
  const { db, json, readJson } = ctx;
  if (ensureSchema(db).migrated) ctx.log('Skema lama asset_source_lines sudah dipindahkan (journal_id tidak lagi unik).');
  const assets = createAssets(db);

  async function handle({ req, res, url, user, path }) {
    const route = `${req.method} ${path}`;
    if (route === 'POST /sync') return json(res, 200, assets.sync(user));
    if (route === 'GET /sources') return json(res, 200, { rows: assets.sources(url.searchParams.get('mode') || 'open') });
    if (route === 'GET /register') return json(res, 200, { rows: assets.register() });
    if (route === 'GET /replacement-candidates') return json(res, 200, { rows: assets.replacementCandidates(url.searchParams.get('asset_id')) });
    if (route === 'POST /allocate') return json(res, 201, assets.allocate(await readJson(req), user));
    if (route === 'POST /manual') return json(res, 201, assets.createManual(await readJson(req), user));
    const operational = path.match(/^\/(\d+)\/operational$/);
    if (operational && req.method === 'POST') return json(res, 200, assets.updateOperational(operational[1], await readJson(req), user));
    if (route === 'POST /source/not-asset') { const data = await readJson(req); return json(res, 200, assets.markNotAsset(data.id, data.reason, user)); }
    if (route === 'GET /audit') return json(res, 200, { rows: assets.auditLog() });
    return json(res, 404, { error: 'Endpoint tidak ditemukan.' });
  }

  return {
    // Galat dijawab di sini agar bentuknya tetap { error } seperti sebelum dipindahkan dari app.mjs.
    async routes(request) {
      try { await handle(request); } catch (error) {
        if (request.res.headersSent) throw error;
        json(request.res, 400, { error: error.message || 'Terjadi kesalahan.' });
      }
      return true;
    },
  };
}