// Backend modul Sinosure: kontrak dan dokumen, code client, pengiriman, WeCom WeDrive, dan pusat sinkronisasi.
// Melayani alamat lama /api/sinosure/* (legacy_api) dan /api/modules/sinosure/*.
// Inti sudah memeriksa login dan hak sinosure.
import { createContracts } from './contracts.mjs';
import { createDeliveries } from './deliveries.mjs';
import { ensureSchema } from './schema.mjs';
import { createSync, createSyncLog } from './sync.mjs';
import { createWecom } from './wecom.mjs';

export async function register(ctx) {
  const { db, json, readJson, readBuffer } = ctx;
  const seeded = ensureSchema(db);
  if (seeded.length) ctx.log(`Data awal dibuat pada tabel baru: ${seeded.join(', ')}.`);
  const syncLog = createSyncLog(db);
  const contracts = createContracts(db, { syncLog }), deliveries = createDeliveries(ctx);
  const wecom = createWecom(db, { syncLog, importWorkbook: deliveries.importWorkbook });
  const sync = createSync(db, { syncLog, deliveries, wecom });

  async function handle({ req, res, url, user, path }) {
    const route = `${req.method} ${path}`;
    const fileName = fallback => decodeURIComponent(url.searchParams.get('name') || fallback);
    const masterOnly = action => user.role === 'master' ? false : (json(res, 403, { error: `Hanya akun master yang dapat ${action}.` }), true);
    let match;

    // Kontrak dan dokumen
    if (route === 'GET /' && url.pathname !== '/api/sinosure/') return json(res, 200, contracts.overview());
    if (route === 'POST /partners') {
      if (masterOnly('menambah perusahaan penandatangan')) return;
      return json(res, 201, { id: contracts.savePartner(await readJson(req)) });
    }
    if (route === 'POST /contracts') return json(res, 201, { id: contracts.saveContract(await readJson(req), user) });
    if ((match = route.match(/^PATCH \/contracts\/(\d+)$/))) return json(res, 200, { id: contracts.saveContract(await readJson(req), user, match[1]) });
    if ((match = route.match(/^POST \/contracts\/(\d+)\/documents\/(mou|nib|npwp|tt_proof|power_of_attorney)$/))) {
      const id = contracts.saveDocument(match[1], match[2], await readBuffer(req), fileName('dokumen'), req.headers['content-type'], user);
      return json(res, 201, { id, export: await wecom.exportDocument(id, user) });
    }
    if ((match = route.match(/^GET \/documents\/(\d+)$/))) {
      const item = contracts.documentFile(match[1]);
      if (!item) return json(res, 404, { error: 'Dokumen tidak ditemukan.' });
      // Tanda kutip penutup memang tidak ada, sama dengan jawaban app.mjs.
      res.writeHead(200, { 'Content-Type': item.mime_type, 'Content-Disposition': `inline; filename="${item.original_name.replace(/"/g, '')}`, 'Cache-Control': 'private, max-age=3600' });
      return res.end(item.file_data);
    }

    // Code client
    if (route === 'GET /client-codes') return json(res, 200, { records: deliveries.clientCodes() });
    if (route === 'POST /client-codes') return json(res, 201, { id: deliveries.saveClientCode(await readJson(req)) });
    if ((match = route.match(/^PATCH \/client-codes\/(\d+)$/))) return json(res, 200, { id: deliveries.saveClientCode(await readJson(req), match[1]) });
    if ((match = route.match(/^DELETE \/client-codes\/(\d+)$/))) {
      if (masterOnly('menghapus code client')) return;
      deliveries.removeClientCode(match[1]);
      return json(res, 200, { ok: true });
    }

    // Pengiriman dan folder WeDrive lokal
    if (route === 'GET /deliveries') return json(res, 200, { records: deliveries.list(), clients: deliveries.clientCodes() });
    if (route === 'POST /deliveries') return json(res, 201, { id: deliveries.save(await readJson(req)) });
    if (route === 'POST /deliveries/import') { const file = await readBuffer(req); fileName('pengiriman.xlsx'); return json(res, 201, deliveries.importWorkbook(file)); }
    if (route === 'GET /deliveries/wedrive-status') return json(res, 200, { folder: deliveries.wedriveFolder, imports: deliveries.wedriveStatus() });
    if (route === 'GET /deliveries/wedrive-files') return json(res, 200, { folder: deliveries.wedriveFolder, files: deliveries.wedriveFiles() });
    if (route === 'PUT /deliveries/wedrive-files') return json(res, 200, { files: deliveries.selectWedriveFiles((await readJson(req)).paths) });
    if (route === 'POST /deliveries/sync-wedrive') return json(res, 200, deliveries.syncWedrive());
    if ((match = route.match(/^PATCH \/deliveries\/(\d+)$/))) return json(res, 200, { id: deliveries.save(await readJson(req), match[1]) });
    if ((match = route.match(/^DELETE \/deliveries\/(\d+)$/))) {
      if (masterOnly('menghapus pengiriman')) return;
      deliveries.remove(match[1]);
      return json(res, 200, { ok: true });
    }

    // Pusat sinkronisasi
    if (route === 'GET /sync') return json(res, 200, sync.overview());
    if (route === 'POST /sync/all') return json(res, 200, await sync.runAll(user));
    if ((match = route.match(/^(PUT|POST) \/sync\/(deliveries|contract_verification|requirement_documents)$/))) {
      return json(res, 200, match[1] === 'PUT' ? sync.saveSource(match[2], await readJson(req), user) : await sync.run(match[2], user));
    }

    // WeCom
    if (route === 'GET /wecom') return json(res, 200, { settings: wecom.settings() });
    if (route === 'PUT /wecom/settings') return json(res, 200, { settings: wecom.saveSettings(await readJson(req)) });
    if (route === 'GET /wecom/files') return json(res, 200, { files: await wecom.files() });
    if (route === 'PUT /wecom/files') return json(res, 200, { files: await wecom.selectFiles((await readJson(req)).file_ids) });
    if (route === 'POST /wecom/sync') return json(res, 200, await wecom.syncDeliveries());

    return json(res, 404, { error: 'Endpoint tidak ditemukan.' });
  }

  return {
    // Galat dijawab di sini agar bentuknya sama dengan jawaban app.mjs (tanpa kolom tambahan dari inti).
    async routes(request) {
      try { await handle(request); }
      catch (error) {
        if (error.code === 'ENOENT') json(request.res, 404, { error: 'Halaman tidak ditemukan.' });
        else json(request.res, 400, { error: error.message || 'Terjadi kesalahan.' });
      }
      return true;
    },
  };
}
