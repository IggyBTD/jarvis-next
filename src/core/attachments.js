// Files queued for the next message. Documents are turned into text and put in the prompt
// (plain text and code, PDF, Word, PowerPoint, Excel); images go as image_url parts (visual
// model only). Extraction lives in file-extract.js; pdf.js is loaded on first use.
import { kindOf, decodeText, extractDocx, extractPptx, extractXlsx, fitToBudget, needsOcr } from '../../shared/file-extract.js';

const MAX_FILE_BYTES = 30 * 1024 * 1024;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// Characters of attached text per message when the model's context size is not known, shared between the files (textBudget gives the
// figure when it is). Longer files are cut and say so.
export const TEXT_BUDGET = 48000;

// One queue per chat, so a file never goes out in another one (drafts.js says which chat is open). In memory only. A queue holds
// items: { name, kind: 'text' | 'image', content, thumb? (a picture of a PDF's first page), scan? (a PDF the server is still reading: its
// AbortController; content is empty till then) }, the errors to show and how many files are being read.
const newQueue = () => ({ items: [], errors: [], reading: 0 });
const queues = new Map(); // chat -> queue, for the chats that are not open
let queue = newQueue();
let queueOf = '';
export const currentQueue = () => queue;
export function openQueue(chat) {
  if (chat === queueOf) return;
  if (queue.items.length || queue.errors.length || queue.reading) queues.set(queueOf, queue);
  queue = queues.get(chat) ?? newQueue();
  queues.delete(chat);
  queueOf = chat;
  notify();
}
export const renameQueue = (chat) => { queueOf = chat; };
const drop = (item) => item.scan?.abort();
export const forgetQueue = (chat) => { queues.get(chat)?.items.forEach(drop); queues.delete(chat); };

const listeners = new Set();
const notify = () => listeners.forEach((cb) => cb([...queue.items]));

export function onAttachmentsChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

let pdfjsReady = null;
// preview.src gets a picture of the first page; a page that cannot be drawn only means the card shows text instead.
async function extractPdf(buffer, preview) {
  pdfjsReady ??= Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]).then(([pdfjs, worker]) => {
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  });
  const pdfjs = await pdfjsReady;
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false });
  const doc = await task.promise;
  try {
    const first = await doc.getPage(1);
    const viewport = first.getViewport({ scale: 240 / first.getViewport({ scale: 1 }).width });
    const canvas = Object.assign(document.createElement('canvas'), { width: viewport.width, height: viewport.height });
    await first.render({ canvas, canvasContext: canvas.getContext('2d'), viewport }).promise;
    preview.src = canvas.toDataURL('image/png');
  } catch { /* no picture */ }
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const { items: runs } = await (await doc.getPage(n)).getTextContent();
    pages.push({ n, text: runs.map((r) => r.str + (r.hasEOL ? '\n' : '')).join('').trim() });
  }
  await task.destroy();
  return pages;
}

const NO_TEXT = 'no selectable text (a scanned PDF needs OCR)';
// Pages with little or no text of their own may be pictures of text, which only the server reads. The card stands for the file meanwhile and
// removing it stops the reading; nothing goes out before it is done (chat-ui.js). local: what the browser found, kept if the reading fails.
function readScan({ serverFetch }, items, file, item, local, { onFail, onNote }) {
  item.scan = new AbortController();
  items.push(item);
  notify();
  const { signal } = item.scan;
  (async () => {
    let got;
    try {
      const res = await serverFetch('/scan', { method: 'POST', headers: { 'content-type': 'application/pdf' }, body: file, signal });
      got = await res.json().catch(() => ({}));
      if (!res.ok) got = { error: got.error ?? `the server refused it (HTTP ${res.status})` };
    } catch { got = { error: 'the JARVIS server could not be reached' }; }
    const at = items.indexOf(item);
    if (signal.aborted || at === -1) return;
    delete item.scan;
    const why = got.error?.replace(/\.$/, '');
    if (why && !local.text) { items.splice(at, 1); onFail?.(`${file.name}: ${why}`); }
    else if (why) { item.content = `Pages with little or no text were not read: ${why}.\n\n${local.text}`; onNote?.(`${file.name}: some pages were not read: ${why}.`); }
    else {
      item.content = got.text;
      const missing = got.note.split('\n').filter((line) => line.startsWith('Not read')).join(' ');
      if (missing) onNote?.(`${file.name}: ${missing}`);
    }
    notify();
  })();
}

function toDataUrl(buffer, mime) {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

const EXTRACTORS = { pdf: extractPdf, docx: extractDocx, pptx: extractPptx, xlsx: extractXlsx };

// Returns an error string, or null on success. The file goes to the chat it was given in, also when another one is open by the time it is read.
// A scan is still being read by the server when this returns: what goes wrong then is told to onFail, what was left out to onNote.
export async function addFile(file, { items } = queue, { onFail, onNote } = {}) {
  const kind = kindOf(file.name, file.type);
  try {
    if (kind === 'image') {
      if (file.size > MAX_IMAGE_BYTES) return `${file.name}: image over 10 MB`;
      items.push({ name: file.name, kind: 'image', content: toDataUrl(await file.arrayBuffer(), file.type), file });
    } else {
      if (kind === 'legacy-office') return `${file.name}: old Office format, save it as .docx, .xlsx or .pptx`;
      if (file.size > MAX_FILE_BYTES) return `${file.name}: over 30 MB`;
      const buffer = await file.arrayBuffer();
      const preview = {};
      let text = kind === 'text' ? decodeText(buffer) : await EXTRACTORS[kind](buffer, preview);
      if (kind === 'pdf') {
        const pages = text, any = pages.some((p) => p.text);
        text = pages.map((p) => `--- Page ${p.n} ---\n${p.text}`).join('\n\n');
        // loaded only here: the phone takes sentParts from this file and must not get the desktop's link to the server with it
        const link = pages.some((p) => needsOcr(p.text)) ? await import('./server-link.js') : null;
        if (link?.serverMode() && link.isOnline()) { // the File, not the buffer: pdf.js has taken that one
          readScan(link, items, file, { name: file.name, kind: 'text', content: '', thumb: preview.src }, { text: any ? text : '' }, { onFail, onNote });
          return null;
        }
        if (!any) throw new Error(NO_TEXT);
      }
      if (text === null) return `${file.name}: this file type cannot be read as text`;
      if (!text.trim()) return `${file.name}: the file is empty`;
      items.push({ name: file.name, kind: 'text', content: text, thumb: preview.src });
    }
  } catch (e) {
    return `${file.name}: ${e.message || 'could not be read'}`;
  }
  notify();
  return null;
}

export function removeAttachment(index) {
  queue.items.splice(index, 1).forEach(drop);
  notify();
}

export const hasImages = () => queue.items.some((i) => i.kind === 'image');
export const hasAttachments = () => queue.items.length > 0;
export const readingScan = () => queue.items.find((i) => i.scan)?.name ?? null;
export const attachmentNames = () => queue.items.map((i) => i.name);

// What the person pointed at on the screen (point-at.js): one card with its picture and its text. `sight` says whether the model can see now.
let sight = () => false;
export const setSight = (f) => { sight = f; };
export const refreshScreen = () => { if (queue.items.some((i) => i.kind === 'screen')) notify(); };
export function addScreen({ name, text, picture }) {
  const file = picture ? new File([Uint8Array.from(atob(picture), (c) => c.charCodeAt(0))], 'screen.jpg', { type: 'image/jpeg' }) : null;
  queue.items.push({ name, kind: 'screen', content: text, image: picture ? `data:image/jpeg;base64,${picture}` : null, file });
  notify();
}
const seen = (i) => i.kind === 'screen' && !!i.image && sight();

// What a preview card draws for a file: a picture (src) or the start of its text.
export const previewOf = (i) => (i.kind === 'image' ? { name: i.name, src: i.content }
  : i.kind === 'screen' ? (seen(i) ? { name: i.name, src: i.image, type: 'SCREEN', screen: true } : { name: i.name, text: i.image ? 'Text only: no vision now' : 'Text only: no picture', type: 'SCREEN', screen: true })
    : { name: i.name, src: i.thumb, text: i.content.slice(0, 400) });

export function fileCard({ name, src, text = '', type = name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase() ?? 'FILE', screen = false }, tag = 'div') {
  const make = (t, className, textContent = '') => Object.assign(document.createElement(t), { className, textContent });
  const card = make(tag, screen ? 'file-card screen' : 'file-card');
  card.title = name;
  card.append(src ? Object.assign(make('img', 'file-pic'), { src, alt: name }) : make('span', 'file-peek', text), make('span', 'file-type', type));
  if (!src || screen) card.append(make('span', 'file-name', name)); // what was pointed at is named under its picture too
  return card;
}

const ATTACHED = /\n*<attached-file name="([^"]*)"[^>]*>\n([\s\S]*?)\n<\/attached-file>/g;
// The files and pictures of a message that was sent go back to the queue (Edit). A text file keeps the very block it was sent as, with what
// it says about where it came from and whether it was cut. Pictures that were not kept with a saved chat cannot come back.
export function putBackSent(content) {
  const parts = Array.isArray(content) ? content : [{ type: 'text', text: content ?? '' }];
  const files = parts.filter((p) => p.type === 'text').flatMap((p) => [...p.text.matchAll(ATTACHED)])
    .map(([block, name, text]) => ({ name, kind: 'text', content: text, block: block.trim() }));
  const pictures = parts.filter((p) => p.type === 'image_url').map((p) => {
    const url = p.image_url.url;
    const [head, data] = url.split(',');
    const file = new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'picture', { type: head.slice(5).split(';')[0] });
    return { name: 'Picture', kind: 'image', content: url, file };
  });
  if (!files.length && !pictures.length) return;
  queue.items.unshift(...pictures, ...files);
  notify();
}

// The reverse of takeAsContent for a saved message: what was typed, and the files that travelled inside it.
// ponytail: a file that itself holds "</attached-file>" is cut there on the card; escape it if that ever matters.
export function splitAttached(message) {
  const files = [];
  const text = message.replace(ATTACHED, (m, name, content) => {
    files.push({ name, text: content.slice(0, 400) });
    return '';
  });
  return { text, files };
}
// The same for a whole saved message, its pictures too: they are not kept with a local chat, and the server tells their names only.
const isPicture = (p) => p.type !== 'text' || p.text === '[image]';
export function sentParts(m) {
  const list = Array.isArray(m.content) ? m.content : [{ type: 'text', text: m.content ?? '' }];
  const { text, files } = splitAttached(list.filter((p) => !isPicture(p)).map((p) => p.text).join('\n'));
  const pictures = (m.images ?? list.filter(isPicture)).map(() => ({ name: 'Picture', type: 'IMAGE' }));
  return { text: m.shown ?? text, files: [...pictures, ...files] };
}

// Builds the message content for the pending text and clears the queue. images are the picture files themselves (the server
// takes them as an upload); putBack() restores the queue when the message could not be sent.
export function takeAsContent(text, budget = TEXT_BUDGET) {
  const { items } = queue;
  const taken = items.filter((i) => !i.scan); // one still being read stays for the next message: it never goes out half read
  items.splice(0, items.length, ...items.filter((i) => i.scan));
  const texts = taken.filter((i) => i.kind !== 'image');
  const textFiles = fitToBudget(texts, budget); // in the same order, and it keeps no `kind`
  const images = taken.filter((i) => i.kind === 'image' || seen(i)).map((i) => (i.kind === 'image' ? { url: i.content, file: i.file } : { url: i.image, file: i.file }));
  const files = taken.map(previewOf);
  const blocks = textFiles.map((f, n) => {
    if (texts[n].block) return texts[n].block; // sent before (putBackSent)
    const note = f.truncated ? ` truncated="first ${f.text.length} of ${f.total} characters"` : '';
    // from="screen": someone else's words, so the server taints the chat (server/core/screen-point.js FROM_SCREEN)
    return `<attached-file name="${f.name.replace(/"/g, "'").replace(/\n/g, ' ')}"${texts[n].kind === 'screen' ? ' from="screen"' : ''}${note}>\n${f.text}\n</attached-file>`;
  });
  const body = [text, ...blocks].join('\n\n');
  notify();
  const content = images.length
    ? [{ type: 'text', text: body }, ...images.map((i) => ({ type: 'image_url', image_url: { url: i.url } }))]
    : body;
  return { content, files, images: images.map((i) => i.file), putBack: () => { items.unshift(...taken); notify(); } };
}
