// Page switch as a wave (ported from the old JARVIS, whiteboard-mode.js): a parabola sweeps down the screen, the new view above it and the
// old one below, standing still. Nothing is rebuilt: the old view is the browser's own picture of the page (a view transition), so it cannot
// look different, frames and canvases included. The speech page is on top of the app already, so on leaving it is the page itself that is
// wiped away, and it keeps moving to the end. The real, new page lies untouched underneath and is usable at once.
// The layer with the old view ("jw-old") slides down under a wave-shaped mask while its picture moves up by as much; a line drawn once into a
// canvas rides along. Three transform animations: the compositor does the work. Styles: src/ui/wave.css.
//
// The picture is taken with the next frame, so on the way in apply() runs a frame or two after the call; a key or a press before that
// makes the switch at once, without the wave. body[data-sweeping] is "in" or "out" until the end.

import { pageZoom } from './zoom.js';

export const WAVE_MS = 1900;
const FADE_MS = 150;      // reduced motion: a plain cross-fade
const SAG = 0.1;          // y = SAG * x^2, with x in units of HALF_UNITS per half screen width
const HALF_UNITS = 30;    // gives 90 px of sag at the screen edges
const BAND = 18;          // px of bare glass between the old and the new view around the wave
const STEP = 80;          // px between curve samples
const PAD = 48;           // room around the wave line for glow and fringes
const EASE = 'cubic-bezier(0.65, 0, 0.35, 1)';
const INPUTS = ['keydown', 'pointerdown'];

let running = null; // finish() of the sweep on screen

export async function waveTo(apply, { onDone } = {}) {
  running?.();
  // the web page in the panel is no part of this one: a picture of it is put in its place first (panel-web.js)
  const waits = [];
  document.dispatchEvent(new CustomEvent('jarvis:before-wave', { detail: waits }));
  if (waits.length) await Promise.race([Promise.all(waits), new Promise((k) => { setTimeout(k, 150); })]);
  const html = document.documentElement, body = document.body;
  const speech = body.dataset.page === 'jarvis' ? document.getElementById('page-jarvis') : null; // the old view, live
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let transition, animations = [], timer = 0, applied = false, done, fail;
  const finished = new Promise((resolve, reject) => { done = resolve; fail = reject; });

  const overlay = document.createElement('div'); // only holds the line; the old view is drawn by the browser
  overlay.className = 'jw-overlay';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.zoom = 1 / pageZoom(); // real pixels for the line, whatever the app's zoom (Ctrl +)
  const canvases = speech ? [...speech.querySelectorAll('canvas')].map((c) => [c, c.parentNode]) : []; // what draws on the speech page (snow) may be taken away by the switch: it stays, still, to the end
  let kept = [];

  const change = () => {
    if (applied) return;
    applied = true;
    for (const type of INPUTS) removeEventListener(type, hurry, true);
    try { apply(); } catch (e) { fail(e); finish(); }
  };
  const finish = () => {
    if (running !== finish) return;
    running = null;
    change();
    removeEventListener('resize', finish);
    clearTimeout(timer);
    transition?.skipTransition();
    for (const a of animations) a.cancel();
    overlay.remove();
    for (const [c] of kept) c.remove();
    for (const name of ['view-transition-name', '--jw-mask', '--jw-h']) html.style.removeProperty(name);
    delete body.dataset.sweeping;
    if (speech) { speech.inert = false; speech.style.viewTransitionName = ''; }
    done();
  };
  const hurry = () => finish(); // so that the key or the press meets the page it was meant for
  running = finish;

  if (!document.startViewTransition || document.hidden) {
    finish();
  } else {
    addEventListener('resize', finish); // the wave was cut for the old size
    html.append(overlay);
    body.dataset.sweeping = speech ? 'out' : 'in';
    html.style.viewTransitionName = speech ? 'none' : 'jw-old';
    if (speech) {
      change();
      if (running === finish) {
        speech.inert = true;
        kept = canvases.filter(([c]) => !c.isConnected);
        for (const [c, home] of kept) home.prepend(c);
      }
    } else for (const type of INPUTS) addEventListener(type, hurry, true);
    if (running === finish) { // apply() may have started the next sweep, or failed
      timer = setTimeout(finish, (calm ? FADE_MS : WAVE_MS) + 400); // no frames: never leave the page covered
      transition = document.startViewTransition(() => {
        if (running !== finish) return;
        change();
        html.style.viewTransitionName = 'none'; // the new page is drawn as always, not as a picture
        if (speech) speech.style.viewTransitionName = 'jw-old';
        if (!calm && running === finish) overlay.append(waveLine(innerWidth, sag(0, innerWidth)));
      });
      transition.updateCallbackDone.catch(() => {});
      transition.ready.then(() => {
        if (running !== finish) return;
        animations = calm ? [play('group(jw-old)', { opacity: [1, 0] }, FADE_MS, 'linear')] : sweep(innerWidth, innerHeight);
        animations[0].finished.then(finish, () => {});
      }).catch(finish);
    }
  }
  await finished;
  onDone?.();
}

const play = (part, frames, duration = WAVE_MS, easing = EASE) => document.documentElement.animate(frames, { pseudoElement: `::view-transition-${part}`, duration, easing, fill: 'both' });

function sweep(w, h) {
  const sagMax = sag(0, w), coverH = Math.ceil(h + sagMax + BAND + 32);
  const y0 = -(sagMax + BAND + 24), y1 = h + BAND + 24; // vertex fully above the screen, then fully below
  const zoom = pageZoom(); // the browser's layers are zoomed with the page: real pixels are divided by it
  const move = (from, to) => ({ transform: [`translateY(${from / zoom}px)`, `translateY(${to / zoom}px)`] });
  const style = document.documentElement.style;
  style.setProperty('--jw-mask', coverMask(w, coverH));
  style.setProperty('--jw-h', `${coverH / zoom}px`);
  return [play('group(jw-old)', move(y0, y1)), play('image-pair(jw-old)', move(-y0, -y1)), play('group(jw-line)', move(y0 - PAD, y1 - PAD))];
}

// ---- the wave ------------------------------------------------------------------------------------------------------------------

const sag = (x, w) => SAG * (((x - w / 2) / (w / 2)) * HALF_UNITS) ** 2;

// Points along the wave across the full width (plus a little past each edge).
function curve(w) {
  const pts = [];
  for (let x = -STEP; x <= w + STEP; x += STEP) pts.push([x, sag(x, w)]);
  return pts;
}

// SVG mask: opaque below the wave edge (BAND/2 under the wave line), clear above.
function coverMask(w, coverH) {
  const edge = curve(w).map(([x, y]) => `${x.toFixed(1)},${(y + BAND / 2).toFixed(1)}`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${coverH}" viewBox="0 0 ${w} ${coverH}"><path d="M${edge.join(' L')} L${w + STEP},${coverH} L${-STEP},${coverH} Z" fill="#000"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
}

// The line, drawn once into a canvas that rides on the mover. Colours from the accent tokens; the vertex leans toward the text colour,
// which is brighter on a dark theme and darker on a light one.
function waveLine(w, sagMax) {
  const canvas = document.createElement('canvas');
  canvas.className = 'jw-line';
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const cssH = Math.ceil(sagMax + 2 * PAD);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(cssH * dpr);
  Object.assign(canvas.style, { width: `${w}px`, height: `${cssH}px` });
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.lineJoin = 'round';

  const styles = getComputedStyle(document.documentElement);
  const [accent, mid, text] = ['--accent', '--accent-mid', '--text'].map((n) => styles.getPropertyValue(n).trim());
  const stroke = (dy, style, alpha, width) => {
    ctx.beginPath();
    curve(w).forEach(([x, y], i) => ctx[i ? 'lineTo' : 'moveTo'](x, PAD + y + dy));
    ctx.strokeStyle = style;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.stroke();
  };

  stroke(0, accent, 0.07, BAND); // glass band where the two views part
  for (const [dy, a] of [[-30, 0.05], [-21, 0.08], [-14, 0.12], [-8, 0.18], [9, 0.16], [16, 0.1], [25, 0.06]]) stroke(dy, dy < 0 ? accent : mid, a, 1); // fringes
  stroke(-3, accent, 0.5, 1.2);
  stroke(3, mid, 0.45, 1.2);

  // core line with glow, brightest at the vertex
  const g = ctx.createLinearGradient(0, 0, w, 0);
  const side = `color-mix(in srgb, ${accent} 45%, transparent)`;
  g.addColorStop(0, side);
  g.addColorStop(0.5, `color-mix(in srgb, ${accent} 55%, ${text})`);
  g.addColorStop(1, side);
  ctx.shadowColor = accent;
  ctx.shadowBlur = 18;
  stroke(0, g, 1, 1.6);
  return canvas;
}
