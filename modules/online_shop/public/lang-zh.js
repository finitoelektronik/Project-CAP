// Resi Online Shop: tampilan Mandarin (Aksara Sederhana). Kunci = teks Indonesia persis seperti di public/app.js dan pesan server modul.
// Yang diganti hanya teks di layar; nilai formulir, data tersimpan, berkas impor, dan Excel tetap bahasa Indonesia.
//
// Isi halaman diterjemahkan dari berkas ini, bukan lewat data-translate, karena tabel dan hasil impor mencampur teks dengan data
// (nama toko, barang, catatan, nomor resi, nama berkas, nama sheet). Kamus halaman tidak dimasukkan ke CapLanguage agar tidak
// mengenai modul lain; hanya pesan singkat (toast) yang digambar inti yang ditambahkan ke sana.
(() => {
  const language = window.CapLanguage;
  if (!language?.add) return;

  const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const month = name => `${MONTHS.indexOf(name) + 1} 月`;

  const words = {
    // Data scan resi
    'DATA SCAN RESI': '运单扫描数据', 'Database resi': '运单数据库', 'Pilih klasifikasi lalu tekan Terapkan. Status dan tanggal selesai akan diperbarui dari sinkronisasi modul lain.': '选择分类后点击“应用”。状态和完成日期将由其他模块同步更新。', 'Impor Excel': '导入 Excel',
    KLASIFIKASI: '分类', 'Klasifikasi periode': '期间分类', Bulanan: '按月', Tahunan: '按年', 'Rentang bulan': '月份范围', Bulan: '月份', Tahun: '年份', 'Contoh: 2026': '例如：2026', 'Bulan mulai': '开始月份', 'Bulan akhir': '结束月份',
    'Status pengiriman': '配送状态', 'Semua status': '所有状态', Terapkan: '应用', 'PENCARIAN RESI': '运单查询', 'Nomor resi': '运单号', 'Masukkan nomor resi': '请输入运单号', Cari: '查询',
    'RIWAYAT SCAN': '扫描历史', 'Resi yang tersimpan': '已保存的运单', 'Tanggal scan': '扫描日期', 'Tanggal selesai': '完成日期', 'Pilih klasifikasi periode lalu tekan Terapkan.': '选择期间分类后点击“应用”。', 'Belum ada resi pada klasifikasi yang dipilih.': '所选分类下暂无运单。',
    Sebelumnya: '上一页', Berikutnya: '下一页', 'Belum ada pencarian': '尚未查询',

    // Impor scan: dialog tahun dan hasil
    'IMPOR SCAN RESI': '导入运单扫描', 'Tahun berapa scan ini?': '这些扫描属于哪一年？', 'Tahun tidak tertulis pada nama sheet atau nama berkas. Belum ada data yang disimpan.': '工作表名称和文件名中没有年份。尚未保存任何数据。', 'Lanjutkan impor': '继续导入', Batal: '取消',
    Sheet: '工作表', Alasan: '原因', 'Nomor resi di sheet': '工作表中的运单号数量', 'Nama sheet bukan tanggal dan bulan': '工作表名称不是日期和月份', 'Nama sheet memuat lebih dari satu tanggal': '工作表名称包含多个日期', 'Tahun pada nama sheet tidak valid': '工作表名称中的年份无效',

    // Pelaporan
    'KLASIFIKASI LAPORAN': '报告分类', 'Pelaporan kendala': '问题报告', Mulai: '开始', Sampai: '截至', 'Nama toko': '店铺名称', 'Semua toko': '所有店铺', 'Nama barang': '商品名称', 'Semua barang': '所有商品',
    'DATA LAPORAN': '报告数据', 'Riwayat input': '录入历史', 'Tanggal input': '录入日期', Marketplace: '电商平台', 'Keterangan kendala': '问题说明', Media: '图片/视频', 'Belum ada laporan pada klasifikasi yang dipilih.': '所选分类下暂无报告。',

    // Dialog laporan
    'PELAPORAN RESI ONLINE SHOP': '网店运单报告', 'Tambah laporan kendala': '添加问题报告', 'Tanggal input dibuat otomatis saat laporan disimpan.': '保存报告时自动生成录入日期。', Tutup: '关闭', 'Pilih marketplace': '选择电商平台', 'Gambar atau video': '图片或视频',
    'Jelaskan kendala yang ditemukan.': '请说明发现的问题。', 'Bisa memilih lebih dari satu gambar/video. Gambar akan dikompresi sebelum disimpan.': '可选择多个图片/视频。图片会在保存前压缩。', 'Simpan laporan': '保存报告',
  };
  // Nilai pilihan yang disimpan atau dibandingkan kode; hanya tulisannya yang diganti.
  const VALUES = { 'Menunggu sinkronisasi': '等待同步', Lainnya: '其他' };

  const patterns = [
    [/^([\d.]+) laporan$/, '$1 份报告'], [/^([\d.]+) resi$/, '$1 个运单'],
    [/^Halaman ([\d.]+) dari ([\d.]+) · (\d+) resi per halaman$/, '第 $1 页，共 $2 页 · 每页 $3 个运单'],
    [/^([\d.]+) sheet dilewati dan tidak diimpor:$/, '$1 个工作表被跳过，未导入：'], [/^Sheet: (.+)$/, '工作表：$1'],
    [/^Impor (.+) dibatalkan\. Tidak ada data yang disimpan\.$/, '已取消导入 $1。未保存任何数据。'],
    [/^(.+): ([\d.]+) resi baru diimpor, ([\d.]+) duplikat diperbarui\.$/, '$1：已导入 $2 个新运单，更新 $3 个重复运单。'],
    [/^Tanggal (\d+) (\p{L}+)(?: (\d{4}))? tidak valid$/u, (_, day, name, year) => `日期 ${year ? `${year} 年 ` : ''}${month(name)} ${day} 日无效`],
  ];

  // Pesan singkat dan pesan server. Terjemahan pesan umum disamakan dengan modul lain karena kamus ini bersama.
  language.add({
    'Data pelaporan belum dapat dimuat.': '无法加载报告数据。', 'Data scan resi belum dapat dimuat.': '无法加载运单扫描数据。', 'Berkas tidak dapat dibuat.': '无法生成文件。', 'Berkas belum dapat diimpor.': '无法导入文件。', 'Laporan belum dapat disimpan.': '无法保存报告。',
    'Impor selesai. Tekan Terapkan untuk menampilkan data.': '导入完成。点击“应用”以显示数据。', 'Lengkapi periode pencarian terlebih dahulu.': '请先填写完整的查询期间。', 'Akun ini tidak memiliki akses ke submodul Online Shop.': '此账户无权访问网店子模块。',
    'Bulan akhir harus sama atau setelah bulan mulai.': '结束月份必须等于或晚于开始月份。', 'Tahun harus berupa empat angka antara 2000 dan 2099.': '年份必须是 2000 到 2099 之间的四位数字。', 'Nama toko, nama barang, dan marketplace wajib diisi.': '店铺名称、商品名称和电商平台为必填项。',
    'Laporan tidak ditemukan.': '未找到报告。', 'Media tidak ditemukan.': '未找到图片或视频。', 'Unggah gambar PNG/JPG/WEBP atau video MP4/MOV/WEBM.': '请上传 PNG/JPG/WEBP 图片或 MP4/MOV/WEBM 视频。', 'Berkas belum dipilih.': '尚未选择文件。', 'Berkas maksimum 60 MB.': '文件最大为 60 MB。',
    'Gunakan berkas Excel .xlsx.': '请使用 .xlsx 格式的 Excel 文件。', 'Berkas Excel belum dipilih.': '尚未选择 Excel 文件。', 'Ukuran berkas maksimal 15 MB.': '文件大小不得超过 15 MB。', 'Berkas scan resi tidak dapat diproses.': '无法处理运单扫描文件。',
    'Tahun scan tidak tertulis pada nama sheet atau nama berkas.': '工作表名称和文件名中没有扫描年份。', 'Tidak ada nomor resi valid yang ditemukan pada berkas.': '文件中未找到有效的运单号。',
    'Excel pelaporan tidak dapat dibuat.': '无法生成报告 Excel。', 'Video tidak dapat diekspor.': '无法导出视频。', 'Tidak ada video pada klasifikasi yang dipilih.': '所选分类下没有视频。',
    'Akun ini tidak memiliki akses ke modul tersebut.': '此账户无权访问该模块。', 'Silakan masuk terlebih dahulu.': '请先登录。', 'Data terlalu besar.': '数据过大。', 'Format data tidak valid.': '数据格式无效。', 'Endpoint tidak ditemukan.': '未找到接口。',
  }, [
    [/^Laporan dan ([\d.]+) media disimpan\.$/, '报告和 $1 个图片/视频已保存。'], [/^Media (.+) belum tersimpan\.$/, '图片/视频 $1 未保存。'],
  ]);

  const YEAR_DIALOG = 'data-online-shop-year';
  const ROOTS = `#onlineShopScanContent, #onlineShopReportingContent, #onlineShopReportDialog, [${YEAR_DIALOG}]`;
  // Data pengguna: nama toko, barang, catatan, nama media, nomor resi, dan nama sheet.
  const DATA = '#onlineShopReportRows td:nth-child(2), #onlineShopReportRows td:nth-child(3), #onlineShopReportRows td:nth-child(5), .online-media-list, #onlineShopStore option:not([value=""]), #onlineShopProduct option:not([value=""]), #onlineShopScanRows strong, #onlineShopScanResult td:first-child, textarea, script, style';
  // Kolom dan pilihan yang berisi nilai tetap; tulisan lain (nama marketplace, status dari modul lain) dibiarkan.
  const VALUE = '#onlineShopReportRows td:nth-child(4), #onlineShopScanRows td:nth-child(3), select[name="marketplace"] option:not([value=""]), #onlineShopScanStatus option:not([value=""])';

  function lookup(text) {
    const [, icon, body] = text.match(/^([^\p{L}\p{N}(]*)(.*)$/u);
    if (Object.hasOwn(words, body)) return icon + words[body];
    for (const [pattern, replace] of patterns) if (pattern.test(text)) return text.replace(pattern, replace);
    return language.t(text);
  }
  function convert(element, text) {
    if (element.closest(VALUE)) return Object.hasOwn(VALUES, text) ? VALUES[text] : text;
    if (element.matches(`[${YEAR_DIALOG}] label`) && MONTHS.includes(text)) return month(text);
    return lookup(text);
  }
  function translateText(node) {
    const source = node.nodeValue, parent = node.parentElement, clean = source.replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(clean) || !parent || parent.closest(DATA)) return;
    const next = convert(parent, clean);
    if (next === clean) return;
    // <option> tanpa value memakai tulisannya sebagai nilai; kunci nilai aslinya sebelum tulisannya diganti.
    if (parent.tagName === 'OPTION' && !parent.hasAttribute('value')) parent.setAttribute('value', clean);
    node.nodeValue = source.match(/^\s*/)[0] + next + source.match(/\s*$/)[0];
  }
  function translateElement(element) {
    for (const name of ['placeholder', 'title', 'aria-label']) {
      const value = element.getAttribute(name), next = value && lookup(value);
      if (next && next !== value) element.setAttribute(name, next);
    }
  }
  function walk(root) {
    if (root.nodeType === Node.TEXT_NODE) return translateText(root);
    translateElement(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) walker.currentNode.nodeType === Node.TEXT_NODE ? translateText(walker.currentNode) : translateElement(walker.currentNode);
  }
  function added(node) {
    // Dialog tahun dibuat app.js tanpa id setiap kali dibutuhkan.
    if (node.nodeName === 'DIALOG' && !node.id && node.querySelector('.eyebrow')?.textContent === 'IMPOR SCAN RESI') node.setAttribute(YEAR_DIALOG, '');
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.nodeType === Node.TEXT_NODE ? node.parentElement : null;
    if (!element?.isConnected) return;
    if (element.closest(ROOTS)) walk(node); else if (node === element) element.querySelectorAll(ROOTS).forEach(walk);
  }
  let started = false;
  function start() {
    if (started || language.current !== 'zh') return;
    started = true;
    document.querySelectorAll(ROOTS).forEach(walk);
    new MutationObserver(records => new Set(records.flatMap(record => [...record.addedNodes])).forEach(added)).observe(document.body, { childList: true, subtree: true });
  }
  start();
  // Bahasa akun baru diketahui setelah login; inti menandainya lewat atribut lang.
  if (!started) new MutationObserver(start).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();