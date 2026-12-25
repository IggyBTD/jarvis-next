// The Memory page of the desktop app: memory-book.js in the app's own page, with the server's data.
import { mountMemory } from './memory-book.js';
import { serverMode, serverFetch, onLink, isOnline } from './server-link.js';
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

let was = false;
document.addEventListener('jarvis:page', () => { if (here()) book.load(); else if (was) book.leave(); was = here(); });
let timer = 0;
const soon = () => { clearTimeout(timer); timer = setTimeout(() => { if (here()) book.load(); }, 300); };
onLink((e) => { if (['memory.changed', 'memory.added', 'memory.removed', 'settings'].includes(e.type) || (e.type === 'status' && isOnline())) soon(); });
