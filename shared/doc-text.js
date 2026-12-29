// The text of a document from its bytes, wherever it came from: the disk (agent/registry/documents.js), a mail or a cloud drive (server/core).
// PDF through pdf.js, loaded on first use; Office and plain text through file-extract.js. The bytes are only parsed, nothing in them runs.
import { decodeText, extractDocx, extractPptx, extractXlsx, kindOf } from './file-extract.js';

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

const OFFICE = { docx: extractDocx, pptx: extractPptx, xlsx: extractXlsx };
const size = (n) => `${(n / 1024 ** 2).toFixed(1)} MB`;
// What a file is, or why its text cannot be had, by its name and size: asked before anything is read or downloaded.
export function readable(name, bytes = 0, mime = '') {
  if (/\.(?:png|jpe?g|gif|webp|bmp|heic|tiff?|ico|avif)$/i.test(name) || /^image\/(?!svg)/.test(mime)) throw new Error('that is a picture: ask the user to attach it to the chat');
  const kind = kindOf(name, mime);
  if (kind === 'legacy-office') throw new Error('that is the old Office format (.doc, .xls, .ppt): it has to be saved as .docx, .xlsx or .pptx first');
  const max = kind === 'text' ? MAX_TEXT : MAX_FILE;
  if (bytes > max) throw new Error(`the file has ${size(bytes)}, more than the ${size(max)} that can be read`);
  return kind;
}
export async function textFromBytes(name, bytes, { mime = '', stop } = {}) {
  const kind = readable(name, bytes.length, mime);
  if (kind === 'pdf') {
    const { total, pages } = await pdfPages(bytes, { stop });
    if (!pages.some((p) => p.text)) throw new Error('the PDF holds pictures of text and no text (a scan), so it cannot be read as text');
    return { kind, pages: total, text: pages.map((p) => `--- Page ${p.n} ---\n${p.text}`).join('\n\n') };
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
