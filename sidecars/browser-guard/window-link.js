// The way to the real browser tabs in the JARVIS window (window/src/link.rs on the other end). The window opens a socket on this computer and
// writes its port and a secret that is new every run to a file (data/window-link.json); this end reads the file and says the secret first. Then one
// JSON per line. Playwright gets the tabs through a transport of its own, so there is no debugging port and no browser is started in automation
// mode: the same code and the same rules (server.js, guard.js) drive these tabs and the hidden Chrome. The window lets through only what concerns
// the tabs that are JARVIS's, whatever is asked here.
import fs from 'node:fs';
import net from 'node:net';
import { chromium } from 'playwright';

const RETRY = 2000, PAGE = 10_000;
// what would act in a page: refused while the person has the tab in hand
const ACTS = /^(Input\.|DOM\.setFileInputFiles|Page\.(navigate|reload|navigateToHistoryEntry|handleJavaScriptDialog)$)/;

/**
 * file: where the window says how to reach it. proxies({ web, home, login }): gives { web, home } proxies on those ports (0: any) with that login. typed(url): what the person
 * may open -> { as: 'web' | 'home' | 'no', reason }. on(name, value): 'page' { page, tab, lent }, 'gone' { tab, why }, 'person' { tab }, 'answered' { tab }, 'download'
 * { tab, name, from, file }, 'up', 'down'.
 */
export function createWindowLink({ file, proxies, typed, on }) {
  let sock = null, ready = null, context = null, next = 1, closed = false, trying = false, halted = false, version = '';
  const calls = new Map(); // id -> { ok, no }
  const tabs = new Map(); // tab -> { targetId, session, lent }
  const kids = new Map(); // session of a frame or worker inside a page -> tab
  let toPlaywright = null; // its end of the transport
  let queue = Promise.resolve(), expecting = null;

  const write = (o) => { if (sock && !sock.destroyed) sock.write(`${JSON.stringify(o)}\n`); };
  const ask = (o) => new Promise((ok, no) => { if (!sock) { no(new Error('the JARVIS window is closed')); return; } const id = next++; calls.set(id, { ok, no }); write({ id, ...o }); });
  const cdp = (tab, method, params = {}, session) => ask({ tab, method, params, ...(session ? { session } : {}) });

  // ---- Playwright's side: a browser with one context, whose pages are the tabs that are JARVIS's
  const emit = (m) => toPlaywright?.onmessage?.(m);
  async function root(method, p) {
    if (method === 'Browser.getVersion') return { protocolVersion: '1.3', product: `Chrome/${version}`, revision: '', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', jsVersion: '' };
    if (method === 'Target.setAutoAttach') return {};
    if (method === 'Target.getTargetInfo') return { targetInfo: { targetId: 'window', type: 'browser', title: '', url: '', attached: true, canAccessOpener: false } };
    if (method === 'Target.createTarget') { const { tab } = await ask({ open: true }); await queue; const t = tabs.get(tab); if (!t) throw new Error('the tab was closed'); return { targetId: t.targetId }; }
    if (method === 'Target.closeTarget') { const tab = [...tabs].find(([, t]) => t.targetId === p.targetId)?.[0]; if (tab) await ask({ close: tab }); return { success: !!tab }; }
    throw new Error(`the JARVIS window does not know ${method}`);
  }
  function transport() {
    const t = {
      send(m) {
        const reply = (o) => t.onmessage?.({ id: m.id, ...(m.sessionId ? { sessionId: m.sessionId } : {}), ...o });
        const tab = m.sessionId ? kids.get(m.sessionId) ?? [...tabs].find(([, x]) => x.session === m.sessionId)?.[0] : null;
        const run = !m.sessionId ? root(m.method, m.params ?? {}) : !tab ? Promise.reject(new Error('this tab is gone')) : halted && ACTS.test(m.method) ? Promise.reject(new Error('the person has this tab in hand')) : cdp(tab, m.method, m.params, kids.has(m.sessionId) ? m.sessionId : null);
        run.then((result) => reply({ result: result ?? {} }), (e) => reply({ error: { code: -32000, message: e.message } }));
      },
      close() { t.onclose?.(); }, onmessage: null, onclose: null,
    };
    return t;
  }

  // ---- the window's side
  // One tab after the other, so that the page Playwright announces next is known to be this one
  const attach = (tab, lent) => { queue = queue.then(async () => {
    if (tabs.has(tab)) { tabs.get(tab).lent = lent; return; }
    const { targetInfo } = await cdp(tab, 'Target.getTargetInfo');
    const t = { targetId: targetInfo.targetId, session: `tab-${tab}-${next++}`, lent };
    tabs.set(tab, t);
    await new Promise((done) => {
      const late = setTimeout(done, PAGE);
      expecting = (page) => { clearTimeout(late); expecting = null; on('page', { page, tab, lent }); done(); };
      emit({ method: 'Target.attachedToTarget', params: { sessionId: t.session, targetInfo: { ...targetInfo, type: 'page', attached: true, browserContextId: targetInfo.browserContextId ?? 'window' }, waitingForDebugger: false } });
    });
  }).catch(() => {}); return queue; };
  function detach(tab, why) {
    const t = tabs.get(tab);
    if (!t) return;
    tabs.delete(tab);
    for (const [s, of] of kids) if (of === tab) kids.delete(s);
    on('gone', { tab, why });
    emit({ method: 'Target.detachedFromTarget', params: { sessionId: t.session, targetId: t.targetId } });
  }
  async function hear(m) {
    if (m.event) {
      const t = tabs.get(m.tab);
      if (!t) return;
      if (m.event === 'Target.attachedToTarget') kids.set(m.params.sessionId, m.tab);
      if (m.event === 'Target.detachedFromTarget') kids.delete(m.params.sessionId);
      if (m.event === 'Page.javascriptDialogClosed') on('answered', { tab: m.tab });
      emit({ sessionId: m.session || t.session, method: m.event, params: m.params });
    } else if (m.id) { const c = calls.get(m.id); calls.delete(m.id); if ('error' in m) c?.no(new Error(String(m.error?.message ?? (typeof m.error === 'string' ? m.error : 'the engine refused')).slice(0, 300))); else c?.ok(m.result); }
    else if (m.held) attach(m.held.tab, m.held.lent);
    else if (m.gone) detach(m.gone.tab, m.gone.why);
    else if (m.typed) write({ placed: { n: m.typed.n, ...await typed(String(m.typed.url)).catch(() => ({ as: 'no', reason: 'that address could not be checked' })) } });
    else if (m.person) on('person', m.person);
    else if (m.download) on('download', m.download);
    else if (m.hello) {
      version = m.hello.version ?? '';
      const p = await proxies({ web: m.hello.ports?.[0] ?? 0, home: m.hello.ports?.[1] ?? 0, login: { username: 'jarvis', password: String(m.hello.login) } }), of = (x) => Number(new URL(x.url).port);
      toPlaywright = transport();
      const browser = await chromium.connectOverCDP(toPlaywright, { noDefaults: true });
      const c = browser.contexts()[0];
      c.on('page', (page) => expecting?.(page));
      ask({ proxy: { web: of(p.web), home: of(p.home) } }).then(() => { context = c; on('up'); ready?.ok(); }, () => {}); // from here on tabs can open
    }
  }

  function connect() {
    if (sock || trying || closed) return;
    let at; try { at = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return; } // no window, or none that can do this
    if (!Number.isInteger(at.port) || typeof at.secret !== 'string') return;
    trying = true;
    const s = net.connect({ host: '127.0.0.1', port: at.port, noDelay: true });
    s.setEncoding('utf8');
    s.on('connect', () => { trying = false; sock = s; s.write(`${at.secret}\n`); });
    // One message at a time, each in a turn of its own: Playwright finishes with an answer in the microtasks after it, and an event dealt with
    // before that is lost on it (a page's main world for a frame it does not know yet: every later step in that page would wait for ever).
    // The first message, hello, is done with before the next is looked at.
    let rest = '', busy = false;
    const inbox = [];
    async function work() {
      if (busy) return;
      busy = true;
      while (inbox.length) { const m = JSON.parse(inbox.shift()); if (m.hello) await hear(m); else hear(m).catch(() => {}); await new Promise(setImmediate); }
      busy = false;
    }
    s.on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); inbox.push(...lines); work().catch(() => s.destroy()); });
    s.on('error', () => {});
    s.on('close', () => {
      trying = false;
      if (sock !== s) return;
      sock = null; context = null;
      for (const c of calls.values()) c.no(new Error('the JARVIS window was closed'));
      calls.clear(); tabs.clear(); kids.clear(); halted = false;
      const t = toPlaywright; toPlaywright = null; t?.close();
      on('down');
    });
  }
  connect();
  const again = setInterval(connect, RETRY); // reads one small file; the window can come and go
  again.unref?.();

  return {
    /** Whether the window is there and can hold JARVIS's tabs; waits a moment for it when it has just opened. */
    async up() { if (context) return true; connect(); if (!sock && !trying) return false; await Promise.race([new Promise((ok) => { ready = { ok }; }), new Promise((ok) => { setTimeout(ok, 3000); })]); ready = null; return !!context; },
    get context() { return context; },
    say: (o) => write({ say: o }),
    halt(on_) { halted = on_; },
    close: (tab) => ask({ close: tab }).catch(() => {}),
    /** The address one step back (-1) or forward (1) in this tab, or null when there is none. */
    async beside(tab, step) { const h = await cdp(tab, 'Page.getNavigationHistory'); return h.entries[h.currentIndex + step]?.url ?? null; },
    // A picture is taken of the page's next frame, and one at rest draws none for 1.5 s: an outline nobody can see changes for a moment
    async shot(tab) {
      cdp(tab, 'Runtime.evaluate', { expression: "void document.documentElement.animate([{ outline: '1px solid #00000001' }, { outline: '1px solid #00000003' }], 200)" }).catch(() => {});
      return (await cdp(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 60, optimizeForSpeed: true })).data;
    },
    // where JARVIS presses, shown by the engine itself: nothing is put into the page
    async mark(tab, x, y) {
      try {
        await cdp(tab, 'DOM.enable'); await cdp(tab, 'Overlay.enable');
        const m = await cdp(tab, 'Page.getLayoutMetrics'), k = m.visualViewport.clientWidth / m.cssVisualViewport.clientWidth || 1, r = 13; // k: the zoom of the page, which the marks do not follow
        const quad = [-r, -r, r, -r, r, r, -r, r].map((d, i) => (i % 2 ? y : x) * k + d);
        await cdp(tab, 'Overlay.highlightQuad', { quad, color: { r: 58, g: 160, b: 255, a: 0.18 }, outlineColor: { r: 58, g: 160, b: 255, a: 1 } });
        setTimeout(() => { cdp(tab, 'Overlay.hideHighlight').catch(() => {}); }, 600).unref?.();
      } catch { /* the page is gone */ }
    },
    stop() { closed = true; clearInterval(again); sock?.destroy(); },
  };
}
