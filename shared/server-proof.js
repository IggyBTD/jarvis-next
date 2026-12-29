// F4-1: proof that a request to an agent comes from the JARVIS server itself. A machine token is not that proof: the agent, its
// sidecars and update.js on that machine hold it too. The server signs with an Ed25519 key that stays in its own data folder
// (data/tokens/server-key.pem, never copied and never in a bundle); every agent holds only the public half (server-key.pub), which
// can check a signature but not make one, so it is no secret and travels in the Mac bundle next to the agent's code.
// The signature covers the machine, method, raw path, time, a one-time number and the body. The agent refuses without a key (fail closed).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './util.js';

export const PROOF_HEADER = 'x-jarvis-proof';
export const PUBLIC_KEY_NAME = 'data/tokens/server-key.pub'; // its place in the Mac bundle
const WINDOW_MS = 120_000; // how far the two clocks may differ
const MAX_NONCES = 100_000; // only signed requests get in here

export const publicKeyPath = (dataDir) => path.join(dataDir, 'tokens', 'server-key.pub');
export const privateKeyPath = (dataDir) => path.join(dataDir, 'tokens', 'server-key.pem');

// What makes something run on a machine: the coding agents (sessions, prompts, permission answers) and the person's terminal.
export const needsProof = (method, route) => method !== 'GET' && /^\/(opencode|claude|terminal)\//.test(String(route ?? ''));

// Everything else that acts: the registry's actions and the guarded browser. The server signs these too, and an agent that holds the
// server's key takes them only signed. One without the key (a Mac not updated yet) still takes them with its token alone, as before.
export const wantsProof = (method, route) => method !== 'GET' && /^\/(action|browser)\//.test(String(route ?? ''));

const message = (machine, method, route, ts, nonce, body) => Buffer.from(['jarvis-proof-v1', machine, method, route, ts, nonce, crypto.createHash('sha256').update(body ?? '').digest('hex')].join('\n'));
const fingerprintOf = (key) => crypto.createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);

// The server's key pair, made on first use (or anew with rotate). Only the server and scripts/gen-tokens.js on the PC call this.
export function ensureServerKey(dataDir, { rotate = false, now = Date.now } = {}) {
  const file = privateKeyPath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (rotate) fs.rmSync(file, { force: true });
  let made = false;
  if (!fs.existsSync(file)) {
    const pem = crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });
    try { fs.writeFileSync(file, pem, { mode: 0o600, flag: 'wx' }); made = true; } catch (e) { if (e.code !== 'EEXIST') throw e; } // the other process was first: its key counts
  }
  let key;
  try { key = crypto.createPrivateKey(fs.readFileSync(file, 'utf8')); if (key.asymmetricKeyType !== 'ed25519') throw new Error('wrong kind'); } catch { throw new Error('data/tokens/server-key.pem cannot be read as a key. Run: node scripts/gen-tokens.js --rotate server-key, restart JARVIS on the PC, then node scripts/update.js on the Mac.'); }
  const pub = crypto.createPublicKey(key);
  const publicPem = pub.export({ type: 'spki', format: 'pem' });
  let old = null;
  try { old = fs.readFileSync(publicKeyPath(dataDir), 'utf8'); } catch { /* none yet */ }
  if (old !== publicPem) writeFileAtomic(publicKeyPath(dataDir), publicPem);
  return {
    made, publicPem, fingerprint: fingerprintOf(pub),
    sign(machine, method, route, body = '') {
      const ts = String(now());
      const nonce = crypto.randomBytes(16).toString('hex');
      return `v1.${ts}.${nonce}.${crypto.sign(null, message(machine, method, route, ts, nonce, body), key).toString('base64url')}`;
    },
  };
}

export function readPublicKey(dataDir) {
  try { const k = crypto.createPublicKey(fs.readFileSync(publicKeyPath(dataDir), 'utf8')); return k.asymmetricKeyType === 'ed25519' ? k : null; } catch { return null; }
}

// The agent's side. check() returns null when the request is the server's own, otherwise the reason, which says what to do.
export function createProofCheck({ dataDir, machine, now = Date.now }) {
  const used = new Map(); // one-time number -> when its time runs out
  const fix = machine === 'pc' ? 'restart JARVIS on the PC (server and agent)' : 'restart JARVIS on the PC, then run "node scripts/update.js" in the JARVIS folder on this computer';
  return {
    fingerprint() { const k = readPublicKey(dataDir); return k ? fingerprintOf(k) : null; },
    check(header, method, route, body) {
      const key = readPublicKey(dataDir); // read each time, so a key that arrives later needs no restart
      if (!key) return `this computer has no server key (data/tokens/server-key.pub), so nothing was run: ${fix}`;
      const m = /^v1\.(\d{10,16})\.([0-9a-f]{32})\.([\w-]{86})$/.exec(String(header ?? ''));
      if (!m) return 'only the JARVIS server may ask for this, with its signature; the machine token is not enough. If it was JARVIS, restart it on the PC';
      const [, ts, nonce, sig] = m;
      if (!crypto.verify(null, message(machine, method, route, ts, nonce, body), key, Buffer.from(sig, 'base64url'))) return `the server's signature does not fit the server key here: ${fix}`;
      const t = now();
      if (Math.abs(t - Number(ts)) > WINDOW_MS) return `the clocks of the PC and this computer differ by ${Math.round(Math.abs(t - Number(ts)) / 1000)} seconds: set both to automatic time`;
      for (const [n, until] of used) { if (until >= t) break; used.delete(n); }
      if (used.has(nonce) || used.size >= MAX_NONCES) return 'this request was already used once';
      used.set(nonce, Math.max(t, Number(ts)) + WINDOW_MS);
      return null;
    },
  };
}
