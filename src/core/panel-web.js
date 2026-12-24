// The Browser panel's real tabs, in JARVIS's own window on this PC (window/src/tabs.rs). They are views of the window that lie over this page, so
// this page only says where the panel is and passes on what the person asks for, over window.ipc. Anything of JARVIS drawn over that place would
// be behind the view. So whatever floats over it is watched for. The window gives a picture of the view, in about 20 ms, and once this page's canvas
// shows it the view goes away until that thing is gone: nothing flickers. For something that only passes (a tooltip, a notice) the view stays,
// alive, with a hole where the thing is. When the picture takes longer than a blink the hole comes first, so nothing waits behind a page.
import { state as link } from './server-link.js';

/** Whether this window has real tabs, and JARVIS works on the computer it is on. Any other place shows the picture (panel-browser.js). */
export const hasTabs = () => !!window.jarvisTabs && !!window.ipc && link.target === 'pc';
export const tell = (web, more = {}) => window.ipc.postMessage(JSON.stringify({ web, ...more }));

const PASSING = '#toast, #app-tip'; // there for a moment and not to be used
const FLOATS = new Set(['fixed', 'absolute']);
const inkOf = (s) => !/^(transparent|rgba\(.*, 0\))$/.test(s.backgroundColor) || s.boxShadow !== 'none' || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) > 0;
// What an element really covers: itself when it is drawn, else the parts of it that are
function boxes(el, depth = 0) {
  if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
  if (inkOf(getComputedStyle(el)) || /^(CANVAS|IMG|VIDEO|IFRAME|svg)$/.test(el.tagName)) return [el.getBoundingClientRect()];
  return depth > 3 ? [] : [...el.children].flatMap((c) => boxes(c, depth + 1));
}

/** stage: where the view goes. canvas: for the picture that stands in for it. wants(): whether a page is to be seen there now. */
export function follow({ stage, canvas, wants }) {
  const root = document.documentElement, ctx = canvas.getContext('2d', { alpha: false });
  const floats = new Set(); // what floats over the page somewhere: looked at again whenever something changes
  let on = false, last = '', n = 0, hold = false, until = 0, frame = 0, slow = 0;
  let asked = false; // a dialog is open: the keys were taken from the web page for it
  let cover = null; // while something is over the view: { n, picture (a promise that it is on the canvas), here, late, holes, away }

  const where = () => {
    const r = stage.getBoundingClientRect(), z = devicePixelRatio, top = r.top + stage.clientTop * (r.width / (stage.offsetWidth || 1));
    const edge = root.classList.contains('win-maximized') ? 0 : document.querySelector('.win-edge[data-edge="e"]')?.getBoundingClientRect().width ?? 0; // the window is sized by its edges: they stay free
    const x = Math.round(r.left * z), y = Math.round(top * z);
    return { x, y, w: Math.round(Math.min(r.right, innerWidth - edge) * z) - x, h: Math.round(Math.min(r.bottom, innerHeight - edge) * z) - y };
  };
  // What lies over the view: { all: the view has to go, rects: what is cut out of it }
  function over(p) {
    const z = devicePixelRatio, rects = []; let all = hold || !!document.body.dataset.sweeping, modal = false;
    const hits = (r) => r.width > 0 && r.height > 0 && r.left * z < p.x + p.w && r.right * z > p.x && r.top * z < p.y + p.h && r.bottom * z > p.y;
    const add = (r, room) => { const x = Math.floor((r.left - room) * z), y = Math.floor((r.top - room) * z); rects.push([x, y, Math.ceil((r.right + room) * z) - x, Math.ceil((r.bottom + room) * z) - y]); };
    for (const d of document.querySelectorAll('dialog[open], :popover-open')) { if (d.matches(':modal')) { all = modal = true; add(d.getBoundingClientRect(), 0); } else floats.add(d); }
    for (const el of floats) {
      if (!el.isConnected || el.matches(':modal')) { floats.delete(el); continue; }
      const mine = boxes(el).filter(hits);
      if (!mine.length) continue;
      if (!el.matches(PASSING)) all = true;
      for (const r of mine) add(r, el.matches(PASSING) ? 12 : 0); // 12: its shadow
    }
    return { all, modal, rects: rects.slice(0, 20) };
  }
  function look() {
    if (!on) return;
    const p = where(), seen = wants() && stage.checkVisibility() && p.w > 40 && p.h > 40;
    const place = { ...p, on: seen, dpr: devicePixelRatio, zoom: Math.round((root.currentCSSZoom ?? 1) * 100) / 100 }, key = JSON.stringify(place);
    // while the picture stands in for the view its place can wait (the panel is being made wider): it is set once, when the view comes back
    if (key !== last && !(cover?.away && seen && hold)) { last = key; tell('place', place); }
    if (!seen) { if (cover && !document.body.dataset.sweeping) uncover(); return; }
    const o = over(p);
    if (o.modal !== asked) { asked = o.modal; if (asked) tell('focus'); } // what is typed is meant for the question now, not for the web page
    if (!o.all && !o.rects.length) { if (cover) uncover(); return; }
    if (cover?.away && !o.all) uncover();
    if (!cover) {
      const c = cover = { n: ++n, picture: Promise.withResolvers(), here: false, late: false, holes: '[]', away: false };
      tell('cover', { n, holes: [] });
      c.picture.promise.then(() => { c.here = true; if (cover === c) look(); });
      setTimeout(() => { c.late = true; if (cover === c) look(); }, 80);
      setTimeout(c.picture.resolve, 2500);
    }
    const cut = JSON.stringify(o.rects);
    if (o.all && cover.here) { if (!cover.away) { cover.away = true; tell('covered', { n }); } }
    else if ((cover.here || cover.late) && cut !== cover.holes) { cover.holes = cut; tell('cover', { n, holes: o.rects }); }
    clearTimeout(slow); slow = setTimeout(again, 100); // something may slide away without a word; only while it is there
  }
  function uncover() { cover = null; tell('uncover'); }
  const again = () => { frame ||= requestAnimationFrame(() => { frame = 0; look(); if (performance.now() < until) again(); }); };
  const moving = () => { until = performance.now() + 400; again(); }; // things that slide are followed until they rest

  // the picture: pixels as the screen had them, or a file of them when the view was not in full view
  const put = (m, draw) => {
    const c = cover;
    if (c?.n !== m.n) return;
    if (!m.w) { c.picture.resolve(); return; }
    canvas.width = m.w; canvas.height = m.h; const z = devicePixelRatio * (root.currentCSSZoom ?? 1); canvas.style.width = `${m.w / z}px`; canvas.style.height = `${m.h / z}px`; draw(); canvas.dataset.on = '1';
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(c.picture.resolve, 30))); // drawn is not yet on the screen
  };
  window.chrome?.webview?.addEventListener('sharedbufferreceived', (e) => { const m = e.additionalData, px = new Uint8ClampedArray(e.getBuffer()).slice(); chrome.webview.releaseBuffer(e.getBuffer()); put(m, () => ctx.putImageData(new ImageData(px, m.w, m.h), 0, 0)); });
  window.addEventListener('jarvis:web', async ({ detail: m }) => {
    if (m.type === 'state') again();
    if (m.type !== 'still') return;
    const pic = m.src ? await createImageBitmap(await (await fetch(m.src)).blob()).catch(() => null) : null;
    put({ n: m.n, w: pic?.width ?? 0, h: pic?.height }, () => ctx.drawImage(pic, 0, 0));
  });

  // ---- what makes it look
  // The nearest thing around a change that floats, unless the panel itself is inside it
  function note(node) {
    let hit = null;
    for (let e = node instanceof Element ? node : node.parentElement; e && e !== document.body && !e.contains(stage); e = e.parentElement) if (FLOATS.has(getComputedStyle(e).position)) hit = e;
    if (hit && !stage.contains(hit) && !hit.matches('.win-edge, #titlebar')) floats.add(hit);
  }
  const seen = new MutationObserver((list) => {
    for (const m of list) { if (m.type === 'childList') m.addedNodes.forEach(note); else note(m.target); }
    look(); // at once: before what was added is even drawn
  });
  new ResizeObserver(() => { if (on) look(); }).observe(stage);
  for (const e of ['transitionrun', 'animationstart']) document.addEventListener(e, () => { if (on) moving(); }, true);
  for (const e of ['transitionend', 'animationend']) document.addEventListener(e, () => { if (on) again(); }, true);
  for (const [t, e] of [[document, 'jarvis:zoom'], [window, 'resize'], [document, 'jarvis:tab'], [document, 'jarvis:page']]) t.addEventListener(e, () => { if (on) moving(); });
  // The divider beside the panel: the picture stands in until it is let go, so the page is not laid out anew at every step
  document.getElementById('ws-split')?.addEventListener('pointerdown', () => { if (!on) return; hold = true; look(); const end = () => { hold = false; removeEventListener('pointerup', end, true); removeEventListener('pointercancel', end, true); again(); }; addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true); });
  // The wave takes a picture of this page: the view has to be in it
  document.addEventListener('jarvis:before-wave', (e) => { if (!on || !last.includes('"on":true')) return; hold = true; look(); setTimeout(() => { hold = false; again(); }, 400); if (cover) e.detail.push(cover.picture.promise); });

  return {
    look: again,
    start() { if (on) { again(); return; } on = true; last = ''; for (const e of document.body.querySelectorAll('*')) if (FLOATS.has(getComputedStyle(e).position)) note(e); seen.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'data-page', 'data-sweeping'] }); look(); },
    stop() { if (!on) return; if (cover) uncover(); on = false; seen.disconnect(); clearTimeout(slow); floats.clear(); tell('place', { x: 0, y: 0, w: 0, h: 0, on: false }); },
  };
}
