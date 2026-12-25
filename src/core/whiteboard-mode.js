// Page router and workspace switch. Replaces the old full-window "whiteboard mode".
// Pages: chat, code, artifacts, settings (body[data-page]); jarvis is the full window of jarvis-mode.js. The old names are kept because chat-ui,
// actions, commands and shortcuts call them: "whiteboard mode" now means "the workspace beside
// the chat is shown" (body.ws-off when hidden).
export const PAGES = ['chat', 'code', 'jarvis', 'intel', 'chats', 'projects', 'artifacts', 'memory', 'scheduled', 'accounts', 'settings'];

let page = 'chat';
let wsOn = true;
try { wsOn = localStorage.getItem('jarvis.ws') !== 'off'; } catch { /* storage blocked */ }
document.body.classList.toggle('ws-off', !wsOn);

export const currentPage = () => page;
let before = 'chat'; // the page Settings was opened from: closing Settings goes back to it

export function setPage(next) {
  if (next === 'accounts') { openSettings('accounts'); return; } // a section of Settings
  if (!PAGES.includes(next) || next === page) return;
  if (page !== 'settings') before = page;
  page = next;
  document.body.dataset.page = next;
  document.dispatchEvent(new CustomEvent('jarvis:page', { detail: { page: next } }));
}

// The settings button and Ctrl+, open Settings and close it again.
export const toggleSettings = () => setPage(page === 'settings' ? before : 'settings');
// Straight to one section (settings-page.js): models, prompts, appearance, shortcuts, accounts, server or services.
export function openSettings(section) {
  setPage('settings');
  document.dispatchEvent(new CustomEvent('jarvis:settings', { detail: { section } }));
}

export const isWhiteboardMode = () => wsOn;
export function setWorkspaceShown(on) {
  if (on === wsOn) return;
  wsOn = on;
  document.body.classList.toggle('ws-off', !on);
  try { localStorage.setItem('jarvis.ws', on ? 'on' : 'off'); } catch { /* storage blocked */ }
  document.dispatchEvent(new CustomEvent('jarvis:workspace', { detail: { shown: on } }));
}
export const enterWhiteboardMode = () => { setWorkspaceShown(true); if (page !== 'chat' && page !== 'code') setPage('chat'); };
export const exitWhiteboardMode = () => setWorkspaceShown(false);
