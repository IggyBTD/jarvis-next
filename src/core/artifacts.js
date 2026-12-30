// In-memory artifact store. Same id in the same chat => a new version of the same artifact.
// The model chooses the ids, and two chats often choose the same one ("chart", "todo"), so what is kept, and what a card or a tab holds, is a
// key: the model's id, with ~2, ~3 ... where another chat has it already.

const artifacts = new Map(); // key -> { id: key, chat, private, type, title, lang, versions: [{ content, time, partial }] }
const keys = new Map(); // chat + the model's id -> key
const owners = new Map(); // key -> chat, from the moment it is taken
const listeners = new Set();

// Which chat is open, whether the saved chats are locked and whether a chat is private; the app says (chat-ui.js, the phone's artifacts.js).
let context = {};
export function setArtifactContext(c) { context = { ...c }; }
const openChatId = () => context.chat?.() ?? '';
// The key of the model's id in a chat; null when that chat has no such artifact. An unknown id that is a key itself is left as it is.
export const keyOf = (id, chat = openChatId()) => keys.get(`${chat}\n${id}`) ?? (owners.get(id) === chat ? id : null);
// The same, taking a key for one that is not there yet: for the card and the skeleton of a reply that is still being written.
export function reserveKey(id, chat = openChatId()) {
  const known = keyOf(id, chat);
  if (known) return known;
  let key = id;
  for (let n = 2; owners.has(key); n++) key = `${id}~${n}`;
  keys.set(`${chat}\n${id}`, key);
  owners.set(key, chat);
  return key;
}
// What was made in another chat is not shown while the saved chats are locked, and what was made in a private one not outside of it.
export const isVisible = (a) => a.chat === openChatId() || (!context.locked?.() && !a.private && !context.isPrivate?.(a.chat));
export const visibleArtifacts = () => listArtifacts().filter(isVisible);

export function onArtifactsChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export const getArtifact = (id) => artifacts.get(id);
export const listArtifacts = () => [...artifacts.values()];

// saved: read back from a chat that is opened again. Its versions are there already the second time: each goes to its place at the end
// instead of being added once more.
// Returns { changed, version, id: the key } where changed is false if the content is identical to the latest version.
export function upsertArtifact({ id: given, type, title, lang, content, partial = false, saved = false, chat = openChatId(), private: secret = false }) {
  const id = reserveKey(given, chat);
  let a = artifacts.get(id);
  if (!a) {
    a = { id, chat, private: secret, type, title, lang, versions: [] };
    artifacts.set(id, a);
  }
  const latest = a.versions[a.versions.length - 1];
  if (latest && latest.content === content && latest.partial === partial) {
    return { changed: false, version: a.versions.length - 1, id };
  }
  a.type = type;
  a.title = title;
  a.lang = lang;
  const known = saved ? a.versions.findIndex((v) => v.content === content && v.partial === partial) : -1;
  a.versions.push(known === -1 ? { content, time: Date.now(), partial } : a.versions.splice(known, 1)[0]);
  listeners.forEach((cb) => cb(a));
  return { changed: true, version: a.versions.length - 1, id };
}
