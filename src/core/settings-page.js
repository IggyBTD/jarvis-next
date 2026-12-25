// Settings: a menu of sections on the left, one section at a time beside it. The sections are the [data-section] blocks of the page, so a
// design without one (Classic has no Prompts) simply has no entry for it. The last one stays chosen; openSettings(id) goes straight to one.
import { icon } from '../icons/index.js';

const GROUPS = [
  [['models', 'Models', 'cpu'], ['prompts', 'Prompts', 'edit'], ['appearance', 'Appearance', 'sliders'], ['shortcuts', 'Shortcuts', 'terminal']],
  [['accounts', 'Accounts', 'plug'], ['lock', 'Chat lock', 'lock'], ['server', 'JARVIS server', 'wifi'], ['services', 'Services', 'system']],
];
const KEY = 'jarvis.settings.section';
const nav = document.getElementById('set-nav');
const page = document.getElementById('page-settings');
const panes = new Map([...page.querySelectorAll('[data-section]')].map((p) => [p.dataset.section, p]));
const buttons = new Map();
let shown = null;
export const currentSection = () => shown;

function show(id) {
  if (!panes.has(id)) id = 'models';
  const changed = shown !== id;
  shown = id;
  panes.forEach((p, k) => { p.hidden = k !== id; });
  buttons.forEach((b, k) => { if (k === id) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
  if (changed) page.scrollTop = 0;
  try { localStorage.setItem(KEY, id); } catch { /* storage blocked */ }
  document.dispatchEvent(new CustomEvent('jarvis:settings-section', { detail: { section: id } }));
}

for (const group of GROUPS) {
  const box = document.createElement('div');
  box.className = 'set-nav-group';
  for (const [id, label, ic] of group) {
    if (!panes.has(id)) continue;
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'set-nav-item', innerHTML: `${icon(ic, { size: 16 })}<span>${label}</span>` });
    b.dataset.to = id;
    b.addEventListener('click', () => show(id));
    buttons.set(id, b);
    box.append(b);
  }
  nav.append(box);
}
// up and down move through the menu, as in any list
nav.addEventListener('keydown', (e) => {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  const all = [...buttons.values()], i = all.indexOf(document.activeElement);
  if (!step || i < 0) return;
  e.preventDefault();
  all[Math.max(0, Math.min(all.length - 1, i + step))].focus();
});
document.addEventListener('jarvis:settings', (e) => show(e.detail.section));
let last = 'models';
try { last = localStorage.getItem(KEY) ?? last; } catch { /* storage blocked */ }
show(last);
