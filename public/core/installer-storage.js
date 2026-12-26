// Jendela Pasang modul: tab, penyimpanan snapshot, daftar ringkas, dan status sesudah pemasangan.
// Isi dasar jendela dibuat app.js; bagian lain (password modul, cadangan, Developer Kit) ditempatkan ke tab lewat TABS.
(() => {
  const API = '/api/module-installer/', T = text => window.CapLanguage?.t(text) ?? text, LIMIT = 5;
  const TABS = [
    ['install', 'Pasang', ['#moduleInstallForm']],
    ['modules', 'Modul', ['#applicationModulesSection', '#modulePasswordSection']],
    ['snapshots', 'Snapshot', ['#snapshotStorageSection', '#moduleSnapshotRows']],
    ['backup', 'Cadangan', ['#databaseBackupSection']],
    ['history', 'Riwayat', ['#moduleInstallationRows', '#moduleIntegrityPanel']],
    ['tools', 'Alat', ['#developerKitSection', '#downloadDiagnosticButton']],
  ];
  const esc = value => String(value ?? '').replace(/[&<>'"]/g, char => `&#${char.charCodeAt(0)};`);
  const gb = bytes => (Number(bytes || 0) / 1073741824).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' GB';
  const when = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  const getDialog = () => document.querySelector('#moduleInstallerDialog');
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const status = async () => { const response = await fetch(API + 'status', { cache: 'no-store' }), data = await response.json(); if (!response.ok) throw new Error(data.error || 'Status pemasang tidak dapat dimuat.'); return data; };
  const titles = new Map([['cap_core_update', 'Inti CAP'], ['database_restore', 'Pemulihan database']]);
  const title = id => T(titles.get(id) || id);

  document.head.insertAdjacentHTML('beforeend', `<style>
    #moduleInstallerDialog{width:min(860px,calc(100% - 24px));max-width:none;max-height:none;height:min(700px,calc(100dvh - 24px));overflow:hidden}
    #moduleInstallerDialog[open]{display:flex;flex-direction:column}
    #moduleInstallerDialog>.dialog-heading{align-items:center;margin:0;padding:18px 22px 10px}
    #moduleInstallerDialog>.dialog-heading h2{margin:0;font-size:20px}
    .installer-tabs{display:flex;gap:4px;padding:0 18px;border-bottom:1px solid var(--line);overflow-x:auto;flex:none}
    .installer-tabs button{border:0;border-bottom:3px solid transparent;background:none;padding:10px 12px;font:inherit;font-weight:650;color:#526077;cursor:pointer;white-space:nowrap}
    .installer-tabs button[aria-selected=true]{color:var(--blue);border-bottom-color:var(--blue)}
    .installer-tabs button:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}
    .installer-body{flex:1;min-height:0;overflow-y:auto;padding:18px 22px}
    .installer-page{display:grid;gap:14px}.installer-page[hidden]{display:none}
    #moduleInstallerDialog .installer-page>form,#moduleInstallerDialog .installer-page>.panel{margin:0;padding:16px 18px;border:1px solid var(--line);border-radius:13px;min-width:0}
    #moduleInstallerDialog .installer-page h3{margin:0 0 6px}#moduleInstallerDialog .installer-page .eyebrow{display:none}
    #moduleInstallerDialog .installer-page .dialog-actions{margin:12px 0 0;position:static;border:0;padding:0;background:none}
    #moduleIntegrityPanel{order:2}.installer-rows .status-ok{color:#0b6b4f}.installer-rows .status-error{color:#b42318;font-weight:650}
    #snapshotStorageForm{display:grid;grid-template-columns:minmax(0,1fr) 190px auto;gap:10px;align-items:end;padding:0;margin-top:10px}
    #snapshotStorageForm .dialog-note{grid-column:1/-1}#snapshotStorageForm label{margin:0}
    #applicationModuleRows{gap:0 22px}#applicationModuleRows .button,.installer-rows .button{padding:6px 11px;font-size:12px;flex:none}
    #applicationModuleRows .button.danger{background:transparent;color:#526077;border:1px solid var(--line)}
    #applicationModuleRows .summary-row{gap:12px}#applicationModuleRows .summary-row>span{min-width:0}
    #applicationModuleRows small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .installer-rows{display:block!important}.installer-rows .summary-row{padding:9px 0;gap:12px}.installer-rows .summary-row>span{min-width:0;overflow-wrap:anywhere}
    .installer-more{width:100%;margin-top:8px}.installer-notice{padding:10px 13px;border-radius:9px;background:#fff6e5;color:#7a4b00;font-size:13px}.installer-notice.ok{background:#e9f9f3;color:#0b6b4f}
    @media(max-width:640px){.installer-body{padding:14px}.installer-tabs{padding:0 8px}#snapshotStorageForm{grid-template-columns:1fr}}
  </style>`);

  // ---- Tab -----------------------------------------------------------------------------------------------------------
  function selectTab(dialog, id) {
    for (const button of dialog.querySelectorAll('[data-installer-tab]')) button.setAttribute('aria-selected', String(button.dataset.installerTab === id));
    for (const page of dialog.querySelectorAll('.installer-page')) page.hidden = page.dataset.page !== id;
    dialog.querySelector('.installer-body').scrollTop = 0;
  }
  function arrange() {
    const dialog = getDialog(); if (!dialog) return;
    if (!dialog.querySelector('.installer-tabs')) {
      const heading = dialog.querySelector('.dialog-heading');
      dialog.prepend(heading);
      heading.insertAdjacentHTML('afterend', `<div class="installer-tabs" role="tablist">${TABS.map(([id, label]) => `<button type="button" role="tab" data-installer-tab="${id}">${label}</button>`).join('')}</div><div class="installer-body">${TABS.map(([id]) => `<div class="installer-page" role="tabpanel" data-page="${id}"></div>`).join('')}</div>`);
      dialog.querySelector('.installer-tabs').addEventListener('click', event => { const button = event.target.closest('[data-installer-tab]'); if (button) selectTab(dialog, button.dataset.installerTab); });
      dialog.querySelector('[data-page="install"]').insertAdjacentHTML('afterbegin', '<p class="installer-notice" data-installer-notice role="status" data-no-translate hidden></p>');
      storagePanel(dialog); integrityPanel(dialog); selectTab(dialog, 'install');
    }
    for (const [id, , selectors] of TABS) for (const selector of selectors) {
      const found = dialog.querySelector(selector), block = found?.matches('form,section') ? found : found?.closest('section'), page = dialog.querySelector(`[data-page="${id}"]`);
      if (block && block.parentElement !== page) page.append(block);
      if (selector === '#moduleInstallationRows' && block && !block.querySelector('h3')) found.insertAdjacentHTML('beforebegin', '<h3>Riwayat pemasangan</h3>');
    }
  }
  new MutationObserver(arrange).observe(document.documentElement, { childList: true, subtree: true });

  // ---- Isi tab -------------------------------------------------------------------------------------------------------
  function integrityPanel(dialog) {
    dialog.querySelector('[data-page="history"]').insertAdjacentHTML('beforeend', '<section class="panel" id="moduleIntegrityPanel"><h3>Verifikasi berkas terpasang</h3><p class="dialog-note">Pemeriksaan hanya membaca kecocokan file dengan manifest paket.</p><div id="moduleIntegrityRows" class="installer-rows" data-no-translate></div></section>');
  }
  function storagePanel(dialog) {
    dialog.querySelector('[data-page="snapshots"]').insertAdjacentHTML('beforeend', `<section id="snapshotStorageSection" class="panel"><h3>Penyimpanan snapshot</h3>
      <p class="dialog-note" data-storage="usage" data-no-translate></p><p class="dialog-note" data-storage="archive" data-no-translate></p>
      <form id="snapshotStorageForm"><label>Folder arsip di drive lain<input name="archive_dir" placeholder="Contoh: E:\\CAP Analytics Backup" autocomplete="off"/></label><label>Jumlah di komputer ini<input name="keep" type="number" min="2" max="20" required/></label><button class="button" type="submit">Simpan pengaturan</button>
      <p class="dialog-note">Snapshot yang lebih lama dipindahkan ke folder arsip. Bila folder kosong atau tidak terhubung, tidak ada yang dipindahkan atau dihapus.</p></form></section>`);
    dialog.querySelector('#snapshotStorageForm').onsubmit = async event => {
      event.preventDefault();
      const form = event.target, button = form.querySelector('button'); button.disabled = true;
      try {
        const response = await fetch(API + 'storage', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archive_dir: form.elements.archive_dir.value, keep: Number(form.elements.keep.value) }) }), body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Pengaturan belum tersimpan.');
        showStorage(dialog, body); alert(form.elements.archive_dir.value ? 'Pengaturan snapshot disimpan. Snapshot lama sedang dipindahkan.' : 'Pengaturan snapshot disimpan.');
      } catch (error) { alert(error.message); } finally { button.disabled = false; }
    };
  }
  function showStorage(dialog, data) {
    const storage = data.storage, get = name => dialog.querySelector(`[data-storage="${name}"]`), archive = storage.archive_status, form = dialog.querySelector('#snapshotStorageForm');
    text(get('usage'), `${T('Sisa ruang disk')}: ${gb(storage.free_bytes)} · ${T('Database')}: ${gb(storage.database_bytes)} · ${T('Snapshot lengkap')}: ${storage.with_database} (${gb(storage.snapshot_bytes)})`);
    text(get('archive'), !storage.archive_dir ? T('Folder arsip belum diatur; snapshot lama terus bertambah di komputer ini.') : !storage.archive_ready ? T('Folder arsip tidak terhubung.') : archive?.error ? archive.error : archive ? `${T('Arsip terakhir')}: ${when(archive.at)} · ${archive.moved} ${T('dipindahkan')}` : T('Folder arsip siap.'));
    if (!form.contains(document.activeElement)) { form.elements.archive_dir.value = storage.archive_dir; form.elements.keep.value = storage.keep; }
  }
  // Hanya beberapa baris terbaru yang ditampilkan; sisanya dibuka dengan tombol.
  function fill(host, rows, empty) {
    host.classList.remove('uploads-list'); host.classList.add('installer-rows'); host.setAttribute('data-no-translate', '');
    const open = host.dataset.open === '1', shown = open ? rows : rows.slice(0, LIMIT);
    host.innerHTML = rows.length ? shown.join('') + (rows.length > LIMIT ? `<button type="button" class="button ghost installer-more">${open ? T('Tampilkan lebih sedikit') : `${T('Tampilkan semua')} (${rows.length})`}</button>` : '') : `<p class="empty-list">${T(empty)}</p>`;
    const more = host.querySelector('.installer-more');
    if (more) more.onclick = () => { host.dataset.open = open ? '' : '1'; fill(host, rows, empty); };
  }
  function snapshotRow(item) {
    const match = item.name.match(/^(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)-\d+Z-(.+)$/), rest = match?.[5] || '', parts = rest.match(/^(.+?)-(\d+(?:\.\d+)*.*)$/);
    const label = !match ? item.name : rest === 'sebelum-pemulihan' ? T('Database sebelum pemulihan') : `${T('Sebelum')} ${title(parts?.[1] || rest)}${parts && parts[1] !== 'database_restore' ? ` ${parts[2]}` : ''}`;
    const date = match ? `${when(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`)} · ` : '';
    return `<div class="summary-row"><span title="${esc(item.name)}"><strong>${esc(label)}</strong><small>${date}${T(item.has_database ? 'Kode dan database' : 'Hanya kode; database ada di arsip')}</small></span><button class="button ghost" type="button" data-module-restore="${esc(item.name)}">${T('Pulihkan')}</button></div>`;
  }
  const STATES = { installed: 'Terpasang', failed: 'Gagal', rolled_back: 'Dikembalikan', uninstalled: 'Dihapus', removed: 'Dihapus' };
  function historyRow(item) {
    const note = item.status === 'installed' ? '' : item.message;
    return `<div class="summary-row"><span><strong>${esc(title(item.module_id))} ${esc(item.version)}</strong><small>${esc(T(STATES[item.status] || item.status))} · ${when(`${String(item.created_at).replace(' ', 'T')}Z`)}</small>${note ? `<small>${esc(T(note))}</small>` : ''}</span></div>`;
  }
  function integrityRow(item) {
    const files = (item.missing || []).concat(item.different || []);
    return `<div class="summary-row"><span><strong>${esc(title(item.module_id))} ${esc(item.version)}</strong><small>${item.ok ? `${item.expected_files || 0} ${T('berkas diperiksa')}` : `${T('Kurang')}: ${files.map(esc).join(', ')}`}</small></span><span class="${item.ok ? 'status-ok' : 'status-error'}">${T(item.ok ? 'Lengkap' : 'Periksa')}</span></div>`;
  }
  function notice(dialog, message, ok = false) { const box = dialog.querySelector('[data-installer-notice]'); box.hidden = !message; box.classList.toggle('ok', ok); text(box, message); }
  function show(dialog, data) {
    showStorage(dialog, data);
    fill(dialog.querySelector('#moduleSnapshotRows'), data.snapshot_details.map(snapshotRow), 'Belum ada snapshot.');
    fill(dialog.querySelector('#moduleInstallationRows'), data.installations.map(historyRow), 'Belum ada riwayat instalasi.');
    fill(dialog.querySelector('#moduleIntegrityRows'), [...(data.integrity || [])].sort((a, b) => Number(a.ok) - Number(b.ok)).map(integrityRow), 'Belum ada modul aktif untuk diperiksa.');
    if (!waiting) {
      const last = data.last_restart, bad = last && last.result !== 'sehat';
      notice(dialog, data.busy ? T('CAP sedang dimulai ulang. Tunggu sampai sehat sebelum memasang paket berikutnya.') : bad ? `${when(last.at)}: ${last.detail || last.result}` : '');
    }
  }

  // ---- Status sesudah memasang ---------------------------------------------------------------------------------------
  let waiting = false;
  async function waitReady() {
    const dialog = getDialog(); if (!dialog || waiting) return;
    waiting = true;
    const button = dialog.querySelector('#moduleInstallForm [type="submit"]'), begun = Date.now(); button.disabled = true;
    text(dialog.querySelector('#moduleInstallerStatus'), '');
    try {
      for (;;) {
        notice(dialog, `${T('CAP sedang dimulai ulang. Tunggu sampai sehat sebelum memasang paket berikutnya.')} (${Math.round((Date.now() - begun) / 1000)} ${T('detik')})`);
        await new Promise(done => setTimeout(done, 2000));
        let data = null; try { data = await status(); } catch {}
        if (data && !data.busy && Date.now() - begun > 5000) {
          show(dialog, data);
          const latest = data.installations[0], good = data.last_restart?.result === 'sehat' && latest?.status === 'installed';
          notice(dialog, good ? `${title(latest.module_id)} ${latest.version} ${T('terpasang dan CAP sehat. Paket berikutnya boleh dipasang.')}` : data.last_restart?.detail || T('CAP sudah menyala. Periksa hasilnya di tab Riwayat.'), good);
          return;
        }
        if (Date.now() - begun > 300000) { notice(dialog, T('CAP belum menyala kembali setelah 5 menit. Periksa komputer server.')); return; }
      }
    } finally { waiting = false; button.disabled = false; }
  }
  document.addEventListener('submit', event => { if (event.target.id === 'moduleInstallForm') event.target.querySelector('[type="submit"]').disabled = true; }, true);
  document.addEventListener('cap-install-result', event => {
    const { body, error } = event.detail, dialog = getDialog();
    dialog.querySelector('#moduleInstallForm [type="submit"]').disabled = false;
    // Sambungan dapat putus walaupun paket terpasang, karena server dimulai ulang sebelum sempat menjawab.
    if (body?.restarting || error instanceof TypeError) waitReady();
    else status().then(data => show(dialog, data)).catch(() => {});
  });
  document.addEventListener('cap-installer-status', async event => {
    const dialog = getDialog(); arrange();
    if (titles.size < 3) try { const response = await fetch(API + 'application-modules'); for (const item of (await response.json()).modules || []) titles.set(item.module_key, item.title); } catch {}
    show(dialog, event.detail);
  });
})();
