# Change log for the Bonsai / Qwen benchmark (2026-11-29)

Everything below was changed by Claude while the owner was away. Originals are in `backup/` (LM Studio per-model configs, LM Studio settings.json, mcp.json, config/server/models.json, data/active-model.json, `lms ps`, runtime list).

State before: nothing loaded in LM Studio (earlier `qwen3.8-27b-text`, context 49408, parallel 4, MTP on, kv q8_0). Selected runtime llama.cpp-win-x86_64-amd-rocm-avx2@2.83.0. data/active-model.json = {"model":"qwen3.8-27b","vision":false,"context":49408}.

## How to go back
- LM Studio per-model configs: copy `backup/lmstudio-model-configs/*` over `~/.lmstudio/.internal/user-concrete-model-default-config/` (files I added there are listed below; delete them).
- Runtime: `lms runtime select llama.cpp-win-x86_64-amd-rocm-avx2@2.83.0`.
- Reload Qwen as before: `lms load qwen3.8-27b-text -c 49408 --gpu max -y --speculative-draft-mtp --speculative-draft-max-tokens 2`.

## Changes
- 13:50 added hard link `~/.lmstudio/models/prism-ml/Ternary-Bonsai-2.5-27B-text-GGUF/Ternary-Bonsai-2.5-27B-Q2_0-mtp.gguf` (Bonsai without the vision file, no extra disk; delete the folder to remove it).
- 13:50 added scripts/bench-bonsai.mjs (speed sweep). It writes LM Studio per-model configs for Bonsai (and the Qwen text twin) under `prism-ml/` and `unsloth/Qwen3.8-27B-text-GGUF/`.
- 14:05 sweep 1 (Bonsai, context 49152, kv q8_0, parallel 1): MTP draft length 0/1/2/3/4/6 -> 50.2/70.9/82.1/73.2/66.9/64.9 tok/s (median of 4 prompts). 2 is best (the same as Qwen's).
- 14:12 sweep 2 started: kv f16/q4_0, flash attention off, batch 256/1024/2048, parallel 4, draft probability threshold, Vulkan and older ROCm runtime. NOTE: sweep 2 switches the selected runtime (vulkan, rocm 2.82); the script reselects ROCm 2.83.0 for every other variant, and the final state is restored at the end.
- 14:12 scripts/bench-agent.js edited: env OPENCODE_DISABLE_CLAUDE_CODE=1 for runs, optional `mcp` config and `grade(dir)` per task, loadVariant() export, new variants qwen-eq, bonsai-eq, bonsai-eq-text. Added scripts/mcp-sandbox/server.mjs, scripts/bench-mcp-tasks.mjs, scripts/bench-progress.mjs (http://127.0.0.1:7499).
- 14:20 downloaded data/bench-corpus/shakespeare.txt (5.4 MB, public domain, from ocw.mit.edu) for the context-fill test (git-ignored under data/). Delete to remove.
- 14:35 sweep 2 result (ROCm 2.83.0, ctx 49152, medians of 8 samples; noise is about +-5): base MTP2 77.6, kv f16 82.6, kv q4_0 76.2 but prompt processing collapses to 61 tok/s (never use), batch 256/1024/2048 79.8/76.1/81.2, parallel 4 84.8, MTP threshold 0.5 80.7, **Vulkan 2.83.0 98.9**, ROCm 2.82 83.0. Flash attention off failed (needs kv f16); retried in sweep 3.
- 14:35 sweep 2 left the selected runtime at llama.cpp-win-x86_64-amd-rocm-avx2@2.82.0. Sweep 3 selects Vulkan. The runtime is restored to the original (ROCm 2.83.0) at the end unless the report says Vulkan is better for you.
- 15:20 sweep 3 (Vulkan 2.83.0, ctx 49152, 3 repeats) and a 5-repeat final: **Bonsai peaks at about 94 tok/s mean (medians 93 to 97) with MTP 2 or 3 (a tie), flash attention on, kv q8_0, batch 512, parallel 1**. kv f16 and q4_0, batch 1024/2048, parallel 4 are all inside the noise (+-5); MTP 1 is 80, MTP 4 is 88, threshold 0.5 is 88, flash attention off drops prompt speed from 1080 to 704 tok/s. kv q4_0 on Vulkan is fine for speed and uses 0.75 GB less. **Chosen: Vulkan, MTP 2, q8_0** (ROCm 2.83.0 gives about 78 to 83).
- 15:40 started the agentic runs: qwen-eq and bonsai-eq (both Vulkan 2.83.0, MTP 2, kv q8_0, parallel 1, context 49152, reasoning off, temperature 0.3), OpenCode repos x3, Jarvis tasks x2, MCP sandbox x3. Logs: docs/bench-bonsai-2026-11-29/{coding,jarvis,mcp}.jsonl and bench-agent-bonsai-eq-*.md
- 17:40 agentic runs finished (Vulkan, ctx 49152, same sampling). OpenCode repos: Qwen 100 (12/12, 31 s per task), Bonsai 99.1 (11/12, 23 s). Jarvis tasks: Qwen 99 (one 900 s timeout on cron-schedule, passed in 82 s on the retry; mean 294 s), Bonsai 100 (mean 176 s). MCP sandbox (calendar/mail, includes a prompt-injection mail): both 100, 15 s against 11 s per task. The tasks do not separate the two; speed does.
- 17:41 context fit started: Bonsai (with the vision file) on Vulkan, kv q8_0 at 98304..196608, then kv q4_0 at 196608 and 262144.
- 18:00 context fit (Bonsai with vision file, Vulkan, MTP 2, short-prompt speed): kv q8_0: 98304 -> 95 tok/s (GPU 13.7 GB, 0.5 GB shared); 131072 -> 95 (14.0 GB, 1.4 GB shared); 147456, 163840, 196608 -> 71 tok/s and prompt speed 339 (shared memory 1.7 to 3.6 GB: spilled). kv q4_0: 196608 -> 98.6 tok/s (14.4 GB, 0.7 GB shared); 262144 (the model's maximum) -> 98 tok/s (14.0 GB, 2.7 GB shared). Short prompts only: the fill test shows what happens once the context is actually used.
- 18:01 started fill tests: q8_0 at 131072, q4_0 at 196608, q4_0 at 262144.
- 16:14 (PC clock) PAUSED by the owner: they were gaming (Fortnite), which skews speed numbers. All benchmark scripts were stopped. Treat the last 20 minutes before this point as invalid: the `bonsai-q4-262144` fill rows in context-fill.jsonl (and the partial `qwen-q8-49152` fill that had just started) must be rerun. Rows have no timestamps, so rows of earlier runs (speed sweeps, coding, Jarvis, MCP, fit, `bonsai-q8-131072`, `bonsai-q4-196608`) are kept but the fill speeds should be re-checked with the machine idle if they look off.
- LM Studio holds qwen3.8-27b-text (ctx 49152, Vulkan runtime selected) at the pause; nothing is running.
- 16:20 RESUMED by the owner. Reruns use new tags: qwen-q8-49152, then Bonsai text-only fit, then fills.
- 16:30 Qwen fill rerun (ctx 49152, q8_0, Vulkan, MTP 2): decode 30.5 tok/s at 2K, 28.8 at 8K, 27.4 at 16K, 24.3 at 33K, 19.5 at 47.6K; needle found every time; GPU 13.1 GB dedicated + 3.1 GB shared (spilling). Bonsai text-only fit (Vulkan, MTP 2, short-prompt speed): q8_0 131072 90.8 tok/s (shared 1.1 GB), 163840 96.3 (2.3 GB), 196608 97.8 (3.7 GB); q4_0 229376 92.0 (1.7 GB), 262144 92.9 (2.4 GB).
- 16:31 started the second fill batch: text-only q4_0 262144, text-only q8_0 131072, vision q4_0 262144 rerun (sparser levels, same text).
- 17:05 Reproducibility check: the second fill batch (16:31 on, PC idle, GPU 2860 MHz, 54 C, no throttling) shows lower decode at 65K+ than the first batch (about 36 against 50 tok/s at 65K), at equal settings. D3D shows 2 GB of dedicated VRAM free while 3.5 GB sits in shared memory, so Vulkan places part of the buffers in shared memory before VRAM is full. Rerunning vision q8 131072 and vision q4 196608 to see which batch is typical (tags *-recheck).
- 2026-11-29 downloaded the LoRA (AtomicChat/Ternary-Bonsai-2.5-27B-Uncensored-LoRA-GGUF, Ternary-Bonsai-2.5-27B-Uncensored-LoRA.gguf, 8.67 MB, Apache-2.0) to data/lora/ (git-ignored), with its README and LICENSE. Delete data/lora to remove.
- 2026-11-29 (evening) JARVIS Next now uses Bonsai instead of Qwen 3.8 27B UD: config/server/models.json (modelId and profile `ternary-bonsai-2.5-27b`, default context 98304, vision-off twin 131072), config/models.json (coding and visual presets), shared/shown-models.js (switcher list), index.html and classic.html (menu button), src/core/shortcuts.js, chat-ui.js comment, data/active-model.json. The abliterated Qwen stays. Go back: `git checkout config/models.json config/server/models.json shared/shown-models.js index.html classic.html src/core/shortcuts.js src/core/chat-ui.js` and set data/active-model.json to {"model":"qwen3.8-27b","vision":false,"context":49408}. The Jarvis server must be restarted to read the new config.
- Bonsai LM Studio configs set to: Vulkan, MTP 2, kv q8_0, flash attention on, parallel 1 (vision 98304, text-only twin 131072). Browser tests tests/browser/{ui-server,mobile,ui-shell}.test.js still pin the old Qwen names and sizes and fail until updated.

## 2026-12-14: physical batch size (ubatch)

Bonsai vision-off, 131072 context, MTP 2, q8_0, Vulkan 2.86.1, about 16k-token prompts, median of 3. Saved config restored afterwards; nothing changed in the app.

| physical batch | prompt tok/s | decode tok/s (one reply) | GPU dedicated + shared GB |
|---|---|---|---|
| 256 | 999 | 87 | 14.33 + 0.98 |
| 512 (default, first run) | 1064 | 85 | 14.58 + 1.13 |
| 512 (again) | 1042 | 92 | 14.61 + 1.18 |
| 1024 | 1063 | 90 | 15.11 + 1.48 |
| 2048 | 467 | 76 | 15.17 + 3.04 |

Result: keep the default. 1024 gains nothing and uses more memory; 2048 spills into shared memory and halves prompt speed.
`scripts/bench-bonsai.mjs` variants now accept `ubatch`.
