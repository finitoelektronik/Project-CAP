/* Password masuk modul (inti). Server yang menentukan akses; berkas ini hanya menampilkan formnya.
   Dimuat sebelum app.js agar semua fetch aplikasi dan modul melewati pemeriksaan status 423. */
(() => {
  const API = '/api/core/module-password';
  const baseFetch = window.fetch.bind(window);
  let modules = [], canManage = false, ready = false, recent = { id: '', at: 0 };
  const token = () => localStorage.getItem('cap-auth-token') || '';
  const request = async (path, method = 'GET', body) => {
    const response = await baseFetch(API + path, { method, cache: 'no-store', headers: { 'X-Cap-Token': token(), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Permintaan belum berhasil.');
    return data;
  };
  const load = async () => { const data = await request(''); modules = data.modules || []; canManage = Boolean(data.can_manage); ready = true; };

  // Modul dianggap sedang dibuka bila alamat (#finito) atau menu yang baru diklik menunjuk ke modul itu.
  const hashMatches = item => { const hash = decodeURIComponent(location.hash.slice(1)).split(/[/?&]/)[0].toLowerCase(); return hash.length >= 4 && (item.id.startsWith(hash) || hash.startsWith(item.id)); };
  const isOpen = item => hashMatches(item) || (recent.id === item.id && Date.now() - recent.at < 8000);
  const check = () => { if (!ready || document.querySelector('#modulePasswordGate')) return; const item = modules.find(entry => entry.enabled && !entry.unlocked && isOpen(entry)); if (item) showGate(item); };

  function showGate(item) {
    const gate = document.createElement('dialog');
    gate.id = 'modulePasswordGate';
    gate.innerHTML = '<form><p class="eyebrow">MODUL TERKUNCI</p><h2></h2><p class="dialog-note">Masukkan password modul untuk melanjutkan.</p><label>Password modul<input name="password" type="password" autocomplete="off" required autofocus/></label><p class="module-password-error" role="alert" hidden></p><div class="dialog-actions"><button type="button" class="button ghost">Kembali ke Dashboard</button><button type="submit" class="button">Buka modul</button></div></form>';
    gate.querySelector('h2').textContent = item.title;
    const form = gate.querySelector('form'), error = gate.querySelector('.module-password-error'), submit = form.querySelector('[type=submit]');
    const leave = () => { history.replaceState(null, '', location.pathname + location.search); location.reload(); };
    gate.addEventListener('cancel', event => { event.preventDefault(); leave(); });
    form.querySelector('[type=button]').onclick = leave;
    form.onsubmit = async event => {
      event.preventDefault(); error.hidden = true; submit.disabled = true;
      // Muat ulang agar modul mengambil datanya kembali; alamat (#...) tetap dipertahankan.
      try { await request(`/${item.id}/unlock`, 'POST', { password: form.elements.password.value }); location.reload(); }
      catch (problem) { error.textContent = problem.message; error.hidden = false; submit.disabled = false; form.elements.password.select(); }
    };
    document.body.append(gate);
    gate.showModal();
  }

  window.fetch = async (...args) => {
    const response = await baseFetch(...args);
    if (response.status === 423) response.clone().json().then(data => {
      if (data?.code !== 'module_password_required') return;
      const item = modules.find(entry => entry.id === data.module);
      if (item) { item.enabled = true; item.unlocked = false; check(); }
    }).catch(() => {});
    return response;
  };

  // Kartu/menu dapat tampil dalam bahasa lain, jadi judul terjemahannya ikut dicocokkan.
  const titles = entry => [entry.title, window.CapLanguage?.t(entry.title) || entry.title].map(title => title.toLowerCase());
  document.addEventListener('click', event => {
    const control = event.target.closest?.('button,a,[data-module],[data-submodule],[role=button]');
    if (!control || control.closest('dialog')) return;
    const text = control.textContent.trim().toLowerCase(), key = control.dataset.submodule || control.dataset.module || '';
    const item = modules.find(entry => key === entry.permission || key.startsWith(`${entry.permission}_`) || (text.length < 200 && titles(entry).some(title => text.includes(title))));
    recent = { id: item?.id || '', at: Date.now() };
    if (item) check();
  }, true);
  window.addEventListener('hashchange', check);
  for (const name of ['pushState', 'replaceState']) { const original = history[name]; history[name] = function (...args) { const result = original.apply(this, args); check(); return result; }; }
  window.addEventListener('cap-user-ready', () => { if (token()) load().then(check).catch(() => {}); });

  // Pengaturan khusus master di dialog "Pasang modul".
  const ensureSettings = () => {
    const dialog = document.querySelector('#moduleInstallerDialog');
    if (!canManage || !modules.length || !dialog || dialog.querySelector('#modulePasswordSection')) return;
    const first = dialog.querySelector('section');
    if (!first) return;
    const section = document.createElement('section');
    section.id = 'modulePasswordSection'; section.className = 'panel';
    section.innerHTML = '<p class="eyebrow">PASSWORD MODUL</p><h3>Password masuk modul</h3><p class="dialog-note">Diminta kepada semua akun, termasuk master, setelah login. Hanya akun master yang dapat menggantinya. Setelah diganti, semua pengguna harus memasukkan password baru.</p>';
    for (const item of modules) {
      const row = document.createElement('div');
      row.innerHTML = '<p><strong></strong> · <span></span></p><div class="form-grid"><label>Password baru<input type="password" autocomplete="new-password" minlength="6"/></label><label>Ulangi password baru<input type="password" autocomplete="new-password" minlength="6"/></label></div><div class="dialog-actions"><button type="button" class="button">Simpan password</button></div>';
      row.querySelector('strong').textContent = item.title;
      const status = row.querySelector('span'), [password, repeat] = row.querySelectorAll('input'), button = row.querySelector('button');
      status.textContent = item.enabled ? 'Password aktif' : 'Belum ada password, modul terbuka';
      const save = async () => {
        if (password.value.length < 6) return alert('Password modul minimal 6 karakter.');
        if (password.value !== repeat.value) return alert('Kedua password tidak sama.');
        button.disabled = true;
        try { await request(`/${item.id}`, 'PUT', { password: password.value }); password.value = repeat.value = ''; await load(); status.textContent = 'Password aktif'; alert(`Password ${item.title} tersimpan. Semua pengguna perlu memasukkannya untuk membuka modul.`); }
        catch (problem) { alert(problem.message); } finally { button.disabled = false; }
      };
      button.onclick = save;
      row.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); save(); } });
      section.append(row);
    }
    first.before(section);
  };
  new MutationObserver(ensureSettings).observe(document.documentElement, { childList: true, subtree: true });
  document.head.insertAdjacentHTML('beforeend', '<style>#modulePasswordGate{width:min(420px,calc(100vw - 32px))}#modulePasswordGate::backdrop{background:#0b1a33;opacity:.97}.module-password-error{color:#b42318;font-weight:600}</style>');
})();
