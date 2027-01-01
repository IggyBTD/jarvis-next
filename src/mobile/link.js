// The phone's link to the JARVIS server: a small WebSocket client. It keeps a copy of what the server said and sends what you do; it has no
// authority (the server picks the computer, runs the tools and asks for approval). Same protocol as the desktop client (src/core/server-link.js),
// without the desktop's telemetry and window parts.
//
// iOS suspends a page's sockets when the app goes to the background, so the link reconnects the moment the app is visible again, and a reply
// that was still being written comes back in the first `state` message (`conversation.streaming`).
// A socket can also die without a close (Wi-Fi to cellular, a resumed page): it is asked for a sign of life (ping) and replaced without one.
import { DEFAULT_EFFORT, EFFORTS } from '../../shared/effort.js';
import { createOutbox } from '../core/outbox.js';
import { createChatLock } from '../core/chat-lock.js';

const KEY = 'jarvis.phone';
const CONV_KEY = 'jarvis.phone.conv';
const EFFORT_KEY = 'jarvis.phone.effort';
const NEW_KEY = 'jarvis.phone.new'; // the id of the new chat nothing has been sent in yet: New chat goes back to it, and to its draft
const DRAFTS_KEY = 'jarvis.phone.drafts';
const PRIVATE_KEY = 'jarvis.phone.private'; // the unsent new chat's id when it will be a private one: the choice stays with the words typed for it
const THREAD_KEY = 'jarvis.phone.thread'; // the follow-up that greeted the unsent new chat: { id, text, conv, day }; conv null: held back by a private chat
const outbox = createOutbox('jarvis.phone.outbox'); // iOS cuts a socket without a word: a message is kept until the server has it on disk
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked: lasts until the app closes */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* nothing to remove */ } },
};

let token = (() => { try { return JSON.parse(store.get(KEY) ?? '{}').token ?? ''; } catch { return ''; } })();
// A phone is paired with a short code typed in the app (pair() below) and keeps its own token in its own storage. An old link with the
// shared key after "#" still works while that key lives: it is kept here and taken out of the address at once (no history, no Share sheet).
const fromHash = new URLSearchParams(location.hash.slice(1)).get('token');
if (fromHash) { token = fromHash; store.set(KEY, JSON.stringify({ token })); history.replaceState(null, '', location.pathname + location.search); }
export const hasToken = () => !!token;
// Pairing: the code from the PC (node scripts/client-link.js phone). The token comes back once, in the answer body.
export async function pair(code, name = 'iPhone') {
  const r = await fetch(`${location.origin}/api/devices/pair`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, name }) }).then((x) => x.json()).catch(() => ({ error: 'the PC did not answer' }));
  if (!r.token) return { error: r.error ?? 'try again' };
  token = r.token;
  store.set(KEY, JSON.stringify({ token }));
  return { ok: true };
}
// the PC took this phone's key back: only the key goes, what is typed here stays for the new one
export function unpair() { store.del(KEY); token = ''; location.reload(); }
export function forget() { store.del(KEY); store.del(CONV_KEY); store.del(NEW_KEY); store.del(DRAFTS_KEY); store.del(PRIVATE_KEY); store.del(THREAD_KEY); store.del('jarvis.phone.outbox'); token = ''; history.replaceState(null, '', location.pathname); location.reload(); }

const newId = () => `p-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36)}`;
const firstId = () => { const id = newId(); store.set(CONV_KEY, id); store.set(NEW_KEY, id); return id; }; // saved at once, so a reload opens the same chat
let convId = store.get(CONV_KEY) || firstId();
export const getConvId = () => convId;
export const getEffort = () => { const e = store.get(EFFORT_KEY); return EFFORTS.includes(e) ? e : DEFAULT_EFFORT; };
const THINK_KEY = 'jarvis.phone.think'; // the Thinking toggle, as on the desktop (src/core/effort-ui.js): Low never thinks, turning it on there goes to Medium
export const getThinking = () => store.get(THINK_KEY) !== '0' && getEffort() !== 'low';
export const setThinking = (on) => { store.set(THINK_KEY, on ? '1' : '0'); if (on && getEffort() === 'low') setEffort(DEFAULT_EFFORT); };
export const setEffort = (e) => { if (EFFORTS.includes(e)) store.set(EFFORT_KEY, e); emit({ type: 'effort' }); };

// Unsent text, per chat: { convId: [text, when] }. Empty ones are dropped, and so is anything older than a month or past the newest 50.
const drafts = () => { try { return JSON.parse(store.get(DRAFTS_KEY)) ?? {}; } catch { return {}; } };
export const getDraft = (id) => drafts()[id]?.[0] ?? '';
export function setDraft(id, text) {
  const all = drafts();
  if (text.trim()) all[id] = [text, Date.now()]; else delete all[id];
  const kept = Object.entries(all).filter(([, d]) => Date.now() - d[1] < 30 * 86_400_000).sort((a, b) => b[1][1] - a[1][1]).slice(0, 50);
  if (kept.length) store.set(DRAFTS_KEY, JSON.stringify(Object.fromEntries(kept))); else store.del(DRAFTS_KEY);
}

// 'connecting' | 'online' | 'offline' | 'refused' (the server said no: wrong token) | 'off' (no token)
export const state = {
  status: token ? 'connecting' : 'off', target: 'pc', machines: {}, health: null, pending: [], running: new Set(), agentTasks: [], permissionMode: 'auto',
  conv: { id: convId, title: '', messages: [], streaming: null }, attempts: 0, lastError: '',
};

const listeners = new Set();
export const onLink = (cb) => { listeners.add(cb); return () => listeners.delete(cb); };
function emit(event) { for (const cb of [...listeners]) { try { cb(event, state); } catch (e) { console.warn('[jarvis] listener failed:', e); } } }
function setStatus(status, lastError = '') {
  if (state.status === status && state.lastError === lastError) return;
  state.status = status;
  state.lastError = lastError;
  if (status === 'online') chatLock.refresh(); else chatLock.away();
  emit({ type: 'status' });
}

const origin = () => location.origin;
const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
// Every request carries the window's key, so the server knows whether the chats are open here (core/chat-lock.js).
const call = (path, init = {}) => fetch(`${origin()}/api${path}`, { ...init, headers: { 'content-type': 'application/json', ...(init.headers ?? {}), ...chatLock.headers(), authorization: `Bearer ${token}` } })
  .then((r) => { if (r.status === 423) chatLock.refresh(); return r; });
export const chatLock = createChatLock({ call, applies: () => !!token, chatId: () => convId });
export async function api(path, init = {}) {
  const res = await call(path, init);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// The same, with the PC's own sentence when it says no.
export async function request(path, init = {}) {
  let res;
  try { res = await call(path, init); } catch { throw new Error('The PC did not answer.'); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `The PC said ${res.status}.`);
  return body;
}

// Settings > Prompts, as on the desktop: the system prompt (read only) and your own personalisation text, both kept on the PC.
export const getPrompt = () => api('/prompt');
export async function savePersonal(text) {
  try {
    const res = await fetch(`${origin()}/api/prompt/personal`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ text }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, personal: body.personal ?? text };
    return { ok: false, error: res.status === 403 ? 'This phone is not allowed to change settings.' : body.error ?? `HTTP ${res.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}

// The model menu, as on the desktop: what LM Studio on the PC has installed, and picking one (the PC loads it and unloads the others).
export const listModels = () => api('/models');
export async function chooseModel(model, { vision, context } = {}) { // vision: true or false, context: tokens; either one reloads the model
  try {
    const res = await fetch(`${origin()}/api/model`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ model, vision, context }) });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, ...body };
    return { ok: false, error: res.status === 403 ? 'This phone is not allowed to change settings. Pair it again with: node scripts/client-link.js phone' : body.error ?? `HTTP ${res.status}` };
  } catch (e) { return { ok: false, error: e.message }; }
}

let ws = null;
let timer = 0;
let attempts = 0;
let wanted = false;
let fresh = false; // a new connection whose first `state` has not come yet
let unanswered = 0; // the timer of a ping nothing has come back for
const heard = () => { clearTimeout(unanswered); unanswered = 0; }; // anything the server says is a sign of life
function probe() {
  if (unanswered || !send({ type: 'ping' })) return;
  unanswered = setTimeout(() => { unanswered = 0; retry(); }, 4000);
}

export function connect() {
  if (!token) { setStatus('off'); return; }
  wanted = true;
  clearTimeout(timer);
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  setStatus(attempts ? 'offline' : 'connecting');
  let socket;
  try { socket = new WebSocket(wsUrl(), ['jarvis.v1', `bearer.${token}`, `win.${chatLock.key}`]); } catch { setStatus('refused', 'The address is not valid.'); return; }
  ws = socket;
  let opened = 0;
  const stall = setTimeout(() => { if (!opened) try { socket.close(); } catch { /* closed */ } }, 5000); // a silent address is given up on after 5 s
  socket.onopen = () => {
    opened = Date.now();
    attempts = 0;
    state.attempts = 0;
    fresh = true;
    socket.send(JSON.stringify({ type: 'hello', convId, clientId: `phone-${Math.random().toString(36).slice(2, 8)}`, version: '1' }));
  };
  socket.onmessage = (ev) => { heard(); if (typeof ev.data === 'string') { try { handle(JSON.parse(ev.data)); } catch (e) { console.warn('[jarvis] bad message', e); } } };
  socket.onerror = () => {};
  socket.onclose = (ev) => {
    clearTimeout(stall);
    if (ws !== socket) return;
    if (ev.code === 4401) { heard(); ws = null; wanted = false; state.conv.streaming = null; state.unpaired = true; setStatus('refused', 'This phone is no longer paired with your PC.'); return; }
    heard();
    ws = null;
    attempts += 1;
    state.attempts = attempts;
    state.conv.streaming = null;
    // A browser hides the HTTP status of a refused upgrade, so repeated instant failures are shown as a probable wrong token.
    setStatus(attempts >= 3 && !opened ? 'refused' : 'offline', attempts >= 3 && !opened ? 'Cannot connect. Check that the PC is on and that Tailscale is connected on this phone.' : '');
    if (wanted) timer = setTimeout(connect, Math.min(15_000, 400 * 2 ** Math.min(attempts, 6)) * (0.6 + Math.random() * 0.4));
  };
}
const send = (obj) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(obj)); return true; } return false; };
export const isOnline = () => state.status === 'online';
export function retry() { attempts = 0; clearTimeout(timer); heard(); try { ws?.close(); } catch { /* closed */ } ws = null; connect(); }
const reqId = () => Math.random().toString(36).slice(2, 10);

function handle(m) {
  switch (m.type) {
    case 'state':
      Object.assign(state, { target: m.target, machines: m.machines, health: m.health, pending: m.pendingApprovals ?? [], agentTasks: m.agentTasks ?? [], permissionMode: m.permissionMode ?? state.permissionMode });
      // one asked for before another chat was opened arrives late: what it says of that chat is not for the one on screen
      const left = (m.conversation?.id ?? convId) !== convId;
      if (!left) state.conv = { ...m.conversation, id: convId };
      state.running = new Set(m.running ?? []);
      state.undo = m.undo ?? [];
      setStatus('online');
      if (fresh) askThread();
      emit({ type: 'state', left });
      if (m.conversation?.streaming && m.conversation.id === convId) emit({ type: 'resume', text: m.conversation.streaming.text });
      if (fresh) { fresh = false; outbox.settle({ load: loadMessages, arrived: () => {}, lost: (message, known) => giveBack(message, known, 'It did not reach the PC.') }); }
      return;
    case 'pong': return;
    case 'chat.saved': outbox.take(m.id); return;
    case 'mode': state.permissionMode = m.mode; emit({ type: 'mode' }); return;
    case 'target.changed': state.target = m.to; emit({ type: 'target' }); return;
    case 'target.rejected': state.target = m.target; emit({ type: 'target', rejected: true, reason: m.reason }); return;
    case 'health': state.health = m; for (const [id, v] of Object.entries(m.machines ?? {})) if (state.machines[id]) state.machines[id].online = v.online; emit({ type: 'health' }); return;
    case 'chat.state': if (m.running) state.running.add(m.convId); else state.running.delete(m.convId); emit({ type: 'running', convId: m.convId }); return;
    case 'gate.request': case 'gate.queued': state.pending = [...state.pending.filter((p) => p.id !== m.request.id), m.request]; emit({ type: 'gate', request: m.request }); return;
    case 'gate.resolved': state.pending = state.pending.filter((p) => p.id !== m.id); emit({ type: 'gate.resolved', id: m.id, decision: m.decision }); return;
    case 'agent.status': state.agentTasks = [...state.agentTasks.filter((t) => t.taskId !== m.taskId), m]; emit({ type: 'agent.status', task: m }); return;
    case 'agent.step': emit(m); return;
    case 'chat.title': if (m.convId === convId) { state.conv.title = m.title; emit({ type: 'title', title: m.title }); } return;
    case 'chat.error':
      if (m.unsent && m.id) { // refused: nothing of it is saved there
        const message = outbox.mine(m.id) && outbox.take(m.id);
        if (message) loadMessages(m.convId).catch(() => null).then((saved) => giveBack(message, !!saved?.length, m.reason));
        return;
      }
      if (m.convId === convId) emit(m); else emit({ type: 'elsewhere', convId: m.convId, kind: m.type });
      return;
    case 'chat.delta': case 'chat.reasoning': case 'chat.phase': case 'chat.done': case 'tool.call': case 'tool.result': case 'chat.note':
      if (m.convId === convId) emit(m); else emit({ type: 'elsewhere', convId: m.convId, kind: m.type });
      return;
    case 'error':
      // an approval the PC no longer has is resolved, whatever was tapped here
      if (/^(unknown or already answered|expired)$/.test(m.reason) && state.pending.some((p) => p.id === m.id)) { state.pending = state.pending.filter((p) => p.id !== m.id); emit({ type: 'gate.resolved', id: m.id }); return; }
      emit({ type: 'server-error', id: m.id, reason: m.reason }); return;
    case 'chat-lock.changed': chatLock.refresh(); return;
    case 'chat.cut': if (m.convId === convId) hello(convId); return; // another window went back in this chat: it is read again
    case 'memory.changed': askThread(); checkThread(); emit(m); return;
    default: emit(m);
  }
}

// ---- what you do ------------------------------------------------------------------------------------------------------------------
// A chat's saved messages, null when there is no such chat; throws when the PC cannot say.
const loadMessages = (id) => getChat(id).then((c) => c.messages, (e) => { if (/HTTP 404/.test(e.message)) return null; throw e; });
// The words go back into the draft of their chat; one that was to begin a chat becomes the unsent new chat again.
function giveBack({ convId: id, text, private: secret }, known, reason) {
  if (!known && id !== convId) { id = store.get(NEW_KEY) || id; }
  if (!known) store.set(NEW_KEY, id);
  if (!known && secret) { store.set(PRIVATE_KEY, id); holdThread(); } // the new chat its words wait in is a private one too
  setDraft(id, [text, getDraft(id)].filter(Boolean).join('\n'));
  emit({ type: 'unsent', here: id === convId, reason });
  if (id === convId) hello(id); // the conversation without it, as the PC has it
}
export function sendChat(text, { code = false, project = null } = {}) { // project: the folder a new chat begins in
  if (!isOnline()) return { ok: false, reason: state.status === 'connecting' ? 'Still connecting.' : 'Not connected to the PC. Nothing was sent.' };
  // what only the first message of a chat carries: it is private, or it may answer the follow-up in the greeting
  const secret = isNew() && isPrivate(), thread = !secret && shownThread();
  const id = outbox.hold({ convId, text, ...(secret ? { private: true } : {}) });
  outbox.sent(id);
  if (!send({ type: 'chat.send', id, convId, ...(project ? { project } : {}), text, effort: getEffort(), ...(getThinking() ? {} : { think: false }), ...(code ? { code: true } : {}), ...(secret ? { private: true } : thread ? { thread: thread.id } : {}) })) { outbox.take(id); return { ok: false, reason: 'Not connected to the PC. Nothing was sent.' }; }
  if (secret) { state.conv.private = true; store.del(PRIVATE_KEY); }
  if (isNew()) store.del(NEW_KEY);
  return { ok: true };
}
const isNew = () => store.get(NEW_KEY) === convId;
// A private chat: JARVIS never learns from it. Chosen before the first message; the PC keeps it from then on.
export const isPrivate = () => !!state.conv.private || (isNew() && store.get(PRIVATE_KEY) === convId);
export function setPrivate(on) { if (on) { store.set(PRIVATE_KEY, convId); holdThread(); } else store.del(PRIVATE_KEY); emit({ type: 'private' }); }
// Something to come back to: at most once a day it greets a new chat (GET /api/memory/greeting). The PC is told when it was on screen.
let next = null;
const today = () => new Date().toDateString();
const lastThread = () => { try { return JSON.parse(store.get(THREAD_KEY)); } catch { return null; } };
const shownThread = () => { const t = lastThread(); return isNew() && t?.conv === convId ? t : null; };
// A private chat could not answer it: it waits for the next ordinary new chat, that day.
function holdThread() { const t = shownThread(); if (t) store.set(THREAD_KEY, JSON.stringify({ ...t, conv: null })); }
const heldThread = () => { const t = lastThread(); return isNew() && t && !t.conv && t.day === today() ? t : null; };
// Forgotten or over meanwhile: then it is not said again either.
async function checkThread() {
  const t = lastThread();
  if (!t) return;
  try { if (!(await api('/memory')).items.some((i) => i.id === t.id && i.state === 'live')) { store.del(THREAD_KEY); emit({ type: 'follow-up' }); } } catch { /* asked again at the next change */ }
}
async function askThread() {
  if (!isNew() || shownThread()) return;
  try { const { thread } = await api('/memory/greeting'); next = thread?.id && thread.text ? thread : null; if (next) emit({ type: 'follow-up' }); } catch { /* the usual greeting stands */ }
}
export const followUp = () => (isNew() && !isPrivate() && chatLock.status === 'open' ? shownThread() ?? heldThread() ?? next : null)?.text ?? null;
export function followUpSeen() {
  if (!isNew() || isPrivate() || shownThread()) return;
  const held = heldThread(), t = held ?? next;
  if (!t) return;
  store.set(THREAD_KEY, JSON.stringify({ id: t.id, text: t.text, conv: convId, day: today() }));
  if (held) return;
  api(`/memory/greeting/${encodeURIComponent(next.id)}/seen`, { method: 'POST' }).catch(() => {});
  next = null;
}
export const abort = () => send({ type: 'chat.abort', convId });
export const undoStep = (offer) => send({ type: 'computer.undo', convId, offer }); // the Undo button (undo-button.js)
export const replyGate = (id, decision, pin = '') => send({ type: 'gate.reply', id, decision, ...(pin ? { pin } : {}) }); // the PIN: only for a T3 approval
// Undo for a note the model saved (the server announces it to every client): the person's own call, through the router like any other.
export const forgetNote = (noteId) => send({ type: 'action.invoke', id: newId(), name: 'forget', args: { note: noteId } });
export function setTarget(target) {
  if (!isOnline() || target === state.target) return;
  state.target = target; // optimistic: the server confirms (target.changed) or answers with the real one (target.rejected)
  emit({ type: 'target', optimistic: true });
  send({ type: 'target.set', id: reqId(), target });
}
// How much JARVIS may do without asking. Accept edits and Bypass are admin actions: they need the owner's PIN from a phone.
export const setMode = (mode, pin = '') => send({ type: 'mode.set', mode, ...(pin ? { pin } : {}) });
export const patchChat = (id, patch) => api(`/conversations/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
export const getChat = (id) => api(`/conversations/${id}`);
export function newChat() {
  convId = store.get(NEW_KEY) || newId();
  if (!getDraft(convId).trim()) store.del(PRIVATE_KEY); // an ordinary chat, unless the words waiting in it were meant for a private one
  store.set(NEW_KEY, convId);
  store.set(CONV_KEY, convId);
  state.conv = { id: convId, title: '', messages: [], streaming: null };
  if (chatLock.supported) send({ type: 'chat.open', convId });
  emit({ type: 'conversation' });
  askThread();
}
const hello = (id) => send({ type: 'hello', convId: id, clientId: `phone-${Math.random().toString(36).slice(2, 8)}`, version: '1' });
// Opens a saved chat: the server's next snapshot (a `hello` with this id) carries its recent messages and any reply still being written.
export function openChat(id) {
  convId = id;
  store.set(CONV_KEY, id);
  state.conv = { id, title: '', messages: [], streaming: null };
  hello(id);
  emit({ type: 'conversation' });
}
export const listChats = async () => (await api('/conversations')).conversations ?? [];
// projects live on the server (the desktop keeps them there too), so the phone lists the same ones
export const listProjects = async () => (await api('/projects')).projects ?? [];
export const saveProjects = (projects) => api('/projects', { method: 'PUT', body: JSON.stringify({ projects }) });
export const deleteChat = async (id) => { await api(`/conversations/${id}`, { method: 'DELETE' }); setDraft(id, ''); };

// iOS suspends sockets in the background: come back to a live link.
function comeBack() {
  if (!wanted) return;
  if (!ws || ws.readyState > 1) { attempts = 0; connect(); return; }
  heard(); // a ping from before the page slept says nothing about now
  probe();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) comeBack(); });
window.addEventListener('online', comeBack);
window.addEventListener('pageshow', (e) => { if (e.persisted) comeBack(); }); // restored from the back-forward cache
setInterval(() => { if (!document.hidden) probe(); }, 25_000);
