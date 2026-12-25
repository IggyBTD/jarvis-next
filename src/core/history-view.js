// The browser's history as it is seen (the rules and the storage: browser-history.js). The list lies where the page does; while it is open the
// window's view is not wanted there, as with the empty page. The suggestions under the address field float over the page like any menu.
import { icon } from '../icons/index.js';
import { el } from './panel-ui.js';
import { ask } from './ask.js';
import { history, byDay, suggest, siteOf, remove, clear, loaded } from './browser-history.js';

const PAGE = 200; // rows drawn at a time
const mark = (e) => { const src = history.icons[siteOf(e.u)]; return src ? el('img', { className: 'bw-ico', src, alt: '' }) : el('span', { className: 'bw-ico', innerHTML: icon('globe', { size: 16 }) }); };
const words = (e) => el('span', { className: 'bw-h-words' }, el('span', { className: 'bw-h-title', textContent: e.t || siteOf(e.u) }), el('span', { className: 'bw-h-site', textContent: siteOf(e.u) }));
const small = (name, label, run) => { const b = el('button', { type: 'button', className: 'icon-btn', title: label, innerHTML: icon(name, { size: 16 }) }); b.setAttribute('aria-label', label); b.addEventListener('click', run); return b; };

/** open(url, inNewTab): a row was chosen. changed(open): the list came or went. */
export function historyList({ open, changed }) {
  const search = el('input', { type: 'search', className: 'bw-h-search', placeholder: 'Search history', autocomplete: 'off', spellcheck: false, ariaLabel: 'Search history' });
  const wipe = el('button', { type: 'button', className: 'av-btn', textContent: 'Clear history' });
  const rows = el('div', { className: 'bw-h-rows' });
  const box = el('section', { className: 'bw-history', hidden: true, ariaLabel: 'History' }, el('div', { className: 'bw-h-head' }, el('h3', { textContent: 'History' }), wipe, small('close', 'Close history', () => close(true))), search, rows);
  let most = PAGE, back = null;

  const entry = (e, time) => {
    const b = el('button', { type: 'button', className: 'bw-h-open' }, mark(e), words(e), el('time', { textContent: time }));
    b.addEventListener('click', (ev) => open(e.u, ev.ctrlKey || ev.metaKey));
    b.addEventListener('auxclick', (ev) => { if (ev.button === 1) open(e.u, true); });
    b.addEventListener('mousedown', (ev) => { if (ev.button === 1) ev.preventDefault(); });
    const x = small('close', `Remove ${e.t || siteOf(e.u)} from history`, () => drop([e]));
    x.title = 'Remove from history';
    return el('div', { className: 'bw-h-row' }, b, x);
  };
  function paint() {
    const days = byDay(history.list, search.value);
    let left = most;
    wipe.disabled = !history.list.length;
    rows.replaceChildren();
    for (const [day, list] of days) {
      if (left <= 0) break;
      const all = el('button', { type: 'button', className: 'av-btn bw-h-day', textContent: 'Remove day', ariaLabel: `Remove all of ${day}` });
      all.addEventListener('click', () => drop(byDay(history.list).find(([d]) => d === day)?.[1] ?? [])); // the whole day, also what a search hides
      rows.append(el('div', { className: 'bw-h-date' }, el('h4', { textContent: day }), all), ...list.slice(0, left).map((e) => entry(e, new Date(e.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }))));
      left -= list.length;
    }
    if (left < 0) { const more = el('button', { type: 'button', className: 'av-btn bw-h-more', textContent: 'Show more' }); more.addEventListener('click', () => { const n = rows.querySelectorAll('.bw-h-open').length; most += PAGE; paint(); rows.querySelectorAll('.bw-h-open')[n]?.focus(); }); rows.append(more); }
    if (!days.length) rows.append(el('p', { className: 'bw-h-none', textContent: history.list.length ? 'Nothing in your history matches.' : 'Pages you visit in your own tabs are listed here. The list stays on this computer.' }));
  }
  function drop(entries) {
    const at = [...rows.querySelectorAll('.bw-h-row')].findIndex((r) => r.contains(document.activeElement)), top = rows.scrollTop;
    remove(entries); paint(); rows.scrollTop = top;
    const left = rows.querySelectorAll('.bw-h-open');
    (left[Math.min(Math.max(at, 0), left.length - 1)] ?? search).focus();
  }
  async function show() {
    back = document.activeElement;
    search.value = ''; most = PAGE; box.hidden = false; changed(true);
    await loaded(); if (box.hidden) return;
    paint(); rows.scrollTop = 0; search.focus();
  }
  function close(refocus = false) {
    if (box.hidden) return;
    box.hidden = true; rows.replaceChildren(); changed(false);
    if (refocus && back?.isConnected) back.focus();
  }
  search.addEventListener('input', () => { most = PAGE; paint(); });
  wipe.addEventListener('click', async () => { if (await ask({ title: 'Clear history?', text: 'Every page on this list is removed from this computer.', note: 'You stay signed in on your sites.', action: 'Clear history', danger: true })) { clear(); paint(); search.focus(); } });
  box.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the app's Esc would stop a reply
    if (e.key === 'Escape') { e.preventDefault(); close(true); return; }
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key], all = [...rows.querySelectorAll('.bw-h-open')], i = all.indexOf(document.activeElement);
    if (step && (i >= 0 || e.target === search)) { e.preventDefault(); (all[i + step] ?? (step < 0 ? search : all[i]))?.focus(); }
    if (e.key === 'Delete' && i >= 0) { e.preventDefault(); all[i].nextElementSibling.click(); }
  });
  return { box, isOpen: () => !box.hidden, toggle: () => (box.hidden ? show() : close(true)), close };
}

/** The list under the address field. on(): whether there is a history to suggest from here. -> { key(event) -> taken, close() } */
export function suggestions(address, on, open) {
  const list = el('ul', { className: 'bw-suggest', id: 'bw-suggest', hidden: true, role: 'listbox', ariaLabel: 'Pages from your history' });
  let found = [], at = -1;
  address.setAttribute('role', 'combobox'); address.setAttribute('aria-autocomplete', 'list'); address.setAttribute('aria-controls', list.id); address.setAttribute('aria-expanded', 'false');
  const close = () => { found = []; at = -1; if (list.hidden) return; list.hidden = true; list.replaceChildren(); address.setAttribute('aria-expanded', 'false'); address.removeAttribute('aria-activedescendant'); };
  const choose = (i) => { const u = found[i].u; close(); open(u); };
  function paint() {
    [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === at)));
    if (at < 0) address.removeAttribute('aria-activedescendant'); else address.setAttribute('aria-activedescendant', `bw-s-${at}`);
  }
  address.addEventListener('input', () => {
    found = on() ? suggest(history.list, address.value) : []; at = -1;
    if (!found.length) { close(); return; }
    list.replaceChildren(...found.map((e, i) => {
      const li = el('li', { id: `bw-s-${i}`, role: 'option' }, mark(e), words(e));
      li.addEventListener('mousedown', (ev) => ev.preventDefault()); // the field keeps the keys
      li.addEventListener('click', () => choose(i));
      return li;
    }));
    list.hidden = false; address.setAttribute('aria-expanded', 'true'); paint();
  });
  address.addEventListener('blur', close);
  const key = (e) => {
    if (list.hidden) return false;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) at = (at + 1 + step + found.length + 1) % (found.length + 1) - 1; // -1: what was typed
    else if (e.key === 'Escape') close();
    else if (e.key === 'Enter' && at >= 0) choose(at);
    else return false;
    e.preventDefault(); if (step) paint();
    return true;
  };
  return { list, key, close };
}
