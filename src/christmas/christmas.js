// What Christmas puts on the pages. start() adds it and returns the function that takes all of it away again.
// It only hooks on to what is there (ids, classes, body attributes, jarvis:page); no other module knows about it.
// The only loop is the snow (snow.js): on the chat page and in Jarvis Mode, for as long as somebody can see it.
import css from './christmas.css?inline';
import glassCss from './bauble.css?inline';
import { bauble } from './bauble.js';
import { snowfall } from './snow.js';
import { snowGround } from './ground.js';
import { speechLevel } from '../core/mesh-state.js';

const $ = (id) => document.getElementById(id);
const DAY = 864e5;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const plain = matchMedia('(forced-colors: active)');
const svg = (cls, box, body, more = '') => { const t = document.createElement('template'); t.innerHTML = `<svg class="xm ${cls}" viewBox="${box}" aria-hidden="true" ${more}>${body}</svg>`; return t.content.firstChild; };

// ---- the drawings ------------------------------------------------------------------------------------------------------------------------
const hat = () => svg('xm-hat', '0 0 24 20', `<path class="xm-red" d="M4 14.5C5 8 8.6 2.6 13.4 2.4c4.3-.2 7.4 3 7.9 8.1l-2 .4c-.9-2.2-2-3.4-3.4-3.7.9 2.2 1.4 4.6 1.5 7.3Z"/><rect class="xm-white" x="2.4" y="13.2" width="16.6" height="4.4" rx="2.2"/><circle class="xm-white" cx="20.6" cy="12" r="2.3"/>`);

// six swags across the sidebar: a bulb where the wire is held, one in the middle of each swag
const SWAG = 50;
const garland = () => svg('xm-garland', '0 0 300 14', `<path class="xm-wire" d="M0 0${'q25 11 50 0'.repeat(6)}"/>${Array.from({ length: 6 }, (_, i) => [[12.5, 4.1], [25, 5.5], [37.5, 4.1]].map(([x, y], k) => `<circle class="xm-bulb" cx="${i * SWAG + x}" cy="${y + 1.6}" r="${k === 1 ? 1.6 : 1.2}"/>`).join('')).join('')}`, 'preserveAspectRatio="none"');

// snow that has settled: along the line beside the notch, on the talk button, on the message box
const ledges = () => svg('xm-ledge', '-172 0 520 10', '<path class="xm-snow-lie" d="M-172 8.5C-140 8.2-116 7.6-96 6.6-76 5.4-66 5.8-52 4.4-38 3-24 2.6-12 3.8-6 4.4-2 6 1.5 9.2L0 8.5ZM176 8.5C180 5.6 186 3.4 196 3.2c14-.2 22 1.8 36 2.2 18 .6 26 1.6 46 2.2 24 .6 44 .8 70 .9Z"/>');
const cap = () => svg('xm-cap', '0 0 56 56', '<path class="xm-snow-lie" d="M8.6 8.2C13 1.6 20-2.6 28.4-2.6c8.200 0 14.800 4 19.200 10.600.4 1.400-1.400 1.800-2.600.6C43.400 6.800 42 5.400 39.800 5.600c-2.400.2-3 2.200-5.600 1.400C31.600 6.200 30 3.800 27 4c-3 .2-3.400 3.400-6.400 2.800C18 6.200 16.400 5.600 14.200 7.600c-1.800 1.600-5 2.600-5.600.6Z"/>');
const drift = () => svg('xm-drift', '0 0 760 8', '<path class="xm-snow-lie" d="M0 8C14 5.600 30 4.200 58 4c34-.2 44 2 74 2.200C176 6.400 186 1 238.800.8c46 0 58 4.600 98 4.800 34 .2 44-2.400 80-2.600 44-.2 60 3.600 104 3.400 40-.2 52-4.600 96-4.600 50 0 76 3.600 143.200 6.200Z"/>', 'preserveAspectRatio="none"');

// The hour ring as a wreath, drawn into the ring itself so it always has its size: a fir twig for every minute, a light for every five of
// them, a star at the top. Twigs and lights whose minute has gone are the bright ones, as the ticks they stand in for.
const R = 96, around = (a, r) => `${(Math.sin(a) * r).toFixed(2)} ${(-Math.cos(a) * r).toFixed(2)}`;
function twig(minute) {
  let d = '';
  for (let k = 0; k < 4; k++) {
    const a = ((minute + k / 4) / 60) * 2 * Math.PI, long = 2.6 + ((minute * 7 + k * 5) % 5) * 0.28; // uneven, as needles are
    d += `M${around(a - 0.021, R + long)}L${around(a, R)}L${around(a - 0.021, R - long)}`;
  }
  return `${d}M${around((minute / 60) * 2 * Math.PI, R)}A${R} ${R} 0 0 1 ${around(((minute + 1) / 60) * 2 * Math.PI, R)}`;
}
const STAR = 'M0-103.500Q.700-96.700 5.500-96 .700-95.300 0-88.500-.700-95.300-5.500-96-.700-96.700 0-103.500Z';
const wreath = () => svg('', '0 0 1 1', `<g class="xm xm-wreath">${Array.from({ length: 60 }, (_, i) => `<path class="xm-twig" data-min="${i}" d="${twig(i)}"/>`).join('')}${Array.from({ length: 11 }, (_, i) => `<circle class="xm-bulb" data-min="${(i + 1) * 5}" cy="-${R}" r="1.7" transform="rotate(${(i + 1) * 30})"/>`).join('')}<path class="xm-star" d="${STAR}"/></g>`).firstChild; // the group alone goes into the ring

// ---- the new-chat page: a string of lights along the top, the sphere hung from it as a bauble, snow on the ground (ground.js) ------
const LIGHTS = ['gold', 'red', 'gold', 'green'];
const lights = () => {
  const wide = 100, n = 14;
  const at = (i, u) => [i * wide + u * wide, 6 + 4 * 24 * u * (1 - u)]; // each swag hangs 24 down
  let needles = '', bulbs = '';
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 22; k++) { const [x, y] = at(i, k / 22), a = ((k * 37 + i * 11) % 40) / 10 - 2; needles += `M${x.toFixed(1)} ${y.toFixed(1)}l${(a - 3).toFixed(1)} ${(5 + (k % 3)).toFixed(1)}M${x.toFixed(1)} ${y.toFixed(1)}l${(a + 3).toFixed(1)} ${(4 + (k % 4)).toFixed(1)}`; }
    for (let k = 0; k < 4; k++) { const [x, y] = at(i, (k + 0.5) / 4); bulbs += `<g class="xm-lamp xm-${LIGHTS[k]}" data-beat="${(i * 4 + k) % 2}" transform="translate(${x.toFixed(1)} ${(y + 7).toFixed(1)})"><circle class="xm-shine" r="9"/><path d="M0-3.500C2.600-1.500 3.200 1 2.400 3 1.700 4.700-1.700 4.700-2.400 3-3.200 1-2.600-1.500 0-3.500Z"/></g>`; }
  }
  const wire = `M0 6${'q50 48 100 0'.repeat(n)}`;
  return svg('xm-lights', `0 0 ${n * wide} 48`, `<path class="xm-needles" d="${needles}"/><path class="xm-rope" d="${wire}"/>${bulbs}`);
};

const scene = () => { const box = Object.assign(document.createElement('div'), { className: 'xm xm-scene' }); box.setAttribute('aria-hidden', 'true'); box.append(lights()); return box; };

const days = (d = new Date()) => Math.round((Date.UTC(d.getFullYear(), 11, 25) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
function countdown() {
  const n = days(), d = new Date();
  if (n === 0) return 'Merry Christmas, sir.';
  if (n < 0 || (d.getMonth() === 0 && d.getDate() <= 6)) return ''; // over: nothing to count until the tree is out of the house
  return n === 1 ? 'Christmas is tomorrow' : `${n} days to Christmas`;
}

export function start() {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css + glassCss);
  document.adoptedStyleSheets.push(sheet);
  const off = new AbortController(), on = (target, type, fn) => target.addEventListener(type, fn, { signal: off.signal });
  const watchers = [], made = [];
  const put = (host, el) => { if (host) { host.append(el); made.push(el); } return el; };
  const watch = (what, options, fn) => { if (!what) return; const o = new MutationObserver(fn); o.observe(what, options); watchers.push(o); };

  const rail = getComputedStyle(document.documentElement).getPropertyValue('--rail') !== ''; // the nodes design: a sidebar that is dark in both themes
  for (const [host, el] of [['.brand', hat()], ['.side-top', garland()]]) put(document.querySelector(`#sidebar ${host}`), el).classList.toggle('xm-on-dark', rail);
  put($('composer-card'), drift());
  const host = $('chat-host'), view = scene();
  host.prepend(view); made.push(view);
  const ball = bauble($('chat-empty'), () => calm.matches);
  let typed = 0;
  on($('hud-chat-input'), 'input', () => { view.dataset.beat = typed ^= 1; }); // the lights take turns, one change for every key
  put(document.querySelector('.jm-notch'), ledges());
  put($('jm-talk'), cap());
  const ring = document.querySelector('.jm-ring');
  const green = put(ring, wreath());
  const tell = put(document.querySelector('.jm-tl'), Object.assign(document.createElement('span'), { id: 'xm-days', className: 'xm' }));

  const hour = () => { const gone = ring.querySelectorAll('line[data-gone]').length; green.querySelectorAll('[data-min]').forEach((p) => p.toggleAttribute('data-gone', p.dataset.min < gone)); };
  if (ring) { hour(); watch(ring, { subtree: true, attributes: true, attributeFilter: ['data-gone'] }, hour); }
  const date = () => { tell.textContent = countdown(); };
  date();
  watch($('jm-date'), { childList: true, characterData: true, subtree: true }, date); // the clock writes a new date just after midnight

  // ---- one snowfall at a time: on the chat page and in Jarvis Mode ----
  let snow = null;
  const page = $('page-jarvis'), stack = $('chat-stack');
  const ground = snowGround(view, host, [$('composer-dock'), ...stack.querySelectorAll(':scope > .machine')], () => calm.matches);
  const words = document.createRange(); // the greeting and the line under it, only as wide as their letters
  const reading = () => {
    if (stack.querySelector('.chat-line')) { const { left, right } = $('composer-card').getBoundingClientRect(); return { left, right, top: -Infinity, bottom: Infinity }; }
    const boxes = [$('greet'), $('greet-sub')].filter((e) => e.textContent).map((e) => { words.selectNodeContents(e); return words.getBoundingClientRect(); });
    return { left: Math.min(...boxes.map((b) => b.left)) - 12, right: Math.max(...boxes.map((b) => b.right)) + 20, top: boxes[0].top - 6, bottom: boxes.at(-1).bottom + 6 };
  };
  const talking = () => (page.dataset.phase === 'speaking' ? speechLevel() : 0);
  const still = () => snow?.still(document.hidden); // nobody looks
  function fall() {
    if (document.body.dataset.sweeping === 'out') return; // the speech page is being wiped away: its snow falls on to the end
    snow?.end();
    snow = null;
    ball.repaint();
    ground.repaint(); // the theme or the wish for calm may be another
    if (calm.matches || plain.matches) return;
    const at = document.body.dataset.page;
    if (at === 'jarvis') snow = snowfall(page, { bare: [page], breath: talking });
    else if (at === 'chat') snow = snowfall(host, { bare: [host, stack, $('chat-empty'), $('chat-output'), $('composer-dock')], ledge: $('composer-card'), text: reading, ground });
    still();
  }
  let was = document.body.dataset.page;
  watch(document.body, { attributes: true, attributeFilter: ['data-page', 'data-sweeping'] }, () => {
    const now = document.body.dataset.sweeping === 'out' ? was : document.body.dataset.page;
    if (now !== was) { was = now; fall(); }
  });
  watch($('chat-output'), { childList: true }, (list) => { if (list.some((m) => [...m.addedNodes].some((n) => n.classList?.contains('user')))) snow?.shake(); }); // a message sent: the snow on the box jumps
  on(document, 'visibilitychange', still);
  watch(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }, fall); // flakes are painted in the theme's colour
  on(matchMedia('(prefers-color-scheme: dark)'), 'change', fall);
  on(calm, 'change', fall);
  on(plain, 'change', fall);
  fall();

  return () => {
    off.abort();
    watchers.forEach((w) => w.disconnect());
    snow?.end();
    ground.end();
    ball.end();
    made.forEach((el) => el.remove());
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
  };
}
