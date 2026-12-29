// The conversation on the phone: your messages as bubbles, JARVIS's replies as plain serif text, one quiet steps line for what it did, the node
// mesh as its loading icon, and the same mesh resting under the newest reply (it glides down to the next one when you send).
import { renderBlocks } from '../core/markdown.js';
import { phaseText } from '../../shared/steps.js';
import { parseReply, splitEnding, quietEnding } from '../core/tool-router.js';
import { sentParts } from '../core/attachments.js';
import { cardHtml, register, openArtifact } from './artifacts.js';
import { meshIcon, feedMesh, resetMeshFeed, restMesh } from '../core/node-mesh.js';
import { createWork, agentEvent } from '../core/run-row.js';
import { state, onLink, getConvId, undoStep } from './link.js';
import { createUndoButton } from '../core/undo-button.js';
import { openSheet } from './sheets.js';
import { hydrateIcons, setIcon } from '../icons/index.js';

// Copy on a code block. The clipboard API needs a secure page; over plain http (the home network) the old way still works from a tap.
function copyText(text) {
  if (navigator.clipboard?.writeText && isSecureContext) return navigator.clipboard.writeText(text);
  return new Promise((ok, no) => {
    const t = document.createElement('textarea');
    t.value = text;
    t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.append(t);
    t.select();
    t.setSelectionRange(0, text.length);
    const worked = document.execCommand('copy');
    t.remove();
    worked ? ok() : no(new Error('copy refused'));
  });
}

const log = document.getElementById('m-log');
createUndoButton({ root: log, chatId: getConvId, press: undoStep, onLink });
const scroller = document.getElementById('m-scroll');
const app = document.getElementById('m-app');
const jump = document.getElementById('m-jump');
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };
const machineLabel = (id) => state.machines[id]?.label ?? (id === 'mac' ? 'Mac' : 'PC');

// ---- scrolling ------------------------------------------------------------------------------------------------------------------
// It follows the reply while you are at the bottom; once you scroll up it leaves you where you are and offers a way back down.
let stick = true;
const fromBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
export function scrollToEnd({ smooth = false } = {}) {
  scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth && !calm.matches ? 'smooth' : 'auto' });
}
let settleUntil = 0; // after the jump button is tapped the glide down must not bring the button back
// Moving up always lets go of the stream, however little (judging by distance alone put a small nudge back into "following" and the
// next chunk pulled the view down: the jitter); only a move down that ends near the bottom follows again. A clamp from shrinking
// content is not a move up.
let lastTop = 0;
scroller.addEventListener('scroll', () => {
  const top = scroller.scrollTop;
  const d = fromBottom();
  if (top < lastTop && d > 2) stick = false;
  else if (top > lastTop && d < 96) stick = true;
  else if (d < 2) stick = true;
  lastTop = top;
  jump.hidden = stick || performance.now() < settleUntil || !log.children.length;
  app.dataset.scrolled = scroller.scrollTop > 8 ? 'true' : 'false';
}, { passive: true });
for (const t of ['wheel', 'touchstart']) scroller.addEventListener(t, () => { settleUntil = 0; }, { passive: true }); // a hand on the conversation ends the glide's grace period
jump.addEventListener('click', () => { stick = true; settleUntil = performance.now() + 800; jump.hidden = true; scrollToEnd({ smooth: true }); });
// the scroll area changes size (the tab bar or the keyboard comes or goes): staying at the end keeps the newest message in view
const sizes = new ResizeObserver(() => { if (stick || performance.now() < settleUntil) requestAnimationFrame(() => { if (stick || performance.now() < settleUntil) scrollToEnd(); }); }); // next frame: scrolling inside the callback can raise the browser's "loop" warning
sizes.observe(scroller);
sizes.observe(log); // the reply grows after its last scroll event (the final markdown render): at the end, stay at the end
const follow = () => { if (stick) scrollToEnd(); };

log.addEventListener('click', (e) => {
  const card = e.target.closest('.m-art-card[data-art]');
  if (card) openArtifact(card.dataset.art); else copyCode(e);
});
function copyCode(e) {
  const btn = e.target.closest('.copy-btn');
  const code = btn?.closest('.code-box')?.querySelector('code');
  if (!code) return;
  const ic = btn.closest('.steps-list') && btn.querySelector('[data-icon]'); // in a step the button is the icon alone
  if (ic) { copyText(code.textContent).then(() => 'check', () => 'close').then((n) => { setIcon(ic, n); setTimeout(() => setIcon(ic, 'copy'), 1400); }); return; }
  copyText(code.textContent).then(() => { btn.textContent = 'COPIED'; setTimeout(() => { btn.textContent = 'COPY'; }, 1400); }, () => { btn.textContent = 'FAILED'; setTimeout(() => { btn.textContent = 'COPY'; }, 1400); });
}

const syncEmpty = () => { app.dataset.empty = log.children.length ? 'false' : 'true'; };

// ---- the logo: one mesh, resting under the newest reply, loading while JARVIS works ---------------------------------------------------
let logo = null;
function moveLogo(host, { rest = false } = {}) {
  if (!logo) { logo = meshIcon({ keep: true }); restMesh(logo, true); }
  logo.classList.add('m-logo');
  const from = logo.isConnected ? logo.getBoundingClientRect() : null;
  if (logo.parentElement !== host) host.append(logo);
  logo.classList.toggle('is-working', !rest);
  if (!from || calm.matches) return;
  const to = logo.getBoundingClientRect();
  const dy = from.top - to.top, dx = from.left - to.left;
  if (!dy && !dx) return;
  const near = Math.abs(dy) < innerHeight * 1.5; // from far above: fade in at the new place instead of a long flight
  logo.animate(near ? [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'ease-in-out' });
}
function settleLogo() { // words that a step came after are no reply
  const last = [...log.querySelectorAll('.m-msg.assistant:not(:has(+ .steps))')].at(-1);
  if (last) moveLogo(last, { rest: true }); else logo?.remove();
}

// ---- messages ---------------------------------------------------------------------------------------------------------------------
export function addUser(text, { animate = true, files = [] } = {}) {
  const m = el('div', 'm-msg user');
  m.append(...files.map((f) => el('div', 'm-file', f.name))); // sent from the desktop: the names are enough here
  if (text) m.append(el('div', 'm-bubble', text));
  if (animate && !calm.matches) { m.classList.add('enter'); m.addEventListener('animationend', () => m.classList.remove('enter'), { once: true }); }
  log.append(m);
  syncEmpty();
  return m;
}

// Replies are written block by block: a block that did not change is left alone, so a long reply costs the same per frame as a short one.
function newAssistant() {
  const m = el('div', 'm-msg assistant');
  const prose = el('div', 'm-prose');
  m.append(prose);
  m.prose = prose;
  m.blocks = [];
  return m;
}
function paintProse(m, text, done = false) {
  // artifact tags become a card that opens the viewer; the rest is markdown as before
  const next = [];
  for (const p of parseReply(text)) {
    if (p.kind === 'text') next.push(...renderBlocks(p.text, { done }));
    else if (p.kind === 'artifact') { register(p, state.conv.title, done); next.push(cardHtml(p, done)); }
  }
  let i = 0;
  while (i < next.length && i < m.blocks.length && next[i] === m.blocks[i]) i++;
  while (m.prose.children.length > i) m.prose.lastChild.remove();
  for (let k = i; k < next.length; k++) {
    const holder = el('div', 'm-blk');
    holder.innerHTML = next[k]; // sanitised by DOMPurify in markdown.js
    m.prose.append(holder);
  }
  m.blocks = next;
}
function addAssistant(text) {
  const m = newAssistant();
  paintProse(m, text, true);
  if (m.blocks.length) log.append(m); // half a tag or only spaces: nothing to show
  syncEmpty();
  return m;
}

// ---- a turn -----------------------------------------------------------------------------------------------------------------------
let turn = null; // { thinking, live, work, text, frame }
// The task card and the run rows of one turn, as on the desktop (run-row.js).
// The steps open in a sheet: a long list pushes nothing in the conversation away. While JARVIS works it opens at the newest step.
function openSteps(list, onClose, live) {
  const { body } = openSheet({ title: 'Steps', content: list, onClose });
  body.addEventListener('click', copyCode);
  if (live) body.scrollTop = body.scrollHeight;
}
const newWork = (still = false) => createWork({ still, open: openSteps, onLead: (lead) => moveLogo(lead), place(kind) { const line = el('div', kind); log.append(line); syncEmpty(); return { line, host: line }; } });
export const isBusy = () => !!turn;
let onBusy = () => {};
export const onBusyChange = (cb) => { onBusy = cb; };

function addThinking() {
  const t = el('div', 'm-think');
  t.append(el('span', 'm-think-label', phaseText('processing')));
  log.append(t);
  moveLogo(t);
  syncEmpty();
  return t;
}
// The model's reasoning, as on the desktop: a quiet "Thinking" row with a chevron above the reply, folded; a tap opens all of it.
// The text is written into the page only while the row is open.
function thoughtRow(before) {
  const d = document.createElement('details');
  d.className = 'm-thought';
  d.innerHTML = `<summary><span class="m-thought-chev"><span class="icon" data-icon="chevron-down" data-size="16" aria-hidden="true"></span></span><span class="m-thought-label">Thinking</span></summary><div class="m-thought-body"></div>`;
  d.addEventListener('toggle', () => { if (d.open) d.querySelector('.m-thought-body').textContent = d._text ?? ''; });
  if (before) before.before(d); else log.append(d);
  hydrateIcons(d);
  return d;
}
function setThought(t, secs = 0) {
  if (!t.box) { if (secs) turn.work.thought(secs); else turn.work.think(t.text); return; }
  t.box._text = t.text;
  if (t.box.open) t.box.querySelector('.m-thought-body').textContent = t.text;
  t.box.querySelector('.m-thought-label').textContent = secs ? `Thought for ${secs}s` : 'Thinking';
  t.box.querySelector('.m-thought-label').classList.toggle('is-working', !secs);
}
function settleThought() {
  if (!turn?.thought) return;
  setThought(turn.thought, Math.max(1, Math.round((performance.now() - turn.thought.start) / 1000)));
  turn.thought = null;
}
export function onReasoning(text) {
  if (!text) return;
  if (!turn) beginTurn();
  if (!turn.thought) turn.thought = { box: turn.between ? null : thoughtRow(turn.thinking), text: '', start: performance.now() }; // between two steps it is a row of the run
  turn.thinking?.querySelector('.m-think-label')?.replaceChildren(); // the thought row says it: a label set since (queued, waiting) must not stay
  turn.thought.text += text;
  setThought(turn.thought);
  syncEmpty();
  follow();
}
export function onPhase(e) {
  if (!turn) beginTurn();
  if (e.phase === 'writing' || e.phase === 'cut') settleThought();
  if (turn.between) { turn.work.status(phaseText(e.phase, e)); return; }
  if (!turn.thinking) turn.thinking = addThinking();
  turn.thinking.querySelector('.m-think-label').textContent = phaseText(e.phase, e);
}
export function beginTurn() {
  if (turn) return;
  turn = { thinking: addThinking(), live: null, work: newWork(), between: false, text: '', frame: 0 };
  log.setAttribute('aria-busy', 'true'); // VoiceOver waits for the finished reply instead of reading every fragment
  resetMeshFeed();
  app.dataset.busy = 'true';
  onBusy(true);
  if (stick) scrollToEnd();
}
function paint() {
  turn.frame = 0;
  if (turn.live) { paintProse(turn.live, turn.text); follow(); }
}
export function onDelta(text) {
  if (!text) return;
  if (!turn) beginTurn();
  settleThought();
  if (turn.live) { turn.thinking?.remove(); turn.thinking = null; }
  if (!turn.live) { // the first letters: the thinking line is replaced by the reply (the logo stays under it)
    turn.thinking?.remove();
    turn.thinking = null;
    turn.live = newAssistant();
    turn.between = false;
    turn.work.rest();
    log.append(turn.live);
    moveLogo(turn.live);
  }
  turn.text += text;
  feedMesh(text);
  if (!turn.frame) turn.frame = requestAnimationFrame(paint);
}
export function onResume(text) { // coming back to a reply that was still being written
  if (!turn) beginTurn();
  turn.text = '';
  if (turn.live) { turn.live.remove(); turn.live = null; }
  onDelta(text);
}
export function onToolCall(e) {
  if (!turn) beginTurn();
  settleThought();
  if (turn.live) { cancelAnimationFrame(turn.frame); paint(); if (!turn.live.blocks.length) turn.live.remove(); turn.live = null; turn.text = ''; }
  turn.work.step(e.name, machineLabel(e.target), 'running', e.args);
  turn.thinking?.remove();
  turn.thinking = null;
  turn.between = true; // from here the run row says what is going on, until words come
  syncEmpty();
  follow();
}
export function onToolResult(e) {
  if (!turn) return;
  turn.work.finish(e.ok ? 'ok' : e.queued ? 'queued' : e.denied ? 'denied' : 'failed', { summary: e.summary, detail: e.detail, ms: e.ms, taskId: e.taskId });
  follow();
}
function endTurn() {
  if (!turn) return;
  settleThought();
  cancelAnimationFrame(turn.frame);
  turn.thinking?.remove();
  turn.work.end();
  turn = null;
  log.setAttribute('aria-busy', 'false');
  settleLogo();
  delete app.dataset.busy;
  onBusy(false);
}
// Why nothing more came, as on the desktop.
const endNote = (ended) => log.append(el('div', quietEnding(ended) ? 'm-note' : 'm-note bad', ended));
function addReply(content) {
  const { text, ended } = splitEnding(content);
  if (text) addAssistant(text);
  if (ended) endNote(ended);
}
export function onDone(e) {
  if (!turn) { if (e.text) addReply(e.text); settleLogo(); return; }
  if (e.text) { // the server's text is the whole reply: show exactly that
    if (!turn.live) { turn.thinking?.remove(); turn.thinking = null; turn.live = newAssistant(); log.append(turn.live); }
    const { text, ended } = splitEnding(e.text);
    turn.text = text;
    paintProse(turn.live, text, true);
    if (!turn.live.blocks.length) turn.live.remove();
    if (ended) endNote(ended);
  } else if (turn.live && !turn.text) turn.live.remove();
  endTurn();
  follow();
}
export function onError(e) {
  const stopped = e.reason === 'aborted';
  if (turn?.live && turn.text) { paintProse(turn.live, turn.text, true); if (!turn.live.blocks.length) turn.live.remove(); }
  endNote(stopped ? 'Stopped' : (e.reason || 'Something went wrong.'));
  endTurn();
  follow();
}
// A note the model saved for later chats, shown whole with Undo; a removal made anywhere updates the row.
const memos = new Map();
export function onMemory(e, undo) {
  if (e.type === 'memory.removed') { const row = memos.get(e.id); if (row) { row.firstChild.textContent = 'Note removed.'; row.querySelector('button')?.remove(); memos.delete(e.id); } return; }
  if (typeof e.id !== 'string' || memos.has(e.id)) return;
  const row = el('div', 'm-note m-memo');
  row.append(el('span', '', `Saved for later chats: ${e.text ?? ''}`));
  const b = el('button', 'm-text-btn', 'Undo');
  b.type = 'button';
  b.addEventListener('click', () => { b.disabled = true; undo(e.id); });
  row.append(b);
  memos.set(e.id, row);
  log.append(row);
  follow();
}
export function onNote(e) {
  if (!e.text) return;
  log.append(el('div', 'm-note', e.text));
  follow();
}
export { agentEvent };

// ---- the whole conversation, from the server's snapshot ---------------------------------------------------------------------------
export function renderConversation() {
  if (turn) { cancelAnimationFrame(turn.frame); turn = null; delete app.dataset.busy; onBusy(false); }
  log.replaceChildren();
  logo?.remove();
  let work = null;
  const rowOf = new Map(); // tool_call_id -> its row
  for (const m of state.conv.messages ?? []) {
    if (m.role === 'user') { work?.end(); work = null; const { text, files } = sentParts(m); if (text.trim() || files.length) addUser(text, { animate: false, files }); }
    else if (m.role === 'assistant') {
      if (m.content) addReply(m.content);
      for (const t of m.tool_calls ?? []) rowOf.set(t.id, (work ??= newWork(true)).step(t.function.name, machineLabel(m.target), 'stopped', t.function.arguments));
    } else if (m.role === 'tool') rowOf.get(m.tool_call_id)?.set(m.result.state, m.result);
    if (m.ended) { work?.end(); work = null; endNote(m.ended); } // why nothing more came
  }
  work?.end();
  settleLogo();
  syncEmpty();
  stick = true;
  scrollToEnd();
}
export function clearConversation() {
  if (turn) { cancelAnimationFrame(turn.frame); turn = null; delete app.dataset.busy; onBusy(false); }
  log.replaceChildren();
  logo?.remove();
  syncEmpty();
}
export function afterSend() { stick = true; scrollToEnd(); }
syncEmpty();
