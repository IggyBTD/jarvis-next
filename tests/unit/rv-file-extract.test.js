// From the review of 2026-12-29 (docs/decisions.md, RV).
// A small crafted Office file must not freeze the app, the server or the agent: it is read in one pass, and what is too much is left out and said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { extractDocx, extractPptx, extractXlsx, xlsxSheets } from '../../shared/file-extract.js';

// a zip by hand: deflated entries, as Office writes them
function zip(entries) {
  const parts = [], central = [];
  let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const n = Buffer.from(name), data = zlib.deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46); dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(local, n, data); central.push(dir, n); at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
const docx = (xml) => zip({ 'word/document.xml': xml });
const sheet = (rows, extra = {}) => zip({ 'xl/worksheets/sheet1.xml': `<worksheet><sheetData>${rows}</sheetData></worksheet>`, ...extra });
const quick = async (label, fn) => {
  const t = performance.now();
  const out = await fn();
  assert.ok(performance.now() - t < 3000, `${label} took ${Math.round(performance.now() - t)} ms`);
  return out;
};

test('openers without closers are read in one pass', async () => {
  const N = 150_000;
  await quick('unclosed si', () => extractXlsx(sheet('', { 'xl/sharedStrings.xml': '<si>'.repeat(N) })));
  await quick('unclosed rPh', () => extractXlsx(sheet('', { 'xl/sharedStrings.xml': `<si>${'<rPh>'.repeat(N)}</si>` })));
  await quick('unclosed t', () => extractXlsx(sheet('', { 'xl/sharedStrings.xml': `<si>${'<t>'.repeat(N)}</si>` })));
  await quick('unclosed row', () => extractXlsx(sheet('<row>'.repeat(N))));
  await quick('unclosed c', () => extractXlsx(sheet(`<row>${'<c>'.repeat(N)}</row>`)));
  await quick('unclosed v', () => extractXlsx(sheet(`<row><c>${'<v>'.repeat(N)}</c></row>`)));
  await quick('unclosed cellXfs', () => extractXlsx(sheet('', { 'xl/styles.xml': '<cellXfs'.repeat(N) })));
  for (const bit of ['<xf ', '<numFmt ']) await quick(bit, () => extractXlsx(sheet('', { 'xl/styles.xml': bit.repeat(N) })));
  for (const bit of ['<sheet ', '<Relationship ']) await quick(bit, () => extractXlsx(sheet('', { 'xl/workbook.xml': bit.repeat(N), 'xl/_rels/workbook.xml.rels': bit.repeat(N) })));
  await quick('a format of [', () => extractXlsx(sheet('<row><c s="0"><v>1</v></c></row>', { 'xl/styles.xml': `<numFmt numFmtId="200" formatCode="${'['.repeat(N)}"/><cellXfs><xf numFmtId="200"/></cellXfs>` })));
  for (const bit of ['<', '<w:br', '<w:instrText', ' ']) await quick(`docx ${bit}`, () => extractDocx(docx(bit.repeat(N))));
  await quick('pptx <a:br', () => extractPptx(zip({ 'ppt/slides/slide1.xml': '<a:br'.repeat(N) })));
});

test('columns, rows and characters have a limit, and the result says what was cut', async () => {
  const wide = await quick('far columns', () => extractXlsx(sheet('<row><c r="A1" t="inlineStr"><is><t>first</t></is></c><c r="ZZZ1"><v>9</v></c></row>'.repeat(40_000))));
  assert.ok(wide.length < 500_000, `${wide.length} characters`);
  assert.match(wide, /^\[Not all of this file is here: .*columns/);
  assert.match(wide, /first/);

  const [long] = await xlsxSheets(sheet('<row><c><v>1</v></c></row>'.repeat(250_000)));
  assert.equal(long.rows.length, 200_000);
  assert.match(long.cut, /rows/);

  const big = 'x'.repeat(1_000_000);
  const repeated = await quick('one string many times', () => extractXlsx(sheet(`<row>${'<c t="s"><v>0</v></c>'.repeat(100)}</row>`, { 'xl/sharedStrings.xml': `<si><t>${big}</t></si>` })));
  assert.ok(repeated.length <= 8 * 1024 * 1024 + 300, `${repeated.length} characters`);
  assert.match(repeated, /^\[Not all of this file is here/);

  const text = await quick('long document', () => extractDocx(docx(`<w:p><w:r><w:t>${'word '.repeat(2_000_000)}</w:t></w:r></w:p>`)));
  assert.ok(text.length <= 8 * 1024 * 1024 + 300);
  assert.match(text, /^\[Not all of this file is here/);

  const slides = await extractPptx(zip(Object.fromEntries([1, 2, 3].map((n) => [`ppt/slides/slide${n}.xml`, `<a:p><a:r><a:t>${'y'.repeat(5_000_000)}</a:t></a:r></a:p>`]))));
  assert.ok(slides.length <= 8 * 1024 * 1024 + 300);
  assert.match(slides, /^\[Not all of this file is here/);
});

test('a sheet named many times is read once', async () => {
  const many = zip({ 'xl/workbook.xml': '<sheet name="a" r:id="r1"/>'.repeat(5000), 'xl/_rels/workbook.xml.rels': '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>', 'xl/worksheets/sheet1.xml': '<row><c><v>1</v></c></row>'.repeat(2000) });
  assert.equal((await quick('many tabs', () => xlsxSheets(many))).length, 1);
});

test('a character reference out of range stays as written and the file is still read', async () => {
  assert.equal(await extractDocx(docx('<w:p><w:t>a &#1114112; &#x99999999; &#65; b</w:t></w:p>')), 'a &#1114112; &#x99999999; A b');
  assert.match(await extractXlsx(sheet('<row><c t="str"><v>&#9999999999;</v></c></row>')), /&#9999999999;/);
});

test('ordinary files read as before', async () => {
  const d = docx('<w:body><w:p><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText><w:t>Title</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:t>a</w:t></w:p> </w:tc><w:tc><w:p><w:t>b</w:t></w:p></w:tc></w:tr></w:tbl><w:p><w:t>x</w:t><w:tab/><w:t>y</w:t><w:br/><w:t>z &amp; w</w:t></w:p></w:body>');
  assert.equal(await extractDocx(d), 'Title\na\tb\nx\ty\nz & w');
  const x = sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"/><row r="3"><c r="B3"/><c r="C3" t="b"><v>1</v></c></row>', { 'xl/sharedStrings.xml': '<sst><si><t xml:space="preserve">Name </t></si><si><r><t>Am</t></r><r><t>ount</t></r><rPh><t>no</t></rPh></si></sst>' });
  assert.deepEqual(await xlsxSheets(x), [{ name: '1', rows: [['Name ', '', 'Amount'], [], ['', '', 'TRUE']] }]);
});
