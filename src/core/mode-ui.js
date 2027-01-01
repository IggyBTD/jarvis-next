// The permission mode, as plain text under the input (every page): Auto, Manual, Accept edits, Plan, Bypass
// permissions. It looks like text until you hover it (then a button outline); a click opens the five modes. The server holds and enforces the
// mode (opencode-bridge.js) and tells every app.
import { MODES, DEFAULT_MODE, MODE_LABELS, MODE_HINTS } from '../../shared/permission-modes.js';
import { state, onLink, isOnline, setPermissionMode } from './server-link.js';

const chip = document.getElementById('mode-chip');
const menu = document.getElementById('mode-menu');
export const getMode = () => (MODES.includes(state.permissionMode) ? state.permissionMode : DEFAULT_MODE);
let before = DEFAULT_MODE; // the mode Plan was switched on from, to go back to

function paint() {
  const now = getMode();
  chip.textContent = MODE_LABELS[now];
  chip.title = `Permissions: ${MODE_HINTS[now]}`;
  chip.dataset.mode = now;
  menu.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.mode === now)));
}
// Resolves to whether the mode holds now. That is the server's word, never this window's guess: it can refuse (no PIN, a device that may
// not), and what is sent next must not run under the old mode.
export function setMode(m) {
  const was = getMode();
  if (m === 'plan' && was !== 'plan') before = was;
  if (was === m) return Promise.resolve(true);
  if (!isOnline()) return Promise.resolve(false);
  return new Promise((done) => {
    let timer = 0;
    const off = onLink((e) => { if (e?.type === 'mode' || e?.type === 'server-error' || e?.type === 'status') end(); });
    const end = () => { clearTimeout(timer); off(); paint(); done(state.permissionMode === m); };
    timer = setTimeout(end, 4000);
    setPermissionMode(m);
  });
}
/** /plan and /plan off (chat-ui.js): off goes back to the mode it was switched on from. */
export const planOnly = (on) => (on ? setMode('plan') : getMode() === 'plan' ? setMode(before) : Promise.resolve(true));

// Shift+Tab in the message box (dock-ui.js): Auto, Manual, Plan, then back to Auto. Accept edits and Bypass stay one click away.
const CYCLE = ['auto', 'manual', 'plan'];
export function cycleMode() {
  const next = CYCLE[(CYCLE.indexOf(getMode()) + 1) % CYCLE.length];
  menu?.querySelector(`[data-mode="${next}"]`)?.click();
}
const setMenu = (open) => {
  menu.hidden = !open;
  chip.setAttribute('aria-expanded', String(open));
  if (!open) return;
  menu.dataset.dir = 'up';
  if (menu.offsetHeight > chip.getBoundingClientRect().top - 16) menu.dataset.dir = 'down';
};

if (chip && menu) {
  menu.replaceChildren(...MODES.map((m) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'matrix-btn' });
    b.dataset.mode = m;
    b.setAttribute('role', 'menuitem');
    b.append(Object.assign(document.createElement('span'), { className: 'm-name', textContent: MODE_LABELS[m] }), Object.assign(document.createElement('span'), { className: 'm-sub', textContent: MODE_HINTS[m] }));
    b.addEventListener('click', () => {
      setMode(m); setMenu(false);
    });
    return b;
  }));
  chip.addEventListener('click', () => setMenu(menu.hidden));
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !e.target.closest('#mode-wrap')) setMenu(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { setMenu(false); chip.focus(); } });
  onLink((e) => { if (e?.type === 'mode' || e?.type === 'state') paint(); });
  paint();
}
