// Wires the chat input, mode buttons and transcript to llm-client.
// A reply is rendered as blocks: optional reasoning, then text and artifact cards in order.
import { pageZoom } from './zoom.js';
import { hydrateIcons, setIcon } from '../icons/index.js';
import { chat, setMode, getMode, getPreset, onEvent } from './llm-client.js';
import { hasImages, readingScan, takeAsContent, putBackSent, fileCard, splitAttached, sentParts, TEXT_BUDGET } from './attachments.js';
import { textBudget } from '../../shared/file-extract.js';
import { pulse, setThinking } from './mesh-state.js';
import { phaseText } from '../../shared/steps.js';
import { createWork, agentEvent } from './run-row.js';
import { meshIcon, feedMesh, feedMeshTotal, resetMeshFeed, restMesh } from './node-mesh.js';
import { renderBlocks, highlightCode, codeHead } from './markdown.js';
import { setMathText } from './inline-math.js';
import { parseReply, splitEnding, quietEnding } from './tool-router.js';
import { upsertArtifact, reserveKey, setArtifactContext } from './artifacts.js';
import { runCommand, registerCommandHost, hasCommand } from './commands.js';
import { getModelHealth } from './model-panel.js';
import { estimateTokens, shouldCompact, trimToolResults, findCut, summaryRequest, applySummary } from './context-manager.js';
import { planOnly } from './mode-ui.js';
import { workContext, setPlanMode, isPlanMode, getTasks, setTasks, formatTasks, taskSummary } from './work-state.js';
import { projectInstructionsContext } from './project-instructions.js';
import { loadSkills, skillsContext, findSkill, skillPrompt, getSkills, setServerSkills } from './skills.js';
import { nameDue, cleanName, isSmallTalk } from '../../shared/chat-name.js';
import { newSessionId, sessionTitle, saveSession, slimHistory, listSessions, loadSession, deleteSession, patchSession, copySession, toMarkdown, exportSession, textOf as messageText, cutChat, copyChat, askAside, compactChat, chatImage } from './sessions.js';
import { projectContext } from './projects.js';
import { currentPage, setPage } from './whiteboard-mode.js';
import { handleCommandKey } from './command-palette.js';
import { buildContext } from './memory-client.js';
import { openArtifact, openSkeleton, closeSkeletons, applyBoardSpec, isArtifactOpen, syncCards } from './whiteboard.js';
import { bindChat, beginTurn } from './voice.js';
import { toolDefinitions, runToolCall, registerActionHost, undoEdit, loadLocalRules, getRoutines, noteUserUrls } from './actions.js';
import { matchRoutine } from './routines.js';
import { elementSymbol, typeName } from './artifact-symbols.js';
import { effortNote } from '../../shared/effort.js';
import { getEffort } from './effort-ui.js';
import { restoreProject, cancelCommands } from './agent-client.js';
import { actionCard, approvalCard, planCard } from './tool-cards.js';
import { createUndoButton } from './undo-button.js';
import { assistantToolMessage, toolResultMessage } from './tool-calls.js';
import { statsLine } from './reply-stats.js';
import { serverMode, sendChat, holdMessage, dropMessage, askConversation, uploadImages, abortChat, undoStep, onLink, state as link, setConvId, getConvId, isOnline, runAction, chatLock } from './server-link.js';
import { getSwitches } from './switches.js';
import { openDraft, renameDraft, returnDraft, forgetDraft } from './drafts.js';
import { opening, keepPrivate, isPrivateChat } from './private-chat.js';
import { skeletonHtml } from './skeleton.js';

const input = document.getElementById('hud-chat-input');
const output = document.getElementById('chat-output');
createUndoButton({ root: output, chatId: getConvId, press: undoStep, onLink });
const workspace = document.getElementById('center-workspace');
const modeButtons = document.querySelectorAll('.matrix-btn[data-preset]:not([disabled])');

const history = [];
const MAX_TOOL_ROUNDS = 24; // a turn may run this many rounds of actions before it must answer in words
let busy = false;
let working = false; // a message is with the model (busy is also set while a slash command runs)
const stopBtn = document.getElementById('dock-stop');
// The stop button in the dock exists only while a message is with the model.
function setWorking(on) {
  working = on;
  if (stopBtn) stopBtn.hidden = !on;
  if (!on) closeSkeletons();
}
let swapTimer = null;
let approval = null; // the approval card waiting for an answer, if any
let lastSent = ''; // the last message that went to the model, for /retry
let lastMsg = null; // and, without the server, that message itself: a retry sends it as it was, files and all

function selectMode(name) {
  setMode(name);
  modeButtons.forEach((b) => {
    const active = b.dataset.preset === name;
    b.classList.toggle('active-mode', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

// Keep the newest text in view until the reader scrolls up themselves; then leave them alone
// until they come back to the bottom (or send the next message). This is a flag, not a measurement
// of the distance to the bottom: a layout change (the chat moving into the whiteboard session, a
// panel opening beside it) moves the bottom away without anyone having scrolled, and measuring then
// would give up following for good.
let following = true;
let lastUserScroll = 0;
const distanceFromBottom = () => output.scrollHeight - output.scrollTop - output.clientHeight;
const nearBottom = () => following;
const follow = (stick) => { if (stick) output.scrollTop = output.scrollHeight; else showJump(); };
const noteUserScroll = () => { lastUserScroll = performance.now(); };
['wheel', 'touchmove', 'pointerdown', 'keydown'].forEach((type) => output.addEventListener(type, noteUserScroll, { passive: true }));
output.addEventListener('pointermove', (e) => { if (e.buttons & 1) noteUserScroll(); }, { passive: true }); // dragging the scrollbar
// Any move upwards lets go of the stream at once, without waiting for the scroll event: the next
// streamed chunk would otherwise pull the reader back down before that event arrives. This is
// listened for in the capture phase on the whole panel, so a nested scroller (thinking text, a diff,
// command output) that is already at its end cannot swallow the gesture either.
output.addEventListener('wheel', (e) => { if (e.deltaY < 0) following = false; }, { passive: true, capture: true });
output.addEventListener('touchmove', () => { following = false; }, { passive: true, capture: true });
output.addEventListener('keydown', (e) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) following = false; }, { passive: true });
// A reader who moves up stays free, however little: only a move DOWN that ends at the bottom follows again. (Judging by the
// distance alone put a small upward nudge, under 48 px from the end, straight back into "following", and the next streamed
// chunk pulled the view down again: the jitter.) A content change that merely clamps the scroll position is not a move up.
let lastTop = 0;
output.addEventListener('scroll', () => {
  const top = output.scrollTop;
  const dist = distanceFromBottom();
  if (performance.now() - lastUserScroll < 400) {
    if (top < lastTop && dist > 2) following = false;
    else if (top > lastTop && dist < 48) following = true;
  }
  lastTop = top;
  showJump();
});
// Jump to latest: a round button just above the input card, there while the reader is more than half a screen away from the
// newest text. A click follows the conversation again.
const jump = Object.assign(document.createElement('button'), { type: 'button', id: 'chat-jump', title: 'Jump to latest', innerHTML: '<span class="icon" data-icon="arrow-up" aria-hidden="true"></span>' });
jump.setAttribute('aria-label', 'Jump to the latest message');
document.getElementById('composer-dock')?.prepend(jump);
hydrateIcons(jump);
function showJump() { jump.classList.toggle('on', distanceFromBottom() > output.clientHeight / 2); }
jump.addEventListener('click', () => { following = true; output.scrollTo({ top: output.scrollHeight, behavior: calm.matches ? 'auto' : 'smooth' }); });
// Whenever the transcript's box changes (window or panel resized, moved into the whiteboard),
// stay on the newest text if that is where the reader was.
new ResizeObserver(() => follow(following)).observe(output);

// The time of a message; one from another day has its date in front.
const clock = (at = Date.now()) => {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })}, ${time}`;
};
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtChars = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

// Transcript line: text container plus a small dim timestamp (and a preview card for each attached file, above the text).
// Whoever shows the conversation somewhere else (the captions of Jarvis Mode) hears of every line: user, assistant (markdown so far), system, error.
const tellTool = (detail) => document.dispatchEvent(new CustomEvent('jarvis:tool', { detail })); // without the server; with it, its own messages say so (jarvis-activity.js)
let redrawing = false; // a saved chat is being drawn: its lines are not news, nobody is told of them
const tellLine = (role, text, done = true) => { if (text && !redrawing) document.dispatchEvent(new CustomEvent('jarvis:line', { detail: { role, text, done } })); };
function addLine(role, text, { files = [], meta = [clock()] } = {}) {
  tellLine(role, text);
  const el = document.createElement('div');
  el.className = `chat-line ${role}`;
  const body = document.createElement('div');
  body.className = 'chat-text';
  if (role === 'user') setMathText(body, text); else body.textContent = text; // what you sent can hold maths between $ signs
  if (files.length) {
    const row = Object.assign(document.createElement('div'), { className: 'chat-files' });
    row.append(...files.map((f) => fileCard(f)));
    el.append(row);
    body.hidden = !text;
  }
  el.append(body);
  if (role === 'user' && (meta || text)) {
    if (meta) barOf(el).append(rowFacts(meta));
    copyButton(el, text, 'Copy message');
  }
  const dock = !calm.matches && !output.querySelector('.chat-line') ? document.getElementById('composer-dock') : null;
  const from = dock?.getBoundingClientRect().top;
  output.appendChild(el);
  // The first line of a chat moves the input card from the middle of the page to the bottom: it glides there instead of jumping.
  const dy = dock ? (from - dock.getBoundingClientRect().top) / pageZoom() : 0;
  if (Math.abs(dy) > 1) dock.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 250, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' });
  return el;
}

// Why nothing more came: under what was written, or in the place of the line that was still waiting. The same live and in a chat opened again.
function endNote(ended, waiting = null) {
  const kind = quietEnding(ended) ? 'system ended' : 'error';
  if (!waiting) { addLine(kind.split(' ')[0], ended, { meta: '' }).className = `chat-line ${kind}`; return; }
  waiting.className = `chat-line ${kind}`;
  setText(waiting, ended);
}

// A line that is still waiting has the orb beside its label; the label is the part that changes. Once the line is no longer
// pending (an error replaced it) the orb goes with the text.
const setText = (el, text) => {
  reveal(el);
  const box = el.querySelector('.chat-text');
  const label = el.classList.contains('pending') ? box.querySelector('.think-label') : null;
  (label ?? box).textContent = text;
  if (!label) tellLine(el.classList.contains('error') ? 'error' : 'system', text);
};

// The loading icon is the node mesh (node-mesh.js) as a still picture, with the rolling highlight over it while JARVIS works (working.css).
// The stamp: ONE logo that rests under the newest reply. When you send a message it glides down into the new reply (and is that
// reply's loading icon while it is written), then rests under it. Ease-in-out, 280 ms; no glide with reduced motion.
let logo = null;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
function moveLogo(line, { rest = false } = {}) {
  if (!logo) { logo = meshIcon({ keep: true }); restMesh(logo, true); }
  const from = logo.isConnected ? logo.getBoundingClientRect() : null;
  if (logo.parentElement !== line) line.append(logo);
  logo.classList.toggle('is-working', !rest);
  if (!from || calm.matches) return;
  const to = logo.getBoundingClientRect();
  const dy = (from.top - to.top) / pageZoom(), dx = (from.left - to.left) / pageZoom();
  if (!dy && !dx) return;
  const near = Math.abs(dy) < innerHeight * 1.5; // from far above: fade in at the new place instead of a long flight
  logo.animate(near ? [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }] : [{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: 'ease-in-out' });
}
// The turn is over: the logo goes to the newest reply (nothing to show it under after an error with no reply at all). Words that a step
// came after are no reply: their row lies in the gap (chat.css), with no room for the logo.
function settleLogo() {
  const last = [...output.querySelectorAll('.chat-line.assistant:not(:has(+ .chat-line:is(.steps, .assistant)))')].at(-1);
  if (last) moveLogo(last, { rest: true }); else logo?.remove();
}
function pendingLine() {
  const el = addLine('assistant pending', '', { meta: '' });
  el.querySelector('.chat-text').append(Object.assign(document.createElement('span'), { className: 'think-label', textContent: phaseText('processing') }));
  moveLogo(el);
  return el;
}

// Between two steps the run row says what is going on, so the line the answer will be written in waits out of sight and shows with the first
// word (or whatever else has to be said there).
function waitingLine(work) {
  const el = addLine('assistant pending', '', { meta: '' });
  el.querySelector('.chat-text').append(Object.assign(document.createElement('span'), { className: 'think-label' }));
  el.hidden = true;
  el._work = work;
  return el;
}
function reveal(el) {
  if (!el.hidden || !el._work) return;
  el.hidden = false;
  el._work.rest();
  moveLogo(el);
}
// The task card and the run row of one turn (run-row.js), as lines of the conversation.
const turnWork = ({ still = false, lines } = {}) => createWork({
  still,
  onLead: (lead) => moveLogo(lead),
  place(kind) {
    const waiting = output.lastElementChild?.hidden ? output.lastElementChild : null;
    const line = addLine(kind, '', { meta: '' });
    waiting?.before(line); // the answer still to come stays last
    lines?.push(line);
    return { line, host: line };
  },
});

// The status under a reply that is waiting for something; '' removes the words (the logo stays).
function setStatus(line, text) {
  if (line.hidden) { line._work?.status(text); return; }
  let label = line.querySelector('.think-label');
  if (!label) { if (!text) return; label = Object.assign(document.createElement('span'), { className: 'think-label' }); line.append(label); }
  label.textContent = text;
}

const parseArgs = (a) => { try { return typeof a === 'string' ? JSON.parse(a || '{}') : a ?? {}; } catch { return {}; } };
onLink(agentEvent);
onLink((e) => { if (e.type === 'state') setServerSkills(link.skills); });

// --- assistant blocks ----------------------------------------------------
function artifactCard(p, done) {
  const usable = p.complete || (done && p.content);
  const title = p.opening ? (done ? 'Artifact' : 'Writing artifact...') : escapeHtml(p.title);
  const state = p.complete ? 'Open' : done ? 'Incomplete' : `Writing... ${fmtChars(p.content.length)}`;
  const type = p.opening ? (done ? '' : '...') : p.type === 'code' && p.lang ? p.lang : p.type;
  const sym = p.opening ? '' : elementSymbol(type); // the nodes design draws the type as an element tile (data-sym, data-type)
  return `<button type="button" class="artifact-card${usable ? '' : ' busy'}" data-artifact="${escapeHtml(p.id)}"${usable ? '' : ' disabled'}>`
    + `<span class="icon" data-icon="layers" aria-hidden="true"></span><span class="ac-type" data-sym="${escapeHtml(sym)}"><span class="ac-word">${escapeHtml(type)}</span></span><span class="ac-title">${title}</span><span class="ac-state" data-type="${escapeHtml(p.opening ? '' : typeName(type))}">${state}</span></button>`
    + artifactSource(p);
}

// The source of a code-like artifact, written out under its card. Only the whiteboard's session
// panel shows it (CSS), so the conversation there reads like a coding tool: you watch the code
// being written. Highlighting waits for the finished artifact; while it streams it is plain text.
const SOURCE_LANG = { html: 'xml', svg: 'xml' };
const sources = new Map(); // finished sources highlighted so far: each paint of a reply asks for its cards again
function highlighted(code, lang) {
  const key = `${lang}\u0000${code}`;
  let html = sources.get(key);
  if (html === undefined) {
    html = highlightCode(code, lang);
    if (sources.size >= 20) sources.delete(sources.keys().next().value);
    sources.set(key, html);
  }
  return html;
}
function artifactSource(p) {
  if (p.opening || !p.content || !(p.type === 'code' || p.type in SOURCE_LANG)) return '';
  const lang = p.type === 'code' ? p.lang : SOURCE_LANG[p.type];
  const body = p.complete ? highlighted(p.content, lang) : escapeHtml(p.content);
  return `<div class="code-box ac-source">${codeHead(escapeHtml(lang || ''))}<pre><code class="hljs">${body}</code></pre></div>`;
}

// Puts a reply into its message without rebuilding what did not change. While a reply streams, every block above
// the one being written is the same as in the paint before; replacing it would restyle, relayout and (for the
// reader) drop a text selection on every paint. A reply is a list of parts: rendered markdown (a list of blocks) or
// plain html (artifact cards). The new list is compared with the last one and only the blocks that differ are made
// again; nothing unchanged is even parsed.
const shown = new WeakMap(); // the message text element -> the parts drawn in it
const nodesFrom = (html) => { const t = document.createElement('template'); t.innerHTML = html; return [...t.content.childNodes]; };
const dropNodes = (nodes) => nodes.forEach((n) => n.remove());
function swapNodes(oldNodes, newNodes, host) {
  if (oldNodes.length) { oldNodes[0].before(...newNodes); dropNodes(oldNodes); } else host.append(...newNodes);
}
function patchParts(host, parts) {
  if (!shown.has(host)) host.replaceChildren(); // the "Thinking..." text
  const old = shown.get(host) ?? [];
  const out = parts.map((p, i) => {
    const o = old[i];
    if (p.kind === 'md') {
      const made = (html) => ({ html, nodes: nodesFrom(html) });
      if (!o || o.kind !== 'md') {
        const el = Object.assign(document.createElement('div'), { className: 'md' });
        const blocks = p.blocks.map(made);
        el.append(...blocks.flatMap((x) => x.nodes));
        if (o) { o.nodes[0].before(el); dropNodes(o.nodes); } else host.append(el);
        return { kind: 'md', nodes: [el], blocks };
      }
      const el = o.nodes[0];
      // a block that drew nothing has no node to put its replacement next to: start this part over (rare)
      if (p.blocks.some((html, j) => o.blocks[j] && o.blocks[j].html !== html && !o.blocks[j].nodes.length)) {
        const blocks = p.blocks.map(made);
        el.replaceChildren(...blocks.flatMap((x) => x.nodes));
        return { kind: 'md', nodes: [el], blocks };
      }
      const blocks = p.blocks.map((html, j) => {
        const b = o.blocks[j];
        if (b && b.html === html) return b;
        const fresh = made(html);
        if (b) swapNodes(b.nodes, fresh.nodes, el); else el.append(...fresh.nodes);
        return fresh;
      });
      o.blocks.slice(p.blocks.length).forEach((x) => dropNodes(x.nodes));
      return { kind: 'md', nodes: [el], blocks };
    }
    if (o && o.kind === 'html' && o.html === p.html) return o;
    const nodes = nodesFrom(p.html);
    if (o) swapNodes(o.nodes, nodes, host); else host.append(...nodes);
    return { kind: 'html', html: p.html, nodes };
  });
  old.slice(parts.length).forEach((o) => dropNodes(o.nodes));
  shown.set(host, out);
}

// quiet: redrawing a saved conversation: artifacts are registered again but nothing is opened or arranged.
function renderAssistant(el, content, { done, quiet = false }) {
  reveal(el);
  const parts = [];
  for (const p of parseReply(content)) {
    if (p.kind === 'board') {
      if (done && !quiet) applyBoardSpec(p); // arrange the panels once the whole reply is in
      continue;
    }
    if (p.kind === 'text') {
      const blocks = renderBlocks(p.text, { done });
      if (blocks.length) parts.push({ kind: 'md', blocks });
      continue;
    }
    if (p.id) p.id = reserveKey(p.id); // the card, its tab and the store go by the key of this chat
    parts.push({ kind: 'html', html: artifactCard(p, done) });
    // a part of its own: the card counts characters and is made again on every paint, the skeleton must not be
    if (!p.complete && !done) { parts.push({ kind: 'html', html: skeletonHtml(p.opening ? '' : p.type) }); if (!quiet) openSkeleton(p); }
    if (p.id && p.content && (p.complete || done)) {
      // p.id is the key already, and the store knows a key of this chat as its own
      const { changed } = upsertArtifact({ ...p, partial: !p.complete, saved: quiet });
      // A source file has nothing to preview: it is already written out in the session, so it
      // gets no panel of its own unless the user clicks its card. Everything else opens beside it.
      if (quiet) { /* registered above, left closed */ }
      else if (changed) openArtifact(p.id, { auto: true });
    }
  }
  if (!quiet) tellLine('assistant', content, done);
  patchParts(el.querySelector('.chat-text'), parts);
  hydrateIcons(el);
  syncCards(el);
}

// The model's reasoning, the way Claude shows it: a quiet "Thinking" row with a chevron above the reply, folded; a click opens all of it.
// The text is only written into the page while the row is open, so a long stream costs nothing while it is closed.
function thoughtBlock(before, lines) {
  const line = document.createElement('div');
  line.className = 'chat-line thought-line';
  line.innerHTML = '<details class="thought"><summary><span class="icon t-chev" data-icon="chevron-down" data-size="16" aria-hidden="true"></span><span class="t-label">Thinking</span></summary><div class="thought-body"></div></details>';
  const box = line.querySelector('details');
  box.addEventListener('toggle', () => { if (box.open) line.querySelector('.thought-body').textContent = line._text ?? ''; });
  before.before(line);
  hydrateIcons(line);
  lines?.push(line);
  return line;
}
function setThought(line, text, { secs = 0 } = {}) {
  line._text = text;
  if (line.querySelector('details').open) line.querySelector('.thought-body').textContent = text;
  const label = line.querySelector('.t-label');
  label.textContent = secs ? `Thought for ${secs}s` : 'Thinking';
  label.classList.toggle('is-working', !secs);
}
// Local mode: the reasoning of this reply, above its line.
function renderThought(el, reasoning, { startedAt, answered }) {
  if (!reasoning) return;
  const line = (el._thought ??= thoughtBlock(el, turn?.lines));
  setThought(line, reasoning, { secs: answered ? Math.max(1, Math.round((performance.now() - startedAt) / 1000)) : 0 });
}

// The message in flight, so that a voice message that only sounded finished can be taken back when
// the speaker carries on (voice.js, tryContinue): the reply is cancelled, the message and the
// half-made reply disappear, and the caller continues with the returned text. Null when there is
// nothing to take back or the message carried attachments (those were already consumed). The turn
// stays available after the reply has streamed in: voice.js only asks while nothing has been said
// aloud yet, and a new message replaces it.
let turn = null;
function interrupt() {
  const t = turn;
  if (!t || t.files || t.taken) return null;
  t.taken = true;
  t.controller.abort();
  t.speech?.abort();
  t.userLine.remove();
  t.lines.forEach((l) => l.remove()); // the reply lines and action lines of this turn
  history.length = t.base;            // the user message and everything the turn added
  turn = null;
  busy = false;
  setWorking(false);
  setThinking(false);
  return t.text;
}

// /stop ends a running turn (a long agent job) without waiting for it.
function stopTurn() {
  if (serverTurn && !abortChat()) toast('Not stopped: the server is not reachable. It may still be writing.');
  turn?.controller.abort();
  if (!serverTurn) cancelCommands().catch(() => {}); // a command of this app runs on after the reply is gone
  approval?.cancel();
}
// The button and /stop go by the same event as Ctrl+., so that speech stops with the reply (server-voice.js).
const stopAll = () => document.dispatchEvent(new CustomEvent('jarvis:stop'));
stopBtn?.addEventListener('click', stopAll);
// Ctrl+. or Esc (shortcuts.js). Esc is also the key that says no: while an approval waits, here or in the dialog, it leaves the run alone.
document.addEventListener('jarvis:stop', (e) => { 
  if (e.detail?.esc && approval && ['code', 'jarvis'].includes(currentPage())) { approval.cancel(); return; } // the floating request on the Code page: Esc is Deny, as in the server's dialog
  if (!e.detail?.esc || (working && !approval && !link.pending.length)) stopTurn();
});

// --- the JARVIS server path -------------------------------------------------
// The server streams the reply, runs tools on the active computer and asks for approval itself (server-ui.js shows the
// dialog). This function only draws what arrives. It never falls back to the local model or local tools: if the server is
// not reachable, nothing is sent and the message goes back into the box.
let serverTurn = null;
let uploading = false; // the message's pictures are on their way: the chat must not change under them
let notSent = null; // the line that says why the last message did not go out; one at a time
// The text of a message that did not go out goes back into the box, before anything typed since.
function giveBack(text) {
  input.value = [text, input.value].filter(Boolean).join('\n');
  input.dispatchEvent(new Event('input'));
}
const codingHere = () => link.agentTasks.some((t) => t.convId === getConvId() && !t.endedAt); // Claude Code is at work for the open chat
const sayNotSent = () => document.dispatchEvent(new CustomEvent('jarvis:not-sent')); // no server: the banner above the card says so (server-ui.js)
async function sendViaServer(text) {
  const context = link.health?.model?.contextLength; // the loaded model's: more context, more of each attached file
  const { content, files, images, putBack } = takeAsContent(text, context ? textBudget(context) : TEXT_BUDGET);
  const body = typeof content === 'string' ? content : textOf(content);
  const held = holdTurn(text, files.length);
  uploading = images.length > 0;
  const upload = uploading ? await uploadImages(images) : { ok: true, ids: [] };
  uploading = false;
  await launch(held, { text, body, files, ids: upload.ids, refused: upload.ok ? null : upload, putBack });
}
// The words are held before anything else is waited for, so that they cannot be lost on the way.
function holdTurn(text, files) {
  const code = currentPage() === 'code';
  const first = opening();
  return { code, first, id: holdMessage({ text, code, files, ...(first.private ? { private: true } : {}) }) };
}
async function launch({ id, code, first }, { text, body, files, ids, refused = null, putBack }) {
  const sent = refused ?? sendChat(body, { id, code, images: ids, speak: currentPage() === 'jarvis', project: session.project, opening: { ...first, ...(getSwitches().internet ? {} : { web: false }) } });
  notSent?.remove();
  notSent = null;
  if (!sent.ok) {
    dropMessage(id);
    putBack(); // the files stay attached, the text goes back into the box
    if (isOnline()) notSent = addLine('system', sent.reason, { meta: '' }); else sayNotSent();
    giveBack(text);
    busy = false;
    return;
  }
  await drawServerTurn(text, files, body, { id, putBack });
}
// Draws a turn the server has taken on, until it ends. live: it is under way already and renderHistory drew what is saved of it, so this goes
// on from there: { work, running }, its open task card and run row, and whether a step is running.
async function drawServerTurn(text, files, body, { id = null, putBack = null, live = null } = {}) {
  const target = (link.machines[link.target]?.label ?? link.target).toUpperCase();
  const before = output.lastChild; // everything after it belongs to this turn
  setWorking(true);
  if (!live) {
    renameDraft(getConvId());
    lastSent = text;
    noteUserUrls(text); // an address you typed may be fetched without asking (actions.js)
    document.dispatchEvent(new CustomEvent('jarvis:message-sent'));
    markUser(addLine('user', text, { files, meta: [clock(), target] }), id ? { id } : {}); // said aloud: it has no name
  }
  workspace.classList.add('has-output');
  const work = live?.work ?? turnWork();
  let pending = live?.work ? waitingLine(work) : pendingLine();
  let latest = '';
  let afterTool = !!live?.running;
  if (afterTool) pending.remove();
  let frame = 0;
  const paint = (final) => { if (latest) renderAssistant(pending, latest, { done: final }); };
  let thought = null; // { line, text, start }: this round's reasoning, closed (with its time) when the answer or a tool call starts; line: null when it is a row of the run
  const settleThought = () => {
    if (!thought) return;
    const secs = Math.max(1, Math.round((performance.now() - thought.start) / 1000));
    if (thought.line) setThought(thought.line, thought.text, { secs }); else work.thought(secs);
    thought = null;
  };
  const stamp = (line, stats = null) => {
    replyRow(line, latest, { regen: true, facts: [clock(), target], stats });
  };
  if (!live) output.scrollTop = output.scrollHeight;

  await new Promise((finish) => {
    let over = false;
    let lost = null; // the note that the connection is gone, under a reply that has words already
    let arrived = !id; // the server has said that the message is on disk
    const end = () => { if (over) return; over = true; cancelAnimationFrame(frame); settleThought(); work.end(); settleLogo(); off(); serverTurn = null; setThinking(false); busy = false; setWorking(false); document.dispatchEvent(new CustomEvent('jarvis:sessions-changed')); finish(); };
    // The message was refused or lost: nothing of this turn stays on screen, the words (chat.unsent below) and the files go back.
    serverTurn = { id, end, undo() { end(); while (output.lastChild && output.lastChild !== before) output.lastChild.remove(); if (!output.querySelector('.chat-line')) workspace.classList.remove('has-output'); settleLogo(); putBack?.(); } };
    // What was written before it broke stays, with the reason under it.
    const fail = (message, kind = 'error') => { lost?.remove(); if (latest && !afterTool) { cancelAnimationFrame(frame); frame = 0; pending.className = 'chat-line assistant'; paint(true); stamp(pending); if (kind === 'error') endNote(message); else addLine(kind, message, { meta: '' }); follow(following); end(); return; } pending.className = `chat-line ${kind}`; if (!pending.isConnected) pending = addLine(kind, '', { meta: '' }); /* it stopped while a step ran */ pending.querySelector('.thought')?.remove(); setText(pending, message); end(); };
    // Stop: the reply stays as far as it got, with a note under it.
    const stopped = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      settleThought();
      if (!afterTool && latest) { pending.className = 'chat-line assistant'; paint(true); stamp(pending); endNote('Stopped'); }
      else endNote('Stopped', !afterTool && pending.classList.contains('pending') ? pending : null);
      follow(following);
      end();
    };
    // as in local mode (paintStreaming): a long reply costs more to draw than a frame holds, so a paint waits four times its last cost
    let paintCost = 0;
    let lastPaint = 0;
    function drawStreaming() {
      frame = 0;
      if (over) return;
      if (performance.now() - lastPaint < paintCost * 4) { frame = requestAnimationFrame(drawStreaming); return; }
      const started = performance.now();
      const stick = nearBottom();
      paint(false);
      follow(stick);
      lastPaint = performance.now();
      paintCost = lastPaint - started;
    }
    const off = onLink((e) => {
      if (over) return;
      switch (e.type) {
        case 'chat.saved':
          if (e.id !== id) break;
          arrived = true;
          if (e.late && !link.running.has(getConvId()) && !codingHere()) { end(); redraw(); } // it got there before the connection went, and is over
          break;
        case 'chat.phase':
          if (afterTool) break;
          if (e.phase === 'writing' || e.phase === 'cut') settleThought();
          setStatus(pending, phaseText(e.phase, e));
          break;
        case 'chat.reasoning':
          if (!e.text) break;
          thought ??= { line: pending.hidden ? null : thoughtBlock(pending), text: '', start: performance.now() }; // the row says Thinking now, so the orb stands alone
          setStatus(pending, '');
          thought.text += e.text;
          if (thought.line) setThought(thought.line, thought.text); else work.think(thought.text);
          break;
        case 'chat.delta':
          if (!e.text) break; // an empty chunk is not a letter yet: the line stays "Thinking..."
          settleThought();
          setStatus(pending, '');
          if (afterTool) { pending = waitingLine(work); latest = ''; afterTool = false; }
          reveal(pending);
          pending.className = 'chat-line assistant';
          latest += e.text;
          pulse();
          feedMesh(e.text);
          if (!frame) frame = requestAnimationFrame(drawStreaming);
          break;
        case 'resume': // reconnected while the reply was being written: the server sends what it has so far
          if (!e.text) break;
          lost?.remove();
          lost = null;
          latest = e.text;
          pending.className = 'chat-line assistant';
          paint(false);
          break;
        case 'tool.call':
          settleThought();
          setStatus(pending, ''); // "Writing..." must not stay under the text already written
          if (latest) { cancelAnimationFrame(frame); frame = 0; paint(true); stamp(pending); latest = ''; }
          work.step(e.name, link.machines[e.target]?.label ?? e.target, 'running', e.args);
          if (pending.classList.contains('pending')) pending.remove(); // nothing was written in it
          follow(following);
          afterTool = true;
          break;
        case 'tool.result':
          work.finish(e.ok ? 'ok' : e.queued ? 'queued' : e.denied ? 'denied' : 'failed', { summary: e.summary, detail: e.detail, ms: e.ms, taskId: e.taskId });
          pending = waitingLine(work);
          latest = '';
          afterTool = false;
          break;
        case 'chat.done':
          cancelAnimationFrame(frame);
          if (e.text) { const { text: said, ended } = splitEnding(e.text); latest = said; pending.className = 'chat-line assistant'; paint(true); stamp(pending, e.stats); if (ended) endNote(ended); } else pending.remove();
          follow(following);
          end();
          readBack();
          break;
        case 'chat.error': if (e.reason === 'aborted') stopped(); else fail(e.reason); readBack(); break;
        case 'status':
          if (link.status !== 'online' && link.status !== 'connecting') {
            const note = 'Lost the connection to the JARVIS server. Reconnecting; the reply continues there.';
            if (!latest && !afterTool) setText(pending, note); else lost ??= addLine('system', note, { meta: '' });
          }
          break;
        case 'state': { // back online: the snapshot says whether the reply is still being written, finished, or is gone
          if (e.left || link.running.has(link.conversation.id)) break; // of a chat left meanwhile, or drawn anew from the snapshot (rejoin)
          const last = link.conversation.messages.at(-1);
          const asked = link.conversation.messages.findLast((m) => m.role === 'user')?.content; // missing after a very long turn: the snapshot holds the newest 30
          if (last?.role === 'assistant' && last.content && (live || asked === undefined || asked === body)) { end(); redraw(); }
          else if (!arrived) break; // whether it got there is being asked: chat.saved or chat.unsent follows
          else if (!codingHere()) fail('The server stopped before it answered (it may have restarted). Send the message again.');
          break;
        }
        case 'title': setMathText(document.getElementById('chat-title'), e.title); break;
        default: break;
      }
    });
  });
}

// A message that is not on the server and never will be: the words are given back, to its own chat, or to the new chat when it was to begin one.
onLink((e) => {
  if (e.type !== 'chat.unsent') return;
  const { id, convId, text, code, files } = e.message;
  const mine = serverTurn?.id === id;
  if (mine) serverTurn.undo();
  const here = convId === getConvId();
  const exists = e.known || (here && !!output.querySelector('.chat-line'));
  if (here && !exists) renameDraft(null);
  if (!exists && e.message.private) keepPrivate(code); // the new chat its words wait in is a private one too
  const onScreen = returnDraft(exists ? convId : null, text, { code });
  const lost = files && !mine ? ' Attach the files again.' : '';
  notSent?.remove();
  notSent = null;
  if (onScreen && here) { notSent = addLine('system', `${/^(Not sent|Your message)/.test(e.reason) ? '' : 'Not sent: '}${e.reason} Your words are back in the message field.${lost}`, { meta: '' }); follow(true); } else toast(`A message was not sent. It is back in the message field of ${exists ? 'its chat' : 'the new chat'}.${lost}`);
  if (here && link.running.has(convId)) askConversation(); // another device is being answered there: show it
});

// Said, not typed: the server is already answering it (server/voice/session.js).
onLink((e) => {
  if (e.type !== 'voice.turn' || e.convId !== getConvId() || busy) return; // busy: chat.done below reads it back from the server
  busy = true;
  following = true;
  drawServerTurn(e.text, [], e.text);
});

// The open chat is being answered and this window is not drawing it (it was opened, reloaded or reconnected meanwhile): draw it from the
// server's snapshot, which holds all that is saved, and go on from there.
function rejoin() {
  const at = following ? null : output.scrollTop;
  serverTurn?.end();
  history.splice(0, history.length, ...link.conversation.messages);
  busy = true;
  drawServerTurn('', [], '', { live: renderHistory({ live: true }) });
  if (at !== null) output.scrollTop = at;
}
// What the server has of the open chat, for the commands that work on it (/copy, /export, /context). The page shows the reply already, so
// nothing is drawn again.
function readBack() {
  const id = getConvId();
  loadSession(id).then((saved) => { if (!busy && saved.length && getConvId() === id) history.splice(0, history.length, ...saved); }).catch(() => {}); // the next reply tries again
}
// The open chat as it is on the server. cut: it got shorter, and may be empty now.
function redraw({ cut = false } = {}) {
  const id = getConvId();
  loadSession(id).then((saved) => {
    if ((busy && !cut) || serverTurn || (!saved.length && !cut) || getConvId() !== id) return;
    history.splice(0, history.length, ...saved);
    renderHistory();
  }).catch(() => {});
}

// Leaving a chat that is still being answered (a new chat, another chat, Code) does not stop it: with the server on, the reply keeps being
// written there, saved in that chat, and the chat list shows the chat as working. Returns false only when something here is busy and cannot let go.
function detachRunning() {
  if (!working) return !uploading;
  if (!serverTurn) return false;
  serverTurn.end();
  return true;
}

// A command the app gives itself (open a chat, new chat) does not go through the message field: what is typed there stays. One at a
// time: a second click waits for the first.
let appCommands = Promise.resolve();
export const runAppCommand = (text) => (appCommands = appCommands.then(async () => {
  if (busy && !serverTurn) toast('JARVIS is busy. Stop it first.'); else await send(text, { quiet: true });
}).catch((e) => toast(`Could not do that: ${e.message ?? e}`)));

export const sendText = (text) => send(text); // from outside the message field, which keeps what is typed there
// Sends what is in the message field, or `given` without touching the field. quiet: a command of the app, not shown as the user's message.
// again: a message of the history to send once more (/retry), as it was
async function send(given, { quiet = false, again = null } = {}) {
  const typed = given === undefined && !again;
  const text = again ? sentText(again) : (typed ? input.value : given).trim();
  const taken = () => { if (typed) { input.value = ''; input.dispatchEvent(new Event('input')); } }; // also shrinks the field back to one line
  if (busy && text.toLowerCase() === '/stop') {
    taken();
    stopAll();
    return;
  }
  const side = text.match(/^\/btw(?:\s+([\s\S]*))?$/i); // a side question works while JARVIS is busy
  if (side) {
    taken();
    btw((side[1] ?? '').trim());
    return;
  }
  if (busy && serverTurn && /^\/(clear|new|resume)(\s|$)/i.test(text)) detachRunning();
  if ((!text && !again) || busy) return;

  // /<skill> task sends the skill's instructions as the message; every other slash command runs locally.
  const named = !again && text.match(/^\/([\w-]+)\s*([\s\S]*)$/);
  const skill = named && !hasCommand(named[1]) ? findSkill(named[1]) : null;
  const skillText = skill && !serverMode() ? skillPrompt(skill, named[2].trim()) : null; // the server fills it in itself
  const command = !again && text.startsWith('/') && !skill;

  if (!command && serverMode() && !isOnline()) { // nothing goes out, nothing runs here instead, and the text stays where it is
    if (!typed) giveBack(text);
    sayNotSent();
    return;
  }
  const scan = !command && !again && readingScan();
  if (scan) { // it would go out without the file: it waits, and the text stays
    if (!typed) giveBack(text);
    addLine('system', `Still reading the scan in ${scan}. Send when it is done, or remove the file.`, { meta: '' });
    return;
  }
  busy = true;
  following = true; // a new message always brings the reader back to the bottom
  clearTimeout(swapTimer);
  taken();

  // Slash commands run locally and never reach the model.
  if (command) {
    try {
      const reply = await runCommand(text);
      if (!quiet) addLine('user', text, { meta: '' });
      if (reply && !(quiet && /^(Resumed|Conversation cleared)/.test(reply))) addLine('system', reply, { meta: '' });
      output.scrollTop = output.scrollHeight;
    } finally {
      busy = false;
    }
    return;
  }

  // With the JARVIS server on, the server owns the model, the tools, the approvals and the conversation.
  if (serverMode()) { await sendViaServer(text); return; }

  // A routine phrase typed on its own ("lock screen") runs at once, without the model; it still goes
  // through the action gate and the audit log. Local mode only: with the server on, its agent owns the computer.
  const routine = !skill && !again && matchRoutine(text, getRoutines());
  if (routine) {
    try {
      addLine('user', text, { meta: '' });
      const r = await runToolCall({ id: `typed-${Date.now()}`, name: 'run_routine', arguments: JSON.stringify({ name: routine.name }) }, { userAsked: true });
      addLine(r.ok ? 'system' : 'error', r.content, { meta: '' });
      output.scrollTop = output.scrollHeight;
    } finally {
      busy = false;
    }
    return;
  }

  // Images only work on a model with vision: Bonsai 2.5.
  const pictured = Array.isArray(again?.content) && again.content.some((p) => p.type === 'image_url');
  if ((pictured || (!again && hasImages())) && getMode() !== 'coding') selectMode('coding');
  // a message sent again brings its own files; what waits in the message field stays there
  const { content, files } = again ? { content: again.content, files: sentParts(again).files } : takeAsContent(skillText ?? text);
  renameDraft(session.id);
  lastSent = text;
  document.dispatchEvent(new CustomEvent('jarvis:message-sent'));

  setWorking(true);
  // what stands in the history in place of the typed words (a skill's task)
  const shown = again ? again.shown : skillText ? text : undefined;
  saveNow([...history, { role: 'user', content, ...(shown ? { shown } : {}) }]); // on disk before the model is asked anything
  // Stop works from here on, also while the chat is compacted. No voice take-back before the message is on screen (files: true).
  const controller = new AbortController();
  turn = { controller, files: true, taken: false };
  try { await maybeCompact(controller.signal); } catch (e) { console.warn('[jarvis] compaction failed:', e); } // between turns, so no index shifts mid-turn
  const base = history.length;
  history.push({ role: 'user', content });
  const userMsg = history[base];
  if (shown) userMsg.shown = shown;
  lastMsg = userMsg;
  let consistent = history.length; // the history up to here is complete, with no tool call left unanswered
  const userLine = addLine('user', text, { files });
  markUser(userLine, userMsg);
  workspace.classList.add('has-output');
  let pending = pendingLine();
  // The line says what is really happening: a model is loaded or unloaded only when LM Studio is
  // doing that (llm-client phase events); every other wait before the first token is the model
  // reading the prompt.
  const shortName = (key) => String(key ?? '').split('/').pop();
  const offPhase = onEvent((e) => {
    if (e.type !== 'phase' || !pending?.classList.contains('pending')) return;
    const words = e.phase === 'unloading' ? `Unloading ${shortName(e.model)}...` : phaseText(e.phase === 'loading' ? 'loading' : 'processing', e);
    if (pending.hidden) setStatus(pending, e.phase === 'loading' || e.phase === 'unloading' ? words : ''); else setText(pending, words);
  });
  output.scrollTop = output.scrollHeight;

  let latest = { content: '', reasoning: '' };
  let thinkStart = null;
  let thoughtInRun = false;
  let frame = 0;
  // The whole reply is redrawn on every paint, so a long reply gets expensive (about 10 ms at 5K
  // characters, 20 ms at 10K): drawing it every frame stalls the page. While it streams, a paint
  // waits until four times its own last cost has passed (so redrawing takes about a fifth of the
  // time at most); short replies still update every frame. The final paint is never delayed.
  let paintCost = 0;
  let lastPaint = 0;
  function paintStreaming() {
    frame = 0;
    if (mine.taken) return;
    if (performance.now() - lastPaint < paintCost * 4) { frame = requestAnimationFrame(paintStreaming); return; }
    const started = performance.now();
    const stick = nearBottom();
    paint(false);
    follow(stick);
    lastPaint = performance.now();
    paintCost = lastPaint - started;
  }
  const paint = (done) => {
    const answered = !!latest.content || done;
    if (latest.reasoning && pending.hidden) thoughtInRun = true; // between two steps the thought is a row of the run
    if (!thoughtInRun) renderThought(pending, latest.reasoning, { startedAt: thinkStart ?? performance.now(), answered });
    else { work.think(latest.reasoning); if (answered) work.thought(Math.max(1, Math.round((performance.now() - thinkStart) / 1000))); }
    if (latest.content) renderAssistant(pending, latest.content, { done });
  };
  const stamp = (stats, final = false) => {
    const s = stats?.completionTokens ? { completionTokens: stats.completionTokens, tokensPerSec: stats.tps ? stats.tps.toFixed(1) : null, ttftMs: stats.ttft == null ? null : stats.ttft * 1000 } : null;
    replyRow(pending, latest.content, { regen: final, facts: [clock()], stats: s, more: [stats?.promptTokens ? `${stats.promptTokens} prompt tokens` : '', getPreset().model] });
    return s; // saved with the message, so a reopened chat still has its speed
  };

  const speech = beginTurn(); // null unless the reply is to be spoken (voice.js)
  const mine = { controller, text, userLine, speech, base, lines: [pending], files: files.length > 0, taken: false };
  turn = mine;
  const work = turnWork({ lines: mine.lines });
  try {
    // Stable context goes in the system message; what changes per turn rides on the newest user message (llm-client.js
    // withReminder), so the prompt prefix stays identical and LM Studio reuses its cache. The effort note is the same one
    // the server adds (shared/effort.js); Medium adds nothing.
    controller.signal.throwIfAborted(); // Stop was pressed while the chat was compacted
    const context = [projectInstructionsContext(), projectContext(session.project), skillsContext()].filter(Boolean).join('\n\n');
    const turnContext = [await buildContext(text), speech ? '<voice-mode>This reply will be spoken aloud.</voice-mode>' : '', titleNote(), effortNote(getEffort())].filter(Boolean).join('\n\n');
    let spoken = ''; // text of the rounds already finished, so speech sees one growing text
    for (let round = 0; ; round++) {
      latest = { content: '', reasoning: '' };
      resetMeshFeed();
      thinkStart = null;
      thoughtInRun = false;
      if (round > 0 && shouldCompact(lastUsed, contextMax())) trimToolResults(history, 8); // long agent job: shorten old tool output
      const result = await chat(history, {
        context,
        reminder: [turnContext, workContext()].filter(Boolean).join('\n\n'), // the task list and plan mode can change between rounds
        signal: controller.signal,
        tools: round < MAX_TOOL_ROUNDS ? toolDefinitions() : null,
        onTool(tool) { if (!mine.taken) setStatus(pending, phaseText('writing', { tool })); },
        onDelta({ content: visible, reasoning, thinking }) {
          if (mine.taken) return;
          pending.className = 'chat-line assistant';
          setThinking(thinking);
          if (thinkStart === null) thinkStart = performance.now();
          if (thinking) speech?.thinking();
          if (!thinking) { pulse(); speech?.push(spoken + visible); }
          feedMeshTotal('content', visible ?? '');
          feedMeshTotal('reasoning', reasoning ?? '', 0.5); // thought text is writing too, a little quieter
          setStatus(pending, ''); // the thought row or the reply says the rest
          latest = { content: visible, reasoning };
          if (!frame) frame = requestAnimationFrame(paintStreaming);
        },
      });
      cancelAnimationFrame(frame);
      frame = 0;
      if (mine.taken) return;
      lastUsed = (result.stats.promptTokens ?? 0) + (result.stats.completionTokens ?? 0);
      const { reply } = result;
      // Past the round limit the model was given no tools; ignore any call it makes anyway.
      const toolCalls = round < MAX_TOOL_ROUNDS ? result.toolCalls : [];
      const stick = nearBottom();
      pending.className = 'chat-line assistant';
      latest.content = reply;
      paint(true);
      if (!reply) {
        if (!latest.reasoning && !toolCalls.length) setText(pending, result.toolCalls.length ? `(Stopped after ${MAX_TOOL_ROUNDS} rounds of actions. Send a message to carry on.)` : '(empty response)');
      }

      if (!toolCalls.length) {
        history.push({ role: 'assistant', content: reply || (result.toolCalls.length ? `(Stopped after ${MAX_TOOL_ROUNDS} rounds of actions.)` : '') });
        speech?.end(spoken + reply);
        history.at(-1).stats = stamp(result.stats, true);
        follow(stick);
        break;
      }

      // The model asked for actions: run each through the permission gate, record the round in the
      // history (the model must see its own calls and their results), then let it continue.
      history.push(assistantToolMessage(reply, toolCalls));
      if (reply) history.at(-1).stats = stamp(result.stats);
      if (reply) spoken += `${reply}\n\n`;
      for (const call of toolCalls) {
        controller.signal.throwIfAborted();
        const row = work.step(call.name, '', 'running', parseArgs(call.arguments));
        tellTool({ type: 'tool.call', name: call.name, args: parseArgs(call.arguments) });
        if (!reply) { pending.remove(); mine.lines = mine.lines.filter((l) => l !== pending); } // nothing was written in it
        follow(following);
        const r = await runToolCall(call);
        tellTool({ type: 'tool.result', name: call.name, ok: !!r.ok, denied: r.decision === 'deny' });
        if (mine.taken) return;
        history.push(toolResultMessage(call, r.content));
        if (r.display?.undo) turnEdits.set(userMsg, [...(turnEdits.get(userMsg) ?? []), r.display.undo]); // for rewind
        const card = r.display && actionCard(r.display, { onUndo: async (u) => { await undoEdit(u); u.undone = true; } });
        row?.set(r.ok ? 'ok' : r.decision === 'deny' ? 'denied' : 'failed', { card, detail: r.content, flag: r.display?.kind === 'diff' && r.ok ? card.querySelector('.tc-state').textContent : undefined });
        follow(following);
      }
      consistent = history.length;
      pending = waitingLine(work);
      mine.lines.push(pending);
      follow(stick);
    }
  } catch (e) {
    cancelAnimationFrame(frame);
    if (mine.taken) return; // taken back by interrupt(): it already cleaned up
    speech?.abort();
    approval?.cancel();
    const stopped = e?.name === 'AbortError';
    // Work already done in earlier rounds stays in the history, so the model knows about it; a turn
    // that never got an answer is dropped as before so the message can be sent again.
    if (stopped) {
      // what was written stays, on screen and in the history
      const partial = history.length === consistent ? latest.content : ''; // a round already in the history is not added again
      closeCalls();
      history.push({ role: 'assistant', content: partial ? `${partial}\n\n(Stopped by the user.)` : '(Stopped by the user.)' });
      if (latest.content || latest.reasoning) {
        pending.className = 'chat-line assistant';
        paint(true); // a thought says how long it took
      }
      if (latest.content) { stamp(null, true); endNote('Stopped'); } else endNote('Stopped', pending.isConnected ? pending : null);
    } else {
      const partial = history.length === consistent ? latest.content : '';
      closeCalls();
      history.push({ role: 'assistant', content: partial ? `${partial}\n\n(Cut off: ${e.message})` : `(No answer: ${e.message})` });
      if (latest.content) { pending.className = 'chat-line assistant'; paint(true); stamp(null, true); endNote(`Cut off: ${e.message}`); } // what was written stays
      else { pending.querySelector('.thought')?.remove(); endNote(`Could not reach the model: ${e.message}`, pending.isConnected ? pending : null); }
    }
  } finally {
    offPhase();
    if (pending.hidden) pending.remove();
    work.end();
    settleLogo();
    if (!mine.taken) { setThinking(false); busy = false; setWorking(false); saveSoon(); }
  }
}

// A turn that ended in the middle of its steps: a call that did not run gets a result that says so, as on the server (conversations.js
// finish). The model needs one for every call, and the chat opened again shows the step.
function closeCalls() {
  const at = history.findLastIndex((m) => m.tool_calls);
  for (const c of history[at]?.tool_calls ?? []) if (!history.slice(at).some((m) => m.tool_call_id === c.id)) history.push(toolResultMessage(c, 'Cancelled before it ran.'));
}

// --- context: keeping the conversation inside the model's window ---------
const DEFAULT_CTX = 32768; // used until LM Studio has told us the loaded context length
let lastUsed = 0;          // tokens the server counted for the last request (prompt + reply)
const contextMax = () => getModelHealth().ctxMax || DEFAULT_CTX;
const countToolResults = () => history.filter((m) => m.role === 'tool').length;

// Before a new message: shorten old tool output; if that is not enough, summarise the old part.
async function maybeCompact(signal) {
  const max = contextMax();
  if (!shouldCompact(Math.max(lastUsed, estimateTokens(history, 3000)), max)) return;
  trimToolResults(history, 8);
  lastUsed = 0; // the server's number no longer describes this history
  if (shouldCompact(estimateTokens(history, 3000), max)) await compactNow('', signal);
}

// Replaces everything but the last few messages by a summary the model writes. Returns '' (it writes its own line).
async function compactNow(focus, signal) {
  const cut = findCut(history, 6);
  if (cut < 2) { addLine('system', 'Nothing to compact yet: the conversation is still short.', { meta: '' }); return ''; }
  const note = addLine('system', 'Compacting the conversation...', { meta: '' });
  try {
    const { reply } = await chat(summaryRequest(history.slice(0, cut), focus), { tools: null, think: false, signal });
    if (!reply.trim()) throw new Error('the model wrote no summary');
    const removed = applySummary(history, cut, reply);
    for (const m of removed) {
      const l = userLines.get(m);
      if (l) { l.querySelector('.chat-edit')?.remove(); l.classList.add('summarised'); userLines.delete(m); }
      turnEdits.delete(m);
    }
    lastUsed = 0;
    setText(note, `Compacted: ${removed.length} messages became a summary. About ${estimateTokens(history).toLocaleString()} tokens now. Messages above this line can no longer be rewound to.`);
    saveSoon();
  } catch (e) {
    setText(note, e?.name === 'AbortError' ? 'Compacting stopped. The chat is as it was.' : `Compact failed: ${e.message ?? e}`);
  }
  return '';
}

// The server keeps the chat: the oldest part becomes notes in what the model gets, and stays on screen.
async function compactServer(focus) {
  if (!isOnline()) return unreachable();
  const note = addLine('system', 'Making notes of the older messages...', { meta: '' });
  try {
    const { removed } = await compactChat(getConvId(), focus);
    return removed ? `${removed} message${removed === 1 ? '' : 's'} became notes, which JARVIS reads in their place. They are all still here to read.` : 'Nothing to compact yet: the conversation is still short.';
  } catch (e) {
    return e.status === 404 ? 'Nothing to compact yet.' : `Compact failed: ${e.message ?? e}`;
  } finally { note.remove(); }
}

function contextReport() {
  const max = contextMax();
  const est = estimateTokens(history);
  const used = Math.max(lastUsed, est);
  const pct = Math.round((used / max) * 100);
  const bar = '#'.repeat(Math.min(20, Math.round(pct / 5))).padEnd(20, '.');
  return [
    `Context  [${bar}] ${pct}%  about ${used.toLocaleString()} of ${max.toLocaleString()} tokens`,
    `Messages ${history.length} (${countToolResults()} tool results), about ${est.toLocaleString()} tokens`,
    `Tasks    ${getTasks().length ? taskSummary() : 'none'}    Plan mode ${isPlanMode() ? 'on' : 'off'}`,
    `Auto-compact at ${Math.round(max * 0.75).toLocaleString()} tokens. /compact [focus] summarises now.`,
  ].join('\n');
}

// --- the row under a message: small icons, then the time, the computer and the speed, all on one line ---------------
const lineTexts = new WeakMap(); // message line -> its text (a reply: its Markdown), for Copy
const barOf = (line) => line.querySelector(':scope > .chat-meta') ?? line.appendChild(Object.assign(document.createElement('div'), { className: 'chat-meta' }));
function rowButton(cls, iconName, label, title = label) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: `row-btn ${cls}`, title, innerHTML: `<span class="icon" data-icon="${iconName}" data-size="16" aria-hidden="true"></span>` });
  b.setAttribute('aria-label', label);
  hydrateIcons(b);
  return b;
}
function copyButton(line, text, label) {
  if (!text) return;
  lineTexts.set(line, text);
  barOf(line).append(rowButton('chat-copy', 'copy', label));
}
// The quiet text of a row. With numbers behind it, it is a button: the tooltip and its name hold all of them, a click shows them in place.
function rowFacts(facts, stats = null, more = []) {
  const speed = stats?.tokensPerSec ? [`${stats.tokensPerSec} tok/s`] : [];
  const el = Object.assign(document.createElement(stats ? 'button' : 'span'), { className: 'chat-facts', textContent: [...facts, ...speed].join(' \u00b7 ') });
  if (!stats) return el;
  const rest = [statsLine({ ...stats, tokensPerSec: null }), ...more].filter(Boolean).join('  \u00b7  ');
  Object.assign(el, { type: 'button', title: [...speed, rest].join('  \u00b7  ') });
  el.setAttribute('aria-expanded', 'false');
  el.append(Object.assign(document.createElement('span'), { className: 'chat-stats', textContent: ` \u00b7 ${rest}` }));
  return el;
}
function replyRow(line, text, { regen = false, facts = [], stats = null, more = [] } = {}) {
  if (!line.querySelector('.chat-text').hasChildNodes()) { line.remove(); return; } // nothing of it can be shown (half a tag, only spaces): no row under nothing
  if (stats && !Number.isFinite(stats.completionTokens)) stats = null; // an old chat with half the numbers
  if (stats?.tokensPerSec) Object.assign(line.dataset, { tokens: stats.completionTokens, tps: stats.tokensPerSec }); // panel-llm.js averages the open chat from these
  copyButton(line, text, 'Copy reply');
  if (regen) {
    output.querySelectorAll('.chat-regen').forEach((b) => b.remove()); // only the newest reply can be asked again
    barOf(line).append(rowButton('chat-regen', 'refresh', 'Retry', 'Ask the last message again (same model; pick another in the model menu first to compare)'));
  }
  if (facts.length) barOf(line).append(rowFacts(facts, stats, more));
}
// Copy says so on the button itself: a tick (or a cross) for 1.2 s.
function showCopied(btn, ok) {
  btn.dataset.label ??= btn.getAttribute('aria-label') ?? btn.textContent.trim();
  setIcon(btn.querySelector('[data-icon]'), ok ? 'check' : 'close');
  btn.setAttribute('aria-label', ok ? 'Copied' : 'Could not copy');
  clearTimeout(btn._back);
  btn._back = setTimeout(() => { setIcon(btn.querySelector('[data-icon]'), 'copy'); btn.setAttribute('aria-label', btn.dataset.label); }, 1200);
}

function retryLast() {
  if (serverMode()) { if (working) return 'JARVIS is busy. Use /stop first.'; setTimeout(() => sayBack(lastMessage, { resend: true }), 0); return ''; } // after this command has ended
  if (working) return 'JARVIS is busy. Use /stop first.';
  if (!lastSent) return 'Nothing to retry yet.';
  const at = history.findLastIndex((m) => m.role === 'user' && !m.summary);
  let again = history[at];
  // the old question and everything it led to, so the model sees it once. A turn that never got an answer is not in the history: then
  // the newest one there is another question, and it stays.
  if (again && sentText(again) === lastSent) history.length = at;
  else again = lastMsg && sentText(lastMsg) === lastSent ? lastMsg : { role: 'user', content: lastSent };
  setTimeout(() => send(undefined, { again }), 0); // after this command has ended
  return 'Asking again.';
}

// --- rewind and edit from here -------------------------------------------
// Every user line remembers its history message. EDIT puts the conversation back to just before
// that message and the message back in the field; the files the agent changed since then are put
// back too (Shift+click leaves them). A file you changed yourself afterwards is not overwritten.
const sentText = (m) => m.shown ?? splitAttached(messageText(m.content)).text;
const turnEdits = new Map(); // user message -> the undo records of the edits made in its turn
const userLines = new Map(); // user message -> its line in the transcript
const lineMsgs = new WeakMap(); // line -> message

function markUser(line, msg) {
  userLines.set(msg, line);
  lineMsgs.set(line, msg);
  line.dataset.msg = '1'; // a message of the chat, unlike a typed command
  line.dataset.at = msg.id ?? msg.ts ?? '';
  addEdit(line);
}
const EDIT_SAYS = () => (serverMode() ? 'Go back to here and edit this message. What JARVIS or a coding task changed on the computer stays as it is.' : 'Rewind to here and edit this message. The files JARVIS changed since are put back; Shift+click leaves them.');
const addEdit = (line) => barOf(line).append(rowButton('chat-edit', 'edit', 'Edit message', EDIT_SAYS()));
// The server was turned on or off in Settings with a chat on screen.
onLink((e) => {
  if (e.type !== 'settings') return;
  output.querySelectorAll('.chat-edit, .chat-regen').forEach((b) => b.remove());
  userLines.forEach((line) => addEdit(line));
});

// --- going back, with the server: it cuts the chat before a message and gives its words and pictures back (Retry, Edit, /rewind) ------
let cutting = false;
let ownCut = null; // the chat this window just cut: the server's news of it is not for this window
const unreachable = () => 'The JARVIS server is not reachable. Nothing was changed.';
const usersOf = (saved) => saved.filter((m) => m.role === 'user');
// The message of a line, as the server has it now. A line without a name (said aloud) is found by counting from the end.
function messageOf(saved, line) {
  const users = usersOf(saved);
  const lines = [...output.querySelectorAll('.chat-line.user[data-msg]')];
  const msg = line.dataset.at ? users.find((m) => (m.id ?? m.ts) === line.dataset.at) : users.at(lines.indexOf(line) - lines.length);
  return msg && sentText(msg) === (lineTexts.get(line) ?? '') ? msg : null;
}
// resend: Retry, the same words and pictures go out again. Otherwise Edit: they go into the message field and nothing is sent.
// Returns what to say, '' when there is nothing to say.
async function goBack(pick, { resend = false } = {}) {
  if (working || cutting) return 'JARVIS is busy. Use /stop first.';
  if (!isOnline()) return unreachable();
  const id = getConvId();
  cutting = busy = true;
  let held = null;
  try {
    const saved = await loadSession(id);
    const msg = pick(saved);
    if (!msg) { redraw(); return resend && !usersOf(saved).length ? 'Nothing to retry yet.' : 'That message is not in this chat any more.'; }
    const at = msg.id ?? msg.ts;
    // the pictures first: once the chat is cut they are needed, and if they cannot be fetched nothing is changed
    const pictures = await Promise.all((msg.images ?? []).map((name) => chatImage(id, name)));
    let cut;
    ownCut = id;
    try { cut = await cutChat(id, at); } catch (e) {
      ownCut = null;
      if (e.status) throw e; // refused: nothing changed
      // no answer at all: it may have been cut. Unless the message can be seen to be there, its words are kept here.
      if (await loadSession(id).then((now) => now.some((m) => (m.id ?? m.ts) === at), () => false)) throw e;
      returnDraft(id, sentText(msg));
      return 'The server did not answer, so it is not known whether the chat was cut. The message is in the message field.';
    }
    const here = getConvId() === id;
    const content = [{ type: 'text', text: cut.text }, ...pictures.map((url) => ({ type: 'image_url', image_url: { url } }))];
    const { text, files } = splitAttached(cut.text);
    if (here) {
      history.splice(0, history.length, ...saved.slice(0, saved.indexOf(msg)));
      turn = null;
      lastSent = '';
      renderHistory();
    }
    if (!resend || !here) { // Edit, or another chat was opened meanwhile: nothing is sent
      returnDraft(id, text);
      if (here) { putBackSent(content); input.focus(); return ''; }
      return pictures.length || files.length ? 'The message is in the field of its chat. Attach the files again.' : '';
    }
    held = holdTurn(text, pictures.length + files.length);
    const putBack = () => putBackSent([{ type: 'text', text: files.length ? cut.text : '' }, ...content.slice(1)]);
    launch(held, { text, body: cut.text, files: sentParts(msg).files, ids: cut.images, putBack }).catch((e) => toast(`Could not send that again: ${e.message ?? e}`));
    return '';
  } catch (e) {
    return `${resend ? 'Could not retry' : 'Could not go back'}: ${e.message ?? e}`;
  } finally {
    cutting = false;
    if (!held) busy = false; // the turn that goes out now holds it
  }
}
const sayBack = async (pick, how) => { const why = await goBack(pick, how); if (why) { addLine('system', why, { meta: '' }); follow(true); } };
const lastMessage = (saved) => usersOf(saved).at(-1);
// Another window cut the chat on this screen: it is read again.
onLink((e) => {
  if (e.type === 'status' && link.status !== 'online') ownCut = null;
  if (e.type !== 'chat.cut' || !serverMode()) return;
  if (ownCut === e.convId) { ownCut = null; return; }
  if (e.convId === getConvId() && !working && !cutting) redraw({ cut: true });
});

async function rewindTo(msg, { code = true } = {}) {
  if (working) return 'JARVIS is busy. Use /stop first.';
  const at = history.indexOf(msg);
  if (at < 0) return 'That message was summarised by /compact, so it cannot be rewound to.';
  let restored = 0;
  const failed = [];
  if (code) {
    const undos = history.slice(at).filter((m) => m.role === 'user').flatMap((m) => turnEdits.get(m) ?? []).filter((u) => !u.undone).reverse();
    for (const u of undos) {
      try { await undoEdit(u); u.undone = true; restored++; } catch (e) { failed.push(`${u.path} (${e?.message ?? e})`); }
    }
  }
  const text = sentText(msg);
  putBackSent(msg.content); // what was attached to it waits with the text again
  history.slice(at).forEach((m) => { turnEdits.delete(m); userLines.delete(m); });
  history.length = at;
  const line = [...output.children].find((l) => lineMsgs.get(l) === msg);
  if (line) { while (line.nextSibling) line.nextSibling.remove(); line.remove(); }
  turn = null;
  lastSent = '';
  lastUsed = 0;
  if (!history.length) workspace.classList.remove('has-output');
  input.value = text;
  input.dispatchEvent(new Event('input'));
  input.focus();
  saveSoon();
  const parts = [`Rewound to before that message. Edit it and send it again.`];
  if (restored) parts.push(`${restored} file change${restored === 1 ? '' : 's'} put back.`);
  if (failed.length) parts.push(`Not put back: ${failed.join('; ')}.`);
  addLine('system', parts.join(' '), { meta: '' });
  return '';
}

// /rewind lists your messages; /rewind <n> [chat] rewinds to message n.
async function rewindCommand(args) {
  if (serverMode() && !isOnline()) return unreachable();
  const users = (serverMode() ? await loadSession(getConvId()).catch((e) => { if (/404/.test(e.message)) return []; throw e; }) : history).filter((m) => m.role === 'user' && !m.summary);
  const [n, flag] = args.trim().split(/\s+/);
  if (!n) {
    if (!users.length) return 'Nothing to rewind to yet.';
    const help = serverMode() ? '/rewind <n> goes back to just before that message and puts it in the message field. The Edit button under a message does the same.' : '/rewind <n> goes back to just before that message (add "chat" to leave the files alone). The Edit button under a message does the same.';
    return `${users.map((m, i) => `${i + 1}  ${sentText(m).split('\n')[0].slice(0, 80)}`).join('\n')}\n${help}`;
  }
  const msg = users[Number(n) - 1];
  if (!msg) return `No message ${n}. Type /rewind to list them.`;
  if (!serverMode()) return rewindTo(msg, { code: flag !== 'chat' });
  const at = msg.id ?? msg.ts;
  setTimeout(() => sayBack((saved) => usersOf(saved).find((m) => (m.id ?? m.ts) === at)), 0); // after this command has ended
  return '';
}

// --- saved sessions ------------------------------------------------------
let session = { id: newSessionId(), name: '', created: Date.now() };
let saveTimer = 0;
let saving = Promise.resolve(); // one save after the other, so an older one never lands last
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
function saveNow(messages = history) {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (serverMode() || !messages.length) return; // the server saves its chats itself
  session.name ||= sessionTitle(messages);
  session.mode ||= currentPage() === 'code' ? 'code' : 'chat';
  const meta = { ...session, updated: Date.now(), messages: messages.length };
  const copy = slimHistory(messages); // as it is now: the chat may be left before it is written
  saving = saving.then(() => saveSession(meta, copy)).then(changed, (e) => { if (window.__TAURI_INTERNALS__) toast(`This chat could not be saved: ${e.message ?? e}`); }); // a plain browser cannot save
}
const flushSave = () => { if (saveTimer) saveNow(); }; // before the open chat is left
// which chat an artifact belongs to, and which may be shown from outside it (artifacts.js)
setArtifactContext({ chat: () => (serverMode() ? getConvId() : session.id), locked: () => chatLock.status !== 'open', isPrivate: isPrivateChat });
const announceName = (animate) => document.dispatchEvent(new CustomEvent('jarvis:session-name', { detail: { id: session.id, name: session.name, animate } }));
const startSession = (keep = {}) => { session = { id: newSessionId(), name: '', created: Date.now(), ...keep }; openDraft(null); announceName(false); };

// The model names the chat itself (the rules are shared/chat-name.js). With the server it does that on its own
// (server/core/chat-names.js) and announces the name. In local mode it is asked (in the turn's context) to start its reply with a
// <jarvis-title> tag once there is a subject and again after the 3rd, 8th and every 10th message; llm-client.js cuts the tag out.
const userCount = () => history.filter((m) => m.role === 'user' && !m.summary).length;
function titleNote() {
  if (session.manual) return '';
  const users = userCount(); // this turn's message is already in the history
  if (!session.named) return history.filter((m) => m.role === 'user').every((m) => isSmallTalk(messageText(m.content))) ? '' : `<chat-title>This chat has no name yet. Start your reply with <jarvis-title>a name</jarvis-title> on its own, before any other text. ${NAME_RULES}</chat-title>`;
  if (!nameDue(session.namedAt ?? 0, users)) return '';
  session.namedAt = users; // asked once, whether it changes the name or not
  return `<chat-title>The chat is named "${session.name.replaceAll('"', "'")}". Judge whether that still fits what the conversation is about now. Only if it no longer fits, start your reply with <jarvis-title>a new name</jarvis-title> before any other text; otherwise write no tag at all. ${NAME_RULES}</chat-title>`;
}
const NAME_RULES = 'A name is 2 to 5 words in the language of the chat, saying what it is about, not what was said, in sentence case with no quotes, full stop or emoji; for mail or a private page only the plain subject. The app removes the tag and the user never sees it. Do not mention it.';
onEvent((e) => {
  const name = e.type === 'title' && !session.manual ? cleanName(e.title) : '';
  if (!name) return;
  session.named = true;
  session.namedAt = userCount();
  if (name !== session.name) { session.name = name; announceName(true); }
  saveSoon();
});
// the server named the open chat (the title of a first message, sent while the reply is drawn, carries no `named`)
onLink((e) => {
  if (e.type !== 'title' || !e.named || !serverMode()) return;
  session.name = e.title;
  announceName(true);
});
const ago = (ms) => { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };
let lastListing = [];
chatLock.onChange(() => { lastListing = []; });

async function sessionsCommand() {
  lastListing = (await listSessions()).filter((s) => s.id !== session.id || history.length);
  if (!lastListing.length) return 'No saved sessions yet. Conversations are saved after every reply.';
  return `${lastListing.map((s, i) => `${i + 1}  ${s.name}  (${s.messages} messages, ${ago(s.updated)})${s.id === session.id ? '  <- this one' : ''}`).join('\n')}\n/resume <n or part of the name> opens one.`;
}

// When and where a saved message was written; local chats do not keep it.
const when = (m) => (Date.parse(m.ts) ? [clock(m.ts), ...(m.target ? [(link.machines[m.target]?.label ?? m.target).toUpperCase()] : [])] : []);
// How a step ended, from the result local mode saved for the model (action-runner.js). The server sends the state itself.
const localState = (content) => (/^(Refused|The user did not approve)/.test(content) ? 'denied' : /^(Failed:|Bad arguments:|Unknown action )/.test(content) ? 'failed' : /^Cancelled before/.test(content) ? 'stopped' : 'ok');
// Redraws a saved conversation from its history (replies as text, actions as short lines).
// live: the last turn is still going on. Its task card and run row stay open and are returned: { work, running } (drawServerTurn).
function renderHistory(opts) { redrawing = true; try { return drawHistory(opts); } finally { redrawing = false; } }
function drawHistory({ live = false } = {}) {
  output.replaceChildren();
  userLines.clear();
  let work = null; // the task card and the run rows of the turn being drawn
  let running = false;
  const now = live ? history.findLastIndex((m) => m.role === 'user') : Infinity;
  const answered = new Set(history.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
  const rowOf = new Map(); // tool_call_id -> its row
  for (const [i, m] of history.entries()) {
    if (m.summary) { if (m.role === 'user') addLine('system', 'Earlier conversation summarised', { meta: '' }); continue; }
    if (m.role === 'user') {
      work?.end();
      work = null;
      const { text, files } = sentParts(m);
      if (text.trim() || files.length) markUser(addLine('user', text, { files, meta: when(m) }), m);
    }
    else if (m.role === 'assistant') {
      const { text, ended } = splitEnding(messageText(m.content));
      if (text) { const line = addLine('assistant', '', { meta: '' }); renderAssistant(line, text, { done: true, quiet: true }); replyRow(line, text, { regen: serverMode(), facts: when(m), stats: m.stats ?? null }); }
      if (m.tool_calls) {
        work ??= turnWork({ still: i < now });
        for (const c of m.tool_calls) {
          const on = i > now && !answered.has(c.id);
          if (on && running) break; // the calls after the one that runs now have not begun
          running ||= on;
          rowOf.set(c.id, work.step(c.function.name, link.machines[m.target]?.label ?? m.target, on ? 'running' : 'stopped', parseArgs(c.function.arguments)));
        }
      }
      if (ended) { work?.end(); work = null; endNote(ended); }
    } else if (m.role === 'tool') rowOf.get(m.tool_call_id)?.set(m.result?.state ?? localState(messageText(m.content)), m.result ?? { detail: messageText(m.content) });
    if (m.ended) { work?.end(); work = null; endNote(m.ended); }
  }
  if (!live) { work?.end(); settleLogo(); } // live: the logo is in the run row, or goes to the line that waits (drawServerTurn)
  workspace.classList.toggle('has-output', history.length > 0);
  output.scrollTop = output.scrollHeight;
  return { work, running };
}

async function resumeCommand(arg) {
  if (!detachRunning()) return 'JARVIS is busy. Use /stop first.';
  const q = arg.trim();
  if (!q) return sessionsCommand();
  if (!lastListing.length || !/^\d+$/.test(q)) lastListing = await listSessions(); // anew: a chat made since the last time must be found
  const pick = /^\d+$/.test(q) ? lastListing[Number(q) - 1]
    : lastListing.find((s) => s.id === q) ?? lastListing.find((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  if (!pick) return `No saved session matches "${q}". Type /sessions.`;
  flushSave();
  await saving;
  const from = getConvId();
  if (serverMode()) setConvId(pick.id); // first, so that a reply that ends while the chat is being read is not missed
  let saved;
  try { saved = await loadSession(pick.id); } catch (e) { if (serverMode()) { setConvId(from); if (isOnline()) askConversation(); } throw e; }
  openDraft(pick.id);
  history.length = 0;
  history.push(...saved);
  turnEdits.clear();
  const { updated, messages, ...meta } = pick;
  session = { ...meta, created: pick.created ?? Date.now() };
  announceName(false);
  lastSent = '';
  lastUsed = 0;
  turn = null;
  renderHistory();
  if (serverMode() && link.running.has(pick.id)) askConversation(); // the reply is still being written: go on with it (rejoin)
  return `Resumed "${pick.name}" (${history.length} messages). File changes from before cannot be rewound, but the conversation can.`;
}

// A note the model saved for later chats shows in every window at once, whole, with Undo (a note planted by a page or a mail is seen
// before it matters). The server announces removals, so the row follows a removal made anywhere.
const memos = new Map(); // note id -> row
onLink((e) => {
  if (e.type === 'memory.added' && typeof e.id === 'string' && !memos.has(e.id)) {
    const row = document.createElement('div');
    row.className = 'chat-memo';
    row.setAttribute('role', 'status');
    const text = document.createElement('span');
    text.textContent = `Saved for later chats: ${e.text ?? ''}`;
    const undo = document.createElement('button');
    undo.type = 'button';
    undo.className = 'av-btn';
    undo.textContent = 'Undo';
    undo.addEventListener('click', () => { undo.disabled = true; runAction('forget', { note: e.id }); });
    row.append(text, undo);
    output.appendChild(row);
    memos.set(e.id, row);
  } else if (e.type === 'memory.removed' && memos.has(e.id)) {
    const row = memos.get(e.id);
    row.firstChild.textContent = 'Note removed.';
    row.querySelector('button')?.remove();
    memos.delete(e.id);
  }
});

// With the server on, a reload (or another device) shows the chat this window was in, and the list of chats appears once connected.
onLink((e) => {
  if (!serverMode()) return;
  if (e.type === 'status' && link.status === 'online') document.dispatchEvent(new CustomEvent('jarvis:sessions-changed'));
  if (e.type === 'state' && e.left) return; // the snapshot of a chat left meanwhile
  if (e.type === 'state' && link.conversation.id === getConvId() && link.running.has(link.conversation.id) && link.conversation.messages.length && !(busy && !serverTurn)) {
    if (!history.length && !serverTurn) { openDraft(link.conversation.id); session.name = link.conversation.title || session.name; announceName(false); }
    rejoin();
    return;
  }
  const untouched = e.type === 'state' && !working && !history.length && !output.querySelector('.chat-line');
  if (untouched && !link.conversation.messages.length && !link.conversation.streaming) renameDraft(null); // nothing was sent in it yet
  else if (untouched) {
    const { id, title, messages } = link.conversation;
    openDraft(id);
    loadSession(id).catch(() => messages).then((saved) => { // all of it; the snapshot holds the newest messages only
      if (working || history.length || getConvId() !== id) return;
      history.push(...(saved.length ? saved : messages));
      session.name = title || session.name;
      renderHistory();
      announceName(false);
    });
  }
  // A reply ended in the open chat, but this window was not waiting for it (another device asked): the server has saved it, so read it back.
  if (['chat.done', 'chat.error'].includes(e.type) && !serverTurn && !working) redraw();
});

async function exportCommand() {
  if (!history.length) return 'Nothing to export yet.';
  const name = session.name || sessionTitle(history);
  const md = toMarkdown(name, history);
  try {
    return `Saved to ${await exportSession(session.id, md)}`;
  } catch {
    return (await copyText(md)) ? 'Export copied to the clipboard (saving a file needs the desktop app).' : 'Could not export.';
  }
}

// --- /btw: a side question that sees the conversation but is not part of it -------
function btw(question) {
  if (serverMode() && !isOnline()) { addLine('system', 'The JARVIS server is not reachable, so the question was not asked.', { meta: '' }); giveBack(`/btw ${question}`); return; }
  if (!question) { addLine('system', 'Usage: /btw <question>. It sees this conversation, answers briefly, and is not added to it.', { meta: '' }); return; }
  const line = addLine('system', '', { meta: '' });
  line.classList.add('btw');
  const head = document.createElement('div');
  head.className = 'btw-q';
  head.textContent = `By the way: ${question}`;
  const body = document.createElement('div');
  body.className = 'btw-a';
  body.textContent = working ? 'Thinking (JARVIS is busy with your task, so this may be slow)...' : 'Thinking...';
  body.classList.add('is-working');
  const answered = (text) => { body.classList.remove('is-working'); body.textContent = text; };
  const close = rowButton('btw-x', 'close', 'Dismiss this answer');
  const gone = new AbortController();
  close.addEventListener('click', () => { gone.abort(); line.remove(); });
  line.replaceChildren(head, body, close);
  follow(following);
  if (serverMode()) { // the server has the chat: no tools, and nothing of it is kept there
    askAside(getConvId(), question, gone.signal)
      .then(({ text }) => answered(text || '(no answer)'))
      .catch((e) => answered(e.status === 404 ? 'Nothing has been said in this chat yet, so there is nothing to ask about.' : `Could not answer: ${e.message ?? e}`));
    return;
  }
  // Only the spoken text of the conversation: no tool traffic, so a turn in progress cannot leave a dangling call.
  const talk = history.filter((m) => (m.role === 'user' || m.role === 'assistant') && !m.tool_calls && messageText(m.content)).slice(-24);
  const messages = [...talk, { role: 'user', content: `(A side question. Answer briefly from the conversation so far. Do not use tools. It is not part of the conversation.)\n${question}` }];
  chat(messages, { tools: null, think: false, onDelta: ({ content }) => { if (content) answered(content); } })
    .then(({ reply }) => { answered(reply || '(no answer)'); })
    .catch((e) => { answered(`Could not answer: ${e.message ?? e}`); });
}

// A copy of a chat, made by the server and opened here.
async function openCopy(id, title) {
  const copy = await copyChat(id, title);
  await resumeCommand(copy.id);
  setPage(session.mode === 'code' ? 'code' : 'chat');
  changed();
  return copy;
}

// --- actions on saved chats, asked for by the sidebar and the Projects page --------------------------
const toast = (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } }));
const changed = () => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed'));
async function patchChat(id, patch) {
  if (id === session.id) {
    Object.assign(session, patch);
    if (patch.name !== undefined) announceName(true);
    if (history.length) saveSoon();
    if (serverMode()) await patchSession(id, patch); // the server keeps the chat; its name, pin and folder are saved there
  } else await patchSession(id, patch);
}
async function deleteChat(id) {
  if (id === session.id) await runCommand('/clear');
  await saving; // a save on its way must not bring it back
  await deleteSession(id);
  forgetDraft(id);
}
// Several chats at once (the sidebar's selection): the list is told once, at the end, and the ids that failed go back.
async function manyChats({ op, ids, patch, done }) {
  const failed = [];
  let busy = false;
  const open = session.id;
  const order = op === 'delete' ? [...ids].sort((a, b) => (a === open) - (b === open)) : ids; // the open one is deleted last: leaving it repaints the list
  for (const id of order) {
    try {
      if (op !== 'delete') await patchChat(id, patch);
      else if (working && id === session.id) { busy = true; failed.push(id); } else await deleteChat(id);
    } catch { failed.push(id); }
  }
  changed();
  if (failed.length) toast(`Could not ${op === 'delete' ? 'delete' : 'change'} ${failed.length} of ${ids.length} chats.${busy ? ' JARVIS is busy. Stop it first.' : ''}`);
  done?.(failed);
}
document.addEventListener('jarvis:session-op', async (e) => {
  if (e.detail.ids) { await manyChats(e.detail); return; }
  const { op, id = session.id, ...rest } = e.detail;
  const mine = id === session.id;
  try {
    if (op === 'patch') {
      await patchChat(id, rest.patch);
      changed();
    } else if (op === 'delete') {
      if (working && mine) { toast('JARVIS is busy. Stop it first.'); return; }
      await deleteChat(id);
      changed();
    } else if (op === 'duplicate') {
      if (serverMode()) {
        const meta = (await listSessions()).find((s) => s.id === id);
        await openCopy(id, `${meta?.name ?? 'Chat'} (copy)`);
        toast('Chat duplicated');
        return;
      }
      if (mine && history.length) await saveSession({ ...session, updated: Date.now(), messages: history.length }, history);
      await copySession(id);
      changed();
      toast('Chat duplicated');
    } else if (op === 'export') {
      if (mine) { toast(await exportCommand()); return; }
      const meta = (await listSessions()).find((s) => s.id === id);
      toast(`Saved to ${await exportSession(id, toMarkdown(meta?.name ?? 'Chat', await loadSession(id)))}`);
    } else if (op === 'new') {
      if (!detachRunning()) { toast('JARVIS is busy. Stop it first.'); return; }
      await runCommand('/clear');
      session.project = rest.project;
      if (rest.mode) session.mode = rest.mode;
    }
  } catch (err) { toast(`Could not do that: ${err.message ?? err}`); }
});

// --- transcript clicks: artifact cards, code copy, inert links ----------
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

output.addEventListener('click', async (e) => {
  const copyReply = e.target.closest('.chat-copy');
  if (copyReply) { showCopied(copyReply, await copyText(lineTexts.get(copyReply.closest('.chat-line')) ?? '')); return; }
  const facts = e.target.closest('button.chat-facts');
  if (facts) { facts.setAttribute('aria-expanded', String(facts.getAttribute('aria-expanded') !== 'true')); return; }
  if (e.target.closest('.chat-regen')) {
    if (serverMode()) { sayBack(lastMessage, { resend: true }); return; }
    const why = retryLast(); if (why !== 'Asking again.') addLine('system', why, { meta: '' });
    return;
  }
  const edit = e.target.closest('.chat-edit');
  if (edit) {
    if (serverMode()) { const line = edit.closest('.chat-line'); sayBack((saved) => messageOf(saved, line)); return; }
    const msg = lineMsgs.get(edit.closest('.chat-line'));
    if (msg) rewindTo(msg, { code: !e.shiftKey });
    return;
  }
  const card = e.target.closest('.artifact-card');
  if (card && !card.disabled) { openArtifact(card.dataset.artifact); return; }

  const copy = e.target.closest('.copy-btn');
  if (copy) {
    const code = copy.closest('.code-box')?.querySelector('code');
    showCopied(copy, !!code && await copyText(code.innerText));
    return;
  }

  if (e.target.closest('a')) e.preventDefault(); // links must not navigate the app window away
});

// Fade the top edge only while text is scrolled beneath it, so the first message is never dimmed.
output.addEventListener('scroll', () => output.classList.toggle('fade-top', output.scrollTop > 4));

modeButtons.forEach((b) => b.addEventListener('click', () => {
  selectMode(b.dataset.preset);
}));
// Enter sends; Shift+Enter starts a new line (the field is a textarea that grows, input-grow.js).
input.addEventListener('keydown', (e) => {
  if (handleCommandKey(e)) return; // the "/" menu takes arrows, Tab, Esc and Enter while it is open
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
});
bindChat({
  input,
  submit: (text) => send(text),
  interrupt,
  notify: (text) => { addLine('system', text, { meta: '' }); follow(following); },
});
registerActionHost({
  selectMode: (name) => { selectMode(name); },
  // The approval card: shown in the transcript, answered with a click. Resolves once | always | deny.
  approve: (request) => {
    const card = approvalCard(request);
    approval = card;
    output.appendChild(card.el);
    document.dispatchEvent(new CustomEvent('jarvis:approval', { detail: { el: card.el } })); // the CLI page shows it as a floating panel too
    turn?.lines.push(card.el);
    follow(following); // a reader who scrolled up is left where they are
    return card.answer.finally(() => { if (approval === card) approval = null; });
  },
  // The plan card (plan mode): approve or reject. Resolves 'approve' | 'reject'.
  askPlan: (plan) => {
    const card = planCard(plan);
    approval = card;
    output.appendChild(card.el);
    document.dispatchEvent(new CustomEvent('jarvis:approval', { detail: { el: card.el } }));
    turn?.lines.push(card.el);
    follow(following);
    return card.answer.finally(() => { if (approval === card) approval = null; });
  },
});
// What the slash commands may do to the conversation (commands.js).
const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((p) => p.type === 'text').map((p) => p.text).join('\n') : '');
registerCommandHost({
  count: () => history.length,
  selectMode: (name) => {
    selectMode(name);
  },
  clear: () => {
    if (!detachRunning()) return 'JARVIS is busy. Use /stop first.';
    flushSave();
    document.dispatchEvent(new CustomEvent('jarvis:cleared'));
    history.length = 0;
    turn = null;
    lastSent = '';
    lastUsed = 0;
    turnEdits.clear();
    userLines.clear();
    startSession(); // the cleared conversation stays saved under its old id
    setTasks([]);
    setPlanMode(false);
    output.replaceChildren();
    workspace.classList.remove('has-output');
    return 'Conversation cleared. Memories, habits and open panels are untouched. The old one is still saved: /sessions.';
  },
  context: contextReport,
  compact: (focus) => (working ? 'JARVIS is busy. Use /stop first.' : serverMode() ? compactServer(focus) : compactNow(focus)),
  rewind: rewindCommand,
  sessions: sessionsCommand,
  resume: resumeCommand,
  rename: (name) => {
    if (!name) return `This session is called "${session.name || sessionTitle(history)}". Usage: /rename <name>`;
    session.name = name.slice(0, 80);
    session.manual = true;
    announceName(true);
    saveSoon();
    if (serverMode()) patchSession(session.id, { name: session.name }).then(changed, (e) => toast(`Could not rename: ${e.message ?? e}`)); // the server keeps it, and leaves a typed name alone
    return `Renamed to "${session.name}".`;
  },
  branch: async (name) => {
    if (working) return 'JARVIS is busy. Use /stop first.';
    if (serverMode()) {
      if (!isOnline()) return unreachable();
      if (!history.length) return 'Nothing to branch yet.';
      const original = session.name || sessionTitle(history);
      try { const copy = await openCopy(getConvId(), name); return `Branched. You are now in "${copy.title}"; "${original}" is saved as it was (/resume to go back).`; } catch (e) { return `Could not branch: ${e.message ?? e}`; }
    }
    if (!history.length) return 'Nothing to branch yet.';
    session.name ||= sessionTitle(history);
    await saveSession({ ...session, updated: Date.now(), messages: history.length }, history); // keep the original as it is
    const original = session.name;
    session = { id: newSessionId(), name: name || `${original} (branch)`, created: Date.now(), project: session.project, manual: !!name };
    renameDraft(session.id);
    announceName(false);
    saveSoon();
    return `Branched. You are now in "${session.name}"; "${original}" is saved as it was (/resume to go back).`;
  },
  export: exportCommand,
  plan: async (arg) => {
    const text = arg.trim();
    const off = text.toLowerCase() === 'off';
    if (!(await planOnly(!off))) return off ? 'Still in plan mode: the mode could not be changed back. Pick one under the message box.' : `Plan mode could not be switched on${text ? ', so your task was not sent' : ''}.`;
    if (off) return 'Plan mode off.';
    if (!text) return `Plan mode on: JARVIS can read and search but not change anything ${serverMode() ? 'while it is on' : 'until you approve a plan'}. /plan off leaves it.`;
    setTimeout(() => send(text), 0); // after this command has ended
    return 'Plan mode on. Planning that now.';
  },
  tasks: (arg) => {
    if (arg.trim().toLowerCase() === 'clear') { setTasks([]); return 'Task list cleared.'; }
    const t = getTasks();
    return t.length ? `${taskSummary(t)}\n${formatTasks(t)}` : 'No tasks. JARVIS keeps a list for jobs with several steps (or approve a plan).';
  },
  skills: async (arg) => {
    if (arg.trim() === 'reload') return `Loaded ${await loadSkills()} skill(s).`;
    const list = getSkills();
    return list.length ? `${list.map((s) => `${s.name}  ${s.description}`).join('\n')}\n/<skill name> <task> runs one; the model can load them too.` : 'No skills. Add skills/<name>/SKILL.md (name and description in the first lines) and type /skills reload.';
  },
  retry: retryLast,
  transcript: (all) => {
    const talk = history.filter((m) => (m.role === 'user' || m.role === 'assistant') && textOf(m.content));
    if (!all) return textOf(talk.filter((m) => m.role === 'assistant').pop()?.content);
    return talk.map((m) => `${m.role === 'user' ? 'You' : 'JARVIS'}: ${textOf(m.content)}`).join('\n\n');
  },
});
loadLocalRules();
loadSkills();
restoreProject();
selectMode(getMode());
