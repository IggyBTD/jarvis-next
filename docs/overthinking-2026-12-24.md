# Bonsai second-guessing itself, and spoken replies, 2026-12-24

Measured on the loaded model (ternary-bonsai-2.5-27b, vision, context 98304) with `scripts/bench-think.mjs`: the app's own prompt, registry tools and `llm-client.js`, effort Medium, one request at a time, giving way to the owner. Without personalisation, memory and the server's internal tools. Follows docs/overthinking-2026-11-30.md.

## Thinking

16 questions with checkable answers, 8 of them traps where the first idea is wrong. A doubt is a "wait", "actually", "let me reconsider", "double-check", "alternatively" and the like.

| Variant | Runs | Right | Traps | Thinking tokens, mean (median) | Doubts per answer | First word, mean (median) |
|---|---|---|---|---|---|---|
| before: level low, temperature 0.3 | 48 | 46 | 22 of 24 | 415 (357) | 2.3 | 5.5 s (4.4 s) |
| **maker's settings: level medium, temperature 1** | 46 | 46 | 23 of 23 | 346 (264) | 1.2 | 4.4 s (3.3 s) |
| prompt: fixed order, one check against a stated fact | 32 | 30 | 14 of 16 | 388 (319) | 2.1 | 5.2 s (4.3 s) |
| prompt: the same, and never think about tone or layout | 16 | 15 | 7 of 8 | 414 (349) | 3.0 | 5.6 s (5.3 s) |

Three long explanations (transformer, CPU, HTTPS), one run each, before against the maker's settings: 30 against 15 doubts, first word 18.9 against 15.3 s. The old settings ran one of them into the 2500 token budget, the new ones none.

What the model card says (huggingface.co/prism-ml/Ternary-Bonsai-2.5-27B-gguf): base model Qwen3.8-27B; thinking at temperature 1.0, top_p 0.95, top_k 20, min_p 0, no penalties; efforts xhigh (default) and medium; low is not supported and behaves close to xhigh. The app sent low at 0.3 for Medium.

- **What the doubts are about.** In the traces that were read, mostly not the facts: whether "sir" and wit belong in this reply, and whether to use a list. The rest is the same conclusion reached again (the car wash question: "so you have to drive", several times over).
- **Do they repair anything?** In the traces read (about 12 of 142) the second look inside a trap found the point once, early (the car stays at home if you walk), and everything after it repeated the conclusion. In the letter counting the old settings checked the wrong count and confirmed it. Not every trace was read, so there is no full count.
- **Applied:** Medium sends `medium`; `thinkSampling` in Bonsai's profile, used only on requests that think. Thinking off and the coding agent stay at 0.3. High already sent medium (now with the new sampling), Max high.

## Tried and left out

- The two prompt lines above. More rules about thinking gave the model more to think about.
- Ending the thinking when a sentence comes back: over the first 113 traces a sentence repeated in 10, often near the end. Cutting there would have saved at most 7 % of the tokens.
- Level and temperature were changed together, so which of the two helps is not known.
- Not tried: a softer budget told to the model, a level by kind of question, the card's settings without thinking (temperature 0.7, top_p 0.8, presence penalty 1.5).

## Spoken replies

Eight questions, three seeds, thinking off as in the voice path. Old line against `config/server/prompts/spoken.md`:

| | Old line | spoken.md |
|---|---|---|
| Words, mean (longest) | 56 (248) | 32 (97) |
| Number questions right | 6 of 9 | 6 of 9 |

The text is the fifth wording and was tuned on these questions, so expect a smaller gain elsewhere. The first, a plain list of the rules, made replies longer; a stated length and short question and answer examples did it. A wording that asked for rounded numbers made him say "roughly forty percent" for 47, so worked-out figures are said exactly. "When does a film end that starts at 20:47 and runs 2 h 16" was wrong every time, before and after: without thinking he cannot be trusted with sums. Offers of help at the end, and French replies longer than three sentences, still happen.

## Limits

Small samples, a prompt slightly smaller than the real one, and answers graded by pattern (two patterns were too narrow and those two answers were corrected by hand: "driving" and "Forty").
