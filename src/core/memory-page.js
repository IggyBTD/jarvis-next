// The Memory page of the desktop app: memory-book.js in the app's own page, with the server's data.
import { icon } from '../icons/index.js';
import { mountMemory } from './memory-book.js';
import { serverMode, serverFetch, onLink, isOnline, chatLock } from './server-link.js';
import { currentPage, openSettings } from './whiteboard-mode.js';
import { listSessions } from './sessions.js';
import { openSession } from './chat-list.js';
import { ask } from './ask.js';

const here = () => currentPage() === 'memory';
let sessions = [];
async function api(path, init) {
  let r;
  try { r = await serverFetch(path, init); } catch { throw new Error('The JARVIS server did not answer.'); }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || `The server said ${r.status}.`);
  return body;
}
const book = mountMemory(document.getElementById('memory-root'), {
  api,
  ask,
  blocked: () => (serverMode() ? null : { title: 'The memory lives on the JARVIS server', text: 'Turn the server on in Settings to see what JARVIS remembers, to correct it or to have him forget it.', label: 'Open Settings', fn: () => openSettings('server') }),
  chats: async () => { sessions = await listSessions(); return sessions; },
  openChat: (id) => { const s = sessions.find((x) => x.id === id); if (s) openSession(s); },
  say: (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } })),
});

// The diary quotes the chats: while they are locked the page is its heading and the padlock.
const lockPane = chatLock.panel(icon);
const root = document.getElementById('memory-root');
function show() {
  const open = chatLock.status === 'open';
  root.classList.toggle('is-locked', !open);
  if (chatLock.status !== 'locked') lockPane.remove();
  else if (!lockPane.isConnected) { lockPane.reset(); root.append(lockPane); }
  if (open) book.load();
}
chatLock.onChange(() => { if (here()) show(); else root.classList.toggle('is-locked', chatLock.status !== 'open'); });
let was = false;
document.addEventListener('jarvis:page', () => { if (here()) show(); else if (was) book.leave(); was = here(); });
let timer = 0;
const soon = () => { clearTimeout(timer); timer = setTimeout(() => { if (here()) show(); }, 300); };
onLink((e) => { if (['memory.changed', 'memory.added', 'memory.removed', 'settings'].includes(e.type) || (e.type === 'status' && isOnline())) soon(); });
