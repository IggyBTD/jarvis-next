// The lock on the saved chats as this window sees it. The server decides and refuses (server/core/chat-lock.js); this shows the padlock,
// asks for the PIN and locks after 15 idle minutes. The window's key is made anew on every page load and never stored, so a reload is
// locked. status: 'unknown' until the server has said (nothing of the list is drawn), 'locked' or 'open'.
import { LOCKED_SAYS } from './server-link.js';

const IDLE_MS = 15 * 60_000;
export { LOCKED_SAYS };

export function createChatLock({ call, applies = () => true, chatId = () => '' }) { // call(path, init): an authenticated request under /api
  const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  let status = 'unknown', set = false, digits = 0, supported = false, turn = 0;
  let used = Date.now(), told = 0;
  const listeners = new Set();

  function update(next, has = set, n = digits) {
    if (next === status && has === set && n === digits) return;
    status = next; set = has; digits = n ?? 0;
    for (const cb of [...listeners]) { try { cb(status); } catch (e) { console.warn('[jarvis] chat lock listener failed:', e); } }
  }
  const post = (op, body = {}) => call(`/chat-lock/${op}`, { method: 'POST', body: JSON.stringify(body) });
  const took = (s) => update(s.locked ? 'locked' : 'open', !!s.set, s.digits);

  async function refresh() {
    if (!applies()) { update('open', false); return; }
    const mine = ++turn;
    try {
      let r = await call('/chat-lock');
      if (r.status === 404) { update('open', false); return; } // a server from before the lock
      if (r.ok && !supported) { supported = true; r = await call('/chat-lock'); } // again, now with the window's key
      if (!r.ok) return;
      const s = await r.json();
      if (mine === turn) took(s);
    } catch { /* not reachable: what was known stands */ }
  }
  function lock() {
    if (!set) return;
    turn += 1;
    update('locked');
    post('lock', { convId: chatId() }).catch(() => {});
  }
  async function unlock(pin) {
    let r, body;
    try { r = await post('unlock', { pin }); body = await r.json(); } catch { return { ok: false, error: 'The JARVIS server did not answer.' }; }
    if (!r.ok) return { ok: false, error: body.error ?? 'That did not work.', until: body.until };
    used = told = Date.now();
    turn += 1;
    took(body);
    return { ok: true };
  }
  async function setPin(current, pin) {
    let r, body;
    try { r = await post('pin', { ...(current ? { current } : {}), pin }); body = await r.json(); } catch { return { ok: false, error: 'The JARVIS server did not answer.' }; }
    if (!r.ok) return { ok: false, error: body.error ?? 'That did not work.', until: body.until };
    used = told = Date.now();
    turn += 1;
    took(body);
    return { ok: true };
  }

  const idle = () => status === 'open' && set && Date.now() - used > IDLE_MS;
  function active() {
    if (idle()) lock(); // the machine slept: the first key does not wake an open list
    used = Date.now();
    if (status === 'open' && set && used - told > 60_000) { told = used; post('touch').catch(() => {}); }
  }
  for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, active, true);
  setInterval(() => { if (idle()) lock(); }, 15_000)?.unref?.(); // a test without a browser must still end

  // The padlock, and after a press the PIN field in its place. reset(): the padlock again. ask(): the field, with the focus.
  function panel(icon) { // the icons are handed in: this module is also loaded without a browser (tools/tests)
    const el = (tag, props) => Object.assign(document.createElement(tag), props);
    const root = el('div', { className: 'lock-panel' });
    let asking = false;
    function reset() {
      asking = false;
      const b = el('button', { type: 'button', className: 'lock-btn', innerHTML: `${icon('lock', { size: 24 })}<span>Chats are locked</span>` });
      b.addEventListener('click', ask);
      root.replaceChildren(b);
    }
    function ask() {
      if (asking) { root.querySelector('input').focus(); return; }
      asking = true;
      const field = el('input', { type: 'password', className: 'lock-pin', inputMode: 'numeric', autocomplete: 'off', maxLength: 12, placeholder: 'PIN' });
      field.setAttribute('aria-label', 'PIN to unlock the chats');
      const says = el('p', { className: 'lock-says' });
      says.setAttribute('role', 'status');
      let busy = false;
      async function go() {
        if (busy) return;
        if (field.value.length < 4) { says.textContent = 'The PIN is 4 to 12 digits.'; return; }
        busy = true;
        const out = await unlock(field.value);
        busy = false;
        if (out.ok) { reset(); return; }
        field.value = '';
        const wait = Math.ceil(((out.until ?? 0) - Date.now()) / 60_000);
        says.textContent = wait > 0 ? `Too many wrong tries. Try again in ${wait} minute${wait === 1 ? '' : 's'}.` : out.error;
      }
      field.addEventListener('input', () => { if (field.value) says.textContent = ''; if (digits && field.value.length === digits) go(); });
      field.addEventListener('keydown', (e) => {
        e.stopPropagation(); // the app's own keys (stop, search, send) stay out of the PIN
        if (e.key === 'Enter') { e.preventDefault(); go(); } else if (e.key === 'Escape') { e.preventDefault(); reset(); root.querySelector('button').focus(); }
      });
      root.replaceChildren(el('span', { className: 'lock-mark', innerHTML: icon('lock', { size: 24 }) }), field, says);
      field.focus();
    }
    reset();
    return Object.assign(root, { reset, ask });
  }

  return {
    key,
    get status() { return status; },
    get set() { return set; },
    get supported() { return supported; },
    headers: () => (supported ? { 'x-jarvis-window': key } : {}),
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    refresh, lock, unlock, setPin, panel,
    away() { if (set) update('unknown'); }, // the link is down: a restarted server is locked
    forget() { supported = false; turn += 1; update('unknown', false); }, // another server
  };
}
