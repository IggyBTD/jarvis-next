// What JARVIS is doing, drawn around the sphere of Jarvis Mode (styles: src/ui/jarvis-activity.css). The sphere is his mind, and one rule
// reads everywhere: light that runs OUT is him asking or saying, light that runs IN is him hearing or being answered.
//   a satellite   a thing he uses (Gmail, a website, the PC) under its own logo, one for each, with a line to a node of the sphere that is
//                 its port for as long as it is there: chosen once, ringed, and the sphere eases its turn so that the port keeps facing it
//     running     light gathers through the nodes behind the port and runs out along the line; the answer runs in and spreads from node to node
//     waiting     a dashed line and a question mark: it needs the person's yes, nothing crosses
//     ok          a quiet line and a tick: a trace of this turn          failed   a broken line and a cross
//   listening     the voice runs up both sides of the ring from the microphone, the sphere leans in      hearing   waves run inwards
//   thinking      light hops from node to node, a single one while the model is only waited for      a message   spreads up from the microphone
//   writing, speaking   waves run outwards with the words and the voice
//   the status    one muted line under the ring that says the step of this moment, for as long as he works (#jm-status)
//   a task list   the outside of the ring in as many parts as there are steps
// Everything comes from messages that say it is happening (the server's, or chat-ui.js without it). It is drawn in the sphere's own loop
// (drawOver in node-mesh.js) and stops with it; with reduced motion the same signs stand still.
import { onLink, getConvId, state } from './server-link.js';
import { onEvent } from './llm-client.js';
import { drawOver, holdTurn, turned, ROLL } from './node-mesh.js';
import { BONDS_ALL } from './mesh-core.js';
import { meshPoints } from './mesh-geometry.js';
import { setListening, speechLevel } from './mesh-state.js';
import { hydrateIcons, setIcon } from '../icons/index.js';
import { SERVICES, siteLogo, hostOf, logoUrl, isMono, logoSize } from './brands.js';
import { siteIcon, onSiteIcon, modelSite } from './site-icons.js';
import { describeCall, clipText, phaseText } from '../../shared/steps.js';
import { parseTasks, longJob } from '../../shared/tasks.js';

const MOST = 8;          // satellites at once; an older one that is done makes room
const SHOWN_MS = 700;    // a call that takes 20 ms is still seen as one
const HOLD_MS = 3000;    // after the last word the trace stays this long
const GROW = 0.24, HOP = 0.17, WAVE = 0.9; // seconds
const REACH = 3, GATHER = 0.13, WIRE = 0.42, SPREAD = 0.1; // a pulse: nodes it comes through and seconds for each, then for the line; and an answer, from one node to the next
const SWAY = 0.22;       // while lines are attached the sphere swings this far to both sides (rad), slowly, instead of going round
const calm = matchMedia('(prefers-reduced-motion: reduce)');

// name of the tool -> what on this computer it reaches: [test, icon, the word under it]. The first that fits; whatever is left is the
// computer itself. A service on the web shows its logo instead, and a website its own icon.
const KINDS = [
  [/^(set_tasks|list_action_categories)$/, null],
  [/^mail_/, 'mail', 'Mail'], // which of the mail accounts was not said
  [/^calendar_/, 'calendar', 'Calendar'],
  [/^(remember|recall|forget|list_memories)$/, 'spark', 'Memory'],
  [/^(computer_|run_shown$)/, 'computer', 'Your screen'],
  [/^(set_timer|set_reminder|cancel_reminder|list_schedules)$/, 'clock', 'Timer'],
  [/volume|mute|audio|^media_/, 'sound', 'Sound'],
  [/^agent_task$/, 'code', 'Coding agent'],
  [/^(git|docker|run|project)_|terminal|dev_server/, 'terminal', 'Commands'],
  [/drive|file|folder|_dir$|duplicates|downloads|spotlight/, 'folder', 'Files'],
  [/_apps?$|window|workspace|editor/, 'apps', 'Apps'],
];
const PART = { gmail: 'mail', onedrive: 'drive' };
// { label, and icon (a line icon), logo (a bundled one) or host (the site's own icon, once it is known) }; null: nothing to show
export function kindOf(name, { args, machine = 'This PC', site = '' } = {}) {
  const [, company, part] = /^(?:(google|microsoft|apple)_)?(gmail|mail|calendar|drive|onedrive)_/.exec(name) ?? [];
  const [label, logo] = SERVICES[company ?? args?.service]?.[PART[part] ?? part] ?? (/^github_/.test(name) ? ['GitHub', 'github'] : /^notion_/.test(name) ? ['Notion', 'notion'] : []);
  if (logo) return { label, logo };
  if (/^(web|browser)_|^open_url$/.test(name)) {
    const host = name === 'web_search' ? 'duckduckgo.com' : args?.url ? hostOf(args.url) : name.startsWith('browser_') && site; // the search is DuckDuckGo's (web.rs)
    if (!host) return { icon: 'globe', label: 'Web' };
    return { label: host.length > 40 ? `…${host.slice(-39)}` : host, ...(siteLogo(host) ? { logo: siteLogo(host) } : { host, icon: 'globe' }) }; // the end of a long name says whose it is
  }
  const [, icon, word] = KINDS.find(([re]) => re.test(name)) ?? [0, 'computer', machine];
  return icon && { icon, label: word };
}
// Where n satellites sit: the right and the left side in turn, each side spread around a point a little above the middle, so nothing comes
// near the caption under the sphere. Radians from the top, clockwise.
export function anglesFor(n) {
  return Array.from({ length: n }, (_, i) => {
    const left = i % 2, row = i >> 1, rows = (n + 1 - left) >> 1;
    return (left ? -1 : 1) * (80 + (row - (rows - 1) / 2) * (rows < 3 ? 36 : 28)) * Math.PI / 180;
  });
}

const near = Array.from({ length: 48 }, () => []); // node -> the nodes it is linked to
for (const [i, j] of BONDS_ALL) { near[i].push(j); near[j].push(i); }
const unit = meshPoints(), dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
// The step in plain words for the line under the ring: as the steps row in the chat says it, without what was asked for (that is beside the logo).
const plain = (text) => text.replace(/(:| for| matching) ".*$/, '').replace(/ \(.*$/, '').replace(/\.\.\.$/, '');
const WAITING = plain(phaseText('processing'));
// How squarely node i faces a satellite at this angle (from the top, clockwise) once the sphere is turned by `spin`: 1 is its own side, a little to the front.
export function facing(i, angle, spin) {
  const lean = 0.3, c = Math.cos(ROLL), s = Math.sin(ROLL), sx = Math.sin(angle) * Math.cos(lean), sy = -Math.cos(angle) * Math.cos(lean);
  const d = { x: sx * c + sy * s, y: sy * c - sx * s, z: Math.sin(lean) }, n = unit[i]; // the satellite as seen from the sphere before its roll
  return dot3(d, { x: n.x * Math.cos(spin) + n.z * Math.sin(spin), y: n.y, z: n.z * Math.cos(spin) - n.x * Math.sin(spin) });
}
const any = (list) => list[Math.floor(Math.random() * list.length)];
const out = (k) => 1 - (1 - k) ** 3; // ease-out
const rgba = ([r, g, b], a) => `rgba(${r},${g},${b},${Math.min(1, Math.max(0, a)).toFixed(3)})`;

export function mountActivity(page, { onChange = () => {} } = {}) {
  const sphere = page.querySelector('.jm-sphere'), ring = page.querySelector('.jm-ring'), ticks = [...ring.querySelectorAll('line')], live = page.querySelector('#jm-live');
  const box = Object.assign(document.createElement('div'), { id: 'jm-act' });
  box.setAttribute('role', 'list');
  box.setAttribute('aria-label', 'What JARVIS is using');
  const job = Object.assign(document.createElement('p'), { id: 'jm-job', hidden: true, innerHTML: '<b></b><span dir="auto"></span>' });
  const bar = Object.assign(document.createElement('p'), { id: 'jm-status', innerHTML: '<span></span>' }), said = bar.firstElementChild;
  bar.setAttribute('aria-hidden', 'true'); // a screen reader hears it from #jm-live
  ring.after(box, job, bar);

  let sats = [], tasks = [], kept = null, acts = 0, mood = 'idle', over = true, conv = '', timer = 0, toldAt = -1e9;
  let ringR = 0, orbit = 0, disc = 40, calls = 0; // px, from the size of the page

  // ---- satellites ----------------------------------------------------------------------------------------------------------------------
  function layout() {
    const size = sphere.offsetWidth;
    if (!size) return;
    ringR = size * ring.getBoundingClientRect().width / sphere.getBoundingClientRect().width / 2;
    disc = Math.round(Math.min(80, Math.max(36, size * 0.05)));
    orbit = ringR + disc / 2 + Math.max(16, size * 0.03);
    box.style.setProperty('--disc', `${disc}px`);
    box.style.setProperty('--orbit', `${Math.round(orbit)}px`);
    job.style.setProperty('--ring', `${Math.round(ringR)}px`);
    const here = sats.filter((s) => !s.leaving), angles = anglesFor(here.length);
    here.forEach((s, i) => { s.to = angles[i]; if (s.angle === null || calm.matches) s.angle = s.to; s.placed = false; place(s); });
  }
  function place(s) {
    s.x = Math.sin(s.angle) * orbit; s.y = -Math.cos(s.angle) * orbit;
    s.el.style.translate = `${s.x.toFixed(1)}px ${s.y.toFixed(1)}px`;
    s.el.toggleAttribute('data-left', s.x < 0);
    s.placed = Math.abs(s.angle - s.to) < 0.002;
  }
  const NOTE = { waiting: 'Waiting for your yes', failed: 'Did not work', denied: 'Not allowed', stopped: 'Stopped' };
  const MARK = { waiting: '?', ok: 'check', failed: 'close', denied: 'close', stopped: 'close' };
  // ---- the sign on the disc: a line icon, a bundled logo, or the globe until the site's own icon is here
  function sign(s) {
    const el = s.el.querySelector('.jm-sat-sign');
    el.replaceChildren();
    if (s.logo) el.style.setProperty('--size', logoSize(s.logo));
    if (!s.logo) { el.innerHTML = `<span class="icon" data-icon="${s.icon}"></span>`; hydrateIcons(el); }
    if (s.host) picture(s, siteIcon(s.host));
    else if (s.logo && isMono(s.logo)) { const i = document.createElement('i'); i.style.setProperty('--logo', `url("${logoUrl(s.logo)}")`); el.append(i); }
    else if (s.logo) el.append(Object.assign(document.createElement('img'), { src: logoUrl(s.logo), alt: '', draggable: false }));
  }
  function picture(s, src) { // a site's icon is the site's data: it goes into an img and nowhere else. One that cannot be drawn leaves the globe
    const el = s.el.querySelector('.jm-sat-sign');
    if (!src?.startsWith('data:image/') || el.querySelector('img')) return;
    const img = Object.assign(document.createElement('img'), { alt: '', draggable: false });
    img.addEventListener('load', () => { s.el.dataset.site = ''; });
    img.addEventListener('error', () => img.remove());
    img.src = src;
    el.append(img);
  }
  onSiteIcon((host) => {
    const moved = went && host === modelSite() && host !== before && host !== went && sats.find((s) => s.label === went && s.count === 1 && !s.leaving);
    if (moved && !sats.some((s) => s.label === host)) { // the address he opened sent him on: it is one site, not two
      const { label, logo, icon } = kindOf('browser_read', { site: host });
      Object.assign(moved, { label, logo, icon, host: logo ? undefined : host });
      went = host;
      delete moved.el.dataset.site;
      sign(moved); show(moved, moved.state, moved.state === 'running' ? moved.doing : undefined);
    }
    for (const s of sats) if (s.host === host) picture(s, siteIcon(host));
  });
  // The site a click or a read is on: where he last went in this turn, or where his browser says it has got to since.
  let went = '', before = null;
  const site = () => { const now = modelSite(); return now && (now !== before || !went) ? now : went; };

  function show(s, now, note = NOTE[now] ?? '') {
    s.state = now;
    s.el.dataset.state = now === 'denied' || now === 'stopped' ? 'failed' : now;
    s.el.querySelector('b').textContent = s.label;
    s.el.querySelector('i').textContent = s.count > 1 ? `×${s.count}` : '';
    if (note || now !== 'ok') s.el.querySelector('.jm-sat-note').textContent = note; // done: the line fades with its words in it
    s.el.setAttribute('aria-label', `${s.label}${s.count > 1 ? `, ${s.count} times` : ''}: ${note || 'done'}`);
    const mark = s.el.querySelector('.jm-sat-mark');
    if (MARK[now] === '?') { mark.className = 'jm-sat-mark'; delete mark.dataset.icon; mark.textContent = '?'; }
    else if (MARK[now]) setIcon(mark, MARK[now]);
    still(); status(); onChange();
  }
  function drop(s) {
    if (s.leaving) return;
    s.leaving = true;
    clearTimeout(s.settle);
    s.el.dataset.leaving = '';
    setTimeout(() => { s.el.remove(); sats = sats.filter((x) => x !== s); still(); }, 260);
  }
  function clear() {
    clearTimeout(timer);
    sats.forEach(drop);
    tasks = []; kept = null; acts = 0;
    job.hidden = true;
    still();
  }
  function call({ name, args, target }) {
    fresh();
    if (name === 'set_tasks') kept = args; else acts += 1;
    if (kept) steps(kept);
    if (name === 'set_tasks') return;
    const kind = kindOf(name, { args, site: site(), machine: state.machines[target ?? state.target]?.label });
    if (!kind) return;
    if (/^browser_/.test(name) && args?.url) { went = hostOf(args.url); before = modelSite(); }
    let s = sats.find((x) => x.label === kind.label && !x.leaving);
    if (!s) {
      const here = sats.filter((x) => !x.leaving), gone = here.length < MOST ? null : here.find((x) => !x.open.length) ?? here[0];
      if (gone) drop(gone);
      const el = Object.assign(document.createElement('div'), { className: 'jm-sat', innerHTML: `<span class="jm-sat-disc"><span class="jm-sat-sign"></span><span class="jm-sat-mark"></span></span><span class="jm-sat-text"><span class="jm-sat-name"><b></b><i></i></span><span class="jm-sat-note"></span></span>` });
      el.setAttribute('role', 'listitem');
      box.append(el);
      s = { ...kind, el, count: 0, open: [], angle: null, to: 0, x: 0, y: 0, grow: 0, glow: 0, port: -1, pulses: [], tick: -1, next: 0, settle: 0 };
      sign(s);
      sats.splice(gone ? sats.indexOf(gone) : sats.length, 0, s); // in the place of the one that left, so the others stay where they are
      layout();
    }
    clearTimeout(s.settle);
    s.count += 1;
    s.open.push({ name, n: calls += 1 });
    s.at = performance.now();
    s.next = 0.05; // by the time it has come through the nodes, the line is there
    const { doing } = describeCall(name, args);
    s.doing = doing.replace(`Searching ${s.label} `, 'Searching '); // the name stands above it
    s.short = plain(doing);
    show(s, 'running', s.doing);
    tell(!(s.logo || s.host) || doing.includes(s.label) ? doing : `${s.label}: ${doing}`, s.count === 1);
  }
  // Results carry no number; calls of one name end in the order they began, also when they went to different sites.
  function oldest(name) {
    const [first] = sats.filter((s) => !s.leaving).flatMap((s) => s.open.filter((c) => !name || c.name === name).map((c) => ({ s, c }))).sort((a, b) => a.c.n - b.c.n);
    return first ?? {};
  }
  function result({ name, ok, denied, queued }) {
    if (!ok && name === 'browser_navigate') went = ''; // he is still where he was
    const { s, c } = oldest(name);
    if (!s) return;
    s.open.splice(s.open.indexOf(c), 1);
    const end = ok ? 'ok' : queued ? 'waiting' : denied ? 'denied' : 'failed';
    if (s.open.length) { answer(s, end); return; }
    clearTimeout(s.settle);
    s.settle = setTimeout(() => { answer(s, end); show(s, end); if (end === 'failed') tell(`${s.label}: did not work`, true); }, Math.max(0, SHOWN_MS - (performance.now() - s.at)));
  }
  const answer = (s, end) => { if (end === 'ok' && !calm.matches) s.pulses.push(...[0, 0.13, 0.26].map((wait, i) => ({ age: -wait, dir: -1, first: !i }))); };
  function gate(name) { // the approval itself is the dialog; here the line waits with it
    const { s } = oldest(name);
    if (s) show(s, 'waiting');
  }
  function tell(text, always = false) { // for screen readers: not every one of ten quick steps
    if (document.body.dataset.page !== 'jarvis' || !always && performance.now() - toldAt < 2500) return;
    toldAt = performance.now();
    live.textContent = text;
  }

  // ---- the line under the ring: what he is doing now, from the last message that said so. It is empty while he speaks, listens or rests --------
  let doing = WAITING, line = '', later = 0, telling = 0;
  const step = (text) => { doing = plain(text); status(); };
  function status() {
    const open = sats.filter((s) => !s.leaving && s.open.length), run = sats.filter((s) => !s.leaving && s.state === 'running').sort((a, b) => b.at - a.at)[0];
    const now = ['idle', 'listening', 'speaking'].includes(mood) ? '' : mood === 'hearing' ? 'Working out what you said' : open.some((s) => s.state === 'waiting') ? NOTE.waiting : run?.short ?? doing;
    if (now === line) return;
    const quick = !line || !now || run;
    line = now;
    clearTimeout(later); clearTimeout(telling);
    if (quick) write(); else later = setTimeout(write, 150); // a step of a moment does not flash by
    if (now && !run) telling = setTimeout(() => tell(now, true), 1000); // a tool was told when it began
  }
  function write() {
    page.toggleAttribute('data-working', !!line);
    if (!line || said.textContent === line) return; // it leaves with its words in it
    said.textContent = line;
    if (!calm.matches) said.animate({ opacity: [0, 1] }, { duration: 150, easing: 'ease-out' });
  }

  // ---- the task list ---------------------------------------------------------------------------------------------------------------------
  function steps(args) {
    const list = parseTasks(args?.tasks).tasks;
    if (!list?.length || (job.hidden && !longJob(list, acts))) return;
    if (!job.hidden && JSON.stringify(list) === JSON.stringify(tasks)) return;
    const at = list.findIndex((t) => t.status === 'doing'), count = (l) => l.filter((t) => t.status === 'done').length, done = count(list);
    if (done > count(tasks)) spread(nearest(0, -1), 0.7);
    tasks = list;
    job.hidden = false;
    job.firstElementChild.textContent = done === list.length ? 'All steps done' : `Step ${at < 0 ? Math.min(done + 1, list.length) : at + 1} of ${list.length}`;
    job.lastElementChild.textContent = clipText(list[at]?.text ?? '', 80);
    tell(job.textContent);
    still();
  }

  // ---- the turn: a trace of it stays until he has spoken, or until the next one begins ------------------------------------------------------
  function fresh() {
    if (over || conv !== getConvId()) { clear(); went = ''; }
    if (over) doing = WAITING;
    over = false; conv = getConvId(); trace = HOLD_MS;
  }
  let trace = HOLD_MS;
  function done(stopped) {
    for (const s of sats) if (s.open.length && !s.leaving) { s.open = []; clearTimeout(s.settle); show(s, 'stopped'); }
    over = true;
    trace = stopped ? 900 : HOLD_MS;
    settle();
  }
  function settle() { clearTimeout(timer); if (over && mood === 'idle' && (sats.length || tasks.length)) timer = setTimeout(clear, trace); }
  const hear = (e) => {
    if (e.type === 'chat.phase') step(phaseText(e.phase, e));
    else if (e.type === 'chat.reasoning') { if (e.text) step('Thinking'); }
    else if (e.type === 'chat.delta') { if (e.text) step('Writing the answer'); }
    else if (e.type === 'tool.call') call(e);
    else if (e.type === 'tool.result') result(e);
    else if (e.type === 'gate.request') gate(e.request.action);
    else if (e.type === 'gate.resolved') sats.filter((s) => s.state === 'waiting' && s.open.length).forEach((s) => show(s, 'running', s.doing));
    else if (e.type === 'chat.done') { step('About to speak'); done(false); } // seen only when his voice is still on its way
    else if (e.type === 'chat.error') done(e.reason === 'aborted');
    else if (e.type === 'voice.turn') fresh();
    else if (e.type === 'target') went = ''; // another computer, another browser
    else if (e.type === 'conversation' || (e.type === 'status' && state.status !== 'online' && !over)) { over = true; clear(); }
    if (e.type === 'tool.result') step(WAITING);
    else if (e.type === 'status') step(state.status === 'online' ? WAITING : 'Reconnecting to the server');
  };
  onLink(hear);
  onEvent((e) => { if (e.type === 'phase') step(e.phase === 'loading' ? phaseText('loading', e) : e.phase === 'unloading' ? 'Making room for the model' : WAITING); }); // without the server
  document.addEventListener('jarvis:thinking', () => step('Thinking'));
  document.addEventListener('jarvis:tool', (e) => hear(e.detail));
  document.addEventListener('jarvis:approval', () => { const { s } = oldest(); if (s) show(s, 'waiting'); }); // without the server
  document.addEventListener('jarvis:line', ({ detail: { role, done: ended } }) => {
    if (role === 'user') { over = true; fresh(); status(); spread(nearest(0, 1), 0.9); } // it comes up from the microphone and goes round
    else if (role === 'assistant' && !ended) { step('Writing the answer'); if (mood === 'writing') wave(1, 0.7, 0.45); }
  });

  // ---- the drawing: what the sphere itself does -----------------------------------------------------------------------------------------------
  const lit = new Float32Array(48);      // how bright each node is from something that reached it
  const has = { listening: 0, thinking: 0 }; // how much of each is on screen, 0..1
  const voice = new Float32Array(31);    // the last 1.4 s of the voice, newest first
  const thoughts = [];                   // { path: nodes, k: 0..1 along the newest link }
  const waves = [];                      // { age, dir, gain }
  const floods = [];                     // { tree: [from, to, how many links from the start], age, gain }
  let last = [];                         // the nodes as drawn last
  let sampled = 0, loud = 0, waveAt = 0, clock = 0;
  function wave(dir, gain, gap = 0.28) { if (clock - waveAt < gap || calm.matches) return; waveAt = clock; waves.push({ age: 0, dir, gain }); }
  const nearest = (x, y) => last.reduce((best, p, i) => (p.x * x + p.y * y + p.f * 0.3 > last[best].x * x + last[best].y * y + last[best].f * 0.3 ? i : best), 0); // the node furthest that way, rather a near one
  function spread(from, gain) { // over the links to every node, each reached once
    if (calm.matches || !last.length || floods.length > 2 || document.body.dataset.page !== 'jarvis') return;
    const tree = [], depth = new Map([[from, 0]]);
    for (const at of depth.keys()) for (const n of near[at]) if (!depth.has(n)) { depth.set(n, depth.get(at) + 1); tree.push([at, n, depth.get(at)]); }
    lit[from] = 1;
    floods.push({ tree, age: 0, gain });
  }
  // the nodes a pulse comes through on its way to the port, from the far side of it
  function through(port) {
    const path = [port];
    while (path.length <= REACH) { const on = near[path[0]].filter((n) => !path.includes(n)).map((n) => [dot3(unit[n], unit[port]) + Math.random() * 0.4, n]).sort((a, b) => a[0] - b[0])[0]; if (!on) break; path.unshift(on[1]); }
    return path;
  }
  // The port of a satellite, chosen once. The first one also says where the sphere comes to rest: a little further round, with its port facing it.
  let rest = null, since = 0;
  function attach(s) {
    const taken = sats.map((x) => x.port), from = turned();
    let top = -2;
    for (let i = 0; i < 48; i++) {
      if (taken.includes(i)) continue;
      for (const angle of calm.matches ? [from] : rest === null ? [0.2, 0.35, 0.5, 0.65, 0.8].map((a) => from + a) : [rest]) {
        const fit = facing(i, s.to, angle);
        if (fit > top) { top = fit; s.port = i; s.at0 = angle; }
      }
    }
    if (rest === null && !calm.matches) { rest = s.at0; since = clock; }
    s.el.dataset.port = s.port;
  }

  function move(dt) {
    clock += dt;
    const fade = Math.exp(-dt * 3.2), ease = 1 - Math.exp(-dt * 8), level = Math.min(1, speechLevel());
    for (let i = 0; i < 48; i++) lit[i] *= fade;
    has.listening += ((mood === 'listening') - has.listening) * ease;
    const busy = sats.some((s) => s.open.length && !s.leaving);
    has.thinking += ((mood === 'thinking' && !busy) - has.thinking) * ease;

    sampled += dt;
    if (sampled > 0.045) { sampled = 0; voice.copyWithin(1, 0); voice[0] = mood === 'listening' ? level : 0; }
    if (['listening', 'speaking'].includes(mood) && level > 0.08 && level > loud * 1.12) wave(mood === 'listening' ? -1 : 1, 0.4 + 0.6 * level); // each time the voice rises
    if (mood === 'hearing') wave(-1, 0.7, 0.45);
    loud += (level - loud) * Math.min(1, dt * 4);
    for (const w of waves) w.age += dt;
    while (waves[0]?.age > WAVE) waves.shift();

    const lively = doing === 'Thinking';
    if (mood === 'thinking' && !busy && thoughts.length < (lively ? 3 : 1) && Math.random() < dt * (lively ? 5 : 2)) { const a = Math.floor(Math.random() * 48); thoughts.push({ path: [any(near[a]), a], k: 0, left: 7 + Math.floor(Math.random() * 6) }); }
    for (const th of thoughts) {
      th.k += dt / HOP;
      if (th.k < 1) continue;
      const at = th.path[0], onward = near[at].filter((n) => !th.path.includes(n));
      lit[at] = 1;
      if (mood !== 'thinking' || busy || !onward.length || (th.left -= 1) < 0) { th.over = true; continue; }
      th.k = 0;
      th.path.unshift(any(onward));
      if (th.path.length > 6) th.path.pop();
    }
    for (let i = thoughts.length - 1; i >= 0; i--) if (thoughts[i].over) thoughts.splice(i, 1);

    for (const f of floods) {
      f.age += dt;
      for (const [, to, n] of f.tree) if (f.age >= n * SPREAD && f.age - dt < n * SPREAD) lit[to] = Math.max(lit[to], f.gain * 0.88 ** n);
    }
    while (floods[0]?.age > (floods[0]?.tree.at(-1)[2] + 1) * SPREAD) floods.shift();

    if (!sats.length) rest = null;
    else if (rest !== null) holdTurn(rest + SWAY * Math.sin((clock - since) * 0.55));

    for (const s of sats) {
      s.grow = Math.min(1, Math.max(0, s.grow + (s.leaving ? -dt : dt) / GROW));
      s.glow += ((s.state === 'running') - s.glow) * ease;
      if (!s.placed) { s.angle += (s.to - s.angle) * Math.min(1, dt * 14); place(s); }
      if (s.state === 'running' && s.open.length && (s.next -= dt) <= 0 && s.port >= 0) { s.pulses.push({ age: 0, dir: 1, path: through(s.port) }); s.next = 0.85; }
      for (const p of s.pulses) {
        p.age += dt;
        if (p.dir > 0) { const n = Math.floor(p.age / GATHER); if (n < p.path.length) lit[p.path[n]] = Math.max(lit[p.path[n]], 0.8); }
        else if (p.age >= WIRE) { lit[s.port] = 1; if (p.first) spread(s.port, 1); } // the answer has reached him
      }
      s.pulses = s.pulses.filter((p) => p.age < WIRE + (p.dir > 0 ? (p.path.length - 1) * GATHER : 0));
    }
  }

  let quiet = '';
  function draw(ctx, { size, R, pts, dt, colours }) {
    if (!colours || !ringR) return;
    last = pts;
    for (const s of sats) if (s.port < 0) attach(s);
    if (dt) move(dt);
    const { ink, bright } = colours, c = size / 2, u = Math.max(1, R / 150), held = !dt;
    const px = pts.map((p) => [c + p.x * R, c + p.y * R]);
    const stroke = (width, colour, a) => { ctx.lineWidth = width * u; ctx.strokeStyle = rgba(colour, a); ctx.stroke(); };
    const link = (a, b, alpha) => { ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); stroke(4, ink, alpha * 0.18); stroke(1.6, bright, alpha); };
    const dot = (x, y, r, a) => { // as the sphere's own nodes: a crisp core with a short soft edge
      const core = r * u, halo = core * 2.4, g = ctx.createRadialGradient(x, y, core, x, y, halo);
      g.addColorStop(0, rgba(ink, a * 0.45)); g.addColorStop(1, rgba(ink, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, halo, 0, 6.2832); ctx.fill();
      ctx.fillStyle = rgba(bright, a); ctx.beginPath(); ctx.arc(x, y, core, 0, 6.2832); ctx.fill(); };
    ctx.save();
    ctx.lineCap = 'round';

    // waves through the links, thoughts along them, and what the lit nodes hand on. Held still: one wave half way, one thought
    const now = held ? ({ listening: [{ age: 0.35, dir: -1, gain: 1 }], hearing: [{ age: 0.35, dir: -1, gain: 1 }], speaking: [{ age: 0.35, dir: 1, gain: 1 }], writing: [{ age: 0.35, dir: 1, gain: 1 }] }[mood] ?? []) : waves;
    const front = (x, y) => {
      let a = 0;
      for (const w of now) { const k = w.age / WAVE, r = w.dir > 0 ? 1.4 * out(k) : 1.3 * (1 - k), e = (Math.hypot(x - c, y - c) / R - r) / 0.17; a += Math.exp(-e * e) * w.gain * Math.min(1, 6 * k, 3 * (1 - k)); }
      return a;
    };
    for (const [i, j] of BONDS_ALL) {
      const a = (now.length ? front((px[i][0] + px[j][0]) / 2, (px[i][1] + px[j][1]) / 2) * 0.85 : 0) + lit[i] * lit[j] * 0.6;
      if (a > 0.03) link(px[i], px[j], Math.min(1, a) * (0.45 + 0.55 * (pts[i].f + pts[j].f) / 2));
    }
    for (let i = 0; i < 48; i++) { const a = Math.min(1, lit[i] + (now.length ? front(...px[i]) : 0)); if (a > 0.04) dot(px[i][0], px[i][1], 2.2, a * (0.4 + 0.6 * pts[i].f)); }
    for (const f of floods) for (const [from, to, n] of f.tree) {
      const k = f.age / SPREAD - (n - 1), a = f.gain * 0.88 ** n * (0.4 + 0.6 * pts[to].f);
      if (k <= 0 || k >= 1) continue;
      const at = (v) => [px[from][0] + (px[to][0] - px[from][0]) * v, px[from][1] + (px[to][1] - px[from][1]) * v];
      link(at(Math.max(0, k - 0.7)), at(k), a); dot(...at(k), 1.8, a);
    }
    const trails = held && mood === 'thinking' && !sats.some((s) => s.open.length) ? [{ path: [near[near[near[20][0]][0]][1], near[near[20][0]][0], near[20][0], 20], k: 1 }] : thoughts;
    for (const { path, k } of trails) {
      const [ax, ay] = px[path[1]], [bx, by] = px[path[0]], head = [ax + (bx - ax) * k, ay + (by - ay) * k], show = held ? 1 : has.thinking;
      link(px[path[1]], head, show);
      for (let i = 1; i < path.length - 1; i++) link(px[path[i]], px[path[i + 1]], show * Math.max(0, 0.8 - (i - 1 + k) * 0.2));
      dot(...head, 2.6, show);
    }

    // listening: the voice from the microphone below, up both sides of the ring
    const shown = held ? Number(mood === 'listening') : has.listening;
    if (shown > 0.02) for (let i = 0; i < 60; i++) {
      const v = held ? 0.35 : voice[Math.min(i, 60 - i)], a = Math.PI / 2 + i * Math.PI / 30, r = ringR * 0.915;
      const r2 = r - Math.min(1, v) * size * 0.034;
      ctx.beginPath(); ctx.moveTo(c + Math.cos(a) * r, c + Math.sin(a) * r); ctx.lineTo(c + Math.cos(a) * r2, c + Math.sin(a) * r2);
      stroke(2, bright, shown * (0.22 + 0.78 * Math.min(1, v * 2.5)));
    }

    // a task list: the ring's outside in as many parts as there are steps, from the top
    tasks.forEach((t, i) => {
      const part = Math.PI * 2 / tasks.length, gap = Math.min(0.05, part * 0.2), from = i * part - Math.PI / 2 + gap;
      ctx.beginPath(); ctx.arc(c, c, ringR + 5 * u, from, from + part - 2 * gap);
      stroke(t.status === 'todo' ? 1.5 : 3, ink, { done: 0.95, doing: 0.45, todo: 0.22 }[t.status]);
      if (t.status === 'doing' && !held) { const a = from + (part - 2 * gap) * (0.5 - 0.5 * Math.cos(clock * 1.6)); dot(c + Math.cos(a) * (ringR + 5 * u), c + Math.sin(a) * (ringR + 5 * u), 2.2, 1); }
    });

    for (const s of sats) { ctx.globalAlpha = !s.leaving ? 1 : held ? 0 : s.grow ** 3; wire(s); } // a line goes with its disc
    ctx.restore();
    const under = sats.map((s) => s.tick).join(); // the tick that a line crosses steps back
    if (under !== quiet) { quiet = under; ticks.forEach((t, i) => t.toggleAttribute('data-under', sats.some((s) => s.tick === i))); }

    function wire(s) {
      const sx = c + s.x, sy = c + s.y, [ax, ay] = px[s.port], far = Math.hypot(sx - ax, sy - ay), k = (far - disc / 2 + 1) / far; // to just under the edge of the disc, which lies on top
      const bx = ax + (sx - ax) * k, by = ay + (sy - ay) * k, grown = held ? Number(!s.leaving) : out(s.grow);
      const vx = ax - c, vy = ay - c, ux = (sx - ax) / far, uy = (sy - ay) / far, d = vx * ux + vy * uy, leaves = (r) => -d + Math.sqrt(Math.max(0, d * d + r * r - vx * vx - vy * vy)), t = leaves(ringR * 0.97); // where it crosses the ring
      s.tick = grown < 0.5 ? -1 : Math.round((Math.atan2(vx + ux * t, -vy - uy * t) / (Math.PI / 30) + 60)) % 60;
      const at = (p) => [ax + (bx - ax) * p, ay + (by - ay) * p];
      const seg = (p, q) => { ctx.beginPath(); ctx.moveTo(...at(p)); ctx.lineTo(...at(q)); };
      const glow = held ? Number(s.state === 'running') : s.glow, broken = ['failed', 'denied', 'stopped'].includes(s.state);
      // turned to the back (somebody drags the sphere): the line runs behind it, dim as far as the sphere reaches
      const depth = Math.min(1, Math.max(0.2, (pts[s.port].f - 0.2) / 0.3)), edge = Math.min(0.9, Math.max(0, leaves(R * 1.05) / far));
      const paint = (width, colour, alpha) => {
        ctx.lineWidth = width * u; ctx.strokeStyle = rgba(colour, alpha);
        if (depth < 1) { const g = ctx.createLinearGradient(ax, ay, bx, by); g.addColorStop(0, rgba(colour, alpha * depth)); g.addColorStop(edge, rgba(colour, alpha * depth)); g.addColorStop(edge + 0.1, rgba(colour, alpha)); ctx.strokeStyle = g; }
        ctx.stroke();
      };
      if (broken) { seg(0, 0.36 * grown); paint(1.4, ink, 0.7); if (grown > 0.64) { seg(0.64, grown); paint(1.4, ink, 0.7); } }
      else if (s.state === 'waiting') { ctx.setLineDash([3 * u, 6 * u]); seg(0, grown); paint(1.8, bright, 0.85); ctx.setLineDash([]); }
      else { seg(0, grown); paint(4.5, ink, 0.2 * glow); paint(1.4 + 0.4 * glow, bright, 0.4 + 0.5 * glow); }
      // the port: the links it hangs in are lit, and it wears a ring that closes on it as the line leaves
      if (glow > 0.03) for (const n of near[s.port]) link(px[s.port], px[n], 0.4 * glow * depth);
      dot(ax, ay, 2.4 + 1.2 * glow, (0.55 + 0.45 * glow) * depth);
      ctx.beginPath(); ctx.arc(ax, ay, (7.5 + 9 * (1 - grown)) * u, 0, 6.2832);
      if (s.state === 'waiting') ctx.setLineDash([3 * u, 4 * u]);
      stroke(1.3, bright, (broken ? 0.3 : 0.45 + 0.45 * glow) * grown * depth); ctx.setLineDash([]);
      for (const p of s.pulses) { // out: through the nodes to the port and along the line. In: along the line; from the port on it spreads
        if (p.age < 0) continue;
        const nodes = p.path ?? [s.port], n = nodes.length - 1, hops = p.age / GATHER, v = p.dir < 0 ? 1 - p.age / WIRE : hops < n ? hops : n + (p.age - n * GATHER) / WIRE;
        const pos = (q) => { const i = Math.floor(q); if (i >= n) return at(Math.min(1, q - n)); const [x, y] = px[nodes[i]], [x2, y2] = px[nodes[i + 1]]; return [x + (x2 - x) * (q - i), y + (y2 - y) * (q - i)]; };
        const tail = Math.min(n + 1, Math.max(0, v - p.dir * (v > n ? 0.25 : 0.8))), low = Math.min(v, tail), high = Math.max(v, tail);
        ctx.beginPath(); ctx.moveTo(...pos(low)); for (let i = Math.floor(low) + 1; i < high; i++) ctx.lineTo(...pos(i)); ctx.lineTo(...pos(high));
        stroke(5, ink, 0.25 * depth); stroke(2.6, bright, depth);
        dot(...pos(v), 2.8, depth);
      }
    }
  }
  const redraw = drawOver(sphere, draw);
  const still = () => { if (calm.matches) redraw(); };
  new ResizeObserver(() => { layout(); still(); }).observe(sphere);
  calm.addEventListener('change', () => { thoughts.length = waves.length = 0; lit.fill(0); layout(); still(); });

  return {
    mood(next) {
      if (next === mood) return;
      mood = next;
      setListening(next === 'listening');
      if (next === 'idle') { over = true; settle(); } else clearTimeout(timer);
      if (next === 'listening' && over) clear();
      still(); status();
    },
    // the word for the notch while something is used, or nothing
    word: () => { const open = sats.filter((s) => s.open.length && !s.leaving); return open.some((s) => s.state === 'waiting') ? 'Waiting for you' : open.length ? 'Working' : undefined; },
  };
}
