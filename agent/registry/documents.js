// Looking at the files on this computer, read only: find them, read what is in them, search inside them, and ask a table something. So the
// model does not guess what a file holds and does no sums over rows in its head. Every path goes through safePath (config/server/files.json);
// hidden files and files that hold keys are not opened. What comes back is outside content and marks the chat (server/core/taint.js).
import fs from 'node:fs';
import path from 'node:path';
import { action, safePath, rootsFor } from './common.js';
import { kindOf, xlsxSheets } from '../../shared/file-extract.js';
import { MAX_FILE, onePart, readable, textFromBytes } from '../../shared/doc-text.js';
import { makeTable, overview, parseCsv, queryTable } from '../../shared/table.js';

const SKIP_DIRS = new Set(['node_modules', '$recycle.bin', 'system volume information', '__pycache__', 'venv', 'appdata']);
const SECRET = /^(?:id_(?:rsa|dsa|ecdsa|ed25519).*|credentials?(?:\.\w+)?|secrets?\.\w+|(?:auth|token)s?\.json|.*\.(?:pem|key|p12|pfx|kdbx|ppk|keystore|jks|asc|gpg|ovpn|wallet))$/i;
// Kept in OneDrive or iCloud and not on the disk: opening one downloads it, so a search leaves them out.
const away = (s) => s.size > 4096 && s.blocks === 0;
const plain = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const stat = (p) => { try { return fs.statSync(p); } catch { return null; } };
const size = (n) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const day = (ms) => { const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60_000); return d.toISOString().slice(0, 16).replace('T', ' '); };
const breathe = () => new Promise((r) => setImmediate(r)); // the agent answers others in between

const hidden = (full, ctx) => { const root = rootsFor(ctx).find((r) => full.toLowerCase().startsWith(r.toLowerCase())); return path.relative(root ?? path.parse(full).root, full).split(/[\\/]/).some((s) => s.startsWith('.') && s !== '.'); };
export function guard(full, ctx) {
  if (hidden(full, ctx) || SECRET.test(path.basename(full))) throw new Error('that file is hidden or holds keys: JARVIS does not open it');
  return full;
}

// "Downloads/x.pdf" means the folder of that name among the allowed ones; without a folder in front it is the workspace, as everywhere
export function place(raw, ctx) {
  const roots = rootsFor(ctx), segs = String(raw ?? '').trim().split(/[\\/]+/).filter(Boolean);
  const root = path.isAbsolute(String(raw ?? '')) || /^~/.test(raw) ? null : roots.find((r) => path.basename(r).toLowerCase() === segs[0]?.toLowerCase());
  if (root) return safePath(path.join(root, ...segs.slice(1)), ctx);
  const under = path.isAbsolute(String(raw ?? '')) || /^~/.test(raw) || !segs.length ? null : [ctx.workspaceDir, ...roots].map((r) => path.join(r, ...segs)).find((p) => stat(p)); // "School" in Documents
  return safePath(under ?? raw, ctx);
}
const foldersOf = (raw, ctx) => { if (!raw?.trim()) return rootsFor(ctx).filter((r) => stat(r)?.isDirectory()); const p = guard(place(raw, ctx), ctx); if (!stat(p)) throw new Error(`there is no ${raw}. The folders are: ${rootsFor(ctx).join(', ')}`); return [p]; };

async function* files(starts, ctx, { deep = true, stop, dirs = false } = {}) {
  let seen = 0;
  const done = new Set(), queue = [...starts];
  while (queue.length) {
    const dir = queue.shift();
    if (done.has(dir)) continue;
    done.add(dir);
    let list;
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of list) {
      if (e.name.startsWith('.') || e.name.startsWith('~$') || e.isSymbolicLink() || SKIP_DIRS.has(e.name.toLowerCase())) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { if (deep) queue.push(full); if (dirs) yield { full, dir: true }; continue; }
      if (!e.isFile()) continue;
      if (++seen % 200 === 0) await breathe();
      if (seen > 50_000 || stop?.()) { if (stop) stop.cut = true; return; }
      const s = stat(full);
      if (s) yield { full, size: s.size, at: s.mtimeMs, away: away(s) };
    }
  }
}

// A file by its path, or by its name alone when just one in the allowed folders is called that.
async function one(raw, ctx) {
  let p = null, why = null;
  try { p = place(raw, ctx); } catch (e) { why = e; }
  if (p && stat(p)?.isFile()) return guard(p, ctx);
  if (p && stat(p)?.isDirectory()) throw new Error('that is a folder: find_files shows what is in it');
  if (/[\\/]/.test(raw)) throw why ?? new Error(`there is no file ${raw}: look for it with find_files`);
  const want = plain(raw.trim()), hits = [], close = [];
  for await (const f of files(rootsFor(ctx), ctx)) { const n = plain(path.basename(f.full)); if (n === want || n.replace(/\.[^.]+$/, '') === want) hits.push(f.full); else if (n.includes(want)) close.push(f.full); if (hits.length > 9) break; }
  const list = hits.length ? hits : close;
  if (list.length === 1) return guard(list[0], ctx);
  throw new Error(list.length ? `several files fit, give the whole path: ${list.slice(0, 8).join(' | ')}` : `no file is called ${raw}: look for it with find_files`);
}

const textOf = (file, o) => { const s = fs.statSync(file), name = path.basename(file); readable(name, s.size); return textFromBytes(name, fs.readFileSync(file), o); };
const cache = new Map(); // the last few documents, so the next part does not read the whole PDF again
async function remembered(file, fromPage = 1) {
  const s = fs.statSync(file), key = `${file}|${s.size}|${s.mtimeMs}|${fromPage}`;
  if (!cache.has(key)) { const got = await textOf(file, { fromPage }); if (got.text.length > 4_000_000) return got; cache.set(key, got); if (cache.size > 3) cache.delete(cache.keys().next().value); }
  return cache.get(key);
}

async function tablesOf(file) {
  const kind = kindOf(path.basename(file));
  if (kind === 'xlsx') { if (fs.statSync(file).size > MAX_FILE) throw new Error('the file is too large'); return (await xlsxSheets(fs.readFileSync(file))).map((s) => ({ name: s.name, rows: s.rows, typed: true, cut: s.cut })); }
  if (kind !== 'text') throw new Error('that is not a table: it works on .csv, .tsv, .xlsx and .json');
  const { text } = await textOf(file);
  if (/\.json$/i.test(file)) {
    let v; try { v = JSON.parse(text); } catch { throw new Error('the JSON is not valid'); }
    const list = Array.isArray(v) ? v : Object.values(v ?? {}).find((x) => Array.isArray(x) && x.length && typeof x[0] === 'object');
    if (!Array.isArray(list) || !list.length || typeof list[0] !== 'object' || !list[0]) throw new Error('the JSON holds no list of objects');
    const keys = [...new Set(list.slice(0, 5000).flatMap((o) => Object.keys(o ?? {})))];
    return [{ name: 'json', typed: true, rows: [keys, ...list.map((o) => keys.map((k) => { const x = o?.[k]; return x === null || x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x); }))] }];
  }
  const { rows, comma } = parseCsv(text);
  return [{ name: path.basename(file), rows, comma }];
}

export const documents = {
  find_files: action({ async run({ name = '', path: p, type = '', days, sort = 'newest', only_here: here = false }, ctx) {
    const started = Date.now(), stop = () => Date.now() - started > 15_000, starts = foldersOf(p, ctx);
    if (stat(starts[0])?.isFile()) { const s = stat(starts[0]); return { path: starts[0], size: size(s.size), changed: day(s.mtimeMs), created: day(s.birthtimeMs) }; }
    const words = plain(name).split(/[\s*]+/).filter(Boolean), kinds = type.toLowerCase().split(/[\s,;]+/).map((t) => t.replace(/^\*?\./, '')).filter(Boolean), since = days ? Date.now() - days * 86_400_000 : 0;
    const found = [], folders = [], by = new Map(); let bytes = 0;
    for await (const f of files(starts, ctx, { deep: !here, stop, dirs: true })) {
      const base = plain(path.basename(f.full)); if (!words.every((w) => base.includes(w))) continue;
      if (f.dir) { if (!kinds.length && !days && (here || words.length)) folders.push(f.full); continue; }
      const ext = path.extname(base).slice(1) || 'none'; if ((kinds.length && !kinds.includes(ext)) || f.at < since) continue;
      found.push(f); bytes += f.size; const k = by.get(ext) ?? [0, 0]; by.set(ext, [k[0] + 1, k[1] + f.size]);
    }
    found.sort(sort === 'largest' ? (a, b) => b.size - a.size : sort === 'oldest' ? (a, b) => a.at - b.at : sort === 'name' ? (a, b) => a.full.localeCompare(b.full, 'en', { numeric: true }) : (a, b) => b.at - a.at);
    return { looked_in: starts, files: found.length, total_size: size(bytes), by_type: Object.fromEntries([...by].sort((a, b) => b[1][1] - a[1][1]).slice(0, 12).map(([k, [n, b]]) => [k, `${n} file${n === 1 ? '' : 's'}, ${size(b)}`])), ...(folders.length ? { folders: folders.slice(0, 30) } : {}), first: found.slice(0, 30).map((f) => ({ path: f.full, size: size(f.size), changed: day(f.at) })), ...(stop.cut ? { note: 'stopped early, there is more: give a folder in path' } : {}) };
  } }),
  read_document: action({ async run({ path: p, part = 1, from_page: from = 1 }, ctx) {
    const file = await one(p, ctx), got = await remembered(file, from), { more, ...rest } = onePart(got.text, part);
    return { path: file, ...(got.pages ? { pages: got.pages } : {}), ...rest, ...(more ? { more: `${more}, search_text finds a place in it` } : {}) };
  } }),
  search_text: action({ async run({ text, path: p }, ctx) {
    const started = Date.now(), stop = () => Date.now() - started > 25_000, want = plain(text).replace(/\s+/g, ' ').trim(), hits = [], failed = [];
    if (want.length < 2) throw new Error('text needs at least two letters');
    let starts, looked = 0, bytes = 0, all = 0;
    try { starts = foldersOf(p, ctx); } catch (e) { if (!p || /[\\/]/.test(p)) throw e; starts = [await one(p, ctx)]; }
    let cloud = 0, scan = '';
    const single = stat(starts[0])?.isFile(), READ = /\.(?:txt|md|markdown|csv|tsv|json|html?|xml|ya?ml|log|tex|rtf|ics|srt|py|js|mjs|ts|java|c|h|cpp|cs|sql|css|docx|pptx|xlsx|pdf)$/i;
    const list = []; if (single) list.push({ full: starts[0], size: 0, at: 0 }); else for await (const f of files(starts, ctx, { stop })) if (READ.test(f.full) && !SECRET.test(path.basename(f.full)) && f.size <= (/\.(?:pdf|docx|pptx|xlsx)$/i.test(f.full) ? MAX_FILE : 2 * 1024 * 1024)) { if (f.away) cloud += 1; else list.push(f); }
    list.sort((a, b) => b.at - a.at);
    for (const f of list) {
      if (hits.length >= 20 || stop() || bytes > 300 * 1024 * 1024) break;
      looked += 1; bytes += f.size; await breathe();
      let body; try { const got = single ? await remembered(f.full) : await textOf(f.full, { stop, ocr: false }); if (single && got.note) scan = got.note; body = got.text.slice(got.note?.length ?? 0); } catch (e) { if (single) throw e; if (/\.(?:pdf|docx|pptx|xlsx)$/i.test(f.full)) failed.push(`${path.basename(f.full)}: ${String(e.message).slice(0, 80)}`); continue; }
      // one letter in, one letter out: the place found in the plain text is the place in the real one
      const src = body.normalize('NFC').replace(/\s/g, ' '), flat = [...src].map((c) => { const x = plain(c); return x.length === c.length ? x : c.toLowerCase().length === c.length ? c.toLowerCase() : c; }).join(''), rx = new RegExp(want.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, ' +'), 'g'), at = [...flat.matchAll(rx)].map((m) => [m.index, m[0].length]);
      if (!at.length) continue;
      all += at.length; const real = body.normalize('NFC'), marks = [...real.matchAll(/^--- ((?:Page|Slide|Sheet:) .+?) ---$/gm)], wide = single ? 140 : 90, show = [];
      let last = -1; for (const [i, n] of at) { if (show.length >= (single ? 15 : 3)) break; if (i < last) continue; last = i + n + wide; const head = marks.filter((m) => m.index <= i).at(-1)?.[1]; show.push(`${head ? `${head}: ` : ''}${i > wide ? '...' : ''}${real.slice(Math.max(0, i - wide), last).replace(/\s+/g, ' ').trim()}${last < real.length ? '...' : ''}`); }
      hits.push({ path: f.full, times: at.length, places: show });
    }
    return { text, ...(scan ? { scan } : {}), found_in: hits.length, times: all, files: hits, looked_in: `${looked} of ${list.length} files${looked < list.length ? ', newest first: give a folder in path for the rest' : ''}`, ...(cloud ? { not_on_this_disk: `${cloud} files are only in the cloud and were not searched` } : {}), ...(failed.length ? { not_read: failed.slice(0, 5).concat(failed.length > 5 ? [`and ${failed.length - 5} more`] : []) } : {}) };
  } }),
  query_table: action({ async run({ path: p, sheet, ...ask }, ctx) {
    const file = await one(p, ctx), tables = await tablesOf(file), names = tables.map((t) => t.name);
    const t = sheet ? tables.find((x) => plain(x.name) === plain(sheet)) : tables.find((x) => x.rows.some((r) => r.some((c) => c))) ?? tables[0];
    if (!t) throw new Error(`there is no sheet "${sheet}". Sheets: ${names.join(', ')}`);
    const table = makeTable(t.rows, t), asked = ['where', 'group_by', 'calc', 'sort', 'columns'].some((k) => ask[k]);
    return { path: file, ...(names.length > 1 ? { sheet: t.name, other_sheets: names.filter((n) => n !== t.name) } : {}), ...(asked ? queryTable(table, ask) : overview(table)), ...(t.cut || table.notes.length ? { notes: [...(t.cut ? [`this sheet is too large to read whole: some of its ${t.cut} are left out, so a total over it is not complete`] : []), ...table.notes].slice(0, 6) } : {}), ...(table.headerRow === null ? { no_names: 'the table has no row of names, so the columns are numbered' } : {}) };
  } }),
};
