// Reads scans and pictures of text on this computer, nothing sent anywhere: a PDF page is drawn (pdf.js on @napi-rs/canvas) and read
// by tesseract in English, Spanish and French. All of it happens in one worker thread (this same file), so whoever asked goes on answering.
// The top of the file uses Node only: where the packages are missing (a Mac before npm install) this still loads and says so.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
export { needsOcr } from './file-extract.js'; // the app asks it too (src/core/attachments.js), and it cannot load this file

// totalMs stays under the 45 s the document tools are given (config/server/actions.json), with room to read the file first.
export const LIMITS = { maxPages: 20, pageMs: 20_000, totalMs: 35_000, idleMs: 60_000 };
const DPI = 200, MAX_PIXELS = 6_000_000; // A4 at 200 dpi is under 4 million; some scans claim a page the size of a wall
const MAX_SOURCE = 60_000_000; // pixels of a picture before it is unpacked: a small file can hold billions
const LOW = 70; // mean confidence under which a page is named as poorly read
export const MISSING = 'reading scans and pictures of text is not set up on this computer yet (run npm install in the JARVIS folder)';

// "page 2", "pages 1 to 3", "pages 1 to 3 and 7"
export function span(list) {
  const runs = [];
  for (const n of list) { const last = runs.at(-1); if (last && n === last[1] + 1) last[1] = n; else runs.push([n, n]); }
  const words = runs.flatMap(([a, b]) => (a === b ? [a] : b === a + 1 ? [a, b] : [`${a} to ${b}`]));
  return `${list.length === 1 ? 'page' : 'pages'} ${words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words[0]}`;
}

// What the reader must know about a text that came from a scan, in front of it.
// attached: a file sent with a message, which cannot be asked for again from a later page.
export function noteFor({ read, slow, left }, { picture = false, attached = false } = {}) {
  const found = read.filter((r) => r.text), bad = found.filter((r) => r.confidence < LOW).map((r) => r.n), none = read.filter((r) => !r.text).map((r) => r.n), lines = [];
  if (found.length) lines.push(`Read from ${picture ? 'a picture' : `a scan (${span(found.map((r) => r.n))})`}, so letters and above all formulas may be wrong.`);
  if (bad.length) lines.push(`Poorly read, check against the original${picture ? '' : `: ${span(bad)}`}. Upside-down or sideways pages are not turned.`);
  if (none.length) lines.push(`No words found on ${span(none)} (upside-down or sideways pages are not turned).`);
  if (slow.length) lines.push(`Not read, it took too long: ${span(slow)}.`);
  if (left.length && attached) lines.push(`Not read: ${span(left)} (only part of a long scan is read at once). Attach those pages as their own file to have them read.`);
  else if (left.length) lines.push(`Not read yet: ${span(left)} (a call reads at most ${LIMITS.maxPages} scanned pages and stops after a while). For them ask again with from_page ${left[0]}.`);
  return lines.join('\n');
}

// ---- the asking side ---------------------------------------------------------------------------------------------------------------------
export const stats = { started: 0 };
export const running = () => worker !== null;
let worker = null, idle = null, tail = Promise.resolve(), waiting = 0, seq = 0;
const calls = new Map();
const cache = new Map(); // the last few files, so the next part of one is neither read again nor cut differently

function end(why) {
  const w = worker; worker = null;
  clearTimeout(idle);
  for (const c of calls.values()) c.no(why ?? new Error('the reader of scans stopped'));
  calls.clear();
  w?.terminate().catch(() => {});
}
function start() {
  stats.started += 1;
  const w = new Worker(new URL(import.meta.url), { workerData: { jarvisOcr: true } });
  w.on('message', ({ id, result, error }) => { const c = calls.get(id); if (!c) return; calls.delete(id); if (error) c.no(new Error(error)); else c.yes(result); });
  w.on('error', (e) => { if (worker === w) end(new Error(`the reader of scans failed: ${String(e.message).slice(0, 120)}`)); });
  w.on('exit', () => { if (worker === w) end(); });
  return w;
}
// One request to the worker. Too late means the worker is thrown away: tesseract cannot be stopped in the middle of a page.
function ask(message, ms) {
  worker ??= start();
  worker.ref();
  const id = ++seq;
  return new Promise((yes, no) => {
    const timer = setTimeout(() => { calls.delete(id); no(Object.assign(new Error('too slow'), { slow: true })); end(); }, Math.max(1, ms));
    calls.set(id, { yes: (v) => { clearTimeout(timer); yes(v); }, no: (e) => { clearTimeout(timer); no(e); } });
    worker.postMessage({ id, ...message });
  });
}
// One file at a time, so that two never start two workers; after a minute with nothing to do the worker ends.
function turn(job, idleMs) {
  waiting += 1;
  clearTimeout(idle);
  const mine = tail.then(job);
  tail = mine.catch(() => {}).then(() => {
    waiting -= 1;
    if (waiting || !worker) return;
    worker.unref();
    idle = setTimeout(() => end(), idleMs);
    idle.unref();
  });
  return mine;
}

/** wanted: the page numbers to try (a picture is page 1). Returns { read: [{ n, text, confidence }], slow: [n], left: [n] }. */
export async function readScan(bytes, kind, wanted, limits = {}) {
  const lim = { ...LIMITS, ...limits }, deadline = Date.now() + lim.totalMs; // counted from the asking, so waiting for another file counts too
  const key = `${createHash('sha1').update(bytes).digest('hex')}|${kind}|${wanted.join()}|${lim.maxPages}`;
  const { signal } = lim; // whoever asked has gone: the page under way is dropped with the worker, a waiting file is not started
  return turn(async () => {
    signal?.throwIfAborted();
    if (cache.has(key)) return cache.get(key);
    const out = { read: [], slow: [], left: [] }, stop = () => end(signal.reason);
    signal?.addEventListener('abort', stop, { once: true });
    let open = false;
    for (let i = 0; i < wanted.length; i++) {
      signal?.throwIfAborted();
      if (out.read.length >= lim.maxPages || Date.now() >= deadline) { out.left = wanted.slice(i); break; }
      try {
        if (!open || !worker) { await ask({ do: 'open', bytes, kind }, deadline - Date.now()); open = true; }
        const r = await ask({ do: 'page', n: wanted[i] }, Math.min(lim.pageMs, deadline - Date.now()));
        if (!r.blank) out.read.push({ n: wanted[i], ...r });
      } catch (e) {
        if (!e.slow) throw e;
        open = false;
        if (Date.now() >= deadline - 50) { out.left = wanted.slice(i); break; }
        out.slow.push(wanted[i]);
      }
    }
    signal?.removeEventListener('abort', stop);
    // a part that was read is not kept: "try again" has to try the pages that are missing
    if (out.read.length && !out.slow.length && !out.left.length) { cache.set(key, out); if (cache.size > 4) cache.delete(cache.keys().next().value); }
    return out;
  }, lim.idleMs);
}

// ---- the worker --------------------------------------------------------------------------------------------------------------------------
// Width and height from a picture's header, before anything unpacks it.
export function sizeOf(b) {
  const at = (i, n, little) => { let v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[little ? i + n - 1 - k : i + k]; return v; };
  const is = (i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length > 24 && is(1, 'PNG')) return [at(16, 4), at(20, 4)];
  if (b.length > 30 && is(0, 'RIFF') && is(8, 'WEBP')) {
    if (is(12, 'VP8X')) return [at(24, 3, true) + 1, at(27, 3, true) + 1];
    if (is(12, 'VP8L')) { const v = at(21, 4, true); return [(v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1]; }
    return [at(26, 2, true) & 0x3fff, at(28, 2, true) & 0x3fff];
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) break;
      const m = b[i + 1];
      if (m === 0xff) { i += 1; continue; }
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [at(i + 7, 2), at(i + 5, 2)];
      i += 2 + at(i + 2, 2);
    }
  }
  return null;
}

// How far the lines of a page lean, in degrees: the angle at which the rows of dark points stand out most sharply.
export function leanOf(rgba, w, h) {
  const all = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; if (rgba[i] + rgba[i + 1] + rgba[i + 2] < 480) all.push(x, y); }
  if (all.length < 100) return 0;
  const step = 2 * Math.ceil(all.length / 60_000);
  let best = 0, most = 0;
  for (let deg = 0; Math.abs(deg) <= 15; deg = deg > 0 ? -deg : 0.5 - deg) { // 0, 0.5, -0.5, 1, ... so that a tie keeps the smaller turn
    const t = Math.tan((deg * Math.PI) / 180), rows = new Int32Array(h + 2 * w);
    for (let i = 0; i < all.length; i += step) rows[Math.round(all[i + 1] - all[i] * t) + w] += 1;
    let score = 0;
    for (const n of rows) score += n * n;
    if (score > most) { most = score; best = deg; }
  }
  return best;
}

function serve() {
  const require = createRequire(import.meta.url);
  const dir = (name) => path.dirname(require.resolve(`${name}/package.json`));
  let lib = null, reader = null, doc = null, picture = null;

  async function load() {
    try {
      const canvas = await import('@napi-rs/canvas'), pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs'), { createWorker } = require('tesseract.js');
      const data = Object.fromEntries(['eng', 'spa', 'fra'].map((l) => [l, path.join(dir(`@tesseract.js-data/${l}`), '4.0.0_best_int')]));
      return { canvas, pdfjs, createWorker, data };
    } catch { throw new Error(MISSING); }
  }
  // Every path points at an installed package and nothing is cached: tesseract.js fetches from a CDN and writes beside the program otherwise.
  async function tesseract() {
    const { createWorker, data } = lib, have = ['eng'];
    const t = await createWorker(have, 1, { langPath: data.eng, corePath: dir('tesseract.js-core'), workerPath: path.join(dir('tesseract.js'), 'src', 'worker-script', 'node', 'index.js'), cacheMethod: 'none', gzip: true, errorHandler: () => {} });
    // It takes one folder for all languages and each package has its own: the other two go into its memory, and `have` (the list it holds
    // as loaded) is told so, or it would look for them in the English folder.
    for (const l of ['spa', 'fra']) { await t.FS('writeFile', [`./${l}.traineddata`, gunzipSync(fs.readFileSync(path.join(data[l], `${l}.traineddata.gz`)))]); have.push(l); }
    await t.reinitialize('spa+fra+eng'); // Spanish first: among near equals the earlier one wins, and English would drop the accents
    await t.setParameters({ tessedit_pageseg_mode: '3', user_defined_dpi: String(DPI) });
    return t;
  }
  function blank(width, height) {
    const c = lib.canvas.createCanvas(width, height), g = c.getContext('2d');
    g.fillStyle = 'white'; g.fillRect(0, 0, width, height); // a see-through picture would be black on black
    return [c, g];
  }
  async function open({ bytes, kind }) {
    lib ??= await load();
    await doc?.loadingTask.destroy().catch(() => {});
    doc = picture = null;
    if (kind === 'pdf') {
      const root = dir('pdfjs-dist'), local = (d) => `${path.join(root, d).replace(/\\/g, '/')}/`; // wasm: scanners often pack pages as JBIG2 or JPEG 2000
      doc = await lib.pdfjs.getDocument({ data: bytes, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, maxImageSize: MAX_SOURCE, wasmUrl: local('wasm'), cMapUrl: local('cmaps'), cMapPacked: true, standardFontDataUrl: local('standard_fonts'), iccUrl: local('iccs') }).promise;
    } else {
      const size = sizeOf(bytes), bad = 'that picture cannot be read (damaged or not what its name says): ask the user to attach it to the chat';
      if (!size) throw new Error(bad);
      if (size[0] * size[1] > MAX_SOURCE) throw new Error('that picture has too many pixels to be read');
      try { picture = await lib.canvas.loadImage(Buffer.from(bytes)); } catch { throw new Error(bad); }
    }
    reader ??= await tesseract();
    return true;
  }
  async function draw(n) {
    if (picture) {
      const s = Math.min(1, Math.sqrt(MAX_PIXELS / (picture.width * picture.height))), [c, g] = blank(Math.round(picture.width * s), Math.round(picture.height * s));
      g.drawImage(picture, 0, 0, c.width, c.height);
      return c;
    }
    const page = await doc.getPage(n), { OPS } = lib.pdfjs, paints = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectGroup, OPS.paintImageMaskXObjectRepeat, OPS.paintInlineImageXObjectGroup];
    if (!(await page.getOperatorList()).fnArray.some((f) => paints.includes(f))) { page.cleanup(); return null; }
    const one = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(DPI / 72, Math.sqrt(MAX_PIXELS / (one.width * one.height))) });
    const [c, g] = blank(Math.max(1, Math.floor(viewport.width)), Math.max(1, Math.floor(viewport.height)));
    await page.render({ canvas: c, canvasContext: g, viewport }).promise;
    page.cleanup();
    return c;
  }
  // Tesseract finds nothing on a clear page that leans some degrees, so it is stood straight first (a tilt, not a quarter turn).
  function straighten(c) {
    const s = Math.min(1, 600 / c.width), [small, g] = blank(Math.max(1, Math.round(c.width * s)), Math.max(1, Math.round(c.height * s)));
    g.drawImage(c, 0, 0, small.width, small.height);
    const lean = leanOf(g.getImageData(0, 0, small.width, small.height).data, small.width, small.height);
    if (Math.abs(lean) < 1) return c;
    const a = (lean * Math.PI) / 180, cos = Math.cos(a), sin = Math.abs(Math.sin(a));
    const [out, o] = blank(Math.ceil(c.width * cos + c.height * sin), Math.ceil(c.height * cos + c.width * sin));
    o.translate(out.width / 2, out.height / 2); o.rotate(-a); o.drawImage(c, -c.width / 2, -c.height / 2);
    return out;
  }
  async function page({ n }) {
    const c = await draw(n);
    if (!c) return { blank: true };
    const png = await straighten(c).encode('png');
    const read = async (how) => { const { data } = await reader.recognize(png, how, { text: true }), text = data.text.trim(); return { text, confidence: text ? data.confidence : 0 }; };
    const first = await read({});
    if (first.confidence >= LOW) return first;
    // Finding the layout itself (mode 3) can give nothing for a lone line in grain: a second go takes the page as one block.
    const second = await read({ tessedit_pageseg_mode: '6' });
    return second.confidence > first.confidence ? second : first;
  }

  parentPort.on('message', async ({ id, do: what, ...m }) => {
    try { parentPort.postMessage({ id, result: await (what === 'open' ? open(m) : page(m)) }); } catch (e) { parentPort.postMessage({ id, error: String(e?.message ?? e).slice(0, 200) }); }
  });
}

if (workerData?.jarvisOcr) serve();
