// Privacy switches: microphone, internet access, network link.
//
// internet: when off, JS-level fetches to anything but this machine are refused.
// link:     when off, ALL JS-level fetches are refused (including LM Studio), so
//           JARVIS is fully cut off. Telemetry runs in Rust and is not affected.
// mic:      when on, the microphone is really opened; when off, every track is
//           stopped so the OS mic indicator goes out. Always starts off.
//
// Every future client (browser, Gmail, ...) must go through window.fetch so
// these switches apply to it too.

const KEY = 'jarvis.switches';
const state = { mic: false, internet: true, link: true };
const listeners = new Set();
let micStream = null;

try {
  const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}');
  if (typeof saved.internet === 'boolean') state.internet = saved.internet;
  // the network link is always on: there is no button to cut it any more, so an old saved "cut" is ignored
} catch { /* storage unavailable: defaults */ }

const persist = () => {
  try { localStorage.setItem(KEY, JSON.stringify({ internet: state.internet, link: state.link })); } catch { /* ignore */ }
};
const notify = () => listeners.forEach((cb) => cb({ ...state }));

export const getSwitches = () => ({ ...state });
export function onSwitchChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

// --- fetch guard ---------------------------------------------------------
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const INTERNAL_HOSTS = /(^|\.)(ipc|tauri|asset)\.localhost$/;

const nativeFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  let url;
  try {
    url = new URL(typeof input === 'string' ? input : input.url, location.href);
  } catch {
    return nativeFetch(input, init);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return nativeFetch(input, init);
  if (INTERNAL_HOSTS.test(url.hostname) || url.origin === location.origin) return nativeFetch(input, init);
  if (!state.link) return Promise.reject(new TypeError('NETWORK LINK DISABLED'));
  if (!state.internet && !LOCAL_HOSTS.has(url.hostname)) {
    return Promise.reject(new TypeError('INTERNET ACCESS DISABLED'));
  }
  return nativeFetch(input, init);
};

// --- setters -------------------------------------------------------------
export function setInternet(on) {
  state.internet = on;
  persist();
  notify();
}

export function setLink(on) {
  state.link = on;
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

// Opening takes a while (the permission prompt), so what was asked last is kept: one request at a time, and "off" while it is opening
// means the tracks are stopped the moment they arrive. A second request would leave a stream nobody can stop.
let wanted = false;
let opening = null;
export function setMic(on) {
  wanted = on;
  if (!on) {
    if (state.mic) {
      micStream?.getTracks().forEach((t) => t.stop());
      micStream = null;
      state.mic = false;
      notify();
    }
    return Promise.resolve();
  }
  if (state.mic) return Promise.resolve();
  return opening ??= (async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true }); // throws if denied
      if (!wanted) { stream.getTracks().forEach((t) => t.stop()); return; }
      micStream = stream;
      state.mic = true;
      notify();
    } catch (e) {
      if (wanted) throw e; // switched off meanwhile: there is nothing to tell
    } finally {
      opening = null;
    }
  })();
}

// Future STT reads the live stream from here; null while the mic is off.
export const getMicStream = () => micStream;
