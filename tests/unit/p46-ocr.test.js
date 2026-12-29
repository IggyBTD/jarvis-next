// Scans and pictures of text read on this computer (shared/ocr.js): the words are found, nothing is fetched or cached, a long one is
// read in pieces, one worker does it beside the event loop, and where the packages are missing it says so.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createCanvas } from '@napi-rs/canvas';
import { ROOT } from '../../server/core/config.js';
import { rmDir, testConfig, tmpDir } from '../helpers.js';
import { makeRig, startApi } from '../rig.js';
import { scanPdf } from '../scan-pdf.js';
import { createRegistry } from '../../agent/registry/mod.js';
import { textFromBytes } from '../../shared/doc-text.js';
import { LIMITS, MISSING, needsOcr, noteFor, running, sizeOf, span, stats } from '../../shared/ocr.js';

const root = fs.realpathSync(tmpDir('ocr'));
const c = testConfig((f) => { f['files.json'].roots = { win32: [root], darwin: [root] }; });
test.after(() => { c.cleanup(); rmDir(root); });

// A page as a scanner gives it: a picture of text, a little crooked and grainy.
async function scanned(lines, { tilt = 1.2, noise = 600, type = 'jpeg' } = {}) {
  const w = 1240, h = 620, canvas = createCanvas(w, h), g = canvas.getContext('2d');
  g.fillStyle = '#f7f5f0'; g.fillRect(0, 0, w, h);
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < noise; i++) { g.fillStyle = `rgba(40,40,40,${0.15 + rnd() * 0.35})`; g.fillRect(rnd() * w, rnd() * h, 2, 2); }
  g.translate(w / 2, h / 2); g.rotate((tilt * Math.PI) / 180); g.translate(-w / 2, -h / 2);
  g.fillStyle = '#1a1a1a'; g.font = '38px serif';
  lines.forEach((t, i) => g.fillText(t, 70, 110 + i * 80));
  return { w, h, data: await canvas.encode(type) };
}
// The smallest PDF: a page is either a line of real text (a string) or a picture that fills it.
function pdf(pages) {
  const objs = [null, null, Buffer.from('<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>')], kids = [];
  const stream = (dict, data) => Buffer.concat([Buffer.from(`<<${dict}/Length ${data.length}>>stream\n`), data, Buffer.from('\nendstream')]);
  const add = (o) => objs.push(Buffer.isBuffer(o) ? o : Buffer.from(o));
  for (const p of pages) {
    const text = typeof p === 'string', image = text ? 0 : add(stream(`/Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode`, p.data));
    const content = add(stream('', Buffer.from(text ? `BT /F1 11 Tf 40 700 Td (${p}) Tj ET` : 'q 595 0 0 297 0 400 cm /Im Do Q')));
    kids.push(add(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</Font<</F1 3 0 R>>${text ? '' : `/XObject<</Im ${image} 0 R>>`}>>/Contents ${content} 0 R>>`));
  }
  objs[0] = Buffer.from('<</Type/Catalog/Pages 2 0 R>>'); objs[1] = Buffer.from(`<</Type/Pages/Count ${kids.length}/Kids[${kids.map((k) => `${k} 0 R`).join(' ')}]>>`);
  const parts = [Buffer.from('%PDF-1.5\n')], at = [];
  let size = parts[0].length;
  objs.forEach((o, i) => { const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj`), o, Buffer.from('endobj\n')]); at.push(size); size += b.length; parts.push(b); });
  parts.push(Buffer.from(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size ${objs.length + 1}/Root 1 0 R>>\nstartxref\n${size}\n%%EOF`));
  return Buffer.concat(parts);
}

const ENGLISH = ['Worksheet 4: waves and refraction', 'Total internal reflection happens when the angle', 'of incidence is larger than the critical angle.'];
const SPANISH = ['La energía cinética también cambió mañana.', 'Explica qué ocurrió después de la colisión.'];
const FRENCH = ['Les élèves écrivent une réponse détaillée.', 'La température dépend de la pression.'];
const TYPED = 'This page was typed and keeps its own text, long enough to count as text.';
const has = (text, words) => { for (const w of words) assert.ok(text.includes(w), `"${w}" in:\n${text}`); };

test('which pages are scans, and how pages are named', () => {
  assert.equal(needsOcr(''), true); assert.equal(needsOcr('Page 3 of 12 - Scanned with CamScanner'), true); assert.equal(needsOcr(TYPED), false);
  assert.deepEqual([span([2]), span([1, 2, 3]), span([1, 2, 3, 7]), span([1, 3, 4])], ['page 2', 'pages 1 to 3', 'pages 1 to 3 and 7', 'pages 1, 3 and 4']);
  const note = noteFor({ read: [{ n: 1, text: 'a', confidence: 91 }, { n: 2, text: 'b', confidence: 42 }, { n: 3, text: '', confidence: 0 }], slow: [4], left: [5, 6] });
  assert.match(note, /^Read from a scan \(pages 1 and 2\), so letters and above all formulas may be wrong\./); assert.match(note, /Poorly read[^\n]*: page 2\. Upside-down or sideways/); assert.match(note, /No words found on page 3/); assert.match(note, /took too long: page 4/); assert.match(note, /pages 5 and 6 .*from_page 5/);
  assert.equal(LIMITS.maxPages, 20); assert.ok(LIMITS.totalMs < 45_000, 'under the time the document tools are given');
});

test('a scanned PDF is read in English, Spanish and French; a page with text of its own is left as it is', async () => {
  const file = pdf([await scanned(ENGLISH), TYPED, await scanned(SPANISH, { tilt: -1.5 }), await scanned(FRENCH)]);
  let ticks = 0, gap = 0, last = Date.now();
  const beat = setInterval(() => { const now = Date.now(); gap = Math.max(gap, now - last); last = now; ticks += 1; }, 20);
  const t = Date.now(), got = await textFromBytes('sheet.pdf', file);
  clearInterval(beat);
  console.log(`# three scanned pages: ${Date.now() - t} ms, longest the event loop waited: ${gap} ms`);
  assert.ok(ticks > 5 && gap < 700, `the event loop stayed free (${ticks} ticks, ${gap} ms)`);
  assert.equal(got.pages, 4);
  assert.match(got.text, /^Read from a scan \(pages 1, 3 and 4\), so letters and above all formulas may be wrong\./);
  const page = (n) => got.text.split(/--- Page \d ---\n/)[n];
  has(page(1), ['refraction', 'Total internal reflection', 'critical angle']); assert.equal(page(2).trim(), TYPED);
  has(page(3), ['energía', 'cinética', 'también', 'cambió', 'mañana', 'ocurrió', 'colisión']); has(page(4), ['élèves', 'réponse', 'détaillée', 'température', 'pression']);
});

test('pages that lean are stood straight and read', async () => {
  for (const tilt of [6, -8]) has((await textFromBytes('lean.pdf', pdf([await scanned([...ENGLISH, ...SPANISH], { tilt })]))).text, ['refraction', 'reflection happens', 'critical angle', 'cinética', 'colisión']);
});

test('two files at once share one worker, which ends after its rest', async () => {
  const before = stats.started, one = pdf([await scanned(['First sheet about momentum'])]), two = pdf([await scanned(['Second sheet about friction'])]);
  if (running()) await textFromBytes('w.pdf', one, { limits: { idleMs: 1 } }); // cached: no work, only the short rest
  await new Promise((r) => setTimeout(r, 100));
  const [a, b] = await Promise.all([textFromBytes('a.pdf', pdf([await scanned(['Third sheet about momentum'])]), { limits: { idleMs: 200 } }), textFromBytes('b.pdf', two, { limits: { idleMs: 200 } })]);
  has(a.text, ['momentum']); has(b.text, ['friction']);
  assert.ok(stats.started - before <= 1, `${stats.started - before} workers started`);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(running(), false, 'the worker ended');
});

test('the page limit says what is left and from_page reads it; a page or a file that takes too long is named', async () => {
  const file = pdf([await scanned(['Alpha page one', 'Answer every question in your notebook.']), await scanned(['Bravo page two', 'Answer every question in your notebook.']), await scanned(['Charlie page three', 'Answer every question in your notebook.']), TYPED]);
  const first = await textFromBytes('long.pdf', file, { limits: { maxPages: 2 } });
  has(first.text, ['Alpha', 'Bravo', TYPED, 'from_page 3', 'Not read yet: page 3']); assert.ok(!first.text.includes('Charlie'));
  const rest = await textFromBytes('long.pdf', file, { fromPage: 3, limits: { maxPages: 2 } });
  has(rest.text, ['Charlie', 'Read from a scan (page 3)']); assert.ok(!rest.text.includes('Alpha'));
  await assert.rejects(textFromBytes('long.pdf', file, { fromPage: 9 }), /only 4 pages/);
  const mixed = pdf([await scanned(['Delta slow page', 'Answer every question in your notebook.']), TYPED]);
  const slow = await textFromBytes('slow.pdf', mixed, { limits: { pageMs: 1 } });
  has(slow.text, ['took too long: page 1', TYPED]);
  const none = await textFromBytes('none.pdf', mixed, { limits: { totalMs: 1 } });
  has(none.text, ['Not read yet: page 1', 'from_page 1']);
  await assert.rejects(textFromBytes('only.pdf', pdf([await scanned(['Echo'])]), { limits: { pageMs: 1 } }), /took too long/);
  has((await textFromBytes('again.pdf', mixed)).text, ['Delta']); // a killed worker is replaced
});

test('pictures of text: png, jpg and webp; no words, not a picture, and too many pixels are said plainly', async () => {
  for (const [name, type] of [['a.png', 'png'], ['b.JPG', 'jpeg'], ['c.webp', 'webp']]) {
    const img = await scanned(['Homework: page 41, exercise 7'], { type });
    assert.deepEqual(sizeOf(img.data), [img.w, img.h], name);
    const got = await textFromBytes(name, img.data);
    assert.match(got.text, /^Read from a picture, so letters and above all formulas may be wrong\./); has(got.text, ['Homework', 'exercise']);
  }
  await assert.rejects(textFromBytes('blank.png', (await scanned([], { noise: 0, type: 'png' })).data), /no words were read in that picture/);
  await assert.rejects(textFromBytes('x.png', Buffer.from('not a picture at all, really')), /picture cannot be read/);
  const huge = Buffer.from((await scanned([], { type: 'png' })).data); huge.writeUInt32BE(40000, 16); huge.writeUInt32BE(40000, 20);
  await assert.rejects(textFromBytes('huge.png', huge), /too many pixels/);
  await assert.rejects(textFromBytes('a.gif', Buffer.from('GIF89a')), /attach it to the chat/);
});

test('the document tools: read_document reads scans, search_text does when the file is named', async () => {
  fs.writeFileSync(path.join(root, 'scan.pdf'), pdf([await scanned(['Osmosis moves water']), await scanned(['Diffusion spreads gases'])]));
  const registry = createRegistry({ cfg: c.cfg, machineId: 'pc', os: 'win32' });
  const run = async (name, args) => { const r = await registry.execute(name, { args }); return r.ok ? r.data : { error: r.error }; };
  const read = await run('read_document', { path: 'scan.pdf' });
  has(read.text ?? read.error, ['Read from a scan (pages 1 and 2)', 'Osmosis', 'Diffusion']);
  const second = await run('read_document', { path: 'scan.pdf', from_page: 2 });
  assert.ok(second.text.includes('Diffusion') && !second.text.includes('Osmosis'), second.text ?? second.error);
  const one = await run('search_text', { text: 'diffusion', path: 'scan.pdf' });
  assert.equal(one.times, 1); assert.match(one.files[0].places[0], /^Page 2: /); assert.match(one.scan, /Read from a scan/);
  assert.equal((await run('search_text', { text: 'read from a scan', path: 'scan.pdf' })).times, 0, 'the note is not part of the file');
  const all = await run('search_text', { text: 'diffusion' });
  assert.equal(all.found_in, 0); assert.match(all.not_read.join(), /scan\.pdf: a scan: name this file/);
});

test('the model is told that scans can be read', () => {
  const list = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'server', 'actions.json'), 'utf8')), all = list.actions ?? list;
  for (const name of ['read_document', 'google_drive_read', 'microsoft_onedrive_read', 'mail_attachment']) { const a = all.find((x) => x.name === name); assert.match(a.description, /scan/i, name); assert.ok(a.params.properties.from_page, name); }
  assert.match(all.find((x) => x.name === 'search_text').description, /Scans/);
});

test('POST /api/scan: a UI token only, a PDF only, a size limit, the note without from_page, nothing written or logged', async () => {
  const rig = await makeRig(), api = await startApi(rig);
  const post = (body, { token = api.uiToken, headers = {}, signal } = {}) => fetch(`${api.url}/api/scan`, { method: 'POST', headers: { 'content-type': 'application/pdf', ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body, signal });
  try {
    const sheet = await scanPdf(createCanvas, ['Kilo wordmark for the log check']);
    assert.equal((await post(sheet, { token: null })).status, 401);
    assert.equal((await post(sheet, { token: rig.tokens.pc })).status, 403, 'a machine token has no business here');
    assert.equal((await post(sheet, { headers: { origin: 'http://evil.example' } })).status, 403);
    const not = await post(Buffer.from('PK not a pdf')); assert.equal(not.status, 415);
    assert.equal((await post(Buffer.alloc(30 * 1024 * 1024 + 1, 1)).catch(() => ({ status: 413 }))).status, 413);
    const dirs = () => fs.readdirSync(rig.cfg.dataDir, { recursive: true }).sort().join();
    const before = dirs(), r = await post(sheet), body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body)); has(body.text, ['Read from a scan (page 1)', 'wordmark']); assert.match(body.note, /^Read from a scan/);
    assert.equal(dirs(), before, 'nothing written'); assert.ok(!JSON.stringify(rig.audit.tail(50)).includes('wordmark'));
    const blank = await post(await scanPdf(createCanvas, [])); assert.equal(blank.status, 422); const why = (await blank.json()).error; assert.match(why, /no words could be read/); assert.ok(!why.includes('from_page'));
  } finally { await api.close(); await rig.close(); }
  assert.match(noteFor({ read: [], slow: [], left: [9, 10] }, { attached: true }), /Not read: pages 9 and 10 .*Attach those pages/);
});

test('abort: the page under way is dropped with its worker, a waiting file is not started, and the next one is read', async () => {
  const file = (word) => scanned([word, 'Answer every question in your notebook.']);
  const one = pdf([await file('Lima'), await file('Mike'), await file('November'), await file('Oscar')]), two = pdf([await file('Papa')]);
  const a = new AbortController(), b = new AbortController(), t = Date.now();
  const first = textFromBytes('one.pdf', one, { signal: a.signal }), second = textFromBytes('two.pdf', two, { signal: b.signal });
  const both = Promise.all([assert.rejects(first, { name: 'AbortError' }), assert.rejects(second, { name: 'AbortError' })]);
  b.abort(); setTimeout(() => a.abort(), 150);
  await both;
  assert.ok(Date.now() - t < 3000, 'it did not read on'); assert.equal(running(), false);
  has((await textFromBytes('two.pdf', two)).text, ['Papa']);
});

const node = (args, cwd, env = {}) => new Promise((done) => {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env } });
  let out = '', err = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
  child.on('close', (code) => done({ code, out, err }));
});

test('offline: with every way out made to throw, in every thread, a scan is still read and nothing is written where it runs', async () => {
  const work = tmpDir('ocr-cwd'), aside = tmpDir('ocr-aside'), log = path.join(aside, 'threads');
  try {
    fs.writeFileSync(path.join(aside, 'cut.mjs'), `import fs from 'node:fs';\nimport net from 'node:net';\nimport { threadId } from 'node:worker_threads';\nconst no = () => { fs.appendFileSync(process.env.LOG, 'TRIED\\n'); throw new Error('no network in this test'); };\nglobalThis.fetch = no; net.Socket.prototype.connect = no;\nfs.appendFileSync(process.env.LOG, 't' + threadId + '\\n');\n`);
    fs.writeFileSync(path.join(aside, 'scan.pdf'), pdf([await scanned([...ENGLISH.slice(0, 1), ...SPANISH.slice(0, 1), ...FRENCH.slice(0, 1)])]));
    fs.writeFileSync(path.join(aside, 'read.mjs'), `import fs from 'node:fs';\nimport { textFromBytes } from ${JSON.stringify(pathToFileURL(path.join(ROOT, 'shared', 'doc-text.js')).href)};\nconsole.log((await textFromBytes('scan.pdf', fs.readFileSync(process.argv[2]))).text);\n`);
    const r = await node(['--import', pathToFileURL(path.join(aside, 'cut.mjs')).href, path.join(aside, 'read.mjs'), path.join(aside, 'scan.pdf')], work, { LOG: log });
    assert.equal(r.code, 0, r.err); has(r.out, ['refraction', 'cinética', 'élèves']);
    const seen = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.ok(new Set(seen).size >= 3, `the block was in the main thread, the reader and tesseract: ${seen}`); assert.ok(!seen.includes('TRIED'), 'nothing reached for the network');
    assert.deepEqual(fs.readdirSync(work), [], 'no cache in the working folder');
  } finally { rmDir(work); rmDir(aside); }
});

test('without the packages: one sentence, and documents with text are read as before', async () => {
  const dir = tmpDir('ocr-bare');
  try {
    fs.cpSync(path.join(ROOT, 'shared'), path.join(dir, 'shared'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.symlinkSync(fs.realpathSync(path.join(ROOT, 'node_modules', 'pdfjs-dist')), path.join(dir, 'node_modules', 'pdfjs-dist'), 'junction');
    fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    fs.writeFileSync(path.join(dir, 'mixed.pdf'), pdf([await scanned(['Foxtrot']), TYPED]));
    fs.writeFileSync(path.join(dir, 'a.png'), (await scanned(['Golf'], { type: 'png' })).data);
    fs.writeFileSync(path.join(dir, 'read.mjs'), "import fs from 'node:fs';\nimport { textFromBytes } from './shared/doc-text.js';\nfor (const f of ['mixed.pdf', 'a.png']) { try { console.log((await textFromBytes(f, fs.readFileSync(f))).text); } catch (e) { console.log(f + ': ' + e.message); } }\n");
    const r = await node(['read.mjs'], dir, { NODE_PATH: '' });
    assert.equal(r.code, 0, r.err); has(r.out, [`not read: ${MISSING}`, TYPED, `a.png: ${MISSING}`]);
  } finally { rmDir(dir); }
});
