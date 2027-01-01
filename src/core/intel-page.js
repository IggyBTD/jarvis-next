// The Intel page's Browser tab (classic design): the same browser as the panel's (panel-browser.js), made when it is first shown.
const pane = document.getElementById('intel-pw');
let panel = null;
async function shown() { if (!panel) { pane.replaceChildren(); panel = (await import('./panel-browser.js')).mount(pane); } panel.show(); }
document.addEventListener('jarvis:intel-tab', (e) => { if (e.detail.tab === 'playwright') shown(); });
