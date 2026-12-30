// JARVIS on iPhone: the page's entry. Wires the server link to the conversation, the composer, the sheets and the on-screen keyboard.
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-serif/latin-400.css';
import '@fontsource/ibm-plex-serif/latin-400-italic.css';
import '@fontsource/ibm-plex-serif/latin-600.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import { hydrateIcons, setIcon } from '../icons/index.js';
import { mountLogos } from '../core/node-mesh.js';
import { prettyModelName } from '../core/model-name.js';
import { state, onLink, connect, retry, hasToken, sendChat, abort, newChat, openChat, forgetNote, pair, getConvId, getDraft, setDraft, isPrivate, setPrivate, followUp, followUpSeen, chatLock, unpair } from './link.js';
import * as chat from './chat.js';
import { openChats, openSettings, openApproval, openAttach, openModels } from './panels.js';
import { sheetOpen } from './sheets.js';
import { initDrawer, openDrawer, closeDrawer, drawerOpen } from './drawer.js';
import { initPages, showPage, searchPage, leaveMemory } from './pages.js';
import { saveShell } from '../sw-register.js';
saveShell(); // the app's files stay on this device, so it opens with the PC off (src/sw.js)

const $ = (id) => document.getElementById(id);
const root = document.documentElement;
const app = $('m-app');
const input = $('m-input');
const send = $('m-send');
const label = (id) => state.machines[id]?.label ?? (id === 'mac' ? 'Mac' : 'PC');

hydrateIcons(document);
mountLogos();

// ---- the screen and the keyboard ----------------------------------------------------------------------------------------------------
// iOS keeps the layout viewport where it is when the keyboard opens and only shrinks the visual one, so the app follows the visual viewport:
// the composer always sits on the keyboard (or on the home indicator) and the conversation above it stays in view.
const vv = window.visualViewport;
function fit() {
  const h = vv ? vv.height : innerHeight;
  const top = vv ? vv.offsetTop : 0;
  const open = innerHeight - h - top > 120;
  // Only with the keyboard up does the app follow the visual viewport. Closed, the CSS default (the full dynamic viewport) is used:
  // in a home-screen app iOS can report a visual viewport shorter than the screen, which left an empty strip at the bottom.
  if (open) { root.style.setProperty('--vvh', `${Math.round(h)}px`); root.style.setProperty('--vvt', `${Math.round(top)}px`); }
  else { root.style.removeProperty('--vvh'); root.style.removeProperty('--vvt'); }
  if ((app.dataset.kb === 'open') !== open) { app.dataset.kb = open ? 'open' : 'closed'; if (open) chat.afterSend(); }
}
fit();
if (vv) {
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', () => { window.scrollTo(0, 0); fit(); }); // iOS scrolls the page to show the field: put it back, the app is already placed
}
window.addEventListener('orientationchange', () => setTimeout(fit, 200));
// In a home-screen app on iOS 26 the visual viewport does not always announce the keyboard (no resize event once the page root is not fixed): while the field has focus, look every 150 ms.
let fitTimer = 0;
input.addEventListener('focus', () => { fit(); clearInterval(fitTimer); fitTimer = setInterval(fit, 150); });
input.addEventListener('blur', () => { setTimeout(fit, 100); setTimeout(() => { fit(); if (document.activeElement !== input) clearInterval(fitTimer); }, 600); });

// A real app does not zoom: iOS Safari ignores the viewport's no-zoom hint, so pinch and double-tap zoom are stopped here.
for (const t of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(t, (e) => e.preventDefault());
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
let lastTap = 0;
document.addEventListener('touchend', (e) => { const n = Date.now(); if (n - lastTap < 300) e.preventDefault(); lastTap = n; }, { passive: false });

// the status bar colour of the home-screen app follows the page background
const theme = document.querySelector('meta[name="theme-color"]');
const paintTheme = () => { if (theme) theme.content = getComputedStyle(root).getPropertyValue('--bg').trim(); };
paintTheme();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintTheme);

// Dragging the conversation with the keyboard open puts the keyboard away, like Messages does.
let touchY = 0;
$('m-scroll').addEventListener('touchstart', (e) => { touchY = e.touches[0].clientY; }, { passive: true });
$('m-scroll').addEventListener('touchmove', (e) => { if (document.activeElement === input && Math.abs(e.touches[0].clientY - touchY) > 24) input.blur(); }, { passive: true });

// ---- the composer --------------------------------------------------------------------------------------------------------------------
function grow() {
  input.style.height = 'auto';
  const max = parseFloat(getComputedStyle(input).maxHeight) || 160;
  input.style.height = `${Math.min(input.scrollHeight, max)}px`;
}
function refreshSend() {
  const busy = chat.isBusy();
  const ready = busy || input.value.trim().length > 0;
  send.setAttribute('aria-disabled', String(!ready));
  send.setAttribute('aria-label', busy ? 'Stop' : 'Send');
  send.dataset.mode = busy ? 'stop' : 'send';
  setIcon(send.querySelector('.icon'), busy ? 'stop' : 'send');
}
chat.onBusyChange(refreshSend);
const keepDraft = () => setDraft(getConvId(), input.value);
function showDraft() { input.value = getDraft(getConvId()); grow(); refreshSend(); } // the field holds the open chat's unsent text
input.addEventListener('input', () => { keepDraft(); grow(); refreshSend(); });
// the button does not take focus, so sending does not close the keyboard
// None of them takes focus, so the keyboard stays and the layout does not move before the tap lands. iOS ignores preventDefault on pointerdown for focus
// (the field blurs, the model pill vanishes and the tap hits whatever is under it), so mousedown is stopped too and the layout is held until the tap ends.
const field = input.closest('.m-field');
for (const b of [send, $('m-plus'), $('m-model')]) {
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); field.dataset.hold = 'true'; });
  b.addEventListener('mousedown', (e) => e.preventDefault());
  for (const t of ['pointerup', 'pointercancel']) b.addEventListener(t, () => setTimeout(() => delete field.dataset.hold, 400)); // after the click has fired
}
// The same for a tap in the conversation while the field is open (a steps row, an artifact): the field closes only after the tap has landed.
$('m-log').addEventListener('pointerdown', () => { if (document.activeElement === input) field.dataset.hold = 'true'; });
for (const t of ['pointerup', 'pointercancel']) $('m-log').addEventListener(t, () => setTimeout(() => delete field.dataset.hold, 400));
$('m-model').addEventListener('click', () => { if (sheetOpen()) return; input.blur(); openModels({ toast, onSwitching: (n) => { switching = n; renderBar(); } }); });
input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submitMessage(); } }); // a hardware keyboard: Cmd+Enter sends; plain Return is a new line

let toastTimer = 0;
function toast(text) {
  let t = $('m-toast');
  if (!t) { t = document.createElement('div'); t.id = 'm-toast'; t.className = 'm-toast'; t.setAttribute('role', 'status'); $('m-sheets').append(t); } // beside the sheets, above them: the app behind an open one is inert and unseen
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

send.addEventListener('click', submitMessage);
function submitMessage() {
  if (chat.isBusy()) { abort(); return; }
  const text = input.value.trim();
  if (!text) return;
  const r = sendChat(text, { code: codeMode, project: pendingProject });
  if (!r.ok) { toast(r.reason); return; } // your text stays in the field
  pendingProject = null;
  chat.addUser(text);
  chat.beginTurn();
  chat.afterSend();
  input.value = '';
  keepDraft(); // sent: no draft left
  grow();
  refreshSend();
  renderBar();
}

const barRight = $('m-bar-right');
let page = 'chat';
// ---- the bar, the banner, the greeting ----------------------------------------------------------------------------------------------
// The follow-up counts as shown only when it could be read.
function greetingRead() { if (followUp() && !document.hidden && $('m-greet').checkVisibility()) followUpSeen(); }
document.addEventListener('visibilitychange', greetingRead);
let switching = null; // the name of the model the PC is loading, while it does
function renderBar() {
  const empty = app.dataset.empty === 'true';
  $('m-title-main').textContent = empty ? 'JARVIS' : (state.conv.title || 'New chat');
  const machine = state.machines[state.target];
  const model = state.health?.model?.modelId;
  const bits = [label(state.target)];
  if (codeMode) bits.unshift('Code');
  if (!state.machines[state.target]) bits.length = 0;
  else if (machine && !machine.online) bits.push('offline');
  else if (model) bits.push(prettyModelName(model));
  if (isPrivate()) bits.push('not remembered');
  $('m-title-sub').textContent = bits.join(' · ');
  $('m-title-sub').dataset.warn = machine && !machine.online ? 'true' : 'false';
  $('m-model-name').textContent = switching ?? (model ? prettyModelName(model) : 'Model');
  const hour = new Date().getHours();
  const line = followUp() ?? `${hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}.`;
  $('m-greet').textContent = line.slice(0, -1); // the last sign is drawn in the accent colour
  $('m-greet').nextElementSibling.textContent = line.at(-1);
  $('m-greet-sub').textContent = isPrivate() ? 'JARVIS will not remember this chat.' : `Running on your ${label(state.target)}.`;
  greetingRead();
  const kind = empty ? 'private' : 'new';
  if (page !== 'chat') return;
  if (barRight.dataset.kind !== kind) renderBarRight('chat'); else if (kind === 'private') barRight.firstChild.setAttribute('aria-pressed', String(isPrivate()));
}
function renderStatus() {
  app.dataset.state = state.status;
  const banner = $('m-banner');
  const act = $('m-banner-act');
  const text = $('m-banner-text');
  act.hidden = true;
  if (state.status === 'online') { banner.hidden = true; return; }
  banner.hidden = false;
  if (state.status === 'connecting') text.textContent = 'Connecting to your PC...';
  else if (state.status === 'offline') { text.textContent = 'Cannot reach your PC. Trying again...'; act.hidden = false; act.textContent = 'Retry now'; }
  else if (state.status === 'refused') { text.textContent = state.lastError || 'Cannot connect.'; act.hidden = false; act.textContent = state.unpaired ? 'Pair again' : 'Retry'; }
}
$('m-banner-act').addEventListener('click', () => (state.unpaired ? unpair() : retry()));

// ---- approvals ------------------------------------------------------------------------------------------------------------------------
let approval = null; // the one on screen, until the server has resolved it
function syncApprovals() {
  const waiting = state.pending.filter((p) => !p.queued);
  if (approval) { if (!waiting.some((p) => p.id === approval.id)) approval.sheet.close(); return; } // the next one opens once this one is gone
  const request = waiting[0];
  if (!request) return;
  const sheet = openApproval(request, { index: 1, total: waiting.length, onClose: () => { approval = null; setTimeout(syncApprovals, 60); } });
  approval = { id: request.id, sheet };
}

// ---- the server's events ----------------------------------------------------------------------------------------------------------------
onLink((e) => {
  switch (e.type) {
    case 'status': renderStatus(); break;
    case 'state':
      if (!e.left) {
        chat.renderConversation();
        if (state.running.has(state.conv.id) && !state.conv.streaming) chat.beginTurn(); // answering right now: show that it is working
      }
      renderBar();
      renderStatus();
      syncApprovals();
      refreshSend();
      break;
    case 'resume': chat.onResume(e.text); refreshSend(); break;
    case 'conversation': chat.clearConversation(); renderBar(); showDraft(); break;
    case 'chat.reasoning': chat.onReasoning(e.text); break;
    case 'chat.delta': chat.onDelta(e.text); break;
    case 'chat.phase': chat.onPhase(e); break;
    case 'tool.call': chat.onToolCall(e); break;
    case 'tool.result': chat.onToolResult(e); break;
    case 'chat.note': chat.onNote(e); break;
    case 'memory.added': case 'memory.removed': chat.onMemory(e, forgetNote); break;
    case 'security.alert': toast(`Security: ${e.reason}`); break;
    case 'chat.done': chat.onDone(e); renderBar(); refreshSend(); break;
    case 'chat.error': chat.onError(e); refreshSend(); break;
    case 'unsent': if (e.here) showDraft(); toast(`Not sent, it is back in ${e.here ? 'the field' : 'its chat'}. ${e.reason.replace(/^Not sent: /, '')}`); break;
    case 'title': case 'target': case 'health': case 'private': renderBar(); break;
    case 'follow-up': if (!input.value) renderBar(); break;
    case 'gate': case 'gate.resolved': syncApprovals(); break;
    case 'agent.step': case 'agent.status': chat.agentEvent(e); break;
    case 'server-error': if (!approval || e.id !== approval.id) toast(e.reason || 'The server reported an error.'); break; // an approval says it in its own sheet
    default: break;
  }
});

// ---- the pages, the tab bar, the drawer ---------------------------------------------------------------------------------------------------
// Four pages behind a floating tab bar (Chat, Projects, Code, Artifacts), like Claude's phone app. The bar goes away while you type.
let codeMode = false; // a "New session" from the Code page: the next messages go to the coding agent
const startChat = ({ code = false } = {}) => { codeMode = code; pendingProject = null; newChat(); setPage('chat'); input.placeholder = code ? 'Describe the coding task' : 'Message JARVIS'; input.focus(); };
const goChat = (id) => { codeMode = false; pendingProject = null; input.placeholder = 'Message JARVIS'; openChat(id); setPage('chat'); };
const openList = () => openChats({ onOpen: goChat, onNew: () => startChat() });

const roundButton = (name, label, run) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'm-round'; b.setAttribute('aria-label', label);
  b.innerHTML = '<span class="icon" aria-hidden="true"></span>';
  b.firstChild.dataset.icon = name;
  b.addEventListener('click', run);
  return b;
};
function renderBarRight(page) {
  const fresh = page === 'chat' && app.dataset.empty === 'true'; // nothing sent yet: it can still become a private chat
  barRight.dataset.kind = fresh ? 'private' : 'new';
  const nodes = page === 'chat' ? [...(fresh ? [privateButton()] : []), composeButton()]
    : ['artifacts', 'memory'].includes(page) ? []
      : [roundButton('search', page === 'projects' ? 'Search projects' : 'Search sessions', () => searchPage(page))];
  barRight.replaceChildren(...nodes);
  hydrateIcons(barRight);
}
// New chat: one chat bubble whose top right corner is a plus, the plus lined up with the bubble's top and right edges (icons/custom/new-chat.svg)
const composeButton = () => roundButton('new-chat', 'New chat', () => startChat());
function privateButton() {
  const b = roundButton('memory-off', 'Private chat: JARVIS will not remember it', () => setPrivate(!isPrivate()));
  b.setAttribute('aria-pressed', String(isPrivate()));
  return b;
}
let chatPos = { top: 0, atEnd: true }; // a hidden element forgets its scroll: the conversation is put back where it was
function setPage(next) {
  const sc = $('m-scroll');
  if (page === 'chat' && next !== 'chat') chatPos = { top: sc.scrollTop, atEnd: sc.scrollHeight - sc.scrollTop - sc.clientHeight < 96 };
  if (page === 'memory' && next !== 'memory') leaveMemory();
  const back = next === 'chat' && page !== 'chat';
  page = next;
  app.dataset.page = next;
  for (const p of ['projects', 'code', 'artifacts', 'memory']) $(`m-p-${p}`).hidden = p !== next;
  for (const b of document.querySelectorAll('#m-tabs [data-tab]')) { if (b.dataset.tab === next) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
  renderBarRight(next);
  if (back) { grow(); if (chatPos.atEnd) chat.afterSend(); else sc.scrollTop = chatPos.top; }
  if (next !== 'chat') showPage(next);
  renderBar();
}
for (const b of document.querySelectorAll('#m-tabs [data-tab]')) b.addEventListener('click', () => setPage(b.dataset.tab));
// typing hides the tab bar so the field sits right on the keyboard; it comes back when the keyboard goes
input.addEventListener('focus', () => { app.dataset.typing = 'true'; });
// (a beat later, so a tap on the conversation that ended the typing is not moved out from under the finger by the bar coming back)
input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) delete app.dataset.typing; }, 250));

chatLock.onChange(() => renderBar()); // the greeting can be a line about an earlier chat
initDrawer({ onOpen: goChat, onNew: () => startChat(), onSettings: () => { if (!sheetOpen()) openSettings(); }, onViewAll: openList, onMemory: () => setPage('memory') });
let pendingProject = null; // a "New chat in this project": the first message files it
initPages({ toast, openChat: goChat, newSession: () => startChat({ code: true }), newChatIn: (p) => { startChat(); pendingProject = p.id; } });
$('m-menu').addEventListener('click', () => { if (!sheetOpen()) { if (drawerOpen()) closeDrawer(); else openDrawer(); } });
$('m-plus').addEventListener('click', () => { if (sheetOpen()) return; input.blur(); const into = getConvId(); openAttach({ onText: (t) => { if (getConvId() !== into) return; input.value = (input.value ? input.value + '\n\n' : '') + t; keepDraft(); grow(); refreshSend(); input.focus(); }, onSettings: () => openSettings(), toast }); });
$('m-title').addEventListener('click', () => { if (!sheetOpen()) openSettings(); });
renderBarRight('chat');

// ---- start ------------------------------------------------------------------------------------------------------------------------------------
if (!hasToken()) {
  app.dataset.state = 'off';
  $('m-greet').textContent = 'Pair this phone';
  $('m-greet-sub').textContent = 'On your PC run node scripts/client-link.js phone, then type the code for the app here.';
  const form = document.createElement('form');
  form.className = 'm-pair';
  const code = Object.assign(document.createElement('input'), { id: 'm-pair-code', placeholder: 'XXXX-XXXX', maxLength: 9, autocomplete: 'off', spellcheck: false });
  code.setAttribute('autocapitalize', 'characters');
  code.setAttribute('aria-label', 'Pairing code');
  const go = Object.assign(document.createElement('button'), { type: 'submit', className: 'm-primary', textContent: 'Pair' });
  form.append(code, go);
  $('m-greet-sub').after(form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    go.disabled = true;
    const r = await pair(code.value);
    go.disabled = false;
    if (r.error) { $('m-greet-sub').textContent = `Not paired: ${r.error}`; return; }
    form.remove();
    app.dataset.state = 'connecting';
    $('m-greet').textContent = 'Hello';
    $('m-greet-sub').textContent = 'Running on your PC.';
    renderBar();
    renderStatus();
    connect();
  });
} else {
  renderBar();
  renderStatus();
  connect();
}
showDraft();

