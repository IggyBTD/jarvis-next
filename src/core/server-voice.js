// Talking to the JARVIS server: hold Ctrl+Space anywhere, or use the buttons of Jarvis Mode (jarvis-mode.js). The microphone is captured at
// 16 kHz mono (echo cancellation and noise suppression on) and streamed as binary frames (0x01 + PCM16); the reply comes back as speech
// frames (0x02 + PCM16 at 24 kHz) that play as they arrive. What is said is a message in the open chat. The microphone is open only
// while the person talks. The loudness of whoever is talking moves the node mesh (mesh-state.js).
import { opening as firstMessage } from './private-chat.js';
import { onLink, isOnline, state, voiceStart, voiceStop, voiceBargeIn, sendBinary } from './server-link.js';
import { setSpeechLevel } from './mesh-state.js';
import { reportService } from './service-status.js';
import { micProblem } from './switches.js';

const MIC = 0x01;
const TTS_RATE = 24000;
const LONGEST_MS = 60_000; // a talk that was started with a press and forgotten is sent by itself
let stream = null; let ctx = null; let node = null; let opening = null; let holding = false;
let ticket = 0;            // letting go while the microphone is still opening cancels that start
let limit = 0;
let turn = 'idle';         // where the server is: idle, listening, transcribing, thinking, speaking
let playCtx = null; let meter = null; let playAt = 0; let raf = 0; const playing = new Set();
let sentenceAt = null; const captions = new Set(); // when the sentence now arriving starts to sound; timers that show each one then

const toast = (text) => { if (document.body.dataset.page !== 'jarvis') document.dispatchEvent(new CustomEvent('jarvis:toast', { detail: { text } })); };
const listeners = new Set();
// { type: 'phase' } | { type: 'heard' | 'saying', text } | { type: 'problem', text }
export const onServerVoice = (cb) => listeners.add(cb);
const tell = (e) => listeners.forEach((cb) => cb(e));
export const serverVoicePhase = () => (holding ? 'listening' : opening && ticket ? 'opening' : playing.size ? 'speaking' : turn);
const problem = (text, mute = false) => { tell({ type: 'problem', text, mute }); toast(text); }; // mute: only the sound of a reply is missing

function openMic() {
  return opening ??= (async () => {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'InsecureContext');
    const s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true } });
    ctx = new AudioContext({ sampleRate: 16000 });
    const src = ctx.createMediaStreamSource(s);
    // ponytail: ScriptProcessor is deprecated but works everywhere; an AudioWorklet would give lower latency
    node = ctx.createScriptProcessor(512, 1, 1);
    node.onaudioprocess = (e) => {
      if (!holding) return;
      const f = e.inputBuffer.getChannelData(0);
      const out = new Uint8Array(1 + f.length * 2);
      out[0] = MIC;
      const v = new DataView(out.buffer);
      let sum = 0;
      for (let i = 0; i < f.length; i++) { sum += f[i] * f[i]; v.setInt16(1 + i * 2, Math.max(-1, Math.min(1, f[i])) * 32767, true); }
      sendBinary(out);
      setSpeechLevel(Math.sqrt(sum / f.length) * 7);
    };
    src.connect(node); node.connect(ctx.destination);
    stream = s;
  })().finally(() => { opening = null; });
}
function closeMic() { node?.disconnect(); ctx?.close(); stream?.getTracks().forEach((t) => t.stop()); stream = ctx = node = null; }

function speaker() {
  if (!playCtx) {
    playCtx = new AudioContext({ sampleRate: TTS_RATE });
    meter = playCtx.createAnalyser();
    meter.fftSize = 1024;
    meter.connect(playCtx.destination);
  }
  if (playCtx.state === 'suspended') playCtx.resume().catch(() => {});
  return playCtx;
}
const samples = new Float32Array(1024);
function follow() { // while something plays, the mesh follows it
  raf = 0;
  if (!playing.size) { if (!holding) setSpeechLevel(null); return; }
  meter.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const s of samples) sum += s * s;
  if (!holding) setSpeechLevel(Math.sqrt(sum / samples.length) * 5);
  raf = requestAnimationFrame(follow);
}
function play(pcm) {
  const c = speaker();
  const n = pcm.length >> 1;
  const buf = c.createBuffer(1, n, TTS_RATE);
  const ch = buf.getChannelData(0);
  const v = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  for (let i = 0; i < n; i++) ch[i] = v.getInt16(i * 2, true) / 32768;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.connect(meter);
  playAt = Math.max(playAt, c.currentTime + 0.02);
  sentenceAt ??= playAt;
  src.start(playAt);
  playAt += buf.duration;
  const first = !playing.size;
  playing.add(src);
  src.onended = () => { playing.delete(src); if (!playing.size) tell({ type: 'phase' }); };
  if (!raf) raf = requestAnimationFrame(follow);
  if (first) tell({ type: 'phase' });
}
// The server names a sentence once all of its sound is here: it is shown when that sound begins to play.
function caption(text) {
  const wait = Math.max(0, ((sentenceAt ?? 0) - (playCtx?.currentTime ?? 0)) * 1000);
  sentenceAt = null;
  const t = setTimeout(() => { captions.delete(t); tell({ type: 'saying', text }); }, wait);
  captions.add(t);
}
const flush = () => {
  playing.forEach((s) => { s.onended = null; try { s.stop(); } catch { /* already stopped */ } });
  playing.clear(); playAt = 0; sentenceAt = null;
  captions.forEach(clearTimeout); captions.clear();
  if (!holding) setSpeechLevel(null);
};

// ---- what the buttons and the keys do ----------------------------------------------------------------------------------------------
export async function startTalk() {
  if (holding || ticket) return;
  if (!isOnline()) { problem('The JARVIS server is not reachable, so nobody would hear you. Start it on the PC, then try again.'); return; }
  if (!state.voice?.enabled) { problem('Voice is switched off on the server (config/server/voice.json). You can type instead.'); return; }
  const mine = ticket = Date.now() + Math.random();
  speaker(); // this is a press: the browser lets sound play later because of it
  const wait = stream ? null : openMic();
  tell({ type: 'phase' });
  try { await wait; } catch (e) { if (ticket === mine) { ticket = 0; problem(micProblem(e)); tell({ type: 'phase' }); } return; }
  if (ticket !== mine) { if (!holding && !ticket) closeMic(); return; } // let go before the microphone was open
  ticket = 0;
  if (playing.size || turn === 'thinking' || turn === 'speaking') { voiceBargeIn(); flush(); } // talking over JARVIS stops JARVIS
  holding = true;
  voiceStart('push_to_talk', firstMessage());
  limit = setTimeout(stopTalk, LONGEST_MS);
  tell({ type: 'phase' });
}
function release() {
  clearTimeout(limit);
  ticket = 0;
  if (!holding) return false;
  holding = false;
  setSpeechLevel(null);
  setTimeout(() => { if (!holding && !ticket) closeMic(); }, 1500); // kept a moment, so a second sentence starts at once
  return true;
}
// The person has finished: what was said goes to JARVIS.
export function stopTalk() { if (release()) { turn = 'transcribing'; voiceStop(); } tell({ type: 'phase' }); }
// Silence: what is being said by either side is dropped. The written reply is not touched.
export function hush() {
  release();
  closeMic(); // also the moment it is kept open after a talk; one still opening is closed by startTalk
  flush();
  voiceStop(true); // also when nothing plays yet: an answer still being written is then not spoken
  turn = 'idle';
  tell({ type: 'phase' });
}
// Stop, Ctrl+. and Esc (chat-ui.js, shortcuts.js), on whatever page: the sound stops too. Esc while a request waits is "no" to that only.
document.addEventListener('jarvis:stop', (e) => { if (!(e.detail?.esc && state.pending.length)) hush(); });

let known = false; // whether the voice service has answered, one way or the other, since this window connected
onLink((e) => {
  if (e.type === 'status' && state.status !== 'online') { known = false; reportService('voice', 'idle', 'offline'); }
  else if (e.type === 'state' && !known) reportService('voice', 'idle', 'microphone off');
  else if (['voice.speech', 'voice.transcript', 'voice.error'].includes(e.type)) known = true;
});
onLink((e) => {
  if (e.type === 'voice.audio' && e.frame[0] === 0x02) play(e.frame.subarray(1));
  else if (e.type === 'voice.speech') { reportService('voice', 'ok', 'speaking and listening on the PC'); caption(e.text); }
  else if (e.type === 'voice.state') { if (e.state === 'listening') flush(); turn = e.state; tell({ type: 'phase' }); }
  else if (e.type === 'voice.transcript') { reportService('voice', 'ok', 'speaking and listening on the PC'); tell({ type: 'heard', text: e.text }); toast(`Heard: ${e.text}`); }
  else if (e.type === 'voice.error') {
    if (release()) closeMic();
    turn = 'idle';
    const service = /(speech-to-text|text-to-speech) is not available/.exec(e.reason);
    if (service) reportService('voice', 'error', 'the voice service on the PC does not answer');
    problem(service?.[1] === 'speech-to-text' ? 'The voice service on the PC is off. Run "npm run voice" in the Jarvis-Next folder, or type instead.'
      : service ? 'The voice service on the PC is off, so this reply is not spoken.' : e.reason, service?.[1] === 'text-to-speech');
    tell({ type: 'phase' });
  } else if (e.type === 'server-error' && holding && /convId|voice/.test(e.reason)) { hush(); problem('The JARVIS server is older than this app. Restart it, then try again.'); }
  else if (e.type === 'status' && state.status !== 'online' && (holding || turn !== 'idle')) { if (release()) closeMic(); turn = 'idle'; tell({ type: 'phase' }); }
});

let byKey = false;
document.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || !e.ctrlKey || e.repeat || !state.voice?.enabled) return;
  e.preventDefault();
  byKey = true;
  startTalk();
});
document.addEventListener('keyup', (e) => {
  if (!byKey || (e.code !== 'Space' && e.key !== 'Control')) return;
  byKey = false;
  stopTalk();
});
window.addEventListener('blur', () => { if (byKey) { byKey = false; stopTalk(); } }); // a key let go in another window is never seen here
