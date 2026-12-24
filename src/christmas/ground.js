// The winter at the bottom of the new-chat page, in the language of the sphere: far mountains as a net of nodes and fine lines, and in front of
// them the snow, cut open as a surveyor would draw it. One bright line is the surface; every fine line under it is the surface as it was a
// while ago. It rises for as long as the day goes on, fast at first and then ever slower, buries the feet of the mountains, and has a ceiling
// well under the message box. The pointer ploughs a furrow through the layers and the snow fills it again.
// It has a canvas of its own and no loop: snow.js calls step(), which paints only when something has changed.
const KEY = 'jarvis.snow', HOUR = 36e5;
const COL = 6; // px between two points of the surface
const lerp = (a, b, u) => a + (b - a) * u;

// smooth noise, the same on every visit
const hash = (i) => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const noise = (x, seed) => { const i = Math.floor(x), f = x - i; return lerp(hash(i + seed * 57), hash(i + 1 + seed * 57), f * f * (3 - 2 * f)); };

// when it began to snow today: the first visit of the day
function began() {
  const now = Date.now();
  try {
    const at = Number(localStorage.getItem(KEY));
    if (at <= now && new Date(at).toDateString() === new Date(now).toDateString()) return at;
    localStorage.setItem(KEY, String(now));
  } catch { /* storage blocked: it begins with this page */ }
  return now;
}
// 0 to 1: a fifth of it after 5 minutes, half after 20, 0.8 after an hour, all of it in the evening
export const depthAfter = (ms) => 1 - Math.exp(-((Math.max(0, ms) / (0.6 * HOUR)) ** 0.8));

// under: what the snow must stay below. still: no motion wanted, a ground that is simply snowy.
export function snowGround(scene, host, under, still) {
  const box = Object.assign(document.createElement('canvas'), { className: 'xm-ground' }), g = box.getContext('2d');
  scene.append(box);
  let since = began();
  const depth = () => (still() ? 0.75 : depthAfter(Date.now() - since));
  let w = 0, h = 0, deep = 0, span = 0, top = 0, ink = null, layers = [], net = null, dent = new Float32Array(0), busy = 0, painted = -1, wait = 0;

  // the height of the surface at x when the snow is d deep: a dusting on rough ground first, then soft dunes, high at the sides and low in the middle
  const surface = (x, d) => {
    const u = x / span, side = Math.abs((2 * x) / w - 1) ** 1.6;
    const low = 0.05 + 0.09 * noise(u / 0.9, 3) + 0.04 * noise(u / 0.37, 5), high = 0.3 + 0.26 * side + 0.34 * noise(u / 1.7 + 0.4, 7) + 0.05 * noise(u / 0.8, 9);
    return deep * (lerp(low, high, d) + 0.04 * d * (noise(u / 1.2 + d * 3, 11) - 0.5));
  };
  const trace = (f) => { const p = new Path2D(); for (let x = 0, i = 0; x <= w + COL; x += COL, i++) p.lineTo(x, h - f(x, i)); return p; };
  const closed = (line) => { const p = new Path2D(line); p.lineTo(w + COL, h); p.lineTo(0, h); p.closePath(); return p; };

  // the mountains: rows of nodes from the ridge down, each tied to its neighbours. One massif at each side, a pass in the middle.
  function mountains() {
    const gap = span * 0.26, n = Math.ceil(w / gap) + 1, bonds = new Path2D(), nodes = new Path2D(), ridge = new Path2D(), peaks = new Path2D();
    const hill = (u, at, wide, tall) => tall * Math.max(0, 1 - Math.abs(u - at) / wide) ** 1.3;
    const at = [1, 0.74, 0.5, 0.28, 0.08].map((part, j) => Array.from({ length: n + 1 }, (_, i) => {
      const x = (i - 0.5 + (j % 2) * 0.5 + (hash(i * 7 + j * 31) - 0.5) * 0.6) * gap, u = x / w;
      const range = 0.26 + 0.24 * hash(i * 13 + 5) + Math.max(hill(u, 0.17, 0.2, 0.42), hill(u, 0.34, 0.12, 0.2), hill(u, 0.8, 0.22, 0.6), hill(u, 0.95, 0.12, 0.34));
      return [x, h * (1 - Math.min(0.98, range) * part * (j ? 0.88 + 0.24 * hash(i * 3 + j * 17) : 1))];
    }));
    const bond = (path, p, q) => { if (p && q) { path.moveTo(...p); path.lineTo(...q); } };
    at.forEach((row, j) => row.forEach((p, i) => {
      bond(j ? bonds : ridge, p, row[i + 1]); bond(bonds, p, at[j + 1]?.[i]); bond(bonds, p, at[j + 1]?.[i + (j % 2 ? 1 : -1)]);
      const dots = j ? nodes : peaks, r = j ? 1.5 : 2.2;
      dots.moveTo(p[0] + r, p[1]); dots.arc(...p, r, 0, 7);
    }));
    return { bonds, nodes, ridge, peaks };
  }

  function measure() {
    const b = host.getBoundingClientRect(), low = Math.max(...under.map((e) => e.getBoundingClientRect().bottom)), dpr = Math.min(devicePixelRatio || 1, 2);
    const seen = scene.offsetWidth > 0, wide = seen ? Math.round(b.width) : 0, tall = seen ? Math.max(0, Math.round((b.bottom - low) * 0.84)) : 0;
    top = b.bottom - tall;
    if (wide === w && tall === h) return;
    span = b.height * 0.2; // what lies across is measured by the page, so it stays where it is when the message box grows
    w = wide; h = tall; deep = h * 0.76; // the snow: at most two thirds of the room under the box
    if (!w || !h) return; // nobody sees it (another page, a conversation, the panel over it): nothing to draw, and nothing is drawn
    box.width = Math.round(w * dpr); box.height = Math.round(h * dpr);
    g.scale(dpr, dpr);
    box.style.height = `${(100 * h) / (b.height || 1)}%`; // not px: the page may be zoomed
    if (dent.length !== Math.ceil(w / COL) + 2) dent = new Float32Array(Math.ceil(w / COL) + 2);
    const n = Math.round(span / 16); // one line for so much snow, whatever the size
    layers = Array.from({ length: n }, (_, k) => ({ d: k / n, path: trace((x) => surface(x, k / n)) }));
    net = mountains();
    paint();
  }

  function paint() {
    painted = depth(); wait = 0;
    if (!w || !h) return;
    ink ??= Object.fromEntries(['bond', 'node', 'body', 'foot', 'layer', 'fresh', 'rim'].map((n) => { box.style.color = `var(--${n})`; return [n, getComputedStyle(box).color]; })); // christmas.css names them
    g.clearRect(0, 0, w, h);
    g.lineJoin = 'round';
    g.lineWidth = 1; g.strokeStyle = ink.bond; g.stroke(net.bonds);
    g.fillStyle = ink.bond; g.fill(net.nodes);
    g.fillStyle = ink.node; g.stroke(net.ridge);
    g.globalAlpha = 0.45 * painted; g.strokeStyle = ink.rim; g.lineWidth = 1 + painted; g.stroke(net.ridge); g.globalAlpha = 1; // it snows up there too
    g.fill(net.peaks);
    const line = trace((x, i) => surface(x, painted) + dent[i]), snow = closed(line);
    const body = g.createLinearGradient(0, h - deep * lerp(0.25, 0.85, painted), 0, h); // lit from above
    body.addColorStop(0, ink.body); body.addColorStop(1, ink.foot);
    g.fillStyle = body; g.fill(snow);
    g.save();
    g.clip(snow);
    g.strokeStyle = ink.layer;
    for (const { d, path } of layers) { if (d >= painted) break; g.globalAlpha = Math.min(1, (painted - d) * layers.length) * lerp(0.35, 1, d / painted); g.stroke(path); } // the deeper the fainter; a new one comes up slowly
    g.globalAlpha = 1;
    g.strokeStyle = ink.fresh; g.lineWidth = 11; g.stroke(line); // what fell last
    g.restore();
    g.strokeStyle = ink.rim; g.lineWidth = 1.5; g.stroke(line);
  }

  const watch = new ResizeObserver(measure);
  for (const e of [host, scene, ...under]) watch.observe(e);
  measure();

  return {
    // once per picture of the snow
    step(dt) {
      if (!h) return;
      wait += dt;
      if (busy > 0) {
        busy -= dt;
        const fill = Math.exp(-dt / 7);
        for (let i = 1, before = dent[0]; i < dent.length - 1; i++) { const here = dent[i]; dent[i] = (here + (before + dent[i + 1] - 2 * here) * Math.min(0.2, dt * 4)) * fill; before = here; } // it slides and fills
        if (busy <= 0) dent.fill(0);
        if (wait > (busy > 28 ? 0 : 0.2)) paint();
      } else if (wait > 1 && (depth() - painted) * deep > 0.2) paint();
    },
    // the pointer (window px) goes through the snow: returns how much it moved, and where the surface is there
    plough(cx, cy) {
      const x = cx - host.getBoundingClientRect().left, i0 = Math.round(x / COL);
      if (!h || i0 < 0 || i0 >= dent.length) return 0;
      const flat = surface(x, painted), tip = cy - top - (h - flat) + 12; // how far the tip is in, and a little more
      if (tip < 0 || tip > 70) return 0;
      const want = Math.min(tip, 30, flat * 0.6), R = 9;
      let moved = 0;
      for (let k = -2 * R; k <= 2 * R; k++) {
        const i = i0 + k, a = Math.abs(k) / R;
        if (i < 0 || i >= dent.length) continue;
        const to = a < 1 ? -want * (0.5 + 0.5 * Math.cos(Math.PI * a)) : want * 0.16 * Math.sin(Math.PI * (a - 1)); // a soft trough, what came out of it at both sides
        if (a < 1 ? to < dent[i] : to > dent[i] && dent[i] >= 0) { moved += Math.abs(to - dent[i]) * 0.5; dent[i] += (to - dent[i]) * 0.5; }
      }
      if (moved > 1) busy = 30;
      return moved;
    },
    top: (cx) => (h ? top + h - surface(cx - host.getBoundingClientRect().left, painted) : Infinity), // window px
    repaint() { since = began(); ink = null; paint(); },
    end() { watch.disconnect(); box.remove(); },
  };
}
