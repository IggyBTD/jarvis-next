// The live view of the browser for the panel. One picture stream, and the person's mouse, keys, choices and files on their way back. One tab is
// shown at a time, of either side. The page is as many CSS pixels as the panel and is drawn at the screen's scale (devicePixelRatio times the
// app's zoom), so one pixel of the picture is one pixel of the screen. Chrome's screencast says when something changed, but its pictures have one
// pixel per CSS pixel whatever the scale: at scale 1 they are the frames, at any other each change is photographed (captureScreenshot, which does
// draw at the scale). For a reader on this computer the pictures are PNG, exact even while something on the page keeps moving (JPEG smears small text).
// Stream: records of one type byte, four length bytes (big endian) and the payload. 1 = JSON, 2 = a frame, 3 = the still after a rest (both PNG, or JPEG for a reader that is not on this computer).
const JSON_ = 1, FRAME = 2, STILL = 3;
const clamp = (n, lo, hi, or) => (Number.isFinite(Number(n)) ? Math.min(hi, Math.max(lo, Number(n))) : or);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref?.(); });
const BUTTON = ['left', 'middle', 'right'];

export function createView({ sides, tab, tell = () => {} }) { // tell: says to the JARVIS window what the model is doing
  const subs = new Set();
  let size = { width: 1000, height: 700 }, ratio = 1, near = true; // near: the reader is on this computer, so size does not matter
  let shown = null, cast = null, working = 0, isPaused = () => false;
  let list = null, files = null; // the choice list and the file question that wait for the person
  let chain = Promise.resolve();
  const sessions = new WeakMap();
  // While a photograph is taken at another scale, Chrome divides the place of a mouse event that arrives by that scale: the two take turns. A page that
  // loads during a photograph keeps doing so until its scale is set again (under a millisecond, nothing is redrawn), so that is done before each event.
  let turn = Promise.resolve();
  // A photograph caught by a page that is loading is never answered: nothing waits longer than this for one (or for a click that opened a question).
  const inTurn = (run) => { const r = turn.then(() => Promise.race([run(), sleep(700)])); turn = r.catch(() => {}); return r; };
  const rescale = async (x) => { if (x?.metrics) await (await session(x)).send('Emulation.setDeviceMetricsOverride', x.metrics).catch(() => {}); };
  const mouse = (run) => { const x = shown; return inTurn(async () => { await rescale(x); return run(); }); };
  // JARVIS's own clicks come from elsewhere and cannot take turns: while it works in the tab shown, the screencast's pictures serve, and no photograph is taken
  const hands = (x) => working > 0 && x.side === 'model';

  const pack = (type, body) => { const h = Buffer.alloc(5); h[0] = type; h.writeUInt32BE(body.length, 1); return Buffer.concat([h, body]); };
  const write = (type, body) => { const b = pack(type, body); for (const r of subs) if (type !== FRAME || !r.writableNeedDrain) r.write(b); }; // a slow reader misses frames, never the still
  const say = (o) => write(JSON_, Buffer.from(JSON.stringify(o)));
  const all = () => [...sides.view.tabs, ...sides.model.tabs.filter((x) => !x.tab)]; // tabs of the JARVIS window are seen there, not here: a picture of one would change its size
  const alive = (x) => !!x && !x.page.isClosed() && all().includes(x);

  // ---- what the panel knows: the tabs, the one shown, and what that page wants
  function state(extra = {}) {
    const x = shown, v = x?.page.viewportSize() ?? size;
    return { type: 'state', shown: x?.id ?? null, width: v.width, height: v.height, working: working > 0, paused: isPaused(), window: sides.model.win, error: x?.error ?? null, dialog: x?.dialog ? { type: x.dialog.type, message: x.dialog.message, value: x.dialog.value } : null,
      tabs: all().map((t) => ({ id: t.id, side: t.side === 'view' ? 'you' : 'jarvis', title: t.title, url: t.page.url(), loading: t.loading, front: sides[t.side].current === t })), ...extra };
  }
  let queued = null;
  function changed() {
    tell();
    if (!subs.size || queued) return;
    queued = setTimeout(async () => {
      queued = null;
      const x = shown;
      // Chrome's screencast does not always follow a page into a new address (a new tab's first one above all): then no picture ever comes. Started again.
      if (cast && alive(x) && cast.url !== x.page.url()) await startCast();
      const h = alive(x) && !x.dialog ? await (await session(x)).send('Page.getNavigationHistory').catch(() => null) : null;
      if (x === shown) say(state(h ? { back: h.currentIndex > 0, forward: h.currentIndex < h.entries.length - 1 } : {}));
    }, 30);
    queued.unref?.();
  }
  async function session(x) {
    if (!sessions.has(x)) {
      sessions.set(x, x.page.context().newCDPSession(x.page));
      x.page.on('load', () => { if (cast && shown === x) startCast(); }); // the same for a reload, which keeps its address
    }
    return sessions.get(x);
  }

  // ---- the picture
  async function stopCast() { const c = cast; cast = null; if (!c) return; clearTimeout(c.rest); c.s.off('Page.screencastFrame', c.on); await c.s.send('Page.stopScreencast').catch(() => {}); }
  async function startCast() {
    await stopCast();
    const x = shown;
    if (!subs.size || !alive(x)) return;
    const s = await session(x).catch(() => null);
    await inTurn(() => rescale(x)); // a page that changed its address can have lost the scale, and with it the picture
    if (!s || shown !== x || cast) return;
    const c = { s, url: x.page.url(), rest: 0, last: null, on: null };
    const direct = (x.scale ?? 1) === 1; // the screencast's own pictures are good enough only then
    const exact = direct && near && x.heavy !== x.page.url(); // PNG frames, unless this page proved too much for them
    const shoot = async (type, png) => { const r = await inTurn(async () => (cast === c && !hands(x) ? (await rescale(x), s.send('Page.captureScreenshot', png ? { format: 'png', optimizeForSpeed: true } : { format: 'jpeg', quality: near ? 92 : 75, optimizeForSpeed: true })) : null)).catch(() => null); if (r && cast === c && !x.dialog) write(type, Buffer.from(r.data, 'base64')); return !!r; };
    // the next picture waits for the slowest reader, so nothing piles up
    const drained = () => { const slow = [...subs].filter((r) => r.writableNeedDrain); return slow.length ? Promise.race([Promise.all(slow.map((r) => new Promise((k) => { const done = () => { r.off('drain', done); r.off('close', done); k(); }; r.on('drain', done); r.on('close', done); }))), sleep(2000)]) : null; };
    // At another scale: one photograph at a time, and one more when something changed meanwhile. A page full of photos takes long as PNG: JPEG for a while then.
    let busy = false, dirty = false, slowUntil = 0;
    const photograph = async () => {
      dirty = true;
      if (busy) return;
      busy = true;
      while (dirty && cast === c && !x.dialog) {
        dirty = false;
        const t = Date.now(), png = near && t > slowUntil;
        const got = await shoot(FRAME, png);
        if (got && png && Date.now() - t > 80) slowUntil = Date.now() + 3000; // (one caught by a loading page says nothing about its size)
        await drained(); await sleep(Math.max(0, 33 - (Date.now() - t))); // 30 a second is enough, and leaves the CPU alone
      }
      busy = false;
    };
    let acked = 0;
    c.on = async (f) => {
      const ack = () => s.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
      if (cast !== c) { ack(); return; }
      const same = c.last === f.data; // taking a picture makes Chrome send the same frame once more
      c.last = f.data;
      // a video in a large panel is megabytes a frame as PNG and a handful of frames a second: JPEG for this page then, the still stays exact
      if (exact && f.data.length > 2_000_000) { x.heavy = x.page.url(); ack(); startCast(); return; }
      if (!same) { if (direct || hands(x)) write(FRAME, Buffer.from(f.data, 'base64')); else photograph(); clearTimeout(c.rest); c.rest = setTimeout(still, 150); c.rest.unref?.(); }
      await drained(); await sleep(Math.max(0, 33 - (Date.now() - acked))); acked = Date.now();
      ack();
    };
    const still = async (again = 3) => { if (!(await shoot(STILL, near)) && cast === c && !x.dialog && !hands(x) && again) { c.rest = setTimeout(still, 300, again - 1); c.rest.unref?.(); } };
    cast = c;
    s.on('Page.screencastFrame', c.on);
    await s.send('Page.startScreencast', { ...(exact ? { format: 'png' } : { format: 'jpeg', quality: direct ? (near ? 92 : 75) : x.side === 'model' ? 80 : 40 }), maxWidth: 6000, maxHeight: 6000 }).catch(() => {});
    still();
  }
  async function show(x) {
    shown = x;
    list = files = null;
    if (x?.side === 'view') sides.view.current = x;
    if (x) await fit(x);
    await x?.page.bringToFront().catch(() => {});
    if (shown !== x) return;
    if (subs.size) say(state());
    changed();
    await startCast();
  }
  // A page may change its title by itself (a count of messages, the next song), and nothing says so.
  // ponytail: asked twice a second while somebody looks; Target.targetInfoChanged if that ever costs anything
  let asking = false;
  async function watchTitles() {
    if (asking) return;
    asking = true;
    while (subs.size) {
      for (const x of all()) if (!x.dialog && !x.page.isClosed()) { const t = await Promise.race([x.page.title().catch(() => x.title), sleep(500)]); if (typeof t === 'string' && t !== x.title) { x.title = t; changed(); } }
      await sleep(500);
    }
    asking = false;
  }
  // The page takes the size of the panel and the scale of its screen. JARVIS's keeps a desktop's width (drawn smaller), or sites would give it their
  // phone layout. setViewportSize puts the scale back to the one the context was opened with, so it is set after it. True when something changed.
  const fit = async (x) => {
    const v = x.page.viewportSize(), k = x.side === 'model' ? Math.max(1, 720 / size.width) : 1, to = { width: Math.round(size.width * k), height: Math.round(size.height * k) }, scale = ratio / k;
    const resized = v?.width !== to.width || v?.height !== to.height;
    if (!resized && x.scale === scale) return false;
    x.metrics = { ...to, deviceScaleFactor: scale, mobile: false }; x.scale = scale;
    // in turn: a photograph being taken puts back the size it started with when it is done
    await inTurn(async () => { if (resized) await x.page.setViewportSize(to).catch(() => {}); await rescale(x); }).catch(() => {});
    return true;
  };

  // ---- the mouse and the keys
  // The element under a point, through frames of other sites too: { frame, handle, x, y } in that frame's own coordinates
  async function under(p, x, y) {
    let frame = p.mainFrame(), left = x, top = y;
    for (let i = 0; i < 5; i++) {
      const h = (await frame.evaluateHandle(([a, b]) => { let e = document.elementFromPoint(a, b); while (e?.shadowRoot) { const n = e.shadowRoot.elementFromPoint(a, b); if (!n || n === e) break; e = n; } return e; }, [left, top])).asElement();
      const inner = h && await h.contentFrame();
      if (!inner) return { handle: h, left: x - left, top: y - top };
      const b = await h.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left + e.clientLeft, r.top + e.clientTop]; });
      frame = inner; left -= b[0]; top -= b[1];
    }
    return { handle: null };
  }
  let probing = false;
  async function cursor(p, x, y) {
    if (probing) return;
    probing = true;
    try {
      const { handle } = await under(p, x, y);
      const c = handle ? await handle.evaluate((e) => { const s = getComputedStyle(e).cursor; if (s !== 'auto') return s; if (e.closest('a[href]')) return 'pointer'; return e.matches('input:not([type=button],[type=submit],[type=checkbox],[type=radio],[type=range]), textarea, [contenteditable=""], [contenteditable=true]') ? 'text' : 'default'; }) : 'default';
      say({ type: 'cursor', cursor: c });
    } catch { /* the page is changing */ } finally { await sleep(60); probing = false; }
  }
  // A choice list opens a window of its own that no picture shows, so the panel draws it (pick() sets the choice).
  async function asList(p, x, y) {
    const { handle, left, top } = await under(p, x, y).catch(() => ({}));
    const o = await handle?.evaluate((e) => { const s = e.closest?.('select') ?? (e.tagName === 'OPTION' ? e.parentElement : null); if (!s || s.multiple || s.size > 1 || s.disabled) return null; const r = s.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, index: s.selectedIndex, options: [...s.options].slice(0, 500).map((n) => ({ text: n.label || n.text, off: n.disabled, group: n.parentElement.tagName === 'OPTGROUP' ? n.parentElement.label : '' })) }; }).catch(() => null);
    if (!o) return false;
    list = (await handle.evaluateHandle((e) => e.closest('select') ?? e.parentElement)).asElement();
    await list.focus().catch(() => {});
    say({ type: 'list', ...o, x: o.x + left, y: o.y + top });
    return true;
  }
  let skipUp = false, moving = false;
  async function one(p, e) {
    const x = clamp(e.x, 0, 10_000, 0), y = clamp(e.y, 0, 10_000, 0), button = BUTTON[e.b] ?? 'left';
    // Moving and scrolling do not wait for the page: one that is busy loading answers late, and everything after would queue up behind it.
    // Chrome keeps the order. While a move is still unanswered the next ones are left out; the wheel always goes.
    if (e.t === 'move') { if (!moving) { moving = true; mouse(() => p.mouse.move(x, y)).catch(() => {}).finally(() => { moving = false; }); cursor(p, x, y); } }
    if (e.t === 'down') {
      if (button === 'left' && await asList(p, x, y)) { skipUp = true; return; }
      if (button === 'right') await p.evaluate(() => { window.__jarvisMenu = null; addEventListener('contextmenu', (m) => { window.__jarvisMenu = m.defaultPrevented ? null : { link: m.target.closest?.('a[href]')?.href ?? '' }; }, { once: true }); }).catch(() => {});
      await mouse(async () => { await p.mouse.move(x, y); await p.mouse.down({ button, clickCount: clamp(e.n, 1, 3, 1) }); });
    }
    if (e.t === 'up') {
      if (skipUp) { skipUp = false; return; }
      await mouse(async () => { await p.mouse.move(x, y); await p.mouse.up({ button, clickCount: clamp(e.n, 1, 3, 1) }); });
      if (button === 'right') { const m = await p.evaluate(() => window.__jarvisMenu).catch(() => null); if (m) say({ type: 'menu', x, y, link: /^https?:/.test(m.link) ? m.link : '' }); } // a page with a menu of its own has drawn it
    }
    if (e.t === 'wheel') { const s = await session(shown); mouse(() => s.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: clamp(e.dx, -5000, 5000, 0), deltaY: clamp(e.dy, -5000, 5000, 0) })).catch(() => {}); }
    if (e.t === 'text') await p.keyboard.insertText(String(e.text ?? '').slice(0, 100_000));
    if (e.t === 'key') {
      const key = String(e.key ?? '').slice(0, 20);
      try { await (e.down ? p.keyboard.down(key) : p.keyboard.up(key)); } catch { if (e.down && [...key].length === 1) await p.keyboard.insertText(key); } // a letter that no key of the keyboard it knows makes
    }
    if (e.t === 'release') { for (const k of ['Control', 'Shift', 'Alt', 'Meta']) await p.keyboard.up(k).catch(() => {}); await mouse(() => p.mouse.up()).catch(() => {}); }
  }

  const api = {
    size: () => size, dpr: () => 1, // what a context is opened with: fit() sets the screen's scale, page by page
    setPaused: (f) => { isPaused = f; },
    changed, say: (o) => say({ type: 'note', ...o }), show,
    shown: () => shown, watches: (x) => subs.size > 0 && shown === x,
    find: (id) => all().find((x) => x.id === id) ?? null,
    async current(name) { if (subs.size && alive(shown)) return shown; const x = await tab(name); if (subs.size) await show(x); return x; },
    // A new tab is shown when the page in view opened it, or when nothing is in view. JARVIS starting to work never takes the person's page away.
    opened(x, from) { if (x.tab) { changed(); return; } if (subs.size && (!alive(shown) || shown === from)) show(x); else changed(); },
    gone(x, next) { if (shown !== x) { changed(); return; } show(next ?? all()[0] ?? null); if (subs.size && !shown) say(state()); },
    halt: async (x) => { await (await session(x)).send('Page.stopLoading').catch(() => {}); },
    busy(n) { working += n; changed(); if (shown?.side === 'model' && alive(shown)) { const x = shown; inTurn(() => rescale(x)).catch(() => {}); } }, // before JARVIS clicks, and after its screenshot put the scale back to 1
    mark(p, x, y) { if (shown?.page === p) say({ type: 'mark', x, y }); },
    chooser(x, c) { files = c; say({ type: 'files', many: c.isMultiple() }); },
    async upload(given) { const c = files; files = null; if (!c) return { status: 'error', reason: 'the page is not asking for a file' }; await c.setFiles((Array.isArray(given) ? given : []).map((f) => ({ name: String(f.name).slice(0, 200), mimeType: String(f.type || 'application/octet-stream').slice(0, 100), buffer: Buffer.from(String(f.data ?? ''), 'base64') }))); return { status: 'ok' }; },
    async pick({ index }) {
      const h = list; list = null;
      if (!h || !Number.isInteger(index) || index < 0) return { status: 'ok' };
      await h.evaluate((s, i) => { if (s.selectedIndex === i) return; s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }, index).catch(() => {});
      return { status: 'ok' };
    },
    async copy(take) {
      await Promise.race([chain, sleep(2000)]); // the keys that chose the text come first
      if (!alive(shown)) return { status: 'ok', text: '' };
      for (const f of shown.page.frames()) {
        const text = await f.evaluate((cut) => { let e = document.activeElement; while (e?.shadowRoot?.activeElement) e = e.shadowRoot.activeElement; const field = e?.matches?.('input, textarea') && e.type !== 'password'; const t = field ? e.value.slice(e.selectionStart ?? 0, e.selectionEnd ?? 0) : String(getSelection()); if (t && cut) document.execCommand('delete'); return t; }, take).catch(() => '');
        if (text) return { status: 'ok', text: text.slice(0, 1_000_000) };
      }
      return { status: 'ok', text: '' };
    },
    async input(events) {
      for (const e of (Array.isArray(events) ? events : []).slice(0, 200)) {
        if (e?.t === 'size') { size = { width: Math.round(clamp(e.w, 100, 6000, 1000)), height: Math.round(clamp(e.h, 100, 6000, 700)) }; ratio = clamp(e.dpr, 0.5, 4, 1); const moved = near !== (e.near !== false); near = e.near !== false; const fitted = alive(shown) && await fit(shown); if (fitted || moved) await startCast(); if (fitted) changed(); continue; }
        const x = shown;
        if (!alive(x)) continue;
        chain = chain.then(() => (alive(x) ? Promise.race([one(x.page, e ?? {}), sleep(4000)]) : null)).catch(() => {}); // one after another, and a page that hangs holds nothing up for ever
      }
      await Promise.race([chain, sleep(250)]);
      return { status: 'ok' };
    },
    async stream(res) {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
      subs.add(res);
      watchTitles();
      const beat = setInterval(() => res.write(pack(JSON_, Buffer.from('{"type":"ping"}'))), 15_000);
      const end = () => { clearInterval(beat); if (subs.delete(res) && !subs.size) stopCast(); };
      res.on('close', end); res.on('error', end);
      await show([shown, sides.view.current, sides.model.current].find(alive) ?? null);
    },
    stop() { clearTimeout(queued); stopCast(); for (const r of subs) r.end(); subs.clear(); },
  };
  return api;
}
