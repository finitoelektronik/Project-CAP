// Mengubah paragraf deskripsi produk (.docx dari folder produk) menjadi entri tanya-jawab per bagian.
// Murni (tanpa fs/database). Struktur docx tidak seragam, jadi aturannya longgar:
// - paragraf pertama (dan baris bebas sebelum judul) = deskripsi; baris "NOTED/NOTE :" ikut deskripsi;
// - judul bagian: KEUNGGULAN, SPESIFIKASI, KELENGKAPAN / ISI DALAM KEMASAN, FUNGSI, CARA PASANG, "Ukuran vesa";
// - baris "Kunci : nilai" atau ukuran/beban/berat/dimensi di luar bagian = spesifikasi;
// - baris berisi kode produk lain (mis. "CFX1450" di docx CF2660) memulai blok produk lain → dilewati
//   karena produk itu punya folder sendiri;
// - kebijakan toko (pengiriman, jam admin, klaim garansi) dikumpulkan terpisah agar disimpan sekali.

export const canonicalCode = value => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const CODE_LINE = /^[A-Za-z]{1,5}[\s-]?\d{2,4}[A-Za-z]{0,3}(?:-\d{1,2})?$/;

const POLICY = {
  pengiriman: /pengiriman ekspedisi|pesanan (?:sebelum|di ?atas|setelah) pukul|dikirim di hari/i,
  admin: /admin akan membalas|chat akan dibalas/i,
  garansi: /syarat klaim garansi|garansi hangus/i,
};
const DROP = /^(produk 100% original bergaransi|membeli berarti sudah membaca|happy shopping)/i;
const POLICY_HEADING = /^(pengiriman|chat dan komplain|klaim garansi)\s*:?\s*$/i;

const HEADINGS = [
  ['keunggulan', /^(keunggulan|kelebihan)(\s+produk)?\s*:?$/i],
  ['spesifikasi', /^(spesifikasi|spesifikasi produk|spek)\s*:?$/i],
  ['kelengkapan', /^(kelengkapan(\s+produk)?|isi dalam kemasan|isi kemasan|isi paket)\s*:?$/i],
  ['fungsi', /^fungsi\s*:?$/i],
  ['cara_pasang', /^(cara pasang|cara pemasangan|cara pakai)\s*:?$/i],
  ['vesa', /^ukuran vesa\s*:?$/i],
  ['note', /^(note|noted|catatan)\s*:?$/i],
];
const SPEC_LINE = /^(ukuran|beban|berat|dimensi|ketebalan|kemiringan|rentang)\b/i;

export function productCategory(topFolder, intro) {
  const top = String(topFolder || ''), text = String(intro || '');
  if (/bracket/i.test(top) || /bracket|braket/i.test(text.slice(0, 80))) return { label: 'bracket TV', words: 'bracket braket tv dinding' };
  if (/set top box/i.test(text.slice(0, 60))) return { label: 'set top box (STB)', words: 'set top box stb' };
  if (/dongle/i.test(text.slice(0, 40))) return { label: 'dongle WiFi', words: 'dongle wifi' };
  if (/^adaptor/i.test(text)) return { label: 'adaptor booster antena', words: 'adaptor booster antena' };
  if (/penguat|booster/i.test(text.slice(0, 40))) return { label: 'booster penguat sinyal antena', words: 'booster penguat sinyal' };
  return { label: 'antena TV digital', words: 'antena tv digital' };
}

// paragraphs: string[] dari readDocx. code: nama folder produk (kode utama). topFolder: folder kategori.
// Hasil: { code, aliases, category, entries: [{ key, question, answer }], policies: { pengiriman: [], admin: [], garansi: [] }, skippedBlocks: [] }
export function productEntries(paragraphs, { code, topFolder = '' } = {}) {
  const lines = paragraphs.flatMap(text => String(text).split('\n')).map(line => line.replace(/^["“”\s]+/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const own = canonicalCode(code);
  const sections = { deskripsi: [], note: [], keunggulan: [], spesifikasi: [], kelengkapan: [], fungsi: [], cara_pasang: [], vesa: [] };
  const policies = { pengiriman: [], admin: [], garansi: [] };
  const aliases = new Set(), skippedBlocks = [];
  let section = 'deskripsi', otherBlock = '', seenHeading = false;
  lines.forEach((line, index) => {
    if (DROP.test(line) || POLICY_HEADING.test(line)) return;
    const policy = Object.entries(POLICY).find(([, pattern]) => pattern.test(line));
    if (policy) { if (!policies[policy[0]].includes(line)) policies[policy[0]].push(line); return; }
    // Baris kode produk tersendiri (mis. "CFX1450", "TB-2060"): blok produk ini atau produk lain.
    if (CODE_LINE.test(line) && index > 0) {
      const lineCode = canonicalCode(line);
      otherBlock = lineCode === own ? '' : line;
      if (otherBlock && !skippedBlocks.includes(line)) skippedBlocks.push(line);
      if (!otherBlock) section = 'spesifikasi';
      return;
    }
    if (otherBlock) return;
    const heading = HEADINGS.find(([, pattern]) => pattern.test(line));
    if (heading) { section = heading[0]; seenHeading = true; return; }
    const noted = line.match(/^(?:noted?|catatan)\s*:\s*(.*)$/i);
    if (noted) { sections.note.push(noted[1]); return; }
    const tipe = line.match(/^(?:tipe|type)\s*:\s*(.+)$/i);
    if (tipe && /^[a-z]{1,5}\d{2,4}[a-z0-9]{0,4}$/.test(canonicalCode(tipe[1]))) aliases.add(tipe[1].trim());
    if (/^ukuran vesa\s*:/i.test(line)) { sections.vesa.push(line.replace(/^ukuran vesa\s*:\s*/i, '')); return; }
    if (section === 'vesa' && /\s:\s|:\s/.test(line)) section = 'spesifikasi';
    if (section === 'deskripsi' && index > 0 && (/\S\s*:\s*\S/.test(line) || SPEC_LINE.test(line))) section = 'spesifikasi';
    // Baris "Tipe X dapat …" setelah deskripsi pembuka tetap deskripsi bila belum ada judul.
    if (section === 'spesifikasi' && !seenHeading && !/:/.test(line) && !SPEC_LINE.test(line)) { sections.deskripsi.push(line); return; }
    sections[section].push(line);
  });

  const display = String(code || '').trim();
  const category = productCategory(topFolder, sections.deskripsi[0] || '');
  const aliasCodes = [...aliases].filter(alias => canonicalCode(alias) !== own);
  const names = [display, ...aliasCodes.map(alias => alias.replace(/\s+/g, ''))];
  const entries = [];
  const add = (key, questions, answer) => {
    if (!String(answer || '').trim()) return;
    const variants = [...new Set(questions.flatMap(template => names.map(name => template.replace(/\{k\}/g, name).replace(/\{c\}/g, category.label))))];
    entries.push({ key, question: variants.join('\n').slice(0, 1000), answer: answer.trim().slice(0, 4000) });
  };
  const bullet = list => list.map(line => /^[-•\d]/.test(line) ? line : `- ${line}`).join('\n');

  const notes = sections.note;
  add('deskripsi', ['{k} itu {c} apa', 'apa itu {k}', 'info {k}', 'produk {k}', '{c} {k}'],
    [sections.deskripsi.join('\n'), notes.length ? `Catatan: ${notes.join('; ')}` : ''].filter(Boolean).join('\n\n'));
  if (sections.keunggulan.length) add('keunggulan', ['keunggulan {k}', 'kelebihan {k}', 'kenapa pilih {k}'], `Keunggulan ${display}:\n${bullet(sections.keunggulan)}`);
  if (sections.spesifikasi.length) add('spesifikasi', ['spesifikasi {k}', 'spek {k}', 'detail {k}', 'ukuran dimensi {k}'], `Spesifikasi ${display}:\n${bullet(sections.spesifikasi)}`);
  if (sections.kelengkapan.length) add('kelengkapan', ['kelengkapan {k}', 'isi paket {k}', 'isi kemasan {k}', 'dapat apa saja beli {k}'], `Isi paket ${display}:\n${bullet(sections.kelengkapan)}`);
  if (sections.fungsi.length) add('fungsi', ['fungsi {k}', 'kegunaan {k}', '{k} untuk apa'], [...new Set(sections.fungsi)].join('\n'));
  if (sections.cara_pasang.length) add('cara_pasang', ['cara pasang {k}', 'cara pemasangan {k}', 'cara pakai {k}'], `Cara pasang ${display}:\n${sections.cara_pasang.join('\n')}`);

  // Jawaban khusus dari isi bagian.
  const all = [...sections.deskripsi, ...notes, ...sections.spesifikasi];
  const tvLines = [...notes, ...sections.deskripsi].filter(line => /untuk\s+\d+\s*tv|\d+\s*tv sekaligus/i.test(line));
  const ownTv = tvLines.find(line => canonicalCode(line).includes(own)) || (tvLines.length === 1 ? tvLines[0] : '');
  const tvCount = ownTv.match(/untuk\s+(\d+)\s*tv/i)?.[1] || ownTv.match(/(\d+)\s*tv sekaligus/i)?.[1];
  if (tvCount) add('jumlah_tv', ['{k} untuk berapa tv', '{k} bisa untuk berapa tv', '{k} bisa buat 2 tv', '{k} bisa dipakai berapa tv'], `${display} dapat digunakan untuk ${tvCount} TV.`);
  if (sections.vesa.length) add('vesa', ['ukuran vesa {k}', 'vesa {k}', 'lubang baut tv {k}'], `Ukuran VESA ${display}:\n${sections.vesa.join('\n')}`);
  const load = all.find(line => /beban\s*(max|maks)/i.test(line));
  if (load) add('beban', ['beban maksimal {k}', '{k} kuat berapa kg', 'berat tv maksimal {k}', 'kapasitas {k}'], `${display}: ${load}.`);
  const tvSize = all.find(line => /ukuran tv/i.test(line));
  if (tvSize) add('ukuran_tv', ['{k} untuk tv berapa inch', 'ukuran tv {k}', '{k} cocok tv berapa inci'], `${display}: ${tvSize}.`);
  const range = all.find(line => /jarak penangkap|lebar penangkap|beam width|jangkauan/i.test(line));
  if (range) add('jangkauan', ['jarak jangkauan {k}', '{k} jangkauan berapa km', 'jarak tangkap sinyal {k}'], `${display}: ${range}.`);

  return { code: display, aliases: aliasCodes, category: category.label, entries, policies, skippedBlocks };
}

// Kebijakan toko gabungan dari banyak berkas → entri umum (sekali saja).
export function policyEntries(groups) {
  const lines = { pengiriman: [], admin: [], garansi: [] };
  for (const group of groups) for (const name of Object.keys(lines)) for (const line of group?.[name] || []) if (!lines[name].includes(line)) lines[name].push(line);
  const out = [];
  if (lines.pengiriman.length) out.push({ key: 'kebijakan:pengiriman', question: ['Jadwal pengiriman', 'kapan barang dikirim', 'pesan hari ini dikirim kapan', 'kalau pesan jam 2 dikirim hari ini', 'batas jam pengiriman hari ini', 'hari minggu ada pengiriman', 'kirim hari apa saja'].join('\n'), answer: lines.pengiriman.join('\n') });
  if (lines.admin.length) out.push({ key: 'kebijakan:admin', question: ['Jam kerja admin', 'jam admin', 'admin balas jam berapa', 'jam operasional chat', 'kapan chat dibalas', 'kok chat belum dibalas'].join('\n'), answer: lines.admin.join('\n') });
  if (lines.garansi.length) out.push({ key: 'kebijakan:garansi', question: ['Syarat klaim garansi', 'cara klaim garansi', 'garansi hangus', 'perlu video unboxing'].join('\n'), answer: lines.garansi.join('\n') });
  return out;
}
