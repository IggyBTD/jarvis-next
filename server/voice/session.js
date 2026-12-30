// One voice session per connected client: idle -> listening -> transcribing -> thinking -> speaking. Push-to-talk is the default
// (no turn detection: the key says when you are done); "open" mode ends the turn on a silence timeout. Every stage checks an epoch,
// so barge-in (the user speaks over the reply) cancels the rest of the speech at once. A target switch by voice is matched by code,
// confirmed out loud, and only a spoken yes changes it.
import { MIC, TTS, frame, parse } from '../../shared/voice-frames.js';
import { createSentenceStream } from '../../shared/speech-text.js';
import { languageVerdict } from '../../sidecars/voice/language.mjs';
import { createTurn, matchTarget, matchYesNo, confirmQuestion } from './engines.js';

export const splitSentences = (text) => String(text).replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
// Strip what reads badly aloud (markdown marks, code fences, links).
export const forSpeech = (t) => String(t).replace(/```[\s\S]*?```/g, ' (code omitted) ').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[*_#>|]/g, '');

// ready: async () => is the speech service there at all; asked when a talk starts, so nobody speaks into nothing.
export function createVoice({ voiceCfg, stt, tts, vad, targetState, orchestrator, labelOf, send, sendBinary, ready = null, now = Date.now, log = () => {} }) {
  const sessions = new Map();
  const get = (c) => { if (!sessions.has(c)) sessions.set(c, { state: 'idle', convId: 'voice', epoch: 0, chunks: [], mode: voiceCfg.mode, turn: createTurn({ ...voiceCfg.turn, ...voiceCfg.vad }), pendingSwitch: null, began: 0, unheard: null, answering: null, language: 'en' }); return sessions.get(c); };
  const setState = (c, s, state) => { s.state = state; send(c, { type: 'voice.state', state }); };

  // onSpoken: called once, when the first sentence has gone out (a question that never sounded is not waiting for an answer)
  async function say(c, s, text, epoch, onSpoken) {
    setState(c, s, 'speaking');
    for (const sentence of splitSentences(forSpeech(text))) {
      if (s.epoch !== epoch) return false;
      try {
        const pcm = await tts(sentence, s.language);
        if (s.epoch !== epoch) return false;
        for (let i = 0; i < pcm.length; i += 8192) sendBinary(c, frame(TTS, pcm.subarray(i, i + 8192)));
        send(c, { type: 'voice.speech', text: sentence });
        onSpoken?.();
        onSpoken = null;
      } catch (e) { log(`tts failed: ${e.message}`); send(c, { type: 'voice.error', reason: 'text-to-speech is not available' }); break; }
    }
    if (s.epoch === epoch) setState(c, s, 'idle');
    return true;
  }

  // Speaks a reply while it is being written: every finished sentence goes to the voice at once, the next one is made while it plays.
  // run(onText) does the turn and resolves with its outcome. A round that ends in a tool call is said too ("Let me look, sir").
  async function speakWhile(c, s, epoch, convId, run) {
    const said = []; let wake = () => {}; let over = false; let cut = createSentenceStream();
    const add = (list) => { said.push(...list); wake(); };
    const mine = s.answering = { convId }; // the turn that talking over stops
    const turn = run((text, end) => { if (s.epoch !== epoch) return; add(cut.push(text, { final: end })); if (end) cut = createSentenceStream(); })
      .then((out) => { if (out?.ok && !count && !said.length) add(splitSentences(forSpeech(out.text ?? ''))); return out; }) // nothing of it was streamed
      .finally(() => { over = true; if (s.answering === mine) s.answering = null; wake(); });
    turn.catch(() => {});
    let count = 0;
    for (;;) {
      if (s.epoch !== epoch) break;
      const sentence = said.shift();
      if (!sentence) { if (over) break; await new Promise((ok) => { wake = ok; if (said.length || over) ok(); }); continue; }
      count += 1;
      const { language, why } = languageVerdict(sentence, ['en', 'es', 'fr']); // the voice of the reply, which need not be the one of the question
      if (why === 'allowed language') s.language = language;
      try {
        const pcm = await tts(sentence, s.language);
        if (s.epoch !== epoch) break;
        if (s.state !== 'speaking') setState(c, s, 'speaking');
        for (let i = 0; i < pcm.length; i += 8192) sendBinary(c, frame(TTS, pcm.subarray(i, i + 8192)));
        send(c, { type: 'voice.speech', text: sentence });
      } catch (e) { log(`tts failed: ${e.message}`); send(c, { type: 'voice.error', reason: 'text-to-speech is not available' }); await turn.catch(() => {}); break; }
    }
    if (s.epoch === epoch) setState(c, s, 'idle');
  }

  async function finish(c, s) {
    const epoch = ++s.epoch;
    const pcm = Buffer.concat(s.chunks);
    const { began } = s;
    s.chunks = [];
    s.turn.reset();
    s.unheard = null;
    if (pcm.length < 3200) { setState(c, s, 'idle'); return; } // under 100 ms: a stray tap
    setState(c, s, 'transcribing');
    s.unheard = pcm; // until it has been heard: a talk that begins meanwhile takes it along
    let heard;
    try { heard = await stt(pcm); } catch (e) { log(`stt failed: ${e.message}`); if (s.unheard === pcm) s.unheard = null; send(c, { type: 'voice.error', reason: 'speech-to-text is not available' }); setState(c, s, 'idle'); return; }
    if (s.epoch !== epoch) return;
    s.unheard = null;
    if (!heard.text) { setState(c, s, 'idle'); return; }
    s.language = ['en', 'es', 'fr'].includes(heard.language) ? heard.language : 'en';
    send(c, { type: 'voice.transcript', text: heard.text, language: s.language });

    // The question waits 20 seconds, in the chat it was asked in. Only a yes or a no answers it; anything else is a message as any other.
    const asked = s.pendingSwitch;
    s.pendingSwitch = null;
    const answer = asked && began <= asked.until && asked.convId === s.convId ? matchYesNo(heard.text) : null;
    if (answer === true) {
      const { target } = asked;
      try { targetState.set(target, { by: 'voice', clientId: c.id }); await say(c, s, { en: `Switched to the ${labelOf(target)}.`, es: `Cambiado al ${labelOf(target)}.`, fr: `Passé sur le ${labelOf(target)}.` }[s.language], epoch); } catch (e) { await say(c, s, e.message, epoch); }
      return;
    }
    if (answer === false) { await say(c, s, { en: 'Cancelled.', es: 'Cancelado.', fr: 'Annulé.' }[s.language], epoch); return; }
    const wanted = matchTarget(heard.text);
    if (wanted) {
      if (wanted === targetState.get()) { await say(c, s, { en: `Already on the ${labelOf(wanted)}.`, es: `Ya estoy en el ${labelOf(wanted)}.`, fr: `Déjà sur le ${labelOf(wanted)}.` }[s.language], epoch); return; }
      const { convId } = s;
      await say(c, s, confirmQuestion(wanted, labelOf(wanted), s.language), epoch, () => { s.pendingSwitch = { target: wanted, convId, until: now() + 20_000 }; });
      return;
    }
    const { convId } = s;
    if (orchestrator.isBusy?.(convId)) { send(c, { type: 'voice.error', reason: 'The last message is still being answered.' }); setState(c, s, 'idle'); return; }
    send(c, { type: 'voice.turn', convId, text: heard.text }); // this window draws the turn in its chat from here
    setState(c, s, 'thinking');
    // half a minute of silence is no conversation: most spoken questions are answered without a think, a sum or a time gets a short one (thinkFor)
    await speakWhile(c, s, epoch, convId, (onText) => orchestrator.runTurn({ convId, text: heard.text, ...s.first, source: 'voice', chatsLocked: !!c.chatsLocked?.(), voiceMode: true, effort: 'medium', onText }).catch((e) => { log(`voice turn failed: ${e.message}`); return { ok: false }; }));
  }

  return {
    start(c, { mode, convId = 'voice', private: hidden, thread } = {}) { // convId: the chat this window has open, so what is said is part of it
      if (!voiceCfg.enabled) return send(c, { type: 'voice.error', reason: 'voice is switched off in config/server/voice.json' });
      if ((mode ?? voiceCfg.mode) === 'wake_word') return send(c, { type: 'voice.error', reason: 'wake word is not available yet' });
      const s = get(c);
      s.epoch += 1;
      s.chunks = s.unheard ? [s.unheard] : []; // the last words are still being heard: they are the start of this message
      s.turn.reset();
      s.mode = mode ?? voiceCfg.mode;
      s.began = now();
      s.convId = convId;
      s.first = { private: hidden, thread }; // counts only when what is said begins the chat (orchestrator.js)
      setState(c, s, 'listening');
      const { epoch } = s;
      ready?.().then((up) => { if (up || s.epoch !== epoch || s.state !== 'listening') return; s.epoch += 1; s.chunks = []; s.unheard = null; send(c, { type: 'voice.error', reason: 'speech-to-text is not available' }); setState(c, s, 'idle'); });
    },
    // cancel: what was being said is thrown away instead of sent. Anything but listening: the rest of the reply is not spoken.
    stop(c, { cancel = false } = {}) { const s = sessions.get(c); if (!s) return; if (cancel) s.pendingSwitch = s.unheard = null; if (s.state === 'listening' && !cancel) finish(c, s).catch((e) => log(`voice: ${e.message}`)); else { s.epoch += 1; s.chunks = []; if (s.state !== 'idle') setState(c, s, 'idle'); } },
    // A typed message whose answer is to be spoken (chat.send with speak): unless the person stopped it or began to talk meanwhile.
    reply(c, run, convId) {
      const s = get(c);
      s.pendingSwitch = s.unheard = null; // a typed message: the talk has moved on
      const epoch = ++s.epoch;
      let turn;
      speakWhile(c, s, epoch, convId, (onText) => (turn = run(onText))).catch((e) => log(`voice: ${e.message}`));
      return turn;
    },
    bargeIn(c) { const s = sessions.get(c); if (s) { s.epoch += 1; s.began = now(); if (s.answering) orchestrator.abort?.(s.answering.convId); setState(c, s, 'listening'); } },
    onBinary(c, data) {
      const f = parse(data);
      if (!f || f.kind !== MIC) return;
      const s = get(c);
      const speech = vad.isSpeech(f.pcm);
      if (s.state === 'speaking' && speech) { s.epoch += 1; s.chunks = []; s.began = now(); setState(c, s, 'listening'); } // the cheap energy gate: speaking over the reply stops it
      if (s.state !== 'listening') return;
      s.chunks.push(Buffer.from(f.pcm));
      if (s.mode === 'open' && s.turn.push(speech, f.pcm.length / 32) === 'end') finish(c, s).catch((e) => log(`voice: ${e.message}`));
    },
    forget(c) { const s = sessions.get(c); if (s) s.epoch += 1; sessions.delete(c); }, // a client that left is not heard: nothing it was saying is transcribed or run
    state: (c) => sessions.get(c)?.state ?? 'idle',
  };
}
