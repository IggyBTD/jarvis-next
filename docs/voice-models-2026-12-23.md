# Voice models beside Bonsai: VRAM, speech to text, text to speech (2026-12-23)

Research and small measurements. Nothing was installed, downloaded, loaded in LM Studio or changed in the project. "Measured" means on this PC today unless a date is given. "Calculated" and "cited" are marked.

## Short answer

- **There is no safe VRAM for speech.** With Bonsai loaded, 1.3 to 2.0 GiB of the card is free with vision, and in practice none without vision. Keep both speech models on the CPU.
- **Speech to text: keep Nemotron 3.5, but use the 560 ms version that is already on the disk**, and put half a second of silence in front of each recording. It was about 2.7 times faster here and made fewer mistakes in Spanish. No download.
- **Text to speech: keep Kokoro (`bm_george`) for now and fix one missing setting.** Spanish and French are read with English pronunciation today. That is a bug in how the sidecar starts Kokoro, not a weakness of the model.
- **The only new model worth a listening test is Pocket TTS** (Kyutai, CPU). It has a ready-made voice from a public-domain LibriVox reader that can speak all three languages, and it streams. Its quality on this PC is untested, and the one independent test found scores it below Kokoro.
- **The largest gain is not a model.** In server mode JARVIS waits for the whole reply before it speaks. Speaking sentence by sentence helps more than any model here. The local mode (`src/core/voice.js`) already does it.

## 1. VRAM

Hardware (measured): Radeon RX 9070, 17,095,983,104 bytes = 15.92 GiB. Integrated Radeon, 0.5 GiB reserved. Ryzen 7 7800X3D: **8 cores, 16 threads** (not 16 cores). RAM 31.1 GiB, 8 to 10 GiB free during the tests. Drive C: 19 GB free of 931 GB.

All figures in GiB, dedicated memory on the RX 9070.

| | Vision on, 96K context | Vision off, 128K context | Source |
|---|---|---|---|
| Card | 15.92 | 15.92 | measured (registry) |
| Model file | 7.37 | 7.37 | measured (file size) |
| Vision file (mmproj) | 0.87 | none | measured (file size) |
| KV cache, q8_0 | about 4.1 | about 5.4 | calculated: the November runs grow 1.36 GiB per 32K |
| Buffers | about 0.4 | about 0.4 | calculated (remainder) |
| **Bonsai in total** | **12.7** (12.4 on the card, 0.3 in shared memory) | **about 13.2** | left measured today, right calculated |
| Windows, desktop, browsers, apps | 1.7 to 2.2 | 1.7 to 2.2 | measured today (adapter total minus llama-server) |
| In use on the card | 13.9 to 14.6 | 13.5 to 14.6, **plus 1.0 to 1.3 already in shared memory** | left today; right from the 2026-11-29 and 2026-12-14 logs |
| **Left over** | **1.3 to 2.0** | **looks like 1.3 to 2.4, in practice 0** | calculated |

Notes:

- Bonsai (vision, 96K) was the loaded model during this work, not Qwen 4 35B.
- LM Studio's own estimate for the text-only model at 128K is 16.65 GiB. That is well above the measurements, so do not use it for planning. The estimate for the vision model could not be read: the command stops at a question because two models match the name.
- The desktop share moved by about 0.5 GiB within minutes. A game or a video changes it far more.

**When VRAM overflows:** nothing fails. Windows places the rest in ordinary RAM ("shared GPU memory"), which the card reaches over PCIe, much slower than its own memory ([explanation](https://llmconfigurator.com/en/guides/troubleshooting/windows-shared-gpu-memory-slow)). On this PC the November runs show it: from 147K context with vision, prompt speed fell from about 1090 to 339 tokens per second and writing from 95 to 71. The Vulkan runtime also starts using shared memory before the card is full. A 1 to 2 GiB speech model would push Bonsai the same way, and would compete with it for the GPU while it writes.

If speech ever has to go on the card, vision at 64K instead of 96K frees about 1.35 GiB (calculated).

## 2. What is there now

Sidecar on port 8765, sherpa-onnx 1.13.8, CPU only, 4 threads set for each model. Memory 1.7 GiB at the start, 2.4 GiB after both the British and the general Kokoro engines had loaded.

### Text to speech: Kokoro v1.0

| Sentence | Sound | Time (3 runs) | Time / sound |
|---|---|---|---|
| English, 15 characters | 1.3 s | 389 to 438 ms | 0.35 |
| English, 73 | 5.1 s | 1353 to 1555 ms | 0.30 |
| English, 201 | 10.8 s | 2417 to 2603 ms | 0.22 |
| Spanish, 16 / 41 / 149 | 1.4 / 3.4 / 9.0 s | about 320 / 715 / 1860 ms | 0.19 to 0.22 |
| French, 20 / 37 / 164 | 1.3 / 2.7 / 11.3 s | about 405 / 660 / 2130 ms | 0.19 to 0.31 |

- It uses about 4 threads. With 8 threads it is about a third faster (54 characters: 750 ms instead of 1080).
- The HTTP route sends a sentence only when all of it is ready, so these times are also the time to first sound.
- The model's author grades `bm_george` C and `ff_siwis` B-; the Spanish voices have no grade. French has one voice, a woman ([voice list](https://huggingface.co/hexgrad/Kokoro-82M/raw/main/VOICES.md)).

### Speech to text: Nemotron 3.5, 160 ms version

- Whole recording after release (what server mode does): 0.38 to 0.62 times the length of the recording. **5 seconds of speech take about 2 seconds.** About 6.5 threads busy.
- The same model fed while the person speaks (`/asr`, what local mode uses): **159 to 228 ms** after release.

### Why "Buenas noches" came back as "To do Star orden"

The voice was at fault, not the recogniser, the resampling or the language detection.

| Same Spanish sentence | Heard back |
|---|---|
| Voice service as it runs, careful resampling | As notches Senor to do estar in orden |
| Voice service as it runs, simple resampling | To do Star in order |
| Kokoro with its language set to `es` | noches Señor todo está en orden |
| The same, with 0.5 s of silence in front | Buenas noches, Señor. Todo está en orden |

1. **Main fault.** `resolveTts` in `sidecars/voice/util.mjs` never sets Kokoro's `lang`, so Spanish and French are pronounced by English rules. With `lang: 'es'` or `'fr'`, all three French test sentences came back without an error. This needs one engine per language. sherpa-onnx documents only English and Chinese for this model ([page](https://k2-fsa.github.io/sherpa/onnx/tts/pretrained_models/kokoro.html)), but the field exists in the installed version and works.
2. **Second fault.** The recogniser loses the opening words when speech starts at once ("The weather" became "Whether", "Buenas" vanished). Half a second of silence in front fixed this in nearly all cases, on a real recording too. One sentence with the 160 ms model still lost its start.
3. **Third fault, no effect today.** The HTTP route only sets a language if `stream.hasOption('language')` is true, and that is false on a new stream. So a language sent to that route is ignored. The server does not send one.

Language detection was right on every properly pronounced clip. The remaining limit is in `language.mjs`: the language is guessed from small words in the text, and one or two word answers often have no clear winner, so they count as English and get the English voice.

Simple resampling made some results a little worse, but it was not the cause.

### 160 ms against 560 ms (both already on this disk)

| | 160 ms (now) | 560 ms |
|---|---|---|
| Time / recording length, 4 threads | 0.36 to 0.48 | **0.14 to 0.17** |
| 8 threads | no faster | no faster |
| Real Spanish recording, 0.5 s silence in front | "Lo pregunta es que puede hacer tu país porti..." | "No preguntes qué puede hacer tu país por ti..." |
| Real French recording | no visible error | no visible error |
| Published error rate, automatic language, en / es / fr | 9.34 / 4.82 / 10.60 % | 8.80 / 4.34 / 9.46 % |
| Live words on screen | sooner | about 0.4 s later (calculated) |

Published rates are FLEURS, from the [model card](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) (June 2026).

Limits of these tests: a handful of sentences, mostly a synthetic voice, one real recording each for Spanish and French, no microphone, no room noise, nobody's own accent.

## 3. Candidates

### AMD on Windows today

- **Vulkan** (llama.cpp, whisper.cpp and other ggml programs) works on this card; LM Studio uses it here.
- **ROCm for Windows**: AMD lists the RX 9070 with ROCm 7.2.1 and PyTorch 2.9, and says the full ROCm stack is not yet supported on Windows ([matrix](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)). Models written for CUDA may run; each has to be tried.
- **ONNX Runtime**: the sherpa-onnx package installed here has only its CPU runtime. DirectML would need another build. Not needed for the models below.

### Speech to text

Error rates are FLEURS, English / Spanish / French, from each maker's card, so small differences between makers mean little.

| Model | Memory | Speed | Error rate | Streams | AMD on Windows | Licence | Work | Download |
|---|---|---|---|---|---|---|---|---|
| Nemotron 3.5, 160 ms (now) | RAM, 653 MB on disk | 0.4 (measured) | 9.3 / 4.8 / 10.6 | yes | CPU, yes | OpenMDW 1.1 | none | none |
| **Nemotron 3.5, 560 ms** | the same | **0.16 (measured)** | 8.8 / 4.3 / 9.5 | yes | CPU, yes | OpenMDW 1.1 | one config line | **none** |
| [Parakeet v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) int8 | RAM, similar size | 0.03 to 0.05 on an i7-12700KF ([cited](https://github.com/groxaxo/parakeet-tdt-0.6b-v3-fastapi-openai)) | **4.9 / 3.5 / 5.2** | mainly whole recordings | CPU, expected, unverified | CC BY 4.0 | small: sherpa-onnx has a build | 488 MB |
| [Voxtral Realtime 4B](https://huggingface.co/mistralai/Voxtral-Mini-4B-Realtime-2602) | 2.8 GB or more ([small version](https://huggingface.co/acceldium/Voxtral-Mini-4B-Realtime-2602_GGUF)) | not found for this card | 4.9 / 3.3 / 6.4 at 480 ms | yes | community builds only, unverified | Apache 2.0 | large | about 2.8 GB |
| Whisper large v3 turbo (whisper.cpp) | about 0.6 GB or more, small version | "large" models 7.5 to 8 times real time on a 9070 XT ([cited](https://www.maroonmed.com/subtitle-edit-and-whisper-cpp-stt-on-amd-and-other-non-nvidia-gpus-with-vulkan/)) | not compared | no | Vulkan, yes | MIT | medium | about 0.6 GB |
| Qwen3-ASR 0.6B | RAM | not found | not compared | not in sherpa-onnx's version | CPU, unverified | not checked | small to medium | 879 MB |

Voxtral does not fit beside Bonsai. Whisper brings no clear gain over what is there and would need the card.

### Text to speech

| Model | Memory | Speed | Quality evidence | en / es / fr male | AMD on Windows | Licence | Work | Download |
|---|---|---|---|---|---|---|---|---|
| **Kokoro v1.0 (now)** | RAM | 0.19 to 0.35 (measured) | automatic score 4.44 to 4.46 ([cited](https://raw.githubusercontent.com/gauravvij/kokoro-tts-vs-supertonic-3-tts/main/results/benchmark_report.md)); `bm_george` graded C | British yes / yes / **no** | CPU, yes | Apache 2.0 | small: set `lang` | none |
| [Pocket TTS](https://github.com/kyutai-labs/pocket-tts) | RAM, 2 threads | first sound about 200 ms, 6 times real time on an Apple M4 (maker); 1.4 times on an old server CPU (cited, same test) | automatic score 4.10 in the same test | the same voices speak all three languages | CPU, expected, unverified | CC BY 4.0 weights, MIT code | medium | 219 MB a language; 672 MB for each large es or fr version |
| [Kitten TTS 2 Mini](https://huggingface.co/KittenML/kitten-tts-2-mini) | RAM | not found | none found | yes / yes / yes (Louis, Antoine); no voice described as British | CPU, unverified | Apache 2.0 | medium: too new for the installed sherpa-onnx | 83 MB |
| [Supertonic 3](https://huggingface.co/Supertone/supertonic-3) | RAM | 0.24 (cited, same test) | 4.32 (cited, same test) | five male voices, accent not stated | CPU, expected | OpenRAIL-M | small: installed library supports it | 129 MB |
| [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) through [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp) | about 1.3 GB (0.6B) or 2.4 GB (1.7B) of files, plus working memory | maker claims 97 ms to first sound; nothing found for this card | strong published Spanish and French results | voice can be described in words | Vulkan script for Windows, no ready program, unverified | Apache 2.0 | medium to large: must be compiled; has `/v1/audio/speech` | 1.3 to 2.4 GB |
| Piper | RAM | very fast | plainer sound (judgement, not tested) | yes / yes / yes | CPU, yes | differs per voice: `alan` is not licensed for commercial use | small | about 67 MB a voice |

- The scores of 4.46, 4.32 and 4.10 come from one computer-scored test on a server CPU in July 2026. They are not listeners' opinions, and Pocket TTS was tested with its preset `alba`, not a butler voice.
- **Supertonic is a dead end:** its repository says it is archived and that support has ended ([notice](https://github.com/supertone-inc/supertonic)).
- Qwen3-TTS does not fit: the small version alone would take all the free VRAM with vision, and there is none without vision. Its described voices also rarely come out British: one tester got English accents in about 6 of 170 tries ([write-up](https://ocdevel.com/blog/20260302-qwen-tts-voice-cloning)).
- Chatterbox, VoxCPM2 and MOSS-TTS-Nano were seen but not examined closely.

### The butler voice, lawfully

Do not copy the film actor's voice, or that of any real person who has not agreed. Pocket TTS's own terms forbid it as well.

Lawful routes, nearest first:

1. **Pocket TTS, voice `peter_yearsley`.** Made from a LibriVox reading and published as CC0 in [Voice-Zero](https://github.com/OwenTyme/voice-zero). Ready-made voice files exist for English, Spanish and French. It sounds like the best match on paper, but I have not heard it, could not confirm the accent from a source, and the reader gave his recordings to the public domain, not to this use in particular. `stuart_bell` is the other one of this kind.
2. **Pocket TTS, voices `charles` and `paul`.** From the VCTK research recordings, whose speakers are listed as men of 21 (Surrey) and 23 (Nottingham) ([list](https://huggingface.co/voices/VCTK_British_English_Males/raw/main/README.md)). British for certain, but young. CC BY 4.0.
3. **A person who agrees**, for example a paid voice actor who records a short sample for this purpose.
4. **Kokoro `bm_george`**, a stock voice, already here.

The dry tone comes mostly from what JARVIS says, so from the prompt, and from a slightly slower speed.

### Can `bm_george` speak Spanish and French?

Tried today with `lang` set, four sentences each, heard back with the 560 ms model.

| Voice | Spanish, words wrong per sentence | French, words wrong per sentence |
|---|---|---|
| `bm_george` | 33, 0, 8, 10 % | 100, 33, 0, 10 % |
| `bm_fable` | 0, 0, 0, 20 % | 33, 33, 25, 80 % |
| `em_alex` / `ff_siwis` (now) | 0, 0, 0, 0 % | 0, 0, 0, 0 % |

Some of the "errors" are only "11" against "once". Spanish is usable with a foreign accent. French is not clear enough. So keep `em_alex` for Spanish and `ff_siwis` for French.

## 4. Decision

| | Pick | Fallback | Is it worth it? |
|---|---|---|---|
| Speech to text | Nemotron 3.5, **560 ms version**, 0.5 s of silence in front | the 160 ms version as now | Yes: free, already here, measured |
| Later test | Parakeet v3 for push to talk | | Perhaps: published error rates are clearly lower, 488 MB. Local mode still needs a streaming model, so it would be a second one in memory |
| Text to speech | **Kokoro, with `lang` set per language** | Kokoro as now, English only | Yes: repairs Spanish and French |
| Later test | Pocket TTS, `peter_yearsley` | | Only if it sounds better to the owner. It would also give one male voice in all three languages |

Honest view: for English, what is there now is already the sensible choice for this PC. I found no model that is proven better and also fits.

### From end of speech to first sound

Example: 5 seconds of speech, an easy question, a short answer. Speech times are measured. The model's 1.5 s is from docs/overthinking-2026-11-30.md, for questions that need almost no thinking. Totals are calculated; no full turn was timed.

| Step | Now | After steps 1 and 2 | Also recognising while the person speaks |
|---|---|---|---|
| Recognition | 2.0 s | 0.9 s | 0.2 s |
| Bonsai | 1.5 s (whole reply) | about 1 s (first sentence; estimate) | about 1 s |
| First sentence to sound | 0.4 to 1.5 s | 0.3 to 1.0 s (8 threads) | 0.3 to 1.0 s |
| **Total** | **about 4 to 5 s** | **about 2.2 to 2.9 s** | **about 1.5 to 2.2 s** |

Pocket TTS would bring the last step to about 0.2 s if the maker's figure holds here, which saves 0.1 to 0.8 s.

What dominates:

- **Thinking.** At Medium effort (the default) Bonsai may think up to 2500 tokens first, about 27 s at 92 tokens per second. The November tests saw 27 to 63 s to the first word on "explain how" questions at the low thinking level, and 3 s with thinking off. For voice, Low effort matters more than any speech model.
- **Waiting for the whole reply.** `server/voice/session.js` speaks only after `runTurn` ends. A 150-word answer adds about 2 s of writing.
- Tool use and web searches add their own time.

### Order of work (nothing done yet)

1. `lang` for Kokoro per language; 560 ms recogniser; half a second of silence in front; repair the ignored language option.
2. Sentence by sentence speech in server mode, and Low effort for spoken questions.
3. Recognition while the person is speaking in server mode (the sidecar's `/asr` already does it).
4. Kokoro on 6 to 8 threads, if the interface stays smooth.
5. Listening test of Pocket TTS; accuracy test of Parakeet v3.

### To test before deciding on new models

- The owner's own voice through the real microphone: 20 sentences each in English, Spanish and French, with names and commands, for 160 ms, 560 ms and Parakeet v3.
- Kokoro `bm_george` against Pocket TTS `peter_yearsley`, `stuart_bell` and `charles`: the same ten JARVIS lines, without being told which is which.
- Pocket TTS on this PC: time to first sound, threads used, Spanish and French clarity.
- All timings again while Bonsai is writing and the interface is busy.
- One full turn timed from release to sound.

### Not verified

- How any voice actually sounds. I measured whether it can be understood, not whether it is pleasant.
- Pocket TTS, Parakeet, Kitten and Qwen3-TTS on this PC. All their speeds are cited.
- That the installed sherpa-onnx can run Pocket TTS's Spanish and French. It offers one Pocket model (98 MB, January 2026); community versions list Spanish and French, but the official route is Kyutai's Python package, which needs PyTorch (not in the default Python here).
- Bonsai without vision at 128K today; those figures are from November and December logs.

### Download sizes, if wanted later

Parakeet v3 int8 488 MB. Pocket TTS 98 MB (sherpa-onnx) or 219 MB for each language, 672 MB for each large version, plus PyTorch. Only 19 GB are free on C:.

Test sounds from today, to listen to: `C:\Users\bethe\AppData\Local\Temp\claude\s\862455791142\scratchpad\vm\` (names such as `bm_george-es-2.wav`, `ff_siwis-fr-3.wav`). It is a temporary folder.
