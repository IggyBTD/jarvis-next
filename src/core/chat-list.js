// The sidebar's list of saved chats and the title of the chat that is open.
// Pinned holds the pinned chats and then the folders (a project is a folder: open it to see its chats, drop a chat on it to file it);
// Recents holds the rest. Both sections fold. Search, inline rename, a right-click menu, and a typing animation when the model names a chat.
// Shift, Ctrl and the keyboard select several chats, to file, pin or delete them at once.
// Everything that changes a chat goes through `jarvis:session-op` (chat-ui.js owns the open conversation).
import { listSessions } from './sessions.js';
import { runAppCommand } from './chat-ui.js';
import { setMathText } from './inline-math.js';
import { setPage } from './whiteboard-mode.js';
import { registerContext, openMenuAt as openButtonMenu } from './native-chrome.js';
import { ask } from './ask.js';
import { listProjects, getProjectById, onProjects, createProject, updateProject, deleteProject } from './projects.js';
import { icon } from '../icons/index.js';
import { pageZoom } from './zoom.js';
import { serverMode, getConvId, chatStates, onLink, chatLock } from './server-link.js';
import { knownPrivate } from './private-chat.js';

const $ = (id) => document.getElementById(id);
const list = $('chat-list');
const title = $('chat-title');
const input = $('hud-chat-input');
const out = $('chat-output');

const still = matchMedia('(prefers-reduced-motion: reduce)');
let sessions = [];
let current = '';
let query = '';
let typing = null; // { id, name }: the chat the model just named, typed out once in the list

const op = (detail) => document.dispatchEvent(new CustomEvent('jarvis:session-op', { detail }));

// Commands of the app itself go through chat-ui.js like typed ones, but leave the message field and its draft alone.
export const run = runAppCommand;
export function openSession(s) {
  current = s.id;
  setPage(s.mode === 'code' ? 'code' : 'chat');
  run(`/resume ${s.id}`);
}

// --- typing animation ---------------------------------------------------------------------
const typers = new WeakMap();
export function typeInto(el, text) {
  clearInterval(typers.get(el));
  if (still.matches || !text || text.includes('$')) { setMathText(el, text); return; } // a name with maths in it appears whole, typeset
  let n = 0;
  el.textContent = '';
  el.classList.add('typing');
  const t = setInterval(() => {
    n += 1;
    el.textContent = text.slice(0, n);
    if (n >= text.length) { clearInterval(t); el.classList.remove('typing'); }
  }, 32);
  typers.set(el, t);
}

// --- the list ---------------------------------------------------------------------
let asked = 0; // of the lists under way only the newest is shown: an older one can arrive after it
export async function refreshChats() {
  const mine = ++asked;
  let all = sessions; // the server is away: the list stays as it was
  try { if (chatLock.status === 'open') all = (await listSessions()) ?? []; } catch { /* or a plain browser, which has no session store */ }
  if (mine !== asked) return;
  if (chatLock.status !== 'open') all = []; // locked, or not known yet: no title is kept here
  sessions = Array.isArray(all) ? all.sort((a, b) => b.updated - a.updated) : [];
  knownPrivate(sessions.filter((s) => s.private).map((s) => s.id));
  paint();
  paintChats();
  syncHead();
}

const note = (text) => Object.assign(document.createElement('div'), { className: 'chat-list-empty', textContent: text });

// A chat in the list: the row, and a "more" button at its right that shows on hover and opens the right-click menu.
function row(s) {
  const wrap = Object.assign(document.createElement('div'), { className: 'chat-row' });
  const b = chatButton(s);
  const more = Object.assign(document.createElement('button'), { type: 'button', className: 'ci-more', title: 'More', innerHTML: icon('more', { size: 16 }) });
  more.setAttribute('aria-label', `More for ${s.name || 'this chat'}`);
  more.dataset.key = `m:${s.id}`;
  more.addEventListener('click', (e) => { e.stopPropagation(); openMenuAt(b, more); });
  wrap.append(b, more);
  return wrap;
}
function openMenuAt(target, anchor) {
  const r = anchor.getBoundingClientRect();
  target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left), clientY: Math.round(r.bottom) }));
}
function chatButton(s) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: `chat-item${s.id === current ? ' current' : ''}` });
  b.dataset.id = s.id;
  b.dataset.key = `c:${s.id}`;
  if (s.id === current) b.setAttribute('aria-current', 'true');
  const name = Object.assign(document.createElement('span'), { className: 'ci-name' });
  if (typing?.id === s.id) { typeInto(name, typing.name); typing = null; } else setMathText(name, s.name || 'Untitled');
  b.append(name);
  const project = s.project && getProjectById(s.project);
  if (project) b.append(Object.assign(document.createElement('span'), { className: 'ci-tag', textContent: project.name }));
  b.append(Object.assign(document.createElement('span'), { className: 'ci-state' })); // filled by syncStates
  if (s.private) b.append(Object.assign(document.createElement('span'), { className: 'ci-private', title: 'Not remembered', role: 'img', ariaLabel: 'Not remembered', innerHTML: icon('memory-off', { size: 14 }) }));
  if (s.mode === 'code') b.append(Object.assign(document.createElement('span'), { className: 'ci-kind', title: 'Code session', innerHTML: icon('code', { size: 14 }) })); // always the last thing in the row, so every row ends the same way
  b.title = s.name;
  b.addEventListener('click', (e) => {
    if (e.shiftKey) pickRange(b);
    else if (e.ctrlKey || e.metaKey) { anchor = spot(b); if (!picked.delete(s.id)) picked.add(s.id); syncPicked(); }
    else { unpick(); openSession(s); anchor = spot(b); return; }
    b.focus({ preventScroll: true, focusVisible: !e.detail }); // the press was held back (no text selected); a ring only for the keyboard
  });
  b.addEventListener('dblclick', (e) => { if (!e.shiftKey && !e.ctrlKey && !e.metaKey) rename(b, s); });
  return b;
}

// --- which chats are working ---------------------------------------------------------------------
// A spinner on a chat the model is answering in, an amber dot where an approval waits, a dot on a chat that finished while another
// was open. Set in place on the existing rows (no rebuild), so a click or drag in the list is not interrupted. A folder or a folded
// section carries, for the chats it does not show, the most urgent state and the fill that marks the open chat.
const STATE_TEXT = { running: 'Working', waiting: 'Needs your approval', unseen: 'New reply' };
const URGENCY = ['waiting', 'running', 'unseen'];
function setState(node, st, name) {
  if (st) node.dataset.state = st; else delete node.dataset.state;
  const mark = node.querySelector(':scope > .ci-state');
  if (mark) mark.textContent = st ? STATE_TEXT[st] : '';
  if (node.classList.contains('chat-item')) node.title = st ? `${name}: ${STATE_TEXT[st].toLowerCase()}` : name;
}
function syncStates() {
  const states = serverMode() ? chatStates() : new Map();
  const nameOf = new Map(sessions.map((s) => [s.id, s.name || 'Untitled']));
  for (const b of list.querySelectorAll('.chat-item')) setState(b, states.get(b.dataset.id) ?? null, nameOf.get(b.dataset.id) ?? '');
  const shown = new Set([...list.querySelectorAll('.chat-item')].map((b) => b.dataset.id));
  const stand = (el, name, chats) => { // el stands in for these chats
    const st = URGENCY.find((u) => chats.some((s) => states.get(s.id) === u));
    const open = chats.some((s) => s.id === current);
    if (st) el.dataset.state = st; else delete el.dataset.state;
    el.classList.toggle('holds-open', open);
    const says = [open && 'holds the open chat', st && STATE_TEXT[st].toLowerCase()].filter(Boolean).join(', ');
    el.title = says ? `${name}: ${says}` : el.matches('.folder-item') ? name : '';
    if (says) el.setAttribute('aria-label', `${name}, ${says}`); else el.removeAttribute('aria-label');
  };
  for (const f of list.querySelectorAll('.folder-item')) stand(f, getProjectById(f.dataset.id)?.name ?? '', sessions.filter((s) => s.project === f.dataset.id && !shown.has(s.id)));
  for (const t of list.querySelectorAll('.sec-toggle')) stand(t, t.textContent, folded.has(t.dataset.section) ? sessions.filter((s) => underPinned(s) === (t.dataset.section === 'pinned')) : []);
}
onLink((e) => { if (e.type === 'chat-states') syncStates(); });

// --- folders ---------------------------------------------------------------------
const OPEN_KEY = 'jarvis.folders.open';
let openFolders = new Set();
try { openFolders = new Set(JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]')); } catch { /* none open */ }
const saveOpen = () => { try { localStorage.setItem(OPEN_KEY, JSON.stringify([...openFolders])); } catch { /* storage blocked */ } };
let renamingFolder = null;
const FIRST = 5; // the chats an open folder shows before "View all"
const wholeFolders = new Set(); // the folders showing every chat, until the app is closed
let filed = ''; // the chat dropped into a folder last: shown there even when it is an old one
// The first n, and always the open chat (a pinned one is already at the top).
const firstOf = (chats, n) => chats.filter((s, i) => i < n || s.id === filed || (s.id === current && !s.pinned));
const underPinned = (s) => !!(s.pinned || (s.project && getProjectById(s.project)));

// --- the two sections, which fold ---------------------------------------------------------------------
const FOLD_KEY = 'jarvis.sections.folded';
let folded = new Set();
try { folded = new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? '[]')); } catch { /* none folded */ }
function fold(id, on) {
  if (on) folded.add(id); else folded.delete(id);
  try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); } catch { /* storage blocked */ }
  paint();
}
function section(id, text) {
  const head = Object.assign(document.createElement('div'), { className: 'list-label' });
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'sec-toggle', innerHTML: `${text}${icon('chevron-down', { size: 14 })}` });
  b.dataset.section = id;
  b.dataset.key = `s:${id}`;
  b.setAttribute('aria-expanded', String(!folded.has(id)));
  b.addEventListener('click', () => fold(id, !folded.has(id)));
  head.append(b);
  return head;
}

function folderRow(p, chats) {
  const isOpen = openFolders.has(p.id);
  const b = Object.assign(document.createElement('div'), { className: 'folder-item', role: 'button', tabIndex: 0 });
  b.dataset.id = p.id;
  b.dataset.key = `f:${p.id}`;
  b.setAttribute('aria-expanded', String(isOpen));
  b.insertAdjacentHTML('beforeend', icon(isOpen ? 'folder-open' : 'folder'));
  if (renamingFolder === p.id) {
    const field = Object.assign(document.createElement('input'), { className: 'ci-edit', value: p.name, maxLength: 60, spellcheck: false });
    field.setAttribute('aria-label', 'Folder name');
    b.append(field);
    queueMicrotask(() => { field.focus(); field.select(); });
    let done = false;
    const finish = (save) => { if (done) return; done = field.dataset.done = true; renamingFolder = null; const name = field.value.trim(); if (save && name && name !== p.name) updateProject(p.id, { name }); else paint(); };
    field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') finish(true); else if (e.key === 'Escape') finish(false); });
    field.addEventListener('blur', () => finish(true));
    field.addEventListener('click', (e) => e.stopPropagation());
  } else {
    b.append(Object.assign(document.createElement('span'), { className: 'ci-name', textContent: p.name }), Object.assign(document.createElement('span'), { className: 'ci-count', textContent: String(chats.length) }));
  }
  const toggle = () => { if (openFolders.has(p.id)) openFolders.delete(p.id); else openFolders.add(p.id); saveOpen(); paint(); };
  b.addEventListener('click', () => { if (renamingFolder !== p.id) toggle(); });
  b.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === b) { e.preventDefault(); toggle(); } });
  b.addEventListener('dblclick', () => { renamingFolder = p.id; paint(); });
  b.dataset.dropFolder = p.id; // a chat dragged here goes into the folder
  return b;
}

// What an open folder shows, behind one thin line: up to five chats, newest first, then "View all".
function folderChats(p, mine) {
  const box = Object.assign(document.createElement('div'), { className: 'folder-chats' });
  const whole = wholeFolders.has(p.id);
  const some = firstOf(mine, whole ? mine.length : FIRST);
  box.append(...some.map((s) => {
    const r = row(s);
    r.classList.add('in-folder');
    r.querySelector('.ci-tag')?.remove();
    if (s.pinned) { const b = r.firstChild; b.classList.remove('current'); b.removeAttribute('aria-current'); } // its row at the top carries the mark
    return r;
  }));
  if (!mine.length) box.append(note('Empty. Drag a chat here.'));
  if (some.length < mine.length || (whole && mine.length > FIRST)) {
    const all = Object.assign(document.createElement('button'), { type: 'button', className: 'folder-all', textContent: whole ? 'Show less' : 'View all' });
    all.setAttribute('aria-label', whole ? `Show less of ${p.name}` : `View all ${mine.length} chats in ${p.name}`);
    all.dataset.key = `a:${p.id}`;
    all.addEventListener('click', () => { if (whole) wholeFolders.delete(p.id); else wholeFolders.add(p.id); paint(); });
    box.append(all);
  }
  return box;
}

function pinnedHeader() {
  const head = section('pinned', 'Pinned');
  head.classList.add('with-action');
  const add = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', id: 'folder-add', title: 'New folder', innerHTML: icon('folder-plus', { size: 16 }) });
  add.setAttribute('aria-label', 'New folder');
  add.addEventListener('click', () => { const p = createProject('New folder'); openFolders.add(p.id); saveOpen(); renamingFolder = p.id; fold('pinned', false); });
  const acts = Object.assign(document.createElement('span'), { className: 'list-acts' });
  if (chatLock.set) {
    const shut = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', id: 'chats-lock', title: 'Lock chats', innerHTML: icon('lock', { size: 16 }) });
    shut.setAttribute('aria-label', 'Lock chats');
    shut.addEventListener('click', () => chatLock.lock());
    acts.append(shut);
  }
  acts.append(add);
  head.append(acts);
  return head;
}

const RECENTS = 60; // the rest is one click away, so no saved chat looks lost
let wholeRecents = false;
function recentRows() {
  const all = sessions.filter((s) => !underPinned(s));
  const some = firstOf(all, wholeRecents ? all.length : RECENTS);
  const rows = some.map(row);
  if (all.length > RECENTS) {
    const more = Object.assign(document.createElement('button'), { type: 'button', className: 'folder-all', textContent: wholeRecents ? 'Show less' : `View all ${all.length}` });
    more.setAttribute('aria-label', wholeRecents ? 'Show fewer recent chats' : `View all ${all.length} recent chats`);
    more.dataset.key = 'a:recents';
    more.addEventListener('click', () => { wholeRecents = !wholeRecents; paint(); });
    rows.push(more);
  }
  return rows;
}

function listNodes() {
  const nodes = [pinnedHeader()];
  if (!folded.has('pinned')) {
    nodes.push(...sessions.filter((s) => s.pinned).map(row));
    listProjects().forEach((p) => {
      const mine = sessions.filter((s) => s.project === p.id);
      nodes.push(folderRow(p, mine));
      if (openFolders.has(p.id)) nodes.push(folderChats(p, mine));
    });
    if (nodes.length === 1) nodes.push(note('Pin a chat or add a folder to keep it here.'));
  }
  const recent = section('recents', 'Recents');
  recent.dataset.dropFolder = ''; // a chat dragged onto Recents leaves its folder
  nodes.push(recent);
  if (!folded.has('recents')) nodes.push(...(sessions.length ? recentRows() : [note('No saved chats yet.')]));
  return nodes;
}
// Locked: a padlock where the list is. Not known yet: nothing.
const sideLock = chatLock.panel(icon);
function paintLocked() {
  const node = chatLock.status === 'locked' ? sideLock : null;
  list.setAttribute('role', 'group');
  if (node ? list.firstChild !== node : list.firstChild) { // the field being typed in is not rebuilt
    node?.reset();
    list.replaceChildren(...(node ? [node] : []));
  }
  syncPicked();
  sideKeys.sync();
}
function paint() {
  if (chatLock.status !== 'open') { paintLocked(); return; }
  // a name being typed stays: rebuilding the rows would take the field away, and leaving it saves what is in it. Painted when it is done.
  const typing = list.querySelector('.ci-edit');
  if (typing && !typing.dataset.done) return;
  const q = query.trim().toLowerCase();
  // the rows are rebuilt: the keyboard stays on the one it was on (a pinned chat in a folder has two)
  const key = list.contains(document.activeElement) && document.activeElement.dataset.key;
  const twins = () => [...list.querySelectorAll('[data-key]')].filter((el) => el.dataset.key === key);
  const at = key ? twins().indexOf(document.activeElement) : -1;
  if (q) { // searching: one flat list across everything, folder or not
    const hits = sessions.filter((s) => (s.name ?? '').toLowerCase().includes(q)).slice(0, 60).map(row);
    hits.forEach((r) => r.setAttribute('role', 'presentation'));
    list.replaceChildren(...(hits.length ? hits : [note('No chat matches.')]));
  } else list.replaceChildren(...listNodes());
  list.setAttribute('role', q ? 'listbox' : 'group');
  syncStates();
  syncPicked();
  sideKeys.sync();
  if (at >= 0) (twins()[at] ?? twins()[0])?.focus({ preventScroll: true });
}

// --- selecting several chats ---------------------------------------------------------------------
// A click opens a chat and marks where a range starts; Shift+click selects from there to the row clicked, in the order shown;
// Ctrl+click adds or removes one. Only rows on screen can be selected, so nothing hidden is ever moved or deleted with them.
const picked = new Set(); // chat ids
let anchor = null; // { id, at }: where a range starts ("at" tells apart the two rows of a pinned chat in a folder)
const rows = () => [...list.querySelectorAll('.chat-item')];
const twinsOf = (id) => rows().filter((b) => b.dataset.id === id);
const spot = (b) => ({ id: b.dataset.id, at: twinsOf(b.dataset.id).indexOf(b) });
const rowAt = (s) => s && (twinsOf(s.id)[s.at] ?? twinsOf(s.id)[0]);
const chats = (n) => `${n} chat${n === 1 ? '' : 's'}`;

const bar = Object.assign(document.createElement('div'), { id: 'pick-bar', role: 'toolbar', ariaLabel: 'Selected chats', hidden: true });
const count = Object.assign(document.createElement('span'), { className: 'pb-count', ariaHidden: 'true' });
const said = Object.assign(document.createElement('span'), { className: 'pb-said', role: 'status' }); // the number, said once
function barButton(name, cls, onPress) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: `icon-btn ${cls}`, innerHTML: icon(name, { size: 16 }) });
  b.addEventListener('click', () => onPress(b));
  return b;
}
const name = (b, text) => { b.title = text; b.setAttribute('aria-label', text); };
const moveBtn = barButton('folder', 'pb-move', (b) => openButtonMenu(b, moveItems(), 'Move to folder'));
const pinBtn = barButton('pin', 'pb-pin', () => pinPicked());
const delBtn = barButton('trash', 'pb-delete', () => deleteChats([...picked]));
const endBtn = barButton('close', 'pb-end', () => unpick());
moveBtn.setAttribute('aria-haspopup', 'menu');
name(moveBtn, 'Move to folder');
name(endBtn, 'End selection (Esc)');
bar.append(count, moveBtn, pinBtn, delBtn, endBtn);
list.after(bar, said);

const allPinned = () => sessions.every((s) => s.pinned || !picked.has(s.id));
function syncPicked() {
  const all = rows();
  const shown = new Set(all.map((b) => b.dataset.id));
  for (const id of picked) if (!shown.has(id)) picked.delete(id);
  for (const b of all) {
    const on = picked.has(b.dataset.id);
    b.classList.toggle('picked', on);
    if (on) b.setAttribute('aria-description', 'selected'); else b.removeAttribute('aria-description');
  }
  const n = picked.size;
  if (n < 2 && bar.contains(document.activeElement)) rowAt(anchor)?.focus({ preventScroll: true });
  bar.hidden = n < 2;
  const text = n < 2 ? '' : `${n} selected`;
  if (said.textContent !== text) said.textContent = count.textContent = text;
  if (n < 2) return;
  name(pinBtn, `${allPinned() ? 'Unpin' : 'Pin'} ${chats(n)}`);
  name(delBtn, `Delete ${chats(n)}`);
}
function unpick() {
  if (!picked.size) return;
  picked.clear();
  syncPicked();
}
function pickRange(to) {
  const all = rows();
  const from = rowAt(anchor) ?? rowAt({ id: current, at: 0 }) ?? to;
  anchor = spot(from);
  const [a, b] = [all.indexOf(from), all.indexOf(to)].sort((x, y) => x - y);
  picked.clear();
  for (const row of all.slice(a, b + 1)) picked.add(row.dataset.id);
  syncPicked();
}

// What is done to all of them. chat-ui.js does them in one go and hands back the ids that failed.
// Oldest first: a change dates a chat anew, and this way they keep their order among themselves.
const oldestFirst = (ids) => sessions.filter((s) => ids.has(s.id)).map((s) => s.id).reverse();
function patchPicked(patch) {
  const ids = oldestFirst(picked);
  unpick();
  op({ op: 'patch', ids, patch });
}
const pinPicked = () => patchPicked({ pinned: !allPinned() });
function moveItems() {
  const mine = sessions.filter((s) => picked.has(s.id));
  const items = listProjects().slice(0, 8).filter((p) => mine.some((s) => s.project !== p.id))
    .map((p) => [`Move ${chats(mine.length)} to ${p.name}`, () => patchPicked({ project: p.id }), true]);
  if (mine.some((s) => s.project)) items.push([`Remove ${chats(mine.length)} from folders`, () => patchPicked({ project: null }), true]);
  return items.length ? items : [['No folders yet', () => {}, false]];
}
const manyMenu = () => [
  [`${allPinned() ? 'Unpin' : 'Pin'} ${chats(picked.size)}`, pinPicked, true],
  'sep',
  ...moveItems(),
  'sep',
  [`Delete ${chats(picked.size)}`, () => deleteChats([...picked]), true, 'danger'],
];

async function deleteChats(ids) {
  const one = ids.length === 1 && sessions.find((s) => s.id === ids[0]);
  const yes = await ask({
    title: one ? 'Delete this chat?' : `Delete ${chats(ids.length)}?`,
    text: one ? `"${one.name || 'Untitled'}" will be deleted. This cannot be undone.` : 'This cannot be undone.',
    note: serverMode() && sessions.some((s) => ids.includes(s.id) && !s.private) ? `What JARVIS learned from ${one ? 'it' : 'them'} stays. See Memory.` : '',
    action: one ? 'Delete chat' : `Delete ${chats(ids.length)}`,
    danger: true,
  });
  if (!yes) return;
  if (one) { op({ op: 'delete', id: one.id }); return; }
  const failed = await new Promise((done) => op({ op: 'delete', ids, done }));
  picked.clear();
  for (const id of failed) picked.add(id); // what could not be deleted stays selected
  syncPicked();
  if (document.activeElement === document.body) rows()[0]?.focus({ preventScroll: true });
}

list.addEventListener('mousedown', (e) => { if ((e.shiftKey || e.ctrlKey || e.metaKey) && e.target.closest('.chat-item')) e.preventDefault(); });
list.addEventListener('click', (e) => { if (!e.target.closest('button, input, .folder-item')) unpick(); });
list.addEventListener('keydown', (e) => {
  if (e.target.closest('input')) return;
  const b = e.target.closest('.chat-item');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    e.stopPropagation();
    for (const row of rows()) picked.add(row.dataset.id);
    syncPicked();
  } else if (e.key === 'Delete' && (picked.size || b)) {
    e.preventDefault();
    deleteChats(picked.size ? [...picked] : [b.dataset.id]);
  } else if (b && e.shiftKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    const all = rows();
    const to = all[all.indexOf(b) + (e.key === 'ArrowUp' ? -1 : 1)];
    if (!to) return;
    if (!picked.size) anchor = spot(b);
    pickRange(to);
    to.focus({ preventScroll: true });
    to.scrollIntoView({ block: 'nearest' });
  }
});
// Esc ends the selection first, before it stops a reply or leaves a page
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !picked.size || drag?.on || document.querySelector('dialog[open], #app-menu:not([hidden])')) return;
  e.preventDefault();
  e.stopPropagation();
  unpick();
}, true);
document.addEventListener('jarvis:page', unpick);

// --- dragging a chat into a folder ---------------------------------------------------------------------
// Done with the pointer, not the webview's drag and drop: the desktop app switches that off (Tauri's file drop takes it over).
let drag = null;
let suppressClick = false;
list.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.chat-item');
  if (!b || e.button !== 0 || e.target.closest('.ci-edit')) return;
  const s = sessions.find((x) => x.id === b.dataset.id);
  if (s) drag = { s, ids: picked.size > 1 && picked.has(s.id) ? oldestFirst(picked) : null, x: e.clientX, y: e.clientY, on: false, ghost: null, over: null };
});
document.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
    drag.on = true;
    drag.ghost = Object.assign(document.createElement('div'), { className: 'drag-ghost', textContent: drag.ids ? chats(drag.ids.length) : drag.s.name || 'Untitled' });
    document.body.append(drag.ghost);
    document.body.classList.add('dragging-chat');
  }
  drag.ghost.style.translate = `${e.clientX / pageZoom() + 12}px ${e.clientY / pageZoom() + 12}px`;
  const over = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-drop-folder]') ?? null;
  if (over !== drag.over) { drag.over?.removeAttribute('data-drop'); over?.setAttribute('data-drop', 'on'); drag.over = over; }
});
function endDrag(commit) {
  if (!drag) return;
  const d = drag;
  drag = null;
  d.ghost?.remove();
  document.body.classList.remove('dragging-chat');
  d.over?.removeAttribute('data-drop');
  if (!d.on) return;
  suppressClick = true; // the click that ends the drag must not open the chat
  setTimeout(() => { suppressClick = false; }, 0);
  if (!commit || !d.over) return;
  const folder = d.over.dataset.dropFolder || null;
  if (folder) { openFolders.add(folder); saveOpen(); filed = d.s.id; }
  if (d.ids) { unpick(); op({ op: 'patch', ids: d.ids, patch: { project: folder } }); } else op({ op: 'patch', id: d.s.id, patch: { project: folder } });
}
document.addEventListener('pointerup', () => endDrag(true));
document.addEventListener('pointercancel', () => endDrag(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && drag?.on) { e.stopPropagation(); endDrag(false); } }, true);
list.addEventListener('click', (e) => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);

// --- rename in place ---------------------------------------------------------------------
function rename(btn, s) {
  if (!btn.isConnected || !btn.classList.contains('chat-item')) {
    ask({ title: 'Rename this chat', text: 'The new name shows in the chat list.', action: 'Rename', value: s.name ?? '' })
      .then((name) => { if (name && name !== s.name) op({ op: 'patch', id: s.id, patch: { name, manual: true } }); });
    return;
  }
  const field = Object.assign(document.createElement('input'), { className: 'ci-edit', value: s.name ?? '', maxLength: 80, spellcheck: false });
  field.setAttribute('aria-label', 'Chat name');
  btn.replaceChildren(field);
  field.focus();
  field.select();
  let done = false;
  const finish = (save) => {
    if (done) return;
    done = field.dataset.done = true;
    const name = field.value.trim();
    if (save && name && name !== s.name) { s.name = name; op({ op: 'patch', id: s.id, patch: { name, manual: true } }); }
    paint();
  };
  field.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
  });
  field.addEventListener('blur', () => finish(true));
  field.addEventListener('click', (e) => e.stopPropagation());
}

// --- search ---------------------------------------------------------------------
// The keys of a search field over a list of chats: the arrows move a mark through the matches (the first is marked as you type), Enter
// opens the marked one, Esc leaves for the message field. The field keeps the focus and names the marked row (aria-activedescendant).
function searchKeys(field, box, rowSel, { opened = () => {}, leave }) {
  let marked = ''; // the chat's id, so a repaint keeps the mark
  const rows = () => (box.getAttribute('role') === 'listbox' ? [...box.querySelectorAll(rowSel)] : []);
  const typed = () => !!field.value.trim();
  field.setAttribute('aria-controls', box.id);
  function mark(all, i) {
    all.forEach((r, n) => { r.id = `${box.id}-${n}`; r.setAttribute('role', 'option'); r.setAttribute('aria-selected', String(n === i)); });
    marked = all[i]?.dataset.id ?? '';
    if (all[i]) field.setAttribute('aria-activedescendant', all[i].id); else field.removeAttribute('aria-activedescendant');
  }
  const where = (all) => { const i = all.findIndex((r) => r.dataset.id === marked); return i < 0 && typed() ? 0 : i; };
  const sync = () => { const all = rows(); mark(all, where(all)); };
  field.addEventListener('input', () => { marked = ''; sync(); box.scrollTop = 0; });
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const all = rows();
    const i = where(all);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); leave(); input.focus(); }
    else if (e.key === 'Enter' && all[i]) { e.preventDefault(); all[i].click(); opened(); input.focus(); }
    else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && all.length) {
      e.preventDefault();
      const to = Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
      mark(all, to);
      all[to].scrollIntoView({ block: 'nearest' });
    }
  });
  return { sync };
}
const searchBtn = $('chat-search-btn');
const searchBox = $('chat-search');
function setSearch(open) {
  if (open && chatLock.status !== 'open') { // the padlock stands for the search as well
    if (chatLock.status !== 'locked') return;
    if (document.body.classList.contains('side-off')) document.dispatchEvent(new CustomEvent('jarvis:sidebar'));
    sideLock.ask();
    return;
  }
  searchBox.hidden = !open;
  searchBtn.setAttribute('aria-pressed', String(open));
  if (open) searchBox.focus(); else { searchBox.value = ''; query = ''; paint(); }
}
const chatsPage = $('page-chats'); // the nodes design has a Chats page; the classic one keeps the sidebar's search field
if (!chatsPage) searchBtn.addEventListener('click', () => setSearch(searchBox.hidden));
searchBox.addEventListener('input', () => { query = searchBox.value; paint(); });
const sideKeys = searchKeys(searchBox, list, '.chat-item', { opened: () => setSearch(false), leave: () => setSearch(false) });
document.addEventListener('jarvis:search-chats', () => { if (!chatsPage) { setSearch(true); return; } setPage('chats'); if (chatLock.status === 'locked') pageLock.ask(); else $('chats-q').focus(); });

// --- the Chats page: every chat, newest first, with its summary when it has one ---------------------------------------------------
function paintChats() {
  if (!chatsPage || document.body.dataset.page !== 'chats') return;
  const box = $('chats-list');
  $('chats-q').hidden = chatLock.status !== 'open';
  if (chatLock.status !== 'open') {
    if (chatLock.status !== 'locked') box.replaceChildren();
    else if (box.firstChild !== pageLock) { pageLock.reset(); box.replaceChildren(pageLock); }
    return;
  }
  const q = $('chats-q').value.trim().toLowerCase();
  const shown = sessions.filter((s) => !q || `${s.name ?? ''} ${s.summary ?? ''}`.toLowerCase().includes(q));
  if (!shown.length) { box.replaceChildren(Object.assign(document.createElement('div'), { className: 'empty-note', textContent: q ? 'No chats match.' : 'No saved chats yet.' })); return; }
  box.replaceChildren(...shown.map((s) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'chats-row' });
    b.dataset.id = s.id;
    const top = Object.assign(document.createElement('span'), { className: 'chats-top' });
    top.append(Object.assign(document.createElement('span'), { className: 'chats-name', textContent: s.name || 'Untitled' }),
      Object.assign(document.createElement('span'), { className: 'chats-when', textContent: s.updated ? new Date(s.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '' }));
    b.append(top);
    if (s.summary) b.append(Object.assign(document.createElement('span'), { className: 'chats-sum', textContent: s.summary })); // no summary, no space
    b.addEventListener('click', () => openSession(s));
    return b;
  }));
  pageKeys.sync();
}
let pageKeys;
const pageLock = chatsPage && chatLock.panel(icon);
if (chatsPage) {
  let cameFrom = 'chat';
  $('chats-q').addEventListener('input', paintChats);
  document.addEventListener('jarvis:page', (e) => { if (['chat', 'code'].includes(e.detail.page)) cameFrom = e.detail.page; paintChats(); });
  $('chats-list').setAttribute('role', 'listbox');
  $('chats-list').setAttribute('aria-label', 'Chats');
  pageKeys = searchKeys($('chats-q'), $('chats-list'), '.chats-row', { leave: () => setPage(cameFrom) });
}

// --- right-click on a chat ---------------------------------------------------------------------
function chatMenu(s, el) {
  const projects = listProjects();
  const items = [
    ['Open', () => openSession(s), true],
    ['Rename', () => rename(el, s), true],
    [s.pinned ? 'Unpin' : 'Pin to top', () => op({ op: 'patch', id: s.id, patch: { pinned: !s.pinned } }), true],
    'sep',
  ];
  projects.slice(0, 8).filter((p) => p.id !== s.project).forEach((p) => items.push([`Move to ${p.name}`, () => op({ op: 'patch', id: s.id, patch: { project: p.id } }), true]));
  if (s.project) items.push(['Remove from project', () => op({ op: 'patch', id: s.id, patch: { project: null } }), true]);
  if (projects.length || s.project) items.push('sep');
  items.push(
    ...(serverMode() ? [] : [['Duplicate', () => op({ op: 'duplicate', id: s.id }), true]]), // the server cannot copy a chat yet
    ['Export as Markdown', () => op({ op: 'export', id: s.id }), true],
    'sep',
    ['Delete', () => deleteChats([s.id]), true, 'danger'],
  );
  return items;
}
registerContext('.chat-item', (el) => { if (picked.size > 1 && picked.has(el.dataset.id)) return manyMenu(); const s = sessions.find((x) => x.id === el.dataset.id); return s ? chatMenu(s, el) : []; });
// the title above the conversation opens the menu of the chat that is open (nothing to offer before the chat is saved)
const titleBtn = $('chat-title-btn');
registerContext('#chat-title-btn', () => {
  const s = sessions.find((x) => x.id === (current || (serverMode() ? getConvId() : '')));
  if (!s) return [];
  const rowBtn = list.querySelector(`.chat-item[data-id="${s.id}"]`);
  return chatMenu(s, rowBtn ?? titleBtn);
});
titleBtn.addEventListener('click', () => openMenuAt(titleBtn, titleBtn));

// --- the header's own buttons: back and forward through the chats opened so far, pin, export, search ---------------------
const hBack = $('head-back'), hFwd = $('head-fwd'), hPin = $('head-pin'), hExport = $('head-export'), hSearch = $('head-search');
const openId = () => current || (serverMode() ? getConvId() : '');
const openChat = () => sessions.find((x) => x.id === openId());
let hist = [], pos = -1;
function syncHead() {
  const s = openChat();
  const shut = chatLock.status !== 'open'; // another chat is not reached from a locked window
  hBack.disabled = shut || pos <= 0;
  hFwd.disabled = shut || pos >= hist.length - 1;
  hPin.disabled = hExport.disabled = !s;
  hPin.setAttribute('aria-pressed', String(!!s?.pinned));
  hPin.title = s?.pinned ? 'Unpin this chat' : 'Pin this chat to the top';
}
function go(d) {
  const s = sessions.find((x) => x.id === hist[pos + d]);
  if (!s) return;
  pos += d; // moved before the chat opens, so its session-name event finds it already at the end of the trail
  openSession(s);
  syncHead();
}
hBack.addEventListener('click', () => go(-1));
hFwd.addEventListener('click', () => go(1));
hPin.addEventListener('click', () => { const s = openChat(); if (s) op({ op: 'patch', id: s.id, patch: { pinned: !s.pinned } }); });
hExport.addEventListener('click', () => { const s = openChat(); if (s) op({ op: 'export', id: s.id }); });
hSearch.addEventListener('click', () => { document.dispatchEvent(new CustomEvent('jarvis:search-chats')); });
syncHead();

registerContext('.folder-item', (el) => {
  const p = getProjectById(el.dataset.id);
  if (!p) return [];
  return [
    ['New chat in this folder', () => { op({ op: 'new', project: p.id, mode: 'chat' }); setPage('chat'); }, true],
    ['Rename', () => { renamingFolder = p.id; paint(); }, true],
    // the folder's page (projects-page.js): the only way there in the design whose sidebar has no Projects entry
    ['Instructions', () => document.dispatchEvent(new CustomEvent('jarvis:open-project', { detail: p.id })), true],
    'sep',
    ['Delete folder', async () => { if (await ask({ title: 'Delete this folder?', text: `The folder "${p.name}"${p.instructions.trim() ? ' and its instructions are' : ' is'} deleted. Its chats are kept.`, action: 'Delete folder', danger: true })) deleteProject(p.id); }, true, 'danger'],
  ];
});

// --- events ---------------------------------------------------------------------
document.addEventListener('jarvis:sessions-changed', refreshChats);
onProjects(paint);
// every save already announces itself (jarvis:sessions-changed); this only catches a change made elsewhere
setInterval(() => {
  if (document.hidden || list.querySelector('.ci-edit')) return;
  if (chatLock.status === 'locked') chatLock.refresh(); // the PIN may have been removed on the PC
  refreshChats();
}, 30000);

// Locked or open again: the trail of chats goes, and everything that lists chats draws itself anew.
chatLock.onChange((status) => {
  const had = list.contains(document.activeElement);
  if (status !== 'open') {
    hist = current ? [current] : []; pos = hist.length - 1;
    typing = null; query = ''; picked.clear(); searchBox.value = ''; searchBox.hidden = true; searchBtn.setAttribute('aria-pressed', 'false');
  }
  document.dispatchEvent(new CustomEvent('jarvis:sessions-changed'));
  if (had) refreshChats().then(() => list.querySelector('#chats-lock, .lock-btn')?.focus({ preventScroll: true }));
});

// The header shows the model's name for the chat once there is one; until then a short title from the first message.
let named = false;
document.addEventListener('jarvis:session-name', (e) => {
  const { id, name, animate } = e.detail;
  if (id !== current) anchor = null; // another chat was opened some other way: a range starts from it
  current = id;
  if (id && hist[pos] !== id) { hist = hist.slice(0, pos + 1); hist.push(id); pos = hist.length - 1; }
  named = !!name;
  if (name) {
    if (animate) { typing = { id, name }; typeInto(title, name); } else setMathText(title, name);
  } else title.textContent = 'New chat';
  refreshChats();
});

const LEAD = /^(?:(?:hey|hi|hello|ok|okay|please|so|and|now|then)[\s,]+)*(?:(?:can|could|would|will) you\s+)?(?:(?:please)\s+)?(?:(?:show|give|make|tell|write|build|create|draw|plot|find|get)(?:\s+me)?|i (?:want|need|would like)(?: you)? to|i (?:want|need)|help me(?: to)?|let'?s|explain|what is|what's|how (?:do|can|does) i?)\s+/i;
const FILLER = new Set(['a', 'an', 'the', 'my', 'some', 'please']);
function titleFrom(text) {
  const cleaned = text.trim().split('\n')[0].replace(/[?!.:,;]+$/g, '').replace(LEAD, '');
  const words = cleaned.split(/\s+/).filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w.toLowerCase()));
  const pick = (kept.length >= 2 ? kept : words).slice(0, 5);
  if (!pick.length) return 'New chat';
  const t = pick.join(' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
new MutationObserver(() => {
  if (named) return;
  const box = out.querySelector('.chat-line.user .chat-text');
  const first = (box?.dataset.raw ?? box?.textContent)?.trim();
  setMathText(title, first ? titleFrom(first) : 'New chat');
}).observe(out, { childList: true });

refreshChats();
