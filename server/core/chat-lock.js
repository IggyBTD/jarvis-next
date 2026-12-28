// The lock on the saved chats (docs/decisions.md C-06). data/chat-lock.json keeps a salted scrypt hash of the PIN, with the same limit on
// wrong tries as the owner's PIN (devices.js). No file: no lock. Being unlocked is kept here in memory only, for one window of one device:
// it ends on Lock, after 15 idle minutes, when the page is loaded anew (it makes a new window key) and when the server restarts.
// While locked a window reaches one chat only, its own: the one it has open or has just begun.
// ponytail: a window's first `hello` names its own chat and is believed (the reload case). Chat ids are random and every list of them is
// locked; give windows a server-issued key kept across reloads if that is ever not enough.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonAtomic } from '../../shared/util.js';
import { pinHash, tryPin } from './devices.js';

export const PIN_RE = /^\d{4,12}$/;
export const IDLE_MS = 15 * 60_000;
export const WINDOW_RE = /^[\w-]{22,64}$/;
const MAX_WINDOWS = 500;
const BAD_PIN = 'The PIN is 4 to 12 digits.';

export function createChatLock({ dataDir, now = Date.now, scryptN = 32768 }) {
  const file = path.join(dataDir, 'chat-lock.json');
  const windows = new Map(); // device + window key -> { own, until, hash }

  // null: no lock. A file that cannot be read locks and lets nobody in (scripts/chat-lock.js writes a new one).
  function load() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? null : { broken: true }; }
    try { const s = JSON.parse(text); return typeof s?.hash === 'string' ? s : { broken: true }; } catch { return { broken: true }; }
  }
  function write(pin) {
    const salt = crypto.randomBytes(16).toString('hex');
    const s = { salt, hash: pinHash(pin, salt, scryptN).toString('hex'), N: scryptN, digits: pin.length, fails: 0, locks: 0, lockedUntil: 0 };
    writeJsonAtomic(file, s, 0o600);
    return s;
  }
  // { ok, reason, until }: the PIN against the stored one, counting wrong tries
  function check(pin) {
    const s = load();
    if (!s || s.broken) return { ok: false, reason: s ? 'The lock file is damaged. Set a new PIN with scripts/chat-lock.js on the PC.' : 'No PIN is set.' };
    const out = tryPin(s, pin, now());
    writeJsonAtomic(file, s, 0o600);
    return out.ok ? out : { ok: false, reason: s.lockedUntil > now() ? 'Too many wrong tries.' : 'Wrong PIN.', until: s.lockedUntil > now() ? s.lockedUntil : 0 };
  }

  function who(principal, key) {
    const id = `${principal?.deviceId ?? ''}\n${key}`;
    let w = windows.get(id);
    if (!w) {
      if (windows.size >= MAX_WINDOWS) windows.delete(windows.keys().next().value);
      w = { key: String(key), own: null, until: 0, hash: '' };
    } else windows.delete(id); // put back as the newest: at the limit the window unused for longest goes, never the one that is open
    windows.set(id, w);
    return w;
  }
  const isOpen = (w, s) => !!w && !s.broken && w.hash === s.hash && w.until > now();
  const locked = (w) => { const s = load(); return !!s && !isOpen(w, s); };

  return {
    who, locked,
    status(w) { const s = load(); return { set: !!s, locked: !!s && !isOpen(w, s), ...(s?.digits ? { digits: s.digits } : {}) }; },
    unlock(w, pin) {
      if (!WINDOW_RE.test(w.key)) return { ok: false, reason: 'This window cannot be unlocked. Load the page anew.' };
      const out = check(pin);
      if (out.ok) Object.assign(w, { until: now() + IDLE_MS, hash: load().hash });
      return out;
    },
    lock(w) { w.until = 0; },
    touch(w) { const s = load(); if (s && isOpen(w, s)) w.until = now() + IDLE_MS; },
    // pin null removes the lock. current: needed when there is one.
    setPin(w, { current, pin }) {
      if (pin !== null && !(typeof pin === 'string' && PIN_RE.test(pin))) return { ok: false, reason: BAD_PIN };
      if (load()) { const out = check(current); if (!out.ok) return out; }
      if (pin === null) fs.rmSync(file, { force: true });
      else Object.assign(w, { hash: write(pin).hash, until: now() + IDLE_MS });
      return { ok: true };
    },
    // The command on the PC (scripts/chat-lock.js): it can read the files anyway, so no current PIN is asked.
    setByOwner(pin) {
      if (pin === null) { fs.rmSync(file, { force: true }); return { ok: true }; }
      if (!PIN_RE.test(pin)) return { ok: false, reason: BAD_PIN };
      write(pin);
      return { ok: true };
    },
    // May this window use chat `id` (exists: it is saved)? Yes also makes it the window's own chat. first: the hello of a socket, the
    // one place where a locked window with no chat yet may name a saved one (the chat a reloaded page shows).
    claim(w, id, exists, first = false) {
      if (locked(w) && exists && w.own !== id && !(first && w.own === null)) return false;
      w.own = id;
      return true;
    },
    // What of a message to all windows this one may see: the message, a cut one, or null.
    redact(w, m) {
      if (!locked(w)) return m;
      if (m.type === 'conversations.changed') return { type: m.type };
      if (m.convId && m.convId === w.own) return m;
      if (m.type === 'chat.saved') return { type: m.type, id: m.id }; // the sender's outbox lets go of the message
      if (m.type === 'chat.error' && m.unsent) return { type: m.type, id: m.id, unsent: true, reason: m.reason };
      return m.convId || m.type === 'memory.added' ? null : m;
    },
  };
}
