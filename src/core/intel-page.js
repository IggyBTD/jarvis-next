// The Intel page's Playwright tab (classic design): the browser view, followed while that tab is in front.
import { browserView } from './browser-view.js';
import { activeIntelTab } from './intel-tabs.js';

const shown = browserView(() => activeIntelTab() === 'playwright');
document.addEventListener('jarvis:intel-tab', (e) => { if (e.detail.tab === 'playwright') shown(); });
