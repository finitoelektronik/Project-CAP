// WeCom WeDrive Excel: kamus Mandarin (Aksara Sederhana) untuk window.CapLanguage milik inti.
// Kunci = teks Indonesia persis seperti di public/app.js (bagian WeCom) dan pesan dari server modul.
(() => {
  const language = window.CapLanguage;
  if (!language) return;
  language.add({
    // Halaman
    'KONEKSI MODUL': '模块连接', 'Pengaturan WeCom perusahaan': '公司企业微信设置',
    'Akun master menetapkan satu akun layanan, folder WeDrive, dan penerima notifikasi default. Secret hanya disimpan di server CAP.': '由主账号设定一个服务账号、微盘文件夹和默认通知接收人。Secret 仅保存在 CAP 服务器上。',
    'Atur koneksi WeCom': '设置企业微信连接', 'WeCom terhubung · ubah koneksi': '企业微信已连接 · 修改连接',
    'DOKUMEN EXCEL': 'EXCEL 文档', 'Workbook WeDrive': '微盘工作簿',
    'Setelah koneksi disimpan, pilih workbook untuk dibaca, diubah, dan dipantau pembaruannya.': '保存连接后，请选择要读取、修改并跟踪更新的工作簿。',
    'PESAN MASSAL': '群发消息', 'Kirim pesan ke kontak WeCom': '向企业微信联系人发送消息',
    'Kontak dimuat dari direktori perusahaan WeCom. Pilih penerima sebelum mengirim.': '联系人从企业微信通讯录加载。发送前请选择接收人。',
    'Muat kontak perusahaan': '加载公司联系人', 'Pilih semua': '全选', 'Belum ada kontak dimuat.': '尚未加载联系人。',
    Pesan: '消息', 'Tulis pesan yang akan dikirim.': '请输入要发送的消息。', 'Kirim ke kontak terpilih': '发送给所选联系人',
    'Memuat kontak WeCom…': '正在加载企业微信联系人…', 'Kontak tidak dapat dimuat.': '无法加载联系人。', 'Tidak ada kontak yang dapat diakses aplikasi ini.': '此应用没有可访问的联系人。',
    'Pilih minimal satu kontak.': '请至少选择一位联系人。', 'Pesan gagal dikirim.': '消息发送失败。',

    // Dialog koneksi
    'KONEKSI WE COM': '企业微信连接', 'WeDrive Excel': '微盘 Excel', 'Corp ID': '企业 ID (Corp ID)', 'Secret aplikasi': '应用 Secret', 'User ID akun layanan': '服务账号 User ID',
    'Space ID WeDrive': '微盘 Space ID', 'Folder ID WeDrive': '微盘文件夹 ID', 'Agent ID notifikasi': '通知 Agent ID', 'Simpan koneksi': '保存连接', 'Koneksi belum tersimpan.': '连接尚未保存。',

    // Pesan server modul
    'Hanya akun master yang dapat mengubah koneksi WeCom.': '只有主账号可以修改企业微信连接。',
    'Corp ID, Secret aplikasi, User ID akun layanan, dan Agent ID wajib diisi.': '企业 ID、应用 Secret、服务账号 User ID 和 Agent ID 为必填项。',
    'Pilih minimal satu kontak penerima.': '请至少选择一位接收联系人。', 'Maksimal 1.000 penerima per pengiriman.': '每次发送最多 1,000 位接收人。', 'Isi pesan terlebih dahulu.': '请先填写消息内容。',
  }, [
    [/^Kirim pesan kepada (\d+) kontak\?$/, '向 $1 位联系人发送消息？'],
    [/^Pesan dikirim ke (\d+) kontak\.$/, '消息已发送给 $1 位联系人。'],
    [/^WeCom API gagal \((\d+)\)\.$/, '企业微信 API 调用失败 ($1)。'],
  ]);

  // Penanda area terjemahan dipasang dari sini karena halaman digambar public/app.js.
  // Baris kontak (nama dan User ID) sengaja tidak pernah ditandai agar datanya tidak ikut diterjemahkan.
  const mark = elements => {
    const fresh = [...elements].filter(element => !element.hasAttribute('data-translate'));
    fresh.forEach(element => element.setAttribute('data-translate', ''));
    if (fresh.length) language.add({});
  };
  const setupView = () => {
    const view = document.querySelector('#wecomExcelView');
    if (!view) return false;
    const contacts = view.querySelector('#wecomContactList'), message = view.querySelector('textarea[name="message"]');
    mark([...view.querySelectorAll('p,h2,button,form>label')].filter(element => !contacts.contains(element)));
    const markNotes = () => mark(contacts.querySelectorAll(':scope>p'));
    markNotes();
    new MutationObserver(markNotes).observe(contacts, { childList: true });
    // Inti melewati <textarea>, termasuk placeholder-nya; bahasa akun baru diketahui setelah login.
    const placeholder = () => { const next = language.t(message.placeholder); if (next !== message.placeholder) message.placeholder = next; };
    placeholder();
    new MutationObserver(placeholder).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    return true;
  };
  let ready = setupView();
  const watcher = new MutationObserver(() => {
    ready = ready || setupView();
    const dialog = document.querySelector('#wecomExcelConfigDialog');
    if (dialog) mark([dialog]);
    if (ready && dialog) watcher.disconnect();
  });
  watcher.observe(document.body, { childList: true });
  const main = document.querySelector('main');
  if (main) watcher.observe(main, { childList: true });
})();
