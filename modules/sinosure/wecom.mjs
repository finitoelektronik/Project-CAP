// Koneksi WeCom WeDrive milik Sinosure: pengaturan, berkas pengiriman, dan ekspor dokumen kontrak.
// Perusahaan dan aplikasinya berbeda dari modul WeCom Excel, jadi pengaturan dan token tidak dibagi.
import { safeName } from './text.mjs';

const API = 'https://qyapi.weixin.qq.com/cgi-bin';
const MAX_EXPORT = 18 * 1024 * 1024;

async function requestJson(url, options = {}) {
  const response = await fetch(url, options), data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.errmsg || `WeCom API gagal (${response.status}).`);
  if (data.errcode && Number(data.errcode) !== 0) throw new Error(`WeCom: ${data.errmsg || data.errcode}`);
  return data;
}
const wedrive = (token, action, body) => requestJson(`${API}/wedrive/${action}?access_token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function createWecom(db, { syncLog, importWorkbook }) {
  let tokenCache = { value: '', expiresAt: 0 };
  const settingRow = () => db.prepare('SELECT * FROM sinosure_wecom_settings WHERE id=1').get();

  // corp_secret tidak pernah dikirim ke browser; hanya penanda has_corp_secret.
  function settings() {
    const row = settingRow();
    return { corp_id: row.corp_id, user_id: row.user_id, space_id: row.space_id, folder_id: row.folder_id, has_corp_secret: Boolean(row.corp_secret), updated_at: row.updated_at };
  }

  function saveSettings(input) {
    const value = key => String(input?.[key] || '').trim().slice(0, 300);
    const corpId = value('corp_id'), userId = value('user_id'), spaceId = value('space_id'), folderId = value('folder_id');
    if (!corpId || !userId || !spaceId || !folderId) throw new Error('Corp ID, User ID, Space ID, dan Folder ID wajib diisi.');
    db.prepare('UPDATE sinosure_wecom_settings SET corp_id=?,corp_secret=?,user_id=?,space_id=?,folder_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1').run(corpId, value('corp_secret') || settingRow().corp_secret, userId, spaceId, folderId);
    tokenCache = { value: '', expiresAt: 0 };
    return settings();
  }

  async function accessToken() {
    if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;
    const row = settingRow();
    if (!row.corp_id || !row.corp_secret) throw new Error('Simpan Corp ID dan Secret aplikasi WeCom terlebih dahulu.');
    const data = await requestJson(`${API}/gettoken?${new URLSearchParams({ corpid: row.corp_id, corpsecret: row.corp_secret })}`);
    if (!data.access_token) throw new Error('WeCom tidak mengembalikan access token.');
    tokenCache = { value: data.access_token, expiresAt: Date.now() + Math.max(60, Number(data.expires_in || 7200) - 300) * 1000 };
    return data.access_token;
  }

  async function files() {
    const row = settingRow();
    if (!row.user_id || !row.space_id || !row.folder_id) throw new Error('Simpan User ID, Space ID, dan Folder ID WeCom terlebih dahulu.');
    const data = await wedrive(await accessToken(), 'file_list', { userid: row.user_id, spaceid: row.space_id, fatherid: row.folder_id, sort_type: 6, start: 0, limit: 1000 });
    const selected = new Set(db.prepare('SELECT file_id FROM sinosure_wecom_sync_files').all().map(item => item.file_id));
    return (data.file_list || data.files || [])
      .map(file => ({ file_id: String(file.fileid || file.file_id || file.id || ''), file_name: String(file.file_name || file.name || ''), size: Number(file.file_size || file.size || 0) }))
      .filter(file => /\.xlsx$/i.test(file.file_name) && /(sinosure|中信保)/i.test(file.file_name) && file.file_id)
      .map(file => ({ ...file, selected: selected.has(file.file_id) }));
  }

  async function selectFiles(fileIds) {
    const allowed = new Map((await files()).map(file => [file.file_id, file])), selected = [...new Set((Array.isArray(fileIds) ? fileIds : []).map(value => String(value)))];
    if (selected.some(id => !allowed.has(id))) throw new Error('Salah satu file WeCom tidak lagi tersedia.');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec('DELETE FROM sinosure_wecom_sync_files');
      const insert = db.prepare('INSERT INTO sinosure_wecom_sync_files(file_id,file_name) VALUES (?,?)');
      for (const id of selected) insert.run(id, allowed.get(id).file_name);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return files();
  }

  async function syncDeliveries() {
    const chosen = (await files()).filter(file => file.selected);
    if (!chosen.length) throw new Error('Pilih minimal satu file WeCom sebelum sinkronisasi.');
    const row = settingRow(), token = await accessToken(), total = { imported: 0, created: 0, updated: 0, review: 0, unlinked: 0 };
    for (const file of chosen) {
      const download = await wedrive(token, 'file_download', { userid: row.user_id, fileid: file.file_id }), url = download.download_url || download.url;
      if (!url) throw new Error(`WeCom tidak memberi tautan unduh untuk ${file.file_name}.`);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Gagal mengunduh ${file.file_name} dari WeCom.`);
      const result = importWorkbook(Buffer.from(await response.arrayBuffer()));
      total.imported++;
      for (const key of ['created', 'updated', 'review', 'unlinked']) total[key] += result[key];
    }
    return total;
  }

  // Folder kontrak dibuat sekali di WeDrive, lalu dipakai ulang untuk dokumen berikutnya.
  async function contractFolder(token, row, contract) {
    const known = db.prepare('SELECT folder_id FROM sinosure_contract_wedrive_folders WHERE contract_id=?').get(contract.contract_id);
    if (known?.folder_id) return known.folder_id;
    const folderName = `${safeName(contract.so_number || contract.contract_number)}_${safeName(contract.buyer_name)}`;
    const created = await wedrive(token, 'file_create', { userid: row.user_id, spaceid: row.space_id, fatherid: row.folder_id, file_type: 1, file_name: folderName });
    const folderId = created.fileid || created.file_id;
    if (!folderId) throw new Error('WeCom tidak mengembalikan ID folder kontrak.');
    db.prepare('INSERT INTO sinosure_contract_wedrive_folders(contract_id,folder_id,folder_name) VALUES (?,?,?)').run(contract.contract_id, folderId, folderName);
    return folderId;
  }

  // Kegagalan ekspor tidak menggagalkan unggahan: dokumen tetap tersimpan di CAP dan statusnya dicatat.
  async function exportDocument(documentId, user) {
    const item = db.prepare('SELECT e.id,e.target_name,d.file_data,d.mime_type,c.id contract_id,c.so_number,c.contract_number,c.buyer_name FROM sinosure_document_exports e JOIN sinosure_documents d ON d.id=e.document_id JOIN sinosure_contracts c ON c.id=d.contract_id WHERE e.document_id=? ORDER BY e.id DESC LIMIT 1').get(documentId);
    if (!item) return { status: 'not_queued' };
    try {
      const row = settingRow();
      if (!row.corp_id || !row.corp_secret || !row.user_id || !row.space_id || !row.folder_id) throw new Error('Pengaturan WeCom belum lengkap; dokumen disimpan sebagai menunggu ekspor.');
      if (item.file_data.length > MAX_EXPORT) throw new Error('Dokumen lebih dari 18 MB; gunakan unggah WeCom manual atau mekanisme berkas besar.');
      const token = await accessToken(), folderId = await contractFolder(token, row, item);
      await wedrive(token, 'file_upload', { userid: row.user_id, spaceid: row.space_id, fatherid: folderId, file_name: item.target_name, file_base64_content: Buffer.from(item.file_data).toString('base64') });
      db.prepare("UPDATE sinosure_document_exports SET status='exported',message='',exported_at=CURRENT_TIMESTAMP WHERE id=?").run(item.id);
      syncLog('requirement_documents', 'export', user, { source_type: 'wecom', file_name: item.target_name, message: 'Dokumen diunggah ke folder kontrak WeDrive oleh akun WeCom bersama.' });
      return { status: 'exported', target_name: item.target_name };
    } catch (error) {
      const message = error.message || String(error);
      db.prepare("UPDATE sinosure_document_exports SET status='failed',message=? WHERE id=?").run(message.slice(0, 1000), item.id);
      syncLog('requirement_documents', 'failed', user, { source_type: 'wecom', file_name: item.target_name, status: 'failed', message });
      return { status: 'failed', message };
    }
  }

  return { settings, saveSettings, files, selectFiles, syncDeliveries, exportDocument };
}
