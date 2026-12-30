// Turns a file into text the model can read: attached ones in the app, ones on the computer in the agent (agent/registry/documents.js).
// Pure functions over bytes, no DOM. PDF needs pdf.js and lives with each of the two.
//
// Office files (docx, pptx, xlsx) are zip archives of XML: a small zip reader pulls out the
// parts that hold the text and the text is lifted out of the markup in one pass (markup.js): the file may come from anyone
// (a mail, a shared drive), and this runs on the thread that serves everything else. What is too large is left out and said.
import { dropBlocks, replaceTags } from './markup.js';

const decoder = new TextDecoder();

// Unpacks at most `room` bytes: a small file can be made to unpack into gigabytes.
const MAX_UNPACKED = 200 * 1024 * 1024;
async function inflateRaw(bytes, room) {
  const parts = [];
  let size = 0;
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(); // not "for await": Safari has none for streams
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > room) { reader.cancel().catch(() => {}); throw new Error('the file unpacks into more than can be read'); }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

// Reads the entries of a zip whose name passes `want`. Returns Map(name -> Uint8Array).
// Handles stored and deflated entries; zip64 and encryption are not supported (throws).
export async function unzip(buffer, want = () => true) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error('not a zip archive');
  const count = view.getUint16(eocd + 10, true);
  let pos = view.getUint32(eocd + 16, true);
  if (pos === 0xffffffff) throw new Error('zip64 archives are not supported');

  const out = new Map();
  let room = MAX_UNPACKED;
  for (let n = 0; n < count; n++) {
    if (view.getUint32(pos, true) !== 0x02014b50) throw new Error('damaged zip directory');
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const compSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const local = view.getUint32(pos + 42, true);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (!want(name)) continue;
    if (flags & 1) throw new Error('password-protected file');
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(dataStart, dataStart + compSize);
    if (method === 0) out.set(name, data);
    else if (method === 8) { const got = await inflateRaw(data, room); room -= got.length; out.set(name, got); }
    else throw new Error(`unsupported zip compression (${method})`);
  }
  return out;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return n <= 0x10ffff ? String.fromCodePoint(n) : m; // there is no such character: it stays as written
});
const stripTags = (xml) => unescapeXml(replaceTags(xml, ''));
// the lookbehind makes a long run of spaces be tried once, from its start, not once from every space in it
const tidy = (text) => text.replace(/(?<![ \t])[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// The most that is taken from one file. MAX_XML: characters of one part that is gone through as a whole; MAX_SMALL: of the parts
// that only say how a workbook is put together.
const MAX_CHARS = 8 * 1024 * 1024, MAX_ROWS = 200_000, MAX_COLUMNS = 500, MAX_XML = 64 * 1024 * 1024, MAX_SMALL = 4 * 1024 * 1024;
const xmlOf = (files, name, max = MAX_XML, cut) => {
  const xml = files.has(name) ? decoder.decode(files.get(name)) : '';
  if (xml.length <= max) return xml;
  cut?.add('text');
  return xml.slice(0, max);
};
// The note stands first, so that it is read also when only the start of the text is.
const said = (text, cut) => (cut.size ? `[Not all of this file is here: it is too large to read whole, so some of its ${[...cut].join(', ')} ${cut.size > 1 || !cut.has('text') ? 'are' : 'is'} left out.]\n\n${text}` : text);
const capped = (text, cut) => { if (text.length > MAX_CHARS) cut.add('text'); return said(text.slice(0, MAX_CHARS), cut); };
const numbered = (files, re) => [...files.keys()].filter((k) => re.test(k)).sort((a, b) => Number(a.match(re)[1]) - Number(b.match(re)[1]));

// Every <name ...>inner</name> or <name .../> in turn. An opener without a closer ends the search.
function* elements(xml, name) {
  const open = new RegExp(`<${name}(?![\\w:.-])([^<>]*)>`, 'g'), close = `</${name}>`;
  for (let m; (m = open.exec(xml));) {
    if (m[1].endsWith('/')) { yield { attrs: m[1].slice(0, -1), inner: '' }; continue; }
    const end = xml.indexOf(close, open.lastIndex);
    if (end === -1) return;
    yield { attrs: m[1], inner: xml.slice(open.lastIndex, end) };
    open.lastIndex = end + close.length;
  }
}

function docxText(xml) {
  return tidy(stripTags(dropBlocks(xml, /<w:instrText/g, () => /<\/w:instrText>/g) // field codes, not visible text
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:(br|cr)[^<>]*\/>/g, '\n')
    .replace(/<\/w:p>\s*<\/w:tc>/g, '\t') // table cells sit on one line, tab separated
    .replace(/\t?<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n')));
}

export async function extractDocx(buffer) {
  const files = await unzip(buffer, (n) => n === 'word/document.xml');
  if (!files.size) throw new Error('no document text found');
  const cut = new Set();
  return capped(docxText(xmlOf(files, 'word/document.xml', MAX_XML, cut)), cut);
}

export async function extractPptx(buffer) {
  const re = /^ppt\/slides\/slide(\d+)\.xml$/;
  const files = await unzip(buffer, (n) => re.test(n));
  if (!files.size) throw new Error('no slides found');
  const cut = new Set(), slides = [];
  let size = 0;
  for (const name of numbered(files, re)) {
    if (size > MAX_CHARS) { cut.add('text'); break; }
    const text = tidy(stripTags(xmlOf(files, name, MAX_XML, cut).replace(/<a:br[^<>]*\/>/g, '\n').replace(/<\/a:p>/g, '\n')));
    slides.push(`--- Slide ${slides.length + 1} ---\n${text}`);
    size += slides.at(-1).length;
  }
  return capped(slides.join('\n\n'), cut);
}

// Whether a number format shows a date, a time or both (Excel keeps those as a count of days, so without this 46385 is all one sees).
const BUILT_IN = { 14: 'd', 15: 'd', 16: 'd', 17: 'd', 18: 't', 19: 't', 20: 't', 21: 't', 22: 'dt', 45: 't', 46: 't', 47: 't' };
function dateKind(code) {
  const s = code.slice(0, 300).split(';')[0].replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|_.|\*./gi, '').toLowerCase();
  if (/general|[0#?]/.test(s.replace(/s\.0+/g, 's'))) return '';
  return `${/[yd]|^m+$/.test(s) ? 'd' : ''}${/[hs]/.test(s) ? 't' : ''}`;
}
function showDate(serial, kind, from1904) {
  const ms = Math.round((serial + (from1904 ? 1462 : 0)) * 86_400_000), day = new Date(Date.UTC(1899, 11, 30) + ms + (!from1904 && serial > 0 && serial < 60 ? 86_400_000 : 0));
  if (Number.isNaN(day.getTime()) || serial < 0) return String(serial);
  const iso = day.toISOString(), time = iso.slice(11, 19).replace(/:00$/, '');
  if (kind === 't' && serial >= 1) { const m = Math.round(serial * 1440); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; } // a length of time
  return kind === 't' ? time : kind === 'dt' && time !== '00:00' ? `${iso.slice(0, 10)} ${time}` : iso.slice(0, 10);
}
const columnOf = (ref) => [...ref].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

// The rows of one sheet, as far as `room` (what is still left for the whole workbook) reaches; what did not fit goes into `cut`.
function rowsOf(xml, { shared, kinds, from1904 }, room, cut) {
  const rows = [];
  for (const row of elements(xml, 'row')) {
    if (room.rows <= 0) { cut.add('rows'); break; }
    if (room.chars <= 0) { cut.add('text'); break; }
    const cells = [];
    for (const { attrs, inner } of elements(row.inner, 'c')) {
      const type = attrs.match(/\bt="(\w+)"/)?.[1], ref = attrs.match(/\br="([A-Z]{1,3})\d+"/)?.[1], at = ref ? columnOf(ref) : cells.length;
      if (at >= MAX_COLUMNS) { cut.add('columns'); continue; }
      const v = elements(inner, 'v').next().value?.inner ?? '', kind = type && type !== 'n' ? '' : kinds[Number(attrs.match(/\bs="(\d+)"/)?.[1])];
      let text = type === 'inlineStr' ? stripTags(inner) : type === 's' ? shared[Number(v)] ?? '' : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v && kind ? showDate(Number(v), kind, from1904) : (!type || type === 'n') && v.length > 15 && Number.isFinite(Number(v)) ? String(Number(Number(v).toPrecision(15))) : unescapeXml(v); // Excel itself shows 6.6 where the file says 6.600000000000001
      const pad = Math.max(0, at - cells.length);
      if (pad + 1 + text.length > room.chars) { cut.add('text'); text = text.slice(0, Math.max(0, room.chars - pad - 1)); }
      room.chars -= pad + 1 + text.length;
      while (cells.length < at) cells.push('');
      cells[at] = text;
      if (room.chars <= 0) break;
    }
    rows.push(cells);
    room.rows -= 1;
    room.chars -= 1;
  }
  return rows;
}

// The sheets in the order of the tabs: [{ name, rows }], each row an array of texts with every cell in its own column (a file leaves empty ones out).
// A sheet that had to be cut also has `cut`, which says what is missing.
export async function xlsxSheets(buffer) {
  const re = /^xl\/worksheets\/sheet(\d+)\.xml$/;
  const files = await unzip(buffer, (n) => re.test(n) || ['xl/sharedStrings.xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml'].includes(n));
  const cut = new Set();
  const shared = [...elements(xmlOf(files, 'xl/sharedStrings.xml', MAX_XML, cut), 'si')]
    .map((si) => unescapeXml([...elements(dropBlocks(si.inner, /<rPh/g, () => /<\/rPh>/g), 't')].map((t) => t.inner).join('')));
  const small = (name) => xmlOf(files, name, MAX_SMALL);
  const styles = small('xl/styles.xml'), own = new Map([...styles.matchAll(/<numFmt\b[^<>]*>/g)].map(([t]) => [t.match(/numFmtId="(\d+)"/)?.[1], unescapeXml(t.match(/formatCode="([^"]*)"/)?.[1] ?? '')]));
  const kinds = [...(elements(styles, 'cellXfs').next().value?.inner ?? '').matchAll(/<xf\b[^<>]*>/g)].map(([t]) => { const id = t.match(/numFmtId="(\d+)"/)?.[1]; return own.has(id) ? dateKind(own.get(id)) : BUILT_IN[id] ?? ''; });
  const book = small('xl/workbook.xml'), from1904 = /date1904="(?:1|true)"/.test(book), rels = new Map([...small('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^<>]*>/g)].map(([t]) => [t.match(/\bId="([^"]*)"/)?.[1], t.match(/Target="([^"]*)"/)?.[1]?.replace(/^\/?(?:xl\/)?/, 'xl/')]));
  const tabs = [...book.matchAll(/<sheet\b[^<>]*>/g)].map(([t]) => ({ name: unescapeXml(t.match(/\bname="([^"]*)"/)?.[1] ?? ''), file: rels.get(t.match(/r:id="([^"]*)"/)?.[1]) }));
  const present = numbered(files, re);
  if (!present.length) throw new Error('no worksheets found');
  const named = new Map(); // one tab for each sheet: a file that names one many times would have it read as often
  for (const t of tabs) if (files.has(t.file) && !named.has(t.file)) named.set(t.file, t);
  const list = named.size ? [...named.values()] : present.map((file, i) => ({ name: tabs[i]?.name ?? String(i + 1), file }));
  const room = { rows: MAX_ROWS, chars: MAX_CHARS };
  return list.map(({ name, file }) => {
    const missing = new Set(cut), rows = rowsOf(xmlOf(files, file, Infinity), { shared, kinds, from1904 }, room, missing);
    return { name, rows, ...(missing.size ? { cut: [...missing].join(', ') } : {}) };
  });
}

export async function extractXlsx(buffer) {
  const sheets = await xlsxSheets(buffer);
  return said(sheets.map(({ name, rows }) => `--- Sheet: ${name} ---\n${rows.map((r) => r.join('\t')).join('\n')}`).join('\n\n'), new Set(sheets.flatMap((s) => s.cut?.split(', ') ?? [])));
}

// Plain text: UTF-8 (BOM stripped) or UTF-16 with a BOM. Anything else is read as Windows text
// (Spanish banks and older Excel save CSV that way). Returns null when the bytes are binary.
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  if (bytes.includes(0)) return null;
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const ext = (name) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? '';

// A PDF page is taken for a possible scan when it has under 40 letters and digits of its own (a page number, a scanner app's stamp).
export const needsOcr = (text) => (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 40;

// What kind of attachment a file is: 'image', 'pdf', 'docx', 'pptx', 'xlsx', 'legacy-office' or 'text'.
export function kindOf(name, mime = '') {
  const e = ext(name);
  if (mime.startsWith('image/') && e !== 'svg') return 'image';
  if (e === 'pdf' || mime === 'application/pdf') return 'pdf';
  if (e === 'docx' || e === 'docm') return 'docx';
  if (e === 'pptx' || e === 'pptm') return 'pptx';
  if (e === 'xlsx' || e === 'xlsm') return 'xlsx';
  if (['doc', 'xls', 'ppt'].includes(e)) return 'legacy-office';
  return 'text';
}

// Characters of attached text one message may carry: 1.5 per token of the model's context (about half of it, the rest is for the
// conversation), at most 200,000 so the message fits the server's limit (server/api/protocol.js).
export const textBudget = (contextTokens) => Math.min(Math.round(contextTokens * 1.5), 200_000);

// Shares one character budget across the text attachments of a message so a large file cannot
// overflow the model's context. Each file gets an equal share; unused share goes to the others.
// Returns [{ name, text, truncated, total }].
export function fitToBudget(files, budget) {
  let left = budget;
  let remaining = files.length;
  const order = files.map((f, i) => i).sort((a, b) => files[a].content.length - files[b].content.length);
  const out = new Array(files.length);
  for (const i of order) {
    const share = Math.floor(left / remaining);
    const f = files[i];
    const text = f.content.length > share ? f.content.slice(0, share) : f.content;
    out[i] = { name: f.name, text, truncated: text.length < f.content.length, total: f.content.length };
    left -= text.length;
    remaining -= 1;
  }
  return out;
}
