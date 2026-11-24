// Mesin jawab Chatbot tanpa AI: normalisasi Bahasa Indonesia + pencocokan BM25.
// Berkas ini murni (tanpa database) agar mudah diuji terpisah.

// Singkatan & ejaan chat yang umum → kata baku. Nilai boleh berisi spasi (dipecah jadi beberapa kata).
export const SLANG = {
  brp: 'berapa', brapa: 'berapa', berapaan: 'berapa', brpa: 'berapa',
  gmn: 'bagaimana', gmna: 'bagaimana', gimana: 'bagaimana', gmana: 'bagaimana', bgmn: 'bagaimana', bagaimanakah: 'bagaimana', gimna: 'bagaimana',
  knp: 'kenapa', napa: 'kenapa', mengapa: 'kenapa', kpn: 'kapan', kapankah: 'kapan',
  dmn: 'mana', dimana: 'mana', dimanakah: 'mana', kmn: 'mana', kemana: 'mana', drmn: 'mana', darimana: 'mana',
  yg: 'yang', dgn: 'dengan', dg: 'dengan', utk: 'untuk', untk: 'untuk', bwt: 'untuk', buat: 'untuk',
  tdk: 'tidak', gak: 'tidak', ga: 'tidak', gk: 'tidak', nggak: 'tidak', ngga: 'tidak', enggak: 'tidak', engga: 'tidak', ndak: 'tidak', tak: 'tidak',
  bs: 'bisa', bsa: 'bisa', sy: 'saya', sya: 'saya', aku: 'saya', gw: 'saya', gue: 'saya', ane: 'saya', km: 'kamu', kmu: 'kamu',
  blm: 'belum', blum: 'belum', udh: 'sudah', udah: 'sudah', sdh: 'sudah', dah: 'sudah', uda: 'sudah',
  jg: 'juga', jga: 'juga', krn: 'karena', karna: 'karena', krna: 'karena', tp: 'tapi', tpi: 'tapi', tapi: 'tetapi',
  sm: 'sama', sma: 'sama', trs: 'terus', lg: 'lagi', lgi: 'lagi', aja: 'saja', aj: 'saja', ajah: 'saja', bgt: 'banget',
  hrg: 'harga', hrga: 'harga', ongkir: 'ongkos kirim', ongkoskirim: 'ongkos kirim', cod: 'bayar ditempat',
  tlp: 'telepon', telp: 'telepon', tlpn: 'telepon', telpon: 'telepon', nelpon: 'telepon', wa: 'whatsapp', whatsap: 'whatsapp',
  no: 'nomor', nmr: 'nomor', nomer: 'nomor', rek: 'rekening', norek: 'nomor rekening', alamt: 'alamat', almt: 'alamat',
  brg: 'barang', brng: 'barang', pesen: 'pesan', psn: 'pesan', order: 'pesan', orderan: 'pesanan', pemesanan: 'pesan',
  min: 'admin', mimin: 'admin', minn: 'admin',
  thx: 'terima kasih', thanks: 'terima kasih', makasih: 'terima kasih', mksh: 'terima kasih', makasi: 'terima kasih', trims: 'terima kasih', trimakasih: 'terima kasih',
  bkn: 'bukan', sblm: 'sebelum', stlh: 'setelah', sesudah: 'setelah', skrg: 'sekarang', skrng: 'sekarang', skarang: 'sekarang',
  kalo: 'kalau', klo: 'kalau', kl: 'kalau', klau: 'kalau', pake: 'pakai', pakek: 'pakai', emg: 'memang', emang: 'memang',
  tau: 'tahu', tw: 'tahu', dpt: 'dapat', dapet: 'dapat', ad: 'ada', cm: 'cuma', cuman: 'cuma', hrs: 'harus', msh: 'masih', masi: 'masih',
  bnyk: 'banyak', byk: 'banyak', sampe: 'sampai', smp: 'sampai', ampe: 'sampai', nyampe: 'sampai', bener: 'benar', bnr: 'benar',
  dr: 'dari', dri: 'dari', pgn: 'ingin', pengen: 'ingin', pingin: 'ingin', kirain: 'kira', gratisan: 'gratis',
  jgn: 'jangan', jngn: 'jangan', tgl: 'tanggal', tggl: 'tanggal', bln: 'bulan', thn: 'tahun', hr: 'hari', mgg: 'minggu', mnt: 'menit', dtk: 'detik',
  kirim: 'kirim', pengiriman: 'kirim', dikirim: 'kirim', ngirim: 'kirim', kiriman: 'kirim',
  bayar: 'bayar', pembayaran: 'bayar', dibayar: 'bayar', transfer: 'transfer', tf: 'transfer', trf: 'transfer', trnsfr: 'transfer',
  buka: 'buka', bukak: 'buka', tutup: 'tutup', operasional: 'buka', retur: 'retur', return: 'retur', refund: 'refund',
  garansi: 'garansi', grnsi: 'garansi', warranty: 'garansi', servis: 'servis', service: 'servis', srvs: 'servis',
  ready: 'tersedia', redi: 'tersedia', ready_stok: 'tersedia', stock: 'stok', stoknya: 'stok',
};

// Kata henti: sapaan, partikel, dan kata umum yang tidak membedakan pertanyaan.
export const STOPWORDS = new Set(`yang dan di ke dari ini itu untuk dengan pada atau juga saya kamu anda kami kita kalian dia mereka adalah akan
  ya iya yah yaa ok oke okay sip sih dong deh kok nih tuh lho loh kan kah lah pun nya mah tah
  kak kakak ka gan agan sis sist bro bos boss bang abang mas mbak mba pak bapak bu ibu om tante admin cs
  halo hallo hai hay hi hello helo hey permisi assalamualaikum assalamu alaikum salam selamat
  mohon tolong minta mau ingin bisa boleh apa apakah gitu begitu begini aja saja banget sekali sangat
  terima kasih info informasi tanya nanya bertanya dibantu bantu setelah sebelum sesudah ketika saat waktu`.split(/\s+/).filter(Boolean));

// Partikel akhir dipangkas hanya bila sisa katanya cukup panjang: -nya ≥ 3 huruf (harganya → harga),
// -lah/-kah/-pun ≥ 5 huruf (walaupun → walau) sehingga kata dasar seperti setelah, sekolah, masalah,
// salah, telah, olah, kalah, langkah tidak terpotong. Kata dasar panjang yang berakhiran sama dikecualikan.
const SUFFIX_MIN = [['nya', 3], ['lah', 5], ['kah', 5], ['pun', 5]];
export const STEM_EXCEPTIONS = new Set(`setelah sebelah sekolah masalah salah telah olah kalah bersalah kesalah mengolah pengolah diolah terolah
  musyawarah sejarah sedekah berkah nikah langkah tingkah melangkah melangkahkan penyanyi hanya punya tanya bertanya karunia
  ampun rumpun himpun berhimpun kampun`.split(/\s+/).filter(Boolean));

// Kata tanya & negasi tetap dicari, tetapi bobotnya setengah: "ga" di "bisa cod ga" sering hanya pengisi.
export const WEAK_WORDS = new Set(['tidak', 'berapa', 'bagaimana', 'kapan', 'mana', 'kenapa', 'belum', 'sudah']);

function stem(word) {
  if (STEM_EXCEPTIONS.has(word)) return word;
  for (const [suffix, min] of SUFFIX_MIN) {
    if (word.endsWith(suffix) && word.length - suffix.length >= min) return word.slice(0, -suffix.length);
  }
  return word;
}

// Huruf kecil, tanpa aksen & tanda baca, huruf berulang dirapikan (mantaaap → mantap).
export function normalizeText(text) {
  return String(text ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/(\d)[.,](\d)/g, '$1$2')
    // Kode produk bertanda hubung jadi satu token: EL-101-1 → el1011, ID-300 → id300, F18C-2 → f18c2.
    .replace(/\b([a-z]{1,5})-(\d{2,4}[a-z]{0,3})\b/g, '$1$2')
    .replace(/\b([a-z]{1,5}\d{2,4}[a-z]{0,3})-(\d{1,2})\b/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/([a-z])\1{2,}/g, '$1')
    .trim();
}

// Daftar kata (token) setelah singkatan diganti, kata henti dibuang, dan imbuhan akhir dipangkas.
// Kode produk: 1–5 huruf + 2–4 angka (+ huruf/angka), mis. f16c, el1011, cf1442, fad600z, id300.
export const isCode = token => /^[a-z]{1,5}\d{2,4}[a-z0-9]{0,4}$/.test(token);

// Kode yang ditulis terpisah ("f 16c", "el 101 1", "fad 888 lm") disatukan bila hasilnya ada di kosakata.
function joinCodes(words, vocab) {
  if (!vocab) return words;
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i], next = words[i + 1], third = words[i + 2];
    if (/^[a-z]{1,5}$/.test(word) && /^\d{1,4}[a-z]{0,3}$/.test(next || '')) {
      if (third && /^(\d{1,2}|[a-z]{1,3})$/.test(third) && vocab.has(word + next + third)) { out.push(word + next + third); i += 2; continue; }
      if (vocab.has(word + next)) { out.push(word + next); i += 1; continue; }
    }
    out.push(word);
  }
  return out;
}

// vocab (opsional, Map/Set kosakata indeks) dipakai untuk menyatukan kode produk yang ditulis berspasi.
export function tokenize(text, vocab = null) {
  const out = [];
  for (const raw of joinCodes(normalizeText(text).split(' '), vocab)) {
    if (!raw) continue;
    let word = raw;
    // Kata ulang dengan angka 2 (barang2 → barang).
    if (/^[a-z]{3,}2$/.test(word)) word = word.slice(0, -1);
    const direct = SLANG[word] ?? SLANG[stem(word)];
    const parts = direct ? direct.split(' ') : [word];
    for (const part of parts) {
      if (STOPWORDS.has(part)) continue;
      const stemmed = stem(part);
      const mapped = SLANG[stemmed] && !SLANG[stemmed].includes(' ') ? SLANG[stemmed] : stemmed;
      if (!mapped || STOPWORDS.has(mapped)) continue;
      if (mapped.length < 2 && !/^\d$/.test(mapped)) continue;
      out.push(mapped);
    }
  }
  return out;
}

// Jarak edit ≤ 1 (salah ketik satu huruf: tambah, hapus, ganti, atau tukar dua huruf berdampingan).
function withinOneEdit(a, b) {
  if (a === b) return true;
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (la === lb) {
    let diff = [];
    for (let i = 0; i < la; i++) if (a[i] !== b[i]) { diff.push(i); if (diff.length > 2) return false; }
    if (diff.length === 1) return true;
    return diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]];
  }
  const [s, l] = la < lb ? [a, b] : [b, a];
  let i = 0, j = 0, skipped = false;
  while (i < s.length && j < l.length) {
    if (s[i] === l[j]) { i++; j++; continue; }
    if (skipped) return false;
    skipped = true; j++;
  }
  return true;
}

const K1 = 1.2, B = 0.75, QUESTION_WEIGHT = 2;

// entries: [{ id, question, answer, ... }]. Pertanyaan boleh berisi beberapa variasi (satu per baris).
export function buildIndex(entries) {
  const docs = [], df = new Map();
  for (const entry of entries) {
    const variants = String(entry.question || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => tokenize(line)).filter(tokens => tokens.length);
    const questionTokens = variants.flat();
    const answerTokens = tokenize(entry.answer);
    const tf = new Map();
    for (const token of questionTokens) tf.set(token, (tf.get(token) || 0) + QUESTION_WEIGHT);
    for (const token of answerTokens) tf.set(token, (tf.get(token) || 0) + 1);
    if (!tf.size) continue;
    for (const token of tf.keys()) df.set(token, (df.get(token) || 0) + 1);
    docs.push({ entry, tf, length: questionTokens.length * QUESTION_WEIGHT + answerTokens.length, variants: variants.map(tokens => new Set(tokens)), questionSet: new Set(questionTokens), hasQuestion: variants.length > 0, codes: new Set(questionTokens.filter(isCode)) });
  }
  const N = docs.length;
  const avgLength = N ? docs.reduce((sum, doc) => sum + doc.length, 0) / N : 1;
  const idf = token => { const n = df.get(token) || 0; return Math.log(1 + (N - n + 0.5) / (n + 0.5)); };
  return { docs, df, N, avgLength, idf, vocabulary: [...df.keys()] };
}

// Kata pertanyaan yang tidak dikenal dicoba dipadankan ke kosakata pengetahuan (salah ketik satu huruf).
function resolveTokens(index, tokens) {
  const resolved = [];
  for (const token of tokens) {
    if (index.df.has(token) || token.length < 5 || /\d/.test(token)) { resolved.push({ token, original: token }); continue; }
    const near = index.vocabulary.filter(word => word.length >= 4 && withinOneEdit(word, token)).sort((a, b) => (index.df.get(b) || 0) - (index.df.get(a) || 0))[0];
    resolved.push({ token: near || token, original: token, corrected: Boolean(near) });
  }
  return resolved;
}

const round = value => Math.round(value * 1000) / 1000;

// Hasil: { tokens, candidates: [{ entry, score, bm25, matched }] } diurutkan dari skor tertinggi.
// score (0–1) = seberapa banyak kata penting pertanyaan (berbobot IDF) ditemukan di entri,
// terutama di bagian pertanyaan entri; dipakai untuk ambang jawab.
export function search(index, text, limit = 3) {
  const resolved = resolveTokens(index, tokenize(text, index.df));
  const unique = [...new Map(resolved.map(item => [item.token, item])).values()];
  if (!unique.length || !index.N) return { tokens: unique, candidates: [] };
  // Kata yang sama sekali tidak ada di pengetahuan (mis. nama kota) tetap mengurangi skor, tetapi hanya
  // setengah bobot kata langka, supaya "antena untuk daerah jogja" masih cocok dengan "siaran di daerah saya".
  const unknownWeight = index.idf('\u0000') * 0.5;
  // Kode produk berbobot 3× (juga kode yang tidak dikenal, agar produk yang tidak ada tidak dijawab dengan produk lain).
  const weight = new Map(unique.map(item => [item.token, (index.df.has(item.token) ? index.idf(item.token) * (item.corrected ? 0.8 : 1) : unknownWeight)
    * (WEAK_WORDS.has(item.token) ? 0.5 : 1) * (isCode(item.token) ? 3 : 1)]));
  const queryCodes = unique.map(item => item.token).filter(token => isCode(token) && index.df.has(token));
  const totalWeight = [...weight.values()].reduce((sum, value) => sum + value, 0) || 1;
  const results = [];
  for (const doc of index.docs) {
    let bm25 = 0, covered = 0, inQuestion = 0;
    const matched = [];
    for (const [token, w] of weight) {
      const tf = doc.tf.get(token);
      if (!tf) continue;
      matched.push(token);
      covered += w;
      if (doc.questionSet.has(token)) inQuestion += w;
      bm25 += index.idf(token) * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * doc.length / index.avgLength));
    }
    if (!matched.length) continue;
    const coverAll = covered / totalWeight;
    let score;
    if (doc.hasQuestion) {
      // Variasi pertanyaan terbaik: berapa bagian pertanyaan pengguna tercakup dan berapa bagian variasi itu terpakai.
      let best = 0;
      for (const variant of doc.variants) {
        let hit = 0, own = 0;
        for (const [token, w] of weight) if (variant.has(token)) hit += w;
        for (const token of variant) own += index.idf(token);
        let ownHit = 0;
        for (const token of variant) if (weight.has(token)) ownHit += index.idf(token);
        const value = 0.7 * (hit / totalWeight) + 0.3 * (own ? ownHit / own : 0);
        if (value > best) best = value;
      }
      score = 0.65 * best + 0.35 * coverAll;
    } else {
      score = 0.85 * coverAll;
    }
    // Entri milik produk lain (pertanyaannya memuat kode lain, bukan kode yang ditanyakan) diturunkan jauh.
    if (queryCodes.length && doc.codes.size && !queryCodes.some(code => doc.codes.has(code))) score *= 0.35;
    results.push({ entry: doc.entry, score: round(Math.min(1, score)), bm25: round(bm25), matched, question_match: round(inQuestion / totalWeight) });
  }
  results.sort((a, b) => b.score - a.score || b.bm25 - a.bm25);
  return { tokens: unique, candidates: results.slice(0, limit) };
}

// ---------------- Impor pengetahuan ----------------
const MAX_QUESTION = 1000, MAX_ANSWER = 4000;
const clip = (value, max) => String(value ?? '').trim().slice(0, max);
// Markdown → gaya WhatsApp (**tebal** → *tebal*), tanpa tanda judul.
const tidy = text => String(text ?? '').replace(/\*\*(.+?)\*\*/g, '*$1*').replace(/__(.+?)__/g, '_$1_').replace(/^#{1,6}\s+/gm, '').replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
const pair = (question, answer) => ({ question: clip(tidy(question), MAX_QUESTION), answer: clip(tidy(answer), MAX_ANSWER) });

const Q_LINE = /^\s*(?:T|Q|P|Tanya|Pertanyaan|Question)\s*[:.)-]\s*(.*)$/i;
const A_LINE = /^\s*(?:J|A|Jawab|Jawaban|Answer)\s*[:.)-]\s*(.*)$/i;

function parseQaText(text) {
  const entries = [];
  let questions = [], answer = null, ignored = 0;
  const flush = () => { if (questions.length && answer !== null && answer.join('\n').trim()) entries.push(pair(questions.join('\n'), answer.join('\n'))); questions = []; answer = null; };
  for (const line of String(text).split(/\r?\n/)) {
    const q = line.match(Q_LINE), a = line.match(A_LINE);
    if (q) { if (answer !== null) flush(); questions.push(q[1]); continue; }
    if (a && questions.length) { answer = [...(answer || []), a[1]]; continue; }
    if (answer !== null) { answer.push(line); continue; }
    if (questions.length && line.trim()) { questions[questions.length - 1] += ` ${line.trim()}`; continue; }
    if (line.trim()) ignored++;
  }
  flush();
  return { entries, ignored };
}

function parseParagraphs(text) {
  const entries = [];
  let heading = '';
  for (const block of String(text).replace(/\r/g, '').split(/\n\s*\n/)) {
    const lines = block.split('\n').filter(line => line.trim());
    if (!lines.length) continue;
    const head = lines[0].match(/^\s*#{1,6}\s+(.*)$/);
    if (head) {
      heading = head[1].trim();
      const rest = lines.slice(1).join('\n');
      if (rest.trim()) entries.push(pair(heading, rest));
      continue;
    }
    entries.push(pair(heading, lines.join('\n')));
  }
  return { entries: entries.filter(entry => entry.answer), ignored: 0 };
}

export function parseCsv(text) {
  const source = String(text).replace(/^﻿/, '');
  const firstLine = source.split(/\r?\n/, 1)[0] || '';
  const delimiter = [';', '\t', ','].map(char => [char, firstLine.split(char).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') { cell += '"'; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === delimiter) { row.push(cell); cell = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += char;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(cells => cells.some(value => value.trim()));
}

function parseCsvEntries(text) {
  const rows = parseCsv(text);
  if (!rows.length) return { entries: [], ignored: 0 };
  const header = rows[0].map(value => value.trim().toLowerCase());
  let qi = header.findIndex(value => /^(pertanyaan|question|tanya|t|q)$/.test(value) || /pertanyaan|question/.test(value));
  let ai = header.findIndex(value => /^(jawaban|answer|jawab|j|a)$/.test(value) || /jawaban|answer/.test(value));
  let body = rows;
  if (qi >= 0 || ai >= 0) body = rows.slice(1);
  if (qi < 0 && ai < 0) { qi = rows[0].length > 1 ? 0 : -1; ai = rows[0].length > 1 ? 1 : 0; }
  if (ai < 0) ai = qi === 0 ? 1 : 0;
  let ignored = 0;
  const entries = [];
  for (const cells of body) {
    const question = qi >= 0 ? cells[qi] || '' : '', answer = cells[ai] || '';
    if (!answer.trim()) { ignored++; continue; }
    entries.push(pair(question.split(/\s*\|\s*/).join('\n'), answer));
  }
  return { entries, ignored };
}

function parseJsonEntries(text) {
  let data;
  try { data = JSON.parse(String(text).replace(/^﻿/, '')); } catch (error) { throw new Error(`JSON tidak valid: ${error.message}`); }
  const list = Array.isArray(data) ? data : (data?.entries || data?.data || data?.knowledge || data?.pengetahuan || data?.items || data?.faq);
  if (!Array.isArray(list)) throw new Error('JSON harus berupa daftar, mis. [{"pertanyaan":"…","jawaban":"…"}].');
  let ignored = 0;
  const entries = [];
  for (const item of list) {
    if (typeof item === 'string') { if (item.trim()) entries.push(pair('', item)); else ignored++; continue; }
    if (!item || typeof item !== 'object') { ignored++; continue; }
    let question = item.question ?? item.pertanyaan ?? item.tanya ?? item.q ?? item.T ?? item.questions ?? item.variasi ?? '';
    if (Array.isArray(question)) question = question.join('\n');
    const answer = item.answer ?? item.jawaban ?? item.jawab ?? item.a ?? item.J ?? item.text ?? item.isi ?? '';
    if (!String(answer).trim()) { ignored++; continue; }
    entries.push(pair(question, answer));
  }
  return { entries, ignored };
}

// format: 'auto' | 'qa' | 'paragraph' | 'csv' | 'json'. fileName membantu menebak format.
export const TEXT_EXTENSIONS = ['txt', 'md', 'csv', 'json'];

// Isi biner (arsip ZIP/.xlsx/.docx, PDF, gambar) yang terbaca sebagai teks: byte NUL, tanda "PK\x03\x04"/"%PDF",
// atau banyak karakter pengganti U+FFFD. Mengembalikan alasan, atau '' bila tampak seperti teks biasa.
export function binaryReason(text) {
  const source = String(text ?? '');
  if (/^PK\u0003\u0004/.test(source) || /^PK[\u0005\u0007]/.test(source)) return 'berkas arsip ZIP (mis. .xlsx/.docx)';
  if (/^%PDF-/.test(source)) return 'berkas PDF';
  if (source.includes('\u0000')) return 'berisi byte NUL';
  const sample = source.slice(0, 200_000);
  const replacement = (sample.match(/�/g) || []).length;
  if (replacement >= 10 && replacement / Math.max(1, sample.length) > 0.01) return 'banyak karakter tidak terbaca (U+FFFD)';
  const control = (sample.match(/[\u0001-\u0008\u000E-\u001F]/g) || []).length;
  if (control >= 10 && control / Math.max(1, sample.length) > 0.01) return 'banyak karakter kontrol';
  return '';
}

export function parseKnowledge(text, { format = 'auto', fileName = '' } = {}) {
  const source = String(text ?? '');
  if (!source.trim()) throw new Error('Teks pengetahuan kosong.');
  const ext = (String(fileName).match(/\.([a-z0-9]+)$/i)?.[1] || '').toLowerCase();
  if (fileName && !TEXT_EXTENSIONS.includes(ext)) throw new Error(`Format berkas ${ext ? `.${ext}` : 'tanpa ekstensi'} tidak didukung. Gunakan .xlsx, .txt, .md, .csv, atau .json.`);
  const binary = binaryReason(source);
  if (binary) throw new Error(`Isi tidak dapat diimpor sebagai teks: ${binary}. Untuk Excel, unggah berkas .xlsx; format lain gunakan .txt, .md, .csv, atau .json.`);
  let kind = format;
  if (kind === 'auto') {
    if (ext === 'json' || /^\s*[[{]/.test(source)) kind = 'json';
    else if (ext === 'csv') kind = 'csv';
    else kind = source.split(/\r?\n/).some(line => Q_LINE.test(line)) && source.split(/\r?\n/).some(line => A_LINE.test(line)) ? 'qa' : 'paragraph';
  }
  let result;
  if (kind === 'json') result = parseJsonEntries(source);
  else if (kind === 'csv') result = parseCsvEntries(source);
  else if (kind === 'qa') result = parseQaText(source);
  else if (kind === 'paragraph') result = parseParagraphs(source);
  else throw new Error('Format impor tidak dikenal.');
  return { format: kind, ...result };
}
