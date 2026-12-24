// While the person has lent JARVIS a tab of the JARVIS window: a quiet chip above the message box that says so, with an x to take the tab back, and a
// placeholder that says where to talk about it. The loan is the window's and not one chat's, so the chip follows what the window says of its tabs
// (jarvis:web, window/src/tabs.rs). Lending opens the chat and puts the cursor in the box.
import { hasTabs, tell } from './panel-web.js';
import { currentPage, setPage, setWorkspaceShown } from './whiteboard-mode.js';
import { onLink, serverFetch } from './server-link.js';
import { hostOf } from './brands.js';
import { el } from './panel-ui.js';
import { icon } from '../icons/index.js';

const input = document.getElementById('hud-chat-input'), usual = input.placeholder;
const text = el('span', { className: 'lc-text' }), sign = el('span', { className: 'lc-ico', ariaHidden: 'true' });
const x = el('button', { type: 'button', className: 'lc-x', title: 'Take this tab back. JARVIS stops there at once', ariaLabel: 'Take this tab back', innerHTML: icon('close', { size: 16 }) });
const chip = el('div', { id: 'lent-chip', hidden: true, role: 'status' }, sign, text, x);
document.getElementById('composer-card').prepend(chip);
x.addEventListener('click', () => { tell('take', { tab: now.id }); input.focus(); });

let last = null; // what the window said last
let now = null; // the lent tab the chip is about: { id, host }
let front = null; // the lent tab in view, as the helper was told
function paint() {
  const tabs = last?.tabs ?? [], lent = hasTabs() ? tabs.filter((t) => t.lent) : [];
  const t = lent.find((l) => l.id === last.shown) ?? lent.find((l) => l.id === now?.id) ?? lent[0], was = now;
  now = t ? { id: t.id, host: hostOf(t.url) || was?.host || 'This tab' } : null;
  chip.hidden = !now; input.placeholder = now ? 'Ask JARVIS about this tab' : usual;
  if (now) { text.textContent = `${now.host}, lent to JARVIS`; if (sign.dataset.src !== t.icon) { sign.dataset.src = t.icon; sign.replaceChildren(...(t.icon ? [el('img', { src: t.icon, alt: '' })] : [])); if (!t.icon) sign.innerHTML = icon('globe', { size: 16 }); } }
  // of several lent tabs he works in the one the person looks at
  if (lent.length > 1 && t.id === last.shown && front !== t.id) serverFetch('/browser/do', { method: 'POST', body: JSON.stringify({ type: 'lent', show: t.id }) }).catch(() => {});
  front = t?.id ?? null;
  return { was, tabs };
}
window.addEventListener('jarvis:web', ({ detail: m }) => {
  if (m.type !== 'state') return;
  const first = !last; last = m;
  const { was, tabs } = paint();
  if (now && !was && !first) { // lent just now
    if (!['chat', 'code'].includes(currentPage())) setPage('chat');
    if (matchMedia('(max-width: 1100px)').matches) setWorkspaceShown(false); // there the panel lies over the conversation
    tell('focus'); input.focus();
  }
  if (was && !now) {
    const t = tabs.find((o) => o.id === was.id);
    document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text: !t ? `The ${was.host} tab was closed.` : hostOf(t.url) !== was.host ? `The tab left ${was.host}, so it is yours alone again.` : `The ${was.host} tab is yours alone again.` } }));
  }
});
// the page was loaded anew while a tab is lent, or JARVIS changed computers: ask once, then draw what is known
let asked = false;
onLink(() => { if (!asked && hasTabs()) { asked = true; tell('hello'); } if (last && !!now !== (hasTabs() && last.tabs.some((t) => t.lent))) paint(); });
