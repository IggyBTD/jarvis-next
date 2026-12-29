// Tasks the person showed JARVIS (agent/desktop/watching.js records them): kept in data/shown-routines.json, and the one recording and its draft
// that are open now. Only the person's windows reach createTeaching (server/api/ws.js, this PC only); the model has run_shown and no more.
// What was typed is the person's own: it is in the file and on their screen, never in a log.
import path from 'node:path';
import { readListToChange, writeJsonAtomic, newId } from '../../shared/util.js';
import { isLoopback } from '../../shared/net.js';

export const MOST = 50;
const fold = (s) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const oneLine = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, max);
const NICE = { winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint', olk: 'Outlook', mspaint: 'Paint', calculatorapp: 'Calculator', 'ms-teams': 'Teams', obs64: 'OBS', steamwebhelper: 'Steam' };
export const niceApp = (app) => NICE[fold(app).replace(/\.exe$/, '')] ?? String(app).replace(/\.exe$/i, '').replace(/^[a-z]/, (c) => c.toUpperCase());

const GAP = { secret: 'You fill this in yourself (a password field)', unnamed: 'A click on something with no name. Do this one yourself', drag: 'Something was dragged. Do this one yourself', text: 'Text was written in a document. Write it yourself' };
const ROLE = { Edit: 'the field', Document: 'the text area', ComboBox: 'the dropdown' };
const KEYS = { ctrl: 'Ctrl', shift: 'Shift', enter: 'Enter', tab: 'Tab', delete: 'Delete' };
const key = (k) => k.split('+').map((p) => KEYS[p] ?? (p.length === 1 ? p.toUpperCase() : p.replace(/^[a-z]/, (c) => c.toUpperCase()))).join('+');
/** One step in plain words. value: false leaves out what was typed (the notch, the model's list of what was done). */
export function stepWords(s, { value = true } = {}) {
  const app = niceApp(s.app), thing = s.thing?.name ? s.thing.name.slice(0, 60) : ROLE[s.thing?.role] ?? 'the control';
  if (s.kind === 'gap') return `${GAP[s.gap] ?? GAP.unnamed}, in ${app}`;
  if (s.kind === 'key') return `Press ${key(s.key)} in ${app}`;
  if (s.kind === 'type') return s.variable ? `Type ${s.variable} (asked each time) in ${thing} in ${app}` : value ? `Type "${s.value.length > 60 ? `${s.value.slice(0, 60)}...` : s.value}" in ${thing} in ${app}` : `Type in ${thing} in ${app}`;
  return `${{ click: 'Click', double: 'Double click', right: 'Right click' }[s.kind]} ${thing} in ${app}`;
}

export function createShownRoutines({ dataDir }) {
  const file = path.join(dataDir, 'shown-routines.json');
  let items = readListToChange(file);
  const save = () => writeJsonAtomic(file, items);
  const find = (name) => items.find((r) => fold(r.name) === fold(name));
  const nameOk = (name, except = null) => {
    const n = oneLine(name, 200);
    if (!n || n.length > 60) throw new Error('a name of 1 to 60 characters');
    if (items.some((r) => r !== except && fold(r.name) === fold(n))) throw new Error('there is a task with that name already');
    return n;
  };
  return {
    find, nameOk,
    names: () => items.map((r) => r.name),
    full: () => items.length >= MOST,
    list: () => items.map((r) => ({ id: r.id, name: r.name, steps: r.steps.length, asks: r.steps.filter((s) => s.variable).map((s) => s.variable), words: r.steps.map((s) => stepWords(s)) })),
    add(name, steps) {
      if (items.length >= MOST) throw new Error(`there are ${MOST} tasks already: delete one first`);
      const r = { id: newId('s-').slice(0, 12), name: nameOk(name), steps };
      items.push(r);
      try { save(); } catch (e) { items.pop(); throw e; }
      return r;
    },
    rename(id, name) { const r = items.find((x) => x.id === id); if (!r) throw new Error('that task is gone'); r.name = nameOk(name, r); save(); },
    remove(id) { items = items.filter((r) => r.id !== id); save(); },
  };
}

// The review's edits against the draft the server holds: a window can leave steps out, change what is typed or have it asked each time,
// and nothing else, so no step can come from it that was not watched.
export function reviewed(draft, keep) {
  if (!Array.isArray(keep) || !keep.length) throw new Error('nothing is left to save');
  const names = new Set(); let last = -1;
  return keep.map((k) => {
    const i = k?.i;
    if (!Number.isInteger(i) || i <= last || i >= draft.length) throw new Error('that is not a step of this recording');
    last = i;
    const s = draft[i];
    if (s.kind !== 'type') return s;
    if (k.ask !== undefined) {
      const variable = oneLine(k.ask, 40);
      if (!variable || names.has(fold(variable))) throw new Error('each thing asked for needs its own name');
      names.add(fold(variable));
      const { value: _, ...rest } = s;
      return { ...rest, variable };
    }
    if (k.value !== undefined && (typeof k.value !== 'string' || k.value.length > 4000)) throw new Error('that text is too long');
    return k.value === undefined ? s : { ...s, value: k.value };
  });
}

// The one recording and its draft. It is on the computer this server runs on, so only that one: machines says which.
export function createTeaching({ router, store, machines, target = 'pc', log = () => {} }) {
  let recording = null, draft = null, ended = null; // ended: the end under way
  const listeners = new Set();
  const changed = () => { for (const f of listeners) f(); };
  const ok = (r) => { if (!r?.ok) throw new Error(/unknown action/.test(r?.error ?? '') ? 'the helper on this computer is older than this app: update it' : r?.error ?? 'no answer from the computer'); return r.data; };
  function finish(what) {
    return (ended ??= (async () => {
      const name = recording?.name;
      if (name === undefined) return;
      try {
        const { steps, why } = ok(await router.teach(target, what));
        draft = steps?.length ? { name, steps, why } : null;
        await router.taught(target, name, steps?.length ?? 0);
      } catch (e) { log(`show a task: ${String(e.message).slice(0, 200)}`); }
      recording = null;
      changed();
    })().finally(() => { ended = null; }));
  }
  return {
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    state: () => ({
      recording: recording?.name ?? null,
      draft: draft ? { name: draft.name, why: draft.why, steps: draft.steps.map((s, i) => ({ i, words: stepWords(s), kind: s.kind, ...(s.kind === 'type' ? { value: s.value, thing: s.thing.name || ROLE[s.thing.role] || 'the field' } : {}) })) } : null,
      routines: store.list(),
    }),
    async start(name) {
      if (!isLoopback(machines[target]?.host)) throw new Error('a task can be shown only on the computer the server runs on');
      if (recording || draft) throw new Error(recording ? 'a task is being shown already' : 'save or discard the last one first');
      if (store.full()) throw new Error(`there are ${MOST} tasks already: delete one first`);
      const n = store.nameOk(name);
      recording = { name: n };
      try { ok(await router.teach(target, 'start', n)); } catch (e) { recording = null; throw e; }
      changed();
    },
    stop: () => finish('stop'),
    /** from the agent's event stream: Esc, five minutes, forty steps */
    async on(machine, ev) { if (machine === target && ev.type === 'teach.ended') await finish('take'); },
    save(keep, name = draft?.name) {
      if (!draft) throw new Error('there is nothing to save');
      const r = store.add(name, reviewed(draft.steps, keep));
      draft = null;
      router.taught(target, r.name, r.steps.length, 'saved').catch(() => {});
      changed();
    },
    discard() { draft = null; changed(); },
    rename(id, name) { store.rename(id, name); changed(); },
    remove(id) { store.remove(id); changed(); },
  };
}
