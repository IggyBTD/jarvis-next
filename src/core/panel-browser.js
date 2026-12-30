// The panel's Browser tab: a real Chrome on the active computer, shown live and driven from here (sidecars/browser-guard/view.js on the other
// end). It has the person's pages and JARVIS's side by side; both can be watched and used. The picture comes as a stream of frames drawn on a
// canvas; the mouse, the keys, choices, questions and files go back. What Chrome would open as a window of its own (a choice list, a question,
// the menu of the right button) is drawn here. The classic design has its simpler view on the Intel page (browser-view.js).
// In JARVIS's own window on this PC there is no picture: the tabs are real browser views of the window (panel-web.js), shared by the person and
// JARVIS. The strip, the bar and the notices are the same; what they do goes to the window, and the person can lend JARVIS a tab there.
import { pageZoom } from './zoom.js';
import { icon } from '../icons/index.js';
import { serverFetch, serverMode, state as link, onLink, isOnline } from './server-link.js';
import { el } from './panel-ui.js';
import { hasTabs, tell, follow } from './panel-web.js';
import { record as remember } from './browser-history.js';
import { historyList, suggestions } from './history-view.js';

const post = async (body) => { const r = await serverFetch('/browser/do', { method: 'POST', body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? 'The browser did not answer.'); return j; };
const toast = (text) => document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } }));
const btn = (name, label, run, cls = 'icon-btn') => { const b = el('button', { type: 'button', className: cls, title: label, innerHTML: icon(name, { size: 16 }) }); b.setAttribute('aria-label', label); b.addEventListener('click', run); return b; };
const WHY = { ERR_HTTP_RESPONSE_CODE_FAILURE: 'The site answered with an error and no page.', ERR_NAME_NOT_RESOLVED: 'There is no site with this address.', ERR_CONNECTION_REFUSED: 'The site did not accept the connection.', ERR_TUNNEL_CONNECTION_FAILED: 'The site could not be reached.', ERR_INTERNET_DISCONNECTED: 'This computer is not on the internet.', ERR_TIMED_OUT: 'The site took too long to answer.', ERR_BLOCKED_BY_CLIENT: 'JARVIS blocks this address: it is on a private network.', ERR_CERT_AUTHORITY_INVALID: 'The certificate of this site is not valid, so it may not be who it says it is.' };

// What was typed in the address bar: an address, or words to look for
export function addressOf(typed) {
  const t = typed.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?(\/|$)/i.test(t)) return `http://${t}`; // a program on this network rarely has a certificate
  if (/^[^\s/?#]+\.[a-z\u00a1-\uffff]{2,}(:\d+)?([/?#]|$)/i.test(t)) return `https://${t}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`;
}

let made = null; // one view for the app, kept while its tab is closed, so the pages are where they were
export function mount(pane) {
  made ??= create();
  pane.classList.add('bw');
  pane.append(made.box);
  return { show: () => made.start(pane), dispose: () => { made.stop(); made.box.remove(); } };
}

function create() {
  const strip = el('div', { className: 'bw-tabs', role: 'tablist' });
  const address = el('input', { type: 'text', className: 'bw-url', placeholder: 'Search or type an address', autocomplete: 'off', spellcheck: false, ariaLabel: 'Address' });
  let real = false; // the window's own tabs, not a picture
  const act = (body) => (real ? inWindow(body) : post(body)).then((r) => { if (r.status === 'refused') say(r.reason); return r; }).catch((e) => say(e.message));
  const back = btn('chevron-left', 'Back', () => act({ type: 'back' })), forward = btn('chevron-right', 'Forward', () => act({ type: 'forward' })), reload = btn('refresh', 'Reload', () => act(shownTab()?.loading ? { type: 'tab', do: 'stop', tab: now.shown } : { type: 'reload' }));
  const hand = el('button', { type: 'button', className: 'av-btn bw-hand', textContent: 'Give to JARVIS', title: 'Opens this address in a tab of JARVIS, without your login' });
  hand.addEventListener('click', () => act({ type: hand.dataset.do === 'stop' ? 'stop' : 'tab', do: hand.dataset.do, tab: now.shown }));
  // the history of the window's own tabs: the list takes the place of the page, so the view steps aside as it does for the empty page
  const past = historyList({
    changed: (open) => { pastBtn.setAttribute('aria-expanded', String(open)); if (open) tell('focus'); view?.look(); },
    open: (url, fresh) => { past.close(); if (fresh) { say(''); into = true; tell('go', { url }); } else go(url); },
  });
  const pastBtn = btn('clock', 'History', () => past.toggle());
  pastBtn.classList.add('bw-past'); pastBtn.title = 'History (Ctrl+H)'; pastBtn.setAttribute('aria-expanded', 'false'); pastBtn.hidden = true;
  const hints = suggestions(address, () => real, (url) => { go(url); address.blur(); });
  const bar = el('form', { className: 'bw-bar' }, back, forward, reload, address, hand, pastBtn, hints.list);
  const notice = el('div', { className: 'bw-notice', role: 'status', hidden: true });
  const canvas = el('canvas', { className: 'bw-canvas', tabIndex: 0 });
  canvas.setAttribute('role', 'application'); canvas.setAttribute('aria-label', 'Web page. The mouse and the keys go to the page. Press Control and Shift with Escape to leave it.');
  const over = el('div', { className: 'bw-over' }); // lists, menus and the ring that shows where JARVIS clicks
  const empty = el('div', { className: 'bw-empty' });
  const stage = el('div', { className: 'bw-stage' }, canvas, over, empty, past.box);
  const pick = el('input', { type: 'file', hidden: true });
  const paste = el('textarea', { className: 'bw-paste', tabIndex: -1, ariaHidden: 'true' }); // composed letters (accents) and pasting arrive here
  const line = el('i', { className: 'bw-load', ariaHidden: 'true' }); // how far a page is: it creeps on while the page loads and ends with it
  const box = el('div', { className: 'bw-box' }, strip, bar, line, notice, stage, pick, paste);
  const ctx = canvas.getContext('2d', { alpha: false });
  let now = { tabs: [], shown: null, width: 1000, height: 700 };
  let wanted = ''; // the site an address was just given for
  let pane = null, reader = null, on = false, ctl = null;

  const say = (text) => { notice.textContent = text; notice.hidden = !text; };
  const shownTab = () => now.tabs.find((t) => t.id === now.shown);

  // ---- the stream ------------------------------------------------------------------------------------------------------------------------
  async function start(p) {
    pane = p;
    if (box.parentNode !== p) p.append(box);
    if (real !== hasTabs()) { stop(); real = hasTabs(); now = { tabs: [], shown: null, width: 1000, height: 700 }; canvas.dataset.on = ''; box.toggleAttribute('data-real', real); past.close(); pastBtn.hidden = !real; }
    if (real) { startReal(); return; }
    if (on) { size(); canvas.focus({ preventScroll: true }); return; }
    if (!serverMode() || !isOnline()) { blank('The browser needs the JARVIS server.'); return; }
    on = true;
    ctl = new AbortController();
    const mine = ctl;
    size(true);
    try {
      const r = await serverFetch('/browser/stream', { signal: mine.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? 'The browser did not answer.');
      say('');
      reader = r.body.getReader();
      let buf = new Uint8Array(0);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const next = new Uint8Array(buf.length + value.length); next.set(buf); next.set(value, buf.length); buf = next;
        while (buf.length >= 5) {
          const len = new DataView(buf.buffer, buf.byteOffset).getUint32(1);
          if (buf.length < 5 + len) break;
          record(buf[0], buf.slice(5, 5 + len));
          buf = buf.slice(5 + len);
        }
      }
      if (!mine.signal.aborted) throw new Error('The picture of the browser stopped.');
    } catch (e) { if (!mine.signal.aborted) { blank(e.message, true); } } finally { if (ctl === mine) { on = false; reader = null; } }
  }
  function stop() { if (real) { on = false; view?.stop(); return; } on = false; ctl?.abort(); ctl = null; release(); }
  function record(type, bytes) {
    if (type !== 1) { draw(bytes, type); return; }
    const m = JSON.parse(new TextDecoder().decode(bytes));
    if (m.type === 'state') { const was = now; now = { ...now, ...m }; if (was.shown !== now.shown) { over.replaceChildren(); canvas.dataset.on = ''; } paint(); }
    if (m.type === 'cursor') canvas.style.cursor = m.cursor;
    if (m.type === 'list') choices(m);
    if (m.type === 'menu') menu(m);
    if (m.type === 'mark') { const a = at(m.x, m.y); const r = el('i', { className: 'bw-mark' }); r.style.left = `${a.x}px`; r.style.top = `${a.y}px`; r.addEventListener('animationend', () => r.remove()); over.append(r); }
    if (m.type === 'files') { pick.multiple = m.many; pick.value = ''; pick.click(); }
    if (m.type === 'note' && m.download) toast({ started: `Downloading ${m.download}`, done: `${m.download} is in Downloads on the ${link.machines[link.target]?.label ?? 'computer'}`, failed: `${m.download} could not be downloaded` }[m.state]);
  }
  // ---- the window's own tabs ---------------------------------------------------------------------------------------------------------------
  let view = null, busyUntil = 0, into = false; // into: the keys go to the page as soon as it is there
  const page = () => { const x = shownTab(); return !!x && x.url !== 'about:blank' && !x.fresh; };
  async function startReal() {
    if (!view) {
      view = follow({ stage, canvas, wants: () => real && on && page() && !past.isOpen() });
      window.addEventListener('jarvis:web', ({ detail: m }) => { if (real) fromWindow(m); });
    }
    if (!on) { on = true; tell('hello'); view.start(); } else view.look();
    if (now.ready) { if (page()) tell('in'); return; }
    if (!serverMode() || !isOnline()) { blank('The browser needs the JARVIS server.'); return; }
    const r = await post({ type: 'window' }).catch((e) => ({ reason: e.message })); // wakes the helper, whose proxy every page goes through
    if (r.window) paint(); else if (real && on && !now.ready) blank(r.reason ?? 'The browser helper of this computer does not know this window yet. Restart JARVIS\'s helper.', true);
  }
  function fromWindow(m) {
    if (m.type === 'state') {
      if (now.shown !== m.shown) { canvas.dataset.on = ''; past.close(); }
      remember(m.tabs); // the person's own pages, once loaded
      now = { ...now, ...m, error: null }; if (page()) wanted = '';
      paint();
      if (into && page()) { into = false; tell('in'); }
    }
    if (m.type === 'say') { if (m.working) { busyUntil = Date.now() + 4000; setTimeout(paint, 4100); } now = { ...now, working: m.working, paused: m.paused, front: m.front, ...(m.helper === false ? { ready: false } : {}) }; paint(); if (m.helper === false && on) setTimeout(() => { if (on && real && !now.ready) startReal(); }, 3000); }
    if (m.type === 'refused') { wanted = ''; paint(); say(m.reason ? `This address was not opened: ${m.reason}.`.replace(/\.\.$/, '.') : 'This address was not opened.'); }
    if (m.type === 'note') { if (m.download) toast({ started: `Downloading ${m.download}`, done: `${m.download} is in Downloads`, failed: `${m.download} could not be downloaded` }[m.state]); else say(m.text); }
    if (m.type === 'focus') stage.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); // a press in the page closes an open menu, as a press beside it does
    if (m.type === 'key') { if (m.key === 'history') { tell('focus'); past.toggle(); } else if (m.key === 'close') act({ type: 'tab', do: 'close', tab: now.shown }); else { tell('focus'); if (m.key === 'new') act({ type: 'tab', do: 'new' }); address.focus(); } }
  }
  // What the picture's side asks the helper for, asked of the window
  async function inWindow(b) {
    if (b.type === 'navigate') { into = true; tell('go', { url: b.url, ...(now.shown ? { tab: now.shown } : {}) }); }
    else if (['resume', 'stop'].includes(b.type)) return post({ type: b.type });
    else if (b.type === 'tab') { if (['lend', 'take', 'close', 'show', 'stop', 'new'].includes(b.do)) tell(b.do, b.tab ? { tab: b.tab } : {}); if (b.do === 'show') tell('in'); if (b.do === 'close' || b.do === 'new') say(''); }
    else tell(b.type, { tab: now.shown });
    return { status: 'ok' };
  }

  let drawing = 0, drawn = 0, ratio = 1; // ratio: screen pixels per CSS pixel of the app, the device's times the app's own zoom
  async function draw(bytes) {
    const mine = ++drawing, tab = now.shown;
    const bmp = await createImageBitmap(new Blob([bytes], { type: bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' })).catch(() => null);
    if (!bmp || mine < drawn || tab !== now.shown || shownTab()?.url === 'about:blank') { bmp?.close(); return; }
    drawn = mine;
    if (canvas.width !== bmp.width || canvas.height !== bmp.height) { canvas.width = bmp.width; canvas.height = bmp.height; }
    // one pixel of the picture on one pixel of the screen: a panel of 556.4 wide would stretch it, and stretching blurs
    const w = bmp.width / ratio, h = bmp.height / ratio, hair = 0.02 / ratio, own = Math.abs(w - stage.clientWidth) < 2 && Math.abs(h - stage.clientHeight) < 2;
    canvas.style.width = own ? `${w + hair}px` : ''; canvas.style.height = own ? `${h + hair}px` : ''; // the hair: a third of a pixel written as 697.333 is laid out a pixel short canvas.style.translate = '';
    // and on a screen at 125 or 150 % the panel can begin between two pixels: take the nearest one, never a mix of two
    canvas.style.imageRendering = own ? 'pixelated' : '';
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    if (!canvas.dataset.on) { canvas.dataset.on = '1'; paint(); }
  }

  // ---- what is shown around the page --------------------------------------------------------------------------------------------------------
  function paint() {
    const x = shownTab();
    strip.replaceChildren(...now.tabs.map((t) => {
      const b = el('div', { className: 'bw-tab' });
      b.dataset.side = t.side;
      if (t.lent) b.dataset.lent = '';
      b.setAttribute('aria-selected', String(t.id === now.shown));
      const name = t.title || (t.url === 'about:blank' ? 'New tab' : t.url.replace(/^https?:\/\/(www\.)?/, ''));
      const l = el('button', { type: 'button', className: 'bw-label', role: 'tab', title: `${name}${t.side === 'jarvis' ? ' (JARVIS)' : t.lent ? ' (yours, JARVIS may use it)' : ''}` }, ...(t.icon ? [el('img', { className: 'bw-ico', src: t.icon, alt: '' })] : []), ...(t.side === 'jarvis' || t.lent ? [el('span', { className: 'bw-who', textContent: t.lent ? 'Lent' : 'JARVIS' })] : []), el('span', { className: 'bw-name', textContent: name }));
      l.setAttribute('aria-selected', String(t.id === now.shown));
      if (t.loading || (t.side === 'jarvis' && t.front && now.working) || (real && now.working && now.front === t.id)) b.dataset.busy = '';
      l.addEventListener('click', () => act({ type: 'tab', do: 'show', tab: t.id }));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) act({ type: 'tab', do: 'close', tab: t.id }); });
      const c = btn('close', `Close ${name}`, () => act({ type: 'tab', do: 'close', tab: t.id }), 't-x');
      b.append(l, c);
      return b;
    }), btn('plus', 'New tab', async () => { await act({ type: 'tab', do: 'new' }); address.focus(); }));
    if (document.activeElement !== address) address.value = !x || x.url === 'about:blank' ? '' : x.url;
    const loading = !!x?.loading || !!wanted;
    if (loading !== line.hasAttribute('data-on')) { line.toggleAttribute('data-on', loading); const name = loading ? 'Stop' : 'Reload'; reload.innerHTML = icon(loading ? 'close' : 'refresh', { size: 16 }); reload.title = name; reload.setAttribute('aria-label', name); }
    back.disabled = !x || now.back === false; forward.disabled = !x || now.forward === false; reload.disabled = !x;
    const his = real && x && now.front === x.id && Date.now() < busyUntil && !now.paused; // he is at work in this tab
    const [does, words, more] = !real ? ['hand', 'Give to JARVIS', 'Opens this address in a tab of JARVIS, without your login'] : x?.lent ? ['take', 'Take back', 'JARVIS may use this tab. Take it back, and he stops at once'] : x?.side === 'jarvis' ? ['stop', 'Stop JARVIS', 'He stops here until you let him go on'] : ['lend', 'Lend to JARVIS', 'JARVIS works in this tab, on this site only and with your login: he reads, searches and follows links by himself, and asks you before anything else'];
    if (hand.dataset.do !== does) { hand.dataset.do = does; hand.textContent = words; hand.title = more; }
    hand.hidden = !x || !/^https?:/.test(x.url) || x.home || (x.side !== 'you' && !(does === 'stop' && his));
    stage.dataset.side = x?.side ?? '';
    const blankTab = !wanted && (!x || (x.url === 'about:blank' && !x.loading));
    empty.hidden = !blankTab && !now.error;
    const waiting = real ? !blankTab && !page() : (loading || !!wanted) && !blankTab && !canvas.dataset.on; // nothing of the page has come yet
    if (waiting) empty.hidden = false;
    canvas.hidden = blankTab || !!now.error;
    view?.look();
    empty.toggleAttribute('data-cover', waiting);
    if (now.error) empty.replaceChildren(el('h3', { textContent: 'This page did not open' }), el('p', { textContent: WHY[now.error] ?? `The browser says: ${now.error.replace(/^ERR_/, '').replaceAll('_', ' ').toLowerCase()}.` }));
    else if (waiting) empty.replaceChildren(el('p', { textContent: `Opening ${wanted || (x?.url ?? '').replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}` }));
    else if (blankTab) empty.replaceChildren(el('h3', { textContent: x?.side === 'jarvis' ? 'JARVIS has nothing open' : 'Where to?' }), el('p', { textContent: x?.side === 'jarvis' ? 'Ask in the chat, and watch it work here.' : real ? 'Type an address above, or words to search for. You stay signed in on the sites you use. JARVIS works in tabs of his own and sees none of yours, unless you lend him one.' : 'Type an address above, or words to search for. You stay signed in on the sites you use. JARVIS works in tabs of its own and cannot see yours.' + (now.window ? ' Just now those are in the JARVIS window on the computer.' : '') }));
    const why = { person: 'You took over here, so JARVIS stopped.', stop: 'You stopped JARVIS here.' }[now.paused]; // else a check for robots
    const front = real ? now.front === x?.id : x?.side === 'jarvis';
    if (now.paused && (front || why)) { notice.replaceChildren(el('span', { textContent: why ?? 'JARVIS stopped at a check for robots. Solve it here, then let him go on.' }), (() => { const b = el('button', { type: 'button', className: 'av-btn', textContent: 'Let him go on' }); b.addEventListener('click', () => act({ type: 'resume' }).then((r) => { if (r?.status === 'captcha') toast('The check is still showing.'); })); return b; })()); notice.hidden = false; } else if (now.paused) say('JARVIS needs you in his tab: a check for robots.'); else if (notice.hasAttribute('data-paused')) say('');
    notice.toggleAttribute('data-paused', !!now.paused);
    question();
  }
  const blank = (text, again = false) => {
    canvas.hidden = true; empty.hidden = false;
    const b = el('button', { type: 'button', className: 'av-btn', textContent: 'Try again' });
    b.addEventListener('click', () => start(pane));
    empty.replaceChildren(el('p', { textContent: text }), ...(again ? [b] : []));
  };
  let asked = null;
  function question() {
    const q = now.dialog, key = q ? `${now.shown} ${q.type} ${q.message}` : null;
    if (key === asked) return;
    asked = key;
    stage.querySelector('.bw-ask')?.remove();
    if (!q) return;
    const text = q.type === 'prompt' ? el('input', { type: 'text', className: 'av-input', value: q.value, ariaLabel: 'Answer' }) : null;
    const yes = el('button', { type: 'submit', className: 'av-btn primary', textContent: q.type === 'beforeunload' ? 'Leave' : 'OK' });
    const no = el('button', { type: 'button', className: 'av-btn', textContent: q.type === 'beforeunload' ? 'Stay' : 'Cancel' });
    const f = el('form', { className: 'bw-ask' }, el('p', { textContent: q.type === 'beforeunload' ? 'Leave this page? What you typed may be lost.' : q.message }), ...(text ? [text] : []), el('div', { className: 'bw-ask-row' }, ...(q.type === 'alert' ? [] : [no]), yes));
    f.setAttribute('role', 'alertdialog');
    f.addEventListener('submit', (e) => { e.preventDefault(); act({ type: 'dialog', accept: true, text: text?.value ?? '' }); canvas.focus(); });
    no.addEventListener('click', () => { act({ type: 'dialog', accept: false }); canvas.focus(); });
    f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') (q.type === 'alert' ? yes : no).click(); });
    stage.append(f);
    (text ?? yes).focus();
  }
  // a small list over the page; one at a time, closed by a click elsewhere or Escape
  function pop(items, x, y, { width = 0, chosen = -1, done = () => {} } = {}) {
    over.querySelector('.bw-pop')?.remove();
    const p = el('div', { className: 'bw-pop', role: 'menu' });
    const close = (v) => { if (!p.isConnected) return; p.remove(); document.removeEventListener('pointerdown', away, true); done(v); canvas.focus(); };
    const away = (e) => { if (!p.contains(e.target)) close(-1); };
    let group = '';
    items.forEach((it, i) => {
      if (it.group && it.group !== group) p.append(el('div', { className: 'bw-group', textContent: it.group }));
      group = it.group;
      const b = el('button', { type: 'button', textContent: it.text || '\u00a0', disabled: !!it.off });
      b.setAttribute('role', 'menuitem');
      if (i === chosen) b.setAttribute('aria-current', 'true');
      b.addEventListener('click', () => { close(i); it.run?.(); });
      p.append(b);
    });
    p.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close(-1);
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      const all = [...p.querySelectorAll('button:not(:disabled)')];
      if (step) { e.preventDefault(); all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus(); } else if (e.key.length === 1) all.find((b) => b.textContent.toLowerCase().startsWith(e.key.toLowerCase()))?.focus();
    });
    p.style.minWidth = `${width}px`;
    over.append(p);
    const h = Math.min(p.scrollHeight, 280);
    p.style.left = `${Math.max(0, Math.min(x, over.clientWidth - p.offsetWidth))}px`;
    p.style.top = `${y + h > over.clientHeight ? Math.max(0, over.clientHeight - h - 4) : y}px`;
    document.addEventListener('pointerdown', away, true);
    (p.querySelector('[aria-current]') ?? p.querySelector('button:not(:disabled)'))?.focus();
  }
  const choices = (m) => { const a = at(m.x, m.y), s = scale() / pageZoom(); pop(m.options, a.x, a.y + m.h * s, { width: m.w * s, chosen: m.index, done: (i) => act({ type: 'pick', index: i }) }); };
  const menu = (m) => { const a = at(m.x, m.y); pop([...(/^https?:/i.test(m.link ?? '') ? [{ text: 'Open link in a new tab', run: async () => { await act({ type: 'tab', do: 'new' }); go(m.link); } }, { text: 'Copy link', run: () => navigator.clipboard.writeText(m.link).catch(() => {}) }] : []), { text: 'Copy', run: () => copy(false) }, { text: 'Paste', run: async () => { const t = await navigator.clipboard.readText().catch(() => ''); if (t) send({ t: 'text', text: t }); } }, { text: 'Back', off: back.disabled, run: () => back.click() }, { text: 'Reload', run: () => reload.click() }], a.x, a.y); };

  // ---- the address bar ----------------------------------------------------------------------------------------------------------------------
  async function go(typed) {
    say(''); past.close(); hints.close();
    const url = addressOf(typed);
    try { wanted = new URL(url).host.replace(/^www\./, ''); } catch { wanted = 'the page'; }
    if (!shownTab() || shownTab().url === 'about:blank') canvas.dataset.on = '';
    now.error = null; paint(); // the answer comes when the page does; that something is happening shows at once
    if (real) { await act({ type: 'navigate', url }); return; }
    try { await open(typed, url); } finally { wanted = ''; paint(); }
  }
  async function open(typed, url) {
    const r = await act({ type: 'navigate', url });
    // an old site without https: tried the plain way once, when only a name was typed
    if (r?.status === 'error' && /CONNECTION|SSL|TUNNEL/.test(r.reason ?? '') && !/^https?:/i.test(typed.trim()) && url.startsWith('https://') && !url.startsWith('https://duckduckgo.com/?q=')) await act({ type: 'navigate', url: url.replace('https:', 'http:') });
  }
  bar.addEventListener('submit', (e) => { e.preventDefault(); if (address.value.trim()) { go(address.value); if (real) address.blur(); else canvas.focus(); } });
  address.addEventListener('focus', () => address.select());
  address.addEventListener('keydown', (e) => { e.stopPropagation(); if (hints.key(e)) return; if (e.key === 'Enter') { e.preventDefault(); bar.requestSubmit(); } if (e.key === 'Escape') { address.value = shownTab()?.url ?? ''; canvas.focus(); } });

  // before the app's and the address field's own keys
  document.addEventListener('keydown', (e) => {
    if (!real || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'h' || !box.checkVisibility() || document.querySelector('dialog:modal')) return;
    e.preventDefault(); e.stopPropagation(); hints.close(); past.toggle();
  }, true);

  // ---- the mouse and the keys: collected, sent together, one request at a time so they arrive in order ----------------------------------------
  let queue = [], sending = false;
  const sent = []; // who waits until everything has gone out
  const flushed = () => (sending || queue.length ? new Promise((k) => sent.push(k)) : null);
  function send(e) {
    const last = queue.at(-1);
    if (e.t === 'move' && last?.t === 'move') queue[queue.length - 1] = e;
    else if (e.t === 'wheel' && last?.t === 'wheel') Object.assign(last, { x: e.x, y: e.y, dx: last.dx + e.dx, dy: last.dy + e.dy });
    else queue.push(e);
    pump();
  }
  async function pump() {
    if (sending || !queue.length) return;
    sending = true;
    const events = queue.splice(0, 100);
    try { await post({ type: 'input', events }); } catch { /* the stream says it when the browser is gone */ }
    sending = false;
    if (!queue.length) sent.splice(0).forEach((f) => f());
    pump();
  }
  const scale = () => { const r = canvas.getBoundingClientRect(); return r.width / now.width || 1; };
  const at = (x, y) => { const r = canvas.getBoundingClientRect(), o = over.getBoundingClientRect(), s = scale(); return { x: (r.left - o.left + x * s) / pageZoom(), y: (r.top - o.top + y * s) / pageZoom() }; };
  const spot = (e) => { const r = canvas.getBoundingClientRect(), s = scale(); return { x: Math.round((e.clientX - r.left) / s), y: Math.round((e.clientY - r.top) / s) }; };
  canvas.addEventListener('pointermove', (e) => send({ t: 'move', ...spot(e) }));
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true }); send({ t: 'down', ...spot(e), b: e.button, n: clicks(e) }); e.preventDefault(); });
  canvas.addEventListener('pointerup', (e) => send({ t: 'up', ...spot(e), b: e.button, n: run.n }));
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); });
  canvas.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });
  canvas.addEventListener('wheel', (e) => { if (e.ctrlKey) return; e.preventDefault(); const k = e.deltaMode === 1 ? 32 : 1; send({ t: 'wheel', ...spot(e), dx: (e.shiftKey ? e.deltaY : e.deltaX) * k, dy: (e.shiftKey ? 0 : e.deltaY) * k }); }, { passive: false });
  const run = { n: 1, at: 0, x: 0, y: 0 }; // double and triple clicks
  function clicks(e) { const near = Math.abs(e.clientX - run.x) < 5 && Math.abs(e.clientY - run.y) < 5 && e.timeStamp - run.at < 500; Object.assign(run, { n: near ? (run.n % 3) + 1 : 1, at: e.timeStamp, x: e.clientX, y: e.clientY }); return run.n; }
  async function copy(cut) { await flushed(); const r = await post({ type: 'copy', cut }).catch(() => null); if (r?.text) await navigator.clipboard.writeText(r.text).catch(() => toast('The clipboard is not available here.')); }
  const down = new Set();
  function key(e, isDown) {
    if (e.isComposing || e.key === 'Dead' || e.key === 'Process') { if (isDown) paste.focus({ preventScroll: true }); return; } // an accent: the hidden field puts the letter together
    e.stopPropagation(); // the app's own shortcuts stay out of the page
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (isDown && mod && !e.altKey) {
      if (k === 'escape' && e.shiftKey) { address.focus(); e.preventDefault(); return; }
      if (k === 'v') return; // the paste event below brings the text
      if (k === 'c' || k === 'x') { copy(k === 'x'); e.preventDefault(); return; }
      if (k === 'l') { address.focus(); e.preventDefault(); return; }
      if (k === 'r') { reload.click(); e.preventDefault(); return; }
      if (k === 't') { act({ type: 'tab', do: 'new' }).then(() => address.focus()); e.preventDefault(); return; }
    }
    if (isDown && e.key === 'F5') { reload.click(); e.preventDefault(); return; }
    if (isDown && e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { (e.key === 'ArrowLeft' ? back : forward).click(); e.preventDefault(); return; }
    if (!isDown && !down.has(e.code)) return; // its press was the app's
    if (isDown) down.add(e.code); else down.delete(e.code);
    if (e.getModifierState('AltGraph') && e.key.length === 1) { if (isDown) { send({ t: 'release' }); send({ t: 'text', text: e.key }); } e.preventDefault(); return; } // @ and the like: Ctrl and Alt together mean something else to a page
    send({ t: 'key', down: isDown, key: e.key === ' ' ? 'Space' : e.key });
    e.preventDefault();
  }
  canvas.addEventListener('keydown', (e) => key(e, true));
  canvas.addEventListener('keyup', (e) => key(e, false));
  function release() { if (down.size) { down.clear(); send({ t: 'release' }); } }
  canvas.addEventListener('blur', release);
  const pasted = (e) => { const f = e.clipboardData?.getData('text/plain'); if (f) { send({ t: 'text', text: f }); e.preventDefault(); e.stopPropagation(); } };
  canvas.addEventListener('paste', pasted);
  document.addEventListener('paste', (e) => { if (document.activeElement === canvas && e.target !== canvas) pasted(e); });
  paste.addEventListener('compositionend', (e) => { if (e.data) send({ t: 'text', text: e.data }); paste.value = ''; canvas.focus({ preventScroll: true }); });
  paste.addEventListener('keydown', (e) => e.stopPropagation());
  // files for a page that asks for one
  const give = async (list) => { const files = await Promise.all([...list].map(async (f) => ({ name: f.name, type: f.type, data: await new Promise((k) => { const r = new FileReader(); r.onload = () => k(String(r.result).split(',')[1] ?? ''); r.readAsDataURL(f); }) }))); await act({ type: 'upload', files }); };
  pick.addEventListener('change', () => { if ([...pick.files].reduce((n, f) => n + f.size, 0) > 25 * 1024 * 1024) { toast('Files over 25 MB cannot be sent from here.'); give([]); } else give(pick.files); });
  pick.addEventListener('cancel', () => give([]));

  // ---- the page is as big as the room it has ---------------------------------------------------------------------------------------------------
  let sized = '';
  function size(force = false) {
    // clientWidth is in the app's own pixels: the page is that wide, and is drawn as much larger as the app is (its text is then as large as in a browser at that zoom)
    const w = stage.clientWidth, h = stage.clientHeight, dpr = Math.min(4, Math.max(0.5, (window.devicePixelRatio || 1) * pageZoom()));
    if (w < 40 || h < 40 || (!force && sized === `${w} ${h} ${dpr}`)) return;
    sized = `${w} ${h} ${dpr}`; ratio = dpr;
    send({ t: 'size', w, h, dpr, near: /^(127\.0\.0\.1|localhost|tauri\.localhost)$/.test(location.hostname) });
  }
  let later = 0;
  const resized = () => { clearTimeout(later); later = setTimeout(size, 120); };
  new ResizeObserver(resized).observe(stage);
  document.addEventListener('jarvis:zoom', resized); window.addEventListener('resize', resized); // the scale can change while the stage keeps its size
  document.addEventListener('jarvis:tab', () => { if (pane?.hidden && on) stop(); }); // nothing is sent for a picture nobody sees
  onLink((e) => { if (e.type === 'target' && !e.optimistic && pane?.isConnected && !pane.hidden) { stop(); setTimeout(() => start(pane), 50); } else if (e.type === 'state' && !on && pane?.isConnected && !pane.hidden) start(pane); });
  return { box, start, stop };
}
