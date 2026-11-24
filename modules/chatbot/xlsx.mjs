// Pembaca .xlsx minimal tanpa dependensi: ZIP dibuka dengan node:zlib, lalu workbook.xml,
// sharedStrings.xml, dan XML tiap sheet dibaca sebagai teks. Hanya nilai sel (bukan format) yang diambil.
import { inflateRawSync } from 'node:zlib';

const MAX_UNCOMPRESSED = 60 * 1024 * 1024;

const XLSX_PARTS = /^(xl\/workbook\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/sharedStrings\.xml|xl\/worksheets\/[^/]+\.xml)$/;

// Membuka arsip ZIP (xlsx/docx) dan mengembalikan isi berkas yang namanya cocok dengan pola `wanted`.
export function unzip(buffer, wanted = XLSX_PARTS, label = '.xlsx') {
  const files = new Map();
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65_557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error(`Berkas bukan ${label} yang valid (arsip ZIP tidak terbaca).`);
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16), total = 0;
  for (let n = 0; n < count; n++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error(`Struktur ${label} rusak.`);
    const method = buffer.readUInt16LE(offset + 10), compressed = buffer.readUInt32LE(offset + 20), size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28), extraLength = buffer.readUInt16LE(offset + 30), commentLength = buffer.readUInt16LE(offset + 32);
    const local = buffer.readUInt32LE(offset + 42), name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    offset += 46 + nameLength + extraLength + commentLength;
    if (!wanted.test(name)) continue;
    total += size;
    if (total > MAX_UNCOMPRESSED) throw new Error(`Isi ${label} terlalu besar.`);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + compressed);
    if (method === 0) files.set(name, data.toString('utf8'));
    else if (method === 8) files.set(name, inflateRawSync(data).toString('utf8'));
    else throw new Error(`Kompresi ${label} tidak didukung (metode ${method}).`);
  }
  return files;
}

export const decode = text => String(text).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (all, code) => {
  const lower = code.toLowerCase();
  if (lower === 'amp') return '&'; if (lower === 'lt') return '<'; if (lower === 'gt') return '>'; if (lower === 'quot') return '"'; if (lower === 'apos') return "'";
  return String.fromCodePoint(lower.startsWith('#x') ? parseInt(lower.slice(2), 16) : Number(lower.slice(1)));
});
const attr = (tag, name) => decode(tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? '');
// Gabungan semua <t> (teks kaya), tanpa teks fonetik <rPh>.
const textOf = xml => [...String(xml).replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(match => decode(match[1])).join('');
const columnIndex = ref => { let n = 0; for (const char of String(ref).replace(/\d+/g, '').toUpperCase()) n = n * 26 + char.charCodeAt(0) - 64; return n - 1; };

// Hasil: [{ name, rows: string[][] }] sesuai urutan sheet di workbook.
export function readXlsx(buffer) {
  const files = unzip(Buffer.from(buffer));
  const workbook = files.get('xl/workbook.xml');
  if (!workbook) throw new Error('Berkas .xlsx tidak berisi workbook.');
  const rels = new Map([...String(files.get('xl/_rels/workbook.xml.rels') || '').matchAll(/<(?:\w+:)?Relationship\b[^>]*>/g)].map(match => [attr(match[0], 'Id'), attr(match[0], 'Target')]));
  const shared = [...String(files.get('xl/sharedStrings.xml') || '').matchAll(/<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(match => textOf(match[1]));
  const sheets = [];
  for (const match of workbook.matchAll(/<(?:\w+:)?sheet\b[^>]*\/?>/g)) {
    const name = attr(match[0], 'name'), target = rels.get(attr(match[0], 'r:id')) || '';
    const path = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    const xml = files.get(path);
    if (!xml) continue;
    const rows = [];
    for (const rowMatch of xml.matchAll(/<(?:\w+:)?row\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
      const rowNumber = Number(attr(`<r ${rowMatch[1]}>`, 'r')) || rows.length + 1;
      const cells = [];
      for (const cell of rowMatch[2].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
        const head = `<c ${cell[1]}>`, body = cell[2] || '', type = attr(head, 't'), ref = attr(head, 'r');
        const value = body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1];
        let text = '';
        if (type === 's') text = shared[Number(value)] ?? '';
        else if (type === 'inlineStr') text = textOf(body);
        else if (value !== undefined) text = decode(value);
        cells[ref ? columnIndex(ref) : cells.length] = text;
      }
      rows[rowNumber - 1] = Array.from(cells, value => value ?? '');
    }
    sheets.push({ name, rows: Array.from(rows, value => value ?? []) });
  }
  return sheets;
}

const QUESTION = /pertanyaan|question/i, ANSWER = /jawaban|answer/i, VARIANT = /kata\s*kunci|variasi|keyword|sinonim|alias/i;

// Ubah sheet berbentuk tabel tanya-jawab menjadi entri. Baris judul dicari di 20 baris pertama:
// baris yang punya kolom "Pertanyaan"/"question" dan "Jawaban"/"answer". Kolom kata kunci/variasi
// (dipisah " / ", ";", atau baris baru) menjadi variasi pertanyaan tambahan.
export function xlsxKnowledge(sheets) {
  return sheets.map(sheet => {
    let headerRow = -1, qi = -1, ai = -1, vi = -1;
    for (let r = 0; r < Math.min(sheet.rows.length, 20) && headerRow < 0; r++) {
      const cells = (sheet.rows[r] || []).map(value => String(value || '').trim());
      const q = cells.findIndex(value => QUESTION.test(value) && !VARIANT.test(value));
      const a = cells.findIndex(value => ANSWER.test(value));
      if (q >= 0 && a >= 0 && q !== a) { headerRow = r; qi = q; ai = a; vi = cells.findIndex(value => VARIANT.test(value)); }
    }
    if (headerRow < 0) return { name: sheet.name, usable: false, reason: 'tidak ada kolom Pertanyaan & Jawaban', entries: [], ignored: 0 };
    const entries = [];
    let ignored = 0;
    for (const row of sheet.rows.slice(headerRow + 1)) {
      const question = String(row?.[qi] || '').trim(), answer = String(row?.[ai] || '').trim();
      if (!question && !answer) continue;
      if (!answer) { ignored++; continue; }
      const variants = vi >= 0 ? String(row?.[vi] || '').split(/\s+\/\s+|\s*[;\n|]\s*/).map(value => value.trim()).filter(Boolean) : [];
      const lines = [...new Map([question, ...variants].filter(Boolean).map(value => [value.toLowerCase(), value])).values()];
      entries.push({ question: lines.join('\n'), answer });
    }
    return { name: sheet.name, usable: true, header_row: headerRow + 1, entries, ignored };
  });
}
