// WhatsApp Business — tab Kotak Masuk: membaca balasan chat yang masuk ke nomor bisnis
// (dikirim Meta ke webhook CAP). Kerangka tab & submenu disediakan public/whatsapp-external.js.
(() => {
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const notify = message => { const item = $('#toast'); if (!item) return alert(message); item.textContent = message; item.classList.add('visible'); setTimeout(() => item.classList.remove('visible'), 3500); };
  // Chat baru diketahui lewat long-poll /inbox/wait (±1 detik); refresh berkala hanya cadangan.
  const POLL_MS = 60000, WINDOW_MS = 24 * 60 * 60 * 1000;
  let ready = false, active = false, timer = null, badgeTimer = null, selectedPhone = '', state = { conversations: [], unread: 0, settings: {} }, thread = null;
  const mediaUrls = new Map();

  const request = async (path, method = 'GET', body) => {
    const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Permintaan kotak masuk gagal.');
    return data;
  };

  // Waktu dari server dalam UTC ("YYYY-MM-DD HH:MM:SS").
  const toDate = value => value ? new Date(String(value).replace(' ', 'T') + 'Z') : null;
  const pad = number => String(number).padStart(2, '0');
  const clock = date => `${pad(date.getHours())}.${pad(date.getMinutes())}`;
  const dayLabel = date => {
    const today = new Date(), yesterday = new Date(Date.now() - 86400000);
    if (date.toDateString() === today.toDateString()) return 'Hari ini';
    if (date.toDateString() === yesterday.toDateString()) return 'Kemarin';
    return date.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  };
  const shortTime = value => { const date = toDate(value); if (!date) return ''; return date.toDateString() === new Date().toDateString() ? clock(date) : date.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' }); };
  const phoneLabel = phone => { const text = String(phone || ''); return text.startsWith('62') ? `+62 ${text.slice(2).replace(/(\d{3})(\d{4})(\d+)/, '$1-$2-$3')}` : `+${text}`; };
  const displayName = item => item.contact_name || item.profile_name || phoneLabel(item.phone);
  const TYPE_LABEL = { image: '📷 Gambar', video: '🎬 Video', audio: '🎤 Pesan suara', document: '📄 Dokumen', sticker: 'Stiker', location: '📍 Lokasi', contacts: '👤 Kontak', button: 'Tombol', interactive: 'Pilihan', reaction: 'Reaksi', order: '🛒 Pesanan', system: 'Sistem', unsupported: 'Tidak didukung', unknown: 'Tidak dikenal' };
  const snippet = item => `${item.direction === 'out' ? 'Anda: ' : ''}${item.type === 'text' ? item.body : `${TYPE_LABEL[item.type] || item.type}${item.body ? `: ${item.body}` : ''}`}`;
  const windowInfo = lastAt => { const date = toDate(lastAt); if (!date) return null; const until = new Date(date.getTime() + WINDOW_MS); return until > new Date() ? until : null; };

  function setup() {
    if (ready) return true;
    const host = $('#whatsappInboxTab');
    if (!host) return false;
    ready = true;
    host.innerHTML = `
      <section class="panel wa-inbox-setup" id="waInboxSetup" hidden></section>
      <section class="panel wa-inbox">
        <aside class="wa-inbox-list">
          <div class="wa-inbox-list-head"><div><p class="eyebrow">KOTAK MASUK</p><h2>Balasan chat</h2></div><button type="button" class="button ghost" id="waInboxRefresh" title="Muat ulang">↻</button></div>
          <input type="search" id="waInboxSearch" placeholder="Cari nama, nomor, atau isi pesan"/>
          <div class="wa-inbox-conversations" id="waInboxConversations"></div>
        </aside>
        <div class="wa-inbox-thread" id="waInboxThread"><div class="wa-inbox-empty">Pilih percakapan untuk membaca balasan.</div></div>
      </section>`;
    $('#waInboxRefresh').onclick = () => refresh(true).catch(error => notify(error.message));
    let searchTimer = null;
    $('#waInboxSearch').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => refresh().catch(error => notify(error.message)), 250); });
    $('#waInboxConversations').addEventListener('click', event => { const item = event.target.closest('[data-wa-phone]'); if (item) openThread(item.dataset.waPhone).catch(error => notify(error.message)); });
    $('#waInboxThread').addEventListener('click', event => {
      if (event.target.closest('#waInboxBack')) { selectedPhone = ''; thread = null; renderThread(); renderList(); }
      const load = event.target.closest('[data-wa-media]');
      if (load) showMedia(load).catch(error => notify(error.message));
    });
    $('#waInboxSetup').addEventListener('submit', saveSettings);
    $('#waInboxSetup').addEventListener('click', event => {
      const copy = event.target.closest('[data-wa-copy]');
      if (copy) navigator.clipboard?.writeText(copy.dataset.waCopy).then(() => notify('Disalin.'), () => notify('Salin manual: ' + copy.dataset.waCopy));
      if (event.target.closest('[data-wa-relay-test]')) testRelay(event.target.closest('[data-wa-relay-test]'));
    });
    return true;
  }

  function renderBadge(unread) {
    const badge = $('#waInboxBadge');
    if (!badge) return;
    badge.hidden = !unread;
    badge.textContent = unread > 99 ? '99+' : String(unread || '');
  }

  function renderSetup() {
    const box = $('#waInboxSetup'), settings = state.settings || {}, master = window.capUser?.role === 'master';
    const relay = Boolean(settings.relay_active);
    const callback = relay && settings.relay_url ? settings.relay_url : `${location.origin}/api/whatsapp/webhook`;
    const last = toDate(settings.last_event_at), lastPull = toDate(settings.relay_last_pull_at);
    const relayStatus = !relay ? '' : settings.relay_last_error
      ? `<p class="dialog-note wa-warning">Relay gagal dihubungi: ${esc(settings.relay_last_error)}</p>`
      : `<p class="dialog-note">Relay aktif — CAP menarik pesan dari Worker setiap 15 detik.${lastPull ? ` Tarikan terakhir: <b>${esc(dayLabel(lastPull))} ${clock(lastPull)}</b>.` : ''}</p>`;
    const status = last ? `Notifikasi terakhir dari Meta: <b>${esc(dayLabel(last))} ${clock(last)}</b> — ${esc(settings.last_event_note || '')}` : 'Belum pernah menerima notifikasi dari Meta.';
    if (!master) {
      box.hidden = Boolean(last);
      box.innerHTML = `<p class="dialog-note">${last ? status : 'Webhook WhatsApp belum tersambung. Minta akun master mengatur webhook di tab Kotak Masuk agar balasan chat masuk ke CAP.'}</p>`;
      return;
    }
    box.hidden = false;
    box.innerHTML = `<details ${last ? '' : 'open'}><summary><span><b>Pengaturan webhook Meta</b> · ${last ? 'tersambung' : 'belum tersambung'}</span><span class="dialog-note">${status}</span></summary>
      ${settings.api_ready ? '' : '<p class="dialog-note wa-warning">Phone Number ID dan access token belum diatur di <b>Pesan Internal → Pengaturan</b>. Tanpa itu media (gambar, dokumen) tidak dapat dibuka.</p>'}
      <ol class="wa-inbox-steps">
        <li>Buka <b>Meta for Developers → aplikasi WhatsApp Anda → WhatsApp → Configuration → Webhook → Edit</b>.</li>
        <li>Callback URL: <code>${esc(callback)}</code> <button type="button" class="button ghost" data-wa-copy="${esc(callback)}">Salin</button><br><small>${relay ? 'Alamat Worker relay (Cloudflare). Meta mengirim ke Worker, CAP menarik pesannya.' : 'Meta hanya menerima alamat <b>HTTPS publik</b>. Bila CAP hanya dapat diakses dari LAN, pasang <b>Worker relay</b> (isi alamat & kunci relay di bawah) — panduan: <code>modules/whatsapp/worker/PANDUAN-RELAY.md</code>.'}</small></li>
        <li>Verify token: <code>${esc(settings.verify_token || '')}</code> <button type="button" class="button ghost" data-wa-copy="${esc(settings.verify_token || '')}">Salin</button>${relay ? ' (isi juga sebagai <code>VERIFY_TOKEN</code> di Worker)' : ''} lalu klik <b>Verify and save</b>.</li>
        <li>Pada daftar <b>Webhook fields</b>, klik <b>Subscribe</b> untuk <code>messages</code>.</li>
      </ol>
      <form id="waInboxSettingsForm" class="wa-inline-form">
        <label>Verify token<input name="verify_token" value="${esc(settings.verify_token || '')}" pattern="[A-Za-z0-9_.\\-]{8,120}" required/></label>
        <label>App Secret (disarankan)<input name="app_secret" type="password" autocomplete="off" placeholder="${settings.has_app_secret ? 'Tersimpan — isi untuk mengganti' : 'App settings → Basic → App secret'}"/></label>
        ${settings.has_app_secret ? '<label class="wa-inbox-check"><input type="checkbox" name="clear_app_secret"/> Hapus App Secret</label>' : ''}
        <label>Alamat Worker relay (opsional)<input name="relay_url" type="url" value="${esc(settings.relay_url || '')}" placeholder="https://cap-wa-relay.nama.workers.dev"/></label>
        <label>Kunci relay<input name="relay_key" type="password" autocomplete="off" placeholder="${settings.has_relay_key ? 'Tersimpan — isi untuk mengganti' : 'Sama dengan RELAY_KEY di Worker'}"/></label>
        ${relay ? '<label class="wa-inbox-check"><input type="checkbox" name="clear_relay"/> Matikan relay</label>' : ''}
        <button class="button" type="submit">Simpan</button>
        ${relay ? '<button class="button ghost" type="button" data-wa-relay-test>Tes relay</button>' : ''}
      </form>
      ${relayStatus}
      <p class="dialog-note">App Secret dipakai memeriksa tanda tangan <code>X-Hub-Signature-256</code> sehingga hanya notifikasi asli dari Meta yang diterima. Hanya chat untuk Phone Number ID <b>${esc(settings.phone_number_id || '—')}</b> yang disimpan.</p>
    </details>`;
  }

  async function saveSettings(event) {
    if (event.target.id !== 'waInboxSettingsForm') return;
    event.preventDefault();
    const form = event.target;
    try {
      apply(await request('/api/whatsapp/inbox/settings', 'PUT', {
        verify_token: form.elements.verify_token.value, app_secret: form.elements.app_secret.value, clear_app_secret: Boolean(form.elements.clear_app_secret?.checked),
        relay_url: form.elements.relay_url.value, relay_key: form.elements.relay_key.value, clear_relay: Boolean(form.elements.clear_relay?.checked),
      }));
      notify('Pengaturan webhook disimpan.');
    } catch (error) { notify(error.message); }
  }

  async function testRelay(button) {
    button.disabled = true;
    try {
      const data = await request('/api/whatsapp/inbox/relay-test', 'POST', {});
      apply(data);
      const t = data.relay_test || {};
      notify(`Relay tersambung. ${t.processed || 0} notifikasi ditarik.${t.verify_token_set ? '' : ' Peringatan: VERIFY_TOKEN belum diisi di Worker.'}`);
    } catch (error) { notify(error.message); } finally { button.disabled = false; }
  }

  function renderList() {
    const box = $('#waInboxConversations');
    $('#whatsappInboxTab .wa-inbox').classList.toggle('has-thread', Boolean(selectedPhone));
    if (!state.conversations.length) { box.innerHTML = `<p class="wa-inbox-empty">${$('#waInboxSearch').value.trim() ? 'Tidak ada percakapan yang cocok.' : 'Belum ada chat masuk.'}</p>`; return; }
    box.innerHTML = state.conversations.map(item => {
      const open = windowInfo(item.last_in_at);
      return `<button type="button" class="wa-inbox-item ${item.phone === selectedPhone ? 'active' : ''} ${item.unread ? 'unread' : ''}" data-wa-phone="${esc(item.phone)}">
        <span class="wa-inbox-avatar">${esc(displayName(item).replace(/[^A-Za-z0-9]/g, '').slice(0, 1).toUpperCase() || '#')}</span>
        <span class="wa-inbox-item-main"><span class="wa-inbox-item-top"><strong>${esc(displayName(item))}</strong><time>${esc(shortTime(item.last_at))}</time></span>
        <span class="wa-inbox-item-bottom"><span class="wa-inbox-snippet">${esc(snippet(item))}</span>${item.unread ? `<span class="wa-inbox-count">${item.unread}</span>` : ''}</span>
        <span class="wa-inbox-tags">${item.contact_source ? `<span class="tag">${esc(item.contact_source)}</span>` : ''}${open ? '<span class="tag wa-tag-open">24 jam aktif</span>' : ''}</span></span>
      </button>`;
    }).join('');
  }

  function bubbleContent(message) {
    const caption = message.body ? `<p>${esc(message.body).replace(/\n/g, '<br>')}</p>` : '';
    if (message.direction === 'out') return `${message.type === 'image' ? `<p class="wa-inbox-sent-media">📷 ${esc(message.media_filename || 'Gambar')}</p>` : ''}${caption}`;
    if (['image', 'sticker', 'video', 'audio', 'document'].includes(message.type) && message.media_id) {
      const label = message.type === 'document' ? `📄 ${esc(message.media_filename || 'Dokumen')}` : TYPE_LABEL[message.type];
      return `<div class="wa-inbox-media" data-wa-media="${esc(message.media_id)}" data-type="${esc(message.type)}" data-name="${esc(message.media_filename)}"><button type="button" class="button secondary">${label} — ${message.type === 'document' ? 'Unduh' : 'Tampilkan'}</button></div>${message.type === 'document' ? '' : caption}${message.type === 'document' ? caption : ''}`;
    }
    if (message.type === 'text') return caption || '<p><i>(kosong)</i></p>';
    if (message.type === 'reaction') return `<p class="wa-inbox-reaction">${esc(message.body)}</p><small>Reaksi pada pesan</small>`;
    return `<p><b>${esc(TYPE_LABEL[message.type] || message.type)}</b>${message.body ? `<br>${esc(message.body).replace(/\n/g, '<br>')}` : ''}</p>`;
  }

  // Kerangka percakapan (header, isi, kolom balas) dibangun sekali per nomor; polling hanya
  // mengganti isi agar draf balasan dan gambar yang dipilih tidak hilang.
  function renderThread() {
    const box = $('#waInboxThread');
    // Di layar sempit panel percakapan harus terlihat dulu agar posisi gulir terbaru dapat dihitung.
    $('#whatsappInboxTab .wa-inbox').classList.toggle('has-thread', Boolean(thread));
    if (!thread) { box.dataset.phone = ''; box.innerHTML = '<div class="wa-inbox-empty">Pilih percakapan untuk membaca balasan.</div>'; return; }
    if (box.dataset.phone !== thread.phone || !$('#waInboxView')) {
      box.dataset.phone = thread.phone;
      box.innerHTML = `<div class="wa-inbox-view" id="waInboxView"></div>
        <form class="wa-inbox-composer" id="waInboxReplyForm">
          <div class="wa-inbox-attach" id="waInboxAttach" hidden><img id="waInboxAttachPreview" alt=""/><span id="waInboxAttachName"></span><button type="button" class="button ghost" id="waInboxAttachClear" aria-label="Hapus gambar">×</button></div>
          <div class="wa-inbox-compose-row">
            <label class="button ghost wa-inbox-attach-button" title="Lampirkan gambar JPG/PNG (maks. 5 MB)">📎<input type="file" name="image_file" accept="image/jpeg,image/png" hidden/></label>
            <textarea name="message" rows="1" maxlength="4096" placeholder="Tulis balasan… (Ctrl+Enter untuk kirim)"></textarea>
            <button class="button" type="submit">Kirim</button>
          </div>
          <p class="dialog-note" id="waInboxComposeNote"></p>
        </form>`;
      wireComposer();
    }
    const open = windowInfo(thread.last_in_at), name = thread.contact_name || thread.profile_name || phoneLabel(thread.phone);
    let day = '';
    const items = thread.messages.map(message => {
      const date = toDate(message.sent_at), label = dayLabel(date), divider = label !== day ? `<div class="wa-inbox-day"><span>${esc(label)}</span></div>` : '';
      day = label;
      const out = message.direction === 'out';
      const title = out ? `Dikirim oleh ${message.sent_by || '—'}${message.error ? ` · GAGAL: ${message.error}` : ''}` : `Diterima CAP ${message.received_at} UTC${message.read_by ? ` · dibaca ${message.read_by}` : ''}`;
      return `${divider}<div class="wa-inbox-bubble ${out ? 'out' : ''} ${message.error ? 'failed' : ''}">${bubbleContent(message)}${message.error ? `<small class="wa-inbox-error">Gagal: ${esc(message.error)}</small>` : ''}<time title="${esc(title)}">${out ? `${esc(message.sent_by)} · ` : ''}${clock(date)}${out && !message.error ? ' ✓' : ''}</time></div>`;
    }).join('');
    $('#waInboxView').innerHTML = `<header class="wa-inbox-thread-head"><button type="button" class="button ghost" id="waInboxBack" aria-label="Kembali">‹</button><div><strong>${esc(name)}</strong><span>${esc(phoneLabel(thread.phone))}${thread.profile_name && thread.profile_name !== name ? ` · ~${esc(thread.profile_name)}` : ''}${thread.contact_source ? ` · ${esc(thread.contact_source)}` : ''}</span></div></header>
      <div class="wa-inbox-window ${open ? 'open' : ''}">${open ? `Jendela 24 jam aktif sampai <b>${esc(dayLabel(open))} ${clock(open)}</b> — balasan teks/gambar dapat dikirim.` : 'Di luar jendela 24 jam — balasan bebas akan ditolak Meta. Gunakan template dari Pesan External.'}</div>
      <div class="wa-inbox-messages" id="waInboxMessages">${items || '<p class="wa-inbox-empty">Belum ada pesan.</p>'}</div>`;
    const form = $('#waInboxReplyForm');
    form.querySelectorAll('textarea,button[type=submit],input').forEach(input => { if (!form.dataset.sending) input.disabled = !open; });
    $('#waInboxComposeNote').textContent = open ? '' : 'Kolom balas nonaktif karena kontak belum mengirim chat dalam 24 jam terakhir.';
    const list = $('#waInboxMessages');
    list.scrollTop = list.scrollHeight;
    // Gambar & stiker langsung dimuat; video/audio/dokumen saat diklik.
    list.querySelectorAll('[data-wa-media][data-type="image"],[data-wa-media][data-type="sticker"]').forEach(node => showMedia(node).catch(() => {}));
  }

  function wireComposer() {
    const form = $('#waInboxReplyForm'), text = form.elements.message, fileInput = form.elements.image_file;
    const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(text.scrollHeight, 140)}px`; };
    const clearFile = () => { fileInput.value = ''; const preview = $('#waInboxAttachPreview'); if (preview.src) URL.revokeObjectURL(preview.src); preview.removeAttribute('src'); $('#waInboxAttach').hidden = true; };
    text.addEventListener('input', grow);
    text.addEventListener('keydown', event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); form.requestSubmit(); } });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files[0];
      if (!file) return clearFile();
      $('#waInboxAttachPreview').src = URL.createObjectURL(file);
      $('#waInboxAttachName').textContent = file.name;
      $('#waInboxAttach').hidden = false;
    });
    $('#waInboxAttachClear').onclick = clearFile;
    form.onsubmit = async event => {
      event.preventDefault();
      const message = text.value.trim(), file = fileInput.files[0], phone = thread?.phone;
      if (!phone) return;
      if (!message && !file) return notify('Tulis balasan atau lampirkan gambar.');
      if (file && message.length > 1024) return notify('Keterangan gambar maksimal 1.024 karakter.');
      const button = form.querySelector('[type=submit]');
      form.dataset.sending = '1'; button.disabled = true; button.textContent = 'Mengirim…';
      try {
        const body = { phone, message };
        if (file) {
          if (typeof window.capWhatsappImage !== 'function') throw new Error('Pembaca gambar WhatsApp belum dimuat.');
          body.image = await window.capWhatsappImage(file);
        }
        const result = await request('/api/whatsapp/inbox/reply', 'POST', body);
        text.value = ''; grow(); clearFile();
        thread = result.thread;
        window.dispatchEvent(new CustomEvent('cap:whatsapp-sent'));
      } catch (error) {
        notify(error.message);
        // Balasan gagal tetap tercatat di percakapan dengan tanda gagal.
        try { thread = await request(`/api/whatsapp/inbox/messages?phone=${encodeURIComponent(phone)}`); } catch {}
      } finally {
        delete form.dataset.sending; button.textContent = 'Kirim';
        if (thread?.phone === phone) renderThread();
        refresh().catch(() => {});
        text.focus();
      }
    };
  }

  async function mediaBlobUrl(id) {
    if (mediaUrls.has(id)) return mediaUrls.get(id);
    const response = await fetch(`/api/whatsapp/inbox/media/${encodeURIComponent(id)}`);
    if (!response.ok) { const data = await response.json().catch(() => ({})); throw new Error(data.error || 'Media tidak dapat dibuka.'); }
    const url = URL.createObjectURL(await response.blob());
    mediaUrls.set(id, url);
    return url;
  }

  async function showMedia(node) {
    const id = node.dataset.waMedia, type = node.dataset.type, button = node.querySelector('button');
    if (button) { button.disabled = true; button.textContent = 'Memuat…'; }
    try {
      const url = await mediaBlobUrl(id);
      if (type === 'document') {
        const link = document.createElement('a');
        link.href = url; link.download = node.dataset.name || 'dokumen'; link.click();
        if (button) { button.disabled = false; button.textContent = `📄 ${node.dataset.name || 'Dokumen'} — Unduh lagi`; }
        return;
      }
      node.innerHTML = type === 'video' ? `<video controls src="${url}"></video>` : type === 'audio' ? `<audio controls src="${url}"></audio>` : `<a href="${url}" target="_blank" rel="noopener"><img src="${url}" alt="" class="${type === 'sticker' ? 'sticker' : ''}"/></a>`;
    } catch (error) {
      if (button) { button.disabled = false; button.textContent = 'Gagal dimuat — coba lagi'; button.title = error.message; }
      throw error;
    }
  }

  function apply(data) {
    state = data;
    renderBadge(data.unread);
    renderSetup();
    renderList();
  }

  async function refresh(withThread = false) {
    apply(await request(`/api/whatsapp/inbox?q=${encodeURIComponent($('#waInboxSearch')?.value.trim() || '')}`));
    if (selectedPhone && (withThread || state.conversations.some(item => item.phone === selectedPhone && item.unread))) await openThread(selectedPhone, true);
  }

  // keepScroll: saat polling, percakapan hanya digambar ulang bila ada pesan baru.
  async function openThread(phone, keepScroll = false) {
    selectedPhone = phone;
    const data = await request(`/api/whatsapp/inbox/messages?phone=${encodeURIComponent(phone)}`);
    const changed = !thread || thread.phone !== data.phone || thread.messages.length !== data.messages.length;
    thread = data;
    if (changed || !keepScroll) renderThread();
    if (state.conversations.some(item => item.phone === phone && item.unread)) apply(await request('/api/whatsapp/inbox/read', 'POST', { phone }));
    else renderList();
  }

  function stop() { clearInterval(timer); timer = null; }
  function start() {
    stop();
    timer = setInterval(() => {
      if (!active || document.hidden || $('#whatsappView')?.hidden) return;
      refresh().catch(() => {});
    }, POLL_MS);
  }

  // Lencana jumlah belum dibaca tetap diperbarui selama halaman WhatsApp terbuka.
  async function refreshBadge() {
    if (active || $('#whatsappView')?.hidden || !$('#waInboxBadge')) return;
    try { const data = await request('/api/whatsapp/inbox'); state = data; renderBadge(data.unread); } catch {}
  }

  // Long-poll: server menahan /inbox/wait sampai ada chat baru/balasan/dibaca, lalu kita refresh.
  // Hanya berjalan selama halaman WhatsApp terlihat, sehingga tidak membebani server saat tab disembunyikan.
  let waitVersion = '', waiting = false;
  const watching = () => !document.hidden && $('#whatsappView') && !$('#whatsappView').hidden;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function waitLoop() {
    if (waiting) return;
    waiting = true;
    try {
      while (watching()) {
        try {
          const data = await request(`/api/whatsapp/inbox/wait?v=${encodeURIComponent(waitVersion)}`);
          const changed = waitVersion !== '' && String(data.version) !== waitVersion;
          waitVersion = String(data.version);
          if (changed && watching()) { if (active) await refresh(); else await refreshBadge(); }
        } catch { await pause(5000); }
      }
    } finally { waiting = false; }
  }
  document.addEventListener('visibilitychange', () => {
    if (!watching()) return;
    if (active) refresh().catch(() => {}); else refreshBadge();
    waitLoop();
  });

  window.addEventListener('cap:whatsapp-tab', event => {
    active = event.detail?.tab === 'inbox';
    if (!badgeTimer) badgeTimer = setInterval(refreshBadge, 60000);
    waitLoop();
    if (!active) { stop(); refreshBadge(); return; }
    if (!setup()) return;
    refresh(true).catch(error => notify(error.message));
    start();
  });
})();
