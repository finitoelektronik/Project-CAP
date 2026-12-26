// Pusat Sinkronisasi Sinosure: sumber per kategori, riwayat, dan antrean tinjau.
// Sinkronisasi hanya berjalan atas permintaan pengguna; tidak ada pekerjaan berkala.
import { existsSync, readFileSync } from 'node:fs';

const CATEGORIES = { deliveries: 'Pengiriman', contract_verification: 'Verifikasi Kontrak', requirement_documents: 'Dokumen Persyaratan' };
const SOURCE_TYPES = ['local', 'wecom', 'manual'];

export function createSyncLog(db) {
  return (category, action, user, { source_type = '', file_name = '', status = 'success', message = '' } = {}) => {
    db.prepare('INSERT INTO sinosure_sync_activity(category,action,source_type,file_name,actor,status,message) VALUES (?,?,?,?,?,?,?)').run(category, action, source_type, file_name, String(user?.username || 'sistem').slice(0, 100), status, String(message || '').slice(0, 1000));
  };
}

export function createSync(db, { syncLog, deliveries, wecom }) {
  const sourceRow = category => db.prepare('SELECT * FROM sinosure_sync_sources WHERE category=?').get(category);

  function overview() {
    return {
      categories: Object.entries(CATEGORIES).map(([category, label]) => { const row = sourceRow(category); return { ...row, category, label, enabled: Boolean(row?.enabled) }; }),
      activities: db.prepare('SELECT * FROM sinosure_sync_activity ORDER BY id DESC LIMIT 100').all(),
      reviews: db.prepare("SELECT * FROM sinosure_sync_reviews WHERE status='open' ORDER BY id DESC").all(),
      pending_document_exports: db.prepare("SELECT e.*,d.original_name,c.so_number FROM sinosure_document_exports e JOIN sinosure_documents d ON d.id=e.document_id JOIN sinosure_contracts c ON c.id=d.contract_id WHERE e.status='pending' ORDER BY e.id DESC").all(),
      wecom_ready: wecom.settings().has_corp_secret,
    };
  }

  function saveSource(category, input, user) {
    const source_type = SOURCE_TYPES.includes(input?.source_type) ? input.source_type : 'manual', source_path = String(input?.source_path || '').trim().slice(0, 500);
    const enabled = input?.enabled === false || input?.enabled === 'false' ? 0 : 1;
    db.prepare('UPDATE sinosure_sync_sources SET source_type=?,source_path=?,enabled=?,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE category=?').run(source_type, source_path, enabled, user.username, category);
    syncLog(category, 'review', user, { source_type, status: 'success', message: 'Pengaturan sumber diperbarui.' });
    return overview();
  }

  async function syncDeliveries(source) {
    if (source.source_type === 'wecom') return wecom.syncDeliveries();
    if (source.source_type !== 'local') throw new Error('Pengiriman dari unggah manual diproses melalui tombol Impor Excel.');
    if (!source.source_path) return deliveries.syncWedrive();
    if (!existsSync(source.source_path)) throw new Error('File sumber lokal tidak ditemukan. Pilih kembali file pada pengaturan sumber.');
    return deliveries.importWorkbook(readFileSync(source.source_path));
  }

  // Verifikasi kontrak dan dokumen persyaratan belum dipetakan otomatis; keduanya masuk antrean tinjau.
  function queueReview(category, source) {
    const reason = category === 'contract_verification' ? 'Berkas verifikasi kontrak perlu dipetakan ke kontrak sebelum diterapkan.' : 'Dokumen persyaratan perlu dipetakan ke folder kontrak sebelum diterapkan.';
    db.prepare('INSERT INTO sinosure_sync_reviews(category,file_name,reason) VALUES (?,?,?)').run(category, source.source_path || 'Belum ada berkas sumber', reason);
    return { review: 1, message: reason };
  }

  async function run(category, user) {
    const source = sourceRow(category);
    if (!source || !source.enabled) throw new Error('Kategori ini belum diaktifkan untuk sinkronisasi.');
    const log = { source_type: source.source_type, file_name: source.source_path };
    try {
      const result = category === 'deliveries' ? await syncDeliveries(source) : queueReview(category, source);
      syncLog(category, 'import', user, { ...log, message: result.message || `${result.imported || 0} berkas diproses.` });
      return result;
    } catch (error) {
      syncLog(category, 'failed', user, { ...log, status: 'failed', message: error.message || String(error) });
      throw error;
    }
  }

  async function runAll(user) {
    const results = [];
    for (const category of Object.keys(CATEGORIES)) {
      try { results.push({ category, ok: true, result: await run(category, user) }); }
      catch (error) { results.push({ category, ok: false, error: error.message || String(error) }); }
    }
    return { results };
  }

  return { overview, saveSource, run, runAll };
}
