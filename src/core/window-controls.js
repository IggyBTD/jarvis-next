// Custom title-bar buttons, for a window without a frame: JARVIS's own on Windows (window/src/main.rs, which gives the page `window.ipc`) and the
// Tauri desktop app on Windows and Linux (decorations=false in tauri.conf.json).
// A Mac has its own title bar whatever app it runs in (tauri.macos.conf.json turns the frame on there), and a browser or an installed web
// app has the browser's own, so in those the buttons are not shown at all (shell.css reads html[data-shell] and html[data-os]).
const root = document.documentElement;
const tauri = !!window.__TAURI_INTERNALS__;
const own = !tauri && !!window.ipc;
const mac = /Mac|iPhone|iPad/.test(navigator.userAgent);
root.dataset.shell = tauri ? 'tauri' : own ? 'own' : 'browser';
root.dataset.os = mac ? 'mac' : 'other';
const maxBtn = document.getElementById('win-max');

function showMaximized(on) {
  root.classList.toggle('win-maximized', on);
  maxBtn.classList.toggle('is-maximized', on);
  maxBtn.title = on ? 'Restore' : 'Maximize';
  maxBtn.setAttribute('aria-label', maxBtn.title);
}

// what the three buttons do, by window
let act = () => {};
for (const what of ['min', 'max', 'close']) document.getElementById(`win-${what}`).addEventListener('click', () => act(what));

if (own) {
  act = (what) => window.ipc.postMessage(what);
  window.addEventListener('jarvis:window', (e) => showMaximized(e.detail.maximized));
  act('state');
  // the strips move the window (the same mark as Tauri's: only the strip itself, not what stands on it); twice maximizes
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !e.target.hasAttribute?.('data-tauri-drag-region')) return;
    e.preventDefault();
    act(e.detail === 2 ? 'max' : 'drag');
  });
  for (const edge of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
    const grip = Object.assign(document.createElement('div'), { className: 'win-edge' });
    grip.dataset.edge = edge;
    grip.addEventListener('mousedown', (e) => { if (e.button === 0) { e.preventDefault(); act(edge); } });
    document.body.append(grip);
  }
}

if (tauri) {
  import('@tauri-apps/api/window').then(async ({ getCurrentWindow }) => {
    const win = getCurrentWindow();
    const sync = async () => showMaximized(await win.isMaximized());
    const run = { min: () => win.minimize(), max: async () => { await win.toggleMaximize(); await sync(); }, close: () => win.close() };
    act = (what) => run[what]().catch((e) => console.warn('[jarvis] window control failed:', e));
    // Belt and braces: the config already turns the native title bar off; this makes sure of it for any window it did not reach.
    if (!mac) win.setDecorations(false).catch(() => {});
    win.onResized(sync); // also from the keyboard (Win+Up) or snapping
    sync();
  }).catch((e) => console.warn('[jarvis] window controls failed:', e));
}
