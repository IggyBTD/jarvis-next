// In-memory artifact store. Same id => a new version of the same artifact.

const artifacts = new Map(); // id -> { id, type, title, lang, versions: [{ content, time, partial }] }
const listeners = new Set();

export function onArtifactsChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const getArtifact = (id) => artifacts.get(id);
export const listArtifacts = () => [...artifacts.values()];

// saved: read back from a chat that is opened again. Its versions are there already the second time: each goes to its place at the end
// instead of being added once more.
// Returns { changed, version } where changed is false if the content is identical to the latest version.
export function upsertArtifact({ id, type, title, lang, content, partial = false, saved = false }) {
  let a = artifacts.get(id);
  if (!a) {
    a = { id, type, title, lang, versions: [] };
    artifacts.set(id, a);
  }
  const latest = a.versions[a.versions.length - 1];
  if (latest && latest.content === content && latest.partial === partial) {
    return { changed: false, version: a.versions.length - 1 };
  }
  a.type = type;
  a.title = title;
  a.lang = lang;
  const known = saved ? a.versions.findIndex((v) => v.content === content && v.partial === partial) : -1;
  a.versions.push(known === -1 ? { content, time: Date.now(), partial } : a.versions.splice(known, 1)[0]);
  listeners.forEach((cb) => cb(a));
  return { changed: true, version: a.versions.length - 1 };
}
