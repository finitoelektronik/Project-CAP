// Chatbot WhatsApp — tampilan modul: uji chatbot, impor & kelola pengetahuan, pengaturan balas otomatis, log.
(() => {
  const API = '/api/modules/chatbot';
  const $ = (selector, root = document) => root.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const multiline = value => esc(value).replace(/\n/g, '<br>');
  const notify = message => { const item = $('#toast'); if (!item) return alert(message); item.textContent = message; item.classList.add('visible'); setTimeout(() => item.classList.remove('visible'), 3500); };
  const allowed = () => { const user = window.capUser; return Boolean(user && (user.role === 'master' || user.modules?.includes('chatbot'))); };
  const toDate = value => value ? new Date(String(value).replace(' ', 'T') + 'Z') : null;
  const when = value => { const date = toDate(value); return date ? date.toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''; };
  const STATUS_LABEL = { sent: 'Terkirim', fallback: 'Pesan cadangan', failed: 'Gagal', skipped: 'Dilewati' };

  const request = async (path, method = 'GET', body) => {
    const response = await fetch(`${API}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Permintaan chatbot gagal.');
    return data;
  };

  let built = false, tab = 'test', state = { status: null, knowledge: null, replies: [] };

  function build() {
    if (built) return true;
    const main = $('main'), nav = $('.sidebar nav'), dashboard = $('#dashboardLinks');
    if (!main || !nav || !dashboard) return false;
    built = true;
    main.insertAdjacentHTML('beforeend', `<section id="chatbotView" class="view chatbot-view" hidden>
      <header><div><p class="eyebrow">WHATSAPP · TANPA AI</p><h1>Chatbot</h1><p class="dialog-note">Balas chat WhatsApp otomatis dari pengetahuan yang diimpor. Jawaban dipilih dengan pencocokan kata, bukan AI.</p></div></header>
      <section class="panel chatbot-status" id="chatbotStatus"></section>
      <nav class="chatbot-tabs" id="chatbotTabs">
        <button type="button" data-chatbot-tab="test" class="active">Uji chatbot</button>
        <button type="button" data-chatbot-tab="knowledge">Pengetahuan</button>
        <button type="button" data-chatbot-tab="import">Impor</button>
        <button type="button" data-chatbot-tab="settings">Balas otomatis</button>
        <button type="button" data-chatbot-tab="log">Log balasan</button>
      </nav>
      <section class="panel" data-chatbot-pane="test">
        <div class="panel-heading"><div><p class="eyebrow">UJI CHATBOT</p><h2>Coba tanya</h2></div><button type="button" class="button ghost" id="chatbotTestClear">Bersihkan</button></div>
        <p class="dialog-note">Panel ini hanya menghitung jawaban — tidak ada yang dikirim ke WhatsApp.</p>
        <div class="chatbot-chat" id="chatbotChat"><p class="empty-list">Ketik pertanyaan seperti yang akan dikirim pelanggan.</p></div>
        <form class="chatbot-compose" id="chatbotTestForm"><input name="message" autocomplete="off" maxlength="4096" placeholder="mis. brp ongkir ke surabaya kak?" required/><button class="button" type="submit">Tanya</button></form>
      </section>
      <section class="panel" data-chatbot-pane="knowledge" hidden>
        <div class="panel-heading"><div><p class="eyebrow">PENGETAHUAN</p><h2>Daftar impor</h2></div><button type="button" class="button secondary" id="chatbotAddEntry">+ Entri manual</button></div>
        <div id="chatbotImports"></div>
        <div class="chatbot-filter"><select id="chatbotImportFilter"></select><input type="search" id="chatbotSearch" placeholder="Cari pertanyaan atau jawaban"/></div>
        <div class="table-wrap"><table class="chatbot-table"><thead><tr><th>#</th><th>Pertanyaan</th><th>Jawaban</th><th>Sumber</th><th>Aktif</th><th></th></tr></thead><tbody id="chatbotEntries"></tbody></table></div>
      </section>
      <section class="panel" data-chatbot-pane="import" hidden>
        <div class="panel-heading"><div><p class="eyebrow">IMPOR PENGETAHUAN</p><h2>Tempel teks atau unggah berkas</h2></div></div>
        <form id="chatbotImportForm">
          <div class="form-grid">
            <label>Nama impor<input name="name" maxlength="120" placeholder="mis. FAQ Pengiriman"/></label>
            <label>Berkas (.xlsx, .txt, .md, .csv, .json)<input name="file" type="file" accept=".xlsx,.txt,.md,.csv,.json"/></label>
            <label>Format<select name="format"><option value="auto">Deteksi otomatis</option><option value="qa">Tanya-jawab (T:/J:)</option><option value="paragraph">Teks bebas (per paragraf)</option><option value="csv">CSV (pertanyaan,jawaban)</option><option value="json">JSON</option></select></label>
          </div>
          <label>Teks<textarea name="text" rows="10" placeholder="T: Berapa ongkir ke Surabaya?&#10;J: Ongkir ke Surabaya mulai Rp15.000, estimasi 2–3 hari.&#10;&#10;T: Jam buka toko?&#10;J: Senin–Sabtu pukul 08.00–17.00."></textarea></label>
          <p class="dialog-note">Format tanya-jawab: baris <code>T:</code> (boleh beberapa variasi pertanyaan) lalu <code>J:</code>. CSV: kolom <code>pertanyaan,jawaban</code>. Excel: sheet dengan kolom <i>Pertanyaan</i> dan <i>Jawaban</i> (kolom <i>Kata kunci / variasi</i> opsional; sheet dapat dipilih setelah berkas dipilih). Teks bebas dipecah per paragraf; judul Markdown (<code>## Judul</code>) dipakai sebagai pertanyaan.</p>
          <div class="dialog-actions"><button class="button ghost" type="button" id="chatbotPreview">Pratinjau</button><button class="button" type="submit">Impor</button></div>
        </form>
        <div id="chatbotPreviewBox"></div>
      </section>
      <section class="panel" data-chatbot-pane="settings" hidden>
        <div class="panel-heading"><div><p class="eyebrow">BALAS OTOMATIS</p><h2>Pengaturan</h2></div></div>
        <form id="chatbotSettingsForm"></form>
      </section>
      <section class="panel" data-chatbot-pane="settings" hidden>
        <div class="panel-heading"><div><p class="eyebrow">SUMBER PENGETAHUAN</p><h2>Folder produk</h2></div></div>
        <div id="chatbotFolder"></div>
      </section>
      <section class="panel" data-chatbot-pane="log" hidden>
        <div class="panel-heading"><div><p class="eyebrow">LOG</p><h2>Balasan otomatis</h2></div><div class="chatbot-filter"><select id="chatbotLogFilter"><option value="">Semua</option><option value="sent">Terkirim</option><option value="fallback">Pesan cadangan</option><option value="skipped">Dilewati</option><option value="failed">Gagal</option></select><button type="button" class="button ghost" id="chatbotLogRefresh">↻</button></div></div>
        <div class="table-wrap"><table class="chatbot-table"><thead><tr><th>Waktu</th><th>Nomor</th><th>Pesan masuk</th><th>Status</th><th>Balasan / alasan</th></tr></thead><tbody id="chatbotLog"></tbody></table></div>
      </section>
    </section>
    <dialog id="chatbotEntryDialog"><form method="dialog" id="chatbotEntryForm"><div class="dialog-heading"><div><p class="eyebrow">PENGETAHUAN</p><h2 id="chatbotEntryTitle">Entri</h2></div></div>
      <label>Pertanyaan <small>(satu variasi per baris; boleh kosong)</small><textarea name="question" rows="3" maxlength="1000"></textarea></label>
      <label>Jawaban<textarea name="answer" rows="6" maxlength="4000" required></textarea></label>
      <label class="chatbot-check"><input type="checkbox" name="active"/> Aktif (dipakai untuk menjawab)</label>
      <div class="dialog-actions"><button class="button ghost" value="cancel" formnovalidate>Batal</button><button class="button" value="save">Simpan</button></div></form></dialog>`);

    const link = document.createElement('a');
    link.className = 'nav-item'; link.href = '#chatbot'; link.dataset.view = 'chatbot'; link.dataset.module = 'chatbot';
    link.innerHTML = '<span>✉</span> Chatbot';
    const waLink = $('.sidebar nav .nav-item[data-view="whatsapp"]');
    if (waLink) waLink.after(link); else nav.append(link);
    link.addEventListener('click', event => { event.preventDefault(); show(); });
    dashboard.addEventListener('click', event => { if (event.target.closest('[data-module="chatbot"]')) { event.preventDefault(); show(); } });
    // Kartu dasbor dibuat ulang oleh app.js saat akun berubah; sisipkan kembali bila hilang.
    new MutationObserver(ensureCard).observe(dashboard, { childList: true });
    wire();
    return true;
  }

  function ensureCard() {
    const dashboard = $('#dashboardLinks');
    if (!dashboard || !allowed() || $('[data-module="chatbot"]', dashboard)) return;
    dashboard.querySelector('.empty-list')?.remove();
    dashboard.insertAdjacentHTML('beforeend', '<a class="dashboard-card" data-module="chatbot" href="#chatbot"><span>✉</span><div><strong>Chatbot WhatsApp</strong><p>Balas chat otomatis dari pengetahuan yang diimpor.</p></div><b>→</b></a>');
  }

  function applyAccess() {
    const link = $('.nav-item[data-view="chatbot"]'), ok = allowed();
    if (link) { link.hidden = !ok; link.style.display = ok ? '' : 'none'; link.tabIndex = ok ? 0 : -1; }
    ensureCard();
    if (ok && location.hash === '#chatbot') show();
  }

  function show() {
    if (!allowed()) return notify('Akun ini tidak memiliki akses ke Chatbot.');
    document.body.classList.remove('dashboard-active');
    document.querySelectorAll('main>.view, main>section[id$="View"]').forEach(view => { view.hidden = view.id !== 'chatbotView'; });
    document.querySelectorAll('.nav-item[data-view]').forEach(item => item.classList.toggle('active', item.dataset.view === 'chatbot'));
    if (location.hash !== '#chatbot') history.replaceState(null, '', '#chatbot');
    loadStatus().catch(error => notify(error.message));
    selectTab(tab);
  }

  function selectTab(name) {
    tab = name;
    document.querySelectorAll('[data-chatbot-tab]').forEach(button => button.classList.toggle('active', button.dataset.chatbotTab === name));
    document.querySelectorAll('[data-chatbot-pane]').forEach(pane => { pane.hidden = pane.dataset.chatbotPane !== name; });
    if (name === 'knowledge') loadKnowledge().catch(error => notify(error.message));
    if (name === 'settings') { renderSettings(); renderFolder(); }
    if (name === 'log') loadLog().catch(error => notify(error.message));
    if (name === 'test') $('#chatbotTestForm input').focus();
  }

  // ---- Status ----
  async function loadStatus() { state.status = await request('/status'); renderStatus(); }
  function renderStatus() {
    const data = state.status;
    if (!data) return;
    const wa = data.whatsapp, s = data.settings, today = data.today || {};
    const waText = wa.ready ? '<span class="chatbot-dot ok"></span> WhatsApp tersambung (pesan masuk & kirim balasan tersedia)' : `<span class="chatbot-dot warn"></span> ${esc(wa.note || 'WhatsApp belum menyediakan layanan balasan.')}${wa.subscribed ? ' (pesan masuk sudah tersambung)' : ''}`;
    $('#chatbotStatus').innerHTML = `<div class="chatbot-status-grid">
      <div><p class="eyebrow">WHATSAPP</p><p>${waText}</p></div>
      <div><p class="eyebrow">BALAS OTOMATIS</p><p><span class="chatbot-dot ${s.auto_reply ? 'ok' : 'off'}"></span> ${s.auto_reply ? 'Aktif' : 'Nonaktif'} · ambang skor ${Number(s.threshold).toFixed(2)}</p></div>
      <div><p class="eyebrow">PENGETAHUAN</p><p><b>${data.knowledge.active}</b> entri aktif dari ${data.knowledge.total}</p></div>
      <div><p class="eyebrow">HARI INI</p><p>${today.sent || 0} terkirim · ${today.fallback || 0} cadangan · ${today.skipped || 0} dilewati · ${today.failed || 0} gagal</p></div>
    </div>${s.auto_reply && !wa.ready ? '<p class="dialog-note chatbot-warning">Balas otomatis aktif, tetapi WhatsApp belum menyediakan layanan balasan — belum ada chat yang dibalas.</p>' : ''}`;
  }

  // ---- Uji chatbot ----
  function addBubble(html, who) {
    const chat = $('#chatbotChat');
    chat.querySelector('.empty-list')?.remove();
    chat.insertAdjacentHTML('beforeend', `<div class="chatbot-bubble ${who}">${html}</div>`);
    chat.scrollTop = chat.scrollHeight;
  }
  async function runTest(event) {
    event.preventDefault();
    const input = event.target.elements.message, message = input.value.trim();
    if (!message) return;
    addBubble(multiline(message), 'user');
    input.value = '';
    try {
      const result = await request('/test', 'POST', { message });
      const score = result.best ? result.best.score.toFixed(2) : '0.00';
      const label = result.matched ? `<span class="tag chatbot-tag-ok">Cocok · skor ${score}</span>` : `<span class="tag chatbot-tag-warn">Di bawah ambang ${Number(result.threshold).toFixed(2)} · skor ${score}</span>`;
      const reply = result.reply ? multiline(result.reply) : '<i>(tidak membalas — pesan cadangan dimatikan)</i>';
      const candidates = result.candidates.length ? `<ol class="chatbot-candidates">${result.candidates.map(item => `<li><b>${item.score.toFixed(2)}</b> · #${item.id} ${esc(item.question ? item.question.split('\n')[0] : item.answer.slice(0, 80))}<small>${esc(item.import_name)} · kata cocok: ${esc(item.matched.join(', '))}</small></li>`).join('')}</ol>` : '<p class="dialog-note">Tidak ada kandidat.</p>';
      addBubble(`<div class="chatbot-reply">${reply}</div><div class="chatbot-meta">${label}${result.matched ? '' : ' <span class="tag">pesan cadangan</span>'}<details><summary>3 kandidat teratas · kata dicari: ${esc(result.tokens.join(', ') || '—')}</summary>${candidates}</details></div>`, 'bot');
    } catch (error) { addBubble(`<i>${esc(error.message)}</i>`, 'bot error'); }
  }

  // ---- Pengetahuan ----
  async function loadKnowledge() {
    const filter = $('#chatbotImportFilter').value, q = $('#chatbotSearch').value.trim();
    state.knowledge = await request(`/knowledge?import_id=${encodeURIComponent(filter || '')}&q=${encodeURIComponent(q)}`);
    renderKnowledge();
  }
  function renderKnowledge() {
    const data = state.knowledge, filter = $('#chatbotImportFilter'), selected = filter.value;
    filter.innerHTML = `<option value="">Semua sumber (${data.total})</option><option value="manual">Manual</option>${data.imports.map(item => `<option value="${item.id}">${esc(item.name)} (${item.entries})</option>`).join('')}`;
    filter.value = [...filter.options].some(option => option.value === selected) ? selected : '';
    $('#chatbotImports').innerHTML = data.imports.length ? `<div class="chatbot-imports">${data.imports.map(item => `<div class="chatbot-import" data-import="${item.id}">
      <div><strong>${esc(item.name)}</strong><small>${esc(item.source_type)} · ${esc(item.format)} · ${item.active}/${item.entries} aktif · ${esc(when(item.created_at))}${item.created_by ? ` · ${esc(item.created_by)}` : ''}</small></div>
      <div class="chatbot-row-actions"><button type="button" class="button ghost" data-import-toggle="${item.active ? 0 : 1}">${item.active ? 'Nonaktifkan' : 'Aktifkan'}</button><button type="button" class="button ghost chatbot-danger" data-import-delete>Hapus</button></div></div>`).join('')}</div>` : '<p class="empty-list">Belum ada impor. Buka tab Impor untuk menambahkan pengetahuan.</p>';
    $('#chatbotEntries').innerHTML = data.entries.length ? data.entries.map(item => `<tr data-entry="${item.id}" class="${item.active ? '' : 'chatbot-inactive'}">
      <td>${item.id}</td><td>${multiline(item.question) || '<i>—</i>'}</td><td class="chatbot-answer"><div class="chatbot-clip">${multiline(item.answer)}</div></td><td>${esc(item.import_name)}${item.manual_edit ? ' <span class="tag">diedit manual</span>' : ''}${item.sync_state === 'missing' ? ' <span class="tag chatbot-tag-warn">berkas sumber hilang</span>' : ''}${item.sync_note ? `<small class="chatbot-warning">${esc(item.sync_note)}</small>` : ''}</td>
      <td><input type="checkbox" data-entry-toggle ${item.active ? 'checked' : ''} aria-label="Aktif"/></td>
      <td class="chatbot-row-actions"><button type="button" class="button ghost" data-entry-edit>Ubah</button><button type="button" class="button ghost chatbot-danger" data-entry-delete>Hapus</button></td></tr>`).join('') : '<tr><td colspan="6" class="empty-list">Tidak ada entri.</td></tr>';
  }
  function openEntry(entry) {
    const dialog = $('#chatbotEntryDialog'), form = $('#chatbotEntryForm');
    $('#chatbotEntryTitle').textContent = entry ? `Ubah entri #${entry.id}` : 'Entri manual baru';
    form.elements.question.value = entry?.question || '';
    form.elements.answer.value = entry?.answer || '';
    form.elements.active.checked = entry ? Boolean(entry.active) : true;
    dialog.onclose = async () => {
      if (dialog.returnValue !== 'save') return;
      const body = { question: form.elements.question.value, answer: form.elements.answer.value, active: form.elements.active.checked };
      try { state.knowledge = await request(entry ? `/knowledge/${entry.id}` : '/knowledge', entry ? 'PUT' : 'POST', body); renderKnowledge(); loadStatus().catch(() => {}); notify('Entri disimpan.'); }
      catch (error) { notify(error.message); }
    };
    dialog.returnValue = '';
    dialog.showModal();
  }
  async function knowledgeClick(event) {
    const row = event.target.closest('[data-entry]'), importRow = event.target.closest('[data-import]');
    const entry = row && state.knowledge.entries.find(item => item.id === Number(row.dataset.entry));
    try {
      if (entry && event.target.closest('[data-entry-edit]')) return openEntry(entry);
      if (entry && event.target.closest('[data-entry-delete]')) {
        if (!confirm(`Hapus entri #${entry.id}? Tindakan ini tidak dapat dibatalkan.`)) return;
        state.knowledge = await request(`/knowledge/${entry.id}`, 'DELETE');
      } else if (importRow && event.target.closest('[data-import-delete]')) {
        const item = state.knowledge.imports.find(value => value.id === Number(importRow.dataset.import));
        if (!confirm(`Hapus impor "${item.name}" beserta ${item.entries} entrinya? Tindakan ini tidak dapat dibatalkan.`)) return;
        state.knowledge = await request(`/imports/${item.id}`, 'DELETE');
      } else if (importRow && event.target.closest('[data-import-toggle]')) {
        state.knowledge = await request(`/imports/${importRow.dataset.import}`, 'PUT', { active: event.target.closest('[data-import-toggle]').dataset.importToggle === '1' });
      } else return;
      await loadKnowledge();
      loadStatus().catch(() => {});
    } catch (error) { notify(error.message); }
  }
  async function toggleEntry(event) {
    if (!event.target.matches('[data-entry-toggle]')) return;
    const id = Number(event.target.closest('[data-entry]').dataset.entry);
    try { await request(`/knowledge/${id}`, 'PUT', { active: event.target.checked }); await loadKnowledge(); loadStatus().catch(() => {}); }
    catch (error) { notify(error.message); event.target.checked = !event.target.checked; }
  }

  // ---- Impor ----
  // Pilihan sheet .xlsx dari pratinjau terakhir (null = semua sheet yang berisi tanya-jawab).
  let sheetChoice = null;
  const isXlsx = file => /\.xlsx$/i.test(file?.name || '');
  const SUPPORTED_FILE = /\.(xlsx|txt|md|csv|json)$/i;
  const toBase64 = buffer => { const bytes = new Uint8Array(buffer); let binary = ''; for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(binary); };
  async function importBody(form, withSheets = true) {
    const file = form.elements.file.files[0];
    const name = form.elements.name.value.trim() || (file ? file.name.replace(/\.[^.]+$/, '') : '');
    if (file && !SUPPORTED_FILE.test(file.name)) throw new Error('Format berkas tidak didukung. Gunakan .xlsx, .txt, .md, .csv, atau .json.');
    if (file && file.size > 3 * 1024 * 1024) throw new Error('Berkas maksimal 3 MB.');
    if (isXlsx(file)) {
      const sheets = withSheets && sheetChoice ? [...document.querySelectorAll('[data-chatbot-sheet]:checked')].map(input => input.value) : undefined;
      return { name, file_name: file.name, format: 'xlsx', file_base64: toBase64(await file.arrayBuffer()), ...(sheets ? { sheets } : {}) };
    }
    const text = file ? await file.text() : form.elements.text.value;
    if (!text.trim()) throw new Error('Tempel teks atau pilih berkas.');
    return { name, file_name: file?.name || '', format: form.elements.format.value, text };
  }
  const FORMAT_LABEL = { qa: 'tanya-jawab', paragraph: 'teks bebas', csv: 'CSV', json: 'JSON', xlsx: 'Excel' };
  const sheetReport = sheets => sheets ? `<div class="chatbot-sheets"><p class="dialog-note">Sheet di berkas Excel — centang yang akan diimpor:</p>${sheets.map(sheet => sheet.usable
    ? `<label class="chatbot-check"><input type="checkbox" data-chatbot-sheet value="${esc(sheet.name)}" ${sheet.selected ? 'checked' : ''}/> <b>${esc(sheet.name)}</b> · ${sheet.count} entri${sheet.ignored ? ` · ${sheet.ignored} baris tanpa jawaban` : ''} <small>(judul tabel di baris ${sheet.header_row})</small></label>`
    : `<p class="dialog-note">✕ <b>${esc(sheet.name)}</b> dilewati — ${esc(sheet.reason)}</p>`).join('')}</div>` : '';
  async function preview() {
    const form = $('#chatbotImportForm');
    try {
      const data = await request('/import', 'POST', { ...(await importBody(form)), preview: true });
      if (data.sheets) sheetChoice = true;
      $('#chatbotPreviewBox').innerHTML = `${sheetReport(data.sheets)}<p class="dialog-note">Terbaca <b>${data.count}</b> entri (format ${esc(FORMAT_LABEL[data.format] || data.format)})${data.ignored ? `, ${data.ignored} baris diabaikan` : ''}. ${data.count > data.entries.length ? `Menampilkan ${data.entries.length} pertama.` : ''}</p>
        <div class="table-wrap"><table class="chatbot-table"><thead><tr><th>Pertanyaan</th><th>Jawaban</th></tr></thead><tbody>${data.entries.map(item => `<tr><td>${multiline(item.question) || '<i>—</i>'}</td><td class="chatbot-answer"><div class="chatbot-clip">${multiline(item.answer)}</div></td></tr>`).join('')}</tbody></table></div>`;
    } catch (error) { $('#chatbotPreviewBox').innerHTML = `<p class="dialog-note chatbot-warning">${esc(error.message)}</p>`; }
  }
  async function runImport(event) {
    event.preventDefault();
    const form = event.target, button = form.querySelector('[type=submit]');
    button.disabled = true;
    try {
      const data = await request('/import', 'POST', await importBody(form));
      notify(`${data.count} entri diimpor sebagai "${data.name}".`);
      form.reset();
      sheetChoice = null;
      const sheets = data.sheets ? ` Sheet diimpor: ${data.sheets.filter(sheet => sheet.selected).map(sheet => `${esc(sheet.name)} (${sheet.count})`).join(', ') || '—'}.${data.sheets.some(sheet => !sheet.selected) ? ` Dilewati: ${data.sheets.filter(sheet => !sheet.selected).map(sheet => `${esc(sheet.name)}${sheet.usable ? ' (tidak dipilih)' : ` (${esc(sheet.reason)})`}`).join(', ')}.` : ''}` : '';
      $('#chatbotPreviewBox').innerHTML = `<p class="dialog-note">✓ ${data.count} entri diimpor sebagai <b>${esc(data.name)}</b> (format ${esc(FORMAT_LABEL[data.format] || data.format)})${data.ignored ? `, ${data.ignored} baris diabaikan` : ''}.${sheets} Coba di tab <b>Uji chatbot</b>.</p>`;
      loadStatus().catch(() => {});
    } catch (error) { notify(error.message); } finally { button.disabled = false; }
  }

  // ---- Pengaturan ----
  function renderSettings() {
    const data = state.status;
    if (!data) return loadStatus().then(() => { renderSettings(); renderFolder(); }).catch(error => notify(error.message));
    const s = data.settings, edit = data.can_edit_settings, off = edit ? '' : 'disabled';
    $('#chatbotSettingsForm').innerHTML = `${edit ? '' : '<p class="dialog-note">Hanya akun master yang dapat mengubah pengaturan balas otomatis.</p>'}
      ${data.whatsapp.ready ? '' : `<p class="dialog-note chatbot-warning">${esc(data.whatsapp.note)} Balasan otomatis baru berjalan setelah layanan WhatsApp tersedia.</p>`}
      <label class="chatbot-check chatbot-main-switch"><input type="checkbox" name="auto_reply" ${s.auto_reply ? 'checked' : ''} ${off}/> <b>Balas otomatis chat WhatsApp yang masuk</b></label>
      <div class="form-grid">
        <label>Ambang skor (0,05–1)<input name="threshold" type="number" min="0.05" max="1" step="0.05" value="${s.threshold}" ${off}/></label>
        <label>Di bawah ambang<select name="fallback_mode" ${off}><option value="message" ${s.fallback_mode === 'message' ? 'selected' : ''}>Kirim pesan cadangan</option><option value="silent" ${s.fallback_mode === 'silent' ? 'selected' : ''}>Tidak membalas</option></select></label>
        <label>Jeda minimal per nomor (detik)<input name="min_gap_seconds" type="number" min="0" max="86400" value="${s.min_gap_seconds}" ${off}/></label>
        <label>Maks. balasan per nomor per jam<input name="max_per_hour" type="number" min="0" max="1000" value="${s.max_per_hour}" ${off}/></label>
        <label>Abaikan pesan lebih lama dari (menit)<input name="max_age_minutes" type="number" min="0" max="1440" value="${s.max_age_minutes}" ${off}/></label>
      </div>
      <label>Pesan cadangan<textarea name="fallback_message" rows="3" maxlength="1000" ${off}>${esc(s.fallback_message)}</textarea></label>
      <label class="chatbot-check"><input type="checkbox" name="hours_enabled" ${s.hours_enabled ? 'checked' : ''} ${off}/> Hanya membalas pada jam aktif</label>
      <div class="form-grid"><label>Mulai<input name="hours_start" type="time" value="${esc(s.hours_start)}" ${off}/></label><label>Selesai<input name="hours_end" type="time" value="${esc(s.hours_end)}" ${off}/></label></div>
      <p class="dialog-note">Hanya pesan teks yang dibalas. Pesan cadangan dikirim paling banyak sekali per jam per nomor. Isi 0 untuk mematikan jeda/batas. Jam aktif memakai jam komputer server.${s.updated_by ? ` Terakhir diubah ${esc(s.updated_by)} · ${esc(when(s.updated_at))}.` : ''}</p>
      ${edit ? '<div class="dialog-actions"><button class="button" type="submit">Simpan pengaturan</button></div>' : ''}`;
  }
  // ---- Folder produk ----
  function renderFolder() {
    const box = $('#chatbotFolder'), data = state.status;
    if (!box || !data) return;
    const folder = data.folder || {}, edit = data.can_edit_settings, off = edit ? '' : 'disabled', r = folder.report;
    const files = folder.files || {};
    const summary = r ? `<p class="dialog-note">Sinkron terakhir: <b>${esc(when(r.finished_at ? r.finished_at.replace('T', ' ').slice(0, 19) : folder.last_sync_at))}</b> (${esc(r.trigger === 'otomatis' ? 'otomatis' : 'manual')})${r.error ? '' : ` — ${r.files_found} berkas teks ditemukan, <b>${r.read}</b> dibaca, ${r.unchanged} tidak berubah, ${r.skipped} dilewati (foto/video/lainnya), ${r.missing} hilang.`}</p>
      ${r.error ? `<p class="dialog-note chatbot-warning">${esc(r.error)}</p>` : `<p class="dialog-note">Entri: <b>+${r.added}</b> baru · <b>${r.updated}</b> diperbarui · ${r.removed} dihapus · ${r.deactivated} dinonaktifkan (berkas hilang) · ${r.kept_manual} diedit manual tidak ditimpa · ${r.policy_entries} entri kebijakan toko.</p>`}
      ${r.errors?.length ? `<details open><summary class="chatbot-warning">${r.errors.length} galat</summary><ul class="chatbot-report">${r.errors.map(item => `<li><b>${esc(item.path)}</b> — ${esc(item.error)}</li>`).join('')}</ul></details>` : ''}
      ${r.files?.length ? `<details><summary>Berkas yang dibaca (${r.files.length})</summary><ul class="chatbot-report">${r.files.map(item => `<li><b>${esc(item.code || item.path)}</b> — ${item.entries} entri (+${item.added} ~${item.updated} -${item.removed}${item.kept_manual ? `, ${item.kept_manual} diedit manual` : ''})${item.note ? ` · ${esc(item.note)}` : ''}<small>${esc(item.path)}</small></li>`).join('')}</ul></details>` : ''}`
      : '<p class="dialog-note">Belum pernah disinkronkan.</p>';
    box.innerHTML = `<p class="dialog-note">Chatbot membaca deskripsi produk (.docx, juga .txt/.md/.csv/.xlsx) dari folder ini. Tiap bagian (spesifikasi, kelengkapan, keunggulan, ukuran VESA, beban, jumlah TV, …) menjadi entri dengan kode produk dari nama folder. Foto & video dilewati. Folder hanya dibaca, tidak pernah diubah.</p>
      <form id="chatbotFolderForm" class="form-grid">
        <label>Path folder (UNC)<input name="folder_path" value="${esc(folder.path || '')}" ${off} placeholder="\\\\192.168.100.2\\Online Shop"/></label>
        <label>Sinkron otomatis tiap (jam, 0 = mati)<input name="folder_sync_hours" type="number" min="0" max="720" step="1" value="${Number(folder.sync_hours || 0)}" ${off}/></label>
      </form>
      ${edit ? `<div class="dialog-actions"><button type="button" class="button ghost" id="chatbotFolderSave">Simpan folder</button><button type="button" class="button" id="chatbotFolderSync" ${folder.running ? 'disabled' : ''}>${folder.running ? 'Menyinkronkan…' : 'Sinkronkan sekarang'}</button></div>` : '<p class="dialog-note">Hanya akun master yang dapat mengubah folder dan menjalankan sinkron.</p>'}
      ${files.ok || files.missing || files.error ? `<p class="dialog-note">Berkas tercatat: ${files.ok || 0} aktif${files.missing ? ` · ${files.missing} hilang` : ''}${files.error ? ` · ${files.error} galat` : ''}.</p>` : ''}
      ${summary}`;
  }
  async function saveFolder() {
    const form = $('#chatbotFolderForm');
    const result = await request('/folder', 'PUT', { folder_path: form.elements.folder_path.value, folder_sync_hours: Number(form.elements.folder_sync_hours.value) });
    state.status.folder = result;
    return result;
  }
  async function folderClick(event) {
    const save = event.target.closest('#chatbotFolderSave'), sync = event.target.closest('#chatbotFolderSync');
    if (!save && !sync) return;
    const button = save || sync;
    button.disabled = true;
    try {
      await saveFolder();
      if (save) { notify('Folder produk disimpan.'); return renderFolder(); }
      button.textContent = 'Menyinkronkan…';
      const result = await request('/folder/sync', 'POST', {});
      state.status.folder = result;
      notify(result.report?.error ? 'Sinkron gagal — lihat keterangan.' : `Sinkron selesai: ${result.report.read} berkas dibaca, +${result.report.added} entri baru.`);
      await loadStatus();
    } catch (error) { notify(error.message); } finally { renderFolder(); }
  }

  async function saveSettings(event) {
    event.preventDefault();
    const form = event.target, field = name => form.elements[name];
    try {
      state.status = await request('/settings', 'PUT', {
        auto_reply: field('auto_reply').checked, threshold: Number(field('threshold').value), fallback_mode: field('fallback_mode').value,
        fallback_message: field('fallback_message').value, min_gap_seconds: Number(field('min_gap_seconds').value), max_per_hour: Number(field('max_per_hour').value),
        max_age_minutes: Number(field('max_age_minutes').value), hours_enabled: field('hours_enabled').checked, hours_start: field('hours_start').value, hours_end: field('hours_end').value,
      });
      renderStatus(); renderSettings();
      notify('Pengaturan chatbot disimpan.');
    } catch (error) { notify(error.message); }
  }

  // ---- Log ----
  async function loadLog() {
    const data = await request(`/replies?limit=200&status=${encodeURIComponent($('#chatbotLogFilter').value)}`);
    $('#chatbotLog').innerHTML = data.replies.length ? data.replies.map(item => `<tr>
      <td>${esc(when(item.created_at))}</td><td>${esc(item.phone)}${item.profile_name ? `<small>${esc(item.profile_name)}</small>` : ''}</td>
      <td class="chatbot-answer"><div class="chatbot-clip">${multiline(item.incoming)}</div></td>
      <td><span class="tag chatbot-status-${esc(item.status)}">${esc(STATUS_LABEL[item.status] || item.status)}</span>${item.score ? `<small>skor ${Number(item.score).toFixed(2)}</small>` : ''}</td>
      <td class="chatbot-answer">${item.reply ? `<div class="chatbot-clip">${multiline(item.reply)}</div>` : ''}<small>${esc(item.reason)}${item.error ? ` · ${esc(item.error)}` : ''}</small></td></tr>`).join('') : '<tr><td colspan="5" class="empty-list">Belum ada catatan.</td></tr>';
  }

  function wire() {
    $('#chatbotTabs').addEventListener('click', event => { const button = event.target.closest('[data-chatbot-tab]'); if (button) selectTab(button.dataset.chatbotTab); });
    $('#chatbotTestForm').addEventListener('submit', runTest);
    $('#chatbotTestClear').onclick = () => { $('#chatbotChat').innerHTML = '<p class="empty-list">Ketik pertanyaan seperti yang akan dikirim pelanggan.</p>'; };
    $('#chatbotAddEntry').onclick = () => openEntry(null);
    const knowledgePane = $('[data-chatbot-pane="knowledge"]');
    knowledgePane.addEventListener('click', knowledgeClick);
    knowledgePane.addEventListener('change', toggleEntry);
    $('#chatbotImportFilter').onchange = () => loadKnowledge().catch(error => notify(error.message));
    let searchTimer = null;
    $('#chatbotSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => loadKnowledge().catch(error => notify(error.message)), 250); });
    $('#chatbotImportForm').addEventListener('submit', runImport);
    // Berkas baru → pilihan sheet lama tidak berlaku; .xlsx langsung dipratinjau agar sheet dapat dipilih.
    $('#chatbotImportForm').elements.file.addEventListener('change', event => { sheetChoice = null; $('#chatbotPreviewBox').innerHTML = ''; if (isXlsx(event.target.files[0])) preview(); });
    $('#chatbotPreviewBox').addEventListener('change', event => { if (event.target.matches('[data-chatbot-sheet]')) preview(); });
    $('#chatbotPreview').onclick = preview;
    $('#chatbotSettingsForm').addEventListener('submit', saveSettings);
    $('#chatbotFolder').addEventListener('click', folderClick);
    $('#chatbotLogRefresh').onclick = () => loadLog().catch(error => notify(error.message));
    $('#chatbotLogFilter').onchange = () => loadLog().catch(error => notify(error.message));
  }

  const start = () => { if (!build()) return setTimeout(start, 80); applyAccess(); };
  window.addEventListener('cap-user-ready', () => { if (build()) applyAccess(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
