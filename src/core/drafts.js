// What is typed and not sent yet stays with its chat: it is put away when another chat opens and comes back with its own, after a reload
// too. Files stay with their chat as well, in memory only (attachments.js). A chat nothing was sent in yet has no place in the list, so it
// shares one draft with the next new chat (one for Chat, one for Code) and nothing typed there can get lost. chat-ui.js says which chat is open.
import { getConvId } from './server-link.js';
import { currentPage } from './whiteboard-mode.js';
import { hasAttachments, openQueue, renameQueue, forgetQueue } from './attachments.js';
import { toggleLatexMode } from './latex-mode.js';

const PREFIX = 'jarvis.draft.'; // + chat: { text, at }
const UNSENT = 'jarvis.unsent'; // the open conversation while nothing was sent in it, so a reload knows
const KEEP = 30;
const KEEP_MS = 30 * 24 * 3600_000;
const input = document.getElementById('hud-chat-input');

const texts = new Map(); // also holds them when storage is blocked or full
function put(key, text) {
  if (text) texts.set(key, text); else texts.delete(key);
  try {
    localStorage.removeItem(PREFIX + key);
    if (text) localStorage.setItem(PREFIX + key, JSON.stringify({ text, at: Date.now() }));
  } catch { /* storage blocked or full: lasts until the window closes */ }
}

// Read once at the start; drafts that are old, broken or too many go.
try {
  const found = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)).map((k) => { try { return { k, ...JSON.parse(localStorage.getItem(k)) }; } catch { return { k }; } });
  found.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).forEach(({ k, text, at }, i) => {
    if (i < KEEP && typeof text === 'string' && Date.now() - at < KEEP_MS) texts.set(k.slice(PREFIX.length), text); else localStorage.removeItem(k);
  });
} catch { /* storage blocked */ }

let open = null; // the open chat's id, null while nothing was sent in it
const keyOf = (id) => id ?? (currentPage() === 'code' ? 'new-code' : 'new-chat');
try { if (localStorage.getItem(UNSENT) !== getConvId()) open = getConvId(); } catch { /* storage blocked: the conversation is a new one every time */ }
let key = keyOf(open);
openQueue(key);

// from: the same words had this name before; null: another chat is on screen
function setOpen(id, from = null) {
  open = id;
  key = keyOf(id);
  try { if (id) localStorage.removeItem(UNSENT); else localStorage.setItem(UNSENT, getConvId()); } catch { /* storage blocked */ }
  document.dispatchEvent(new CustomEvent('jarvis:draft', { detail: { from, to: key } }));
}
export const newDraft = () => (open ? null : key); // 'new-chat' or 'new-code' while nothing was sent in the open chat
export const draftEmpty = () => !input.value.trim() && !hasAttachments();

// Another chat is on screen (null: a new one).
export function openDraft(id = null) {
  if (keyOf(id) === key) { setOpen(id); return; }
  const maths = input.classList.contains('latex-off'); // the maths pad holds one formula: it is put away as text, and stays on for an empty field
  if (maths) toggleLatexMode();
  setOpen(id);
  openQueue(key);
  input.value = texts.get(key) ?? '';
  input.dispatchEvent(new Event('input'));
  if (maths && !input.value) toggleLatexMode();
}

// The same chat, now known by another name (its first message went out, or the server says nothing was sent in it): what is on screen moves along.
export function renameDraft(id = null) {
  if (keyOf(id) === key) { setOpen(id); return; }
  if (!id && !input.value && !hasAttachments()) { openDraft(null); return; }
  put(key, '');
  setOpen(id, key);
  renameQueue(key);
  put(key, input.value);
}

// Words that were sent and did not arrive go back where they were typed: before what is in the field now, or, when that chat is not open, into
// its draft. id null: the chat they were to begin does not exist, so they wait in the new chat. Returns whether they are on screen.
export function returnDraft(id, text, { code = false } = {}) {
  const to = id ?? (code ? 'new-code' : 'new-chat');
  const join = (now) => [text, now].filter(Boolean).join('\n');
  if (to !== key) { put(to, join(texts.get(to))); return false; }
  input.value = join(input.value);
  input.dispatchEvent(new Event('input'));
  return true;
}

export function forgetDraft(id) { put(id, ''); forgetQueue(id); }

input.addEventListener('input', () => { if (input.value !== (texts.get(key) ?? '')) put(key, input.value); });
document.addEventListener('jarvis:page', () => { if (!open && ['chat', 'code', 'intel'].includes(currentPage())) openDraft(null); });
if (texts.has(key)) {
  input.value = texts.get(key);
  document.addEventListener('DOMContentLoaded', () => input.dispatchEvent(new Event('input')), { once: true }); // once every module listens: the field grows to its text
}
