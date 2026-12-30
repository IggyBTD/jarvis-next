// A private chat: JARVIS never learns from it and never finds it again (docs/memory-design.md). It is chosen before the first message, with
// the button in the title strip; the server keeps it from then on. Until then the choice belongs to the unsent words: it stays with the
// draft (drafts.js), through a reload and when a message is given back, so words meant for a private chat never end up in an ordinary one.
import { serverMode, state, onLink, getConvId } from './server-link.js';
import { newDraft, draftEmpty } from './drafts.js';
import { shownThread } from './greet.js';

const KEY = 'jarvis.private'; // the drafts ('new-chat', 'new-code') that begin a private chat
const chosen = new Set((() => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } })());
const known = new Set(); // private chats, from the server or sent from this window
const button = document.getElementById('head-private');
const mark = document.getElementById('chat-private');

export const isPrivate = () => (newDraft() ? chosen.has(newDraft()) : known.has(getConvId()));
// What goes with the first message of a chat, typed or said; nothing with the later ones.
export function opening() {
  if (!serverMode() || !newDraft()) return {};
  if (isPrivate()) return { private: true };
  const thread = shownThread();
  return thread ? { thread: thread.id } : {};
}
function choose(key, on) {
  if (on) chosen.add(key); else chosen.delete(key);
  try { if (chosen.size) localStorage.setItem(KEY, JSON.stringify([...chosen])); else localStorage.removeItem(KEY); } catch { /* storage blocked: lasts until the window closes */ }
  paint();
}
export const keepPrivate = (code) => choose(code ? 'new-code' : 'new-chat', true); // its first message came back
export const isPrivateChat = (id) => known.has(id);
export function knownPrivate(ids) { for (const id of ids) known.add(id); paint(); }

let seen = '';
function paint() {
  const on = serverMode() && isPrivate();
  button.hidden = !serverMode() || !newDraft();
  button.setAttribute('aria-pressed', String(on));
  mark.hidden = !on;
  const now = `${on} ${getConvId()}`;
  if (now !== seen) { seen = now; document.dispatchEvent(new CustomEvent('jarvis:private')); }
}
button.addEventListener('click', () => { choose(newDraft(), !isPrivate()); document.getElementById('hud-chat-input').focus(); });
document.addEventListener('jarvis:draft', ({ detail: { from, to } }) => { // from: the new chat became a saved one, or the other way round
  if (from?.startsWith('new-') && !to.startsWith('new-') && chosen.has(from)) { known.add(to); choose(from, false); }
  else if (from && !from.startsWith('new-') && to.startsWith('new-') && known.delete(from)) choose(to, true);
  else paint();
});
// New chat: an ordinary one, unless the words waiting in it were meant for a private one.
document.addEventListener('jarvis:cleared', () => setTimeout(() => { if (newDraft() && draftEmpty()) choose(newDraft(), false); }));
onLink((e) => {
  if (e.type === 'state' && state.conversation.private) known.add(state.conversation.id);
  if (['state', 'settings'].includes(e.type)) paint();
});
paint();
