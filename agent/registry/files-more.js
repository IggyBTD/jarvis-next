// Changing part of a file, making a Word, Excel or PDF file, and the two halves of a file that comes from the server or goes to the other
// computer (system actions: the server's own transfer code calls them, never the model).
import fs from 'node:fs';
import path from 'node:path';
import { action, rootsFor, writablePath } from './common.js';
import { guard, place } from './documents.js';
import { docx, pdf, xlsx } from '../../shared/doc-write.js';

const MAX_EDIT = 2 * 1024 * 1024, MAX_MOVE = 40 * 1024 * 1024, CHUNK = 480 * 1024;
const MAKE = { '.docx': docx, '.xlsx': xlsx, '.pdf': pdf };
// What may arrive from outside: things that are looked at, never things that run
const ARRIVES = new Set(['.txt', '.md', '.csv', '.tsv', '.json', '.log', '.tex', '.rtf', '.ics', '.pdf', '.docx', '.xlsx', '.pptx', '.odt', '.ods', '.odp', '.epub', '.pages', '.numbers', '.key', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.bmp', '.tif', '.tiff', '.mp3', '.wav', '.flac', '.m4a', '.aac', '.aif', '.aiff', '.ogg', '.mp4', '.mov', '.mkv', '.webm', '.zip']);
const stat = (p) => { try { return fs.statSync(p); } catch { return null; } };
const lineOf = (text, at) => text.slice(0, at).split('\n').length;

// One place in a text, found exactly; when it is not there word for word, the nearest line is shown so that the next try fits.
export function replaceIn(text, find, replace, all = false) {
  const crlf = /\r\n/.test(text), f = crlf ? find.replace(/\r?\n/g, '\r\n') : find, r = crlf ? replace.replace(/\r?\n/g, '\r\n') : replace;
  const times = text.split(f).length - 1;
  if (!times) {
    const flat = (s) => s.replace(/\s+/g, ' ').trim().toLowerCase(), first = flat(find.split('\n').find((l) => l.trim()) ?? ''), lines = text.split(/\r?\n/), i = first ? lines.findIndex((l) => flat(l).includes(first.slice(0, 40))) : -1;
    throw new Error(`that text is not in the file as you wrote it${i >= 0 ? `. Line ${i + 1} is: ${JSON.stringify(lines[i].slice(0, 200))}` : ': read the file first and copy it exactly'}`);
  }
  if (times > 1 && !all) throw new Error(`that text is there ${times} times: give more of the lines around it, or set all`);
  return { text: text.split(f).join(r), times, line: lineOf(text, text.indexOf(f)) };
}

export const filesMore = {
  edit_file: action({
    describe: (a) => ({ would: `change ${a.path}`, find: a.find, replace: a.replace }),
    async run({ path: p, find, replace, all }, ctx) {
      const file = guard(writablePath(place(p, ctx), ctx), ctx), s = stat(file);
      if (!s?.isFile()) throw new Error('there is no such file');
      if (s.size > MAX_EDIT) throw new Error('the file is too large to edit');
      const bytes = fs.readFileSync(file);
      let text; try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); } catch { throw new Error('that file is not saved as UTF-8 text, so editing it could damage it'); }
      const got = replaceIn(text, find, replace, all === true), tmp = `${file}.jarvis-tmp`;
      fs.writeFileSync(tmp, got.text); fs.renameSync(tmp, file); // whole or not at all
      return { changed: file, times: got.times, at_line: got.line };
    },
  }),
  make_document: action({
    describe: (a) => ({ would: `${a.overwrite ? 'make or replace' : 'make'} ${a.path}`, content: a.content }),
    async run({ path: p, content, overwrite }, ctx) {
      const ext = path.extname(p).toLowerCase(), make = MAKE[ext];
      if (!make) throw new Error('path must end in .docx, .xlsx or .pdf');
      const file = guard(writablePath(place(p, ctx), ctx, { also: ext }), ctx);
      if (stat(file) && !overwrite) throw new Error('the file already exists; nothing was overwritten (set overwrite to replace it)');
      const bytes = make(content);
      fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, bytes);
      return { made: file, size: bytes.length };
    },
  }),
  file_out: action({ maxResult: 1_000_000, async run({ path: p, offset = 0 }, ctx) {
    const file = guard(place(p, ctx), ctx), s = stat(file);
    if (!s?.isFile()) throw new Error('there is no such file');
    if (s.size > MAX_MOVE) throw new Error('the file is larger than 40 MB');
    const fd = fs.openSync(file, 'r');
    try { const buf = Buffer.alloc(Math.max(0, Math.min(CHUNK, s.size - offset))); fs.readSync(fd, buf, 0, buf.length, offset); return { name: path.basename(file), size: s.size, data: buf.toString('base64'), done: offset + buf.length >= s.size }; } finally { fs.closeSync(fd); }
  } }),
  // Arrives in Downloads, in a folder of its own. offset 0 starts it; done puts it in its place under a name that is free.
  file_in: action({ async run({ name, id, offset, data, done }, ctx) {
    const clean = path.basename(String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')).replace(/^\.+/, '').replace(/[. ]+$/, '').slice(-120), ext = path.extname(clean).toLowerCase(); // eslint-disable-line no-control-regex
    if (!clean || !ARRIVES.has(ext)) throw new Error(`JARVIS does not take in ${ext || 'that kind of'} files: only documents, pictures, sound, video and zip`);
    const down = rootsFor(ctx).find((r) => /downloads$/i.test(r)) ?? ctx.workspaceDir, dir = path.join(down, 'From JARVIS'), tmp = path.join(dir, `.${id}.part`);
    fs.mkdirSync(dir, { recursive: true });
    const buf = Buffer.from(data, 'base64'), have = stat(tmp)?.size ?? 0;
    if (offset === 0) fs.writeFileSync(tmp, buf); else { if (have !== offset) throw new Error('a part of the file went missing: start again'); fs.appendFileSync(tmp, buf); }
    if (offset + buf.length > MAX_MOVE) { fs.rmSync(tmp, { force: true }); throw new Error('the file is larger than 40 MB'); }
    if (!done) return { got: offset + buf.length };
    const base = path.basename(clean, path.extname(clean)); let to = path.join(dir, clean);
    for (let n = 2; stat(to); n++) to = path.join(dir, `${base} (${n})${path.extname(clean)}`);
    fs.renameSync(tmp, to);
    return { saved: to, size: offset + buf.length };
  } }),
};
