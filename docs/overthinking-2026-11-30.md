# Bonsai overthinking and non-vision speed, 2026-11-30

Tested through the running server (real prompt, real path) and straight against LM Studio with the exact system prompt the app builds. Nothing in the app was changed; LM Studio's settings are back as they were.

## What the app sends now

Bonsai's profile says thinking `auto`: no thinking field is sent, so the model's default applies, which is the highest effort and no limit. Output cap 16384 tokens.

## Overthinking (completion tokens spent thinking, seconds until the first word)

| Question | Variant | Thinking tokens | First word |
|---|---|---|---|
| images (your example) | current settings | 8952 | 108 s |
| images | current, through the real server | about 9800 | 125 s |
| images | thinking off | 0 | 3 s |
| images | effort low | 2019 | 27 s |
| images | effort medium | 16035, **no answer** | never |
| images | effort high | 10455 | 119 s |
| images | without the diagram paragraph | 1293 | 16 s |
| images | without the personalisation text | 16053, **no answer** | never |
| images | temperature 0.6 | 5593 | 65 s |
| images | temperature 0.6 + presence penalty 1.5 | 4360 | 57 s |
| images | "think briefly" line | 4412 | 50 s |
| transformer | current settings | 16120, **no answer** | never |
| transformer | without the diagram paragraph | 10774 | 125 s |
| transformer | effort low | 5409 | 63 s |
| transformer | thinking off | 0 | 3 s |
| transformer | LM Studio thinking budget 2000 | 1950 | 25 s (full 5000 character answer) |
| images | LM Studio thinking budget 2000 | 1609 | 20 s |

"hey" and "what is 17 times 23" think about 50 tokens and answer in 1.5 s, so it is the explain-how questions that run away. When the thinking reaches the 16384 cap the reply is empty.

## Why

1. The default effort is the highest, with no cap, on a model that thinks in long drafts. It drafts the whole answer inside its thinking, then writes it again.
2. The screen-rules text asks for an inline SVG diagram for anything that "explains how something works". Your example's thinking spends most of its length deciding whether to draw one and designing it. Removing that paragraph cut one question from 9k to 1.3k, but not the other (10.8k), so it is one cause, not the only one.
3. `reasoning_effort` does work on this model (low is 2 to 5k against 9 to 16k), but medium was not reliable. None and a hard budget are the only things that never ran away.
4. The cap is shared with the answer, so a long thought can leave no room: empty replies.

## Vision on against off

MTP is on for both (the REST load echoes `speculative_draft_mtp: true`, 2 draft tokens, the same settings). Speed on short prompts, tokens per second:

- with vision, context 98304: 84 to 99
- without vision, context 98304: 88 to 92
- without vision, context 131072 (what the app loads): 60 to 70 on the first run, then 83 to 97 on two more runs

So there is no lasting speed gap. The app loads the text-only copy at 131072, which fills the card to about 15.0 GB of 16.3, so it is more variable and slows more as the context fills (docs/bench-bonsai-2026-11-29/REPORT.md). Slower-feeling chats are most likely the long thinking (10k tokens at 90 per second is about two minutes).

## Proposals (not applied)

1. Thinking off by default for chat (as before yesterday), on only through the Think toggle or the effort chip. Quality of the thinking-off answers was fine (2.6k characters in 10 s).
2. Make the effort chip control thinking: Low = off, Medium = low, High = low with a bigger budget, Max = the model default with a budget. Today it only adds a note.
3. A hard thinking budget in LM Studio's saved settings (2000 to 3000 tokens, tested: it ends the thinking and the model then answers, on every client). One setting per model.
4. A server-side safety net like local mode already has: if thinking passes a limit with no answer, stop and retry with thinking off, and never return an empty reply because of the cap.
5. Narrow the diagram rule to "only when asked to draw, diagram or show", and shorten the SVG spec in `config/server/prompts/ui.md`.
6. Optional: temperature 0.6 with presence penalty 1.5 helps a little (halves the long cases) but changes the style.
7. Optional: load the text-only copy at 98304 like the vision one, or keep 131072 with the q4_0 cache.

My pick: 1 + 3 + 4. It is the most reliable and leaves 2, 5 and 6 as refinements.

## Applied (2026-12-01)

- **Thinking level is fixed on every request.** Bonsai's profile says thinking `effort`: the effort chip picks the level sent to LM Studio as `reasoning_effort` (`shared/effort.js` THINK_BY_EFFORT): Low = none, Medium (default) = low, High = medium, Max = high. Nothing is left to the model's default. The coding agent is fixed at none, the digest at off. Qwen profiles stay forced off.
- **Budget and fallback (`server/core/llm-client.js`).** Each level has a most-thinking limit (Medium 2500 tokens, High 6000, Max 12000). Past it with no answer started, the stream is cut and the model is asked again with thinking off, from the notes so far; the same retry covers a reply that used the whole output cap thinking. The output cap is now the budget plus 8192, not a flat 16384.
- **Prompts.** `ui.md`: a diagram only when asked for or when a flow really cannot be followed in words, at most one, written once and never drafted in thinking. `base.md`: think briefly, decide once, do not write the answer inside the thinking.
- **Skeleton and one diagram (`src/core/markdown.js`, `diagram.css`).** While a diagram streams, a still skeleton (boxes and links, caption) shows instead of code; if a reply holds more than one diagram, only the last is drawn.

Measured through the restarted server (before to after): images question 125 s to 39 s, transformer question empty reply at 186 s to 23 s, "how does a CPU execute instructions" 22 s, photosynthesis 11 s, HTTPS 23 s, no diagrams in any of them and no second-guessing words in the thinking; "draw me a diagram of..." gave exactly one diagram (52 s). Effort Low on the images question: 7 s, no thinking; High: 47 s, 4.1k thinking tokens.
