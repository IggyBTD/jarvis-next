# JARVIS's character, saved versions

- `2026-12-24-preferred/`: the voice the owner wants ("it sounds more poetic and wise, and that's what I look for in JARVIS, comfort"). The Character part here is the reference: change it only when the owner asks, and compare replies side by side first (`node scripts/bench-character.mjs --prompts <folder> --set owner --out x.jsonl`).
- `2026-12-25-replaced/`: the version of one day that he disliked: strict rules for each kind of message, "you are an AI and say so, briefly and dryly". Kept for comparison only.

What made the difference, on the same question ("do you ever have emotion or feeling as an LLM"):

- wanted: "Honestly, sir: I don't know, and I'll not flatter you with either answer. [...] I cannot rule out experience, and I cannot claim it."
- not wanted: "No, sir. I don't have emotions or feelings [...] that's a linguistic pattern, not a felt state."
