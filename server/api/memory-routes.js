// The Memory page (docs/memory-design.md): everything under /api/memory. http.js has checked the token and the scope before this is called.
// Gives { status, body }, or null for an address that is not there. Nothing here is logged: it is the person's life.
import { forgetItem } from '../memory/tools.js';
import { MEMORY_MAX } from '../../shared/memory-limit.js';

const KINDS = ['fact', 'habit', 'person', 'pattern', 'thread', 'own', 'joke'];
const STATES = ['live', 'archived', 'done'];
const ok = (body = { ok: true }) => ({ status: 200, body });
const bad = (error, status = 400) => ({ status, body: { error } });
const isText = (t) => typeof t === 'string' && !!t.trim() && t.trim().length <= MEMORY_MAX;
const NO_TEXT = `Write something, at most ${MEMORY_MAX} characters.`;
const GONE = 'That is not there any more.';

// what may be changed by hand, and what each must be
const FIELDS = { text: isText, pinned: (v) => typeof v === 'boolean', sensitive: (v) => typeof v === 'boolean', state: (v) => STATES.includes(v) };

// The switches and wiping everything need the settings right; the rest is as open as the chats themselves.
// The router below takes an address with a slash at its end for the same one, so the right is asked for without it.
export const memoryScope = (method, p) => {
  const at = p.replace(/\/+$/, '');
  return at === '/api/memory/settings' || (at === '/api/memory' && method === 'DELETE') ? 'settings' : 'chat';
};

export function createMemoryRoutes({ mind, bus = null, now = () => new Date() }) {
  const { store, recall, keeper } = mind;
  // an answer of the store: its error as a sentence, or the thing itself; a hand on the memory shows in every chat from the next message on
  const done = (r, body = r) => { if (r?.error) return bad(r.error); mind.refresh(); return ok(body); };

  return async function route(method, p, readBody) {
    const [what = '', id, act, ...rest] = p.split('/').slice(3);
    if (rest.length) return null;
    const body = async () => { const b = await readBody(); return b && typeof b === 'object' && !Array.isArray(b) ? b : {}; };
    switch ([method, what, ...(id === undefined ? [] : [':id']), ...(act === undefined ? [] : [act])].join(' ')) {
      case 'GET ': return ok({ settings: store.settings(), status: keeper.status(), story: store.story(), items: store.items(), episodes: store.episodes() });
      case 'DELETE ':
        if ((await body()).all !== true) return bad('Send all: true to forget everything.');
        return done(keeper.forgetAll(), { ok: true });
      case 'POST items': {
        const b = await body();
        if (!KINDS.includes(b.kind)) return bad('Choose what kind of memory this is.');
        return isText(b.text) ? done(store.put({ kind: b.kind, text: b.text.trim(), by: 'user', sure: 'told' })) : bad(NO_TEXT);
      }
      case 'PATCH items :id': {
        if (!store.item(id)) return bad(GONE, 404);
        const b = await body();
        const wrong = Object.keys(b).find((k) => !Object.hasOwn(FIELDS, k) || !FIELDS[k](b[k]));
        if (wrong || !Object.keys(b).length) return bad(wrong === 'text' ? NO_TEXT : 'That cannot be changed.');
        return done(store.change(id, b, { by: 'user' }));
      }
      case 'DELETE items :id': return store.item(id) ? done(forgetItem({ mind, bus, id }), { ok: true }) : bad(GONE, 404);
      case 'DELETE episodes :id': return store.episodes().some((e) => e.id === id) ? done(store.removeEpisode(id), { ok: true }) : bad(GONE, 404);
      case 'PUT settings': {
        const b = await body();
        const patch = Object.fromEntries(['learn', 'forward'].filter((k) => typeof b[k] === 'boolean').map((k) => [k, b[k]]));
        if (!Object.keys(patch).length) return bad('learn and forward are true or false.');
        store.setSettings(patch);
        return ok(store.settings());
      }
      case 'GET greeting': return ok({ thread: store.settings().forward ? recall.greetingThread({ now: now() }) : null });
      case 'POST greeting :id seen':
        if (store.item(id)?.kind !== 'thread') return bad(GONE, 404);
        recall.greetingSeen(id);
        return ok();
      default: return null;
    }
  };
}
