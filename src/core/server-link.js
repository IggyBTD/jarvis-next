// The client side of the JARVIS server (spec section 4.12). A thin WebSocket client: it holds a cache of what the server
// said and sends the user's actions. It has no authority: the server decides the target, runs the tools and asks for approval.
// Settings (server address, UI token) live in localStorage; the desktop build can move the token to the OS keychain later.
// Reconnects with exponential backoff and jitter, never blocks the interface, and shows a plain "offline" state.
import { ingestTelemetry, useTelemetrySource } from './telemetry-view.js';
import { getEffort, getThinking } from './effort-ui.js';
import { chatStates as chatStatesOf } from './chat-states.js';
import { createOutbox } from './outbox.js';
import { createChatLock } from './chat-lock.js';

const KEY = 'jarvis.server';
const CONV_KEY = 'jarvis.server.conv';
const DEFAULTS = { url: 'ws://pc:7410', token: '', pcMac: '' };

const read = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULTS }; } };
let settings = read();
// Served by the JARVIS server itself (a browser on the Mac): the address is this page's own, and a token in the #fragment
// (http://pc:7410/#token=...) is taken once, saved, and removed from the address bar. The fragment is never sent anywhere.
// The page's CSP (server/api/http.js) only lets it reach its own host, so a page the server served always talks to that host,
// whatever address was saved before (a saved Tailscale or LAN address here is blocked and the app stays offline).
export const LOCKED_SAYS = 'Chats are locked. Click the padlock to type the PIN.';
const servedHere = !window.__TAURI_INTERNALS__ && /^https?:$/.test(location.protocol) && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname) || location.port === '7410';
const ownUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
if (servedHere) {
  const hash = new URLSearchParams(location.hash.slice(1));
  const fromHash = hash.get('token');
  if (fromHash || settings.url !== ownUrl()) {
    settings = { ...settings, url: ownUrl(), ...(fromHash ? { token: fromHash } : {}) };
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage blocked */ }
    if (fromHash) history.replaceState(null, '', location.pathname + location.search);
  }
}
export const getSettings = () => ({ ...settings });
export function saveSettings(next) {
  settings = { ...settings, ...next };
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage blocked: lasts until the window closes */ }
  chatLock.forget();
  reconnect();
  if (!isSetUp()) chatLock.refresh();
  emit({ type: 'settings' });
}

const outbox = createOutbox('jarvis.outbox');
const newConv = () => `c-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
let convId = (() => {
  let id = '';
  try {
    id = localStorage.getItem(CONV_KEY);
    if (!id) { id = newConv(); localStorage.setItem('jarvis.unsent', id); } // a new chat: what is typed in it is the new chat's draft (drafts.js)
    localStorage.setItem(CONV_KEY, id); // saved at once: the first reload opens this chat again
  } catch { /* storage blocked */ }
  return id || newConv();
})();
export const getConvId = () => convId;
// Opens a saved chat: this window talks in it from now on.
export function setConvId(id) {
  convId = id;
  unseen.delete(id);
  try { localStorage.setItem(CONV_KEY, convId); } catch { /* storage blocked */ }
  state.conversation = { id: convId, title: '', messages: [], streaming: null };
  showing();
}
// The server is told which chat is on screen: the one a locked window keeps (server/core/chat-lock.js).
const showing = () => { if (chatLock.supported) send({ type: 'chat.open', convId }); };
// Asks for the open chat as it is now: all of it, and the reply being written. What follows on the socket fits on to the answer (a `state`).
export const askConversation = () => send({ type: 'hello', convId, clientId: `app-${reqId()}`, version: '1' });
// An authenticated call to the server's HTTP API (saved chats, the globe's data).
export function serverFetch(path, init = {}) {
  if (!isSetUp()) return Promise.reject(new Error(NOT_SET_UP)); // asking with no key would only be counted against this address
  const base = savedOrLocal().trim().replace(/^ws/i, 'http').replace(/\/ws$/, '').replace(/\/+$/, '');
  return fetch(`${base}/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}), ...chatLock.headers(), authorization: `Bearer ${settings.token}` } })
    .then((r) => { if (r.status === 423) chatLock.refresh(); return r; });
}
export function newConversation() {
  convId = newConv();
  try { localStorage.setItem(CONV_KEY, convId); } catch { /* storage blocked */ }
  state.conversation = { id: convId, title: '', messages: [], streaming: null };
  showing();
  emit({ type: 'conversation' });
  return convId;
}

// 'unpaired' (no address or token yet) | 'connecting' | 'online' | 'offline' | 'refused' (the server said no to the token, or the address is not valid)
export const state = {
  status: 'unpaired', target: 'pc', machines: {}, health: null, pending: [], telemetry: {}, digest: null, agentTasks: [], reminders: [],
  conversation: { id: convId, title: '', messages: [], streaming: null }, voice: { enabled: false }, audit: [], lastError: '', attempts: 0,
  running: new Set(), // conversations the model is answering in right now (the server says when each starts and ends)
};

// What each chat in the list is doing (chat-states.js); `unseen` holds the chats that finished while another one was open.
const unseen = new Set();
export const chatStates = () => chatStatesOf({ running: state.running, agentTasks: state.agentTasks, pending: state.pending, unseen });

const listeners = new Set();
export const onLink = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
function emit(event) { for (const cb of [...listeners]) { try { cb(event, state); } catch (e) { console.warn('[jarvis] server-link listener failed:', e); } } }

export const serverMode = () => true; // there is no other way to run: the branches on it go with local mode
export const isSetUp = () => !!settings.token && !!settings.url; // false: this window has never been connected to a server
export const NOT_SET_UP = 'This window is not connected to a JARVIS server yet. Pair it, or put in the address and token, in Settings.';
export const isOnline = () => state.status === 'online';
export const chatLock = createChatLock({ call: serverFetch, applies: () => isSetUp(), chatId: () => convId });

let ws = null;
let timer = 0;
let attempts = 0;
let wanted = false;
let fresh = false; // a new connection whose first `state` has not come yet
// A socket can die without a close (a Mac waking, another network): it is asked for a sign of life and replaced without one.
let unanswered = 0; // the timer of a ping nothing has come back for
let beat = 0; // asks every 25 seconds while the window is looked at; runs only while a connection is wanted
const heard = () => { clearTimeout(unanswered); unanswered = 0; }; // anything the server says is a sign of life
function probe() {
  if (unanswered || !send({ type: 'ping' })) return;
  unanswered = setTimeout(() => { unanswered = 0; retry(); }, 4000);
}

// The server usually runs on the PC this app runs on, and its LAN address changes (DHCP) while 127.0.0.1 does not. When the saved address
// fails twice in the desktop app, the next tries go to the same port on this computer; if that fails twice too, back to the saved one.
// The desktop app starts on this computer's own address: a saved LAN or Tailscale address that is unreachable hangs for ~20 s before it fails.
let viaLoopback = !!window.__TAURI_INTERNALS__;
const isLoopback = (url) => { try { return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url.trim().replace(/^ws/i, 'http')).hostname); } catch { return false; } };
export const onServerPc = () => isLoopback(savedOrLocal()); // this window is on the PC the server runs on
const savedOrLocal = () => {
  if (servedHere) return ownUrl();
  if (!viaLoopback) return settings.url;
  try { return `ws://127.0.0.1:${new URL(settings.url.trim().replace(/^ws/i, 'http')).port || 7410}`; } catch { return settings.url; }
};
function wsUrl() {
  const u = savedOrLocal().trim().replace(/^http/i, 'ws').replace(/\/+$/, '');
  return /\/ws$/.test(u) ? u : `${u}/ws`;
}

function setStatus(status, lastError = '') {
  if (state.status === status && state.lastError === lastError) return;
  state.status = status;
  state.lastError = lastError;
  if (status !== 'online') state.health = null; // what the server last said about the model is not true any more
  if (status === 'online') chatLock.refresh(); else if (status !== 'unpaired') chatLock.away();
  emit({ type: 'status' });
}

export function connect() {
  wanted = true;
  clearTimeout(timer);
  if (!isSetUp()) { setStatus('unpaired'); return; }
  if (!beat) beat = setInterval(() => { if (!document.hidden) probe(); }, 25_000);
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  if (!attempts) setStatus('connecting'); // later tries keep saying offline or refused until one works
  let socket;
  try { socket = new WebSocket(wsUrl(), ['jarvis.v1', `bearer.${settings.token}`, `win.${chatLock.key}`]); } catch (e) { setStatus('refused', 'The server address is not valid.'); return; }
  ws = socket;
  socket.binaryType = 'arraybuffer';
  const openedAt = { t: 0 };
  const stall = setTimeout(() => { if (!openedAt.t) try { socket.close(); } catch { /* closed */ } }, 4000); // a silent address is given up on after 4 s
  socket.onopen = () => {
    openedAt.t = Date.now();
    attempts = 0;
    state.attempts = 0;
    fresh = true;
    socket.send(JSON.stringify({ type: 'hello', convId, clientId: `app-${Math.random().toString(36).slice(2, 8)}`, version: '1' }));
  };
  socket.onmessage = (ev) => { heard(); if (typeof ev.data === 'string') handle(JSON.parse(ev.data)); else emit({ type: 'voice.audio', frame: new Uint8Array(ev.data) }); };
  socket.onerror = () => {};
  socket.onclose = () => {
    clearTimeout(stall);
    if (ws !== socket) return;
    heard();
    ws = null;
    attempts += 1;
    state.attempts = attempts;
    if (!openedAt.t && attempts % 2 === 0 && window.__TAURI_INTERNALS__ && !isLoopback(settings.url)) viaLoopback = !viaLoopback;
    state.streaming = null;
    if (openedAt.t || state.status !== 'refused') setStatus('offline');
    if (!openedAt.t) checkToken();
    if (wanted) timer = setTimeout(connect, Math.min(30_000, 500 * 2 ** Math.min(attempts, 7)) * (0.5 + Math.random() * 0.5));
  };
}
// Browsers hide why a WebSocket was refused, so a plain request with the same token asks: an answer of "no" is a wrong token, silence is
// a server that is off.
async function checkToken() {
  const asked = settings;
  const code = await serverFetch('/state', { method: 'HEAD', signal: AbortSignal.timeout(4000) }).then((r) => r.status, () => 0);
  if (asked !== settings || !wanted || !['offline', 'refused'].includes(state.status)) return; // things moved on
  if ([401, 403, 429].includes(code)) setStatus('refused', 'The JARVIS server did not accept this window\'s token. Pair it again or change the token in Settings.');
  else setStatus('offline');
}
// Retry now: the next try starts at once instead of when the wait is over.
export function retry() { attempts = 0; clearTimeout(timer); heard(); const s = ws; ws = null; try { s?.close(); } catch { /* closed */ } connect(); }
export function disconnect() { wanted = false; clearInterval(beat); beat = 0; clearTimeout(timer); heard(); const s = ws; ws = null; try { s?.close(); } catch { /* closed */ } setStatus(isSetUp() ? 'offline' : 'unpaired'); }
function reconnect() { disconnect(); attempts = 0; viaLoopback = !!window.__TAURI_INTERNALS__; connect(); }

const send = (obj) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; };
const reqId = () => Math.random().toString(36).slice(2, 10);

// The System readout shows the active computer.
function ingestActive() {
  const t = state.telemetry[state.target];
  if (t && !t.offline) ingestTelemetry(t.metrics, state.target !== 'pc');
}

let listTimer = 0;
function handle(m) {
  switch (m.type) {
    case 'state':
      Object.assign(state, { target: m.target, machines: m.machines, health: m.health, pending: m.pendingApprovals ?? [], telemetry: m.telemetry ?? {}, digest: m.digest, agentTasks: m.agentTasks ?? [], reminders: m.reminders ?? [], voice: m.voice ?? { enabled: false }, permissionMode: m.permissionMode ?? state.permissionMode, codeBackend: m.codeBackend ?? state.codeBackend, skills: m.skills ?? null });
      // one asked for before another chat was opened arrives late: what it says of that chat is not for the one on screen
      const left = (m.conversation?.id ?? convId) !== convId;
      if (!left) state.conversation = { ...m.conversation, id: convId };
      state.running = new Set(m.running ?? []);
      state.undo = m.undo ?? [];
      emit({ type: 'chat-states' });
      setStatus('online');
      ingestActive();
      emit({ type: 'state', left });
      // the server's default conversation is "main"; this window talks in its own
      if (m.conversation?.streaming && m.conversation.id === convId) emit({ type: 'resume', text: m.conversation.streaming.text });
      if (fresh) { fresh = false; outbox.settle({ load: loadMessages, arrived: (id) => emit({ type: 'chat.saved', id, late: true }), lost: (message, known) => emit({ type: 'chat.unsent', message, known, reason: 'Your message did not reach the server.' }) }); }
      return;
    case 'pong': return;
    case 'chat.saved': outbox.take(m.id); emit(m); return;
    case 'screen.pointed': emit(m); return; // point-at.js
    case 'teach.state': answer(m.id, { ok: true }); emit(m); return; // teach.js
    case 'mode': state.permissionMode = m.mode; emit({ type: 'mode' }); return;
    case 'backend': state.codeBackend = m.backend; emit({ type: 'backend' }); return;
    case 'target.changed': state.target = m.to; ingestActive(); emit({ type: 'target', from: m.from, to: m.to }); return;
    case 'target.rejected': state.target = m.target; emit({ type: 'target', rejected: true, reason: m.reason }); return;
    case 'health': state.health = m; for (const [id, v] of Object.entries(m.machines ?? {})) if (state.machines[id]) state.machines[id].online = v.online; emit({ type: 'health' }); return;
    case 'telemetry':
      state.telemetry[m.machine] = { ts: m.ts, metrics: m.metrics, offline: !!m.offline };
      if (m.machine === state.target) ingestActive();
      emit({ type: 'telemetry', machine: m.machine });
      return;
    case 'chat.state':
      if (m.running) state.running.add(m.convId); else state.running.delete(m.convId);
      emit({ type: 'chat-states' });
      return;
    case 'gate.request': state.pending = [...state.pending.filter((p) => p.id !== m.request.id), m.request]; emit({ type: 'gate.request', request: m.request }); emit({ type: 'chat-states' }); return;
    case 'gate.queued': state.pending = [...state.pending.filter((p) => p.id !== m.request.id), m.request]; emit({ type: 'gate.queued', request: m.request }); return;
    case 'gate.resolved': state.pending = state.pending.filter((p) => p.id !== m.id); emit({ type: 'gate.resolved', id: m.id, decision: m.decision }); emit({ type: 'chat-states' }); return;
    case 'agent.status': state.agentTasks = [...state.agentTasks.filter((t) => t.taskId !== m.taskId), m]; emit({ type: 'agent.status', task: m }); emit({ type: 'chat-states' }); return;
    case 'digest.ready': state.digest = { ...(state.digest ?? {}), date: m.date }; emit({ type: 'digest.ready', date: m.date }); return;
    case 'chat.title': if (m.convId === convId) { state.conversation.title = m.title; emit({ type: 'title', title: m.title, named: m.named }); } return;
    case 'chat.error': {
      if (m.unsent && m.id) { // refused: nothing of it is saved there
        const message = outbox.mine(m.id) && outbox.take(m.id);
        if (!message) return;
        loadMessages(m.convId).catch(() => null).then((saved) => emit({ type: 'chat.unsent', message, known: !!saved?.length, reason: m.reason }));
        return;
      }
      if (m.convId === convId) emit(m);
      return;
    }
    case 'chat.delta': case 'chat.reasoning': case 'chat.phase': case 'chat.done': case 'tool.call': case 'tool.result':
      if (m.convId === convId) emit(m);
      else if (m.type === 'chat.done') { unseen.add(m.convId); emit({ type: 'chat-states' }); } // finished in a chat that is not open
      return;
    case 'conversations.changed': // a chat was saved, renamed, pinned or deleted, on this device or another: refresh the lists (one refresh per burst)
      clearTimeout(listTimer);
      listTimer = setTimeout(() => document.dispatchEvent(new CustomEvent('jarvis:sessions-changed')), 400);
      emit({ type: 'conversations.changed', id: m.id });
      return;
    case 'chat-lock.changed': chatLock.refresh(); return;
    case 'clipboard.result': answer(m.id, m); return;
    case 'term.opened': case 'term.data': case 'term.exit': case 'term.refused': emit(m); return;
    case 'error': if (answer(m.id, { ok: false, message: m.reason })) return; emit({ type: 'server-error', reason: m.reason }); return;
    default: emit(m);
  }
}

// Looked at again, or the network is back: a link that is down is tried at once, one that looks open is asked.
function comeBack() {
  if (!wanted || !isSetUp()) return;
  if (!ws || ws.readyState > 1) { attempts = 0; connect(); return; }
  heard(); // a ping from before the computer slept says nothing about now
  probe();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) comeBack(); });
window.addEventListener('online', comeBack);

// ---- actions ---------------------------------------------------------------------------------------------------------
const notReachable = () => (!isSetUp() ? NOT_SET_UP : state.status === 'connecting' ? 'Still connecting to the JARVIS server.' : 'The JARVIS server is not reachable. Nothing was sent, and nothing was run on this computer instead.');
// Images are too big for a WebSocket frame: each is uploaded first and the message names them. { ok, ids } or { ok: false, reason }.
export async function uploadImages(files) {
  if (!isOnline()) return { ok: false, reason: notReachable() };
  const ids = [];
  try {
    for (const file of files) {
      const res = await serverFetch(`/conversations/${convId}/images`, { method: 'POST', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, reason: `Not sent: ${body.error ?? `the server refused the image (HTTP ${res.status}).`}` };
      ids.push(body.id);
    }
  } catch { return { ok: false, reason: notReachable() }; }
  return { ok: true, ids };
}
// A chat's saved messages, null when there is no such chat; throws when the server cannot say.
async function loadMessages(id) {
  const r = await serverFetch(`/conversations/${id}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`The server said ${r.status}.`);
  return (await r.json()).messages;
}
// The person's words are kept from here until the server has them on disk; `chat.unsent` gives them back when it never does.
export const holdMessage = (m) => outbox.hold({ convId, ...m });
export const dropMessage = (id) => outbox.take(id);
// opening: what only the first message of a chat carries (private-chat.js)
export function sendChat(text, { id, code = false, images = [], speak = false, project, opening = {} } = {}) { // speak: the reply is also said aloud (Jarvis Mode); project: the folder a new chat begins in
  if (!isOnline()) return { ok: false, reason: notReachable() };
  if (id) outbox.sent(id);
  const gone = send({ type: 'chat.send', id, convId, ...(project ? { project } : {}), text, effort: getEffort(), ...(getThinking() ? {} : { think: false }), ...(code ? { code: true } : {}), ...(speak ? { speak: true } : {}), ...(images.length ? { images } : {}), ...opening });
  return gone ? { ok: true } : { ok: false, reason: notReachable() };
}
export const abortChat = () => send({ type: 'chat.abort', convId });
export const undoStep = (offer) => send({ type: 'computer.undo', convId, offer }); // the Undo button (undo-button.js)
export function setCodeBackend(backend) { if (isOnline()) { state.codeBackend = backend; send({ type: 'backend.set', backend }); emit({ type: 'backend' }); } }
export function setPermissionMode(mode) { if (isOnline()) send({ type: 'mode.set', mode }); }

export function setTarget(target) {
  if (!isOnline() || target === state.target) return;
  const previous = state.target;
  state.target = target; // optimistic; the server confirms or sends target.rejected with the real one
  emit({ type: 'target', optimistic: true, from: previous, to: target });
  send({ type: 'target.set', id: reqId(), target });
}
export const sendBinary = (bytes) => { if (ws?.readyState === 1) ws.send(bytes); };
export const voiceStart = (mode = 'push_to_talk', opening = {}) => send({ type: 'voice.start', mode, convId, ...opening, effort: getEffort(), ...(getThinking() ? {} : { think: false }) });
export const voiceStop = (cancel = false) => send({ type: 'voice.stop', ...(cancel ? { cancel: true } : {}) });
export const voiceBargeIn = () => send({ type: 'voice.barge_in' });
export const replyGate = (id, decision, pin = '') => send({ type: 'gate.reply', id, decision, ...(pin ? { pin } : {}) }); // the PIN: only for a T3 approval
// Replies that answer one request (clipboard.copy): request id -> resolve.
const waiting = new Map();
function answer(id, reply) { const r = waiting.get(id); if (!r) return false; waiting.delete(id); r(reply); return true; }
// One computer's clipboard onto the other's, through the server (ws.js clipboard.copy). Resolves { ok, message }; the text never comes here.
export function copyClipboard(from, to) {
  const id = reqId();
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    if (!send({ type: 'clipboard.copy', id, from, to })) answer(id, { ok: false, message: 'Not connected to the JARVIS server.' });
    setTimeout(() => answer(id, { ok: false, message: 'The server did not answer in time.' }), 30_000);
  });
}
// "Show JARVIS a task" (teach.js): resolves { ok, message }; what the server knows comes as teach.state
export function teachSend(type, body = {}) {
  const id = reqId();
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    if (!send({ type, id, ...body })) answer(id, { ok: false, message: 'Not connected to the JARVIS server.' });
    setTimeout(() => answer(id, { ok: false, message: 'The server did not answer in time.' }), 30_000);
  });
}
export const runAction = (name, args = {}) => send({ type: 'action.invoke', id: reqId(), name, args });
export const requestDigest = () => send({ type: 'digest.run' });
export const sendAgentTask = (prompt) => send({ type: 'agent.task', id: reqId(), prompt });
export const abortAgentTask = (taskId) => send({ type: 'agent.abort', taskId });
// the Terminal tab (panel-terminal.js): open, input, resize, close; the answers come through onLink as term.* events
export const termSend = (what, body) => send({ type: `term.${what}`, ...body });
export const dismissReminder = (reminderId) => send({ type: 'reminder.dismiss', reminderId });

export async function fetchAudit(n = 15) {
  try {
    const res = await serverFetch(`/audit?n=${n}`);
    if (!res.ok) return [];
    state.audit = (await res.json()).entries ?? [];
    emit({ type: 'audit' });
    return state.audit;
  } catch { return []; }
}

// The model menu: what LM Studio on the PC has installed (and which are loaded), and picking one (the PC loads it).
const apiBase = () => savedOrLocal().trim().replace(/^ws/i, 'http').replace(/\/ws$/, '').replace(/\/+$/, '');
export async function fetchModels() {
  if (!isSetUp()) return null;
  try {
    const res = await fetch(`${apiBase()}/api/models`, { headers: { authorization: `Bearer ${settings.token}` } });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
export async function chooseModel(model, { vision, context } = {}) { // vision: true or false, context: tokens; either one reloads the model
  try {
    const res = await fetch(`${apiBase()}/api/model`, { method: 'POST', headers: { authorization: `Bearer ${settings.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, vision, context }) });
    const body = await res.json().catch(() => ({}));
    return res.ok ? { ok: true, ...body } : { ok: false, error: body.error ?? `HTTP ${res.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}

// Wake the PC when it is unreachable: the desktop build sends the magic packet itself (a browser cannot send UDP).
export async function wakePc() {
  if (!settings.pcMac) return { ok: false, message: 'Enter the PC\'s MAC address in Settings first.' };
  if (!window.__TAURI_INTERNALS__) return { ok: false, message: 'Wake-on-LAN needs the desktop app.' };
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('wake_on_lan', { mac: settings.pcMac });
    return { ok: true, message: 'Wake packet sent. The PC can take a minute to start.' };
  } catch (e) { return { ok: false, message: String(e) }; }
}

useTelemetrySource('server');
connect();
if (!isSetUp()) chatLock.refresh();
// Coming back from a different network (leaving the house, a VPN switching): reconnect at once instead of waiting out the backoff.
window.addEventListener('online', () => { if (wanted && isSetUp() && !ws) { attempts = 0; connect(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && wanted && isSetUp() && !ws) { attempts = 0; connect(); } });
