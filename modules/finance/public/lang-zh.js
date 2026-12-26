// Keuangan: tampilan Mandarin (Aksara Sederhana). Kunci = teks Indonesia persis seperti di public/app.js dan pesan server modul.
// Yang diganti hanya teks di layar; nilai formulir, hitungan, impor, dan isi Excel tetap bahasa Indonesia.
//
// Isi halaman diterjemahkan dari berkas ini, bukan lewat data-translate, karena tabelnya mencampur teks dengan data
// (nama, barang, catatan). Kamus halaman tidak dimasukkan ke CapLanguage agar tidak mengenai modul lain; hanya pesan
// toast, konfirmasi, dan teks di judul halaman yang ditambahkan ke sana.
(() => {
  const language = window.CapLanguage;
  if (!language?.add) return;

  const words = {
    // Dipakai di beberapa bagian
    Tanggal: '日期', Kategori: '类别', Nama: '姓名', No: '编号', Keterangan: '说明', Nominal: '金额', Catatan: '备注', Barang: '物品', 'Nama barang': '物品名称', 'Semua barang': '所有物品', Jumlah: '数量', 'Harga satuan': '单价', Nilai: '金额', Stok: '库存', Unit: '数量', Tahun: '年份', Bulan: '月份', Total: '合计', Edit: '编辑', Hapus: '删除', Batal: '取消',
    'Export Excel': '导出 Excel', 'Total pengeluaran': '支出总额', 'Jumlah transaksi': '交易笔数', 'Transaksi Kas Kecil': '备用金交易', 'Kategori terbesar': '最大类别', 'Belum ada pengeluaran pada periode ini.': '此期间暂无支出。', 'Simpan transaksi': '保存交易',

    // Kas Kecil
    'FILTER PERIODE': '期间筛选', 'Kas Kecil': '备用金', 'KAS KECIL': '备用金', 'Tampilkan ringkasan pengeluaran sesuai periode yang dipilih.': '显示所选期间的支出汇总。',
    'Periode cepat': '快捷期间', 'Bulan ini': '本月', 'Bulan lalu': '上月', 'Tahun ini': '今年', 'Tahun lalu': '去年', 'Rentang tanggal': '日期范围', Mulai: '开始', Sampai: '截至',
    'Sesuai periode terpilih': '按所选期间', 'Kategori terpakai': '已用类别', 'Jenis pengeluaran': '支出类型', 'PENGELUARAN PER KATEGORI': '按类别支出', 'KATEGORI TERPAKAI': '已用类别', 'Ringkasan periode': '期间汇总', 'Belum ada kategori.': '暂无类别。',
    'TRANSAKSI KAS KECIL': '备用金交易', 'Daftar pengeluaran': '支出列表', 'Belum ada transaksi Kas Kecil.': '暂无备用金交易。',
    'Catat transaksi': '登记交易', 'Ubah transaksi': '修改交易', 'Kategori lainnya': '其他类别', 'Contoh: Aster': '例如：Aster', 'Nomor dari sumber data': '原始数据中的编号', 'Keterangan pengeluaran': '支出说明',

    // Dashboard pengeluaran perusahaan
    'BIAYA PERUSAHAAN': '公司费用', 'Halaman disiapkan': '页面已准备', 'Submodul Biaya Perusahaan telah disiapkan dan akan menggunakan pencatatan terpisah dari Kas Kecil.': '公司费用子模块已准备，将使用与备用金分开的记录。',
    'DASHBOARD PENGELUARAN': '支出仪表板', 'Pengeluaran perusahaan': '公司支出', 'Seluruh data bersumber dari Kas Kecil, termasuk kategori gaji.': '所有数据均来自备用金，包括工资类别。',
    Tampilan: '显示方式', 'Harian (1–31)': '按日（1–31）', Mingguan: '按周', Bulanan: '按月', Tahunan: '按年', 'Tanggal acuan': '参考日期', 'Semua kategori': '所有类别',
    'Sesuai klasifikasi aktif': '按当前分类', 'Belum ada transaksi': '暂无交易', 'TREN PENGELUARAN': '支出趋势', 'Nominal per periode': '各期间金额', 'Grafik garis pengeluaran': '支出折线图',

    // Stok kebutuhan kantor
    'STOK KEBUTUHAN KANTOR': '办公用品库存', 'Persediaan dan penggunaan': '库存与领用', 'Catat stok kebutuhan kantor secara mandiri. Data ini tidak terhubung ke Kas Kecil maupun modul lain.': '独立记录办公用品库存。此数据不与备用金或其他模块关联。',
    'Tambah barang': '添加物品', 'Barang masuk': '入库', 'Catat penggunaan': '登记领用', 'SALDO TERKINI': '当前余额', 'Daftar barang': '物品列表', 'Harga beli terakhir': '最近采购价', 'Nilai stok': '库存金额',
    'Nilai persediaan saat ini': '当前库存价值', 'Jumlah barang': '物品种类', 'Jenis kebutuhan kantor': '办公用品种类', 'Stok menipis': '库存不足', 'Saldo 2 unit atau kurang': '库存 2 件或以下', 'Cari barang': '搜索物品', 'Barang tidak ditemukan.': '未找到物品。', 'Belum ada barang.': '暂无物品。',
    'RIWAYAT MUTASI': '变动历史', 'Penerimaan dan penggunaan': '入库与领用', Urutan: '排序', 'Tanggal terbaru': '最新日期', 'Kelompok per barang': '按物品分组', Jenis: '类型', 'Stok awal': '期初库存', 'Stok akhir': '期末库存', 'Nama pengambil': '领用人', Penggunaan: '领用', 'Transaksi barang tidak ditemukan.': '未找到物品交易。', 'Belum ada mutasi stok.': '暂无库存变动。',

    // Laporan penggunaan
    'LAPORAN PENGGUNAAN': '使用报告', 'Perbandingan penggunaan tahunan': '年度领用对比', 'Penggunaan hanya menghitung barang keluar. Bandingkan pemakaian Januari–Desember pada tahun yang dipilih.': '领用仅计算出库物品。对比所选年份 1 月至 12 月的用量。', 'Tampilan grafik': '图表显示',
    'KARTU STOK BULANAN': '月度库存卡', 'Laporan kartu stok barang': '物品库存卡报告', 'Export kartu stok': '导出库存卡', 'Saldo awal': '期初结存', Pemasukan: '入库', Pengeluaran: '出库', 'Saldo akhir': '期末结存', 'Belum ada barang untuk filter ini.': '此筛选条件下没有物品。',
    'Total penggunaan': '领用总数', 'Nilai penggunaan': '领用金额', 'Nilai barang keluar': '出库物品金额', 'Barang digunakan': '已领用物品', 'Jenis barang terpakai': '已领用物品种类', 'PENGGUNAAN BULANAN': '每月领用', 'Unit per bulan': '每月数量', 'Nilai penggunaan per bulan': '每月领用金额',
    RINGKASAN: '汇总', 'Barang paling banyak digunakan': '领用最多的物品', 'Barang terbanyak': '领用最多', 'Bulan tertinggi': '最高月份', 'Belum ada penggunaan': '暂无领用', 'Total nilai': '总金额', 'PERBANDINGAN 12 BULAN': '12 个月对比', 'Penggunaan per barang': '各物品领用', 'Total unit': '总数量',

    // Dialog stok
    'Harga ini menjadi nilai awal penggunaan dan dapat diperbarui ketika barang masuk dicatat.': '此价格作为领用的初始单价，登记入库时可更新。', 'Simpan barang': '保存物品',
    'Catat mutasi stok': '登记库存变动', 'Catat barang masuk': '登记入库', 'Catat penggunaan barang': '登记物品领用', 'Ubah transaksi stok': '修改库存交易', 'Jenis mutasi': '变动类型', 'Penggunaan barang': '物品领用', 'Keterangan penerimaan atau penggunaan': '入库或领用说明',
    'Harga penggunaan diambil dari harga beli terakhir, tetapi dapat diubah sebelum disimpan.': '领用单价取自最近采购价，保存前可修改。', 'Harga satuan penerimaan akan menjadi harga beli terakhir barang.': '入库单价将成为该物品的最近采购价。',
  };
  const MONTHS = { Januari: 1, Februari: 2, Maret: 3, April: 4, Mei: 5, Juni: 6, Juli: 7, Agustus: 8, September: 9, Oktober: 10, November: 11, Desember: 12, Jan: 1, Feb: 2, Mar: 3, Apr: 4, Jun: 6, Jul: 7, Agu: 8, Agt: 8, Sep: 9, Okt: 10, Nov: 11, Des: 12 };
  const MONTH = Object.keys(MONTHS).join('|');
  for (const [name, month] of Object.entries(MONTHS)) words[name] = `${month}月`;

  // Hanya kategori bawaan (dan kategori otomatis impor gambar). Kategori buatan pengguna tetap seperti ditulis.
  const CATEGORIES = { Pdam: '自来水', Atk: '文具', Bbm: '燃油', Gaji: '工资', Gudang: '仓库', Listrik: '电费', Packing: '包装', 'Perawatan Kendaraan': '车辆保养', Lakban: '胶带', Bubble: '气泡膜', Ekspedisi: '货运', Entertain: '招待', Online: '线上', 'Isi Ulang Galon': '桶装水', 'Rumah Tangga': '日常用品', Parkir: '停车费', Lainnya: '其他', 'Impor Rekap Kas Harian': '导入每日现金汇总' };

  const patterns = [
    [new RegExp(`^(\\d{1,2}) (${MONTH}) (\\d{4})$`), (_, date, month, year) => `${year}年${MONTHS[month]}月${+date}日`],
    [/^([\d.,]+) transaksi$/, '$1 笔交易'], [/^([\d.,]+) dari ([\d.,]+) barang$/, '$1 / $2 种物品'], [/^([\d.,]+) barang$/, '$1 种物品'], [/^([\d.,]+) unit$/, '$1 件'], [/^Tahun (\d{4})$/, '$1 年'],
    [new RegExp(`^(${MONTH}) · ([\\d.,]+) unit$`), (_, month, count) => `${MONTHS[month]}月 · ${count} 件`],
    [new RegExp(`^Laporan kartu stok barang — (${MONTH}) (\\d{4})$`), (_, month, year) => `物品库存卡报告 — ${year}年${MONTHS[month]}月`],
    [/^Periode (\S+) s\.d\. (\S+) · (.+)$/, (_, from, to, item) => `期间 ${from} 至 ${to} · ${item === 'Semua barang' ? words[item] : item}`],
    // Grafik pengeluaran. Titik dua dipertahankan: app.js membaca nominal dari teks setelah titik dua terakhir.
    [new RegExp(`^(${MONTH}): (Rp.+)$`), (_, month, value) => `${MONTHS[month]}月: ${value}`], [/^Maks\. (Rp.+)$/, '最高 $1'], [/^(Rp[\d.,]+) jt$/, '$1 百万'], [/^(Rp[\d.,]+) rb$/, '$1 千'],
  ];

  // Pesan singkat (toast), konfirmasi, dan judul halaman digambar inti, jadi masuk ke kamus bersama.
  language.add({
    'Membaca gambar…': '正在识别图片…', 'Submenu keuangan': '财务子菜单', 'Submenu stok kebutuhan kantor': '办公用品库存子菜单',
    'Akun ini tidak memiliki akses ke submodul keuangan.': '此账户无权访问财务子模块。', 'Akun ini tidak memiliki akses ke submodul stok kebutuhan kantor.': '此账户无权访问办公用品库存子模块。', 'Akun ini tidak memiliki akses ke modul tersebut.': '此账户无权访问该模块。',
    'Data Kas Kecil belum dapat dimuat.': '无法加载备用金数据。', 'Transaksi belum tersimpan.': '交易未保存。', 'Transaksi Kas Kecil diperbarui.': '备用金交易已更新。', 'Transaksi Kas Kecil tersimpan.': '备用金交易已保存。', 'Transaksi belum dihapus.': '交易未删除。', 'Transaksi Kas Kecil dihapus.': '备用金交易已删除。',
    'Ukuran gambar maksimal 12 MB.': '图片大小不得超过 12 MB。', 'Impor gambar rekap gagal.': '导入汇总图片失败。', 'Excel dibuat dari data Kas Kecil yang sedang ditampilkan.': '已根据当前显示的备用金数据生成 Excel。', 'Dashboard pengeluaran belum dapat dimuat.': '无法加载支出仪表板。',
    'Data stok kebutuhan kantor belum dapat dimuat.': '无法加载办公用品库存数据。', 'Barang belum tersimpan.': '物品未保存。', 'Barang stok ditambahkan.': '库存物品已添加。', 'Tambahkan barang terlebih dahulu.': '请先添加物品。', 'Transaksi stok belum tersimpan.': '库存交易未保存。', 'Transaksi stok diperbarui.': '库存交易已更新。', 'Transaksi stok tersimpan.': '库存交易已保存。',
    // Pesan dari server modul
    'Tanggal transaksi wajib diisi dengan format yang valid.': '必须以有效格式填写交易日期。', 'Kategori wajib dipilih.': '必须选择类别。', 'Nominal harus berupa angka nol atau lebih.': '金额必须为零或以上的数字。', 'Nama kategori lainnya wajib diisi.': '必须填写其他类别的名称。', 'Transaksi Kas Kecil tidak ditemukan.': '未找到备用金交易。',
    'Unggah berkas Excel .xlsx atau .xls.': '请上传 .xlsx 或 .xls Excel 文件。', 'Excel Kas Kecil tidak dapat diproses.': '无法处理备用金 Excel。', 'Tidak ada transaksi Kas Kecil yang ditemukan pada Excel.': '在 Excel 中未找到备用金交易。', 'Excel pengeluaran tidak dapat dibuat.': '无法生成支出 Excel。',
    'Unggah gambar PNG, JPG, atau WEBP.': '请上传 PNG、JPG 或 WEBP 图片。', 'Gambar belum dipilih.': '尚未选择图片。', 'Pembacaan gambar melebihi 60 detik. Gunakan gambar yang lebih kecil atau jelas.': '图片识别超过 60 秒。请使用更小或更清晰的图片。', 'Gambar rekap tidak dapat dibaca.': '无法识别汇总图片。',
    'Tidak ada baris transaksi yang terbaca. Pastikan gambar memuat kolom Tanggal, Nama, No., Keterangan, dan Nominal dengan jelas.': '未识别到交易行。请确保图片清晰显示 Tanggal、Nama、No.、Keterangan 和 Nominal 列。',
    'OCR lokal belum terpasang. Pasang runtime Tesseract CAP pada server.': '尚未安装本地 OCR。请在服务器上安装 CAP 的 Tesseract。', 'Pemasangan OCR dari paket akan dimulai setelah CAP aktif.': 'CAP 启动后将开始安装软件包中的 OCR。', 'Pemasangan OCR sedang berlangsung. Tunggu sebentar lalu buka ulang dialog.': '正在安装 OCR。请稍候再重新打开对话框。', 'Runtime OCR ditemukan tetapi bahasa Inggris belum tersedia.': '已找到 OCR，但尚无英语语言包。',
    'Nama barang wajib diisi.': '必须填写物品名称。', 'Harga satuan tidak valid.': '单价无效。', 'Barang dengan nama tersebut sudah ada.': '已存在同名物品。', 'Pilih barang yang valid.': '请选择有效的物品。', 'Jenis mutasi stok tidak valid.': '库存变动类型无效。', 'Tanggal transaksi wajib diisi.': '必须填写交易日期。', 'Jumlah barang harus lebih dari nol.': '物品数量必须大于零。', 'Nama pengambil wajib diisi untuk penggunaan barang.': '领用物品时必须填写领用人。', 'Transaksi stok tidak ditemukan.': '未找到库存交易。',
  }, [
    [/^([\d.]+) transaksi dibuat dari gambar(?:, ([\d.]+) duplikat dilewati)?\.$/, (_, count, duplicates) => `已从图片创建 ${count} 笔交易${duplicates ? `，跳过 ${duplicates} 笔重复` : ''}。`],
    [/^Hapus transaksi (\d{4}-\d{2}-\d{2}) sebesar (Rp.+)\?$/, '删除 $1 金额为 $2 的交易吗？'], [/^Stok tidak mencukupi\. Tersedia (\S+) unit\.$/, '库存不足。现有 $1 件。'],
  ]);

  // Halaman dan dialog milik Keuangan. Judul dan submenu di atasnya diterjemahkan inti.
  const ROOTS = '#pettyCashContent, #companyExpensesContent, #officeStockContent, #pettyCashDialog, #officeStockItemDialog, #officeStockTransactionDialog';
  // Data pengguna: nama, nomor, keterangan, barang, dan catatan.
  const DATA = ['nav', 'script', 'style', '[data-no-translate]', '#pettyCashRows td:nth-child(3)', '#pettyCashRows td:nth-child(4)', '#pettyCashRows td:nth-child(5)', '#officeStockItemRows td:first-child strong', '#officeStockTransactionRows td:nth-child(3)', '#officeStockTransactionRows td:nth-child(9)', '#officeStockTransactionRows td:nth-child(10)',
    '#officeStockUsageReportRows td:first-child strong', '#officeStockMonthlyCardRows td:nth-child(2)', '#officeStockUsageHighlights .summary-row:first-child b', '#officeStockReportItem option:not([value=""])'].join(',');
  const CATEGORY = '#pettyCashRows td:nth-child(2) strong, #pettyCashCategoryRows strong, #pettyCashCategorySummary strong, #companyExpenseStats .stat-card:nth-child(3) strong, #companyExpenseCategory option:not([value=""]), #pettyCashForm select[name="category"] option';
  const STOCK_OPTION = '#officeStockTransactionForm select[name="item_id"] option';
  const own = (list, key) => (Object.hasOwn(list, key) ? list[key] : undefined);

  function translate(text) {
    const [, icon, body] = text.match(/^([^\p{L}\p{N}(]*)(.*)$/u);
    const word = own(words, body);
    if (word !== undefined) return icon + word;
    for (const [pattern, replace] of patterns) if (pattern.test(body)) return icon + body.replace(pattern, replace);
    return text;
  }
  function convert(element, source) {
    const text = source.replace(/\s+/g, ' ').trim();
    if (!/\p{L}/u.test(text) || element.closest(DATA)) return null;
    let next = text;
    if (element.closest(CATEGORY)) next = own(CATEGORIES, text) ?? text;
    else if (element.closest(STOCK_OPTION)) next = text.replace(/ \(stok ([\d.,-]+)\)$/, '（库存 $1）');
    else next = translate(text);
    return next === text ? null : next;
  }
  function translateText(node) {
    const parent = node.parentElement;
    if (!parent || parent.tagName === 'TEXTAREA' || parent.tagName === 'OPTION') return;
    const source = node.nodeValue, next = convert(parent, source);
    if (next !== null) node.nodeValue = source.match(/^\s*/)[0] + next + source.match(/\s*$/)[0];
  }
  function translateElement(element) {
    // Pilihan memakai atribut label: teks aslinya dibaca kembali oleh app.js sebagai nilai filter dan isi Excel.
    if (element.tagName === 'OPTION') {
      const next = convert(element, element.textContent);
      if (next !== null) element.label = next;
      return;
    }
    for (const name of ['placeholder', 'title', 'aria-label']) {
      const value = element.getAttribute(name), next = value ? convert(element, value) : null;
      if (next !== null) element.setAttribute(name, next);
    }
  }
  function walk(root) {
    if (root.nodeType === Node.TEXT_NODE) return translateText(root);
    translateElement(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) walker.currentNode.nodeType === Node.TEXT_NODE ? translateText(walker.currentNode) : translateElement(walker.currentNode);
  }
  function added(node) {
    const element = node.nodeType === Node.ELEMENT_NODE ? node : node.nodeType === Node.TEXT_NODE ? node.parentElement : null;
    if (!element?.isConnected) return;
    if (element.closest(ROOTS)) walk(node); else if (node === element) element.querySelectorAll(ROOTS).forEach(walk);
  }
  let started = false;
  function start() {
    if (started || language.current !== 'zh') return;
    started = true;
    document.querySelectorAll(ROOTS).forEach(walk);
    new MutationObserver(records => new Set(records.flatMap(record => [...record.addedNodes])).forEach(added)).observe(document.documentElement, { childList: true, subtree: true });
  }
  start();
  // Bahasa akun baru diketahui setelah login; inti menandainya lewat atribut lang.
  if (!started) new MutationObserver(start).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
})();
