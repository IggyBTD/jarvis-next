// Christmas: a layer over the interface that can be deleted whole (this folder, the one line that finds this file in src/main.js and
// src/nodes/main.js, tests/browser/christmas.test.js). This file is the switch: a row in Settings, Appearance, and the decision whether
// today is Christmas. Everything seen on the pages is in christmas.js and christmas.css, which are only fetched while it is on.
const KEY = 'jarvis.christmas'; // auto (nothing stored), on, off
const CHOICES = [['auto', 'Automatic'], ['on', 'On'], ['off', 'Off']];
const inSeason = (d) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6); // 1 December to 6 January

let choice = 'auto', stop = null, timer = 0;
try { choice = localStorage.getItem(KEY) ?? choice; } catch { /* storage blocked */ }
const wanted = () => choice === 'on' || (choice !== 'off' && inSeason(new Date()));

async function sync() {
  clearTimeout(timer);
  timer = setTimeout(sync, new Date().setHours(24, 0, 1, 0) - Date.now()); // JARVIS stays open for weeks: look again after midnight
  if (wanted()) {
    const { start } = await import('./christmas.js');
    if (wanted() && !stop) stop = start(); // it may have been switched off while the file was coming
  } else { stop?.(); stop = null; }
}
const run = () => sync().catch((e) => console.warn('[christmas]', e));

const row = Object.assign(document.createElement('div'), { className: 'set-row', id: 'christmas-row' });
row.innerHTML = `<div class="set-label">Christmas<span class="does">Automatic is 1 December to 6 January.</span></div>
  <div class="seg-theme" role="group" aria-label="Christmas">${CHOICES.map(([id, label]) => `<button type="button" data-christmas="${id}">${label}</button>`).join('')}</div>`;
const paint = () => row.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.christmas === choice)));
row.addEventListener('click', (e) => {
  const to = e.target.closest('button')?.dataset.christmas;
  if (!to) return;
  choice = to;
  try { localStorage.setItem(KEY, to); } catch { /* storage blocked */ }
  paint();
  run();
});
paint();
document.querySelector('[data-section="appearance"]')?.append(row);
document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); }); // the PC slept through midnight
run();
