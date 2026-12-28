# Next things to do

Saved 2026-12-24. Ideas; item 1 is built, the rest has not been started.

## 1. Ready-made scripts for JARVIS, designed by Claude Opus

Built 2026-12-28: eleven scripts that JARVIS picks and fills in, so the answer is computed and not made up (docs/decisions.md S-04 to S-07): `calc`, `solve`, `stats`, `probability`, `convert`, `dates`, `option_price`, `ib_points`, `dj_mix`, `number_base`, `count_text`.

Still to do:

- Try them with the real model on the PC: does it pick the right one, and does it use one where it used to work the sum out itself? Stop the server and the agent once first, they read the list at start.
- Decide whether a second script in the same chat may run without asking (S-05). Now it asks, because every script answer marks the chat as holding outside content.
- Look through the real chats (they are only on the PC) for what else comes back often. Next in line: vectors, systems of equations, truth tables, a word count of a whole file.

## 2. Find out why Ternary (Bonsai 2.5 27B) takes so much space

It takes about 15.6 GB, while the model itself is about 7 GB. Find out where the rest goes.

- To check: context size (98K now), the vision part, other programs using video memory (voice, screen, browser), LM Studio's own settings.
- Measure each one before changing anything.

## 3. Find any more optimizations

Look for anything else that makes JARVIS faster or lighter: speed, memory, video memory, start-up time.

## 4. Try another voice (searched 2026-12-25)

JARVIS speaks with Kokoro (`bm_george`). No official "JARVIS TTS" and no successor to Kokoro has been announced. What was found, mostly third-party roundups, not checked against the makers' own pages:

- NeuTTS Mini 1: reported released 2026-12-22, nine languages, streaming. The first one to try.
- VoXtream3: reported December 2026, speaks word by word as text arrives, over 80 languages. Licence CC BY-NC 4.0 (no commercial use).
- Community "JARVIS" voices: https://huggingface.co/jgkawell/jarvis (Piper) and https://huggingface.co/FuturePresentLabs/tts-jarvis (VoxCPM2). They imitate a film character's voice: personal use at most.

First step: hear NeuTTS beside the current voice, and check that it runs well on this PC (video memory is shared with the model).

Sources: https://www.bitdoze.com/best-open-source-tts/ , https://getstream.io/blog/best-on-device-tts-models/ , https://github.com/wildminder/awesome-ai-voice
