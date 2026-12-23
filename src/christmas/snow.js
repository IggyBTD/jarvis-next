// The falling snow: one canvas behind everything on its page. (As elements with an animation each, the flakes brought Chrome's tab down.)
// What it answers to:
//   the pointer        the air moves with it: flakes are carried along and swirl after it
//   a click on nothing a puff of snow
//   the ground         (ground.js) lies in front of the flakes, so they sink into it; the pointer ploughs it, a click on it throws snow up
//   the message box    snow settles on its top edge and slowly grows; the pointer sweeps it off, a sent message makes it jump
//   JARVIS's voice     in Jarvis Mode the flakes near the sphere are blown outward as he speaks
// About 30 pictures a second, 60 for a moment after something was touched; nothing at all while the page is hidden (still).
const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);
const MAX = 800, STEP = 4, DEEP = 16; // flakes; px of box edge per column of lying snow; the deepest it gets

// A flake is a small picture made once: a soft dot, or for the near ones a crystal with six arms.
function drawings(colour, dpr) {
  const make = (size, paint) => { const c = document.createElement('canvas'); c.width = c.height = Math.ceil(size * dpr); const g = c.getContext('2d'); g.scale(dpr, dpr); g.translate(size / 2, size / 2); g.fillStyle = g.strokeStyle = colour; paint(g); return c; };
  const dot = make(12, (g) => { const soft = g.createRadialGradient(0, 0, 2.6, 0, 0, 5.8); soft.addColorStop(0, colour); soft.addColorStop(1, colour.replace('rgb(', 'rgba(').replace(')', ', 0)')); g.fillStyle = soft; g.fillRect(-6, -6, 12, 12); });
  const crystal = make(28, (g) => {
    g.lineWidth = 1.5; g.lineCap = 'round';
    for (let i = 0; i < 6; i++) { g.rotate(TAU / 6); g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -12); g.moveTo(-3.4, -10.4); g.lineTo(0, -7); g.lineTo(3.4, -10.4); g.moveTo(-2.6, -6); g.lineTo(0, -3.6); g.lineTo(2.6, -6); g.stroke(); }
  });
  return { dot, crystal };
}

// bare: the elements that count as "nothing" for a click. ledge: what snow settles on. text: gives the box people read in (left, right, top, bottom), where the
// snow is fainter, or null. breath: how loud JARVIS is, 0 to 1. ground: the snow at the bottom of the page (ground.js), kept going by this loop.
export function snowfall(host, { bare = [host], ledge = null, text = () => null, breath = () => 0, ground = null } = {}) {
  const box = Object.assign(document.createElement('canvas'), { className: 'xm xm-snow' });
  box.setAttribute('aria-hidden', 'true');
  host.prepend(box);
  const ctx = box.getContext('2d'), dpr = Math.min(devicePixelRatio || 1, 2), colour = getComputedStyle(box).color, { dot, crystal } = drawings(colour, dpr);
  const off = new AbortController();
  let width = 0, height = 0, left = 0, top = 0, flakes = [], puffs = [];
  let raf = 0, last = 0, t = 0, lively = 0, stale = true;
  let heap = [], shelf = null, column = null; // the lying snow, where it lies, and the reading box
  const wind = { x: -1e4, y: -1e4, vx: 0, vy: 0 };

  const flake = (anywhere) => {
    const near = Math.random() ** 2.2, big = near > 0.6 && Math.random() < 0.4; // many small far ones, a few large near ones
    const r = big ? rnd(6, 10) : 1.3 + near * 3.4;
    return { r, big, x: rnd(0, width), y: anywhere ? rnd(-10, height) : rnd(-40, -10), v: 16 + near * 46, sway: rnd(5, 16) * (0.6 + near), phase: rnd(0, TAU), spin: rnd(-0.6, 0.6), dim: big ? rnd(0.35, 0.6) : 0.4 + near * 0.4, vx: 0, vy: 0 };
  };

  function measure() {
    stale = false;
    const b = host.getBoundingClientRect();
    left = b.left; top = b.top;
    if (Math.round(b.width) !== width || Math.round(b.height) !== height) {
      const k = width ? b.width / width : 1;
      width = Math.round(b.width); height = Math.round(b.height);
      box.width = Math.round(width * dpr); box.height = Math.round(height * dpr); // empties it and resets its scale
      const want = Math.min(MAX, Math.round((width * height) / 3000));
      for (const f of flakes) f.x *= k;
      while (flakes.length < want) flakes.push(flake(true));
      flakes.length = want;
    }
    if (ledge) {
      const l = ledge.getBoundingClientRect(), inset = 14; // the corners are round: nothing lies there
      const n = Math.max(0, Math.floor((l.width - 2 * inset) / STEP));
      shelf = l.width && l.height ? { x: l.left - left + inset, y: l.top - top, n } : null;
      if (heap.length !== n) heap = Array.from({ length: n }, (_, i) => 5 + 1.8 * Math.sin(i / 17) + 1.1 * Math.sin(i / 7 + 1)); // it has been snowing for a while
    }
    const c = text();
    column = c && { left: c.left - left, right: c.right - left, top: c.top - top, bottom: c.bottom - top };
  }

  const puff = (x, y, n, up, spread = 60) => { for (let i = 0; i < n && puffs.length < 160; i++) puffs.push({ x: x + rnd(-4, 4), y, vx: rnd(-spread, spread), vy: -rnd(0.3, 1) * up, r: rnd(0.9, 2.4), age: 0, life: rnd(0.6, 1.2) }); };
  // snow resting at x: how high its surface is, or nothing when x is beside the box
  const column4 = (x) => (shelf ? Math.floor((x - shelf.x) / STEP) : -1);

  function sweep(x, y, speed) {
    if (!shelf || Math.abs(y - shelf.y) > 22) return;
    const at = column4(x);
    let gone = 0;
    for (let i = at - 5; i <= at + 5; i++) if (i >= 0 && i < heap.length && heap[i] > 0.6) { const take = heap[i] * 0.55; heap[i] -= take; gone += take; }
    if (gone > 3) puff(x, shelf.y - 4, Math.min(8, Math.ceil(gone / 4)), 60 + Math.min(120, speed / 8), 70);
  }

  function step(dt) {
    t += dt;
    const calm = Math.exp(-dt * 3.2);
    wind.vx *= calm; wind.vy *= calm;
    const loud = breath(), cx = width / 2, cy = height / 2, drift = Math.sin(t * 0.13) * 9; // the slow breeze everything shares
    for (let i = 0; i < flakes.length; i++) {
      const f = flakes[i], dx = f.x - wind.x, dy = f.y - wind.y, d2 = dx * dx + dy * dy;
      if (d2 < 32400) { // 180 px around the pointer
        const near = 1 - Math.sqrt(d2) / 180, pull = near * near * dt * 5;
        f.vx += (wind.vx - dy * Math.sign(wind.vx) * 0.8) * pull; f.vy += (wind.vy + dx * Math.sign(wind.vx) * 0.8) * pull;
      }
      if (loud > 0.05) { const ox = f.x - cx, oy = f.y - cy, d = Math.hypot(ox, oy) || 1, k = loud * Math.max(0, 1 - d / (Math.min(width, height) * 0.6)) * 420 * dt; f.vx += (ox / d) * k; f.vy += (oy / d) * k; }
      const slow = Math.exp(-dt * 1.6);
      f.vx = Math.max(-700, Math.min(700, f.vx * slow)); f.vy = Math.max(-700, Math.min(700, f.vy * slow));
      const before = f.y;
      f.x += (drift * (f.v / 40) + f.vx + Math.cos(f.phase + t * 0.8) * f.sway * 0.8) * dt;
      f.y += (f.v + f.vy) * dt;
      const c = shelf ? column4(f.x) : -1;
      if (c >= 0 && c < heap.length) { // it comes down on the box
        const surface = shelf.y - heap[c];
        if (before <= surface && f.y >= surface) { for (let k = -3; k <= 3; k++) if (heap[c + k] !== undefined) heap[c + k] = Math.min(DEEP, heap[c + k] + f.r * [0.2, 0.15, 0.09, 0.04][Math.abs(k)]); flakes[i] = flake(false); continue; }
      }
      if (f.y > height + 10) flakes[i] = flake(false);
      else if (f.y < -60) f.y = -10;
      if (f.x < -12) f.x = width + 10; else if (f.x > width + 12) f.x = -10;
    }
    puffs = puffs.filter((p) => { p.age += dt; p.vy += 190 * dt; p.vx *= Math.exp(-dt * 1.5); p.x += p.vx * dt; p.y += p.vy * dt; return p.age < p.life; });
    for (let i = 1; i < heap.length; i++) { const d = heap[i] - heap[i - 1], m = d * (Math.abs(d) > 1.6 ? 0.18 : dt * 0.2); heap[i] -= m; heap[i - 1] += m; } // steep snow slides, the rest settles slowly
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const arrive = Math.min(1, t / 0.8);
    for (const f of flakes) {
      const read = column && f.x > column.left && f.x < column.right && f.y > column.top && f.y < column.bottom ? 0.3 : 1; // behind the words it is only just there
      ctx.globalAlpha = f.dim * arrive * read;
      if (f.big) {
        const a = f.phase + t * f.spin, c = Math.cos(a) * dpr, s = Math.sin(a) * dpr;
        ctx.setTransform(c, s, -s, c, f.x * dpr, f.y * dpr);
        ctx.drawImage(crystal, -f.r, -f.r, 2 * f.r, 2 * f.r);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      } else ctx.drawImage(dot, f.x - f.r * 1.3, f.y - f.r * 1.3, f.r * 2.6, f.r * 2.6);
    }
    for (const p of puffs) { ctx.globalAlpha = 0.8 * (1 - p.age / p.life); ctx.drawImage(dot, p.x - p.r * 1.3, p.y - p.r * 1.3, p.r * 2.6, p.r * 2.6); }
    if (shelf && heap.length) {
      ctx.globalAlpha = arrive;
      ctx.fillStyle = getSnow();
      ctx.beginPath();
      ctx.moveTo(shelf.x - 4, shelf.y + 1);
      const end = heap.length - 1, lies = (i) => { const k = 1 - Math.min(i, end - i) / 7; return k > 0 ? heap[i] * Math.sqrt(1 - k * k) : heap[i]; }; // round at both ends
      for (let i = 0; i < end; i++) { const x = shelf.x + i * STEP; ctx.quadraticCurveTo(x, shelf.y - lies(i), x + STEP / 2, shelf.y - (lies(i) + lies(i + 1)) / 2); }
      ctx.lineTo(shelf.x + heap.length * STEP + 4, shelf.y + 1);
      ctx.fill();
    }
  }
  let snowColour = '';
  const getSnow = () => (snowColour ||= getComputedStyle(box).outlineColor); // --xm-bank, as a plain colour (christmas.css)

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < (now < lively ? 15 : 30)) return;
    const dt = Math.min(0.06, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (stale) measure();
    step(dt); draw(); ground?.step(dt);
  }

  const listen = (target, type, fn, more) => target.addEventListener(type, fn, { signal: off.signal, passive: true, ...more });
  let px = 0, py = 0, pt = 0;
  listen(window, 'pointermove', (e) => {
    const x = e.clientX - left, y = e.clientY - top, dt = Math.max(8, e.timeStamp - pt) / 1000;
    if (dt < 0.1) { wind.vx += ((x - px) / dt - wind.vx) * 0.35; wind.vy += ((y - py) / dt - wind.vy) * 0.35; const v = Math.hypot(wind.vx, wind.vy); if (v > 900) { wind.vx *= 900 / v; wind.vy *= 900 / v; } if (v > 60) { sweep(x, y, v); const dug = ground?.plough(e.clientX, e.clientY) ?? 0; if (dug > 12) puff(x, ground.top(e.clientX) - top, Math.min(6, Math.ceil(dug / 14)), 50 + Math.min(120, v / 8), 80); } }
    wind.x = px = x; wind.y = py = y; pt = e.timeStamp;
    lively = performance.now() + 900;
  });
  listen(document, 'pointerdown', (e) => { if (e.button === 0 && bare.includes(e.target)) { puff(e.clientX - left, Math.min(e.clientY, ground?.top(e.clientX) ?? Infinity) - top, 22, 150, 130); lively = performance.now() + 1300; } });
  const sizes = new ResizeObserver(() => { stale = true; });
  sizes.observe(host);
  if (ledge) sizes.observe(ledge);
  const look = setInterval(() => { stale = true; }, 250); // the box also moves without changing size: from the middle to the bottom with the first message

  const go = (on) => { cancelAnimationFrame(raf); raf = 0; last = 0; if (on) raf = requestAnimationFrame(frame); };
  go(true);
  return {
    box,
    still(on) { box.toggleAttribute('data-still', on); go(!on); },
    shake() { if (!shelf) return; for (let i = 0; i < heap.length; i += 6) if (heap[i] > 1.5) puff(shelf.x + i * STEP, shelf.y - heap[i], 1, 150, 40); heap = heap.map((h) => h * 0.45); lively = performance.now() + 1300; },
    end() { go(false); clearInterval(look); sizes.disconnect(); off.abort(); box.remove(); },
  };
}
