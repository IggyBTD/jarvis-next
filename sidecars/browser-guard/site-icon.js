// The own icon (favicon) of the site JARVIS's page is on, for the speech page. It comes from the site itself: no icon service is asked. Every
// connection is a tunnel through the pinned proxy of JARVIS's side (pin-proxy.js), and each address, redirects included, passes the guard's check
// first: a private address is refused twice. It is a request of its own, without cookies: Chrome would hold one of the page to the page's CSP, and
// Playwright's reads a whole answer whatever its size. The bytes are the site's: they are only ever shown as a picture, never logged, never given to the model.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

const MOST = 64 * 1024, TIME = 5000, HOPS = 4, KEEP = 100;
const DATA = /^data:image\/[\w.+-]+[;,]/i;

// The best first: a drawing or about 64 px, then the one for phones, then whatever there is, then /favicon.ico.
export function rank(links, origin) {
  const of = ({ rel, sizes, type, href }) => {
    const r = String(rel).toLowerCase().split(/\s+/), px = Math.max(0, ...String(sizes).split(/\s+/).map((s) => parseInt(s, 10) || 0));
    if (r.includes('icon')) return /svg/i.test(type) || /\.svg($|\?)/i.test(href) || /^any$/i.test(sizes) ? -1 : px >= 48 ? Math.abs(px - 64) : 2000 - px;
    return r.some((x) => /^apple-touch-icon/.test(x)) ? 1000 : null;
  };
  const list = links.filter((l) => typeof l?.href === 'string' && l.href.length < 100_000).map((l) => ({ href: l.href, at: of(l) })).filter((l) => l.at !== null).sort((a, b) => a.at - b.at);
  return [...new Set([...list.slice(0, 3).map((l) => l.href), `${origin}/favicon.ico`])];
}

// One address through the proxy: { to } for a redirect, { icon } for a picture that is small enough; anything else throws.
async function get(url, pin, signal) {
  const u = new URL(url), secure = u.protocol === 'https:', at = new URL(pin.url), place = `${u.hostname}:${u.port || (secure ? 443 : 80)}`;
  const socket = await new Promise((ok, no) => {
    const q = http.request({ host: at.hostname, port: at.port, method: 'CONNECT', path: place, agent: false, signal, headers: { host: place, 'proxy-authorization': `Basic ${Buffer.from(`${pin.username}:${pin.password}`).toString('base64')}` } });
    q.on('connect', (r, s) => { if (r.statusCode === 200) ok(s); else { s.destroy(); no(new Error('refused')); } });
    q.on('response', () => { q.destroy(); no(new Error('refused')); }); q.on('error', no); q.end();
  });
  try {
    return await new Promise((ok, no) => {
      socket.on('error', no);
      // no `agent` below, not even false: Node would then leave createConnection aside and connect by itself, past the proxy
      const over = () => (secure ? tls.connect({ socket, ...(net.isIP(u.hostname.replace(/^\[|\]$/g, '')) ? {} : { servername: u.hostname }) }) : socket);
      const q = (secure ? https : http).get(url, { createConnection: over, signal, headers: { accept: 'image/*', 'user-agent': 'Mozilla/5.0' } }, (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { try { ok({ to: new URL(r.headers.location, url).href }); } catch (e) { no(e); } return; }
        const type = /^\s*(image\/[\w.+-]+)/i.exec(r.headers['content-type'] ?? '')?.[1];
        if (r.statusCode !== 200 || !type || Number(r.headers['content-length']) > MOST) { no(new Error('not an icon')); return; }
        const parts = []; let size = 0;
        r.on('data', (c) => { size += c.length; if (size > MOST) no(new Error('too large')); else parts.push(c); });
        r.on('end', () => (size && r.complete ? ok({ icon: `data:${type.toLowerCase()};base64,${Buffer.concat(parts).toString('base64')}` }) : no(new Error('cut off')))); r.on('error', no);
      });
      q.on('error', no);
    });
  } finally { socket.destroy(); } // what was too large, or not wanted, is not read on
}

// allowed: the guard's check of an address. pin: the proxy of JARVIS's side as it is now.
export function createSiteIcons({ allowed, pin }) {
  const known = new Map(); // origin -> { icon, loading }: asked once, also when the site has none
  async function load(href) {
    if (/^data:/i.test(href)) return DATA.test(href) && href.length <= MOST ? href : null;
    const signal = AbortSignal.timeout(TIME);
    for (let i = 0, url = href; i < HOPS; i++) {
      if (!/^https?:/i.test(url) || !(await allowed(url)) || !pin()) return null;
      const r = await get(url, pin(), signal);
      if (r.icon) return r.icon;
      url = r.to;
    }
    return null;
  }
  async function find(page, origin) {
    await page.waitForLoadState('domcontentloaded', { timeout: TIME });
    let late; const page_ = page.evaluate(() => ({ origin: location.origin, links: [...document.querySelectorAll('link[rel]')].filter((l) => /icon/i.test(l.rel)).slice(0, 20).map((l) => ({ href: l.href, rel: l.rel, sizes: l.getAttribute('sizes') ?? '', type: l.type })) }));
    const said = await Promise.race([page_, new Promise((_, no) => { late = setTimeout(() => no(new Error('late')), TIME); })]).finally(() => clearTimeout(late));
    if (said.origin !== origin) throw new Error('moved on'); // the page went elsewhere meanwhile: its icon is not this site's
    for (const href of rank(Array.isArray(said.links) ? said.links : [], origin)) { const icon = await load(href).catch(() => null); if (icon) return icon; }
    return null;
  }
  // What the page's site is, with its icon once it is there. Asking is what fetches it.
  return function site(page) {
    let u = null;
    try { u = new URL(page.url()); } catch { /* no page */ }
    if (!u || !/^https?:$/.test(u.protocol)) return { host: null, icon: null, loading: false };
    let k = known.get(u.origin);
    if (!k) {
      k = { icon: null, loading: true };
      if (known.size >= KEEP) known.delete(known.keys().next().value);
      known.set(u.origin, k);
      find(page, u.origin).then((icon) => { k.icon = icon; }, () => { known.delete(u.origin); }).finally(() => { k.loading = false; }); // a page that did not answer is asked again next time
    }
    return { host: u.host.replace(/^www\./, ''), icon: k.icon, loading: k.loading };
  };
}
