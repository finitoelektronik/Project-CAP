// Aset Perusahaan: kamus Mandarin (Aksara Sederhana) untuk window.CapLanguage milik inti.
// Kunci = teks Indonesia persis seperti di public/assets.js dan pesan dari server modul.
// {…} diisi assets.js setelah diterjemahkan. Awalan "aset:" untuk kode tersimpan (status, kondisi, tindakan)
// yang di tampilan Indonesia memang ditulis apa adanya; awalan itu mencegah bentrok dengan modul lain.
window.CapLanguage?.add({
  // Halaman
  'Belum Dialokasikan': '未分配', 'Perlu Ditinjau': '待复核', 'Register Aset': '资产登记册', 'Riwayat Audit': '审计记录',
  'ANTREAN ALOKASI': '待分配队列', 'KOREKSI SUMBER': '来源更正', 'UNIT ASET': '资产单位', 'JEJAK TINDAKAN': '操作轨迹',
  'Barang dari Accounting Lite': '来自 Accounting Lite 的物品', 'Barang yang berubah setelah alokasi': '分配后发生变化的物品', 'Aset perusahaan': '公司资产', '200 tindakan terakhir': '最近 200 条操作',
  'Data aset belum dapat dimuat': '暂时无法加载资产数据', 'Coba lagi': '重试',
  'Sinkron selesai: {added} baru, {changed} berubah.': '同步完成：新增 {added} 项，变更 {changed} 项。',

  // Tabel
  Kode: '编号', Aset: '资产', 'Status / kondisi': '状态 / 状况', 'Nilai / umur': '价值 / 使用时间', 'Lokasi / pemegang': '位置 / 使用人', 'Tidak ada aset.': '没有资产。',
  'Serial:': '序列号：', 'Perlu pengganti': '需要替换', 'Tanpa lokasi': '无位置', 'Aset bersama': '共用资产', Edit: '编辑',
  Semua: '全部', 'Per Lokasi': '按位置', 'Belum Digunakan': '未使用',
  'Tanggal / Bukti': '日期 / 凭证', Uraian: '说明', 'Nilai sumber': '来源金额', Sisa: '剩余', Alokasikan: '分配', 'Bukan aset': '非资产', 'Tidak ada barang.': '没有物品。',
  Waktu: '时间', Tindakan: '操作', Pelaksana: '操作人', Detail: '详情', 'Alasan bukan aset fisik:': '不属于实物资产的原因：',
  'aset:{y} thn {m} bln': '{y} 年 {m} 个月', 'aset:{m} bln': '{m} 个月', 'aset:sisa {n} bln': '剩余 {n} 个月', 'Tanggal belum diisi': '未填写日期', 'Tanggal belum valid': '日期无效',

  // Formulir aset
  'ALOKASI ACCOUNTING LITE': 'ACCOUNTING LITE 分配', 'ASET MANUAL': '手动资产', 'Alokasikan unit aset': '分配资产单位', 'Tambah unit aset': '添加资产单位', 'Satu baris untuk satu benda fisik.': '每行对应一件实物。',
  'Tambah baris aset': '添加资产行', 'Hapus baris': '删除此行', 'Unit aset': '资产单位', Batal: '取消', 'Simpan aset': '保存资产',
  'Sumber:': '来源：', 'Tanggal:': '日期：', 'Bukti:': '凭证：', 'Sisa yang dapat dialokasikan:': '可分配余额：',
  'Total: {total} dari sisa {sisa}': '合计：{total}，可分配余额：{sisa}', 'Kode aset dibuat otomatis saat disimpan.': '资产编号在保存时自动生成。',
  'Nama aset *': '资产名称 *', 'Kelas aset *': '资产类别 *', 'Kode aset': '资产编号', 'Otomatis saat disimpan': '保存时自动生成', Merek: '品牌', Model: '型号', 'Nomor seri': '序列号',
  'Referensi pemasok / bukti': '供应商参考号 / 凭证', 'Tanggal perolehan': '购置日期', 'Tanggal mulai digunakan': '开始使用日期', 'Nilai perolehan *': '购置金额 *', 'Nilai perolehan (opsional)': '购置金额（可选）',
  'Target umur pakai (bulan)': '目标使用年限（月）', 'Mengikuti kelas': '按类别', Kondisi: '状况', Baik: '良好', 'Perlu perbaikan': '需要维修', Rusak: '损坏',
  'Status aset': '资产状态', Disimpan: '库存中', 'Aktif digunakan': '使用中', 'Dalam perbaikan': '维修中', Hilang: '遗失', Dihapuskan: '已报废', Dijual: '已出售',
  Lokasi: '位置', 'Boleh kosong': '可留空', 'Nama pemegang': '使用人姓名', 'Kosongkan untuk aset bersama': '共用资产请留空',
  'Spesifikasi / keterangan': '规格 / 备注', 'Contoh: RAM 16 GB, SSD 512 GB.': '例如：内存 16 GB，SSD 512 GB。',

  // Edit operasional
  'EDIT OPERASIONAL ASET': '编辑资产使用情况', 'Alih pengguna/lokasi dan proses kerusakan dicatat ke riwayat.': '使用人/位置的变更和损坏处理会记入历史。',
  'Status penggunaan': '使用状态', 'Belum digunakan': '未使用', 'Sudah digunakan': '已使用', 'Tanggal alih': '转移日期', 'Catatan alih pengguna/lokasi': '使用人/位置变更备注', Opsional: '可选',
  'Proses kerusakan': '损坏处理', 'Tidak ada proses kerusakan': '无损坏处理', 'Rusak perlu pengganti': '损坏，需要替换', 'Keterangan kerusakan': '损坏说明', 'Wajib jika proses kerusakan dipilih': '选择损坏处理时必填',
  'Aset pengganti': '替换资产', 'Belum ada pengganti — akan ditandai merah': '暂无替换资产 — 将标为红色', 'Tidak ada aset belum digunakan yang tersedia sebagai pengganti.': '没有可作为替换的未使用资产。',
  'Aset pengganti hanya dapat dipilih dari aset belum digunakan.': '只能从未使用的资产中选择替换资产。', 'Simpan perubahan': '保存更改',
  'Status:': '状态：', 'Umur:': '使用时间：', 'Lokasi saat ini:': '当前位置：', 'Pemegang:': '使用人：', 'Pengganti saat ini:': '当前替换资产：',

  // Kode tersimpan
  'aset:accounting': '会计', 'aset:manual': '手动',
  'aset:stored': '库存中', 'aset:active': '使用中', 'aset:in_repair': '维修中', 'aset:lost': '遗失', 'aset:disposed': '已报废', 'aset:sold': '已出售',
  'aset:good': '良好', 'aset:needs_repair': '需要维修', 'aset:damaged': '损坏',
  'aset:sync': '同步', 'aset:allocate': '分配', 'aset:manual_create': '手动添加', 'aset:not_asset': '标记为非资产', 'aset:transfer': '转移', 'aset:replacement_assign': '指定替换资产', 'aset:damage_process': '损坏处理', 'aset:usage_status': '使用状态变更',

  // Pesan galat
  'Permintaan gagal.': '请求失败。', 'Server belum merespons. Coba lagi beberapa saat.': '服务器未响应。请稍后重试。', 'Koneksi ke server terputus. Muat ulang halaman atau periksa server CAP.': '与服务器的连接已断开。请重新加载页面或检查 CAP 服务器。',
  'Aset tidak ditemukan.': '未找到资产。', 'Barang sumber tidak ditemukan.': '未找到来源物品。', 'Pilih minimal satu aset.': '请至少选择一项资产。', 'Alasan wajib diisi.': '必须填写原因。',
  'Kelas dan nama aset wajib diisi.': '必须填写资产类别和名称。', 'Nilai perolehan tidak valid.': '购置金额无效。', 'Target umur pakai harus berupa jumlah bulan positif.': '目标使用年限必须为正整数月数。',
  'Total alokasi harus diisi dan tidak boleh melebihi sisa nilai barang sumber.': '必须填写分配总额，且不得超过来源物品的剩余金额。',
  'Proses kerusakan tidak valid.': '损坏处理无效。', 'Status penggunaan tidak valid.': '使用状态无效。', 'Keterangan kerusakan wajib diisi.': '必须填写损坏说明。',
  'Aset pengganti harus berasal dari aset belum digunakan.': '替换资产必须是未使用的资产。', 'Aset pengganti tersebut sudah dipakai oleh aset rusak lain.': '该替换资产已用于其他损坏的资产。',
  'Akun ini tidak memiliki akses ke modul tersebut.': '此账户无权访问该模块。', 'Silakan masuk terlebih dahulu.': '请先登录。', 'Data terlalu besar.': '数据过大。', 'Format data tidak valid.': '数据格式无效。', 'Endpoint tidak ditemukan.': '未找到接口。',
});