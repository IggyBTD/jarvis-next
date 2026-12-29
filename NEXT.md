# Next things to do

Saved 2026-12-24. Ideas; item 1 is built, the rest has not been started.
Saved 2026-12-24. Ideas, unless an item says what was done.

## 1. Ready-made scripts for JARVIS, designed by Claude Opus

Built 2026-12-28: eleven scripts that JARVIS picks and fills in, so the answer is computed and not made up (docs/decisions.md S-04 to S-07): `calc`, `solve`, `stats`, `probability`, `convert`, `dates`, `option_price`, `ib_points`, `dj_mix`, `number_base`, `count_text`.

Still to do:

- Try them with the real model on the PC: does it pick the right one, and does it use one where it used to work the sum out itself? Stop the server and the agent once first, they read the list at start.
- Decided on 2026-12-29 (S-45): a script that only computes runs without asking and leaves the chat clean. Other scripts still ask.
- Built on 2026-12-29 (S-46 to S-50): eighteen more scripts (`linear`, `matrix`, `uncertainty`, `complex`, `sequence`, `triangle`, `motion`, `logic`, `market`, `money`, `option_strategy`, `returns`, `grade_needed`, `free_time`, `random`, `list_tool`, `text_tool`, `subnet`), `solve` gives a derivative as a formula and sums a series, and four tools that look at files: `find_files`, `read_document`, `search_text`, `query_table`.
- Look through the real chats (they are only on the PC) for what else comes back often.
- Built on 2026-12-29 (CU-01 to CU-07, GAP-01 to GAP-06): using programs on the PC's screen, files of a mail and of OneDrive, PDF and Office in Drive, `edit_file`, `make_document`, `transfer_file`, `cancel_reminder` and repeating reminders, the past in the calendar, long Notion pages. Next there: the same for the Mac, once the PC part is proven.
- Still not covered: a picture of text (a scan) cannot be read as text, the old .doc, .xls and .ppt neither, and a table attached to a chat (not on the disk) cannot be asked with `query_table`.

## 2. Find out why Ternary (Bonsai 2.5 27B) takes so much space

It takes about 15.6 GB, while the model itself is about 7 GB. Find out where the rest goes.

Tool ready (2026-12-28), not run on the PC yet: `node scripts/vram-breakdown.mjs`, with the model loaded. It only reads. It shows the file sizes, the context and settings, video memory in use in total and per program, an estimate of weights, context and vision, and what is left unexplained.

What the earlier measurements already suggest, to be checked with it: 15.6 GB in units of 1000 is 14.5 GiB, which is what the whole card held on 2026-12-23, other programs included. Then: model file 7.4, vision 1.2, context at 98K about 3.7, other programs 1.7 to 2.2, the rest working buffers.

- Run it four times: as it is now; with a small context (a new chat); with vision off; with browsers and other programs closed. Compare "In use on the card" and "Not explained".
- Only then decide what to change. By L-09, 64K less context saves about 2.5 GiB and vision off about 1.2.

## 3. Find any more optimizations

Done on 2026-12-28 (numbers in docs/decisions.md, SP-01 to SP-04): the desktop page starts with 44 % less JavaScript, the chat list no longer reads every chat from disk each time, and the app's files go to the phone packed.

Left, needs the PC or a decision:

- Done on 2026-12-29: the logs start a new file at 5 MB and keep the last three.
- Video memory: item 2.
- KaTeX is now the largest part of what every page loads (about 260 KB of the 990). Loading it later would show the first formula of a reply as plain text for a moment, so it needs his yes.

## 4. Try another voice (searched 2026-12-25)

JARVIS speaks with Kokoro (`bm_george`). No official "JARVIS TTS" and no successor to Kokoro has been announced. What was found, mostly third-party roundups, not checked against the makers' own pages:

- NeuTTS Mini 1: reported released 2026-12-22, nine languages, streaming. The first one to try.
- VoXtream3: reported December 2026, speaks word by word as text arrives, over 80 languages. Licence CC BY-NC 4.0 (no commercial use).
- Community "JARVIS" voices: https://huggingface.co/jgkawell/jarvis (Piper) and https://huggingface.co/FuturePresentLabs/tts-jarvis (VoxCPM2). They imitate a film character's voice: personal use at most.

First step: hear NeuTTS beside the current voice, and check that it runs well on this PC (video memory is shared with the model).

Sources: https://www.bitdoze.com/best-open-source-tts/ , https://getstream.io/blog/best-on-device-tts-models/ , https://github.com/wildminder/awesome-ai-voice
