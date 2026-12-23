# Voice test: Parakeet v3 and Pocket TTS against what is live (2026-12-23)

Measured on this PC today, on the CPU. Nothing live was changed. Follows docs/voice-models-2026-12-23.md.

## Short answer

- **Hearing: adopt Parakeet v3 for push to talk in server mode**, after a short check with your own voice. It takes about 0.2 s instead of 0.8 s for a 4 second sentence, copes better with noise in English, and catches English "yes" and "no" far more often. Cost: about 1 GB more memory.
- **Voice: do not switch on these numbers.** Pocket TTS is quick and clear, but only English was tested, and all four voices move their pitch less than the live voice, which is what you disliked before. Listen to the clip. If you prefer 2 or 3, it is worth doing.

## Hearing

Live: Nemotron 3.5, 560 ms version. Both got identical recordings, 4 threads. Noise is synthetic, 10 dB under the speech. The figures are wrong words out of all words; "11h" for "onze heures" is not counted as wrong.

| | Nemotron (live) | Parakeet v3 |
|---|---|---|
| English, clean | 3 of 528 (0.6 %) | **0 of 528** |
| English, noise | 30 of 528 (5.7 %) | **3 of 528 (0.6 %)** |
| Spanish, clean / noise | 3 / 4 of 78 | 2 / 4 of 78 |
| French, clean / noise | 1 / 1 of 40 | 1 / 1 of 40 |
| English short words right, clean / noise | 11 / 9 of 18 | **16 / 16 of 18** |
| Spanish short words right, clean / noise | 4 / 1 of 10 | 3 / 3 of 10 |
| French short words right, clean / noise | 3 / 2 of 5 | 2 / 3 of 5 |
| Real recordings (Spanish, French, German, English) | no visible error | one extra word in Spanish |
| Time as a share of the recording | 0.22 | **0.06** |
| Average time for a sentence of about 4 s | 0.8 s | **0.2 s** |
| Load time | 1.2 s | 1.3 s |
| Memory added: loaded / after use | 0.75 / 2.1 to 2.6 GB | 0.73 / 1.0 GB |

- **Winner:** Parakeet for English and for speed. Spanish and French are a draw.
- In noise, Nemotron returned nothing at all for two whole sentences. That is 18 of its 30 errors.
- **Short words are a weak spot of both.** Nemotron mostly returns nothing. Parakeet guesses: "Sí" became "Say that", "Oui" came back in Cyrillic letters. More silence around the word did not repair it, nor did telling Nemotron the language.
- Most Spanish and French errors are the name "Jarvis", which both get wrong.
- Eight threads: 0.21 against 0.05. Not worth it.
- **Does push to talk get faster?** Yes in server mode, by about 0.6 s for a 4 second sentence, because the whole recording is sent on release. Not in local mode, which listens while you speak and already needs only about 0.2 s (measured earlier). Feeding Nemotron during speech in server mode should save about as much time, but would not make it hear better.

## Voice

Seven sentences, one at a time as the app speaks. Three takes per setting for Pocket, one for the live voice, which showed no reason to vary. Temperatures 0.3, 0.5 and 0.7 all worked for all four voices. The table shows the setting used in the clip.

| | Live `bm_jarvis` | `peter_yearsley` 0.5 | `stuart_bell` 0.5 | `charles` 0.5 | `paul` 0.3 |
|---|---|---|---|---|---|
| Average pitch | 126 Hz | 90 Hz | 119 Hz | 77 Hz | 111 Hz |
| Pitch movement in a sentence (semitones) | **4.3** | 3.3 | 3.8 | 2.1 | 1.3 |
| Difference between sentences (semitones) | 1.7 | 1.7 | 3.9 | 1.1 | 0.3 |
| Difference between takes (semitones) | not measured | 0.9 | 1.0 | 0.4 | 0.1 |
| Wrong words, heard by Nemotron | 1 of 55 | 1 of 165 | 0 of 165 | 5 of 165 | 1 of 165 |
| Wrong words, heard by Parakeet | 0 | 0 | 0 | 0 | 0 |
| Silence in front of a sentence, untrimmed | 0.03 s | 0.29 s | 0.38 s | 0.39 s | 0.48 s |

- Nemotron writing "o clock" for "o'clock" is not counted.
- **Speed:** 0.14 to 0.15 of real time against 0.20 live, using about 4 cores. The server is up in 0.2 to 0.75 s.
- **First sound:** the first data arrives after about 75 ms (at most 101). It starts with 0.3 to 0.5 s of silence that has to be cut. The app also waits for whole sentences, and then the gain is small: about 0.4 s against 0.5 s.
- **Memory:** 0.7 GB for one voice.
- **Temperature:** `stuart_bell` at 0.7 moves as much as the live voice (4.3), but its pitch then differs by 2.8 semitones between takes. `paul` stays flat at every setting.
- **Pauses:** Pocket leaves about 0.5 s after a sentence and up to 0.5 s inside one. `breathe()` tidies both, as in the clip.

**Accents, from sources only:** LibriVox's own list gives [Peter Yearsley](https://wiki.librivox.org/index.php/Accents_Table) as south-east England with some London colouring, and Stuart Bell as a neutral English accent. The page warns that it is not always accurate. `charles` and `paul` are VCTK speakers p254 and p259 ([Pocket TTS source](https://github.com/kyutai-labs/pocket-tts)), listed as men of 21 from Surrey and 23 from Nottingham ([list](https://huggingface.co/voices/VCTK_British_English_Males/raw/main/README.md)).

## The clip

`docs/voice-compare-2-2026-12-23.wav`: 98.2 s, 24 kHz mono, equal loudness, nothing clipped or silent. Parakeet understood every part. The live voice says the numbers.

| Number | Voice | Speech starts at |
|---|---|---|
| One | live `bm_jarvis` | 0:02 |
| Two | `peter_yearsley`, 0.5 | 0:21 |
| Three | `stuart_bell`, 0.5 | 0:40 |
| Four | `charles`, 0.5 | 1:02 |
| Five | `paul`, 0.3 | 1:21 |

It uses the first take of each, not the best one. The Pocket voices went through JARVIS's own pause and sound finishing, as they would live.

## What going live would take

| | Parakeet v3 | Pocket TTS |
|---|---|---|
| Work | small: a second recogniser in the voice service, used by the transcription route | medium: a second program to start and watch, routing by language, trimming; streaming is extra |
| Memory | about 1 GB more, as local mode still needs Nemotron. The voice service holds 3.2 GB now | 0.7 GB more; Kokoro stays for Spanish and French |
| Disk | 0.67 GB, already here | 0.25 GB, already here |
| Languages | English, Spanish, French and 22 more | English. Spanish and French are separate downloads, 219 MB each |
| Risks | invents words for short sounds; cannot be told the language; long recordings must be split at silences (its README) | every take differs a little; one voice per running program as tested |
| Licence | CC BY 4.0, name NVIDIA | weights CC BY 4.0; `charles` and `paul` CC BY 4.0, the other two CC0 |
| **Verdict** | **adopt** | **not worth it, unless you prefer the sound** |

## Found on the way

sherpa-onnx ended my test program when one recording was fed at two sample rates. The live transcription route does the same with any WAV that is not 16 kHz, so such a file would probably stop the voice service. I did not try it on the live service. The fix is to use the recording's own rate for the closing silence.

## Not verified

- How any voice sounds. I cannot hear; I only measured.
- Your voice, your microphone and real room noise. Nearly all test speech was synthetic, and single synthetic words may be harder than real ones.
- Speed while Bonsai is writing.
- Pocket TTS in Spanish and French.

## Clean-up

Both downloaded archives were checked, unpacked and deleted. `data/voice-test/` holds about 1 GB and can go if neither is adopted.
