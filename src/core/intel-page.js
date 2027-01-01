// The Intel page's Browser tab (classic design). In JARVIS's own window and with the server it shows the panel's browser (panel-browser.js);
// without the server, the old picture view (browser-view.js), made only when it is needed.
import { browserView } from './browser-view.js';
import { serverMode } from './server-link.js';
import { activeIntelTab } from './intel-tabs.js';

const pane = document.getElementById('intel-pw');
let panel = null;
async function real() { if (!panel) { pane.replaceChildren(); panel = (await import('./panel-browser.js')).mount(pane); } panel.show(); }
let old = null;
const shown = () => (window.jarvisTabs || serverMode() || panel ? real() : (old ??= browserView(() => activeIntelTab() === 'playwright'))());
document.addEventListener('jarvis:intel-tab', (e) => { if (e.detail.tab === 'playwright') shown(); });
