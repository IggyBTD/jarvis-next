// The node mesh itself: the simulation and the drawing, with nothing of the page in it (no DOM, no tokens), so it runs in the page
// (node-mesh.js: the big logo and the still ones) and in a worker (mesh-worker.js: the loading icon) alike. What it is: see node-mesh.js.
import { MESH_N, MESH_LINK, meshPoints } from './mesh-geometry.js';

const N = MESH_N;
const LINK = MESH_LINK;
const SPIN = 0.4;            // rad/s at rest (the old value)
const SPHERE = 0.26;         // sphere radius as a share of the icon's width (a little smaller than before)
const RIPPLE_LIFE = 1.2;     // s
const RIPPLE_SPEED = 2.4;    // sphere radii per second
const HALO = 2.4;            // a node's soft edge ends at this many times the radius of its core
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The nodes (mesh-geometry.js) with a fixed drift each, so the picture is the same on every start (the old HUD used Math.random).
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const nodes = meshPoints().map((p, i) => ({ ...p, kick: 0, kickV: 0, rip: 0, ripV: 0, phase: i * 2.399963, pulseSpeed: 0.45 + (i % 5) * 0.08,
  dAmp: 0.07 + rnd() * 0.07, f1: 0.25 + rnd() * 0.3, f2: 0.6 + rnd() * 0.45, p1: rnd() * 6.2832, p2: rnd() * 6.2832, wAmp: 0.03 + rnd() * 0.04, f3: 0.2 + rnd() * 0.25, p3: rnd() * 6.2832 }));

// ---- the simulation ---------------------------------------------------------------------------------------------------------------
const queue = [];            // letters waiting to be felt (char codes)
let head = 0;
let energy = 0;              // leaky sum of the letters just written
let level = 0, levelV = 0;   // how open the sphere is, 0..1
let spin = 0, spinV = SPIN, letters = 0;
let hold = null;             // the angle asked for with holdTurn, for one step
let pitch = 0, pitchV = 0;   // drag tilt: springs back to level
let dragging = false;
let lastPts = [];            // the nodes as drawn last frame (in sphere radii), for the click
const ripples = [];          // { x, y (sphere radii from the centre), t0 (s) }
const LEVEL_K = 80;          // ~0.15 s to settle
const HOLD_K = 6;            // ~1.5 s to come to rest where it is asked to
const KICK_K = 140;          // letters: critically damped
const ENERGY_TAU = 0.25;     // s: how long writing is remembered
const LETTER = 0.022;        // energy per letter, tuned to real streaming (a local model writes 100 to 250 letters/s)

export function feed(text, weight = 1) {
  if (queue.length - head > 400) head = queue.length - 400; // a pasted wall of text: only the newest is shown
  for (let i = 0; i < text.length; i++) queue.push(weight < 1 ? -text.charCodeAt(i) : text.charCodeAt(i)); // negative = quieter (reasoning)
}
export const forget = () => { queue.length = 0; head = 0; };
function drain(dt) {
  const waiting = queue.length - head;
  if (waiting <= 0) { if (head) { queue.length = 0; head = 0; } return; }
  const take = Math.min(waiting, Math.max(1, Math.round(Math.max(30, waiting / 0.12) * dt))); // at least 30 letters/s, the queue cleared in ~0.12 s
  for (let i = 0; i < take; i++) {
    const raw = queue[head++];
    const quiet = raw < 0;
    const code = Math.abs(raw);
    if (code === 32) { energy += LETTER * 0.3; continue; } // a space: barely a beat
    const gain = (code === 10 ? 4 : /[.,;:!?]/.test(String.fromCharCode(code)) ? 1.6 : 1) * (quiet ? 0.5 : 1);
    energy += LETTER * gain;
    nodes[(code * 31 + letters++ * 17) % N].kickV += 3.2 * gain;
  }
  if (energy > 1.6) energy = 1.6;
}

// The old HUD's click reaction. A press pushes the nodes near it outward; a front then runs out from the press and pushes each node it passes;
// the nodes spring (underdamped: they overshoot once or twice, then settle).
export function rippleAt(x, y) {
  ripples.push({ x, y, t0: performance.now() / 1000 });
  if (ripples.length > 5) ripples.shift();
  for (let i = 0; i < nodes.length && i < lastPts.length; i++) {
    const p = lastPts[i];
    nodes[i].ripV += 3.4 * Math.exp(-(((p.x - x) ** 2) + ((p.y - y) ** 2)) / 0.3) * (0.4 + 0.6 * p.f);
  }
}
function stepReaction(dt, t) {
  for (let i = ripples.length - 1; i >= 0; i--) if (t - ripples[i].t0 > RIPPLE_LIFE) ripples.splice(i, 1);
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], p = lastPts[i];
    if (p) for (const rp of ripples) {
      const age = t - rp.t0;
      const d = Math.hypot(p.x - rp.x, p.y - rp.y);
      const front = age * RIPPLE_SPEED;
      if (d <= front && d > front - RIPPLE_SPEED * dt) n.ripV += 1.8 * (1 - age / RIPPLE_LIFE) * (0.4 + 0.6 * p.f);
    }
    n.ripV += (-90 * n.rip - 6 * n.ripV) * dt;
    n.rip += n.ripV * dt;
  }
}

// Dragging (the old HUD): the sphere turns with the pointer, keeps its swing on release, and tips with the pointer's up and down, then levels.
export function dragStart() { dragging = true; spinV = 0; }
export function dragMove(dx, dy, dt, radius) {
  spin += dx / radius;
  spinV += (clamp(dx / radius / dt, -14, 14) - spinV) * 0.4;
  pitch = clamp(pitch - dy / radius, -1, 1);
  pitchV = clamp(-dy / radius / dt, -6, 6) * 0.5;
}
export function dragEnd(heldStill) { dragging = false; if (heldStill) { spinV = SPIN; pitchV = 0; } }
// The sphere eases to this angle and stays there, for as long as it is asked on every picture (jarvis-activity.js, while lines are attached to
// its nodes). Nobody asks: it turns as always, so no other page has to know of it.
export const holdTurn = (angle) => { hold = angle; };
export const turned = () => spin;
export const sphereRadius = (size, share = SPHERE) => size * share;

export function step(dt, t, voice = 0) { // voice: how loud JARVIS is speaking, 0..1; below 0 the person is, and the sphere leans in to listen
  drain(dt);
  energy *= Math.exp(-dt / ENERGY_TAU);
  const idle = 0.08 + 0.05 * Math.sin(t * 2.2); // something is working: a slow breath even before the first letter
  const target = voice < 0 ? voice : Math.min(1, Math.max(energy * 0.9 + idle, voice));
  levelV += (LEVEL_K * (target - level) - 2 * Math.sqrt(LEVEL_K) * levelV) * dt;
  level += levelV * dt;
  if (level < Math.min(0, voice)) level = Math.min(0, voice);
  if (!dragging) {
    if (hold === null) spinV += (SPIN * (1 + 0.25 * level) - spinV) * Math.min(1, dt * 1.4); // a fling decays smoothly to the resting turn
    else { const d = hold - spin; spinV += (HOLD_K * (d - 6.2832 * Math.round(d / 6.2832)) - 2 * Math.sqrt(HOLD_K) * spinV) * dt; } // critically damped, the short way round
    spin += spinV * dt;
    pitchV += (14 * (0 - pitch) - 2 * Math.sqrt(14) * pitchV) * dt; // critically damped back to level
    pitch += pitchV * dt;
  }
  hold = null;
  stepReaction(dt, t);
  const c = 2 * Math.sqrt(KICK_K);
  for (const n of nodes) { n.kickV += (-KICK_K * n.kick - c * n.kickV) * dt; n.kick += n.kickV * dt; }
}

// ---- colours: whoever draws hands them over (rgb arrays, read from the design tokens in node-mesh.js) ---------------------------------
export const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
let ink = [56, 189, 248], core = [150, 215, 250], bright = [150, 215, 250], kit = null;
export function setColours(c) { ({ ink, core, bright, kit } = c); }
export const isBusy = () => dragging || ripples.length > 0;
export const openness = () => level;
export const placeClicksOn = (pts) => { lastPts = pts; };

// ---- drawing ----------------------------------------------------------------------------------------------------------------------
export function project(t) {
  const cosS = Math.cos(spin), sinS = Math.sin(spin), cosT = Math.cos(pitch), sinT = Math.sin(pitch);
  lastPts = nodes.map((n) => {
    // two incommensurate sines push each node radially and one slow sine wobbles it sideways: no two nodes move alike, so the web breathes
    const d = Math.sin(t * n.f1 + n.p1) * 0.65 + Math.sin(t * n.f2 + n.p2) * 0.35;
    const r = (1 + n.dAmp * d * (1 + 0.25 * level)) * (1 + 0.3 * level + n.kick + n.rip);
    const w = n.wAmp * Math.sin(t * n.f3 + n.p3);
    const bx = n.x * r + n.tx * w, by = n.y * r, bz = n.z * r + n.tz * w;
    const x1 = bx * cosS + bz * sinS, z1 = -bx * sinS + bz * cosS;
    return { x: x1, y: by * cosT - z1 * sinT, f: (by * sinT + z1 * cosT + 1) / 2 }; // f: 0 far side, 1 near side
  });
  return lastPts;
}

const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0, a).toFixed(3)})`;

// ---- the nodes design's look: a ball-and-stick model kit --------------------------------------------------------------------------
// <html data-mesh="kit"> (index.html) draws the same simulation as flat atoms on fixed bonds: every node is a disc with a darker rim and
// a small highlight arc, bonds are round-capped rods to its three nearest neighbours on the sphere, depth only changes size and tone
// (in four steps, never a gradient), and nothing glows. Colours come from the --core-* tokens of src/nodes/tokens.css.
function nearestBonds(idx, k = 3) {
  const seen = new Set(), out = [];
  for (const i of idx) {
    idx.filter((j) => j !== i)
      .map((j) => [j, (nodes[i].x - nodes[j].x) ** 2 + (nodes[i].y - nodes[j].y) ** 2 + (nodes[i].z - nodes[j].z) ** 2])
      .sort((a, b) => a[1] - b[1]).slice(0, k)
      .forEach(([j]) => { const key = i < j ? `${i}-${j}` : `${j}-${i}`; if (!seen.has(key)) { seen.add(key); out.push([i, j]); } });
  }
  return out;
}
export const BONDS_ALL = nearestBonds(nodes.map((_, i) => i));
const BONDS_HALF = nearestBonds(nodes.map((_, i) => i).filter((i) => i % 2 === 0)); // a small icon draws every other atom
function drawKit(ctx, size, pts, t) {
  ctx.clearRect(0, 0, size, size);
  const c = size / 2, small = size < 40, scale = size * (small ? 0.36 : SPHERE * 1.25);
  const stride = small ? 2 : 1, bonds = small ? BONDS_HALF : BONDS_ALL;
  const px = pts.map((p) => ({ x: c + p.x * scale, y: c + p.y * scale, f: p.f }));
  const items = [];
  for (const [i, j] of bonds) items.push({ z: (px[i].f + px[j].f) / 2, a: px[i], b: px[j] });
  for (let i = 0; i < N; i += stride) items.push({ z: px[i].f, p: px[i], n: nodes[i] });
  items.sort((m, n) => m.z - n.z);
  const base = scale * (small ? 0.17 : 0.095);
  for (const it of items) {
    const step = Math.round(it.z * 4) / 4; // flat tone steps by depth
    if (it.a) {
      ctx.strokeStyle = rgba(mix(kit.ground, kit.rod, 0.35 + 0.65 * step), 1);
      ctx.lineWidth = Math.max(small ? 0.8 : 1, scale * (small ? 0.05 : 0.026) * (0.75 + 0.25 * it.z));
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(it.a.x, it.a.y); ctx.lineTo(it.b.x, it.b.y); ctx.stroke();
      continue;
    }
    const { p, n } = it;
    const r = Math.max(small ? 0.9 : 1.2, base * (0.7 + 0.3 * p.f) * (1 + 0.25 * level + Math.min(0.6, Math.abs(n.kick + n.rip) * 2)));
    const front = step >= 0.5;
    ctx.fillStyle = rgba(front ? mix(kit.back, kit.atom, 0.5 + (step - 0.5)) : mix(kit.ground, kit.back, 0.45 + step), 1);
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 6.2832); ctx.fill();
    ctx.lineWidth = Math.max(0.6, r * 0.22);
    ctx.strokeStyle = rgba(front ? kit.rim : kit.backRim, 1);
    ctx.stroke();
    if (front && r > 2.5) { // the highlight: a short arc on the upper left
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(0.75, r * 0.24);
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 0.55, Math.PI * 1.05, Math.PI * 1.55); ctx.stroke();
    }
  }
  // a click: thin rings in the rod colour, no bloom
  if (ripples.length && !small) {
    for (const rp of ripples) {
      const age = t - rp.t0, life = 1 - age / RIPPLE_LIFE, R = age * RIPPLE_SPEED * scale;
      if (R < 1 || life <= 0) continue;
      ctx.beginPath(); ctx.arc(c + rp.x * scale, c + rp.y * scale, R, 0, 6.2832);
      ctx.lineWidth = 1.5; ctx.strokeStyle = rgba(kit.rod, 0.7 * life * life); ctx.stroke();
    }
  }
}

// share: the sphere's radius as a share of the canvas; a smaller one leaves the ripples more room
export function draw(ctx, size, pts, t, share = SPHERE) {
  if (kit) { drawKit(ctx, size, pts, t); return; }
  ctx.clearRect(0, 0, size, size);
  const c = size / 2, scale = size * (size < 40 ? 0.36 : share); // a small icon gives the sphere more of its room, or the links turn to a blob
  const big = Math.max(1, scale / 170);     // the sphere of Jarvis Mode: dots, halos and lines grow with it, or it thins out on a large screen
  const m = clamp(scale / 60, 0.45, 1.2) * big * (scale > 80 ? 0.7 : 1); // the large sphere has fine dots
    // dots and glow: the old sizes at the old scale, kept readable when small
  const mw = clamp(scale / 90, 0.5, 1) * big;     // line widths
  const stride = size < 64 ? 2 : 1;         // tiny icons draw every other node: 48 nodes would be mush in 24 px
  const breath = (Math.sin(t * 0.5) + 1) / 2;

  // centre glow
  const glowR = scale * 1.1 * (1 + 0.25 * level);
  let g = ctx.createRadialGradient(c, c, 0, c, c, glowR);
  g.addColorStop(0, rgba(ink, (0.1 + breath * 0.05 + level * 0.1) * (size < 40 ? 0.5 : 1)));
  g.addColorStop(0.35, rgba(ink, 0.05));
  g.addColorStop(1, rgba(ink, 0));
  ctx.fillStyle = g;
  ctx.fillRect(c - glowR * 1.1, c - glowR * 1.1, glowR * 2.2, glowR * 2.2);

  // click bloom at the press point
  for (const rp of ripples) {
    const age = t - rp.t0;
    if (age > 0.4) continue;
    const fx = c + rp.x * scale, fy = c + rp.y * scale, fr = scale * 0.55;
    g = ctx.createRadialGradient(fx, fy, 0, fx, fy, fr);
    g.addColorStop(0, rgba(bright, 0.35 * (1 - age / 0.4)));
    g.addColorStop(1, rgba(ink, 0));
    ctx.fillStyle = g;
    ctx.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
  }

  // links: a wide faint pass and a thin bright pass (soft energy, no shadowBlur); links near the shockwave front light up. A small icon
  // has the thin pass only, stronger to make up for it: there is no room between its links for a soft one.
  const small = size < 40;
  const px = pts.map((p) => ({ x: c + p.x * scale, y: c + p.y * scale, f: p.f, ux: p.x, uy: p.y }));
  const thin = Math.max(0.7, mw);
  for (let i = 0; i < N; i += stride) {
    for (let j = i + stride; j < N; j += stride) {
      const d = Math.hypot(px[i].x - px[j].x, px[i].y - px[j].y) / scale;
      if (d >= LINK) continue;
      const k = 1 - d / LINK;
      const fade = k * k * (3 - 2 * k); // smoothstep falloff
      const depth = (px[i].f + px[j].f) / 2;
      let wave = 0;
      for (const rp of ripples) {
        const age = t - rp.t0;
        const dm = Math.hypot((px[i].ux + px[j].ux) / 2 - rp.x, (px[i].uy + px[j].uy) / 2 - rp.y);
        const e = (dm - age * RIPPLE_SPEED) / 0.3;
        wave += Math.exp(-e * e) * (1 - age / RIPPLE_LIFE);
      }
      const a = Math.min(1, fade * (0.15 + 0.85 * depth) * 0.5 * (1 + 0.5 * level + 2.2 * wave));
      ctx.beginPath(); ctx.moveTo(px[i].x, px[i].y); ctx.lineTo(px[j].x, px[j].y);
      if (!small) { ctx.lineWidth = thin * 2.4; ctx.strokeStyle = rgba(ink, a * 0.18); ctx.stroke(); }
      ctx.lineWidth = thin; ctx.strokeStyle = rgba(bright, small ? a * 1.8 : a); ctx.stroke();
    }
  }

  // nodes: a crisp core with a short soft edge around it, size and alpha by depth. The halo is in proportion to the core (HALO times its
  // radius), so a node stays a clean point at every size; a small icon has none: 24 dots in a 9 px sphere would run into one ball.
  for (let i = 0; i < N; i += stride) {
    const p = px[i], n = nodes[i];
    const beat = (Math.sin(t * n.pulseSpeed + n.phase) + 1) / 2;
    const r = (2 + 1.4 * p.f) * m * (0.85 + 0.3 * beat) * (1 + 0.4 * level + Math.min(1, Math.abs(n.kick + n.rip) * 3));
    const dot = Math.max(r * (small ? 0.65 : 0.75), small ? 0.9 : 1);
    if (!small) {
      const haloR = dot * HALO;
      g = ctx.createRadialGradient(p.x, p.y, dot, p.x, p.y, haloR);
      g.addColorStop(0, rgba(ink, 0.16 + 0.3 * p.f));
      g.addColorStop(1, rgba(ink, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p.x, p.y, haloR, 0, 6.2832); ctx.fill();
    }
    ctx.fillStyle = rgba(core, 0.4 + 0.6 * p.f);
    ctx.beginPath(); ctx.arc(p.x, p.y, dot, 0, 6.2832); ctx.fill();
  }

  // shockwave rings
  if (ripples.length) {
    for (const rp of ripples) {
      const age = t - rp.t0, life = 1 - age / RIPPLE_LIFE, R = age * RIPPLE_SPEED * scale;
      if (R < 1) continue;
      ctx.beginPath(); ctx.arc(c + rp.x * scale, c + rp.y * scale, R, 0, 6.2832);
      ctx.lineWidth = 5 * mw; ctx.strokeStyle = rgba(ink, 0.12 * life); ctx.stroke();
      ctx.lineWidth = Math.max(0.8, 1.5 * mw); ctx.strokeStyle = rgba(bright, 0.85 * life * life); ctx.stroke();
    }
    // whatever a press set off fades out before the canvas ends: no edge of it may ever be seen
    g = ctx.createRadialGradient(c, c, Math.min(scale * 1.4, c * 0.75), c, c, c);
    g.addColorStop(0, rgba(ink, 1)); g.addColorStop(0.5, rgba(ink, 0.35)); g.addColorStop(1, rgba(ink, 0));
    ctx.globalCompositeOperation = 'destination-in';
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }
}
