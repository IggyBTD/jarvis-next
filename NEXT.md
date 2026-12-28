# Next things to do

Saved 2026-12-24. Ideas, unless an item says what was done.

## 1. Ready-made scripts for JARVIS, designed by Claude Opus

Opus builds deterministic scripts or small frameworks in advance, so JARVIS runs something finished instead of working it out each time. Faster, and better quality than the local model making it up on the spot.

- As many as possible, but only for things JARVIS does again and again.
- Deterministic whenever possible: same input, same result, the model only picks the script and fills in the inputs.
- First step: list what JARVIS is really asked to do repeatedly, and choose from that.

## 2. Find out why Ternary (Bonsai 2.5 27B) takes so much space

It takes about 15.6 GB, while the model itself is about 7 GB. Find out where the rest goes.

Tool ready (2026-12-28), not run on the PC yet: `node scripts/vram-breakdown.mjs`, with the model loaded. It only reads. It shows the file sizes, the context and settings, video memory in use in total and per program, an estimate of weights, context and vision, and what is left unexplained.

What the earlier measurements already suggest, to be checked with it: 15.6 GB in units of 1000 is 14.5 GiB, which is what the whole card held on 2026-12-23, other programs included. Then: model file 7.4, vision 1.2, context at 98K about 3.7, other programs 1.7 to 2.2, the rest working buffers.

- Run it four times: as it is now; with a small context (a new chat); with vision off; with browsers and other programs closed. Compare "In use on the card" and "Not explained".
- Only then decide what to change. By L-09, 64K less context saves about 2.5 GiB and vision off about 1.2.

## 3. Find any more optimizations

Done on 2026-12-28 (numbers in docs/decisions.md, SP-01 to SP-04): the desktop page starts with 44 % less JavaScript, the chat list no longer reads every chat from disk each time, and the app's files go to the phone packed.

Left, needs the PC or a decision:

- `data/logs/server.log` and the agent's log grow for ever. Start a new file past a size (in `server/index.js` and `agent/index.js`).
- Video memory: item 2.
- KaTeX is now the largest part of what every page loads (about 260 KB of the 990). Loading it later would show the first formula of a reply as plain text for a moment, so it needs his yes.

## 4. Try another voice (searched 2026-12-25)

JARVIS speaks with Kokoro (`bm_george`). No official "JARVIS TTS" and no successor to Kokoro has been announced. What was found, mostly third-party roundups, not checked against the makers' own pages:

- NeuTTS Mini 1: reported released 2026-12-22, nine languages, streaming. The first one to try.
- VoXtream3: reported December 2026, speaks word by word as text arrives, over 80 languages. Licence CC BY-NC 4.0 (no commercial use).
- Community "JARVIS" voices: https://huggingface.co/jgkawell/jarvis (Piper) and https://huggingface.co/FuturePresentLabs/tts-jarvis (VoxCPM2). They imitate a film character's voice: personal use at most.

First step: hear NeuTTS beside the current voice, and check that it runs well on this PC (video memory is shared with the model).

Sources: https://www.bitdoze.com/best-open-source-tts/ , https://getstream.io/blog/best-on-device-tts-models/ , https://github.com/wildminder/awesome-ai-voice
