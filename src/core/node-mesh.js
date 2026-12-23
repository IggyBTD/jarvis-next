// The node mesh from the old HUD (C:\Users\bethe\Projects\JARVIS\src\main.js): a sphere of linked, drifting nodes, ported as the logo and the
// loading icon. One shared simulation, drawn into every icon on the page (the big one on the empty-chat page, the logos, the running step,
// the stamp under the newest reply).
//
// What is ported unchanged from the old HUD: 48 nodes on a Fibonacci sphere, the drifting positions, the two-pass links (a wide faint line and
// a thin bright one), the node halos, the centre glow, the click shockwave (nodes pushed by distance, a front that passes through them, links that
// light up as it goes, a bloom at the press point and rings), and the drag-to-spin with a fling and a tilt that springs back.
// What is different: colours come from the design tokens, the dots are a little bluer, the sphere is a little smaller, and it does not run
// forever: a loop runs only while something is moving, then the last picture stays.
//
// Reacting to text without jitter: letters are queued and drained at a steady pace; each letter nudges one node on a critically damped spring
// (no overshoot) and adds a little energy that leaks away over ~0.25 s; the sphere's openness follows the energy through another critically
// damped spring. Every letter is felt, a fast writer opens it wide, a pause closes it gently.
//
// Performance: one requestAnimationFrame loop, only while at least one icon is connected, on screen (IntersectionObserver) and not resting.
// The loading icon (meshIcon({ busy: true })) is drawn in a worker of its own (mesh-worker.js), so it keeps its 60 frames while the page lays
// out a long reply. The simulation and the drawing are in mesh-core.js, for both.

import { step, project, draw, feed, forget, rippleAt as pressAt, dragStart, dragMove, dragEnd, sphereRadius, mix, setColours, isBusy, openness, placeClicksOn, holdTurn, turned } from './mesh-core.js';

import { meshVoice } from './mesh-state.js';
import { pageZoom } from './zoom.js';

export const ROLL = -0.6;           // the big logo on the new-chat page turns about an axis leaning this far (rad, about 34 degrees) instead of an upright one
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export { dragStart, dragMove, dragEnd, sphereRadius, holdTurn, turned };
export const rippleAt = (x, y) => { pressAt(x, y); start(); };

// ---- the worker: asked for once, used only after it said it is there (an old browser or a blocked worker: the page draws the icon itself) ----
let worker = null, ready = false;
try {
  worker = typeof OffscreenCanvas === 'function' && HTMLCanvasElement.prototype.transferControlToOffscreen ? new Worker(new URL('./mesh-worker.js', import.meta.url), { type: 'module' }) : null;
  if (worker) worker.onmessage = () => { ready = true; worker.postMessage({ do: 'calm', on: calm.matches }); };
} catch { /* the page draws it */ }
const tell = (msg, transfer) => worker.postMessage(msg, transfer);
const here = () => [...icons.values()].some((i) => !i.id && !i.frozen); // an icon the page itself is moving

// Letters being written move the icons that are moving.
export function feedMesh(text, weight = 1) {
  if (calm.matches || !text) return;
  if ([...icons.values()].some((i) => i.id && !i.frozen)) tell({ do: 'feed', text, weight });
  if (here()) { feed(text, weight); start(); }
}
// The chat gives the text so far, not the new part: feed only what is new. A shorter text means a new round started.
const lengths = new Map();
export function feedMeshTotal(key, full, weight = 1) {
  const from = Math.min(lengths.get(key) ?? 0, full.length);
  lengths.set(key, full.length);
  if (full.length > from) feedMesh(full.slice(from), weight);
}
export const resetMeshFeed = () => lengths.clear();

// ---- colours from the tokens ------------------------------------------------------------------------------------------------------
const probe = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
const token = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!v) return fallback;
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = v; // the canvas turns any CSS colour (hex, oklch, color-mix) into rgb
  probe.fillRect(0, 0, 1, 1);
  const d = probe.getImageData(0, 0, 1, 1).data;
  return [d[0], d[1], d[2]];
};
// ink: halos and links (the accent). core: the dot itself, the accent with a little of the text colour (the old HUD's were nearly white; these are bluer).
// bright: the thin link and the click bloom. kit: the model-kit look, for a page with <html data-mesh="kit">.
let coloursAt = -1e9, palette = null;
function readColours(now) {
  if (now - coloursAt < 2000) return;
  coloursAt = now;
  const text = token('--text', [255, 255, 255]), ink = token('--accent', [56, 189, 248]);
  const kit = document.documentElement.dataset.mesh !== 'kit' ? null : { atom: token('--core-atom', [10, 138, 124]), rim: token('--core-rim', [6, 89, 79]), back: token('--core-back', [185, 196, 194]),
    backRim: token('--core-back-rim', [154, 168, 166]), rod: token('--core-rod', [143, 158, 156]), ground: token('--core-ground', [242, 245, 244]) };
  const colours = { ink, core: mix(ink, text, 0.3), bright: mix(ink, text, 0.5), kit };
  setColours(colours);
  palette = colours;
  if (ready) tell({ do: 'colours', colours });
}

// ---- icons and the one loop -------------------------------------------------------------------------------------------------------
const icons = new Map();    // canvas -> { ctx, size, visible, keep, restAt, frozen, hero }, or with an id instead of a ctx when the worker draws it
let raf = 0, last = 0;
// The backing store is the canvas's own size on the glass, in device pixels, so nothing is stretched: contentRect is in CSS pixels without
// the app's zoom (zoom.js), devicePixelContentBoxSize has it, snapped to whole pixels. Safari lacks it and an emulated screen (DevTools, a
// phone in Playwright) gives it without the device scale, so it is taken only when it agrees with the sum. Above 2 device pixels a CSS pixel (phones)
// and above MOST_PX a side there is nothing more to see, only more to paint.
const MOST_PX = 2048;
const backing = (e, size) => {
  const dpr = devicePixelRatio || 1;
  const sum = size * dpr * pageZoom(), exact = e.devicePixelContentBoxSize?.[0]?.inlineSize;
  const real = Math.abs(exact - sum) < 2 ? exact : sum; // no exact: NaN, so the sum
  return Math.min(MOST_PX, Math.round(real * Math.min(1, 2 / dpr)));
};
const sizes = new ResizeObserver((entries) => {
  for (const e of entries) {
    const icon = icons.get(e.target);
    if (!icon) continue;
    const size = e.contentRect.width, px = size && backing(e, size);
    if (!size || (size === icon.size && px === icon.px)) continue;
    icon.size = size;
    icon.px = px;
    if (icon.id) { tell({ do: 'size', id: icon.id, size, px }); continue; }
    e.target.width = e.target.height = px;
    icon.ctx.setTransform(px / size, 0, 0, px / size, 0, 0);
    if (calm.matches || icon.frozen) paintOnce(icon);
  }
});
// asked for in device pixels, a zoom or a move to another screen is told too, though the CSS size stays the same
const watch = (canvas) => { try { sizes.observe(canvas, { box: 'device-pixel-content-box' }); } catch { sizes.observe(canvas); } };
const seen = new IntersectionObserver((entries) => {
  for (const e of entries) { const icon = icons.get(e.target); if (icon) { icon.visible = e.isIntersecting; if (icon.id) tell({ do: 'seen', id: icon.id, on: icon.visible }); if (icon.hero && e.isIntersecting && !calm.matches) { icon.frozen = false; icon.restAt = performance.now() + 2600; } } } // the hero's short intro
  start();
});

// the hero icon is drawn with the whole sphere rolled, so its steady turn is about a diagonal axis
const rolled = (pts) => { const c = Math.cos(ROLL), s = Math.sin(ROLL); return pts.map((p) => ({ ...p, x: p.x * c - p.y * s, y: p.x * s + p.y * c })); };
const view = (icon, pts) => (icon.hero ? rolled(pts) : pts);
function paintOnce(icon) { readColours(performance.now()); const pts = view(icon, project(1)); draw(icon.ctx, icon.size, pts, 1, icon.share); extra(icon, pts, 1, 0); }
// What another part of the page draws on top, in this same loop (jarvis-activity.js). dt 0: a still picture (reduced motion).
const extra = (icon, pts, t, dt) => icon.over?.(icon.ctx, { size: icon.size, R: sphereRadius(icon.size, icon.share), pts, t, dt, colours: palette });
export function drawOver(canvas, over) { const icon = icons.get(canvas); icon.over = over; return () => { if (calm.matches && icon.size) paintOnce(icon); }; } // returns: draw the still picture again
const live = () => { for (const [cv, icon] of icons) if (!cv.isConnected && !icon.keep) { icons.delete(cv); sizes.unobserve(cv); seen.unobserve(cv); } return [...icons.values()].filter((i) => !i.id && i.visible && i.size && !i.frozen); };

function frame(now) {
  raf = 0;
  if (last && now - last < 8) { raf = requestAnimationFrame(frame); return; } // as in mesh-worker.js: every second picture on a 144 to 240 Hz screen
  const on = live();
  if (!on.length) { last = 0; return; } // nothing to show: the loop ends here and the next icon starts it again
  const dt = Math.min((now - (last || now)) / 1000, 0.05);
  last = now;
  const t = now / 1000;
  readColours(now);
  step(dt, t, meshVoice());
  const pts = project(t);
  const rolledPts = on.some((i) => i.hero) ? rolled(pts) : null;
  if (rolledPts) placeClicksOn(rolledPts); // a click on the big logo is placed on what is drawn
  // ponytail: the hero never freezes while it is on screen (the loop ends when the page is hidden or with reduced motion); the others rest as before
  for (const icon of on) { draw(icon.ctx, icon.size, icon.hero ? rolledPts : pts, t, icon.share); extra(icon, rolledPts ?? pts, t, dt); if (icon.restAt && now > icon.restAt && !isBusy() && !icon.hero) icon.frozen = true; } // the last frame drawn stays as it is
  raf = requestAnimationFrame(frame);
}
function start() { if (!raf && !calm.matches && icons.size) raf = requestAnimationFrame(frame); }

// A new icon. Give it the class "orb" for its size (CSS --orb-size); it removes itself from the loop when it leaves the page, unless
// keep is set (an icon that is moved around the page and put back). busy: the loading icon, drawn by the worker.
let ids = 0;
export function meshIcon({ keep = false, busy = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.className = 'orb';
  canvas.setAttribute('aria-hidden', 'true');
  const icon = { size: 0, visible: false, keep, restAt: 0, frozen: false };
  if (busy && ready) {
    icon.id = ids += 1;
    const off = canvas.transferControlToOffscreen();
    coloursAt = -1e9;
    readColours(performance.now());
    tell({ do: 'add', id: icon.id, canvas: off }, [off]);
  } else icon.ctx = canvas.getContext('2d');
  icons.set(canvas, icon);
  watch(canvas);
  seen.observe(canvas);
  return canvas;
}

calm.addEventListener('change', () => { if (calm.matches) { cancelAnimationFrame(raf); raf = 0; forget(); for (const i of icons.values()) if (i.size && !i.id) paintOnce(i); } else start(); });
calm.addEventListener('change', () => { if (ready) tell({ do: 'calm', on: calm.matches }); });

export const meshLevel = openness; // how open the sphere is now (for tests)

// Rest: on = the icon closes gently, then keeps its last picture and costs nothing (no loop). off = it moves again.
export function restMesh(canvas, on, ms = 900) {
  const icon = icons.get(canvas);
  if (!icon) return;
  icon.frozen = false;
  icon.restAt = on ? performance.now() + ms : 0;
  if (icon.id) { icon.frozen = on; tell({ do: 'rest', id: icon.id, on, ms }); return; } // frozen: no more letters are sent, the worker closes it
  if (on && (calm.matches || !icon.size)) { icon.frozen = true; if (icon.size) paintOnce(icon); return; }
  start();
}

// A resting icon is a picture: redraw it when the theme changes.
const repaintResting = () => { coloursAt = -1e9; readColours(performance.now()); for (const i of icons.values()) if (i.frozen && i.size && !i.id) paintOnce(i); };
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', repaintResting);
new MutationObserver(repaintResting).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'class'] });

// The logo spots in the page (an element with data-mesh-logo, its look from CSS) become a still picture of the mesh: drawn once, no loop,
// redrawn when the theme changes. data-mesh-logo="hero" also plays an intro and reacts (see hero()).
export function mountLogos(root = document) {
  for (const spot of root.querySelectorAll('[data-mesh-logo]')) {
    const canvas = meshIcon({ keep: true });
    canvas.className = `orb ${spot.className}`.trim();
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', spot.getAttribute('aria-label') ?? 'JARVIS');
    if (spot.dataset.meshShare) icons.get(canvas).share = Number(spot.dataset.meshShare);
    spot.replaceWith(canvas);
    restMesh(canvas, true);
    if (spot.dataset.meshLogo === 'hero') hero(canvas, spot.dataset.meshInput);
  }
}

// The big mesh on the empty-chat page: an intro whenever the page appears, the letters typed in the message box move it, a click sends the old
// HUD's shockwave through it, a drag turns it, then it settles to a still picture. It never runs on its own beyond that.
function hero(canvas, inputId = 'hud-chat-input') {
  const icon = icons.get(canvas);
  icon.hero = true;
  canvas.classList.add('hero');
  const wake = (ms) => { if (!calm.matches && icon.visible) restMesh(canvas, true, ms); };
  document.getElementById(inputId)?.addEventListener('input', (e) => {
    if (!icon.visible || calm.matches) return;
    wake(1400);
    if (e.data) feedMesh(e.data);
    else if (e.inputType === 'insertFromPaste') feedMesh('x'.repeat(24)); // a pasted block arrives whole: the queue drains it at a steady pace
  });
  let press = null;
  const R = () => sphereRadius(icon.size, icon.share) * pageZoom(); // in the pointer's pixels, which have the zoom
  canvas.addEventListener('pointerdown', (e) => {
    if (calm.matches || e.button !== 0) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: 0, down: performance.now(), last: performance.now(), dragging: false };
    canvas.setPointerCapture(e.pointerId);
    wake(2000);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    press.x = e.clientX; press.y = e.clientY;
    const before = press.moved;
    press.moved += Math.hypot(dx, dy);
    if (press.moved < 5) return; // under 5 px it is still a click
    if (before < 5) { dragStart(); press.dragging = true; } // a real drag begins
    const now = performance.now();
    dragMove(dx, dy, Math.max((now - press.last) / 1000, 0.004), R());
    press.last = now;
    wake(2000);
  });
  const end = (e) => {
    if (!press || e.pointerId !== press.id) return;
    const now = performance.now();
    if (e.type === 'pointerup' && press.moved < 5 && now - press.down < 400) {
      const r = canvas.getBoundingClientRect();
      rippleAt((e.clientX - r.left - r.width / 2) / R(), (e.clientY - r.top - r.height / 2) / R());
    }
    if (press.dragging) dragEnd(now - press.last > 80); // held still before letting go: no fling
    press = null;
    wake(2000);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}
