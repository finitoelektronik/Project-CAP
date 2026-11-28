// Penulis dan pembaca skrip T-SQL untuk cadangan Accounting Lite.
// Skrip yang ditulis dapat dijalankan di SQL Server 2008 atau lebih baru (SSMS atau sqlcmd).
// Pembaca menerima skrip buatan modul ini maupun skrip "Generate Scripts" (data) dari SSMS 2008:
// INSERT [dbo].[tabel] ([kolom], ...) VALUES (...), (...)
// INSERT INTO tabel (kolom, ...) SELECT ... UNION ALL SELECT ...
// dengan nilai N'teks', angka, NULL, 0x.., CAST(.. AS tipe), CONVERT(tipe, ..), NCHAR(n), CHAR(n) dan '+'.
// Pernyataan lain (USE, GO, SET, CREATE, DROP, IF ...) diabaikan.

// ---------- Penulisan ----------

export function sqlName(name) {
  return '[' + String(name).replace(/]/g, ']]') + ']';
}

// Tipe SQL Server dari tipe kolom SQLite. Kolom kunci teks memakai NVARCHAR(200) karena
// NVARCHAR(MAX) tidak dapat menjadi PRIMARY KEY.
export function sqlServerType(column) {
  const type = String(column.type || '').toUpperCase();
  if (type.includes('INT')) return 'BIGINT';
  if (type.includes('REAL') || type.includes('FLOA') || type.includes('DOUB') || type.includes('NUM') || type.includes('DEC')) return 'FLOAT';
  if (type.includes('BLOB')) return 'VARBINARY(MAX)';
  return column.pk ? 'NVARCHAR(200)' : 'NVARCHAR(MAX)';
}

function stringLiteral(text) {
  // Baris baru ditulis sebagai NCHAR(13)/NCHAR(10) agar baris berisi "GO" di dalam teks
  // tidak dianggap pemisah batch oleh SSMS/sqlcmd.
  const parts = String(text).split(/(\r\n|\r|\n)/);
  const out = [];
  for (const part of parts) {
    if (part === '\r\n') out.push('NCHAR(13)+NCHAR(10)');
    else if (part === '\r') out.push('NCHAR(13)');
    else if (part === '\n') out.push('NCHAR(10)');
    else if (part !== '' || parts.length === 1) out.push("N'" + part.replace(/'/g, "''") + "'");
  }
  return out.join('+');
}

export function sqlValue(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value instanceof Uint8Array) return value.length ? '0x' + Buffer.from(value).toString('hex').toUpperCase() : '0x';
  return stringLiteral(value);
}

// Teks skrip → Buffer UTF-16LE dengan BOM; SSMS dan sqlcmd 2008 mengenalinya tanpa pengaturan tambahan.
export function encodeScript(text) {
  return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
}

// ---------- Pembacaan ----------

export function decodeScript(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = Buffer.from(bytes.subarray(2));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return bytes.subarray(3).toString('utf8');
  // Tanpa BOM: UTF-16LE terlihat dari banyaknya byte nol di posisi ganjil.
  const sample = Math.min(bytes.length, 4000);
  let zeros = 0;
  for (let i = 1; i < sample; i += 2) if (bytes[i] === 0) zeros++;
  if (sample > 10 && zeros > sample / 4) return bytes.toString('utf16le');
  return bytes.toString('utf8');
}

const KEYWORD = /^[A-Za-z_][A-Za-z0-9_$#@]*$/;

function tokenize(text) {
  const tokens = [];
  const n = text.length;
  let i = 0, line = 1;
  const push = (type, value, start) => tokens.push({ type, value, line: start });
  while (i < n) {
    const c = text[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === ' ' || c === '﻿') { i++; continue; }
    if (c === '-' && text[i + 1] === '-') { while (i < n && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') {
      let depth = 1; i += 2;
      while (i < n && depth > 0) {
        if (text[i] === '\n') line++;
        if (text[i] === '/' && text[i + 1] === '*') { depth++; i += 2; }
        else if (text[i] === '*' && text[i + 1] === '/') { depth--; i += 2; }
        else i++;
      }
      continue;
    }
    const start = line;
    if (c === "'" || ((c === 'N' || c === 'n') && text[i + 1] === "'")) {
      i += c === "'" ? 1 : 2;
      let out = '', from = i;
      while (true) {
        if (i >= n) throw new Error(`Teks tanpa tanda kutip penutup mulai baris ${start}.`);
        if (text[i] === "'") {
          if (text[i + 1] === "'") { out += text.slice(from, i + 1); i += 2; from = i; continue; }
          out += text.slice(from, i); i++; break;
        }
        if (text[i] === '\n') line++;
        i++;
      }
      push('string', out, start);
      continue;
    }
    if (c === '[') {
      i++;
      let out = '', from = i;
      while (true) {
        if (i >= n) throw new Error(`Nama [..] tanpa penutup mulai baris ${start}.`);
        if (text[i] === ']') {
          if (text[i + 1] === ']') { out += text.slice(from, i + 1); i += 2; from = i; continue; }
          out += text.slice(from, i); i++; break;
        }
        i++;
      }
      push('ident', out, start);
      continue;
    }
    if (c === '"') {
      i++;
      let out = '', from = i;
      while (true) {
        if (i >= n) throw new Error(`Nama "..." tanpa penutup mulai baris ${start}.`);
        if (text[i] === '"') {
          if (text[i + 1] === '"') { out += text.slice(from, i + 1); i += 2; from = i; continue; }
          out += text.slice(from, i); i++; break;
        }
        i++;
      }
      push('ident', out, start);
      continue;
    }
    if (c === '0' && (text[i + 1] === 'x' || text[i + 1] === 'X')) {
      let j = i + 2;
      while (j < n && /[0-9A-Fa-f]/.test(text[j])) j++;
      push('hex', text.slice(i + 2, j), start);
      i = j;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[i + 1] || ''))) {
      let j = i;
      while (j < n && /[0-9]/.test(text[j])) j++;
      if (text[j] === '.') { j++; while (j < n && /[0-9]/.test(text[j])) j++; }
      if ((text[j] === 'e' || text[j] === 'E') && /[-+0-9]/.test(text[j + 1] || '')) {
        j++;
        if (text[j] === '+' || text[j] === '-') j++;
        while (j < n && /[0-9]/.test(text[j])) j++;
      }
      push('number', text.slice(i, j), start);
      i = j;
      continue;
    }
    if (/[A-Za-z_@#]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$#@]/.test(text[j])) j++;
      push('word', text.slice(i, j), start);
      i = j;
      continue;
    }
    push('symbol', c, start);
    i++;
  }
  return tokens;
}

const DAY_MS = 86400000;
const BASE_1900 = Date.UTC(1900, 0, 1);
const BASE_0001 = Date.UTC(2000, 0, 1) - 730119 * DAY_MS; // 0001-01-01 pada kalender Gregorian proleptik

function pad(value, size = 2) { return String(value).padStart(size, '0'); }
function formatUtc(ms, withTime) {
  const d = new Date(ms);
  const day = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  if (!withTime) return day;
  const millis = d.getUTCMilliseconds();
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}${millis ? '.' + pad(millis, 3) : ''}`;
  // Format seperti CONVERT(..., 126): jam dibuang bila tengah malam, milidetik hanya bila ada.
  return time === '00:00:00' ? day : `${day}T${time}`;
}

function hexToDate(hex, type) {
  const bytes = Buffer.from(hex, 'hex');
  if (type === 'datetime' && bytes.length === 8) {
    const days = bytes.readInt32BE(0), ticks = bytes.readUInt32BE(4);
    return formatUtc(BASE_1900 + days * DAY_MS + Math.round(ticks * 10 / 3), true);
  }
  if (type === 'smalldatetime' && bytes.length === 4) {
    return formatUtc(BASE_1900 + bytes.readUInt16BE(0) * DAY_MS + bytes.readUInt16BE(2) * 60000, true);
  }
  if (type === 'date' && bytes.length === 3) {
    return formatUtc(BASE_0001 + bytes.readUIntLE(0, 3) * DAY_MS, false);
  }
  throw new Error(`Nilai biner 0x${hex.slice(0, 20)} tidak dapat diubah menjadi ${type}.`);
}

function convertValue(value, rawType) {
  const type = String(rawType || '').toLowerCase();
  if (value === null) return null;
  if (value instanceof Uint8Array) {
    if (['datetime', 'smalldatetime', 'date'].includes(type)) return hexToDate(Buffer.from(value).toString('hex'), type);
    if (/char|text/.test(type)) return Buffer.from(value).toString(type.startsWith('n') ? 'utf16le' : 'latin1');
    if (/int|bit/.test(type)) return Number(BigInt('0x' + (Buffer.from(value).toString('hex') || '0')));
    return value;
  }
  if (/^(decimal|numeric|float|real|money|smallmoney)$/.test(type)) {
    const number = Number(String(value).trim());
    if (!Number.isFinite(number)) throw new Error(`Nilai "${value}" bukan angka.`);
    return number;
  }
  if (/^(bigint|int|smallint|tinyint|bit)$/.test(type)) {
    const number = Number(String(value).trim());
    if (!Number.isFinite(number)) throw new Error(`Nilai "${value}" bukan bilangan bulat.`);
    return Math.trunc(number);
  }
  if (/^(datetime|smalldatetime|date|datetime2|datetimeoffset)$/.test(type)) return String(value);
  if (/char|text|xml|uniqueidentifier/.test(type)) return typeof value === 'number' ? String(value) : value;
  return value;
}

class Parser {
  constructor(tokens) { this.t = tokens; this.i = 0; }
  peek(offset = 0) { return this.t[this.i + offset]; }
  next() { return this.t[this.i++]; }
  isWord(token, word) { return token && token.type === 'word' && token.value.toUpperCase() === word; }
  isSym(token, sym) { return token && token.type === 'symbol' && token.value === sym; }
  expectSym(sym) {
    const token = this.next();
    if (!this.isSym(token, sym)) throw new Error(`Diharapkan "${sym}" pada baris ${token ? token.line : 'akhir berkas'}.`);
    return token;
  }
  expectWord(word) {
    const token = this.next();
    if (!this.isWord(token, word)) throw new Error(`Diharapkan ${word} pada baris ${token ? token.line : 'akhir berkas'}.`);
    return token;
  }
  name() {
    const parts = [];
    while (true) {
      const token = this.next();
      if (!token || (token.type !== 'ident' && token.type !== 'word')) throw new Error(`Nama tabel tidak valid pada baris ${token ? token.line : 'akhir berkas'}.`);
      parts.push(token.value);
      if (this.isSym(this.peek(), '.')) { this.next(); continue; }
      break;
    }
    return parts[parts.length - 1];
  }
  typeName() {
    const token = this.next();
    if (!token || (token.type !== 'word' && token.type !== 'ident')) throw new Error(`Tipe data tidak valid pada baris ${token ? token.line : 'akhir berkas'}.`);
    if (this.isSym(this.peek(), '(')) {
      let depth = 0;
      do {
        const part = this.next();
        if (!part) throw new Error('Tipe data tidak lengkap.');
        if (this.isSym(part, '(')) depth++;
        if (this.isSym(part, ')')) depth--;
      } while (depth > 0);
    }
    return token.value;
  }
  // expr := term (('+'|'-') term)*
  expr() {
    let value = this.term();
    while (this.isSym(this.peek(), '+') || (this.isSym(this.peek(), '-') && typeof value === 'number')) {
      const op = this.next().value, right = this.term();
      if (value === null || right === null) value = null;
      else if (op === '+' && (typeof value === 'string' || typeof right === 'string')) value = String(value) + String(right);
      else if (op === '+') value = Number(value) + Number(right);
      else value = Number(value) - Number(right);
    }
    return value;
  }
  term() {
    const token = this.next();
    if (!token) throw new Error('Nilai tidak lengkap di akhir berkas.');
    if (token.type === 'string') return token.value;
    if (token.type === 'number') return Number(token.value);
    if (token.type === 'hex') return Uint8Array.from(Buffer.from(token.value.length % 2 ? '0' + token.value : token.value, 'hex'));
    if (this.isSym(token, '-')) { const value = this.term(); return value === null ? null : -Number(value); }
    if (this.isSym(token, '+')) { const value = this.term(); return value === null ? null : Number(value); }
    if (this.isSym(token, '(')) { const value = this.expr(); this.expectSym(')'); return value; }
    if (token.type === 'word') {
      const word = token.value.toUpperCase();
      if (word === 'NULL') return null;
      if (word === 'CAST') {
        this.expectSym('(');
        const value = this.expr();
        this.expectWord('AS');
        const type = this.typeName();
        this.expectSym(')');
        return convertValue(value, type);
      }
      if (word === 'CONVERT' || word === 'TRY_CONVERT') {
        this.expectSym('(');
        const type = this.typeName();
        this.expectSym(',');
        const value = this.expr();
        if (this.isSym(this.peek(), ',')) { this.next(); this.expr(); }
        this.expectSym(')');
        return convertValue(value, type);
      }
      if (word === 'NCHAR' || word === 'CHAR') {
        this.expectSym('(');
        const code = this.expr();
        this.expectSym(')');
        return code === null ? null : String.fromCharCode(Number(code));
      }
    }
    throw new Error(`Nilai "${token.value}" pada baris ${token.line} tidak didukung. Gunakan nilai tetap (teks, angka, NULL, CAST/CONVERT).`);
  }
  valueList() {
    this.expectSym('(');
    const values = [];
    if (!this.isSym(this.peek(), ')')) {
      while (true) {
        values.push(this.expr());
        if (this.isSym(this.peek(), ',')) { this.next(); continue; }
        break;
      }
    }
    this.expectSym(')');
    return values;
  }
  selectList() {
    const values = [];
    while (true) {
      values.push(this.expr());
      // Alias opsional: SELECT 1 AS [id], N'a' [nama]
      if (this.isWord(this.peek(), 'AS')) { this.next(); this.next(); }
      else if (this.peek() && this.peek().type === 'ident' && !this.isSym(this.peek(1), '.')) this.next();
      if (this.isSym(this.peek(), ',')) { this.next(); continue; }
      break;
    }
    return values;
  }
  insert(onRows) {
    const at = this.next();
    if (this.isWord(this.peek(), 'INTO')) this.next();
    const table = this.name();
    try { this.insertBody(table, at, onRows); } catch (error) { error.table = table; error.line = error.line || at.line; throw error; }
  }
  insertBody(table, at, onRows) {
    let columns = null;
    if (this.isSym(this.peek(), '(')) {
      this.next();
      columns = [];
      while (true) {
        const token = this.next();
        if (!token || (token.type !== 'ident' && token.type !== 'word')) throw new Error(`Daftar kolom tidak valid pada baris ${token ? token.line : at.line}.`);
        columns.push(token.value);
        if (this.isSym(this.peek(), ',')) { this.next(); continue; }
        break;
      }
      this.expectSym(')');
    }
    if (!columns) throw new Error(`INSERT ke ${table} pada baris ${at.line} harus menyebutkan daftar kolom.`);
    const rows = [];
    if (this.isWord(this.peek(), 'VALUES')) {
      this.next();
      while (true) {
        rows.push(this.valueList());
        if (this.isSym(this.peek(), ',')) { this.next(); continue; }
        break;
      }
    } else if (this.isWord(this.peek(), 'SELECT')) {
      while (true) {
        this.expectWord('SELECT');
        rows.push(this.selectList());
        if (this.isWord(this.peek(), 'UNION') && this.isWord(this.peek(1), 'ALL')) { this.next(); this.next(); continue; }
        break;
      }
    } else {
      throw new Error(`INSERT ke ${table} pada baris ${at.line} harus memakai VALUES atau SELECT.`);
    }
    for (const row of rows) if (row.length !== columns.length) throw new Error(`Jumlah nilai INSERT ke ${table} (baris ${at.line}) tidak sama dengan jumlah kolom.`);
    onRows(table, columns, rows, at.line);
  }
}

// Membaca semua INSERT dari skrip. Hasil: Map nama tabel (huruf kecil) → { columns, rows }.
// Bila satu tabel memiliki beberapa INSERT dengan urutan kolom berbeda, baris disatukan per nama kolom.
export function parseInsertScript(text) {
  const tokens = tokenize(text);
  const parser = new Parser(tokens);
  const tables = new Map();
  const skipped = [];
  let statements = 0;
  while (parser.i < tokens.length) {
    const token = parser.peek();
    if (parser.isWord(token, 'INSERT')) {
      statements++;
      const start = parser.i;
      try {
      parser.insert((table, columns, rows) => {
        const key = String(table).toLowerCase();
        const entry = tables.get(key) || { name: table, columns: [], rows: [] };
        const lower = columns.map(column => String(column).toLowerCase());
        for (const column of lower) if (!entry.columns.includes(column)) entry.columns.push(column);
        for (const row of rows) {
          const record = {};
          lower.forEach((column, index) => { record[column] = row[index]; });
          entry.rows.push(record);
        }
        tables.set(key, entry);
      });
      } catch (error) {
        // INSERT yang tidak berisi nilai tetap (mis. INSERT ... SELECT ... FROM, NEWID()) dilewati dan dicatat;
        // pemanggil menolak pemulihan bila tabel itu dibutuhkan.
        skipped.push({ table: String(error.table || '').toLowerCase(), line: tokens[start]?.line, error: error.message });
        parser.i = start + 1;
        while (parser.i < tokens.length && !parser.isWord(parser.peek(), 'INSERT') && !parser.isWord(parser.peek(), 'GO')) parser.i++;
      }
      continue;
    }
    parser.next();
  }
  return { tables, statements, skipped };
}
