// Pasang modul: penyimpanan snapshot, hasil mulai ulang terakhir, dan keterangan tiap snapshot.
(() => {
  const API = '/api/module-installer/', T = text => window.CapLanguage?.t(text) ?? text;
  const gb = bytes => (Number(bytes || 0) / 1073741824).toLocaleString('id-ID', { maximumFractionDigits: 1 }) + ' GB';
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };

  function panel(dialog) {
    let section = dialog.querySelector('#snapshotStorageSection');
    if (section) return section;
    dialog.querySelector('#moduleSnapshotRows').closest('section').insertAdjacentHTML('beforebegin', `<section id="snapshotStorageSection" class="panel"><p class="eyebrow">PENYIMPANAN SNAPSHOT</p><h3>Salinan database sebelum pemasangan</h3>
      <p class="dialog-note" data-storage="restart" hidden></p><p class="dialog-note" data-storage="usage" data-no-translate></p><p class="dialog-note" data-storage="archive" data-no-translate></p>
      <form id="snapshotStorageForm"><label>Folder arsip di drive lain<input name="archive_dir" placeholder="E:\\CAP Analytics Backup" autocomplete="off"/></label><label>Jumlah snapshot lengkap di komputer ini<input name="keep" type="number" min="2" max="20" required/></label>
      <p class="dialog-note">Snapshot yang lebih lama dipindahkan ke folder arsip sesudah pemasangan berhasil. Bila folder kosong atau tidak terhubung, tidak ada yang dipindahkan atau dihapus.</p>
      <div class="dialog-actions"><button class="button secondary" type="submit">Simpan pengaturan</button></div></form></section>`);
    section = dialog.querySelector('#snapshotStorageSection');
    section.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      const form = event.target, button = form.querySelector('button'); button.disabled = true;
      try {
        const response = await fetch(API + 'storage', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archive_dir: form.elements.archive_dir.value, keep: Number(form.elements.keep.value) }) }), body = await response.json();
        if (!response.ok) throw new Error(body.error || 'Pengaturan belum tersimpan.');
        show(dialog, body, true); alert('Pengaturan snapshot disimpan.');
      } catch (error) { alert(error.message); } finally { button.disabled = false; }
    };
    return section;
  }
  function show(dialog, data, fill) {
    const section = panel(dialog), storage = data.storage, get = name => section.querySelector(`[data-storage="${name}"]`);
    text(get('usage'), `${T('Sisa ruang disk')}: ${gb(storage.free_bytes)} · ${T('Database')}: ${gb(storage.database_bytes)} · ${T('Snapshot lengkap')}: ${storage.with_database} (${gb(storage.snapshot_bytes)})`);
    const archive = storage.archive_status, state = !storage.archive_dir ? T('Folder arsip belum diatur; snapshot lama terus bertambah di komputer ini.') : !storage.archive_ready ? T('Folder arsip tidak terhubung.') : archive?.error ? archive.error : archive ? `${T('Arsip terakhir')}: ${new Date(archive.at).toLocaleString('id-ID')} · ${archive.moved} ${T('dipindahkan')}` : T('Folder arsip siap.');
    text(get('archive'), state);
    const last = data.last_restart, note = get('restart'); note.hidden = !last || last.result === 'sehat';
    if (!note.hidden) text(note, `${new Date(last.at).toLocaleString('id-ID')}: ${last.detail || last.result}`);
    if (fill) { const form = section.querySelector('form'); form.elements.archive_dir.value = storage.archive_dir; form.elements.keep.value = storage.keep; }
    const names = new Map(data.snapshot_details.map(item => [item.name, item]));
    for (const button of dialog.querySelectorAll('[data-module-restore]')) {
      const item = names.get(button.dataset.moduleRestore); if (!item || button.dataset.described) continue;
      button.dataset.described = '1';
      const small = document.createElement('small'); small.textContent = item.has_database ? 'Kode dan database' : 'Hanya kode; database ada di arsip';
      const label = button.previousElementSibling; label.setAttribute('data-no-translate', ''); label.after(small);
    }
  }
  async function refresh(fill) {
    const dialog = document.querySelector('#moduleInstallerDialog'); if (!dialog?.querySelector('#moduleSnapshotRows')) return;
    try { const response = await fetch(API + 'status'); if (response.ok) show(dialog, await response.json(), fill); } catch {}
  }
  // Baris snapshot digambar ulang oleh app.js setiap status dimuat, jadi keterangannya dipasang sesudahnya.
  document.addEventListener('click', event => {
    if (!event.target.closest('#moduleInstallerButton,#globalModuleInstallerButton')) return;
    let tries = 0; const timer = setInterval(() => { const ready = document.querySelector('#moduleInstallerDialog[open]'); if (ready || ++tries > 60) { clearInterval(timer); if (ready) refresh(true); } }, 100);
  }, true);
})();