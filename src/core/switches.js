// The internet switch, and the words for a microphone that did not open.
//
// internet: when off, JS-level fetches from this page to anything but this machine and the address it came from are refused, and a
// typed message tells the server to offer no web search or web fetch.
//
// Every future client in the page must go through window.fetch so the switch applies to it too.

const KEY = 'jarvis.switches';
const state = { internet: true };
const listeners = new Set();

try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  if (typeof saved.internet === 'boolean') state.internet = saved.internet;
} catch { /* storage unavailable: defaults */ }

const persist = () => {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* ignore */ }
};
const notify = () => listeners.forEach((cb) => cb({ ...state }));

export const getSwitches = () => ({ ...state });
export function onSwitchChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// --- fetch guard ---------------------------------------------------------
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  let url;
  try {
    url = new URL(typeof input === 'string' ? input : input.url, location.href);
  } catch {
    return nativeFetch(input, init);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return nativeFetch(input, init);
  if (url.origin === location.origin) return nativeFetch(input, init);
  if (!state.internet && !LOCAL_HOSTS.has(url.hostname)) {
    return Promise.reject(new TypeError('INTERNET ACCESS DISABLED'));
  }
  return nativeFetch(input, init);
};

export function setInternet(on) {
  state.internet = on;
  persist();
  notify();
}

// Why the microphone did not open, in words that say what to do.
export const micProblem = (e) => ({
  NotAllowedError: 'The microphone is blocked. Allow it in the site settings of this window and in Windows, then try again, or type instead.',
  NotFoundError: 'No microphone was found. Connect one and try again, or type instead.',
  NotReadableError: 'Another program is using the microphone. Close it and try again, or type instead.',
  InsecureContext: 'This address may not use the microphone. Open the app on the PC itself or over https, or type instead.',
}[e?.name] ?? `The microphone did not open: ${e?.message || e}`);
