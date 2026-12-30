// The app shell: sidebar, page switching, chat list, live readout, settings and artifacts pages.
// It only moves and fills DOM; every behaviour (chat, tools, telemetry, voice) stays in its module.
import { icon, hydrateIcons } from '../icons/index.js';
import { setMathText } from './inline-math.js';
import { PAGES, setPage, currentPage, toggleSettings } from './whiteboard-mode.js';
import { openWidget, openArtifact } from './whiteboard.js';
import { visibleArtifacts, onArtifactsChange } from './artifacts.js';
import { getTelemetry, onTelemetry } from './telemetry-view.js';
import { getModelHealth, onModelHealth } from './model-panel.js';
import { getServices, servicesLine } from './service-status.js';
import { SHORTCUTS } from './shortcuts.js';
import { getPreset } from './llm-client.js';
import { serverMode, state as link, onLink, chatLock } from './server-link.js';
import './chat-lock-settings.js';
import { run } from './chat-list.js';
import './context-menus.js';
import './projects-page.js';
import './memory-page.js';
import { emptyState } from './pages-extra.js';
import './settings-page.js';
import './pages-accounts.js';
import './effort-ui.js';
import './mode-ui.js';
import './models-shown.js';
import { prettyModelName } from './model-name.js';
import { elementSymbol, typeName } from './artifact-symbols.js';
import './panel-pc.js';
import './panel-llm.js';
import './panel-outputs.js';
import './panel-tasks.js';
import './panel-env.js';
import { greet as greetingLine, greetingSeen, followUp, holdThread } from './greet.js';
import { isPrivate } from './private-chat.js';

const $ = (id) => document.getElementById(id);
const input = $('hud-chat-input');
const stack = $('chat-stack');
const fmtK = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(Math.round(n)));
const level = (ratio) => (ratio > 0.9 ? 'high' : ratio > 0.7 ? 'mid' : '');

hydrateIcons();

// The window buttons (and the computer switch next to them) float over the top right corner: every strip keeps clear of exactly that width.
const titlebar = $('titlebar');
new ResizeObserver(() => document.documentElement.style.setProperty('--wc-w', `${Math.ceil(titlebar.getBoundingClientRect().width) + 8}px`)).observe(titlebar);

// A control that is on (pressed, listening) carries data-active; its icon then uses the set's filled variant.
const isOn = (b) => b.id !== 'dock-attach' && (b.getAttribute('aria-pressed') === 'true' || (b.id === 'dock-mic' && b.classList.contains('is-on')) || b.classList.contains('recording'));
function syncActive(b) {
  if (b.closest('#cli-float, .cli-float-panel')) return;
  const was = b.hasAttribute('data-active');
  const now = isOn(b);
  if (was === now) return;
  b.toggleAttribute('data-active', now);
  hydrateIcons(b);
}
document.querySelectorAll('button[aria-pressed], .tool-btn').forEach(syncActive);
new MutationObserver((records) => records.forEach((r) => { if (r.target.matches?.('button')) syncActive(r.target); }))
  .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-pressed', 'class'] });

// --- pages ---------------------------------------------------------------------
const pageButtons = [...document.querySelectorAll('[data-page]')].filter((b) => b.tagName === 'BUTTON' && PAGES.includes(b.dataset.page));
// Code always opens a fresh chat; switching back to Chat keeps the chat that is open.
pageButtons.forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.page === 'settings') { toggleSettings(); return; }
  if (b.dataset.page === 'jarvis') { document.dispatchEvent(new CustomEvent('jarvis:mode')); return; } // with the wave (jarvis-mode.js)
  const toCode = b.dataset.page === 'code' && currentPage() !== 'code';
  setPage(b.dataset.page);
  if (toCode) run('/clear');
}));
$('nav-system')?.addEventListener('click', () => openWidget('system')); // the nodes sidebar has no System button: it is a tab in the panel

// The one conversation lives in the chat page (Chat and Code share it), or beside the browser on the Intel page.
function placeChat() {
  const host = { intel: $('intel-session-body') }[currentPage()] ?? $('chat-host');
  if (stack.parentElement === host) return;
  host.append(stack);
  const out = $('chat-output');
  out.scrollTop = out.scrollHeight;
}
document.addEventListener('jarvis:page', () => {
  placeChat();
  pageButtons.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.page === currentPage())));
  if (currentPage() === 'artifacts') renderArtifacts();
  if (['chat', 'code', 'intel'].includes(currentPage())) input.focus();
});

// --- model menu ---------------------------------------------------------------------
const chip = $('model-chip');
const menu = $('model-menu');
const presets = [...menu.querySelectorAll('[data-preset]')];
// The menu opens above the chip (the chip sits at the bottom of the window); below it when there is no room above.
const setMenu = (open) => {
  menu.hidden = !open;
  chip.setAttribute('aria-expanded', String(open));
  if (!open) return;
  menu.dataset.dir = 'up';
  const room = chip.getBoundingClientRect().top - 16;
  if (menu.offsetHeight > room) menu.dataset.dir = 'down';
};
chip.addEventListener('click', () => setMenu(menu.hidden));
presets.forEach((b) => b.addEventListener('click', () => setMenu(false)));
document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#model-wrap')) setMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); chip.focus(); } });
const syncChip = () => { $('model-chip-label').textContent = presets.find((b) => b.classList.contains('active-mode'))?.querySelector('.m-name').textContent ?? 'General'; };
new MutationObserver(syncChip).observe(menu, { subtree: true, attributes: true, attributeFilter: ['class'] });
syncChip();

// --- composer ---------------------------------------------------------------------
$('send-btn').addEventListener('click', () => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 192)}px`; });
// the context: a ring, and on a click the numbers with a wider bar
const ctx = $('ctx-meter');
const ctxPop = $('ctx-pop');
const paintCtx = () => {
  const { ctxUsed, ctxMax } = getModelHealth();
  $('ctx-wrap').hidden = !ctxMax;
  if (!ctxMax) return;
  const ratio = ctxUsed == null ? 0 : Math.min(1, ctxUsed / ctxMax);
  const share = ctxUsed == null ? '' : ratio > 0 && ratio < 0.01 ? 'under 1%' : `${Math.round(ratio * 100)}%`;
  for (const n of [ctx, ctxPop]) { n.style.setProperty('--ctx', String(ratio)); n.dataset.level = level(ratio); }
  $('ctx-share').textContent = share;
  $('ctx-numbers').textContent = ctxUsed == null ? `-- of ${ctxMax.toLocaleString('en-US')} tokens` : `${Math.round(ctxUsed).toLocaleString('en-US')} of ${ctxMax.toLocaleString('en-US')} tokens`;
  ctx.title = share ? `Context: ${share} used` : 'Context';
  ctx.setAttribute('aria-label', ctx.title);
};
const setCtx = (open) => { ctxPop.hidden = !open; ctx.setAttribute('aria-expanded', String(open)); };
ctx.addEventListener('click', () => setCtx(ctxPop.hidden));
document.addEventListener('pointerdown', (e) => { if (!ctxPop.hidden && !e.target.closest('#ctx-wrap')) setCtx(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !ctxPop.hidden) { setCtx(false); ctx.focus(); } });
onModelHealth(paintCtx);

// --- chat list and title (chat-list.js), context menus, projects, toasts ---------------------------------------------------------------------
$('new-chat').addEventListener('click', () => { setPage('chat'); run('/clear'); });
document.addEventListener('jarvis:toast', (e) => {
  const t = $('toast');
  t.textContent = e.detail.text;
  t.classList.add('on');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('on'), 3200);
});

// --- services (the row at the sidebar's foot, its menu, and settings) ---------------------------------------------------------------------
const svcToggle = $('svc-toggle');
const svcMenu = $('mini-services');
const setServices = (open) => { svcMenu.hidden = !open; svcToggle.setAttribute('aria-expanded', String(open)); };
svcToggle.addEventListener('click', () => setServices(svcMenu.hidden));
svcToggle.addEventListener('blur', (e) => { if (e.relatedTarget) setServices(false); }); // the keyboard went elsewhere
document.addEventListener('pointerdown', (e) => { if (!svcMenu.hidden && !e.target.closest('#svc-toggle, #mini-services')) setServices(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !svcMenu.hidden) { e.preventDefault(); e.stopPropagation(); setServices(false); svcToggle.focus(); } }, true); // first, so Esc does nothing else as well
let servicesSeen = '';
function paintServices() {
  const services = getServices();
  const signature = JSON.stringify(services); // the list is rebuilt only when a service changed, not every second
  if (signature === servicesSeen) return;
  servicesSeen = signature;
  // the mark's shape shows the state (shell.css), the words next to it say it
  const words = (s) => [{ ok: 'OK', error: 'Error', waiting: 'Waiting', off: 'Off' }[s.state], s.detail].filter(Boolean).join(', ');
  const mark = (s) => {
    const el = Object.assign(document.createElement('span'), { className: 'svc', textContent: s.label, title: `${s.label}: ${words(s)}` });
    el.dataset.state = s.state;
    return el;
  };
  const line = servicesLine(services);
  svcToggle.firstElementChild.dataset.state = line.state;
  svcToggle.querySelector('.svc-line').textContent = line.text;
  svcMenu.replaceChildren(...services.map((s) => {
    const el = Object.assign(document.createElement('div'), { className: 'svc' });
    el.dataset.state = s.state;
    el.setAttribute('role', 'listitem');
    el.append(Object.assign(document.createElement('span'), { className: 'svc-name', textContent: s.label }), Object.assign(document.createElement('span'), { className: 'svc-detail', textContent: words(s) }));
    return el;
  }));
  $('set-services').replaceChildren(...services.map((s) => {
    const row = Object.assign(document.createElement('div'), { className: 'set-row' });
    row.append(mark(s), Object.assign(document.createElement('span'), { className: 'does', textContent: words(s) }));
    return row;
  }));
}
setInterval(paintServices, 1000);
paintServices();

// --- artifacts page ---------------------------------------------------------------------
function renderArtifacts() {
  const box = $('art-list');
  // artifacts hold what was said in chats opened earlier
  if (chatLock.status !== 'open') { if (chatLock.status === 'locked') box.replaceChildren(artLock); else box.replaceChildren(); return; }
  const all = visibleArtifacts();
  if (!all.length) { box.replaceChildren(emptyState('No artifacts yet', 'Ask for a chart, a page, a diagram or a document and it will appear here.', 'Start a chat', () => setPage('chat'))); return; }
  const grid = Object.assign(document.createElement('div'), { className: 'art-grid' });
  all.slice().reverse().forEach((a) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'art-tile' });
    b.append(
      (() => { // the type word, inside a tile the nodes design draws as an element symbol (data-sym); the classic design shows the word
        const kind = a.type === 'code' && a.lang ? a.lang : a.type;
        const t = Object.assign(document.createElement('span'), { className: 'a-type' });
        t.dataset.sym = elementSymbol(kind);
        t.append(Object.assign(document.createElement('span'), { className: 'a-word', textContent: kind }));
        return t;
      })(),
      (() => { const t = Object.assign(document.createElement('span'), { className: 'a-title' }); setMathText(t, a.title); return t; })(),
      Object.assign(document.createElement('span'), { className: 'a-sub', textContent: `${a.versions.length} version${a.versions.length === 1 ? '' : 's'}` }),
    );
    b.querySelector('.a-sub').dataset.type = typeName(a.type === 'code' && a.lang ? a.lang : a.type);
    b.addEventListener('click', () => openArtifact(a.id));
    grid.append(b);
  });
  box.replaceChildren(grid);
}
const artLock = chatLock.panel(icon);
chatLock.onChange(() => { artLock.reset(); if (currentPage() === 'artifacts') renderArtifacts(); });
onArtifactsChange(() => { if (currentPage() === 'artifacts') renderArtifacts(); });

// --- settings ---------------------------------------------------------------------
const THEME = 'jarvis.theme';
function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  document.querySelectorAll('#theme-seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.theme === t)));
  document.dispatchEvent(new CustomEvent('jarvis:theme'));
}
document.querySelectorAll('#theme-seg button').forEach((b) => b.addEventListener('click', () => {
  applyTheme(b.dataset.theme);
  try { localStorage.setItem(THEME, b.dataset.theme); } catch { /* storage blocked */ }
}));
try { applyTheme(localStorage.getItem(THEME) ?? 'system'); } catch { applyTheme('system'); }

$('set-keys').replaceChildren(...SHORTCUTS.map((s) => {
  const row = Object.assign(document.createElement('div'), { className: 'set-row' });
  row.append(Object.assign(document.createElement('kbd'), { textContent: s.keys }), Object.assign(document.createElement('span'), { className: 'does', textContent: s.does }));
  return row;
}));
$('open-commands').addEventListener('click', () => {
  setPage('chat');
  if (input.value.trim() && !input.value.startsWith('/')) { // what is typed stays
    document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text: 'Send or clear your message first, then type / for the commands.' } }));
    input.focus();
    return;
  }
  input.value = '/';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
});

// --- sidebar: Apple HIG asks that it can be hidden; Ctrl+\ and the button do it -------------------------
const sideToggle = $('side-toggle');
function setSidebar(open) {
  document.body.classList.toggle('side-off', !open);
  sideToggle.setAttribute('aria-label', open ? 'Hide sidebar' : 'Show sidebar');
  sideToggle.title = `${open ? 'Hide' : 'Show'} sidebar (Ctrl+\\)`;
  try { localStorage.setItem('jarvis.side', open ? 'on' : 'off'); } catch { /* storage blocked */ }
}
sideToggle.addEventListener('click', () => setSidebar(document.body.classList.contains('side-off')));
document.addEventListener('jarvis:sidebar', () => setSidebar(document.body.classList.contains('side-off')));
try {
  if (localStorage.getItem('jarvis.side') === 'off') {
    // start closed, without playing the slide on load
    const app = $('app');
    app.style.transition = 'none';
    setSidebar(false);
    void app.offsetWidth;
    app.style.transition = '';
  }
} catch { /* storage blocked */ }

// --- empty state: a greeting and what this machine is doing right now -------------------------------------
const greet = $('greet');
const machine = $('machine');
// the page draws its own full stop in the accent colour (the <b> after it)
let line = '';
const newGreeting = () => { line = greetingLine({ plain: isPrivate() }); greet.textContent = line.slice(0, -1); greet.nextElementSibling.textContent = line.at(-1); };
newGreeting();
let greetingGone = false; // the same line while the page stays open; a new one each time it comes back
new IntersectionObserver(([e]) => {
  if (!e.isIntersecting) greetingGone = true;
  else if (greetingGone) { greetingGone = false; newGreeting(); }
}).observe($('chat-empty'));
// A follow-up counts as shown only when the line could be read: on screen, in a window that is not hidden.
const seen = () => { if (!document.hidden && greet.checkVisibility()) greetingSeen(line); };
new IntersectionObserver(seen).observe(greet);
document.addEventListener('visibilitychange', seen);
document.addEventListener('jarvis:follow-up', () => { if (greet.checkVisibility() && !input.value) { newGreeting(); seen(); } }); // it came after the page was drawn
// Private on: an ordinary greeting in its place; off again before anything was sent: the follow-up is back.
document.addEventListener('jarvis:private', () => {
  const thread = followUp();
  if (isPrivate()) holdThread();
  if (thread && (line === thread.text) === isPrivate()) newGreeting();
  seen();
});
const fact = (label, value) => {
  const el = Object.assign(document.createElement('span'), { className: 'fact' });
  el.append(`${label} `, Object.assign(document.createElement('b'), { textContent: value }));
  return el;
};
function paintMachine() {
  if (document.getElementById('chat-stack')?.querySelector('.chat-line')) return;
  const { data: d, offline } = getTelemetry();
  const { ctxMax } = getModelHealth();
  const facts = [fact('Model', serverMode() ? (link.health?.model?.modelId ? prettyModelName(link.health.model.modelId) : 'server') : prettyModelName(getPreset().model))];
  if (ctxMax) facts.push(fact('Context', fmtK(ctxMax)));
  if (!offline && Number.isFinite(d.GPU_Temperature)) facts.push(fact('GPU', `${Math.round(d.GPU_Temperature)} °C`));
  if (!offline && Number.isFinite(d.Memory_Usage)) facts.push(fact('RAM', `${d.Memory_Usage.toFixed(1)} of ${Math.round(d.Memory_Total)} GB`));
  if (offline) facts.push(fact('Sensors', 'offline'));
  machine.replaceChildren(...facts);
}
onTelemetry(paintMachine);
onModelHealth(paintMachine);
onLink(paintMachine);
paintMachine();
