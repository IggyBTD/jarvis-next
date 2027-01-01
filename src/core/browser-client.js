// The globe's data, from the server: it fetches the aircraft, because OpenSky refuses browser pages and the login stays on the PC.
import { getSettings } from './server-link.js';

async function ask(path, init = {}) {
  const s = getSettings();
  const base = s.url.trim().replace(/^ws/i, 'http').replace(/\/ws$/, '').replace(/\/+$/, '');
  return fetch(`${base}/api${path}`, { ...init, headers: { ...(init.headers ?? {}), authorization: `Bearer ${s.token}` } });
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
