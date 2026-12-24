# Thinking only where it is needed, and greetings, 2026-12-24 (second round)

Follows docs/overthinking-2026-12-24.md, whose gains did not show in daily use: its test had no personalisation, notes, full tool list or small talk. `scripts/bench-think.mjs` now runs the server's own chat loop and prompt with a made-up person and notes, all tools (answered from a script, nothing is run) and the time note, on the loaded Bonsai, effort Medium, giving way to anyone else. Before is commit 8532d1d.

## What was done

- **A think only where the message needs one** (`shared/think-need.js`, no model asked). Greetings, one clear action and simple facts: none. Sums, conditions, why, how, compare, plan, code, a file or picture, a correction: up to 1500 tokens (was 2500). In doubt, and at most this when spoken: 600. A failed tool or a fifth step gives 600 back. High and Max always think, Low never.
- **The time in full** ("Thursday 24 December, 12:53 in the afternoon"), and for an easy message the reply's language by name, because without a think he slipped into English after Spanish and French.
- **Small talk gets another note than the time**: the part of the day, a length, and one true thing about himself to be dry about, drawn at random (`WIT` in prompt-builder.js). Given the clock he joked about the clock, whatever the character text said.
- **Character text**: the joke about the hour is gone from the examples, humour is frequent but short and about the situation, no service phrases.
- Taken out again: "do not examine an ordinary request for harm". With it he said "walk" to the car wash question in 2 of 5 runs, without it in 0 of 4 (before: 0 of 3).

## Numbers

| Messages | | Right | Thinking tokens, mean (median) | First word, median |
|---|---|---|---|---|
| 20 daily | before | 19 | 307 (131) | 7.0 s |
| | after | 20 | 0 | 0.8 s |
| 12 greetings, twice | before | 7 of 24 acceptable | 155 (118) | 2.3 s |
| | after | 24 of 24 | 0 | 0.7 s |
| 16 trap questions | before | 16 | 310 | 7.6 s |
| | after, two runs | 15, 16 | 228, 442 | 7.9, 6.6 s |
| 7 tool, then judge | before, twice | 14 of 14 | 347 (265) | 5.3 s |
| | after | 7 | 313 (189) | 7.4 s |
| 6 spoken sums and times | before | 4 | 0 | 5.0 s |
| | after, two runs | 5, 6 | 293, 220 | 15.1, 3.8 s |

So the gain is in the messages that no longer think. Where he does think he thinks about as long as before. "Acceptable" for a greeting: at most 22 words, no clock, no date, no offer of service. The one trap lost was the car wash, with the line that was taken out again.

Seconds are only roughly comparable: other requests shared the model during the first runs.

The level is written into the system prompt by the model's template only for its longest and lowest levels, not for medium or none. So Medium can switch thinking on and off without a re-read: the second message of a chat starts in 0.64 to 0.81 s after either kind, before and after. Changing the chip to or from Max does change the start of the prompt and costs one full re-read.

## Judged easy and answered wrong

- "what is the date a week from today" (said 1 January), "rappelle-moi la veille de mon examen" (a reminder in January 2026, in the past). Relative dates now get a short think in all three languages, and both came right. The same in Spanish ("la víspera") still took the wrong year with a think; `set_reminder` itself refuses a time that has passed.
- "ouvre le site du Monde": not the thinking. "site" did not bring the browser tools; it does now.
- "remind me an hour ahead of the dentist": the calendar tools were not offered. Open.

## Limits

One run of most questions, two of greetings and jobs. The decision is word lists: a hard question in easy words is answered without a think. A mistake seen in use goes into `tests/unit/p35-think-need.test.js`. A file that cannot be found still sends him through ten or more steps, before and after.
