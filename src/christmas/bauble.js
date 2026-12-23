// The sphere of the new-chat page hangs in a clear glass ball: a gold wire from the string of lights, a metal cap, and the glass over the
// sphere. The glass is worked out point by point once for a size and a theme, then it is a picture: what a thin glass ball mirrors of a dim
// room with a window at the upper left, a string of lights above and snow below. It costs nothing while the sphere turns behind it.
export const REACH = 0.47;  // the ball's radius as a share of its box; the nodes reach 0.31, 0.35 after a click, 0.38 when he speaks
const VIEW = 192;           // the box in the units of the drawing
const TOP = VIEW * (0.5 - REACH);
const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const unit = (v) => { const l = Math.hypot(...v); return v.map((k) => k / l); };
const dot = (a, x, y, z) => a[0] * x + a[1] * y + a[2] * z;

const WINDOW = unit([-0.74, -0.62, -0.3]), ACROSS = unit([WINDOW[2], 0, -WINDOW[0]]); // a little behind the ball, so its picture stands near the rim, beside the nodes
const UP = [WINDOW[1] * ACROSS[2], WINDOW[2] * ACROSS[0] - WINDOW[0] * ACROSS[2], -WINDOW[1] * ACROSS[0]];
const LAMPS = [[0.06, 12], [0.38, 24], [0.74, 16]].map(([x, power]) => [unit([x, -0.95 + 0.12 * x * x, -0.42]), power]);

// what is seen in a direction (x right, y down, z towards the eye): the window and the snow, then the lamps
function room(x, y, z) {
  const w = dot(WINDOW, x, y, z);
  let light = 0.35 * smooth(0.25, 1, y) * smooth(-0.9, 0.2, z), warm = 0;
  if (w > 0.2) {
    const a = dot(ACROSS, x, y, z) / w, b = dot(UP, x, y, z) / w;
    light += 10 * smooth(0.44, 0.16, Math.abs(a)) * smooth(0.68, 0.28, Math.abs(b)) * (0.75 - 0.5 * b);
  }
  for (const [at, power] of LAMPS) { const d = dot(at, x, y, z); if (d > 0.98) warm += power * Math.exp((d - 1) * 1800); }
  return [light, warm];
}

function paint(canvas) {
  const px = canvas.width, R = px * REACH, mid = px / 2, ctx = canvas.getContext('2d', { willReadFrequently: true });
  const style = getComputedStyle(canvas), rgb = (css) => { ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1); return ctx.getImageData(0, 0, 1, 1).data; };
  const lit = rgb(style.color), edge = rgb(style.outlineColor), gold = rgb(style.caretColor);
  const out = ctx.createImageData(px, px);
  for (let j = 0, at = 0; j < px; j++) for (let i = 0; i < px; i++, at += 4) {
    const x = (i + 0.5 - mid) / R, y = (j + 0.5 - mid) / R, far = Math.hypot(x, y), cover = clamp((1 - far) * R + 0.5);
    if (!cover) continue;
    const z = Math.sqrt(Math.max(0, 1 - far * far)), mirror = 0.04 + 0.96 * (1 - z) ** 5; // Fresnel: glass seen at a grazing angle mirrors more
    const [l1, w1] = room(2 * z * x, 2 * z * y, 2 * z * z - 1);                 // the near wall
    const [l2] = room(-2 * z * x, -2 * z * y, 2 * z * z - 1);                       // the far wall, hollow, so upside down
    const clear = 1 - mirror, deep = 0.32 * clear * clear;
    const light = mirror * (l1 + deep * l2), warm = mirror * w1;
    // the rim mirrors what stands beside and behind the ball: bright at the upper left, less at the lower right, little between
    const side = 0.16 + 0.84 * smooth(0.1, 1, (-0.66 * x - 0.75 * y) / far) + 0.5 * smooth(0.55, 1, (0.8 * x + 0.6 * y) / far);
    const rim = mirror * Math.min(1, side);
    const shade = 1 - Math.exp(-0.022 * (1 / Math.max(z, 0.1) - 1));           // more glass to look through towards the rim
    const c = [0, 1, 2].map((k) => (edge[k] * rim + lit[k] * light + gold[k] * warm) / 255);
    const a = Math.min(1, Math.max(1 - (1 - rim) * (1 - shade), ...c));
    if (!a) continue;
    for (let k = 0; k < 3; k++) out.data[at + k] = 255 * Math.min(1, c[k] / a);
    out.data[at + 3] = 255 * a * cover;
  }
  ctx.putImageData(out, 0, 0);
}

const METAL = [['dim', 0], ['mid', 0.12], ['lit', 0.3], ['mid', 0.46], ['dim', 0.74], ['mid', 0.92], ['dim', 1]];
const cap = `<defs><linearGradient id="xm-metal">${METAL.map(([c, o]) => `<stop class="${c}" offset="${o}"/>`).join('')}</linearGradient></defs>
  <path class="xm-thread" d="M96 ${TOP - 14.5}V-3000"/><circle class="xm-ring" cx="96" cy="${TOP - 11}" r="3.6"/>
  <path fill="url(#xm-metal)" d="M86.500 ${TOP - 6}Q96 ${TOP - 9.500} 105.500 ${TOP - 6}L106.500 ${TOP + 2.500}Q96 ${TOP + 5} 85.500 ${TOP + 2.500}Z"/>`;

// A push: ball, cap and nodes swing on the wire together, half a degree at most, and come to rest. One that is still swinging is added to.
const SWING = Array.from({ length: 41 }, (_, i) => { const t = i / 40; return Math.exp(-4.5 * t) * Math.sin(t * 4 * Math.PI) * (1 - t); });

// Puts the ball around the sphere in host (#chat-empty). repaint: the theme may be another. end: takes it away.
export function bauble(host, calm) {
  const canvas = host.querySelector('canvas.hero'), box = Object.assign(document.createElement('div'), { className: 'xm xm-hook' }), off = new AbortController();
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = `<canvas class="xm-glass"></canvas><svg class="xm xm-metal" viewBox="0 0 ${VIEW} ${VIEW}" width="100%" height="100%">${cap}</svg>`;
  host.append(box);
  const glass = box.firstChild;
  const repaint = () => { if (glass.width > 1) paint(glass); };
  const sizes = new ResizeObserver(([{ contentRect: { width } }]) => {
    if (!width) return; // not on the page now
    box.style.width = box.style.height = `${width}px`;
    if (glass.width !== canvas.width) { glass.width = glass.height = canvas.width; repaint(); } // node-mesh.js has just given its canvas the pixels of the screen
  });
  sizes.observe(canvas);
  let from = 0;
  const on = (type, fn) => canvas.addEventListener(type, fn, { signal: off.signal });
  on('pointerdown', (e) => { from = e.clientX; });
  on('pointerup', (e) => {
    if (calm()) return;
    const b = canvas.getBoundingClientRect(), far = (e.clientX - from) || (b.left + b.width / 2 - e.clientX); // a drag takes it along, a press pushes it away
    const top = document.getElementById('chat-host').getBoundingClientRect().top, most = 0.5 * Math.max(-1, Math.min(1, (-2 * far) / b.width));
    for (const el of [canvas, box]) {
      el.style.transformOrigin = `50% ${((top - b.top) / b.height) * 100}%`;
      el.animate({ rotate: SWING.map((v) => `${(v * most).toFixed(4)}deg`) }, { duration: 2400, composite: 'add' });
    }
  });
  return { repaint, end() { off.abort(); sizes.disconnect(); canvas.style.transformOrigin = ''; box.remove(); } };
}
