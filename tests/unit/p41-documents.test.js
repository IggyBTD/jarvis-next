// Looking at files (agent/registry/documents.js) and tables (shared/table.js): what is found and read, that sums over a file are right in
// Spanish and English number styles, what is never opened, and that it runs unasked, marks the chat, and is offered when files come up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { rmDir, testConfig, tmpDir } from '../helpers.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { partsOf } from '../../agent/registry/documents.js';
import { makeTable, overview, parseCsv, queryTable } from '../../shared/table.js';
import { decodeText, unzip, xlsxSheets } from '../../shared/file-extract.js';
import { writeZip } from '../../scripts/make-mac-bundle.js';
import { askWhenTainted, taintOf } from '../../server/core/taint.js';
import { categoryScores } from '../../server/core/tool-select.js';
import { createPolicy } from '../../server/core/policy.js';
import { makeRig } from '../rig.js';

const root = fs.realpathSync(tmpDir('docs')), outside = fs.realpathSync(tmpDir('outside'));
const c = testConfig((f) => { f['files.json'].roots = { win32: [root], darwin: [root] }; });
test.after(() => { c.cleanup(); rmDir(root); rmDir(outside); });
const registry = createRegistry({ cfg: c.cfg, machineId: 'pc', os: 'win32' });
const put = (name, body) => { const p = path.join(root, name); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, body); return p; };
const run = async (name, args) => { const r = await registry.execute(name, { args }); return r.ok ? r.data : { error: r.error }; };
function zip(name, parts) { const dir = tmpDir('zip'); for (const [k, v] of Object.entries(parts)) { fs.mkdirSync(path.dirname(path.join(dir, k)), { recursive: true }); fs.writeFileSync(path.join(dir, k), v); } const p = put(name, ''); writeZip(p, dir, Object.keys(parts)); rmDir(dir); return p; }
function pdf(name, pages) { // the smallest PDF there is, one line of text on each page
  const objs = [`<</Type/Catalog/Pages 2 0 R>>`, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}]>>`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  pages.forEach((t, i) => { const s = `BT /F1 12 Tf 50 700 Td (${t}) Tj ET`; objs.push(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + 2 * i} 0 R>>`, `<</Length ${s.length}>>stream\n${s}\nendstream`); });
  let out = '%PDF-1.4\n'; const at = objs.map((o, i) => { const n = out.length; out += `${i + 1} 0 obj${o}endobj\n`; return n; }), x = out.length;
  return put(name, `${out}xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
}
const sheet = (rows) => `<worksheet><sheetData>${rows}</sheetData></worksheet>`;
const book = zip('School/budget.xlsx', {
  'xl/workbook.xml': '<workbook><sheets><sheet name="Notes" sheetId="2" r:id="rId2"/><sheet name="Spending" sheetId="1" r:id="rId1"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
  'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy\\ hh:mm"/><numFmt numFmtId="165" formatCode="[Red]#,##0.00&quot;d&quot;"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>',
  'xl/sharedStrings.xml': '<sst><si><t>Date</t></si><si><t>Shop</t></si><si><t>Amount</t></si><si><r><t>Ca</t></r><r><t xml:space="preserve">f\u00e9 &amp; tea</t></r></si></sst>',
  'xl/worksheets/sheet1.xml': sheet('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c><c r="D1" t="s"><v>2</v></c></row><row r="2"><c r="A2" s="1"><v>46385</v></c><c r="C2" t="s"><v>3</v></c><c r="D2" s="3"><v>6.6000000000000005</v></c></row><row r="3"><c r="A3" s="2"><v>46386.5</v></c><c r="D3"><v>3.3</v></c></row>'),
  'xl/worksheets/sheet2.xml': sheet('<row r="1"><c r="B1" t="inlineStr"><is><t>hello</t></is></c></row>'),
});

test('Excel: tabs in their order, cells in their own column, dates as dates', async () => {
  const s = await xlsxSheets(fs.readFileSync(book));
  assert.deepEqual(s, [{ name: 'Notes', rows: [['', 'hello']] }, { name: 'Spending', rows: [['Date', '', 'Shop', 'Amount'], ['2026-12-29', '', 'Caf\u00e9 & tea', '6.6'], ['2026-12-30 12:00', '', '', '3.3']] }]);
});

test('a zip that unpacks into gigabytes is stopped, and Windows text is read', async () => {
  const dir = tmpDir('bomb'); fs.writeFileSync(path.join(dir, 'a'), Buffer.alloc(210 * 1024 * 1024)); writeZip(path.join(dir, 'z'), dir, ['a']);
  await assert.rejects(unzip(fs.readFileSync(path.join(dir, 'z'))), /more than can be read/); rmDir(dir);
  assert.equal(decodeText(Buffer.from([0x43, 0x61, 0x66, 0xe9])), 'Caf\u00e9'); assert.equal(decodeText(Buffer.from('Caf\u00e9')), 'Caf\u00e9');
});

test('find_files: by words, type, folder; hidden ones never', async () => {
  put('notes one.md', 'x'); put('School/Physics Notes.md', '# Momentum\nThe momentum of a photon, ma\u00f1ana.'); put('.secret/a.md', 'momentum'); put('node_modules/p/b.md', 'momentum');
  const all = await run('find_files', { name: 'NOTES' }); assert.deepEqual(all.first.map((f) => path.basename(f.path)).sort(), ['Physics Notes.md', 'notes one.md']);
  assert.equal((await run('find_files', { type: '.xlsx, md' })).files, 3); assert.deepEqual((await run('find_files', { path: path.basename(root), only_here: true })).folders, [path.join(root, 'School')]); assert.equal((await run('find_files', { path: 'School' })).files, 2);
  assert.match((await run('find_files', { path: outside })).error, /outside the folders/);
});

test('read_document: by path or by name alone, in parts, PDF pages, and clear words for what cannot be read', async () => {
  assert.match((await run('read_document', { path: 'physics notes' })).text, /momentum of a photon/); assert.match((await run('read_document', { path: 'budget.xlsx' })).text, /Caf\u00e9 & tea\t6\.6/);
  put('long.txt', Array.from({ length: 3000 }, (_, i) => `line ${i}`).join('\n')); const one = await run('read_document', { path: 'long.txt' }), rest = []; for (let n = 1; n <= one.of; n++) rest.push((await run('read_document', { path: 'long.txt', part: n })).text); assert.equal(rest.join(''), fs.readFileSync(path.join(root, 'long.txt'), 'utf8')); assert.match(one.more, /not all of it/);
  assert.deepEqual(partsOf('a'.repeat(25), 10).map((x) => x.length), [10, 10, 5]);
  pdf('waves.pdf', ['Snell law', 'Total internal reflection']); const p = await run('read_document', { path: 'waves.pdf' }); assert.deepEqual([p.pages, p.text], [2, '--- Page 1 ---\nSnell law\n\n--- Page 2 ---\nTotal internal reflection']); pdf('scan.pdf', ['']);
  for (const [name, body, why] of [['scan.pdf', null, /a scan/], ['broken.pdf', 'no', /cannot be read/], ['old.doc', 'x', /old Office/], ['pic.png', 'x', /picture/], ['app.bin', Buffer.from([1, 0, 2]), /not a text file/], ['gone.txt', undefined, /no file is called/]]) { if (body) put(name, body); assert.match((await run('read_document', { path: name })).error, why, name); }
  put('a/same.txt', '1'); put('b/same.txt', '2'); assert.match((await run('read_document', { path: 'same.txt' })).error, /several files fit/);
});

test('keys, hidden files and anything outside the folders stay shut, by a link too', async () => {
  put('.env', 'KEY=1'); put('server.pem', 'k'); put('id_rsa', 'k'); fs.writeFileSync(path.join(outside, 'x.txt'), 'momentum'); fs.symlinkSync(path.join(outside, 'x.txt'), path.join(root, 'link.txt'));
  for (const f of ['.env', 'server.pem', 'id_rsa', '.secret/a.md']) for (const [tool, extra] of [['read_document', {}], ['query_table', {}], ['search_text', { text: 'momentum' }], ['find_files', {}]]) { if (tool === 'find_files' && !f.startsWith('.')) continue; assert.match((await run(tool, { path: path.join(root, f), ...extra })).error, /hidden or holds keys/, `${tool} ${f}`); }
  for (const f of [path.join(root, 'link.txt'), path.join(outside, 'x.txt'), `${root}/../${path.basename(outside)}/x.txt`, '\\\\server\\share\\x.txt']) assert.match((await run('read_document', { path: f })).error, /outside the folders|not allowed/, f);
});

test('search_text: accents and case do not matter, with the page, never in hidden places', async () => {
  const r = await run('search_text', { text: 'MANANA' }); assert.deepEqual(r.files.map((f) => path.basename(f.path)), ['Physics Notes.md']); assert.match(r.files[0].places[0], /ma\u00f1ana/);
  const m = await run('search_text', { text: 'momentum' }); assert.deepEqual([m.found_in, m.times], [1, 2]);
  assert.match((await run('search_text', { text: 'internal reflection' })).files[0].places[0], /^Page 2: /); assert.equal((await run('search_text', { text: 'reflection', path: 'waves.pdf' })).times, 1); assert.equal((await run('search_text', { text: 'nowhere to be found' })).found_in, 0);
});

const bank = 'Cuenta;ES12\nTitular;Ana\n\nFecha;Concepto;Importe\n03/12/2026;Caf\u00e9 "centro";-23,45 \u20ac\n04/12/2026;Metro;-1,50 \u20ac\n15/11/2026;"N\u00f3mina; extra";1.500,00 \u20ac\n';
test('query_table: a Spanish bank file, saved the Windows way, adds up', async () => {
  fs.writeFileSync(path.join(root, 'bank.csv'), Buffer.from(bank.replace(/ \u20ac/g, ' EUR'), 'latin1')); const q = (o) => run('query_table', { path: 'bank.csv', ...o });
  const o = await q({}); assert.deepEqual(o.columns.map((x) => [x.name, x.type]), [['Fecha', 'date'], ['Concepto', 'text'], ['Importe', 'number']]); assert.equal(o.rows_in_table, 3);
  assert.deepEqual((await q({ calc: 'sum importe, count', group_by: 'month of fecha' })).rows, [['2026-11', 1500, 1], ['2026-12', -24.95, 2]]); assert.deepEqual((await q({ where: 'importe < 0 and concepto contains cafe' })).rows, [['2026-12-03', 'Caf\u00e9 "centro"', -23.45]]); assert.deepEqual((await q({ where: 'Concepto = "N\u00f3mina; extra" or concepto = metro', sort: 'importe desc', columns: 'concepto' })).rows, [['N\u00f3mina; extra'], ['Metro']]);
  assert.deepEqual((await run('query_table', { path: 'budget.xlsx', sheet: 'spending', calc: 'sum Amount, max Date' })).rows, [[9.9, '2026-12-30 12:00']]); assert.match((await run('query_table', { path: 'budget.xlsx', sheet: 'x' })).error, /Notes, Spending/);
  put('list.json', '{"items":[{"n":"a","v":1},{"n":"b","v":2.5}]}'); assert.deepEqual((await run('query_table', { path: 'list.json', calc: 'average v' })).rows, [[1.75]]);
  for (const [o2, why] of [[{ where: 'price > 3' }, /no column "price"/], [{ where: 'importe > lots' }, /not one/], [{ calc: 'sum concepto' }, /holds text/], [{ calc: 'sum' }, /of what/], [{ where: 'fecha > 03\/12\/2026' }, /write 2026/], [{ sort: 'x' }, /cannot sort/]]) assert.match((await q(o2)).error, why);
});

test('numbers and dates are read by the whole column, and what cannot be told is said', () => {
  const t = (csv) => { const p = parseCsv(csv); return makeTable(p.rows, p); }, col = (csv) => { const x = t(csv); return [x.data.map((r) => r[1]), x.notes.length]; };
  assert.deepEqual(col('n,v\na,"1,200"\nb,"3,400,000"'), [[1200, 3400000], 0]); assert.deepEqual(col('n;v\na;1.200\nb;3,5'), [[1200, 3.5], 0]); assert.deepEqual(col('n,v\na,1.200\nb,3.5'), [[1.2, 3.5], 0]); assert.deepEqual(col('n;v\na;1.200\nb;3.400'), [[1200, 3400], 1]); assert.deepEqual(col('n,v\na,(12.50)\nb,$3'), [[-12.5, 3], 0]); assert.deepEqual(col('n,v\na,12%\nb,n/a'), [[12, null], 0]);
  assert.deepEqual(col('n,v\na,01/02/2026\nb,03/04/2026'), [['2026-02-01', '2026-04-03'], 1]); assert.deepEqual(col('n,v\na,01/02/2026\nb,03/14/2026'), [['2026-01-02', '2026-03-14'], 0]); assert.deepEqual(col('n,v\na,08001\nb,28043'), [['08001', '28043'], 0]);
  const x = t('Price in EUR,Is new,q\n1,yes,0.1\n2,no,0.2\n'); assert.deepEqual(queryTable(x, { where: 'Price in EUR > 1' }).rows, [[2, 'no', 0.2]]); assert.deepEqual(queryTable(x, { where: 'is new = yes' }).rows_that_fit, 1); assert.deepEqual(queryTable(x, { calc: 'sum q' }).rows, [[0.3]]); assert.deepEqual(queryTable(x, { where: 'Price in EUR in (1, 3)' }).rows_that_fit, 1);
  assert.equal(overview(t('1,2\n3,4\n')).columns[0].name, 'column 1'); assert.throws(() => t('\n\n'), /empty/);
});

test('they run unasked in every mode, mark the chat, and stand in the list only when files come up', async () => {
  const names = ['find_files', 'read_document', 'search_text', 'query_table'];
  for (const n of names) { for (const mode of ['auto', 'manual', 'plan']) assert.equal(createPolicy(c.cfg.policy, { getMode: () => mode }).decide({ name: n, tier: 'T0' }).mode, 'auto'); assert.equal(taintOf(n, { ok: true, data: {} }), `${n} result`); assert.equal(askWhenTainted(n, { path: 'x' }), null); }
  for (const q of ['summarise the pdf in my downloads', 'find my economics worksheet', 'how much did I spend according to bank.csv', 'busca el archivo de f\u00edsica', 'lis le fichier notes', 'open my physics slides', 'where did I save that spreadsheet?', 'what is in the folder School']) assert.ok(categoryScores(q).documents > 0, q);
  for (const q of ['slide the door open', 'my worksheet of life is over'.replace('worksheet', 'story'), 'he documents his travels', 'the shop is close']) assert.equal(categoryScores(q).documents, 0, q);
  const r = await makeRig();
  try {
    const of = (text) => r.router.toolDefs('pc', { text, kept: {}, turn: 1 }).names; assert.ok(!of('hello').some((n) => names.includes(n))); assert.ok(names.every((n) => of('read the pdf in my downloads').includes(n)));
  } finally { await r.close(); }
});
