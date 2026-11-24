// Pembaca .docx minimal tanpa dependensi: word/document.xml dibuka dengan unzip dari xlsx.mjs,
// lalu diubah menjadi daftar paragraf teks. Paragraf daftar (bullet/nomor) diberi awalan "- ".
import { unzip, decode } from './xlsx.mjs';

export function readDocx(buffer) {
  const files = unzip(Buffer.from(buffer), /^word\/document\.xml$/, '.docx');
  const xml = files.get('word/document.xml');
  if (!xml) throw new Error('Berkas .docx tidak berisi word/document.xml.');
  const paragraphs = [];
  // Tabel: setiap sel menjadi paragraf sendiri; baris tabel digabung "sel1 : sel2" agar tetap terbaca.
  const body = xml.replace(/<w:tr\b[\s\S]*?<\/w:tr>/g, row => {
    const cells = [...row.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map(cell => paragraphTexts(cell[0]).join(' ').trim()).filter(Boolean);
    return cells.length ? `<w:p><w:r><w:t>${escapeXml(cells.join(' : '))}</w:t></w:r></w:p>` : '';
  });
  for (const match of body.matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)) {
    const inner = match[1] || '';
    const text = runText(inner).replace(/[ \t ]+/g, ' ').replace(/ *\n */g, '\n').trim();
    const list = /<w:numPr\b/.test(inner);
    paragraphs.push(list && text ? `- ${text}` : text);
  }
  return paragraphs;
}

const escapeXml = text => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function runText(xml) {
  return [...String(xml).matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>|<w:cr\/>/g)]
    .map(part => part[1] !== undefined ? decode(part[1]) : part[0].startsWith('<w:tab') ? '\t' : '\n').join('');
}
const paragraphTexts = xml => [...String(xml).matchAll(/<w:p\b[^>]*?(?:\/>|>([\s\S]*?)<\/w:p>)/g)].map(match => runText(match[1] || ''));
