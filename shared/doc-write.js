// Makes a Word, Excel or PDF file from simple text, so that the model only writes the words: Markdown (headings, lists, tables, **bold**,
// *italic*, `code`) for .docx and .pdf, CSV or Markdown tables for .xlsx. Pure: text in, bytes out. Nothing in the files runs: no macros,
// no links that load by themselves, and a formula in Excel may not reach outside the workbook.
import { zipOf } from './zip.js';
import { parseCsv } from './table.js';

// Widths of the letters 32 to 255 (WinAnsi) in thousandths of the size, from the fonts' own metrics
const W = {
  'Helvetica': [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],
  'Helvetica-Bold': [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556],
};

// ---- Markdown -> blocks: { kind: 'h' | 'p' | 'li' | 'table' | 'code' | 'rule', level?, mark?, runs? , rows?, text? }
const runsOf = (line) => {
  const out = [];
  let rest = line;
  while (rest) {
    const m = /(\*\*|__)(?=\S)(.+?)(?<=\S)\1|(`)([^`]+)`|(?<![\w*])([*_])(?=[^\s*_])(.+?)(?<=[^\s*_])\5(?![\w*])/.exec(rest);
    if (!m) { out.push({ text: rest }); break; }
    if (m.index) out.push({ text: rest.slice(0, m.index) });
    if (m[1]) out.push(...runsOf(m[2]).map((r) => ({ ...r, bold: true }))); else if (m[3]) out.push({ text: m[4], code: true }); else out.push(...runsOf(m[6]).map((r) => ({ ...r, italic: true })));
    rest = rest.slice(m.index + m[0].length);
  }
  return out.map((r) => ({ ...r, text: r.code ? r.text : r.text.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1 ($2)').replace(/\\([*_`#|\\])/g, '$1') }));
};
const cellsOf = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
const isRow = (l) => /^\s*\|.*\|\s*$/.test(l ?? ''), isLine = (l) => /^\s*\|?(\s*:?-{2,}:?\s*\|)*\s*:?-{2,}:?\s*\|?\s*$/.test(l ?? '') && /-/.test(l);
// the cells of the longest row (a loop: a table can have more rows than a call takes arguments)
const widest = (rows) => rows.reduce((n, r) => Math.max(n, r.length), 0);

export function blocksOf(md) {
  const lines = md.replace(/\r\n?/g, '\n').split('\n'), out = [];
  let para = [];
  const flush = () => { if (para.length) out.push({ kind: 'p', runs: runsOf(para.join(' ')) }); para = []; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*```/.test(l)) { flush(); const code = []; for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]); out.push({ kind: 'code', text: code.join('\n') }); continue; }
    if (isRow(l) && isLine(lines[i + 1])) { flush(); const rows = [cellsOf(l)]; for (i += 2; isRow(lines[i]); i++) rows.push(cellsOf(lines[i])); i -= 1; out.push({ kind: 'table', rows }); continue; }
    const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(l), li = /^(\s*)(?:([-*+])|(\d{1,4})[.)])\s+(.*)$/.exec(l);
    if (!l.trim()) flush(); else if (h) { flush(); out.push({ kind: 'h', level: Math.min(3, h[1].length), runs: runsOf(h[2]) }); } else if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(l)) { flush(); out.push({ kind: 'rule' }); } else if (li) { flush(); out.push({ kind: 'li', level: Math.min(3, Math.floor(li[1].replace(/\t/g, '    ').length / 2)), mark: li[2] ? '\u2022' : `${li[3]}.`, runs: runsOf(li[4]) }); } else para.push(l.trim());
  }
  flush();
  return out;
}

const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); // eslint-disable-line no-control-regex
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const types = (parts) => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${parts.map(([n, t]) => `<Override PartName="/${n}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`;
const rels = (list) => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([t, target], i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${t}" Target="${target}"/>`).join('')}</Relationships>`;
const file = (parts) => zipOf(Object.entries(parts).map(([name, data]) => ({ name, data })));

// ---- Word
export function docx(md) {
  const run = (r) => `<w:r>${r.bold || r.italic || r.code ? `<w:rPr>${r.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : ''}${r.bold ? '<w:b/>' : ''}${r.italic ? '<w:i/>' : ''}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`;
  const p = (runs, pr = '') => `<w:p>${pr ? `<w:pPr>${pr}</w:pPr>` : ''}${runs.map(run).join('')}</w:p>`;
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`).join('');
  const table = (rows) => { const n = widest(rows), w = Math.floor(9026 / n); return `<w:tbl><w:tblPr><w:tblW w:w="${w * n}" w:type="dxa"/><w:tblBorders>${border}</w:tblBorders><w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(n)}</w:tblGrid>${rows.map((r, i) => `<w:tr>${i ? '' : '<w:trPr><w:tblHeader/></w:trPr>'}${Array.from({ length: n }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${i ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>'}</w:tcPr>${p(runsOf(r[c] ?? '').map((x) => (i ? x : { ...x, bold: true })), '<w:spacing w:before="40" w:after="40"/>')}</w:tc>`).join('')}</w:tr>`).join('')}</w:tbl>${p([], '<w:spacing w:after="80"/>')}`; };
  const body = blocksOf(md).map((b) => (b.kind === 'h' ? p(b.runs, `<w:pStyle w:val="Heading${b.level}"/>`) : b.kind === 'table' ? table(b.rows) : b.kind === 'rule' ? p([], '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="A6A6A6"/></w:pBdr>')
    : b.kind === 'code' ? b.text.split('\n').map((t) => p([{ text: t, code: true }], '<w:spacing w:after="0"/>')).join('') + p([]) : b.kind === 'li' ? p([{ text: `${b.mark}\t` }, ...b.runs].map((r, i) => (i ? r : { ...r, tab: true })), `<w:tabs><w:tab w:val="left" w:pos="${360 * (b.level + 1)}"/></w:tabs><w:spacing w:after="60"/><w:ind w:left="${360 * (b.level + 1)}" w:hanging="360"/>`).replace(/\t<\/w:t>/, '</w:t><w:tab/>') : p(b.runs))).join('');
  const style = (id, name, pr, r) => `<w:style w:type="paragraph" ${id === 'Normal' ? 'w:default="1" ' : ''}w:styleId="${id}"><w:name w:val="${name}"/>${id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>'}<w:pPr>${pr}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return file({
    '[Content_Types].xml': types([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles']]), '_rels/.rels': rels([['officeDocument', 'word/document.xml']]), 'word/_rels/document.xml.rels': rels([['styles', 'styles.xml']]),
    'word/document.xml': `${HEAD}<w:document ${NS}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${HEAD}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>${style('Normal', 'Normal', '<w:spacing w:after="140" w:line="276" w:lineRule="auto"/>', '')}${[[36, 0, 160], [28, 280, 100], [24, 200, 80]].map(([sz, before, after], i) => style(`Heading${i + 1}`, `heading ${i + 1}`, `<w:keepNext/><w:spacing w:before="${before}" w:after="${after}"/><w:outlineLvl w:val="${i}"/>`, `<w:b/><w:sz w:val="${sz}"/>`)).join('')}</w:styles>`,
  });
}

// ---- Excel: each Markdown table is a sheet, named by the heading above it; without a table the text is read as CSV
const NUMBER = /^[+-]?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$|^[+-]?\.\d+$/;
const RISKY = /\b(?:WEBSERVICE|HYPERLINK|IMPORT\w*|DDE\w*|CALL|EXEC|REGISTER\S*|RTD|IMAGE|FILTERXML|ENCODEURL|INDIRECT)\s*\(|[[\]|!]|https?:|\\\\/i;
const letter = (n) => { let s = ''; for (let i = n + 1; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
export function xlsx(text) {
  const sheets = [];
  let title = '';
  for (const b of blocksOf(text)) { if (b.kind === 'h') title = b.runs.map((r) => r.text).join(''); else if (b.kind === 'table') { sheets.push({ name: title, rows: b.rows }); title = ''; } }
  if (!sheets.length) { const { rows } = parseCsv(text.replace(/^```\w*\n|\n```\s*$/g, '')); if (!rows.some((r) => r.length > 1) && rows.length < 2) throw new Error('for Excel the content is a table: Markdown or CSV'); sheets.push({ name: '', rows }); }
  const used = new Set();
  for (const [i, s] of sheets.entries()) { const base = (s.name.replace(/[\\/?*[\]:']/g, ' ').trim() || `Sheet${i + 1}`).slice(0, 28); let n = base; for (let k = 2; used.has(n.toLowerCase()); k++) n = `${base} ${k}`; used.add(n.toLowerCase()); s.name = n; }
  const cell = (v, r, c) => {
    const at = `${letter(c)}${r + 1}`, t = v.trim(), head = r === 0 ? ' s="1"' : '';
    if (!t) return '';
    if (/^=[^=]/.test(t)) { if (RISKY.test(t)) throw new Error(`the formula ${t.slice(0, 40)} reaches outside the sheet, which JARVIS does not write`); return `<c r="${at}"><f>${xml(t.slice(1))}</f></c>`; }
    const pct = /^([+-]?\d+(?:\.\d+)?)\s?%$/.exec(t);
    if (r && pct) return `<c r="${at}" s="3"><v>${Number((Number(pct[1]) / 100).toPrecision(15))}</v></c>`;
    if (r && NUMBER.test(t) && !/^[+-]?0\d/.test(t) && t.replace(/\D/g, '').length <= 15) return `<c r="${at}"><v>${Number(t.replace(/,/g, ''))}</v></c>`;
    const d = /^(\d{4})-(\d\d)-(\d\d)$/.exec(t), day = d && Date.UTC(d[1], d[2] - 1, d[3]);
    if (r && d && new Date(day).toISOString().slice(0, 10) === t && Number(d[1]) > 1900) return `<c r="${at}" s="2"><v>${day / 86_400_000 + 25569}</v></c>`;
    return `<c r="${at}" t="inlineStr"${head}><is><t xml:space="preserve">${xml(t.replace(/\*\*/g, ''))}</t></is></c>`;
  };
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  return file({
    '[Content_Types].xml': types([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/styles.xml', 'spreadsheetml.styles'], ...sheets.map((_, i) => [`xl/worksheets/sheet${i + 1}.xml`, 'spreadsheetml.worksheet'])]), '_rels/.rels': rels([['officeDocument', 'xl/workbook.xml']]),
    'xl/_rels/workbook.xml.rels': rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml']]),
    'xl/workbook.xml': `${HEAD}<workbook xmlns="${M}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
    'xl/styles.xml': `${HEAD}<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf fontId="0"/><xf fontId="1" applyFont="1"/><xf numFmtId="14" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ...Object.fromEntries(sheets.map((s, i) => { const n = widest(s.rows); return [`xl/worksheets/sheet${i + 1}.xml`, `${HEAD}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${Array.from({ length: n }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.min(60, s.rows.reduce((w, r) => Math.max(w, (r[c] ?? '').length + 2), 9))}" customWidth="1"/>`).join('')}</cols><sheetData>${s.rows.map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, y, x)).join('')}</row>`).join('')}</sheetData></worksheet>`]; })),
  });
}

// ---- PDF: A4 with the fonts every reader has. They hold the letters of western Europe and nothing else, so other signs are refused by name.
const CP = { 8364: 128, 8218: 130, 402: 131, 8222: 132, 8230: 133, 8224: 134, 8225: 135, 710: 136, 8240: 137, 352: 138, 8249: 139, 338: 140, 381: 142, 8216: 145, 8217: 146, 8220: 147, 8221: 148, 8226: 149, 8211: 150, 8212: 151, 732: 152, 8482: 153, 353: 154, 8250: 155, 339: 156, 382: 158, 376: 159 };
const SAME = { '\u2212': '-', '\u2010': '-', '\u2011': '-', '\u202f': ' ', '\u2009': ' ', '\u2192': '->', '\u2190': '<-', '\u2264': '<=', '\u2265': '>=', '\u2248': '~', '\u2260': '!=' };
const FONTS = [['F1', 'Helvetica'], ['F2', 'Helvetica-Bold'], ['F3', 'Helvetica-Oblique'], ['F4', 'Helvetica-BoldOblique'], ['F5', 'Courier']];
export function pdf(md) {
  const strange = new Set(), code = (text) => [...text.normalize('NFC').replace(/[\u2212\u2010\u2011\u202f\u2009\u2192\u2190\u2264\u2265\u2248\u2260]/g, (c) => SAME[c])].map((ch) => { const c = ch.codePointAt(0), b = c === 9 ? 32 : (c >= 32 && c < 127) || (c >= 160 && c < 256) ? c : CP[c]; if (b === undefined) strange.add(ch); return b ?? 63; });
  const fontOf = (r) => (r.code ? 4 : (r.bold ? 1 : 0) + (r.italic ? 2 : 0)), wide = (bytes, f, sz) => (f === 4 ? bytes.length * 600 : bytes.reduce((n, b) => n + W[f % 2 ? 'Helvetica-Bold' : 'Helvetica'][b - 32], 0)) * sz / 1000;
  const L = 64, R = 595 - 64, TOP = 842 - 64, END = 64, pages = [];
  let ops, y;
  const page = () => { ops = []; pages.push(ops); y = TOP; };
  const room = (h) => { if (y - h < END) page(); };
  const show = (x, at, bytes, f, sz) => ops.push(`BT /F${f + 1} ${sz} Tf ${x.toFixed(2)} ${at.toFixed(2)} Td (${Buffer.from(bytes).toString('latin1').replace(/[\\()]/g, '\\$&')}) Tj ET`);
  // words that fit in a width, as lines of pieces { bytes, f, w }
  const wrap = (runs, width, sz) => {
    const lines = [[]]; let used = 0;
    for (const r of runs) for (const word of r.text.match(/\s+|[^\s]+/g) ?? []) {
      const f = fontOf(r); let bytes = code(word), w = wide(bytes, f, sz);
      if (used + w > width && used && !/^\s/.test(word)) { lines.push([]); used = 0; }
      if (!used && /^\s/.test(word) && !r.code) continue;
      while (w > width) { let n = bytes.length; while (n > 1 && wide(bytes.slice(0, n), f, sz) > width) n -= 1; lines.at(-1).push({ bytes: bytes.slice(0, n), f, w: 0 }); lines.push([]); bytes = bytes.slice(n); w = wide(bytes, f, sz); }
      lines.at(-1).push({ bytes, f, w }); used += w;
    }
    return lines;
  };
  const put = (line, x, at, sz) => { let cur = x; for (const p of line) { show(cur, at, p.bytes, p.f, sz); cur += p.w; } };
  const text = (runs, { x = L, sz = 11, lead = 15.5, after = 8, mark = null }) => { wrap(runs, R - x, sz).forEach((line, i) => { room(lead); y -= lead; if (mark && !i) show(x - 16, y, code(mark), 0, sz); put(line, x, y, sz); }); y -= after; };
  page();
  for (const b of blocksOf(md)) {
    if (b.kind === 'h') { const sz = [20, 15, 12.5][b.level - 1]; if (y < TOP) y -= 8; room(sz * 1.3 + 32); text(b.runs.map((r) => ({ ...r, bold: true })), { sz, lead: sz * 1.3, after: 7 }); } else if (b.kind === 'p') text(b.runs, {}); else if (b.kind === 'li') text(b.runs, { x: L + 18 * (b.level + 1), mark: b.mark, after: 3 }); else if (b.kind === 'rule') { room(14); y -= 6; ops.push(`0.7 G ${L} ${y.toFixed(2)} m ${R} ${y.toFixed(2)} l S`); y -= 8; } else if (b.kind === 'code') { for (const l of b.text.split('\n')) text([{ text: l || ' ', code: true }], { sz: 9.5, lead: 12.5, after: 0 }); y -= 8; } else {
      const n = widest(b.rows), w = (R - L) / n;
      b.rows.forEach((r, i) => {
        const cells = Array.from({ length: n }, (_, c) => wrap(runsOf(r[c] ?? '').map((x) => (i ? x : { ...x, bold: true })), w - 10, 10)), h = Math.max(...cells.map((c) => c.length)) * 13 + 8;
        room(Math.min(h, TOP - END)); if (!i) ops.push(`0.93 g ${L} ${(y - h).toFixed(2)} ${(R - L).toFixed(2)} ${h} re f 0 g`);
        cells.forEach((lines, c) => { lines.forEach((l, k) => put(l, L + c * w + 5, y - 13 * (k + 1) - 1, 10)); ops.push(`0.65 G 0.5 w ${(L + c * w).toFixed(2)} ${(y - h).toFixed(2)} ${w.toFixed(2)} ${h} re S`); }); y -= h;
      });
      y -= 10;
    }
  }
  if (strange.size) throw new Error(`a PDF made here cannot show ${[...strange].slice(0, 8).join(' ')}: write it in words, or make a .docx`);
  const objs = ['<</Type/Catalog/Pages 2 0 R>>', `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${8 + 2 * i} 0 R`).join(' ')}]>>`, ...FONTS.map(([, f]) => `<</Type/Font/Subtype/Type1/BaseFont/${f}/Encoding/WinAnsiEncoding>>`)], res = `<</Font<<${FONTS.map(([n], i) => `/${n} ${3 + i} 0 R`).join('')}>>>>`;
  pages.forEach((o, i) => { const s = `${o.join('\n')}${pages.length > 1 ? `\nBT /F1 9 Tf ${(595 - 9) / 2} 34 Td (${i + 1}) Tj ET` : ''}`; objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources${res}/Contents ${9 + 2 * i} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`); });
  let out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n'; const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return n; }), x = out.length;
  return Buffer.from(`${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`, 'latin1');
}
