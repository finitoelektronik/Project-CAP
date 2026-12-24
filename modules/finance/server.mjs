// Backend modul Keuangan: Kas Kecil, biaya perusahaan, dan stok kebutuhan kantor.
// Melayani alamat lama /api/finance/* (legacy_api) dan /api/modules/finance/*.
// Inti hanya memeriksa login dan hak finance; hak tiap submodul diperiksa di sini.
import { ensureSchema } from './schema.mjs';
import { createPettyCash } from './petty-cash.mjs';
import { createCompanyExpenses } from './company-expenses.mjs';
import { createOfficeStock } from './office-stock.mjs';

const SUBMODULES = [
  ['/petty-cash', 'finance_petty_cash'],
  ['/company-expenses', 'finance_company_expenses'],
  ['/office-stock', 'finance_office_stock'],
];
// Pencocokan awalan sama dengan requiredModule di app.mjs.
const requiredPermission = path => SUBMODULES.find(([prefix]) => path.startsWith(prefix))?.[1] || 'finance';

const MAX_IMAGE = 12 * 1024 * 1024;
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function register(ctx) {
  const { db, json, readJson, readBuffer } = ctx;
  if (ensureSchema(db).seeded) ctx.log('Data awal stok kebutuhan kantor dibuat pada database baru.');
  const pettyCash = createPettyCash(ctx), companyExpenses = createCompanyExpenses(db), officeStock = createOfficeStock(db);

  async function handle({ req, res, url, path }) {
    const route = `${req.method} ${path}`;
    const param = (name, fallback = '') => url.searchParams.get(name) || fallback;
    const fileName = fallback => decodeURIComponent(param('name', fallback)).replace(/[^\w .()\-]/g, '_');

    if (route === 'GET /petty-cash') return json(res, 200, pettyCash.report(param('start'), param('end')));
    if (route === 'POST /petty-cash') return json(res, 201, pettyCash.create(await readJson(req)));
    if (route === 'GET /petty-cash/export') {
      const file = pettyCash.exportExcel(param('start'), param('end'));
      res.writeHead(200, { 'Content-Type': XLSX, 'Content-Disposition': 'attachment; filename="pengeluaran-kas-kecil.xlsx"' });
      return res.end(file);
    }
    if (route === 'POST /petty-cash/import') { const name = fileName('kas-kecil.xlsx'); return json(res, 201, pettyCash.importExcel(await readBuffer(req), name)); }
    if (route === 'POST /petty-cash/import-image') { const name = fileName('rekap-kas.png'); return json(res, 201, pettyCash.importImage(await readBuffer(req, MAX_IMAGE), name)); }
    const record = path.match(/^\/petty-cash\/(\d+)$/);
    if (record && req.method === 'PATCH') return json(res, 200, await pettyCash.update(record[1], () => readJson(req)));
    if (record && req.method === 'DELETE') return json(res, 200, pettyCash.remove(record[1]));

    if (route === 'GET /company-expenses') return json(res, 200, companyExpenses.dashboard(param('mode', 'weekly'), param('anchor'), param('category')));

    if (route === 'GET /office-stock') return json(res, 200, officeStock.report(param('start'), param('end')));
    if (route === 'POST /office-stock/items') return json(res, 201, officeStock.createItem(await readJson(req)));
    if (route === 'POST /office-stock/transactions') return json(res, 201, officeStock.createTransaction(await readJson(req)));
    const transaction = path.match(/^\/office-stock\/transactions\/(\d+)$/);
    if (transaction && req.method === 'PATCH') return json(res, 200, officeStock.updateTransaction(Number(transaction[1]), await readJson(req)));

    return json(res, 404, { error: 'Endpoint tidak ditemukan.' });
  }

  return {
    async routes(request) {
      const { res, user, path } = request;
      if (!ctx.canAccess(user, requiredPermission(path))) { json(res, 403, { error: 'Akun ini tidak memiliki akses ke modul tersebut.' }); return true; }
      // Galat dijawab di sini agar bentuknya tetap { error } seperti sebelum dipindahkan dari app.mjs.
      try { await handle(request); } catch (error) {
        if (res.headersSent) throw error;
        if (error.code === 'ENOENT') json(res, 404, { error: 'Halaman tidak ditemukan.' });
        else json(res, 400, { error: error.message || 'Terjadi kesalahan.' });
      }
      return true;
    },
  };
}
