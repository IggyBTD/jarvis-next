// Panel: tabs beside the chat that work like a web browser's. The plus opens a clear page (panel-tabs.js) to pick from: Changes, Browser,
// Files, Terminal, Background tasks, Overview, System, Server; an artifact opens as a tab too. Every tab closes with its x or the middle
// button, is dragged to another place, and shrinks when there are many; closing the last one closes the panel. The panel's own tabs and
// their order come back after a restart (a terminal does not: its shell is gone).
import { getArtifact, keyOf, isVisible, onArtifactsChange } from './artifacts.js';
import { chatLock, serverMode } from './server-link.js';
import { parseCsv } from '../../shared/table.js';
import { buildSrcdoc } from './artifact-renderer.js';
import { renderMarkdown, highlightCode } from './markdown.js';
import { currentPage, setPage, setWorkspaceShown, isWhiteboardMode } from './whiteboard-mode.js';
import { icon } from '../icons/index.js';
import { pageZoom } from './zoom.js';
import { KINDS, kindOf } from './panel-tabs.js';
import { skeletonHtml, skeletonNoun } from './skeleton.js';

const $ = (id) => document.getElementById(id);
const tabsEl = $('ws-tabs');
const bodyEl = $('ws-body');
const chatOut = $('chat-output');

const PREVIEWABLE = new Set(['html', 'svg', 'mermaid', 'chart', 'markdown', 'table']);
const EXTENSIONS = { html: 'html', svg: 'svg', mermaid: 'mmd', chart: 'json', markdown: 'md', table: 'json' };
const SYSTEM = 'system';
const isWidgetId = (id) => !!kindOf(id) && !getArtifact(id); // one of the panel's own tabs (panel-tabs.js), not an artifact

export const fileNameFor = (a) => {
  const base = (a.id || 'artifact').replace(/[^\p{L}\p{N}_.-]+/gu, '-');
  return `${base}.${a.type === 'code' ? (a.lang || 'txt') : EXTENSIONS[a.type]}`;
};

// --- artifact view (used by tabs and by the Code page's floating panels) ---------------------
function sourceView(a, v) {
  const pre = document.createElement('pre');
  const code = document.createElement('code');
  code.className = 'hljs';
  const lang = a.type === 'code' ? a.lang : ({ html: 'xml', svg: 'xml', chart: 'json', table: 'json', markdown: 'markdown' }[a.type] ?? '');
  code.innerHTML = highlightCode(v.content, lang);
  pre.append(code);
  pre.className = 'wb-source';
  return pre;
}

// A table artifact is {"columns": [...], "rows": [[...], ...]} as JSON, or plain CSV. Cells are
// set with textContent, so nothing the model writes is ever parsed as markup.
function parseTable(text) {
  try {
    const j = JSON.parse(text);
    if (Array.isArray(j?.columns) && Array.isArray(j?.rows)) return { columns: j.columns.map(String), rows: j.rows.map((r) => (Array.isArray(r) ? r : Object.values(r)).map(String)) };
    if (Array.isArray(j) && j.every((r) => r && typeof r === 'object')) {
      const columns = [...new Set(j.flatMap(Object.keys))];
      return { columns, rows: j.map((r) => columns.map((c) => String(r[c] ?? ''))) };
    }
  } catch { /* not JSON: fall through to CSV */ }
  const lines = parseCsv(text.trim()).rows; // a comma inside quotes is part of its cell
  return { columns: lines[0] ?? [], rows: lines.slice(1) };
}

function tableView(v) {
  const { columns, rows } = parseTable(v.content);
  const t = document.createElement('table');
  t.className = 'wb-table';
  const head = t.createTHead().insertRow();
  columns.forEach((c) => { const th = document.createElement('th'); th.scope = 'col'; th.textContent = c; head.append(th); });
  const tb = t.createTBody();
  rows.forEach((r) => { const tr = tb.insertRow(); r.forEach((c) => { tr.insertCell().textContent = c; }); });
  const wrap = document.createElement('div');
  wrap.className = 'wb-table-wrap';
  wrap.append(t);
  return wrap;
}

// Keeps the same words at the top of a scrolling box while its width changes: text that rewraps moves, so a pixel offset is not enough.
// Going back without having scrolled returns to the exact place. It also runs inside the artifact frames as text (FRAME_JS), so it may
// use nothing from this module.
function keepPlace(el) {
  let at = null; // { range, y, left, now, nowLeft }: what was at the top, how far from the top, and where the box was left
  const root = el === document.documentElement;
  const top = (range) => { const r = range?.getClientRects()[0]; return r && r.top - (root ? 0 : el.getBoundingClientRect().top); };
  return {
    save() {
      if (at && Math.abs(el.scrollTop - at.now) < 1 && Math.abs(el.scrollLeft - at.nowLeft) < 1) return;
      const b = root ? { left: 0, top: 0 } : el.getBoundingClientRect();
      const range = el.scrollTop > 0 ? document.caretRangeFromPoint?.(b.left + el.clientWidth / 2, b.top + 1) : null;
      const n = range?.startContainer;
      if (n?.nodeType === 3) { const i = Math.max(0, Math.min(range.startOffset, n.length - 2)); range.setStart(n, i); range.setEnd(n, Math.min(n.length, i + 2)); } // a caret between two lines has no box, two letters do
      at = { range, y: top(range), left: el.scrollLeft, now: el.scrollTop, nowLeft: el.scrollLeft };
    },
    restore() {
      if (!at) return;
      const y = top(at.range);
      el.scrollTo({ top: el.scrollTop + (y === undefined || at.y === undefined ? 0 : y - at.y), left: at.left, behavior: 'instant' });
      at.now = el.scrollTop;
      at.nowLeft = el.scrollLeft;
    },
  };
}

// Our script in every artifact frame: the page keeps its place when the frame changes size, and Esc, which this document never sees while
// the focus is in the frame, is passed on as "restore" unless the page used it itself. A file dropped on a page that does not take files is refused, not opened.
const FRAME_JS = `(()=>{const p=(${keepPlace})(document.documentElement);addEventListener('scroll',p.save,{passive:true});addEventListener('resize',p.restore);addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.defaultPrevented)parent.postMessage({jarvis:'restore'},'*')});for(const t of['dragover','drop'])addEventListener(t,e=>{if(!e.defaultPrevented&&e.dataTransfer?.types.includes('Files')){e.preventDefault();e.dataTransfer.dropEffect='none'}})})()`.replaceAll('\r\n', '\n'); // keepPlace's source has the line ends of this file; the page turns them into \n, and the hash is of those
async function withFrameScript(srcdoc) {
  let doc = srcdoc;
  if (doc.slice(0, doc.indexOf('<script>')).includes("script-src 'sha256-")) { // svg and mermaid run no script but ours: this one is pinned by its hash too
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(FRAME_JS));
    doc = doc.replace("script-src 'sha256-", `script-src 'sha256-${btoa(String.fromCharCode(...new Uint8Array(digest)))}' 'sha256-`);
  }
  return doc.replace('<script>', () => `<script>${FRAME_JS}</script><script>`); // the first script is the renderer's own, before anything the artifact says
}

async function previewView(a, v) {
  if (a.type === 'markdown') {
    const doc = document.createElement('div');
    doc.className = 'md wb-doc';
    doc.innerHTML = renderMarkdown(v.content);
    return doc;
  }
  if (a.type === 'table') return tableView(v);
  let srcdoc;
  try {
    srcdoc = await withFrameScript(await buildSrcdoc(a.type, v.content));
  } catch (e) {
    srcdoc = `<body style="font-family:monospace;padding:16px;color:${getComputedStyle(document.documentElement).getPropertyValue('--danger').trim()}">Renderer failed: ${String(e.message).replace(/</g, '&lt;')}</body>`;
  }
  const frame = document.createElement('iframe');
  frame.className = 'wb-frame';
  frame.setAttribute('sandbox', 'allow-scripts'); // deliberately no allow-same-origin
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.title = a.title;
  frame.srcdoc = srcdoc;
  return frame;
}

const btn = (cls, text) => Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: text });
const setIconBtn = (b, name, label) => { b.innerHTML = `${icon(name, { size: 16 })}<span>${label}</span>`; b.title = label; b.setAttribute('aria-label', label); };
const iconBtn = (cls, name, label) => { const b = btn(cls, ''); setIconBtn(b, name, label); return b; };

// --- maximize: one artifact fills the window. It stays where it is in the page (moving an iframe reloads it) and CSS lifts it over the rest.
let full = null; // { id, leave(focus) } while an artifact is maximized
const UNDER = ['sidebar', 'center-workspace', 'ws-split', 'ws-head']; // what it covers; dialogs, approvals, toasts and the window buttons stay usable
const leaveByEsc = () => { if (full && !document.querySelector('dialog[open], #app-menu:not([hidden])')) full.leave(true); };
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented) leaveByEsc(); });
window.addEventListener('message', (e) => { if (full && e.data?.jarvis === 'restore' && e.source === document.querySelector('.av.is-full .wb-frame')?.contentWindow) leaveByEsc(); });
document.addEventListener('jarvis:page', () => full?.leave());
document.addEventListener('jarvis:workspace', () => full?.leave());
document.addEventListener('jarvis:approval', () => { if (currentPage() !== 'code') full?.leave(); }); // on the Chat page the request is a card in the conversation, which would be covered

export function artifactView(id) {
  const el = document.createElement('div');
  el.className = 'av';
  const bar = document.createElement('div');
  bar.className = 'av-bar';
  const title = Object.assign(document.createElement('span'), { className: 'av-title' });
  const prev = btn('av-btn av-step', '');
  prev.innerHTML = icon('chevron-left', { size: 16 });
  const ver = Object.assign(document.createElement('span'), { className: 'av-ver' });
  const next = btn('av-btn av-step', '');
  next.innerHTML = icon('chevron-right', { size: 16 });
  prev.setAttribute('aria-label', 'Previous version');
  next.setAttribute('aria-label', 'Next version');
  const seg = Object.assign(document.createElement('span'), { className: 'seg' });
  const tabPreview = btn('wb-tab-preview', 'Preview');
  const tabSource = btn('wb-tab-source', 'Source');
  seg.append(tabPreview, tabSource);
  const copyBtn = iconBtn('av-btn av-act', 'copy', 'Copy');
  const saveBtn = iconBtn('av-btn av-act', 'save', 'Save');
  const fullBtn = iconBtn('av-btn av-act', 'expand', 'Maximize');
  fullBtn.setAttribute('aria-pressed', 'false');
  // the title shows only while maximized: in the panel the tab already says what this is
  bar.append(title, prev, ver, next, seg, copyBtn, saveBtn, fullBtn);
  const body = Object.assign(document.createElement('div'), { className: 'av-body' });
  el.append(bar, body);

  const state = { idx: (getArtifact(id)?.versions.length ?? 1) - 1, tab: 'preview', token: 0 };
  let drawn;
  const ready = new Promise((done) => { drawn = done; }); // the first view is on screen (a page in a frame: loaded)
  let place = keepPlace(body);

  async function render() {
    const a = getArtifact(id);
    if (!a) return;
    const v = a.versions[state.idx];
    const token = ++state.token;
    title.textContent = a.title;
    ver.textContent = `v${state.idx + 1}/${a.versions.length}${v.partial ? ' incomplete' : ''}`;
    const several = a.versions.length > 1;
    prev.hidden = next.hidden = ver.hidden = !several; // a single version needs no pager
    prev.disabled = state.idx === 0;
    next.disabled = state.idx === a.versions.length - 1;
    const previewable = PREVIEWABLE.has(a.type);
    tabPreview.disabled = !previewable;
    const source = state.tab === 'source' || !previewable;
    tabPreview.classList.toggle('active', !source);
    tabSource.classList.toggle('active', source);
    const view = source ? sourceView(a, v) : await previewView(a, v);
    if (view && token === state.token) {
      if (view.tagName === 'IFRAME') view.addEventListener('load', drawn, { once: true }); else drawn();
      body.replaceChildren(view);
      place = keepPlace(body);
    }
  }

  prev.addEventListener('click', () => { state.idx = Math.max(0, state.idx - 1); render(); });
  next.addEventListener('click', () => { state.idx += 1; render(); });
  tabPreview.addEventListener('click', () => { state.tab = 'preview'; render(); });
  tabSource.addEventListener('click', () => { state.tab = 'source'; render(); });
  copyBtn.addEventListener('click', async () => {
    let ok = true;
    try { await navigator.clipboard.writeText(getArtifact(id).versions[state.idx].content); } catch { ok = false; }
    setIconBtn(copyBtn, ok ? 'check' : 'close', ok ? 'Copied' : 'Failed');
    setTimeout(() => setIconBtn(copyBtn, 'copy', 'Copy'), 1200);
  });
  // Save: native Save dialog + write in the desktop app; plain download when run in a browser.
  saveBtn.addEventListener('click', async () => {
    const a = getArtifact(id);
    const name = fileNameFor(a);
    const { content } = a.versions[state.idx];
    let ok = true;
    try {
      if (window.__TAURI_INTERNALS__) {
        const { save } = await import('@tauri-apps/plugin-dialog');
        const { writeTextFile } = await import('@tauri-apps/plugin-fs');
        const path = await save({ defaultPath: name });
        if (!path) return; // cancelled
        await writeTextFile(path, content);
      } else {
        const url = URL.createObjectURL(new Blob([content], { type: 'text/plain' }));
        Object.assign(document.createElement('a'), { href: url, download: name }).click();
        URL.revokeObjectURL(url);
      }
    } catch (e) {
      console.warn('[jarvis] save failed:', e);
      ok = false;
    }
    setIconBtn(saveBtn, ok ? 'check' : 'close', ok ? 'Saved' : 'Failed');
    setTimeout(() => setIconBtn(saveBtn, 'save', 'Save'), 1200);
  });
  function setFull(on) {
    full = on ? { id, leave: (focus) => { setFull(false); if (focus) fullBtn.focus({ preventScroll: true }); } } : null;
    place.save();
    el.classList.toggle('is-full', on);
    document.body.classList.toggle('av-full', on);
    place.restore();
    UNDER.forEach((u) => { $(u).inert = on; });
    bar.toggleAttribute('data-tauri-drag-region', on);
    setIconBtn(fullBtn, on ? 'collapse' : 'expand', on ? 'Restore (Esc)' : 'Maximize');
    fullBtn.setAttribute('aria-pressed', String(on));
  }
  fullBtn.addEventListener('click', () => { if (full) full.leave(true); else { setFull(true); fullBtn.focus({ preventScroll: true }); } });
  // A new version of this artifact (the model edited it): show the latest.
  const offVersions = onArtifactsChange((a) => { if (a.id === id) { state.idx = a.versions.length - 1; render(); } });
  // The page inside the frame is built with the current theme, so it is built again when the theme changes.
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const redraw = () => render();
  scheme.addEventListener('change', redraw);
  document.addEventListener('jarvis:theme', redraw);
  render();
  return { el, ready, dispose: () => { offVersions(); scheme.removeEventListener('change', redraw); document.removeEventListener('jarvis:theme', redraw); } };
}

// --- tabs --------------------------------------------------------------------
const tabs = new Map(); // id -> { id, label, pane, show?, dispose? }, in the order of the strip
let active = null;
const KEEP = 'jarvis.ws.tabs';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEEP)) ?? null; } catch { return null; } })();
const save = () => { try { const open = [...tabs.keys()].filter((id) => isWidgetId(id) && id !== 'new' && !kindOf(id).many); localStorage.setItem(KEEP, JSON.stringify({ open, active: open.includes(active) ? active : null })); } catch { /* storage blocked */ } };

export const isArtifactOpen = (id) => tabs.has(id) && active === id && isWhiteboardMode() && ['chat', 'code'].includes(currentPage());

// a card in the chat that points at the artifact on screen says so, and stops offering to open it
export function syncCards(root = document) {
  root.querySelectorAll('.artifact-card[data-artifact]').forEach((card) => {
    const open = isArtifactOpen(card.dataset.artifact);
    card.classList.toggle('is-open', open);
    const state = card.querySelector('.ac-state');
    if (state && /^Open( in panel)?$/.test(state.textContent)) state.textContent = open ? 'Open in panel' : 'Open';
  });
}

const seenTabs = new Set(); // ids already drawn once: only a tab that is new fades in
const adder = $('ws-add');
function paint() {
  if (full && full.id !== active) full.leave(); // its tab was closed or another one opened
  tabsEl.replaceChildren(...[...tabs.values()].map((t) => {
    const own = isWidgetId(t.id) ? kindOf(t.id) : null;
    const tab = document.createElement('div');
    tab.className = 'ws-tab';
    tab.setAttribute('role', 'presentation');
    tab.dataset.id = t.id;
    if (own) tab.dataset.kind = 'info';
    if (!seenTabs.has(t.id)) tab.classList.add('is-new');
    seenTabs.add(t.id);
    tab.setAttribute('aria-selected', String(t.id === active));
    const label = Object.assign(document.createElement('button'), { type: 'button', className: 't-label', title: t.label });
    label.setAttribute('role', 'tab');
    label.setAttribute('aria-selected', String(t.id === active));
    label.tabIndex = t.id === active ? 0 : -1;
    label.innerHTML = `${icon(own?.icon ?? 'artifacts', { size: 16 })}<span class="t-text"></span>`;
    label.lastElementChild.textContent = t.label;
    label.addEventListener('click', () => activate(t.id));
    const x = Object.assign(document.createElement('button'), { type: 'button', className: 't-x', innerHTML: icon('close', { size: 14 }), title: `Close ${t.label}`, tabIndex: -1 });
    x.setAttribute('aria-label', `Close ${t.label}`);
    x.addEventListener('click', () => closeTab(t.id));
    tab.append(label, x);
    return tab;
  }));
  // The Overview by itself is a fixed narrow column; with other tabs open the panel keeps its one width, so the strip never jumps under the
  // mouse. Both change in one go, so an artifact is never laid out at the narrow width, and the conversation keeps its place although its lines rewrap.
  const ws = tabs.size === 1 && active === 'overview' ? 'info' : 'work';
  const chat = document.body.dataset.ws !== ws && chatOut.clientWidth ? keepPlace(chatOut) : null;
  chat?.save();
  document.body.dataset.ws = ws;
  tabs.forEach((t) => { t.pane.hidden = t.id !== active; });
  chat?.restore();
  tabsEl.querySelector('.ws-tab[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  save();
  syncCards();
  document.dispatchEvent(new CustomEvent('jarvis:tab', { detail: { id: active } }));
}

// The wheel scrolls the tab strip sideways when there are more tabs than room.
tabsEl.addEventListener('wheel', (e) => { if (tabsEl.scrollWidth > tabsEl.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX) && !e.ctrlKey) { tabsEl.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
// the middle button closes, as in a browser (and never starts the scroll cursor)
tabsEl.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
tabsEl.addEventListener('auxclick', (e) => { const t = e.button === 1 && e.target.closest('.ws-tab'); if (t) { e.preventDefault(); closeTab(t.dataset.id); } });
// arrows go to the next tab, Delete closes, Ctrl+Shift and an arrow moves the tab itself
tabsEl.addEventListener('keydown', (e) => {
  const ids = [...tabs.keys()], i = ids.indexOf(active), step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (e.key === 'Delete') closeTab(active);
  else if (!step) return;
  else if (e.ctrlKey && e.shiftKey) { if (ids[i + step]) { [ids[i], ids[i + step]] = [ids[i + step], ids[i]]; reorder(ids); paint(); } } else activate(ids[(i + step + ids.length) % ids.length]);
  e.preventDefault();
  tabsEl.querySelector('.ws-tab[aria-selected="true"] .t-label')?.focus();
});
function reorder(ids) { const was = new Map(tabs); tabs.clear(); ids.forEach((id) => tabs.set(id, was.get(id))); }

// Dragging a tab: it follows the pointer along the strip, the others make room, and it settles where it is let go.
tabsEl.addEventListener('pointerdown', (e) => {
  const tab = e.button === 0 && !e.target.closest('.t-x') && e.target.closest('.ws-tab');
  if (!tab || tabs.size < 2) return;
  const z = pageZoom();
  let from = e.clientX / z, moved = false;
  const move = (m) => {
    if (!moved) { if (Math.abs(m.clientX / z - from) < 6) return; moved = true; tab.classList.add('is-dragged'); tab.setPointerCapture(e.pointerId); if (tab.dataset.id !== active) { activeQuietly(tab.dataset.id); } }
    const lo = tabsEl.firstElementChild.offsetLeft - tab.offsetLeft, last = tabsEl.lastElementChild, hi = last.offsetLeft + last.offsetWidth - tab.offsetWidth - tab.offsetLeft;
    const dx = Math.max(lo, Math.min(hi, m.clientX / z - from));
    const mid = tab.offsetLeft + tab.offsetWidth / 2 + dx;
    const [before, after] = [tab.previousElementSibling, tab.nextElementSibling], was = tab.offsetLeft;
    if (before && mid < before.offsetLeft + before.offsetWidth / 2) before.before(tab); else if (after && mid > after.offsetLeft + after.offsetWidth / 2) after.after(tab);
    from += tab.offsetLeft - was; // it now sits elsewhere: the pointer still holds it at the same spot
    tab.style.transform = `translateX(${Math.max(tabsEl.firstElementChild.offsetLeft - tab.offsetLeft, m.clientX / z - from)}px)`;
  };
  const done = () => {
    window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done);
    if (!moved) return;
    window.addEventListener('click', (c) => { c.stopPropagation(); c.preventDefault(); }, { capture: true, once: true }); // letting go is not a click
    setTimeout(() => window.dispatchEvent(new Event('click')), 0); // and the guard is gone if no click came
    reorder([...tabsEl.children].map((n) => n.dataset.id));
    paint();
  };
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', done); window.addEventListener('pointercancel', done);
});
// in front without redrawing the strip, which would take the dragged tab out of the hand
function activeQuietly(id) {
  active = id;
  tabsEl.querySelectorAll('.ws-tab').forEach((n) => n.setAttribute('aria-selected', String(n.dataset.id === id)));
  tabs.forEach((t) => { t.pane.hidden = t.id !== id; });
  tabs.get(id).show?.();
}

function activate(id) {
  if (!tabs.has(id)) return;
  active = id;
  paint();
  tabs.get(id).show?.();
}

function closeTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  const order = [...tabs.keys()], i = order.indexOf(id);
  t.dispose?.();
  if (t.fixed) t.pane.hidden = true; else t.pane.remove();
  tabs.delete(id);
  seenTabs.delete(id);
  if (!tabs.size) { active = null; paint(); setWorkspaceShown(false); return; } // the last tab takes the panel with it
  if (active === id) activate(order[i + 1] ?? order[i - 1]); else paint(); // the neighbour on the right, as in a browser
}

let count = 0;
// Only the classic design without the server still uses the old picture view on the Intel page; everywhere else the panel's Browser tab is the browser.
const pathToClassic = () => !!$('page-intel') && !window.jarvisTabs && !serverMode();
// One of the panel's own tabs: goes to it when it is open, else opens it (at: the place of the tab it replaces).
function openOwn(kind, at = null) {
  const k = KINDS.get(kind);
  if (!k) return;
  if (kind === 'browser' && pathToClassic()) { if (at) closeTab(at); setPage('intel'); document.dispatchEvent(new CustomEvent('jarvis:intel-open', { detail: { tab: 'playwright' } })); return; }
  const id = k.many ? `${kind}:${++count}` : kind;
  if (!tabs.has(id)) {
    const fixed = $(`ws-${kind}`);
    const pane = fixed ?? Object.assign(document.createElement('div'), { className: 'ws-pane', hidden: true });
    pane.setAttribute('role', 'tabpanel');
    pane.setAttribute('aria-label', k.label);
    if (!fixed) bodyEl.append(pane);
    const t = { id, label: k.label, pane, fixed: !!fixed };
    const order = [...tabs.keys()];
    tabs.set(id, t);
    if (at && order.includes(at)) { order.splice(order.indexOf(at), 1, id, at); reorder(order); }
    const ready = k.mount?.(pane, { close: () => closeTab(id), title: (label) => { t.label = label; paint(); }, replace: (next) => openOwn(next, id) });
    const take = (r) => { if (!tabs.has(id)) { r?.dispose?.(); return; } Object.assign(t, r); if (active === id && r?.late) t.show?.(); };
    if (ready?.then) ready.then((r) => take({ ...r, late: true }), (e) => { console.warn('[jarvis] tab:', e); pane.textContent = 'This tab could not be opened.'; pane.classList.add('ws-empty'); }); else take(ready);
  }
  if (at && at !== id) { const old = tabs.get(at); old?.dispose?.(); old?.pane.remove(); tabs.delete(at); seenTabs.delete(at); }
  activate(id);
}
adder.addEventListener('click', () => openOwn('new'));
document.addEventListener('jarvis:open-tab', (e) => openWidget(e.detail.id));

function ensureArtifactTab(id) {
  if (tabs.has(id)) return finishSkeleton(tabs.get(id));
  const a = getArtifact(id);
  const view = artifactView(id);
  const pane = Object.assign(document.createElement('div'), { className: 'ws-pane', hidden: true });
  pane.setAttribute('role', 'tabpanel');
  pane.append(view.el);
  bodyEl.append(pane);
  const t = { id, label: a.title, pane, dispose: view.dispose };
  tabs.set(id, t);
  return t;
}

// An artifact that is still being written has its tab already, with the skeleton of the page that is coming (skeleton.js). The finished one is
// made under it in the same tab and shows through when it is drawn. Closing the tab meanwhile means: do not open it, also not when it is done.
const turnedDown = new Set(); // ids whose skeleton the person closed, until the reply is over
export function openSkeleton({ id, type, title }) {
  if (!id || tabs.has(id) || turnedDown.has(id) || getArtifact(id) || kindOf(id)) return; // a new version of a known one: the old stays readable till then
  if (!['chat', 'code', 'jarvis'].includes(currentPage())) return;
  const pane = Object.assign(document.createElement('div'), { className: 'ws-pane', hidden: true });
  pane.setAttribute('role', 'tabpanel');
  const draft = Object.assign(document.createElement('div'), { className: 'av draft', innerHTML: skeletonHtml(type, { page: true }) });
  draft.prepend(Object.assign(document.createElement('div'), { className: 'av-bar', textContent: `Writing the ${skeletonNoun(type)}` }));
  pane.append(draft);
  bodyEl.append(pane);
  tabs.set(id, { id, label: title || 'Artifact', pane, draft, dispose: () => turnedDown.add(id) });
  if (!NARROW.matches) setWorkspaceShown(true);
  activate(id);
}
function finishSkeleton(t) {
  const { draft } = t;
  if (!draft) return t;
  const view = artifactView(t.id);
  Object.assign(t, { draft: null, label: getArtifact(t.id).title, dispose: view.dispose });
  t.pane.prepend(view.el);
  draft.classList.add('is-over');
  Promise.race([view.ready, new Promise((r) => { setTimeout(r, 1500); })]).then(() => { draft.classList.add('is-leaving'); setTimeout(() => draft.remove(), 300); });
  return t;
}
// The reply is over: a skeleton nothing came for goes.
export function closeSkeletons() {
  for (const t of [...tabs.values()]) if (t.draft) { t.dispose = null; closeTab(t.id); }
  turnedDown.clear();
}
onArtifactsChange((a) => { const t = tabs.get(a.id); if (t && t.label !== a.title) { t.label = a.title; paint(); } });

// --- public API (names kept from the floating-panel whiteboard) -------------------------------
export const isWidgetOpen = (id) => isWidgetId(id) && active === id && isWhiteboardMode();

// Any of the panel's own tabs (panel-tabs.js): opened, or gone to when it is open.
export function openWidget(id) {
  if (!KINDS.has(id)) return;
  if (!['chat', 'code'].includes(currentPage())) setPage('chat');
  setWorkspaceShown(true);
  openOwn(id);
}
export function closeWidget(id) { if (isWidgetOpen(id)) setWorkspaceShown(false); }
export const toggleWidget = (id) => (isWidgetOpen(id) ? closeWidget(id) : openWidget(id));

// The conversation is always visible next to the workspace now, so these are only kept for callers.
export const showSession = () => {};
export const isSessionShown = () => true;
export const toggleSession = () => setWorkspaceShown(!isWhiteboardMode());

// An artifact finished (or its card was clicked): show it. On the Code page, as a floating panel.
// auto: the model finished an artifact on its own. In a narrow window the panel would replace the conversation, so then it only gets its tab
// and its card; a click on the card (not auto) shows it.
const NARROW = matchMedia('(max-width: 1100px)');
export function openArtifact(id, { auto = false } = {}) {
  const a = getArtifact(id);
  if (!a || (auto && turnedDown.has(id))) return;
  if (auto && tabs.get(id)?.draft) { finishSkeleton(tabs.get(id)); paint(); return; } // it takes the place of its skeleton; whatever the person went to meanwhile stays in front
  if (!['chat', 'code'].includes(currentPage()) && !(auto && currentPage() === 'jarvis')) setPage('chat'); // Jarvis Mode is not left by itself: the tab waits in the chat
  if (!(auto && NARROW.matches)) setWorkspaceShown(true);
  ensureArtifactTab(id);
  activate(id);
}

// The model's <jarvis-board> tag: show exactly these tabs. Layout names are ignored (tabs have
// one layout); the order is kept and the first named tab is shown. Ids that name nothing are
// ignored; artifact tabs not listed are closed (their artifacts stay in the chat).
export function applyBoardSpec({ panels: ids = [] }) {
  const wanted = [...new Set(ids.map((id) => keyOf(id) ?? id))].filter((id) => getArtifact(id));
  const wantSystem = ids.includes(SYSTEM);
  if (!wanted.length && !wantSystem) return;
  full?.leave();
  if (!['chat', 'code', 'jarvis'].includes(currentPage())) setPage('chat');
  if (!NARROW.matches) setWorkspaceShown(true);
  if (wantSystem && !tabs.has(SYSTEM)) openWidget(SYSTEM);
  if (wanted.length) {
    [...tabs.keys()].filter((id) => !isWidgetId(id) && !wanted.includes(id)).forEach(closeTab);
    wanted.forEach(ensureArtifactTab);
    const order = new Map();
    [...tabs].filter(([id]) => isWidgetId(id)).forEach(([id, t]) => order.set(id, t));
    wanted.forEach((id) => order.set(id, tabs.get(id)));
    tabs.clear();
    order.forEach((t, id) => tabs.set(id, t));
    activate(wanted[0]);
  }
}

// Another chat was opened or the chats were locked: a tab of what may not be shown from here goes.
function closeHidden() {
  for (const id of [...tabs.keys()]) { const a = getArtifact(id); if (a && !isVisible(a)) closeTab(id); }
}
document.addEventListener('jarvis:session-name', closeHidden);
chatLock.onChange(closeHidden);

export const panelCount = () => [...tabs.keys()].filter((id) => !isWidgetId(id)).length;
export function closePanelById(id) {
  if (!tabs.has(id)) return null;
  const kind = isWidgetId(id) ? 'widget' : 'panel';
  closeTab(id);
  return kind;
}
export const openPanelIds = () => [...tabs.keys()].filter((id) => !isWidgetId(id)); // the artifacts; allTabs has the panel's own ones too
export const allTabs = () => [...tabs.keys()];
export const closeWhiteboard = () => setWorkspaceShown(false);

// --- workspace toggle, splitter, System tab at start ------------------------------------------
const toggle = $('ws-toggle');
toggle.addEventListener('click', () => setWorkspaceShown(!isWhiteboardMode()));
$('ws-back').addEventListener('click', () => setWorkspaceShown(false)); // narrow windows show the panel instead of the conversation; this is the way back
document.addEventListener('jarvis:workspace', () => { if (isWhiteboardMode() && !tabs.size) openOwn('new'); }); // shown again after its last tab was closed
const syncToggle = () => toggle.setAttribute('aria-pressed', String(isWhiteboardMode()));
document.addEventListener('jarvis:workspace', () => { syncToggle(); syncCards(); });
document.addEventListener('jarvis:page', () => syncCards());
// the Intel page borrows the one browser view: take it back on returning
document.addEventListener('jarvis:page', (e) => { if (active === 'browser' && ['chat', 'code'].includes(e.detail.page)) tabs.get(active)?.show?.(); });
syncToggle();

const split = $('ws-split');
const chatPage = $('page-chat');
const WS_KEY = 'jarvis.ws.width';
// The wide pane keeps 400 at least and leaves the conversation 400. The splitter is there only for it: the Overview has one width.
const clampW = (w) => Math.round(Math.max(400, Math.min(w, chatPage.clientWidth - 400)) / 8) * 8;
const setW = (w) => chatPage.style.setProperty('--ws-w', `${clampW(w)}px`);
const saveW = () => { try { localStorage.setItem(WS_KEY, String($('workspace').offsetWidth)); } catch { /* storage blocked */ } };
try { const w = Number(localStorage.getItem(WS_KEY)); if (w >= 400) chatPage.style.setProperty('--ws-w', `${w}px`); } catch { /* storage blocked */ } // the grid clamps it to the window
split.addEventListener('pointerdown', (e) => {
  split.setPointerCapture(e.pointerId);
  split.classList.add('dragging');
  const move = (m) => setW((chatPage.getBoundingClientRect().right - m.clientX) / pageZoom());
  const done = () => {
    split.classList.remove('dragging');
    split.removeEventListener('pointermove', move);
    split.removeEventListener('pointerup', done);
    split.removeEventListener('pointercancel', done);
    saveW();
  };
  split.addEventListener('pointermove', move);
  split.addEventListener('pointerup', done);
  split.addEventListener('pointercancel', done);
});
split.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  setW($('workspace').offsetWidth + (e.key === 'ArrowLeft' ? 16 : -16));
  saveW();
});

// after the other modules have loaded: a tab that comes back may need them
queueMicrotask(() => {
  const back = (Array.isArray(saved?.open) ? saved.open : ['overview']).filter((id) => KINDS.has(id) && !(id === 'browser' && pathToClassic()));
  back.forEach((id) => openOwn(id));
  if (!tabs.size) { if (isWhiteboardMode()) openOwn('new'); } else activate(tabs.has(saved?.active) ? saved.active : [...tabs.keys()][0]);
});
