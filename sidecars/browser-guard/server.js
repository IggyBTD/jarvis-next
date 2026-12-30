// The browser of the app, local HTTP only (127.0.0.1, bearer token from JARVIS_BROWSER_TOKEN): real Chrome, driven with Playwright. It has two
// sides, each with its own profile (cookies, storage, tabs): "model", JARVIS's, driven by the browser_* tools, and "view", the person's.
// The panel shows either side live (view_stream) and passes the person's mouse and keys on (view_input), in JARVIS's tab too: that is how a
// person signs in for JARVIS or solves a CAPTCHA. A site the person signs in to in a tab of their own is never driven by the model (F4-3).
// While the JARVIS window is open on this computer the model's side is not that Chrome but the window's own tabs (window-link.js): real browser
// views the person sees and shares. There the person can also lend one of their tabs, and that is then where he works on its site. They may be signed
// in there, so only looking around needs no question (read, scroll, open a page or a link of that site, back, reload, a search; guard.js); all
// else asks, whatever the mode. What is read there counts as private (yours: true in every answer, lentSite: the site, when it is only one).
// The rules are enforced here (guard.js). For both: every request and WebSocket is checked, private networks are blocked (the person may open
// one by typing its address), DNS is pinned. For the model: password and payment fields are never typed into; what would submit, pay, send
// or delete, a file going out and accepting a page's question need a single-use confirmation bound to the element and the address; typing
// asks once per site; a CAPTCHA pauses it until it is solved. It never solves or bypasses one.
//   node sidecars/browser-guard/server.js --port 4001 [--headed]
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { checkUrl, isSubmitLike, clickCommits, isSensitiveField, botCheck, isCheckFrame, site, looksLikeDeed, deedAddress, searchAddress, searchText, plainSearch } from './guard.js';
import { createPinProxy } from './pin-proxy.js';
import { createView } from './view.js';
import { createWindowLink } from './window-link.js';
import { outline } from './outline.js';
import { createSiteIcons } from './site-icon.js';
import { safeEqual, isMain, installProcessGuards } from '../../shared/util.js';

const KEYS = new Set(['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home', 'End', 'Space']);
const PAGE_CHARS = 8000, READ_CHARS = 12_000; // of the page's outline: after an action, and when the model reads
const CHANNELS = () => [...new Set([process.env.JARVIS_BROWSER_CHANNEL, 'chrome', 'msedge', undefined])];
async function firstChannel(start) { let last; for (const channel of CHANNELS()) { try { return await start(channel || undefined); } catch (e) { last = e; } } throw new Error(`no browser could be started (${String(last?.message).split('\n')[0]}). Install Google Chrome or run: npx playwright install chromium`); }

// profiles: the folder that keeps both profiles between runs (logins last); without it (tests) both sides are private windows of one browser.
// workspace: where the model's downloads go and the only place it may upload from. downloads: where the person's go.
// windowFile: where an open JARVIS window says how to reach its tabs.
export function createBrowserService({ policy, headed = false, allowLoopback = false, resolve, profiles = null, workspace = null, downloads = path.join(os.homedir(), 'Downloads'), windowFile = null, now = Date.now }) {
  let browser = null;
  const side = (name) => ({ name, context: null, starting: null, tabs: [], current: null, pin: null, win: false });
  const sides = { model: side('model'), view: side('view') };
  let paused = false; // the model's side only: 'check' (for robots), 'person' (they took the tab in hand) or 'stop' (they said so). The last two only the person ends
  let working = 0, seen = null; // seen: the tab whose outline the model has, the only one its refs mean anything in
  const checks = new Map(); // host -> { x, doc, at, n }: where a bot check stopped the model, so that it does not knock on that door again and again
  let nextTab = 1;
  const typedSites = new Set();
  const challenges = new Map();
  const hostCache = new Map();
  const personal = new Set(); // host:port of private addresses the person typed; only pages of those hosts may use them
  const opts = { allow: policy.allowDomains, deny: policy.denyDomains, allowLoopback, ...(resolve ? { resolve } : {}) };
  const place = (url) => { try { const u = new URL(url); return `${u.hostname.toLowerCase()}:${u.port || (/^(https|wss):$/.test(u.protocol) ? 443 : 80)}`; } catch { return null; } };

  const allowed = async (url) => {
    if (/^(data|blob|about):/.test(url)) return true;
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.username || u.password) return false; // this address alone, whatever its host
    const key = `${u.protocol}//${u.host}`;
    if (now() - hostCache.get(key) < 30_000) return true;
    // only a yes is kept: one lookup that failed does not shut the site for half a minute (lookup() keeps good answers itself)
    const { ok } = await checkUrl(url, opts);
    if (ok) { if (hostCache.size > 2000) hostCache.clear(); hostCache.set(key, now()); }
    return ok;
  };
  // the person's side: a private address counts when they typed it, and then only for that page itself
  const mine = (url, from) => personal.has(place(url)) && (personal.has(place(from)) || /^about:/.test(from ?? 'about:'));
  const topOf = (page) => { try { return page?.url() || 'about:blank'; } catch { return 'about:blank'; } };

  // ---- the tabs of the JARVIS window. Its two proxies: the web, and addresses of the person's own network, which only the views that show those use
  let pins = null;
  const rules = { allowLoopback, sites: { allow: policy.allowDomains, deny: policy.denyDomains }, ...(resolve ? { resolve } : {}) };
  const win = windowFile ? createWindowLink({
    file: windowFile,
    async proxies({ login, ...ports }) {
      if (pins && pins.login !== login.password) { await Promise.all([pins.web.close(), pins.home.close()]); pins = null; } // another window
      return (pins ??= { login: login.password, web: await createPinProxy({ ...rules, login, port: ports.web }), home: await createPinProxy({ ...rules, login, port: ports.home, allow: (host, port) => personal.has(`${host}:${port}`) }) });
    },
    // what the person typed in the address bar: as view_navigate has it (W-04)
    async typed(url) { const v = await checkUrl(url, opts); if (v.ok) return { as: 'web' }; if (!/private|local/.test(v.reason)) return { as: 'no', reason: v.reason }; personal.add(place(url)); return { as: 'home' }; },
    on(name, v) {
      const s = sides.model, x = s.tabs.find((n) => n.tab === v?.tab);
      if (name === 'page') { useWindow(); adopt(s, v.page, { tab: v.tab, lent: v.lent }); }
      if (name === 'gone' && x) x.why = v.why;
      if (name === 'person' && working && x) halt('person');
      if (name === 'answered' && x) x.dialog = null; // the person answered the page's question in the view
      if (name === 'download' && x) x.download = { name: v.name, from: String(v.from).slice(0, 300), save: async () => keep(v.name, (f) => fs.promises.copyFile(v.file, f).then(() => fs.promises.rm(v.file, { force: true }))) };
      if (name === 'down' && s.win) { Object.assign(s, { context: null, tabs: [], current: null, pin: null, win: false }); if (paused !== 'stop') paused = false; for (const w of waiting) w(); } // a stop holds, whatever drives his tabs
      tell();
    },
  }) : null;
  const waiting = new Set(); // what ends a wait at once: the person said stop, or the window is gone
  const tell = () => win?.say({ working: working > 0, paused: paused || null, front: sides.model.current?.tab ?? null });
  function halt(why) { paused = why; win?.halt(why === 'person' || why === 'stop'); for (const w of waiting) w(); view.changed(); }
  function goOn() { paused = false; win?.halt(false); view.changed(); }
  // from the hidden Chrome to the window
  function useWindow() { const s = sides.model; if (s.win) return; const old = { context: s.context, pin: s.pin }; Object.assign(s, { context: win.context, pin: pins.web, win: true, tabs: [], current: null }); (async () => { await old.context?.close().catch(() => {}); await old.pin?.close(); })(); }

  async function open(s) {
    if (s.name === 'model' && await win?.up()) { useWindow(); return; }
    // DNS is pinned (F4-3): every context goes through a proxy of its own, so the browser never resolves a name; the proxy resolves it once,
    // refuses private answers and connects to the address it checked (pin-proxy.js)
    s.pin ??= await createPinProxy({ allowLoopback, sites: { allow: policy.allowDomains, deny: policy.denyDomains }, ...(resolve ? { resolve } : {}), ...(s.name === 'view' ? { allow: (host, port) => personal.has(`${host}:${port}`) } : {}) });
    // Playwright answers the proxy's question for a password by holding every request, and that turns Chrome's cache off: each page then asks the site for
    // everything again, marked no-cache, which is slow and looks like a machine. The model's requests are held anyway; the person's side signs in once.
    const login = { username: s.pin.username, password: s.pin.password };
    const o = { acceptDownloads: true, serviceWorkers: 'block', permissions: [], viewport: s.name === 'view' ? view.size() : { width: 1280, height: 800 }, deviceScaleFactor: s.name === 'view' ? view.dpr() : 1, proxy: { server: s.pin.url, ...(s.name === 'model' ? login : {}) } };
    if (profiles) {
      const dir = path.join(profiles, s.name === 'view' ? 'you' : 'jarvis');
      fs.mkdirSync(dir, { recursive: true });
      // the person's side has sound, as a browser does; it comes out of this computer
      s.context = await firstChannel((channel) => chromium.launchPersistentContext(dir, { ...o, channel, headless: !headed, ...(s.name === 'view' ? { ignoreDefaultArgs: ['--mute-audio'] } : {}) }));
    } else {
      browser ??= await firstChannel((channel) => chromium.launch({ headless: !headed, channel }));
      s.context = await browser.newContext(o);
    }
    const c = s.context;
    c.on('close', () => { if (s.context === c) { s.context = null; s.tabs = []; s.current = null; view.changed(); } });
    // Everything either side asks for goes through its proxy, which checks it. The model's requests are checked here as well, before they leave
    // the page. The person's are not: that costs seconds per page and Chrome's cache. It starts once they open a private address (see personal).
    if (s.name === 'view') await signIn(c, login);
    if (s.name === 'model' || personal.size) await inspect(s);
    c.on('page', (page) => adopt(s, page));
    for (const page of c.pages()) adopt(s, page);
  }
  // Gives Chrome the proxy's password once, on a page that is closed again: it keeps it as long as it runs. The address is one the proxy always refuses.
  // ponytail: if Chrome's network process ever crashes the password is gone with it, and the browser has to be started again
  async function signIn(c, login) {
    const p = await c.newPage(), cdp = await c.newCDPSession(p);
    cdp.on('Fetch.requestPaused', (e) => cdp.send('Fetch.continueRequest', { requestId: e.requestId }).catch(() => {}));
    cdp.on('Fetch.authRequired', (e) => cdp.send('Fetch.continueWithAuth', { requestId: e.requestId, authChallengeResponse: e.authChallenge.source === 'Proxy' ? { response: 'ProvideCredentials', ...login } : { response: 'CancelAuth' } }).catch(() => {}));
    await cdp.send('Fetch.enable', { handleAuthRequests: true });
    const r = await p.goto('http://10.0.0.0/', { timeout: 10_000 }).catch(() => null);
    await p.close();
    if (r?.status() !== 403) throw new Error('the browser could not sign in to its own proxy');
  }
  // Every request a page makes, redirects and subresources included, is checked; a blocked one is aborted.
  async function inspect(s) {
    const c = s.context;
    if (!c || s.inspected === c) return;
    s.inspected = c;
    await c.route('**/*', async (route) => {
      const r = route.request(); let page = null;
      try { page = r.frame().page(); } catch { /* a page that is just opening */ }
      const ok = await allowed(r.url()) || (s.name === 'view' && mine(r.url(), r.isNavigationRequest() && s.tabs.find((x) => x.page === page)?.going ? 'about:' : topOf(page)));
      await (ok ? route.continue() : route.abort('blockedbyclient')).catch(() => {});
    });
    // route() does not see WebSockets: ws: and wss: are checked here as http: and https:, and a refused one is closed unopened
    await c.routeWebSocket(/.*/, async (ws) => { const u = ws.url().replace(/^ws/i, 'http'); if (await allowed(u) || (s.name === 'view' && personal.has(place(u)) && s.tabs.some((x) => personal.has(place(topOf(x.page)))))) ws.connectToServer(); else ws.close(); });
  }
  let fronts = 0; // counts up, so that of several lent tabs the one that was in front last is known
  const pathOf = (url) => { try { return new URL(url).pathname; } catch { return '/'; } };
  // A page of either side becomes a tab: opened by us, by a link, or by the page itself. One that a page opened comes to the front of its side.
  // here: the tab of the JARVIS window it is ({ tab, lent }), if it is one.
  function adopt(s, page, here = {}) {
    const had = s.tabs.find((x) => x.page === page);
    if (had) return had;
    const x = { id: `p${nextTab++}`, side: s.name, page, title: '', loading: false, going: false, dialog: null, download: null, error: null, waiters: new Set(), ...here, ...(here.lent ? { began: pathOf(page.url()), fronted: ++fronts } : {}) };
    const at = s.tabs.indexOf(s.current);
    s.tabs.splice(at < 0 ? s.tabs.length : at + 1, 0, x);
    const from = s.current;
    s.current = x;
    const title = async () => { x.title = await page.title().catch(() => ''); view.changed(); };
    page.on('close', () => { const i = s.tabs.indexOf(x); if (i < 0) return; s.tabs.splice(i, 1); if (s.current === x) s.current = s.tabs[i] ?? s.tabs[i - 1] ?? null; view.gone(x, s.current); });
    page.on('framenavigated', (f) => { if (f === page.mainFrame()) { x.error = null; x.loading = true; title(); } });
    page.on('domcontentloaded', title);
    if (s.name === 'model') page.on('response', (r) => { try { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) { const h = r.headers(); x.doc = { status: r.status(), check: h['cf-mitigated'] === 'challenge' || ['challenge', 'captcha'].includes(h['x-amzn-waf-action']) }; } } catch { /* the page is closing */ } });
    page.on('load', () => { x.loading = false; title(); });
    page.on('dialog', (d) => question(x, d));
    if (!x.tab) { page.on('filechooser', (c) => { if (view.watches(x)) view.chooser(x, c); }); page.on('download', (d) => downloaded(x, d)); } // the window does both itself
    view.opened(x, from);
    return x;
  }
  async function tab(name, { fresh = false } = {}) {
    const s = sides[name];
    if (!s.context) await (s.starting ??= open(s).finally(() => { s.starting = null; }));
    if (!fresh && s.current && !s.current.page.isClosed()) return s.current;
    const blank = !fresh && s.tabs.find((x) => !x.page.isClosed());
    if (blank) { s.current = blank; return blank; }
    const x = adopt(s, await s.context.newPage());
    s.current = x;
    return x;
  }
  const ensure = async (name = 'model') => (await tab(name)).page;
  const viewState = () => { const p = sides.view.current?.page; return { running: !!p && !p.isClosed(), url: p && !p.isClosed() ? p.url() : null }; };
  async function closeSide(name) { const s = sides[name], c = s.context; if (s.win) { for (const x of [...s.tabs]) await win.close(x.tab); return; } s.context = null; s.tabs = []; s.current = null; await c?.close().catch(() => {}); await s.pin?.close(); s.pin = null; view.changed(); }

  // A question the page asks (alert, confirm, prompt, leave page?). The person answers it in the panel when they are looking at that tab. For
  // the model an alert is just read; a confirm or prompt waits for browser_dialog, where saying yes needs the person's approval.
  function question(x, d) {
    const q = { type: d.type(), message: d.message().slice(0, 1000), value: d.defaultValue(), answer: async (yes, text) => { if (x.dialog !== q) return; x.dialog = null; view.changed(); await (yes ? d.accept(q.type === 'prompt' ? String(text ?? '') : undefined) : d.dismiss()).catch(() => {}); } };
    x.dialog = q;
    if (x.quiet && q.type === 'beforeunload') { x.unsaved = true; q.answer(false); return; } // something of the person's is not saved there: they are asked first (quietly)
    if (x.tab && !working) return; // the person's own doing, in a tab of the window: they see it there and answer it there
    if (x.side === 'model' ? ['alert', 'beforeunload'].includes(q.type) : !view.watches(x)) { if (x.side === 'model') x.said = q.message; q.answer(x.side === 'model'); return; }
    view.changed();
    for (const w of x.waiters) w();
  }
  const freeName = (dir, name) => { const safe = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '_').slice(0, 150) || 'download'; const e = path.extname(safe), b = safe.slice(0, safe.length - e.length); for (let i = 0; ; i++) { const f = path.join(dir, i ? `${b} (${i})${e}` : safe); if (!fs.existsSync(f)) return f; } };
  const keep = async (name, put) => { const dir = path.join(workspace, 'downloads'); fs.mkdirSync(dir, { recursive: true }); const f = freeName(dir, name); await put(f); return f; };
  // The person's downloads go to their Downloads folder, as in any browser. The model's wait for browser_save_download, which asks.
  async function downloaded(x, d) {
    const name = d.suggestedFilename();
    if (x.side === 'model') { x.download = { name, from: d.url().slice(0, 300), save: () => keep(name, (f) => d.saveAs(f)) }; return; }
    try { fs.mkdirSync(downloads, { recursive: true }); const f = freeName(downloads, name); view.say({ download: name, state: 'started' }); await d.saveAs(f); view.say({ download: path.basename(f), state: 'done' }); } catch { view.say({ download: name, state: 'failed' }); }
  }

  const view = createView({ sides, tab, now, tell });
  const siteOf = createSiteIcons({ allowed, pin: () => sides.model.pin }); // JARVIS's side only: the person's sites are nobody's business
  const shot = async (p) => { const x = sides.model.tabs.find((n) => n.page === p); return x?.tab ? win.shot(x.tab) : (await p.screenshot({ type: 'jpeg', quality: 60, scale: 'css' })).toString('base64'); };

  async function describe(loc) {
    return loc.first().evaluate((el) => {
      // the link this is, if pressing it would only open its address
      const link = (n) => {
        const a = n.closest('a[href], button, input, select, textarea, label, summary, [role=button], [contenteditable], [onclick]');
        if (a?.tagName !== 'A' || typeof a.href !== 'string' || /^(button|menuitem|switch|checkbox|radio|option)/.test(a.getAttribute('role') ?? '') || ['download', 'data-method', 'data-confirm', 'data-turbo-method', 'data-turbo-confirm'].some((k) => a.hasAttribute(k))) return null;
        return { href: a.href, says: [a.innerText, a.getAttribute('aria-label'), a.title, ...[...a.querySelectorAll('img[alt]')].map((i) => i.alt)].filter(Boolean).map((t) => String(t).slice(0, 300)) };
      };
      // a search box, or the button that sends one: a field that is the only one to write in, and where its words would go (address, without them)
      const search = (n) => {
        try {
          const f = n.form ?? n.closest('form'), sender = (b) => ['submit', 'image'].includes(b.type), own = sender(n) ? n : null;
          const texts = (f ? [...f.elements] : [n]).filter((e) => e.matches('textarea, input:not([type=hidden], [type=submit], [type=button], [type=image], [type=reset], [type=checkbox], [type=radio])'));
          if (texts.length !== 1 || (!own && texts[0] !== n)) return null;
          const e = texts[0], by = own ?? (f && [...f.elements].find(sender)), of = (k) => by?.getAttribute(`form${k}`) ?? f.getAttribute(k) ?? '';
          let address = null;
          if (f) {
            if (!/^(get)?$/i.test(of('method'))) return null;
            const u = new URL(of('action') || location.href, document.baseURI), data = new FormData(f); data.delete(e.name);
            u.hash = ''; u.search = String(new URLSearchParams([...data].filter(([, v]) => typeof v === 'string'))); if (by?.name) u.searchParams.append(by.name, by.value); address = u.href;
          }
          return { type: e.tagName === 'TEXTAREA' ? '' : e.type, name: e.name, role: e.getAttribute('role') ?? '', hint: `${e.placeholder} ${e.getAttribute('aria-label') ?? ''} ${e.title}`, inSearch: !!e.closest('search, [role=search]'), form: !!f, address, sends: by ? by.innerText || by.value || by.getAttribute('aria-label') || '' : '', frame: location.href, value: e.value };
        } catch { return null; } // a page can give its fields names that hide the form's own
      };
      // What a click on this lands on: the element at its middle, and the button, link or field that one sits in
      const press = (n) => {
        const CONTROL = 'button, a[href], input, textarea, select, label, summary, [onclick], [role=button], [role=link], [role=tab], [role=option], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=checkbox], [role=radio], [role=switch]';
        const up = (e) => e.parentElement ?? e.getRootNode().host;
        const box = n.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
        let at = document.elementFromPoint(x, y);
        while (at?.shadowRoot) { const inner = at.shadowRoot.elementFromPoint(x, y); if (!inner || inner === at) break; at = inner; }
        let inside = at; while (inside && inside !== n) inside = up(inside);
        if (!inside) at = n;
        let c = at; while (c && !c.matches(CONTROL)) c = up(c);
        const found = !!c; c ??= at;
        if (c.tagName === 'LABEL' && c.control) c = c.control;
        const type = c.getAttribute('type') ?? '', field = c.matches('textarea, select, [contenteditable]:not([contenteditable=false]), input:not([type=button], [type=submit], [type=reset], [type=image])');
        const words = (e) => [e.innerText, e.tagName === 'INPUT' ? e.value : '', e.getAttribute('aria-label'), e.getAttribute('title'), ...[...e.querySelectorAll('img[alt]')].map((i) => i.alt)];
        const form_ = c.form ?? c.closest('form');
        return {
          tag: c.tagName.toLowerCase(), type, does: c.type ?? '', role: c.getAttribute('role') ?? '', insideForm: !!form_, download: c.hasAttribute('download'),
          consent: !!c.closest('[id*=cookie i], [class*=cookie i], [id*=consent i], [class*=consent i], [aria-label*=cookie i]'),
          says: field ? [] : [...words(c), ...(found || c === n ? [] : words(n))].filter((t) => typeof t === 'string' && t.trim()).map((t) => t.slice(0, 300)),
          to: c.getAttribute('formaction') ?? form_?.getAttribute('action') ?? c.getAttribute('href') ?? '',
        };
      };
      const form = (n) => { const f = n.closest('form'); return { get: !!f && f.method === 'get' && !f.querySelector('input[type=password], input[autocomplete^=cc-]') }; }; return {
      tag: el.tagName.toLowerCase(), type: el.getAttribute('type') ?? '', role: el.getAttribute('role') ?? '', name: el.getAttribute('name') ?? '', id: el.id ?? '',
      autocomplete: el.getAttribute('autocomplete') ?? '', placeholder: el.getAttribute('placeholder') ?? '', ariaLabel: el.getAttribute('aria-label') ?? '',
      does: el.type ?? '', text: (el.innerText || el.value || el.getAttribute('aria-label') || '').slice(0, 120), insideForm: !!el.closest('form'), src: el.tagName === 'IFRAME' ? el.src : '', frame: location.href, ...form(el), link: link(el), search: search(el), press: press(el),
    }; });
  }
  // ref: from the page's outline (outline.js); it means that element of that page and nothing after a new outline. A text is looked for as a
  // button, link or field by that name first, then anywhere.
  const locate = async (p, { ref, selector, text }) => {
    if (ref && seen !== p) throw new Error('another tab is in front now: read it first, the marks are of the other page');
    if (ref) return p.locator(`aria-ref=${ref}`);
    if (selector) return p.locator(selector);
    for (const role of ['button', 'link', 'tab', 'menuitem', 'option', 'checkbox', 'radio']) { const l = p.getByRole(role, { name: String(text) }); if (await l.count()) return l; }
    return p.getByText(String(text), { exact: false });
  };
  const label = (d) => `${d.tag}${d.type ? `[type=${d.type}]` : ''} "${d.text}"`.trim();

  // Whether the element a question was about is still there and still says and does what it did then
  const shown = (d) => JSON.stringify([d.tag, d.type, d.role, d.name, d.id, d.placeholder, d.ariaLabel, d.frame, d.link, d.press, ['input', 'textarea'].includes(d.tag) ? '' : d.text]);
  const same = (el, d) => async () => (await el.evaluate((n) => n.isConnected)) && shown(await describe({ first: () => el })) === shown(d);
  // The element itself, held on to: what a yes presses is this one, not whatever answers to the same ref, selector or words by then
  const hold = async (loc) => { const el = await loc.first().elementHandle({ timeout: 5000 }); await el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {}); return { el, first: () => el }; };

  async function challenge(p, kind, element, reason, action, { picture = true, still } = {}) {
    const id = crypto.randomBytes(12).toString('hex');
    const c = { id, kind, element, page: p, url: p.url(), expires: now() + 120_000, action, still };
    challenges.set(id, c);
    return { status: 'needs_approval', id, kind, element, url: c.url, reason, ...(picture ? { screenshot: await shot(p) } : {}) };
  }
  // A bot check, as botCheck in guard.js sees it, from what is on the page now
  async function look(x) {
    const p = x.page, frames = [];
    const text = await p.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    for (const f of p.frames()) if (isCheckFrame(f.url())) { const e = await f.frameElement().catch(() => null), b = await e?.boundingBox().catch(() => null); if (b) frames.push({ url: f.url(), width: b.width, height: b.height, visible: b.y > -1000 && b.x > -1000 && await e.isVisible().catch(() => false) }); }
    const fields = frames.length > 0 && await p.locator('input:not([type=hidden],[type=submit],[type=button],[type=image],[type=checkbox]):visible, textarea:visible, select:visible').count().catch(() => 0) > 0;
    return botCheck({ frames, text, title: await p.title().catch(() => ''), challenged: !!x.doc?.check, fields });
  }
  const STOP = 'A bot check of this site is in the way, and only a person may pass it. Do not open this site again by yourself. Use another source, or if it has to be this site ask the user to solve the check in the Browser tab of the panel (the tab marked JARVIS) and call browser_resume when they say it is done.';
  const captcha = async (p, name = 'model') => {
    const x = sides[name].tabs.find((n) => n.page === p) ?? { page: p };
    let k = await look(x);
    if (k === 'passing' && name === 'model') { for (const until = now() + 8000; k === 'passing' && now() < until;) { await new Promise((r) => setTimeout(r, 400)); k = await look(x); } if (k !== 'passing') { await settle(p); k = await look(x); } } // most let a visitor through by themselves
    x.box = k === 'box';
    const host = place(p.url());
    if (!k || k === 'box' || (k === 'passing' && name === 'view')) { if (name === 'model') checks.delete(host); return null; }
    if (name === 'model') { const had = checks.get(host); checks.set(host, { x, doc: x.doc, at: now(), n: had && now() - had.at < 600_000 ? had.n + (had.doc !== x.doc) : 1 }); paused = 'check'; view.changed(); }
    return { status: 'captcha', message: STOP };
  };
  const settle = async (p) => { await p.waitForLoadState('domcontentloaded', { timeout: 5000 }).catch(() => {}); await p.waitForLoadState('networkidle', { timeout: 1200 }).catch(() => {}); }; // a page that fills itself in gets a moment
  const outlineOf = async (p, o) => { seen = p; return outline(await p.ariaSnapshot({ mode: 'ai', timeout: 8000 }).catch(() => ''), o); };
  // What the model gets after anything it did: where it is, what happened, and the page as it is now
  async function done(p, name = 'model') {
    const stop = await captcha(p, name);
    if (stop) return stop;
    const base = { status: 'ok', url: p.url(), title: await p.title().catch(() => '') };
    if (name !== 'model') return base;
    const x = sides.model.tabs.find((n) => n.page === p), extra = {};
    if (x?.lent) extra.tab = 'This is the tab the user lent you. Stay in it for this site. They may be signed in there: reading, links and searches just run, everything else asks them first.';
    else { const l = lentFor(); if (l) extra.tab = `This is a tab of your own, without the user's logins. The tab they lent you (${site(l.page.url())}, ${l.id}) is still there. Tell them you opened another one.`; }
    if (x?.said) { extra.pageSaid = x.said; x.said = null; }
    if (x?.box) extra.check = 'This page has a bot check to tick. Only the user can do that, in the Browser tab.';
    if (x?.doc?.status >= 400) extra.answered = `${x.doc.status}: the site did not give the page. Do not try it again and again, use another source.`;
    if (x?.download) extra.download = `${x.download.name} (browser_save_download keeps it)`;
    if (sides.model.tabs.length > 1) extra.tabs = sides.model.tabs.length;
    return { ...base, ...extra, page: (await outlineOf(p, { max: PAGE_CHARS })).text };
  }
  // Does one thing on the model's page. A question of the page stops the wait: the click only ends once it is answered.
  async function run(x, fn) {
    const p = x.page, before = sides.model.current;
    // A click or a key may set off a new page a moment later: that one is waited for, or the model would be shown the page it just left
    let going = false;
    const main = (q) => { try { return q.isNavigationRequest() && q.frame() === p.mainFrame(); } catch { return false; } };
    const started = (q) => { if (main(q)) going = true; }, ended = (q) => { if (main(q)) going = false; }, arrived = (f) => { if (f === p.mainFrame()) going = false; };
    p.on('request', started); p.on('requestfailed', ended); p.on('framenavigated', arrived);
    let wake; const asked = new Promise((k) => { wake = k; x.waiters.add(k); waiting.add(k); });
    try {
      const work = (async () => { await fn(p); const until = now() + 10_000; do { await new Promise((k) => setTimeout(k, 120)); } while (going && now() < until); await settle(p); })();
      work.catch(() => {});
      await Promise.race([work, asked]);
      if (paused === 'person' || paused === 'stop') return { status: 'stopped', message: HALT[paused] };
      if (x.tab && !sides.model.win) return { status: 'error', reason: 'the JARVIS window was closed, and this tab with it. Open the page again if it is still needed' };
      if (p.isClosed() && x.lent) return { status: 'error', reason: GONE[x.why] ?? GONE.taken };
      if (x.dialog) return { status: 'ok', question: x.dialog.message, kind: x.dialog.type, note: 'The page waits for an answer: browser_dialog.' };
      const now_ = sides.model.current ?? before; // a link that opened a new tab: go on there
      if (now_ !== x) await settle(now_.page);
      return await done(now_.page);
    } finally { x.waiters.delete(wake); waiting.delete(wake); p.off('request', started); p.off('requestfailed', ended); p.off('framenavigated', arrived); }
  }
  const HALT = { person: 'The user has taken this tab in hand. Stop using the browser and say so in one sentence; they let you go on with the button in the Browser tab.', stop: 'The user stopped you in the browser. Do not go on there. Say so in one sentence; they let you go on with the button in the Browser tab.' };
  const GONE = { left: 'the tab went to another site, so it is only the user\'s again. They have to lend it once more for that site', taken: 'the user took the tab back', back: 'the tab was given back to the user', closed: 'the tab was closed' };
  const LENT = 'this is your own tab, where you may be signed in';
  // Does it, or in a lent tab asks first: there everything but looking does, whatever the mode
  const go = (x, what, act, still) => (x.lent ? challenge(x.page, 'yours', what, LENT, act, { still }) : act());
  // The tab he is at. lent: this step was not asked about before, because it is one in the tab the person lent (server/core/tool-router.js), so
  // there it has to happen or nowhere. words: whether his own words may go to that site unasked; not in a chat that holds a mail, a file or another account.
  async function at(args) { const x = await tab('model'); if (args.lent && !(x.lent && x.id === args.lent)) throw new Error('the tab the user lent is not in front any more, or they took it back. Look at browser_tabs and go on from there'); return x; }
  // What only looks around in a lent tab is done at once. When the page says something in it is not saved, leaving it is the person's to say.
  async function quietly(x, what, act, still) {
    x.quiet = true; x.unsaved = false;
    try { const r = await act(); if (!x.unsaved) return r; } catch (e) { if (!x.unsaved) throw e; } finally { x.quiet = false; }
    return challenge(x.page, 'yours', what, 'something on this page is not saved and would be lost', act, { still });
  }
  // The address a link of a lent tab opens, when that is all it does. It is opened as an address, not pressed: no script of the page runs for it.
  const opens = (d, p) => { const here = site(p.url()), to = d.link?.href, bare = (u) => u.split('#')[0]; return to && here && site(d.frame) === here && site(to) === here && bare(to) !== bare(p.url()) && !deedAddress(to) && !d.link.says.some((t) => looksLikeDeed(t)) ? to : null; };
  const named = (d) => d.link.says.some((t) => /[\p{L}\p{N}]/u.test(t)); // an icon alone does not say what its link is for
  const looksUp = (d, x) => plainSearch(d.search, { here: site(x.page.url()), began: x.began });
  // Whether he may open this address of the site unasked: one the page itself links to, or one of his that carries nothing or only a search
  async function plainAddress(url, x, words) {
    if (deedAddress(url)) return false;
    const all = await x.page.evaluateHandle((u) => [...document.links].filter((a) => a.href === u).slice(0, 10), url), n = await all.evaluate((l) => l.length);
    let known = false; // a link there says in words where it goes
    for (let i = 0; i < n; i++) { const el = (await all.evaluateHandle((l, k) => l[k], i)).asElement(), d = el && await describe({ first: () => el }); if (!d || !opens(d, x.page)) return false; known ||= named(d); }
    const u = new URL(url);
    return known || (!u.search && !u.hash && (words === true || u.pathname === '/')) || (words === true && searchAddress(url, x.began));
  }
  // Back and forward ask the site for that address again: not unasked when it does something, or is of another site
  async function stepsFreely({ lent }, x, step) { if (!lent) return false; const to = await win.beside(x.tab, step); return to === null || (site(to) === site(x.page.url()) && !deedAddress(to)); }
  const lentFor = (url) => { const all = sides.model.tabs.filter((x) => x.lent && !x.page.isClosed() && (url === undefined || (site(url) && site(x.page.url()) === site(url)))); return all.includes(sides.model.current) ? sides.model.current : all.sort((a, b) => b.fronted - a.fronted)[0] ?? null; };
  const front = (x) => { sides.model.current = x; if (x.lent) x.fronted = ++fronts; view.changed(); };
  const point = async (p, loc) => { const at = sides.model.tabs.find((x) => x.page === p)?.tab; const b = await loc.first().boundingBox().catch(() => null); if (!b) return; const x = b.x + b.width / 2, y = b.y + b.height / 2; if (at) await win.mark(at, x, y); else view.mark(p, x, y); }; // shown to whoever is watching
  // Whether pressing this only looks something up: a form that puts its fields in the address (a search), with nothing on it that says otherwise
  const DOES = policy.submitPatterns.filter((w) => !['submit', 'enviar', 'envoyer', 'send'].includes(w));
  const SENDS = /\b(submit|send|apply|enviar|envoyer)\b/gi; // what the button of a search may well say
  const lookup = (d) => d.get && !isSubmitLike({ tag: 'button', type: '', text: d.text, role: 'button', patterns: DOES }) && !d.press.says.some((t) => looksLikeDeed(t.replace(SENDS, '')));
  const SEARCH = /^(q|query|search|s|search_query|searchterm|keywords?|buscar|recherche)$/i;

  const actions = {
    async navigate({ url, lent, words }) {
      const v = await checkUrl(String(url ?? ''), opts);
      if (!v.ok) return { status: 'refused', reason: v.reason };
      // A site that stopped the model at a check: still waiting in its tab, or tried twice already, it is not asked again (for ten minutes)
      const c = checks.get(place(url));
      if (c && now() - c.at < 600_000) {
        const waits = !c.x.page.isClosed() && place(c.x.page.url()) === place(url);
        if (waits ? await look(c.x) : c.n > 1) return { status: 'captcha', message: STOP };
        if (waits) { checks.delete(place(url)); goOn(); } // the person has solved it
      }
      const s = sides.model;
      if (!paused && s.context && !s.win && await win?.up()) useWindow(); // the window was opened meanwhile
      // the site of a tab the person lent: there. Any other: a tab of his own, without the person's logins
      const theirs = paused ? null : lentFor(url);
      if (lent && theirs?.id !== lent) return { status: 'error', reason: 'the user took the tab back, or it went to another site. Try again' };
      if (theirs) {
        front(theirs);
        const to = new URL(url).href, what = `Open ${to}`, act = () => run(theirs, (p) => p.goto(to, { timeout: 30_000, waitUntil: 'domcontentloaded' }));
        return lent && !v.ask && await plainAddress(to, theirs, words) ? quietly(theirs, what, act) : challenge(theirs.page, 'yours', what, v.ask ?? LENT, act);
      }
      const own = s.current?.lent && s.tabs.findLast((t) => !t.lent && !t.page.isClosed());
      if (own && !paused) s.current = own;
      const x = await tab('model', { fresh: !!paused || !!s.current?.lent }); // another source: the check stays open in its tab for the person
      if (paused) goOn();
      const open_ = () => run(x, (p) => p.goto(url, { timeout: 30_000, waitUntil: 'domcontentloaded' }));
      return v.ask ? challenge(x.page, 'navigate', url.slice(0, 200), v.ask, open_) : open_();
    },
    async click(args) {
      const x = await at(args), p = x.page;
      const loc = await locate(p, args);
      if (!(await loc.count())) return { status: 'error', reason: args.ref ? 'that ref is not on the page any more: read it again' : 'no such element' };
      const held = await hold(loc), d = await describe(held), still = same(held.el, d);
      if (isCheckFrame(d.src) || isCheckFrame(d.frame)) return { status: 'refused', reason: 'a bot check is never clicked by JARVIS: ask the user to do it in the Browser tab' };
      if (args.lent && !args.double && args.button !== 'right') {
        const to = opens(d, p);
        if (to && named(d)) return quietly(x, `Open ${to}`, () => run(x, async () => { await point(p, held); await p.goto(to, { timeout: 30_000, waitUntil: 'domcontentloaded', referer: p.url() }); }), still);
      }
      const act = () => run(x, async () => { await held.el.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {}); await point(p, held); await held.el.click({ timeout: 10_000, button: args.button === 'right' ? 'right' : 'left', clickCount: args.double ? 2 : 1 }); });
      const sends = ['submit', 'image'].includes(d.does);
      if (args.lent && args.words === true && sends && !args.double && args.button !== 'right' && looksUp(d, x) && searchText(d.search.value)) return quietly(x, `Search for "${d.search.value}"`, act, still);
      // in a lent tab every click asks as the person's own (go), so only what plainly submits is asked about as that
      if ((x.lent ? isSubmitLike({ ...d, patterns: policy.submitPatterns }) : clickCommits(d.press, policy.submitPatterns)) && !lookup(d)) return challenge(p, 'submit', label(d), 'this would submit, pay, send, delete or confirm', act, { still });
      return go(x, `Press ${label(d)}`, act, still);
    },
    async type({ ref, selector, text, lent, words }) {
      const x = await at({ lent }), p = x.page;
      if (typeof text !== 'string' || text.length > 5000) return { status: 'refused', reason: 'text must be a string of at most 5000 characters' };
      const loc = await locate(p, { ref, selector: ref ? null : selector });
      if (!(await loc.count())) return { status: 'error', reason: ref ? 'that ref is not on the page any more: read it again' : 'no such element' };
      const held = await hold(loc), d = await describe(held), still = same(held.el, d);
      if (isSensitiveField(d)) return { status: 'refused', reason: 'password and payment fields are never typed into by JARVIS' };
      if (!['input', 'textarea'].includes(d.tag) && !(await held.el.evaluate((el) => el.isContentEditable))) return { status: 'refused', reason: 'that element does not take text' };
      const site = new URL(p.url()).host;
      const act = async () => { typedSites.add(site); const r = await run(x, async () => { await point(p, held); await held.el.fill(text, { timeout: 10_000 }); await held.el.focus().catch(() => {}); }); return { ...r, typedInto: label(d) }; };
      if (lent && words === true && searchText(text) && looksUp(d, x)) return act();
      if (x.lent) return go(x, `Type "${text.slice(0, 200)}" into ${label(d)}`, act, still);
      return typedSites.has(site) ? act() : challenge(p, 'type', label(d), `first time typing on ${site}`, act, { still });
    },
    async select({ ref, selector, option }) {
      const x = await tab('model'), p = x.page, loc = await locate(p, { ref, selector: ref ? null : selector });
      if (!(await loc.count())) return { status: 'error', reason: 'no such element' };
      if (await loc.first().evaluate((el) => el.tagName) !== 'SELECT') return { status: 'error', reason: 'that is not a list: click it, then click the choice' };
      const held = await hold(loc), d = await describe(held);
      return go(x, `Choose "${String(option).slice(0, 100)}"`, () => run(x, async () => { await point(p, held); await held.el.selectOption({ label: String(option) }, { timeout: 3000 }).catch(() => held.el.selectOption(String(option), { timeout: 3000 })); }), same(held.el, d));
    },
    async hover(args) { const x = await tab('model'), loc = await locate(x.page, args); if (!(await loc.count())) return { status: 'error', reason: 'no such element' }; return run(x, async (p) => { await point(p, loc); await loc.first().hover({ timeout: 10_000 }); }); },
    async scroll({ to, ref }) {
      const x = await tab('model');
      return run(x, async (p) => { if (ref) { await p.locator(`aria-ref=${ref}`).scrollIntoViewIfNeeded({ timeout: 5000 }); return; } await p.evaluate((d) => { const h = innerHeight * 0.85; scrollTo({ top: d === 'top' ? 0 : d === 'bottom' ? document.documentElement.scrollHeight : scrollY + (d === 'up' ? -h : h), behavior: 'instant' }); }, String(to ?? 'down')); });
    },
    async wait({ text, seconds }) {
      const x = await tab('model');
      return run(x, async (p) => { if (text) await p.getByText(String(text)).first().waitFor({ timeout: 20_000 }); else await p.waitForTimeout(Math.min(20, Math.max(1, Number(seconds) || 2)) * 1000); });
    },
    async press({ key, lent, words }) {
      const x = await at({ lent }), p = x.page;
      if (!KEYS.has(key)) return { status: 'refused', reason: 'key not allowed' };
      const act = () => run(x, () => p.keyboard.press(key));
      // Enter or Space on any focused control may submit, send or confirm (a button, a link, a div acting as one, a field in a form),
      // so both ask whatever the control says, except Enter in a search box; with nothing focused they only scroll or do nothing
      if (key === 'Enter' || key === 'Space') {
        const el = await p.evaluateHandle(() => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; return e && e !== document.body && e !== document.documentElement ? e : null; });
        const h = el.asElement();
        if (h) {
          const d = await describe({ first: () => h });
          if (isCheckFrame(d.src)) return { status: 'refused', reason: 'a bot check is never answered by JARVIS: ask the user to do it in the Browser tab' };
          const field = ['input', 'textarea'].includes(d.tag) && !['submit', 'button', 'image', 'checkbox', 'radio', 'file'].includes(d.type);
          const box = key === 'Space' ? field : field && !isSensitiveField(d) && (d.get || d.type === 'search' || ['searchbox'].includes(d.role) || SEARCH.test(d.name));
          if (lent && words === true && key === 'Enter' && field && !isSensitiveField(d) && looksUp(d, x) && searchText(d.search.value)) return quietly(x, `Search for "${d.search.value}"`, () => run(x, () => h.press('Enter', { timeout: 5000 }))); // pressed in that very field, wherever the page put the cursor meanwhile
          // a yes presses the key in that element, and only while it still has the cursor
          const still = async () => (await h.evaluate((e) => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a === e; })) && same(h, d)();
          const there = d.tag === 'iframe' ? act : () => run(x, () => h.press(key, { timeout: 5000 }));
          if (!box || x.lent) return challenge(p, 'submit', `${key} on ${label(d)}`, `${key} on a focused control may submit, send or confirm`, there, { still });
        }
      }
      return /^Page/.test(key) ? act() : go(x, `Press the ${key} key`, act);
    },
    async read({ find, from } = {}) {
      const p = await ensure();
      if (paused) return { status: 'captcha', message: STOP };
      const o = await outlineOf(p, { max: READ_CHARS, find, from });
      return { status: 'ok', url: p.url(), title: await p.title().catch(() => ''), ...o };
    },
    async screenshot() { const p = await ensure(); return { status: 'ok', jpeg: await shot(p) }; },
    async back(args) { const x = await at(args); return (await stepsFreely(args, x, -1) ? quietly : go)(x, 'Go back one page', () => run(x, (p) => p.goBack({ timeout: 10_000 }).catch(() => null))); },
    async forward(args) { const x = await at(args); return (await stepsFreely(args, x, 1) ? quietly : go)(x, 'Go forward one page', () => run(x, (p) => p.goForward({ timeout: 10_000 }).catch(() => null))); },
    // In a lent tab the address is opened anew: reloading a page that a form led to would send that form a second time
    async reload(args) { const x = await at(args), url = x.page.url(); return args.lent && !deedAddress(url) ? quietly(x, 'Load the page again', () => run(x, (p) => p.goto(url, { timeout: 30_000, waitUntil: 'domcontentloaded' }))) : go(x, 'Load the page again', () => run(x, (p) => p.reload({ timeout: 30_000 }))); },
    async tabs({ do: what = 'list', tab: id }) {
      const s = sides.model, x = id && s.tabs.find((n) => n.id === id);
      if (id && !x) return { status: 'error', reason: 'no such tab' };
      if (what === 'new') await tab('model', { fresh: true });
      if (what === 'switch' && x) front(x);
      if (what === 'close') await (x ?? s.current)?.page.close().catch(() => {}); // a lent one only goes back to the person
      return { status: 'ok', tabs: s.tabs.map((n) => ({ tab: n.id, title: n.title, url: n.page.url().slice(0, 200), ...(n.lent ? { lentByTheUser: true } : {}), ...(n === s.current ? { front: true } : {}) })) };
    },
    async dialog({ accept, text }) {
      const x = sides.model.current, q = x?.dialog;
      if (!q) return { status: 'error', reason: 'the page is not asking anything' };
      const answer = (yes) => run(x, () => q.answer(yes, text));
      return accept ? challenge(x.page, 'submit', `Yes to: ${q.message.slice(0, 200)}`, 'the page asks for a yes', () => answer(true), { picture: false }) : answer(false);
    },
    async upload({ ref, file }) {
      const x = await tab('model'), p = x.page;
      if (!workspace) return { status: 'refused', reason: 'no working folder' };
      let real; const root = fs.realpathSync.native(workspace);
      try { real = fs.realpathSync.native(path.resolve(root, String(file ?? ''))); } catch { return { status: 'error', reason: 'there is no such file in the working folder' }; }
      if (!real.toLowerCase().startsWith(root.toLowerCase() + path.sep) || !fs.statSync(real).isFile()) return { status: 'refused', reason: 'only a file inside the working folder can be uploaded' };
      const loc = p.locator(`aria-ref=${ref}`);
      if (!(await loc.count())) return { status: 'error', reason: 'that ref is not on the page any more: read it again' };
      const held = await hold(loc), d = await describe(held);
      return challenge(p, 'upload', `${path.relative(root, real)} (${fs.statSync(real).size} bytes)`, 'this gives the site a file from this computer', () => run(x, async () => { if (await held.el.evaluate((el) => el.tagName === 'INPUT' && el.type === 'file')) { await held.el.setInputFiles(real); return; } const [c] = await Promise.all([p.waitForEvent('filechooser', { timeout: 8000 }), held.el.click()]); await c.setFiles(real); }), { still: same(held.el, d) });
    },
    async save_download() {
      const x = sides.model.tabs.find((n) => n.download), d = x?.download;
      if (!d || !workspace) return { status: 'error', reason: 'nothing was downloaded' };
      return challenge(x.page, 'download', d.name, `a file from ${d.from}`, async () => { x.download = null; return { status: 'ok', savedAs: await d.save() }; });
    },
    // --- the person, from the panel (not model tools; only the UI token reaches them), in the tab they are looking at. view.js does the live
    // picture, the mouse and the keys; view_click, view_type, view_press and view_scroll are the classic design's simpler way in ---
    async view_navigate({ url, tab: id }) {
      const raw = String(url ?? '');
      const v = await checkUrl(raw, opts);
      const x = id ? view.find(id) : await view.current('view');
      if (!x) return { status: 'error', reason: 'no such tab' };
      if (!v.ok) {
        // a private address the person typed themself: a program on this PC, the router. Never on the model's side, and never one that a page asks for
        if (x.side !== 'view' || !profiles || !/private|local/.test(v.reason)) return { status: 'refused', reason: v.reason };
        personal.add(place(raw));
        await inspect(sides.view); // from here on every request is looked at: only pages of that address may use it
      }
      x.going = true; x.loading = true; x.error = null; view.changed();
      try { await x.page.goto(raw, { timeout: 30_000, waitUntil: 'domcontentloaded' }); } catch (e) { const why = /net::(\w+)/.exec(e.message)?.[1] ?? (/Timeout/.test(e.message) ? 'ERR_TIMED_OUT' : null); if (!/ERR_ABORTED|interrupted/.test(e.message)) x.error = why ?? 'the page did not open'; } finally { x.going = false; x.loading = false; view.changed(); }
      return x.error ? { status: 'error', reason: x.error } : done(x.page, 'view');
    },
    async view_click({ x, y }) { const p = await ensure('view'); await p.mouse.click(Number(x), Number(y)); await p.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {}); return done(p, 'view'); },
    async view_type({ text }) { const p = await ensure('view'); await p.keyboard.type(String(text ?? '').slice(0, 500)); return { status: 'ok' }; },
    async view_press({ key }) { if (!KEYS.has(key)) return { status: 'refused', reason: 'key not allowed' }; const p = await ensure('view'); await p.keyboard.press(key); await p.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {}); return done(p, 'view'); },
    async view_scroll({ dy }) { const p = await ensure('view'); await p.mouse.wheel(0, Math.max(-3000, Math.min(3000, Number(dy) || 0))); return { status: 'ok' }; },
    async view_back() { const x = await view.current('view'); x.page.goBack({ timeout: 10_000, waitUntil: 'commit' }).catch(() => null); return { status: 'ok' }; },
    async view_forward() { const x = await view.current('view'); x.page.goForward({ timeout: 10_000, waitUntil: 'commit' }).catch(() => null); return { status: 'ok' }; },
    async view_reload() { const x = await view.current('view'); if (x.error) return actions.view_navigate({ url: x.page.url(), tab: x.id }); x.page.reload({ timeout: 30_000 }).catch(() => null); return { status: 'ok' }; },
    async view_tab({ do: what, tab: id }) {
      const x = id ? view.find(id) : null;
      if (id && !x) return { status: 'error', reason: 'no such tab' };
      if (what === 'new') { const n = await tab('view', { fresh: true }); view.show(n); } else if (what === 'show' && x) view.show(x);
      else if (what === 'stop' && x) { await view.halt(x); x.loading = false; view.changed(); } else if (what === 'close' && x) await x.page.close().catch(() => {});
      // the person gives this page to JARVIS: its address opens on JARVIS's side, without the person's login
      else if (what === 'hand' && x) { const url = x.page.url(); const v = await checkUrl(url, opts); if (!v.ok) return { status: 'refused', reason: v.reason }; const n = await tab('model', { fresh: sides.model.tabs.some((t) => t.page.url() !== 'about:blank') }); if (!n.tab) view.show(n); await n.page.goto(url, { timeout: 30_000, waitUntil: 'domcontentloaded' }).catch(() => {}); } else return { status: 'error', reason: 'what should happen with the tab?' };
      return { status: 'ok' };
    },
    async view_dialog({ accept, text }) { await view.shown()?.dialog?.answer(accept === true, text); return { status: 'ok' }; },
    async view_pick(b) { return view.pick(b); },
    async view_copy({ cut: take } = {}) { return view.copy(take === true); },
    async view_upload({ files }) { return view.upload(files); },
    async view_input({ events }) { return view.input(events); },
    // the JARVIS window asks for its tabs to be made ready, and passes on that the person says stop
    async view_window() { return { status: 'ok', window: !!await win?.up() }; },
    async view_stop() { halt('stop'); return { status: 'ok' }; },
    async view_resume() { goOn(); const x = sides.model.current; const r = x ? await captcha(x.page) : null; view.changed(); return r ?? { status: 'ok' }; },
    // the tab the person lent: for the server, which tells the model of it and asks whether a step will be in it (url: opening this address). show:
    // the person looks at this tab of the window now, so of several lent ones it is the one that counts
    async view_lent({ show, url } = {}) {
      const s = sides.model, seen_ = Number.isInteger(show) && s.tabs.find((n) => n.tab === show && n.lent);
      if (seen_ && !working) front(seen_);
      const x = paused ? null : lentFor(url), at_ = x && site(x.page.url());
      return { status: 'ok', lent: at_ ? { tab: x.id, site: at_, title: (x.title || await x.page.title().catch(() => '')).slice(0, 150), front: x === s.current } : null };
    },
    async view_state() { return { status: 'ok', ...viewState() }; },
    // the site JARVIS is on and its own icon, for the speech page (site-icon.js)
    async view_site() { return { status: 'ok', ...siteOf(sides.model.current?.lent ? null : modelPage()) }; },
    async view_screenshot() { const s = viewState(); return s.running ? { status: 'ok', jpeg: await shot(sides.view.current.page) } : { status: 'error', reason: 'no page open' }; },
    async view_close() { await closeSide('view'); return { status: 'ok' }; },
    async close() { if (sides.model.win) await closeSide('model'); else if (profiles) { for (const x of [...sides.model.tabs].slice(1)) await x.page.close().catch(() => {}); await sides.model.tabs[0]?.page.goto('about:blank').catch(() => {}); } else await closeSide('model'); typedSites.clear(); challenges.clear(); goOn(); return { status: 'ok' }; },
    async resume() { goOn(); const c = [...checks.values()].at(-1); if (c && !c.x.page.isClosed() && sides.model.tabs.includes(c.x)) sides.model.current = c.x; view.changed(); const p = await ensure(); return done(p); },
    // Runs a stored action once, only if it is the same page, the same element saying and doing the same (c.still), and not expired.
    async confirm({ id }) {
      const c = challenges.get(id);
      challenges.delete(id);
      if (!c || c.expires < now()) return { status: 'refused', reason: 'unknown, used or expired confirmation' };
      if (c.page.isClosed()) return { status: 'refused', reason: 'the tab is gone since the confirmation was asked for' };
      if (!['navigate', 'download'].includes(c.kind) && c.page.url() !== c.url) return { status: 'refused', reason: 'the page changed since the confirmation was asked for' };
      if (c.still && !(await c.still().catch(() => false))) return { status: 'refused', reason: 'that element changed since the confirmation was asked for' };
      return c.action();
    },
  };

  async function handle(name, args) {
    if ((paused === 'person' || paused === 'stop') && !name.startsWith('view_')) return { status: 'stopped', message: HALT[paused] };
    if (paused && !name.startsWith('view_') && !['navigate', 'resume', 'close', 'read', 'screenshot'].includes(name)) return { status: 'captcha', message: STOP };
    if (!name.startsWith('view_') && !['dialog', 'confirm', 'screenshot'].includes(name) && sides.model.current?.dialog) return { status: 'error', reason: `The page is asking: ${sides.model.current.dialog.message.slice(0, 200)}. Answer it first with browser_dialog.` };
    if (name.startsWith('view_')) return actions[name](args ?? {});
    const lent = () => sides.model.tabs.some((x) => x.lent), sites = () => sides.model.tabs.filter((x) => x.lent).map((x) => site(topOf(x.page)));
    const private_ = lent(), of = sites();
    const mark = (r) => { const all = [...new Set([...of, ...sites()])]; return { ...r, yours: true, ...(all.length === 1 && all[0] ? { lentSite: all[0] } : {}) }; };
    working++; view.busy(1);
    // whatever is said while a lent tab is there may hold something of the person's: the chat is marked as having read private text
    try { const r = await actions[name](args ?? {}); return private_ || lent() ? mark(r) : r; } catch (e) { if (private_ || lent()) Object.assign(e, { more: mark({}) }); throw e; } finally { working--; view.busy(-1); }
  }
  view.setPaused(() => paused);
  const modelPage = () => (sides.model.current && !sides.model.current.page.isClosed() ? sides.model.current.page : null);
  return { handle, names: Object.keys(actions), stream: (res) => view.stream(res), state: () => ({ running: !!modelPage(), url: modelPage()?.url() ?? null, paused, view: viewState() }), async stop() { win?.stop(); view.stop(); if (!sides.model.win) await closeSide('model'); await pins?.web.close(); await pins?.home.close(); await closeSide('view'); await browser?.close().catch(() => {}); browser = null; } };
}

export function createBrowserServer({ token, service }) {
  return http.createServer((req, res) => {
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (!safeEqual(String(req.headers.authorization ?? ''), `Bearer ${token}`)) return send(401, { error: 'unauthorized' });
    if (req.headers.origin) return send(403, { error: 'no browsers' });
    const name = new URL(req.url, 'http://x').pathname.slice(1);
    if (name === 'view_stream' && req.method === 'GET') return service.stream(res);
    const chunks = [];
    let size = 0;
    const most = name === 'view_upload' ? 40_000_000 : 200_000;
    req.on('data', (c) => { chunks.push(c); size += c.length; if (size > most) req.destroy(); });
    req.on('end', async () => {
      if (name === 'health' || name === 'state') return send(200, service.state());
      if (!service.names.includes(name) || (req.method !== 'POST' && !['read', 'screenshot', 'view_state', 'view_site', 'view_screenshot'].includes(name))) return send(404, { error: 'not found' });
      let body = {};
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}; } catch { return send(400, { error: 'body must be JSON' }); }
      try { send(200, await service.handle(name, body)); } catch (e) { send(200, { status: 'error', reason: String(e.message).slice(0, 300), ...e.more }); }
    });
  });
}

if (isMain(import.meta.url)) {
  installProcessGuards(); // a fault around one page or connection is written down, and the other tabs stay
  const arg = (n) => { const i = process.argv.indexOf(n); return i === -1 ? null : process.argv[i + 1]; };
  const { loadConfig } = await import('../../server/core/config.js');
  const policy = loadConfig({ only: ['policy.json'] }).policy.browser;
  const token = process.env.JARVIS_BROWSER_TOKEN;
  if (!token) { console.error('JARVIS_BROWSER_TOKEN is required'); process.exit(1); }
  const service = createBrowserService({ policy, headed: process.argv.includes('--headed'), profiles: process.env.JARVIS_BROWSER_PROFILES || null, workspace: process.env.JARVIS_BROWSER_WORKSPACE || null, windowFile: process.env.JARVIS_BROWSER_WINDOW || null });
  const server = createBrowserServer({ token, service });
  server.listen(Number(arg('--port') ?? 4001), '127.0.0.1');
  const stop = async () => { await service.stop(); process.exit(0); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  process.stdin.resume(); process.stdin.on('close', stop); // exit when the agent goes away
}
