// "Show JARVIS a task": what the person does in a program while the helper watches (Watch.cs), kept as steps. Only the person starts it (the
// server's teach messages); the model has no way here. The rules of what may be kept are here and hold again for every step the helper sends:
// nothing from a program rules.js refuses, no password, no key but a few. Nothing is logged, and the steps leave only when the server takes them.
import { keyOk, never } from './rules.js';

const ROLES = /^[A-Za-z]{1,30}$/, CLICKS = new Set(['click', 'right', 'double']);
export const GAPS = new Set(['secret', 'unnamed', 'drag', 'text']);
// Enter, Tab, Delete, the F keys and Ctrl with what keyOk allows. Never with Alt: on many keyboards Ctrl+Alt is AltGr, which writes letters.
export function allowedKey(k) {
  const s = String(k).toLowerCase(), parts = s.split('+'), key = parts.pop();
  if (!keyOk(s) || parts.includes('alt') || key === 'esc' || key === 'escape') return false;
  return parts.includes('ctrl') || (/^(enter|tab|delete|f([1-9]|1[0-2]))$/.test(key) && parts.every((p) => p === 'shift'));
}
const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const same = (a, b) => !!a && !!b && a.app === b.app && a.thing?.role === b.thing?.role && a.thing?.name === b.thing?.name && a.thing?.nth === b.thing?.nth;

/** One step as it may be kept, or null when nothing of it may be */
export function kept(e) {
  const app = text(e?.app, 100);
  if (never({ app, title: text(e?.title, 400) })) return null;
  if (e.password === true || (e.kind === 'gap' && GAPS.has(e.gap))) return { kind: 'gap', app, gap: e.password === true ? 'secret' : e.gap };
  if (e.kind === 'key') return allowedKey(e.key) ? { kind: 'key', app, key: String(e.key) } : null;
  if (!CLICKS.has(e.kind) && e.kind !== 'type') return null;
  const role = text(e.role, 30), name = text(e.name, 200), int = (v) => (Number.isInteger(v) && v > 0 && v < 1000 ? v : 0);
  const thing = { role, name, nth: int(e.nth), of: int(e.of) };
  // what has no name can be found again only when it is the one nameless thing of its kind
  if (!ROLES.test(role) || (!name && thing.of !== 1)) return { kind: 'gap', app, gap: 'unnamed' };
  if (e.kind !== 'type') return { kind: e.kind, app, thing };
  if (typeof e.value !== 'string') return null;
  return e.value.length > 4000 ? { kind: 'gap', app, gap: 'text' } : { kind: 'type', app, thing, value: e.value };
}

export function createWatching({ helper, emit = () => {}, name = String, os = process.platform, longest = 300_000, most = 40 }) {
  let on = false, steps = [], timer = null, done = null, why = null; // done: the steps of the last recording, until the server takes them
  const tell = (body) => helper.ask({ do: 'teach', ...body }).catch(() => {});
  const count = () => tell({ n: steps.length });
  function end(reason) {
    if (!on) return;
    on = false; clearTimeout(timer); done = steps; steps = []; why = reason;
    emit({ type: 'teach.ended' });
  }
  async function stop(reason) {
    if (!on) return;
    await tell({ on: false }); // the helper sends what it still holds (the field being written in) before it answers
    end(reason);
  }
  function add(step) {
    const last = steps.at(-1);
    if (step.kind === 'double' && last?.kind === 'click' && same(last, step)) steps[steps.length - 1] = step;
    // writing in a field: the click that led there, or what it held a moment ago, is part of it
    else if (step.kind === 'type' && (last?.kind === 'click' || last?.kind === 'type') && same(last, step)) steps[steps.length - 1] = step;
    else if (step.kind === 'gap' && last?.kind === 'gap' && last.gap === step.gap && last.app === step.app) return;
    else if (steps.length >= most) return;
    else steps.push(step);
    count();
    if (steps.length >= most) stop('full');
  }
  helper.events?.on('watched', (e) => { if (!on) return; const s = kept(e); if (s) add(s); });
  helper.events?.on('watch_may', ({ window, app, title }) => tell({ may: window, ok: !never({ app: String(app ?? ''), title: String(title ?? '') }), name: name(app || 'this program') }));
  helper.events?.on('watch_end', () => end('esc'));
  helper.events?.on('ended', () => end('lost')); // the helper went away: what there was is offered

  return {
    on: () => on,
    async command({ what }) {
      if (what === 'start') {
        if (os !== 'win32') throw new Error('showing JARVIS a task works on the Windows PC only so far');
        if (on) throw new Error('a task is being shown already');
        steps = []; done = null; why = null; on = true; // before the helper is asked: its first steps may arrive before its answer
        try { await helper.ask({ do: 'teach', on: true }); } catch (e) { on = false; throw e; }
        timer = setTimeout(() => stop('time'), longest); timer.unref?.();
        return { watching: true };
      }
      if (what === 'stop') await stop('button');
      const out = { steps: done, why };
      done = null;
      return out;
    },
    stop() { if (on) stop('closed'); clearTimeout(timer); },
  };
}
