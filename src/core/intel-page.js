// The Intel page's Playwright tab (classic design): the browser view, followed while that tab is in front. JARVIS's own window has real tabs, in
// the Browser panel: there this tab shows those.
import { browserView } from './browser-view.js';
import { activeIntelTab } from './intel-tabs.js';

const pane = document.getElementById('intel-pw');
let panel = null;
async function real() { if (!panel) { pane.replaceChildren(); panel = (await import('./panel-browser.js')).mount(pane); } panel.show(); }
const shown = window.jarvisTabs ? real : browserView(() => activeIntelTab() === 'playwright');
document.addEventListener('jarvis:intel-tab', (e) => { if (e.detail.tab === 'playwright') shown(); });
