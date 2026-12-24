// WeCom WeDrive Excel: koneksi aplikasi WeCom, daftar kontak, pesan uji, dan pesan massal.
// Dipindahkan dari app.mjs; alamat lama /api/wecom-excel/* dilayani lewat legacy_api.
// Sinosure memiliki pengaturan dan token WeCom sendiri; wecomBase/wecomJson di sini salinan milik modul ini.
const wecomBase = 'https://qyapi.weixin.qq.com/cgi-bin';

async function wecomJson(url, options = {}) {
  const response = await fetch(url, options), data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.errmsg || `WeCom API gagal (${response.status}).`);
  if (data.errcode && Number(data.errcode) !== 0) throw new Error(`WeCom: ${data.errmsg || data.errcode}`);
  return data;
}

export async function register(ctx) {
  const { db, json, readJson } = ctx;
  db.exec(`CREATE TABLE IF NOT EXISTS wecom_excel_settings (id INTEGER PRIMARY KEY CHECK(id=1),corp_id TEXT NOT NULL DEFAULT '',corp_secret TEXT NOT NULL DEFAULT '',service_user_id TEXT NOT NULL DEFAULT '',space_id TEXT NOT NULL DEFAULT '',folder_id TEXT NOT NULL DEFAULT '',agent_id TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP) STRICT; INSERT OR IGNORE INTO wecom_excel_settings(id) VALUES(1);`);

  let tokenCache = { value: '', expiresAt: 0 };
  const settingRow = () => db.prepare('SELECT * FROM wecom_excel_settings WHERE id=1').get();

  // corp_secret tidak pernah dikirim ke browser; hanya penanda has_corp_secret.
  function settings() {
    const s = settingRow();
    return { corp_id: s.corp_id, service_user_id: s.service_user_id, space_id: s.space_id, folder_id: s.folder_id, agent_id: s.agent_id, has_corp_secret: Boolean(s.corp_secret), connected: Boolean(s.corp_id && s.corp_secret && s.service_user_id && s.agent_id), updated_at: s.updated_at };
  }

  function saveSettings(input) {
    const value = key => String(input?.[key] || '').trim().slice(0, 500), secret = value('corp_secret') || settingRow().corp_secret;
    if (!value('corp_id') || !secret || !value('service_user_id') || !value('agent_id')) throw new Error('Corp ID, Secret aplikasi, User ID akun layanan, dan Agent ID wajib diisi.');
    db.prepare('UPDATE wecom_excel_settings SET corp_id=?,corp_secret=?,service_user_id=?,space_id=?,folder_id=?,agent_id=?,updated_at=CURRENT_TIMESTAMP WHERE id=1').run(value('corp_id'), secret, value('service_user_id'), value('space_id'), value('folder_id'), value('agent_id'));
    tokenCache = { value: '', expiresAt: 0 };
    return settings();
  }

  async function accessToken() {
    if (tokenCache.value && Date.now() < tokenCache.expiresAt) return tokenCache.value;
    const s = settingRow(), params = new URLSearchParams({ corpid: s.corp_id, corpsecret: s.corp_secret });
    const data = await wecomJson(`${wecomBase}/gettoken?${params}`);
    tokenCache = { value: data.access_token, expiresAt: Date.now() + Math.max(60, Number(data.expires_in || 7200) - 300) * 1000 };
    return data.access_token;
  }

  async function sendText(agentId, touser, content) {
    const token = await accessToken();
    await wecomJson(`${wecomBase}/message/send?access_token=${encodeURIComponent(token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ touser, msgtype: 'text', agentid: Number(agentId), text: { content }, safe: 0 }) });
  }

  async function sendTest(input) {
    const agentId = settingRow().agent_id, to = String(input?.user_id || '').trim(), content = String(input?.message || 'Uji koneksi WeCom dari CAP Analytics.').trim();
    if (!to) throw new Error('User ID penerima wajib diisi.');
    await sendText(agentId, to, content);
    return { sent: true, user_id: to };
  }

  async function contacts() {
    const token = await accessToken(), data = await wecomJson(`${wecomBase}/user/list?access_token=${encodeURIComponent(token)}&department_id=1&fetch_child=1`);
    return (data.userlist || []).filter(row => row.userid && row.status !== 4)
      .map(row => ({ user_id: String(row.userid), name: String(row.name || row.userid), department: Array.isArray(row.department) ? row.department : [], mobile: String(row.mobile || '') }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }

  async function sendMass(input) {
    const recipients = [...new Set((Array.isArray(input?.user_ids) ? input.user_ids : []).map(value => String(value || '').trim()).filter(Boolean))], content = String(input?.message || '').trim();
    if (!recipients.length) throw new Error('Pilih minimal satu kontak penerima.');
    if (recipients.length > 1000) throw new Error('Maksimal 1.000 penerima per pengiriman.');
    if (!content) throw new Error('Isi pesan terlebih dahulu.');
    await sendText(settingRow().agent_id, recipients.join('|'), content);
    return { sent: true, total: recipients.length };
  }

  async function handle({ req, res, user, path }) {
    const route = `${req.method} ${path}`;
    if (route === 'GET /settings') return json(res, 200, { settings: settings() });
    if (route === 'PUT /settings') {
      if (user.role !== 'master') return json(res, 403, { error: 'Hanya akun master yang dapat mengubah koneksi WeCom.' });
      return json(res, 200, { settings: saveSettings(await readJson(req)) });
    }
    if (route === 'POST /test-message') return json(res, 200, await sendTest(await readJson(req)));
    if (route === 'GET /contacts') return json(res, 200, { contacts: await contacts() });
    if (route === 'POST /mass-message') return json(res, 200, await sendMass(await readJson(req)));
    return json(res, 404, { error: 'Endpoint tidak ditemukan.' });
  }

  return {
    // Galat dijawab di sini agar bentuknya sama dengan jawaban app.mjs (tanpa kolom tambahan dari inti).
    async routes(request) {
      try { await handle(request); }
      catch (error) { json(request.res, 400, { error: error.message || 'Terjadi kesalahan.' }); }
      return true;
    },
  };
}
