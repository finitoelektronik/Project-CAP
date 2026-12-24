// Membaca baris transaksi dari hasil OCR (Tesseract TSV) gambar Rekap Kas Harian.
const MONTHS = { januari: '01', februari: '02', maret: '03', april: '04', mei: '05', juni: '06', juli: '07', agustus: '08', september: '09', oktober: '10', november: '11', desember: '12' };
const MONTH_NAMES = Object.keys(MONTHS).join('|');
const DATE = new RegExp(`\\b([0-3o]\\d?)\\s*(${MONTH_NAMES})\\s*(20\\d{2})\\b`, 'i');
const RUPIAH = /\brp\.?\s*(\d{1,3}(?:[.\s]\d{3})+|\d{4,})\b/ig;

function categoryOf(description) {
  if (/bpjs|gaji|upah/i.test(description)) return 'gaji';
  if (/mata\s*bor|perkakas|alat|perawatan/i.test(description)) return 'gudang';
  if (/paket|kirim|ekspedisi|ongkir/i.test(description)) return 'ekspedisi';
  return 'lainnya';
}

// Kata (level 5) disatukan per baris lalu diurutkan dari kiri ke kanan.
function linesOf(tsv) {
  const lines = new Map();
  for (const row of String(tsv || '').split(/\r?\n/).slice(1)) {
    const columns = row.split('\t');
    if (columns.length < 12 || columns[0] !== '5' || !columns[11]?.trim()) continue;
    const key = columns.slice(1, 5).join('-');
    if (!lines.has(key)) lines.set(key, []);
    lines.get(key).push({ left: Number(columns[6]) || 0, text: columns[11].trim() });
  }
  return [...lines.values()].map(words => words.sort((a, b) => a.left - b.left).map(word => word.text).join(' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function dateOf(line) {
  const match = line.match(DATE);
  if (!match) return '';
  const day = match[1].replace(/o/ig, '0');
  return Number(day) > 0 && Number(day) <= 31 ? `${match[3]}-${MONTHS[match[2].toLowerCase()]}-${day.padStart(2, '0')}` : '';
}

function amountOf(line) {
  const amounts = [...line.matchAll(/(?:rp\.?\s*)?(\d{1,3}(?:[.\s]\d{3})+|\d{4,})\b/ig)].map(match => Number(match[1].replace(/[^\d]/g, ''))).filter(value => value > 0);
  return amounts.at(-1) || 0;
}

export function parseCashImage(tsv) {
  const items = [];
  for (const line of linesOf(tsv)) {
    const date = dateOf(line), amount = amountOf(line);
    if (!date || !amount || /\b(tanggal|keterangan|nominal|total|hari)\b/i.test(line)) continue;
    // Nominal dibuang dua kali: huruf I yang dibaca sebagai angka 1 dapat membentuk nominal baru.
    const rest = line.replace(DATE, '').replace(RUPIAH, '').replace(/[_\[|]/g, ' ').replace(/\bI\b/g, '1').replace(/\s+/g, ' ').replace(RUPIAH, '').trim();
    const fields = rest.match(/^(.+?)\s+(\d{1,3})\s+(.+)$/);
    const description = (fields ? fields[3] : rest).trim();
    if (description.length < 8 || !/[a-z]{2}/i.test(description) || /^rp\b/i.test(description)) continue;
    items.push({ transaction_date: date, category: categoryOf(description), other_category: 'Impor Rekap Kas Harian', person_name: fields ? fields[1].trim() : '', source_number: fields ? fields[2] : '', description, amount });
  }
  return items;
}
