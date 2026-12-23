// The icons of the websites JARVIS has open, for the speech page. They are the sites' own, fetched by his guarded browser from the page it is
// on (sidecars/browser-guard/site-icon.js); nothing is asked elsewhere. Asked for when he uses the browser, so the Browser tab need not be open.
// The bytes are the site's: they may only go into the src of an <img>.
import { onLink, serverFetch } from './server-link.js';

const MOST = 90_000, KEEP = 40; // 64 KB as base64
const icons = new Map(), listeners = new Set();
let site = null, timer = 0, turn = 0;

const plain = (host) => String(host ?? '').toLowerCase().replace(/^www\./, '');
export const siteIcon = (host) => icons.get(plain(host)) ?? null; // a data URL
export const onSiteIcon = (cb) => { listeners.add(cb); return () => listeners.delete(cb); }; // cb(host)
export const modelSite = () => site; // the site of JARVIS's own front tab, as of the last thing he did there

function keep(host, icon) {
  if (typeof icon !== 'string' || icon.length > MOST || !/^data:image\/[\w.+-]+[;,]/i.test(icon)) return;
  icons.delete(host);
  if (icons.size >= KEEP) icons.delete(icons.keys().next().value);
  icons.set(host, icon);
  for (const cb of [...listeners]) { try { cb(host); } catch (e) { console.warn('[jarvis] site icon listener failed:', e); } }
}
async function ask(left = 8) {
  clearTimeout(timer);
  const mine = ++turn;
  const j = await serverFetch(`/browser/site?have=${icons.has(site) ? encodeURIComponent(site) : ''}`).then((r) => (r.ok ? r.json() : null)).catch(() => null); // the icon we have is not sent again
  if (mine !== turn || !j) return;
  site = typeof j.host === 'string' && /^[\w.:[\]-]{1,253}$/.test(j.host) ? plain(j.host) : null;
  if (site) keep(site, j.icon);
  if (j.loading && left) timer = setTimeout(ask, 700, left - 1);
}
onLink((e) => {
  if (/^tool\.(call|result)$/.test(e.type) && /^browser_/.test(e.name)) ask();
  else if (e.type === 'resume') ask(); // connected in the middle of a reply
  else if (e.type === 'target') { turn++; clearTimeout(timer); site = null; } // another computer, another browser
});
