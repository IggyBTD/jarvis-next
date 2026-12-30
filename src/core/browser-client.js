// The one place in the page that talks to the server about the browser and the globe's data. The server drives the guarded browser of the
// active computer (sidecars/browser-guard) and fetches the aircraft (OpenSky refuses browser pages, and the login stays on the PC).
import { getSettings } from './server-link.js';

async function ask(path, init = {}) {
  const s = getSettings();
  const base = s.url.trim().replace(/^ws/i, 'http').replace(/\/ws$/, '').replace(/\/+$/, '');
  return fetch(`${base}/api${path}`, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${s.token}` } });
}

async function post(body) {
  const res = await ask('/browser/do', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
  return res.json();
}

export const openUrl = (url) => post({ type: 'navigate', url });
export const doAction = post;
// The current page as an object URL (the caller revokes it); undefined when nothing changed; null when no page is open.
let tag = '';
export async function shot() { // unchanged pictures answer 304 and cost nothing
  const r = await ask('/browser/shot', { headers: tag ? { 'if-none-match': tag } : {}, cache: 'no-store' });
  if (r.status === 304) return undefined;
  if (r.status !== 200) { tag = ''; return null; } // the view goes blank: the next picture has to come again
  tag = r.headers.get('etag') ?? '';
  return { src: URL.createObjectURL(await r.blob()), url: decodeURIComponent(r.headers.get('x-url') ?? ''), title: '' };
}

// Aircraft for the OSINT map. `mine`: only the airlines in the watch list.
export async function aircraft(force = false, since = 0, mine = true) {
  const res = await ask(`/osint/aircraft?since=${since}&mode=${mine ? 'watch' : 'all'}&watch=${mine ? 1 : 0}${force ? '&force=1' : ''}`);
  if (!res.ok) throw new Error(`Aircraft data: the server answered ${res.status}`);
  return res.json();
}

export async function osintWatch() {
  return (await ask('/osint/watch')).json();
}
export async function osintLoginStatus() {
  return (await ask('/osint/opensky')).json();
}
// An OpenSky API client (id and secret). Empty strings remove the saved login.
export async function osintLogin(clientId, clientSecret) {
  const res = await ask('/osint/opensky', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `The server answered ${res.status}`);
  return data;
}
