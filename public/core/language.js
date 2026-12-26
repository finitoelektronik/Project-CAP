// Bahasa tampilan per akun: Bahasa Indonesia (asli) atau Mandarin (kamus di /core/lang-zh.js).
// Hanya teks inti yang diterjemahkan: login, header, menu, dashboard, judul & submenu modul, dan dialog akun/pengaturan.
// Isi halaman modul tidak disentuh (sebagian modul membaca teks tabelnya sendiri), kecuali area yang ditandai modul
// dengan atribut data-translate. Data di dalamnya (nama orang, catatan) ditandai data-no-translate.
// Modul dapat menambah kamus: window.CapLanguage.add({ 'Teks asli': '译文' }).
(() => {
  const STORAGE_KEY = 'cap-language', LANGUAGES = { id: 'Bahasa Indonesia', zh: '中文（简体）' };
  const SCOPE = ['.login-screen', '.app-topbar', '.sidebar', '#dashboardView', 'main>.view>header', 'main>.view nav', 'main>.view [class*="subnav"]',
    '#accountSettingsDialog', '#passwordDialog', '#userDialog', '#applicationBrandingDialog', '#moduleInstallerDialog', '#modulePasswordGate', '#toast', '[data-translate]'].join(',');
  // Nama akun, nama aplikasi, dan riwayat pemasangan adalah data, bukan tampilan.
  const SKIP = 'script,style,textarea,.brand,.topbar-brand,#currentUsername,#currentRole,.user-card-title strong,#moduleInstallationRows,[data-no-translate]';
  const ATTRIBUTES = ['placeholder', 'title', 'aria-label'];
  const words = new Map(), patterns = [], writes = new WeakMap();
  const valid = value => Object.hasOwn(LANGUAGES, value) ? value : 'id';
  let current = 'id', observer = null;
  try { current = valid(localStorage.getItem(STORAGE_KEY)); } catch {}

  function translate(text) {
    if (current === 'id') return text;
    const source = String(text ?? ''), clean = source.replace(/\s+/g, ' ').trim();
    if (!clean) return source;
    // Ikon di depan (⚙, ↑, +, ↳) dipertahankan.
    const [, icon, body] = clean.match(/^([^\p{L}\p{N}(]*)(.*)$/u);
    let result = words.get(clean) ?? (words.has(body) ? icon + words.get(body) : undefined);
    if (result === undefined) for (const [pattern, replace] of patterns) if (pattern.test(body)) { result = icon + body.replace(pattern, replace); break; }
    return result === undefined ? source : source.match(/^\s*/)[0] + result + source.match(/\s*$/)[0];
  }
  // Pengaman: bila kode lain terus menulis balik teks yang sama, berhenti menerjemahkan bagian itu.
  function allowed(node) {
    const now = Date.now(), entry = writes.get(node);
    if (!entry || now - entry.since > 2000) { writes.set(node, { since: now, count: 1 }); return true; }
    return ++entry.count <= 20;
  }
  function translateText(node) {
    const parent = node.parentElement;
    if (!parent || !parent.closest(SCOPE) || parent.closest(SKIP)) return;
    // <option> tanpa value memakai teksnya sebagai nilai yang dikirim.
    if (parent.tagName === 'OPTION' && !parent.hasAttribute('value')) return;
    const next = translate(node.nodeValue);
    if (next !== node.nodeValue && allowed(node)) node.nodeValue = next;
  }
  function translateAttributes(element) {
    if (!element.closest(SCOPE) || element.closest(SKIP)) return;
    for (const name of ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (!value) continue;
      const next = translate(value);
      if (next !== value && allowed(element)) element.setAttribute(name, next);
    }
  }
  function translateTree(root) {
    if (root.nodeType === Node.TEXT_NODE) return translateText(root);
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    translateAttributes(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) walker.currentNode.nodeType === Node.TEXT_NODE ? translateText(walker.currentNode) : translateAttributes(walker.currentNode);
  }
  function start() {
    document.documentElement.lang = current === 'zh' ? 'zh-CN' : 'id';
    if (current === 'id' || observer) return;
    observer = new MutationObserver(records => {
      for (const record of records) {
        if (record.type === 'childList') record.addedNodes.forEach(translateTree);
        else if (record.type === 'characterData') translateText(record.target);
        else translateAttributes(record.target);
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
    if (document.body) translateTree(document.body);
  }
  const nativeAlert = window.alert.bind(window), nativeConfirm = window.confirm.bind(window);
  window.alert = message => nativeAlert(translate(message));
  window.confirm = message => nativeConfirm(translate(message));

  window.CapLanguage = {
    languages: LANGUAGES,
    get current() { return current; },
    t: translate,
    add(entries, rules = []) {
      for (const [source, target] of Object.entries(entries || {})) words.set(source, target);
      patterns.push(...rules);
      if (observer && document.body) translateTree(document.body);
    },
    // Dipanggil setelah login. Kembali ke Bahasa Indonesia perlu memuat ulang karena teks asli sudah diganti.
    use(value) {
      const next = valid(value);
      try { localStorage.setItem(STORAGE_KEY, next); } catch {}
      if (next === current) return;
      if (next === 'id') { location.reload(); return; }
      current = next; start();
    },
  };
  start();
})();
