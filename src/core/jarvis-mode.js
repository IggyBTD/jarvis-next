// Jarvis Mode: the whole window for JARVIS and the person's voice. The notch, the node sphere in the exact middle, a caption, a few buttons.
// It has no conversation of its own: what is said or typed here is a message in the open chat (chat-ui.js draws it there as always), and
// this page only shows the last line of it. Voice is the server's (server-voice.js) or, without the server, the local one (voice.js).
// The microphone opens with a press here and nothing else, and leaving closes it. A reload starts in the chat (the page is not kept).
import { waveTo } from './wave-transition.js';
import { setPage, currentPage } from './whiteboard-mode.js';
import { hydrateIcons, setIcon } from '../icons/index.js';
import { mountLogos } from './node-mesh.js';
import { getServices, servicesLine } from './service-status.js';
import { getTelemetry } from './telemetry-view.js';
import { serverMode, isOnline, onLink, state } from './server-link.js';
import { startTalk, stopTalk, hush, onServerVoice, serverVoicePhase } from './server-voice.js';
import { startTalking, stopTalking, stopSpeaking, isSpeaking, voicePhase, onVoiceChange } from './voice.js';
import { setMic } from './switches.js';
import { toSpeech } from './speech-text.js';
import { quietEnding } from './tool-router.js';
import { sendText } from './chat-ui.js';
import { levelOf } from './panel-ui.js';
import { mountActivity } from './jarvis-activity.js';
import { greet, greetingSeen } from './greet.js';
import { isPrivate } from './private-chat.js';

const HOLD_MS = 350; // a press this long is a hold: letting go sends
const page = Object.assign(document.createElement('section'), { id: 'page-jarvis', tabIndex: -1 });
page.setAttribute('aria-label', 'Jarvis Mode');
page.innerHTML = `
  <div class="jm-top" data-tauri-drag-region></div>
  <div class="jm-notch">
    <svg viewBox="0 0 176 36" aria-hidden="true"><path class="jm-notch-body" d="M0 0 H176 V19.5 L167 35.5 H9 L0 19.5 Z"/><path class="jm-notch-line" d="M0 19.5 L9 35.5 H167 L176 19.5"/></svg>
    <div class="jm-notch-in"><span id="jm-state">Ready</span></div>
    <div id="jm-services" role="list" aria-label="Services"></div>
  </div>
  <div class="jm-corner jm-tl"><time id="jm-clock"></time><span id="jm-date"></span></div>
  <dl class="jm-corner jm-tr" id="jm-pc" aria-label="This PC" hidden></dl>
  <dl class="jm-corner jm-bl"><dt>Model</dt><dd id="jm-model"></dd><dt>Computer</dt><dd id="jm-target"></dd></dl>
  <dl class="jm-corner jm-br"><dt>Conversation</dt><dd id="jm-chat"></dd></dl>
  <svg class="jm-ring" viewBox="-100 -100 200 200" aria-hidden="true">${Array.from({ length: 60 }, (_, i) => `<line y1="-99" y2="${i % 5 ? -96 : -93}" transform="rotate(${i * 6})"/>`).join('')}</svg>
  <span class="jm-sphere" data-mesh-logo="hero" data-mesh-share="0.17" data-mesh-input="jm-text" aria-label="JARVIS"></span>
  <p id="jm-caption"><span dir="auto"></span></p>
  <p id="jm-live" role="status"></p>
  <div class="jm-bar" role="group" aria-label="Talk to JARVIS">
    <button type="button" id="jm-keys" class="jm-btn" aria-expanded="false" aria-controls="jm-line" title="Type instead" aria-label="Type instead"><span class="icon" data-icon="keyboard"></span></button>
    <button type="button" id="jm-talk" class="jm-btn" aria-pressed="false" title="Talk (Space)" aria-label="Talk" aria-keyshortcuts="Space"><span class="icon" data-icon="mic"></span></button>
    <form id="jm-line" hidden><input type="text" id="jm-text" placeholder="Message JARVIS" aria-label="Message JARVIS. Enter sends." autocomplete="off" spellcheck="false" writingsuggestions="false" enterkeyhint="send"></form>
    <button type="button" id="jm-back" class="jm-btn" title="Back to the chat (Esc)" aria-label="Back to the chat" aria-keyshortcuts="Escape"><span class="icon" data-icon="chat"></span></button>
    <button type="button" id="jm-stop" class="jm-btn" hidden title="Stop (Ctrl+.)" aria-label="Stop JARVIS"><span class="icon" data-icon="stop"></span></button>
  </div>
  <p class="jm-tip" aria-hidden="true"><kbd id="jm-tip-key">Space</kbd> <span id="jm-tip-do">talk</span> <kbd>Esc</kbd> <span id="jm-tip-out">back</span></p>`;
document.getElementById('app').append(page);
hydrateIcons(page);
mountLogos(page);
const activity = mountActivity(page, { onChange: () => paint() });

const $ = (id) => document.getElementById(id);
const [talkBtn, keysBtn, stopBtn, line, field, caption, live, tip] = ['jm-talk', 'jm-keys', 'jm-stop', 'jm-line', 'jm-text', 'jm-caption', 'jm-live', 'jm-tip-key'].map($);
const dockStop = $('dock-stop'), floats = $('cli-float'), floatsHome = floats.parentElement;
const shown = () => currentPage() === 'jarvis';
const working = () => !dockStop.hidden; // a message is with the model (chat-ui.js)

// ---- the two voices behind one set of names ----------------------------------------------------------------------------------------
const LOCAL = { starting: 'opening', hearing: 'listening', thinking: 'thinking', speaking: 'speaking' };
const phase = () => (serverMode() ? serverVoicePhase() : LOCAL[voicePhase()] ?? (isSpeaking() ? 'speaking' : 'idle'));
const talking = () => ['listening', 'opening'].includes(phase());
const quiet = () => (serverMode() ? hush() : stopSpeaking());
function begin() {
  if (working()) stop(); // talking over a reply ends it
  (serverMode() ? startTalk : startTalking)();
}
const finish = () => (serverMode() ? stopTalk : stopTalking)();
function stop() { document.dispatchEvent(new CustomEvent('jarvis:stop')); } // the reply (chat-ui.js) and, below, the speech
document.addEventListener('jarvis:stop', () => { if (shown()) quiet(); });

// ---- the caption: one thing at a time, who: you (what was heard), jarvis (what is said), hint, note (something is wrong) -----------------
const hello = () => greet({ plain: isPrivate() }); // one line for what is true now (greetings.js); asked once each time the page is entered
let reply = '';       // the newest reply as plain words
let aloud = false;    // replies are being spoken: the caption then follows the voice, not the writing
let toldMute = false;
let writing = false;  // words of the reply are arriving
const still = matchMedia('(prefers-reduced-motion: reduce)');
function say(who, text, { more = false, tell = who !== 'hint' && !more } = {}) {
  const words = caption.firstElementChild, before = words.textContent;
  // a new line comes in with a short fade, so it reads as a new one; the same one growing, and the greeting under the wave, do not
  if (text && text !== before && who !== 'hello' && !(before && text.startsWith(before)) && !(who === caption.dataset.who && caption.hasAttribute('data-more')) && !still.matches) words.animate({ opacity: [0, 1] }, { duration: 150, easing: 'ease-out' });
  caption.dataset.who = who;
  caption.toggleAttribute('data-more', more); // still being written: the newest words are the ones in view (jarvis-mode.css)
  words.textContent = text;
  if (tell) live.textContent = text;
}
document.addEventListener('jarvis:line', ({ detail: { role, text, done } }) => {
  if (!shown()) return;
  if (role === 'user') { reply = ''; writing = false; say('you', text); }
  else if (role === 'assistant') {
    writing = !done;
    reply = toSpeech(text, { final: done }).replace(/\n/g, ' ') || (done ? 'That is in the chat.' : ''); // only code, a table or an artifact
    if (reply && !aloud) say('jarvis', reply, { more: !done });
  } else if (reply && /^Voice: /.test(text)) document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } })); // the answer is there, only its sound is not
  else if (quietEnding(text) && reply) say('jarvis', reply, { tell: false }); // stopped or cut off: his words stay as far as they got
  else if (!talking()) say(role === 'error' ? 'note' : 'hint', text, { tell: true });
  paint();
});
onServerVoice((e) => {
  if (!shown()) return;
  if (e.type === 'heard') say('you', e.text);
  else if (e.type === 'saying') { aloud = true; say('jarvis', e.text, { tell: false }); }
  else if (e.type === 'problem') {
    aloud = false;
    if (e.mute && reply) { // the answer is there, only its sound is not
      say('jarvis', reply);
      if (!toldMute) document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text: e.text } }));
      toldMute = true;
    } else say('note', e.text);
  }
  paint();
});

// ---- state: the word in the notch, what is not working under it, the buttons -----------------------------------------------------------------------------
const WORD = { opening: 'Opening the microphone', listening: 'Listening', transcribing: 'One moment', thinking: 'Thinking', speaking: 'Speaking' };
let last = 'idle';
function paint() {
  if (!shown()) return;
  const now = phase(), on = talking();
  $('jm-state').textContent = (now === 'thinking' && activity.word() || WORD[now]) ?? activity.word() ?? (working() ? (writing ? 'Answering' : 'Thinking') : serverMode() && !isOnline() ? 'Offline' : 'Ready');
  $('jm-state').toggleAttribute('data-on', !['Ready', 'Offline'].includes($('jm-state').textContent));
  page.dataset.phase = now;
  activity.mood(now === 'transcribing' ? 'hearing' : ['listening', 'speaking'].includes(now) ? now : working() ? (writing ? 'writing' : 'thinking') : now === 'thinking' ? 'thinking' : 'idle');
  if (talkBtn.getAttribute('aria-pressed') !== String(on)) {
    talkBtn.setAttribute('aria-pressed', String(on));
    talkBtn.title = on ? 'Send (Space)' : 'Talk (Space)';
    talkBtn.setAttribute('aria-label', on ? 'Send what I said' : 'Talk');
    setIcon(talkBtn.firstElementChild, on ? 'arrow-up' : 'mic');
  }
  put('jm-tip-do', !line.hidden || on ? 'send' : 'talk'); // the hint line says what the keys do now
  put('jm-tip-out', line.hidden ? 'back' : 'close');
  const hadFocus = document.activeElement === stopBtn;
  stopBtn.hidden = !working() && !['thinking', 'speaking'].includes(now);
  if (stopBtn.hidden && hadFocus) page.focus();
  if (now !== last) {
    if (now === 'listening') { reply = ''; say('hint', downAt ? 'Let go to send' : 'Press again to send', { tell: true }); }
    else if (now === 'transcribing' && caption.dataset.who === 'hint') say('hint', ''); // it has been sent: the hint is not true any more
    else if (now === 'idle' && ['listening', 'transcribing'].includes(last) && caption.dataset.who === 'hint' && !working()) say('hint', 'I heard nothing. A few words work better than one.', { tell: true });
    last = now;
  }
}
new MutationObserver(paint).observe(dockStop, { attributes: true, attributeFilter: ['hidden'] });
onServerVoice(paint);
onVoiceChange(paint);
onLink((e) => { if (e.type === 'status') paint(); });

let servicesSeen = '';
function paintServices() {
  const all = getServices(), now = JSON.stringify(all);
  if (now === servicesSeen) return;
  servicesSeen = now;
  const bad = all.filter((s) => s.state === 'error');
  $('jm-services').replaceChildren(...all.map((s) => {
    const mark = Object.assign(document.createElement('span'), { className: 'svc', title: `${s.label}: ${[{ ok: 'OK', error: 'Error', waiting: 'Waiting', off: 'Off' }[s.state], s.detail].filter(Boolean).join(', ')}` });
    if (s.state === 'error') mark.textContent = bad.length > 1 ? s.label : servicesLine(bad).text; // one: the sentence of the sidebar; more: their names
    mark.dataset.state = s.state; // the shape and colour: shell.css
    mark.setAttribute('role', 'listitem');
    mark.setAttribute('aria-label', mark.title);
    return mark;
  }));
}

// ---- around the sphere: the time, this PC, the model, the chat. Once a second while the page is shown, and only what changed is written ------
const put = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };
const ticks = page.querySelectorAll('.jm-ring line');
let minute = -1, pcSeen = '';
function around() {
  paintServices();
  const d = new Date();
  put('jm-clock', d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }));
  if (d.getMinutes() !== minute) { // the ring is the hour: a tick for every minute of it that has gone
    minute = d.getMinutes();
    put('jm-date', d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
    ticks.forEach((l, i) => l.toggleAttribute('data-gone', i <= minute));
  }
  put('jm-model', $('model-chip-label')?.textContent.trim() || 'None');
  put('jm-target', serverMode() ? state.machines[state.target]?.label ?? state.target.toUpperCase() : 'This PC');
  put('jm-chat', ($('chat-title')?.textContent.trim() || 'New chat') + (isPrivate() ? ', not remembered' : ''));
  const { data, offline } = getTelemetry();
  const v = (k) => (typeof data[k] === 'number' && Number.isFinite(data[k]) ? data[k] : null);
  const rows = offline ? [] : [['Processor', v('CPU_Load'), 100, '%'], ['Graphics', v('GPU_Compute_Load'), 100, '%'], ['Video memory', v('GPU_VRAM_Usage'), v('GPU_VRAM_Total'), ' GB']].filter((r) => r[1] !== null && r[2]);
  const now = JSON.stringify(rows.map((r) => [r[0], r[1].toFixed(r[3] === '%' ? 0 : 1)]));
  if (now === pcSeen) return;
  pcSeen = now;
  $('jm-pc').hidden = !rows.length;
  $('jm-pc').replaceChildren(...rows.flatMap(([name, value, max, unit]) => {
    const dd = Object.assign(document.createElement('dd'), { textContent: `${value.toFixed(unit === '%' ? 0 : 1)}${unit}` });
    dd.style.setProperty('--of', Math.min(1, value / max));
    if (name === 'Processor') dd.dataset.level = levelOf(value / max); // the graphics card is full whenever a model is loaded: that is no warning
    return [Object.assign(document.createElement('dt'), { textContent: name }), dd];
  }));
}

// ---- talking: press and press again, or hold ---------------------------------------------------------------------------------------------
let downAt = 0;
function down() {
  if (talking()) { finish(); return; }
  downAt = performance.now();
  begin();
}
function up(e) {
  if (!downAt) return;
  const held = performance.now() - downAt > HOLD_MS;
  downAt = 0;
  const lost = e?.type === 'blur' || e?.type === 'pointercancel'; // the release will never be seen
  // also when nothing is heard yet: a hold let go at the permission prompt must not start a recording afterwards
  if (held || (lost && phase() !== 'listening')) finish(); else if (phase() === 'listening') say('hint', 'Press again to send');
}
talkBtn.addEventListener('pointerdown', (e) => { if (e.button === 0) { talkBtn.setPointerCapture(e.pointerId); down(); } });
talkBtn.addEventListener('pointerup', up);
talkBtn.addEventListener('pointercancel', up);
talkBtn.addEventListener('click', (e) => { if (e.detail === 0) { down(); downAt = 0; } }); // Enter, or a screen reader's press: no hold
window.addEventListener('blur', up); // let go in another window

const asking = () => document.querySelector('dialog[open], .cli-float-panel.approval');
const free = () => [document.body, page, talkBtn, null].includes(document.activeElement);
window.addEventListener('keydown', (e) => {
  if (!shown() || e.isComposing || e.defaultPrevented) return;
  if (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.metaKey && free() && !asking()) {
    e.preventDefault();
    if (!e.repeat) down();
  } else if (e.key === 'Escape' && !e.repeat) {
    if (document.querySelector('dialog[open]')) return; // the approval: Esc is Deny there
    e.preventDefault();
    if (asking()) document.dispatchEvent(new CustomEvent('jarvis:stop', { detail: { esc: true } }));
    else if (!line.hidden) typing(false);
    else go(false);
  }
});
window.addEventListener('keyup', (e) => { if (shown() && e.code === 'Space' && free()) { e.preventDefault(); up(); } });

// ---- typing instead --------------------------------------------------------------------------------------------------------------------------
function typing(on) {
  line.hidden = !on;
  talkBtn.hidden = on;
  keysBtn.setAttribute('aria-expanded', String(on));
  tip.textContent = on ? 'Enter' : 'Space';
  keysBtn.title = on ? 'Talk instead' : 'Type instead';
  keysBtn.setAttribute('aria-label', keysBtn.title);
  paint();
  if (on) field.focus(); else if (shown()) page.focus();
}
keysBtn.addEventListener('click', () => { if (talking()) quiet(); typing(line.hidden); });
line.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = field.value.trim();
  if (!text) return;
  if (working()) { say('hint', 'JARVIS is still answering. Stop it first, or wait.', { tell: true }); return; }
  if (serverMode() && !isOnline()) { say('note', 'The JARVIS server is not reachable. Nothing was sent.'); return; } // the text stays
  field.value = '';
  quiet();
  sendText(text);
});
stopBtn.addEventListener('click', stop);
$('jm-back').addEventListener('click', () => go(false));

// ---- in and out -------------------------------------------------------------------------------------------------------------------------------
let from = 'chat';
function go(on) {
  if (on === shown()) return;
  if (on) {
    from = currentPage() === 'code' ? 'code' : 'chat';
    page.toggleAttribute('data-arriving', true); // the buttons come up when the wave has passed them
  }
  waveTo(() => setPage(on ? 'jarvis' : from), { onDone: () => page.removeAttribute('data-arriving') }).catch((e) => { page.removeAttribute('data-arriving'); console.warn('[jarvis] page switch:', e); });
}
document.addEventListener('jarvis:mode', () => go(!shown()));

let timer = 0, open = false;
document.addEventListener('jarvis:page', () => { // however the page was reached or left
  if (shown() === open) return;
  open = shown();
  (open ? page : floatsHome).append(floats); // requests to approve something, without the server, float over the page in use
  clearInterval(timer);
  if (open) {
    reply = ''; last = 'idle'; aloud = false; writing = false;
    typing(false); // here and not on leaving: the page being left keeps its look while the wave crosses it
    say('hello', hello());
    greetingSeen(caption.firstElementChild.textContent);
    paint(); around();
    timer = setInterval(around, 1000);
    page.focus();
  } else {
    downAt = 0;
    quiet();
    activity.mood(working() ? 'thinking' : 'idle'); // paint() is over: the sphere in the chat must not go on listening
    stopTalking();
    setMic(false); // with the server too: F8 here opens the local microphone
  }
});
