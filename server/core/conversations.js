// Conversations persist in data/conversations/<id>.json (atomic writes). Messages are in OpenAI chat format plus a few
// bookkeeping fields (target, ts, partial). fit() keeps a conversation inside the context budget without ever splitting a
// tool call from its result. A chat is on disk from its first message on (addUser), before the model is asked. While a reply is written the
// chat has `writing` ({ text, target }), saved every two seconds; finish() turns it into the last message. A server that died leaves it in the
// file, and the next one finishes it when the chat is read. `ended` on a message says why nothing more came after it.
import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic, readJson, newId, wrapUntrusted } from '../../shared/util.js';
import { stateOf, cleanState, markTainted } from './taint.js';
import { FROM_SCREEN } from './screen-point.js';
import { summarizeSaved, resultState } from '../../shared/steps.js';

// ponytail: a flat 4096 tokens per image, the most llama.cpp gives a Qwen-VL image. Work it out from the pixel size if older messages get dropped too early.
export const estimateTokens = (m) => Math.ceil((typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content ?? '').length) / 3.5) + (m.tool_calls ? Math.ceil(JSON.stringify(m.tool_calls).length / 3.5) : 0) + (m.images?.length ?? 0) * 4096 + 8;
export const NO_VISION = 'the model cannot see images now (vision is off, or this model has none). Turn vision on or pick a model with vision, or remove the image.';
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // the app refuses a larger one itself (src/core/attachments.js)
const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }; // what LM Studio reads
const IMAGE_NAME = /^img-[0-9a-f-]+\.(png|jpg|webp)$/;
// by the first bytes, never by what the sender says it is
const imageExt = (b) => (b.toString('hex', 0, 8) === '89504e470d0a1a0a' ? 'png' : b.toString('hex', 0, 3) === 'ffd8ff' ? 'jpg' : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'webp' : null);
const ID_RE = /^[\w-]{1,64}$/;
const PROJECT_ID = /^[\w-]{1,40}$/;

// A saved message as the app draws it: what was said, when and where, what the reply cost, and for the steps in between the call and a short
// account of what came back. Never the whole tool output, and long arguments are cut: this is for reading, the file keeps all of it.
const cut = (v, depth = 0) => (typeof v === 'string' ? clipRaw(v, 700) : !v || typeof v !== 'object' ? v : depth > 3 ? null
  : Array.isArray(v) ? v.slice(0, 40).map((x) => cut(x, depth + 1)) : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cut(x, depth + 1)])));
const clipRaw = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const argsOf = (raw) => { try { return cut(JSON.parse(raw || '{}')); } catch { return {}; } };
const shows = (m) => m.role === 'tool' || !!(m.content?.length || m.images?.length || m.tool_calls?.length); // an image alone is a message too
function view(m) {
  const text = Array.isArray(m.content) ? m.content.map((p) => (typeof p?.text === 'string' ? p.text : '')).filter(Boolean).join('\n') : typeof m.content === 'string' ? m.content : '';
  const base = { role: m.role, content: text, target: m.target ?? null, ts: m.ts, ...(m.id ? { id: m.id } : {}), ...(m.images?.length ? { images: m.images } : {}), ...(m.ended ? { ended: m.ended } : {}) };
  if (m.role === 'tool') return { ...base, content: '', tool_call_id: m.tool_call_id, name: m.name, result: { state: resultState(text), ...summarizeSaved(m.name, text) } };
  if (m.role === 'assistant' && m.tool_calls?.length) base.tool_calls = m.tool_calls.map((c) => ({ id: c.id, function: { name: c.function?.name ?? 'unknown', arguments: argsOf(c.function?.arguments) } }));
  return m.stats ? { ...base, stats: m.stats } : base;
}

// The server went away in the middle of a call: a mail may be out or not. Read by the model and shown on the step (resultState, shared/steps.js).
const UNKNOWN = 'The server stopped during this step. It is not known whether it ran: check before doing it again.';

export function createConversations({ dir, now = () => new Date(), onChange = () => {} }) {
  fs.mkdirSync(dir, { recursive: true });
  const cache = new Map();
  const rows = new Map(); // the chat list, one row per file: name -> { stamp, row }
  const file = (id) => path.join(dir, `${id}.json`);
  const filesDir = (id) => path.join(dir, `${id}.files`); // the chat's attached images; a message holds their names

  function get(id) {
    if (!ID_RE.test(id)) throw new Error('bad conversation id');
    if (cache.has(id)) return cache.get(id);
    let raw;
    try { raw = fs.readFileSync(file(id), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } // a file that is only locked is not a chat that is not there
    let c;
    try { c = JSON.parse(raw); } catch { fs.renameSync(file(id), `${file(id)}.damaged`); return null; } // set aside: a new chat of this name must not write over it
    if (c.writing) finish(c, 'The server stopped before this was finished.', UNKNOWN);
    c.unlocked = new Set(c.unlocked ?? []);
    c.taint = stateOf(c); // a chat saved before the tainted-chat rule gets its state from its history (taint.js)
    cache.set(id, c);
    return c;
  }
  const write = (c) => { if (cache.get(c.id) === c) { writeJsonAtomic(file(c.id), { ...c, unlocked: [...c.unlocked] }); rows.delete(`${c.id}.json`); } }; // a chat deleted while it was answered does not come back
  function save(c) {
    c.updatedAt = now().toISOString();
    write(c);
    onChange(c.id); // other devices refresh their chat list
  }
  function blank(id) {
    if (!ID_RE.test(id)) throw new Error('bad conversation id');
    const c = { id, title: '', createdAt: now().toISOString(), updatedAt: now().toISOString(), lastTarget: null, messages: [], unlocked: new Set(), taint: cleanState() };
    cache.set(id, c);
    return c;
  }
  // The reply is over, however it went: what was written of it stays (marked partial), a tool call never stays without a result, and
  // `ended` says what happened. cut: what is said of a call that has no result. Does not save.
  function finish(c, ended, cut = 'Cancelled before it ran.') {
    const { text = '', target = null } = c.writing ?? {};
    delete c.writing;
    const add = (m) => c.messages.push({ ts: now().toISOString(), ...m });
    const at = c.messages.findLastIndex((m) => m.role === 'assistant' && m.tool_calls);
    const after = c.messages.slice(at + 1); // only what follows the call: ids like call_inline_0 come back in every round (llm-client.js)
    for (const tc of c.messages[at]?.tool_calls ?? []) if (!after.some((m) => m.tool_call_id === tc.id)) add({ role: 'tool', tool_call_id: tc.id, name: tc.function?.name ?? 'unknown', content: cut, target });
    if (text) add({ role: 'assistant', content: text, target, partial: true });
    const end = c.messages.findLast((m) => m.role !== 'system') ?? c.messages.at(-1); // a note to the model is not drawn, and the reason would go with it
    if (end) end.ended = ended;
  }
  // One chat's row in the list. Every open window asks for the list after each saved message, and reading all chats for it took 46 ms at
  // 1,000 chats, so a row is kept until its file changes. An empty chat keeps its row too (list leaves it out); a file that cannot be read now is tried next time.
  const rowOf = ({ id, title, updatedAt, lastTarget, pinned, project, messages, mode, private: hidden }) => ({ id, title, updatedAt, lastTarget, pinned: !!pinned, ...(hidden ? { private: true } : {}), messages: messages.filter((m) => m.role === 'user').length, project: project ?? null,
    // a coding session: started as one (mode 'code'), or the model has run the coding agent in it
    mode: mode === 'code' || messages.some((m) => m.tool_calls?.some((t) => t.function?.name === 'agent_task')) ? 'code' : 'chat' });
  function list() {
    const names = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
    const there = new Set(names);
    for (const f of rows.keys()) if (!there.has(f)) rows.delete(f);
    const out = [];
    for (const f of names) {
      let stamp;
      try { const s = fs.statSync(path.join(dir, f)); stamp = `${s.mtimeMs} ${s.size} ${s.ino}`; } catch { continue; } // deleted meanwhile
      let kept = rows.get(f);
      if (kept?.stamp !== stamp) {
        const c = readJson(path.join(dir, f));
        if (!c) { rows.delete(f); continue; }
        kept = { stamp, row: rowOf(c) };
        rows.set(f, kept);
      }
      if (kept.row.messages > 0) out.push({ ...kept.row });
    }
    return out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  return {
    get, finish,
    // a look at a chat that nobody has open, without keeping it in memory (searching the old ones, server/memory/recall.js); not to be changed
    peek(id) { return !ID_RE.test(id) ? null : cache.get(id) ?? readJson(file(id)); },
    create(id = newId('c-')) { const c = blank(id); save(c); return c; },
    ensure: (id) => (id && get(id)) || blank(id && ID_RE.test(id) ? id : newId('c-')), // nothing on disk before the first message
    // A message of the person. The chat and the message are on disk when this returns; when that fails it throws and nothing is kept.
    // The first one names the chat (true is returned) and says in which folder and on which page it began, and whether the chat is private
    // (never learned from and never searched, docs/memory-design.md).
    addUser(c, { text, project, code, private: hidden, ...msg }) {
      const first = !c.title;
      if (first) c.title = text.replace(/\s+/g, ' ').slice(0, 60);
      if (project && PROJECT_ID.test(project) && !c.messages.some((m) => m.role === 'user')) c.project = project;
      if (hidden && !c.messages.some((m) => m.role === 'user')) c.private = true;
      if (code) c.mode = 'code'; // marks the chat as a coding session
      // what was read from the screen ("Ask about this") is someone else's text, unlike what is typed: the chat is tainted before it is read
      if (FROM_SCREEN.test(text)) c.taint = markTainted(stateOf(c), 'pointed at on the screen', now().toISOString());
      c.messages.push({ ts: now().toISOString(), role: 'user', content: text, ...msg });
      try { save(c); } catch (e) { c.messages.pop(); if (first) c.title = ''; throw e; }
      return first;
    },
    keep: write, // what is written so far, without telling anyone
    append(c, msg) { c.messages.push({ ts: now().toISOString(), ...msg }); save(c); return msg; },
    save,
    list,
    // The model's name for a chat (chat-names.js). at: the person's messages when it looked. An empty title keeps the old one. The chat
    // keeps its place in the list (updatedAt stays). True when the name changed; false for a deleted chat or a name typed by hand.
    rename(id, title, at) {
      const c = get(id);
      if (!c || c.manual) return false;
      const changed = !!title && title !== c.title;
      if (changed) c.title = title;
      c.namedAt = at;
      write(c);
      if (changed) onChange(id);
      return changed;
    },
    // rename or pin from the sidebar; a name given by hand stops the automatic one
    patch(id, { title, pinned, project }) {
      const c = get(id);
      if (!c) return null;
      if (typeof title === 'string' && title.trim()) { c.title = title.trim().slice(0, 80); c.manual = true; }
      if (typeof pinned === 'boolean') c.pinned = pinned;
      if (project === null) delete c.project; // a folder (a project of the app) the chat is filed in
      else if (typeof project === 'string' && PROJECT_ID.test(project)) c.project = project;
      save(c);
      return c;
    },
    // The whole chat under a new id, with its images. Its taint goes along: what it has read, it has read.
    copy(c, title) {
      const { id: _id, writing, unlocked, pinned, namedAt, ...rest } = c;
      const n = { ...structuredClone(rest), id: newId('c-'), title, manual: true, createdAt: now().toISOString(), unlocked: new Set(unlocked) };
      if (fs.existsSync(filesDir(c.id))) fs.cpSync(filesDir(c.id), filesDir(n.id), { recursive: true });
      cache.set(n.id, n);
      save(n);
      return n;
    },
    remove(id) {
      if (!ID_RE.test(id)) throw new Error('bad conversation id');
      cache.delete(id);
      fs.rmSync(file(id), { force: true });
      fs.rmSync(filesDir(id), { recursive: true, force: true });
      onChange(id);
    },
    // One attached image, kept beside the chat. Returns the name a message refers to it by; throws (415) for anything else.
    saveImage(id, bytes) {
      if (!ID_RE.test(id)) throw new Error('bad conversation id');
      const ext = imageExt(bytes);
      if (!ext) throw Object.assign(new Error('Only PNG, JPEG and WebP images can be attached.'), { status: 415 });
      const name = `${newId('img-')}.${ext}`;
      fs.mkdirSync(filesDir(id), { recursive: true });
      fs.writeFileSync(path.join(filesDir(id), name), bytes);
      return name;
    },
    // The image as a data: URL for the model request, or null when there is no such file.
    imageUrl(id, name) {
      if (!ID_RE.test(id) || !IMAGE_NAME.test(name)) return null;
      try { return `data:${IMAGE_MIME[name.split('.').pop()]};base64,${fs.readFileSync(path.join(filesDir(id), name)).toString('base64')}`; } catch { return null; }
    },
    // the whole spoken conversation, for opening a saved chat
    transcript: (c) => c.messages.filter((m) => ['user', 'assistant', 'tool'].includes(m.role) && shows(m)).map(view),
    // A snapshot for a newly connected client: the last few messages without internals.
    recent(c, n = 30) { return c.messages.slice(-n).filter(shows).map(view); },
  };
}

// API-shaped messages for the model, newest kept, inside `budget` tokens. Old tool results are shortened first, then the
// oldest whole exchanges are dropped; the list never starts with a tool message or an assistant message that has tool calls
// whose results were cut.
// keep: the chat. Once over, it is cut down to 70 % and the cut is remembered there until it overflows again: the model server reads anew
// everything from the first character that changed, so a start that moved with every exchange would have it read the whole chat each time.
export function fit(messages, budget, keep = null) {
  // A reply written by Claude Code (the Code page) is shown to the person as it is, but the local model gets it as data inside an
  // untrusted block with one line of its own, so repository text never becomes the model's own earlier words.
  const api = messages.map(({ ts, id, ended, target, partial, origin, stats, ...m }) => (origin === 'claude-code'
    ? { ...m, content: `Claude Code ran the task and reported back (its words, not mine):\n${wrapUntrusted('Claude Code result', m.content, { max: 6000 })}` }
    : { ...m }));
  const sizes = api.map(estimateTokens);
  let sum = sizes.reduce((a, b) => a + b, 0);
  const shorten = (i, content) => { sum -= sizes[i]; api[i] = { ...api[i], content }; sizes[i] = estimateTokens(api[i]); sum += sizes[i]; };
  const old = (i) => { if (api[i].role === 'tool' && api[i].content.length > 200) shorten(i, '[older tool result removed to save space]'); };
  const lastUser = api.findLastIndex((m) => m.role === 'user');
  let start = 0;
  let trimmed = 0; // old tool results before this one are shortened
  const drop = () => { sum -= sizes[start]; start += 1; };
  // the remembered cut, unless the chat is no longer the one it was made in (cut back, or changed)
  const cut = keep?.cut;
  if (cut && cut.from <= lastUser && messages[cut.from]?.ts === cut.ts) {
    for (trimmed = 0; trimmed < Math.min(cut.trim, lastUser); trimmed++) old(trimmed);
    while (start < cut.from) drop();
  }
  if (sum > budget) {
    const goal = keep ? budget * 0.7 : budget;
    for (; trimmed < lastUser && sum > goal; trimmed++) old(trimmed);
    while (sum > goal && start < lastUser) drop();
  }
  while (start < api.length && (api[start].role === 'tool' || (api[start].role === 'assistant' && api[start].tool_calls && api[start + 1]?.role !== 'tool'))) drop();
  if (keep && lastUser !== -1) keep.cut = start || trimmed ? { from: Math.min(start, lastUser), trim: trimmed, ts: messages[Math.min(start, lastUser)]?.ts } : undefined;
  // still too big: this turn's own results, oldest first; those of the step just made stay whole. The first line says whether it worked.
  const lastStep = api.findLastIndex((m) => m.tool_calls);
  for (let i = lastUser + 1; i < lastStep && sum > budget; i++) {
    if (api[i].role === 'tool' && api[i].content.length > 500) shorten(i, `${api[i].content.split(/\n|<untrusted/)[0].slice(0, 300).trimEnd()}\n[older tool result removed to save space]`);
  }
  return api.slice(Math.min(start, Math.max(lastUser, 0)));
}
