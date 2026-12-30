// The panel's Files tab: the folders and text files of the project folder on this PC, read only. The server reads them itself (it starts no
// program). Nothing outside the project is reachable, links included, and what may hold a secret is listed but never opened: JARVIS's own data
// folder, .env files, keys, tokens and certificates.
import fs from 'node:fs';
import path from 'node:path';

const MAX_LIST = 1000, MAX_READ = 512 * 1024;
const HIDE = new Set(['.git']);
const SECRET = /^(\.env(\..+)?|\.git-credentials|\.htpasswd|\.pypirc|secrets\.(json|ya?ml|toml)|service-?account.*\.json|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519).*|credentials(\..+)?|.*\.(pem|key|pfx|p12|token|enc|jks|keystore|kdbx))$/i;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const same = process.platform === 'win32' || process.platform === 'darwin' ? (s) => s.toLowerCase() : (s) => s;
const inside = (p, root) => same(p) === same(root) || same(p).startsWith(root.endsWith(path.sep) ? same(root) : same(root) + path.sep); // a whole drive (D:\) ends in the separator already

export function createProjectFiles({ dataDir }) {
  const data = () => { try { return fs.realpathSync.native(dataDir); } catch { return path.resolve(dataDir); } };
  function at(root, rel) {
    const s = String(rel ?? '');
    if (s.length > 1000 || s.includes('\0') || /^[\\/]|^[a-z]:|:/i.test(s) || s.split(/[\\/]/).some((x) => x === '..' || HIDE.has(x.toLowerCase()))) throw bad('that is not a path in this project');
    const base = fs.realpathSync.native(root);
    let real;
    try { real = fs.realpathSync.native(path.join(base, s)); } catch { throw bad('there is no such file', 404); }
    if (!inside(real, base) || real.split(path.sep).some((x) => HIDE.has(x.toLowerCase()))) throw bad('that is outside this project');
    return { base, real };
  }
  const locked = (p) => inside(p, data()) || SECRET.test(path.basename(p));
  return {
    list(root, rel = '') {
      const { real } = at(root, rel);
      if (!fs.statSync(real).isDirectory()) throw bad('that is not a folder');
      if (inside(real, data())) throw bad('JARVIS keeps its logins and chats here, so it is not shown', 403);
      const all = fs.readdirSync(real, { withFileTypes: true }).filter((e) => !HIDE.has(e.name.toLowerCase())).map((e) => ({ name: e.name, dir: e.isDirectory() }));
      all.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { numeric: true }));
      return { entries: all.slice(0, MAX_LIST), more: Math.max(0, all.length - MAX_LIST) };
    },
    read(root, rel) {
      const { real } = at(root, rel);
      const s = fs.statSync(real);
      if (!s.isFile()) throw bad('that is not a file');
      if (locked(real)) throw bad('This file may hold a password or key, so it is not shown.', 403);
      const fd = fs.openSync(real, 'r');
      try {
        const buf = Buffer.alloc(Math.min(s.size, MAX_READ));
        fs.readSync(fd, buf, 0, buf.length, 0);
        if (buf.subarray(0, 8000).includes(0)) return { size: s.size, binary: true };
        return { size: s.size, cut: s.size > MAX_READ, text: buf.toString('utf8') };
      } finally { fs.closeSync(fd); }
    },
  };
}
