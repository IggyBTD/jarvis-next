# Next things to do

Saved 2026-12-24. Ideas only: nothing here has been started.

## 1. Ready-made scripts for JARVIS, designed by Claude Opus

Opus builds deterministic scripts or small frameworks in advance, so JARVIS runs something finished instead of working it out each time. Faster, and better quality than the local model making it up on the spot.

- As many as possible, but only for things JARVIS does again and again.
- Deterministic whenever possible: same input, same result, the model only picks the script and fills in the inputs.
- First step: list what JARVIS is really asked to do repeatedly, and choose from that.

## 2. Find out why Ternary (Bonsai 2.5 27B) takes so much space

It takes about 15.6 GB, while the model itself is about 7 GB. Find out where the rest goes.

- To check: context size (98K now), the vision part, other programs using video memory (voice, screen, browser), LM Studio's own settings.
- Measure each one before changing anything.

## 3. Find any more optimizations

Look for anything else that makes JARVIS faster or lighter: speed, memory, video memory, start-up time.
