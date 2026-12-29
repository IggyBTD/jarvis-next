// The text of a document from its bytes, wherever it came from: the disk (agent/registry/documents.js), a mail or a cloud drive (server/core).
// PDF through pdf.js, loaded on first use; Office and plain text through file-extract.js; scans and pictures of text through ocr.js.
// The bytes are only parsed, nothing in them runs.
import { decodeText, extractDocx, extractPptx, extractXlsx, kindOf } from './file-extract.js';
import { needsOcr, noteFor, readScan, span } from './ocr.js';

const PART = 9000; // characters of one part of a document
export const MAX_FILE = 40 * 1024 * 1024, MAX_TEXT = 8 * 1024 * 1024;

let pdfjs = null;
async function pdfPages(bytes, { stop } = {}) {
  try { pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs'); } catch { throw new Error('PDF files cannot be read on this computer yet: pdfjs-dist is not installed there (npm install pdfjs-dist in the JARVIS folder)'); }
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  try {
    const doc = await task.promise, pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      if (stop?.()) break;
      const page = await doc.getPage(n), { items } = await page.getTextContent();
      pages.push({ n, text: items.map((r) => (r.str ?? '') + (r.hasEOL ? '\n' : '')).join('').trim() });
      page.cleanup();
    }
    return { total: doc.numPages, pages };
  } catch (e) { throw new Error(e?.name === 'PasswordException' ? 'the PDF has a password' : `the PDF cannot be read: ${String(e?.message ?? e).slice(0, 120)}`); } finally { await task.destroy().catch(() => {}); }
}

async function pdfText(bytes, { stop, ocr, fromPage, attached, limits }) {
  const { total, pages } = await pdfPages(bytes, { stop });
  if (fromPage > Math.max(total, 1)) throw new Error(`it has only ${total} page${total === 1 ? '' : 's'}`);
  const bare = pages.filter((p) => p.n >= fromPage && needsOcr(p.text)).map((p) => p.n);
  let scan = null, cannot = '';
  if (ocr && bare.length) try { scan = await readScan(bytes, 'pdf', bare, limits); } catch (e) { if (limits.signal?.aborted) throw e; cannot = e.message; }
  const seen = new Map(scan?.read.map((r) => [r.n, r.text]));
  const full = pages.map((p) => ({ n: p.n, text: (seen.get(p.n)?.length ?? 0) > p.text.length ? seen.get(p.n) : p.text }));
  if (!full.some((p) => p.text)) {
    if (cannot) throw new Error(`the PDF is a scan and ${cannot}`);
    if (!ocr) throw new Error('a scan: name this file to read it');
    throw new Error(scan && (scan.slow.length || scan.left.length) ? `the PDF is a scan and reading it took too long: try again${attached ? '' : ', or with a later from_page'}` : 'the PDF has no text and no words could be read from its pages (a scan that is blank or too poor, or upside down or sideways, which is not handled)');
  }
  const note = cannot ? `Little or no text on ${span(bare)}, not read: ${cannot}.` : scan ? noteFor(scan, { attached }) : '';
  const body = full.map((p) => `--- Page ${p.n} ---\n${p.text}`).join('\n\n');
  return { kind: 'pdf', pages: total, text: note ? `${note}\n\n${body}` : body, ...(note ? { note } : {}) };
}

const OFFICE = { docx: extractDocx, pptx: extractPptx, xlsx: extractXlsx };
const size = (n) => `${(n / 1024 ** 2).toFixed(1)} MB`;
// What a file is, or why its text cannot be had, by its name and size: asked before anything is read or downloaded.
export function readable(name, bytes = 0, mime = '') {
  const image = /\.(?:png|jpe?g|gif|webp|bmp|heic|tiff?|ico|avif)$/i.test(name) || /^image\/(?!svg)/.test(mime);
  if (image && !/\.(?:png|jpe?g|webp)$/i.test(name) && !/^image\/(?:png|jpeg|webp)$/.test(mime)) throw new Error('that is a picture: ask the user to attach it to the chat');
  const kind = image ? 'picture' : kindOf(name, mime); // 'picture': only its words are read here, seeing it stays with a picture attached to the chat
  if (kind === 'legacy-office') throw new Error('that is the old Office format (.doc, .xls, .ppt): it has to be saved as .docx, .xlsx or .pptx first');
  const max = kind === 'text' ? MAX_TEXT : MAX_FILE;
  if (bytes > max) throw new Error(`the file has ${size(bytes)}, more than the ${size(max)} that can be read`);
  return kind;
}
// ocr: false leaves scans alone (a search through many files); fromPage: where to start reading a long scan; attached: it came with a
// message (the note then asks for no from_page); signal: stop reading a scan; limits: for tests.
export async function textFromBytes(name, bytes, { mime = '', stop, ocr = true, fromPage = 1, attached = false, signal, limits } = {}) {
  const kind = readable(name, bytes.length, mime);
  if (kind === 'pdf') return pdfText(bytes, { stop, ocr, fromPage, attached, limits: { ...limits, signal } });
  if (kind === 'picture') {
    if (!ocr) throw new Error('a picture: name it to read the words in it');
    const scan = await readScan(bytes, 'picture', [1], limits);
    if (!scan.read[0]?.text) throw new Error(scan.read.length ? 'no words were read in that picture: to see it, ask the user to attach it to the chat' : 'reading that picture took too long: try again');
    const note = noteFor(scan, { picture: true });
    return { kind, text: `${note}\n\n${scan.read[0].text}`, note };
  }
  if (OFFICE[kind]) return { kind, text: await OFFICE[kind](bytes) };
  const text = decodeText(bytes);
  if (text === null) throw new Error('that is not a text file');
  return { kind: 'text', text };
}

// Cut between lines, so that a part never ends inside a word when it can be helped.
export function partsOf(text, max = PART) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + max);
    if (end < text.length) { const nl = text.lastIndexOf('\n', end), sp = text.lastIndexOf(' ', end); if (nl > at + max * 0.6) end = nl + 1; else if (sp > at + max * 0.6) end = sp + 1; else if (/[\ud800-\udbff]/.test(text[end - 1])) end -= 1; }
    out.push(text.slice(at, end));
    at = end;
  }
  return out.length ? out : [''];
}
// One part, and whether there is more.
export function onePart(text, part = 1, max = PART) {
  const parts = partsOf(text, max);
  if (part > parts.length) throw new Error(`it has only ${parts.length} part${parts.length === 1 ? '' : 's'}`);
  return { part, of: parts.length, text: parts[part - 1], ...(part < parts.length ? { more: `this is not all of it: part ${part + 1} goes on` } : {}) };
}
