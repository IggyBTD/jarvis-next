// The offline shell. Once a device has opened JARVIS over HTTPS (or on localhost) it keeps the app's own files, so the app still opens
// when the PC is off or asleep and says it is not connected, instead of the browser's "cannot open the page". It caches only this
// origin's static files (the built app, the starter's launcher page): never /api, /ws, /health or /start, and no response that is not a
// plain 200. Nothing in those files is secret (tokens live in localStorage, never in a file or an address).
// __BUILD__ is replaced at build time (vite.config.js) so a new build changes this file and the browser installs the new shell.
const BUILD = '__BUILD__';
const CACHE = `jarvis-shell-${BUILD}`;
const NEVER = /^\/(api|v1|health|ws|start)(\/|$)/;
const HASHED = /\/assets\/.+-[\w-]{8}\.\w+$/; // Vite names: the content is in the name, so a cached copy never goes stale
const WAIT_MS = 4000; // a PC that is off hangs a connection instead of refusing it: after this the saved page is used

const NOT_CONNECTED = '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>JARVIS</title><body style="font:16px/24px system-ui,sans-serif;display:grid;place-content:center;min-height:100vh;margin:0;text-align:center;padding:24px"><h1 style="font-size:20px;margin:0 0 8px">Not connected to the server</h1><p style="margin:0;opacity:.7">The page has not been saved on this device yet. Open JARVIS once while the PC is on.</p>';

const plain = (res) => res.status === 200 && res.type === 'basic';
// The server answers a file it does not have with the app's page: saved under that file's name, a script would fail on every visit.
const stray = (url, res) => /\.(?!html$)\w+$/.test(new URL(url, self.location.origin).pathname) && /^text\/html/.test(res.headers.get('content-type') ?? '');
const keepable = (url, res) => plain(res) && !stray(url, res);

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    let list = [];
    try { list = await (await fetch('/sw-precache.json', { cache: 'no-store' })).json(); } catch { /* no list (dev server): the shell fills as pages are used */ }
    // all of it or nothing: a failed install leaves the shell that was there, with its files
    await Promise.all(list.map(async (u) => {
      const res = await fetch(new Request(u, { cache: 'reload' }));
      if (!keepable(u, res)) throw new Error(`could not save ${u}`);
      await cache.put(u, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('jarvis-shell-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

async function page(req) {
  const cache = await caches.open(CACHE);
  const url = new URL(req.url);
  const key = url.origin + url.pathname; // the launcher adds ?t=... to every address
  try {
    const res = await withTimeout(fetch(req), WAIT_MS);
    if (plain(res)) cache.put(key, res.clone());
    return res;
  } catch {
    return (await cache.match(key)) ?? (await cache.match(`${url.origin}/`)) ?? new Response(NOT_CONNECTED, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8' } });
  }
}

async function asset(req) {
  const cache = await caches.open(CACHE);
  const saved = await cache.match(req);
  const hit = saved && !stray(req.url, saved) ? saved : null;
  if (hit && HASHED.test(new URL(req.url).pathname)) return hit;
  const net = fetch(req).then((res) => { if (keepable(req.url, res)) cache.put(req, res.clone()); return res; });
  if (!hit) return net;
  net.catch(() => {}); // refreshed for next time; the saved copy answers now
  return hit;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.has('range') || url.origin !== self.location.origin || NEVER.test(url.pathname) || url.pathname === '/sw.js' || url.pathname === '/sw-precache.json') return;
  e.respondWith(req.mode === 'navigate' ? page(req) : asset(req));
});
