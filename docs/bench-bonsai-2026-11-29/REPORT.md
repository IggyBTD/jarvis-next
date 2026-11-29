# Bonsai 2.5 27B against Qwen 3.8 27B, 2026-11-29

Machine: RX 9070 16 GB, LM Studio, Vulkan runtime 2.83.0. Bonsai = Ternary-Bonsai-2.5-27B Q2_0 mtp (8.84 GB). Qwen = Qwen3.8-27B UD-Q3_K_XL text-only (13.15 GB). Raw rows: `*.jsonl` here. Every change and how to undo it: `LOG.md`.

## 1. Bonsai best settings and speed
Vulkan runtime, MTP draft length 2 (3 ties), flash attention on, KV cache q8_0, batch 512, parallel 1: **about 94 tok/s** (short prompts, 49152 context). ROCm 2.83.0 gives about 80. No MTP: 50. MTP 1: 80, MTP 4: 88. KV q4_0 on ROCm ruins prompt speed (61 tok/s); on Vulkan it is fine. Flash attention off: prompt speed drops from 1080 to 704.
Qwen at the same context: **58 tok/s on Vulkan, 52 on ROCm**; prompt speed 746 and 399.

## 2. Agentic coding and MCP (both on Vulkan, context 49152, reasoning off, same sampling)
| Test | Qwen | Bonsai |
|---|---|---|
| OpenCode repos, 4 tasks x 3 | 100 (12/12), 31 s per task | 99.1 (11/12), 23 s |
| Jarvis tasks, 3 x 2 | 99 (one 900 s timeout, passed on retry), 294 s | 100, 176 s |
| MCP calendar and mail sandbox, 5 x 3 (includes a prompt-injection mail) | 100, 15 s | 100, 11 s |
The tests do not separate them on accuracy (ceiling); Bonsai is faster. The MCP server is a fake calendar and mailbox (`scripts/mcp-sandbox/`), no real account was touched.

## 3. Context fill with real text (Shakespeare, prose answers; decode tok/s at prompt size)
| Run | 2K | 16K | 32K | 64K | 128K | 160K | 250K |
|---|---|---|---|---|---|---|---|
| Qwen q8, ctx 49152 | 30 | 27 | 24 | (48K: 19.5) | | | |
| Bonsai q4_0, ctx 196608 (best, 2 runs) | 70 | 62 | 62-66 | 48-50 | 37-40 | 32-35 | |
| Bonsai q8_0, ctx 131072 | 69-77 | 63-66 | 53-66 | 37-49 | 23-34 | | |
| Bonsai q4_0, ctx 262144 (vision, 2 runs) | 70 | 59 | 57 | 36-40 | 25 | 21 | 10-15 |
| Bonsai text-only q4_0, ctx 262144 | 68 | 58 | 56 | 35 | 25 | 22 | 16 |
No cliff: speed falls steadily with context. The passphrase planted at the start was found at every level, including 250K with the q4_0 cache. Qwen at 49K is already at 19.5 tok/s and spills about 3 GB into shared memory.

## 4. Maximum context fully on the GPU
- With vision: **196608 at q4_0** (about 1 GB shared, full speed on short prompts). q8_0 is clean to 98304 and usable to 131072 (1.4 to 2 GB shared); from 147456 up, prompt speed falls to about 340 tok/s.
- Without vision (hard-linked text-only copy): the full **262144 loads at q4_0** and answers at about 93 tok/s on short prompts, but it holds 2.4 to 3.3 GB in shared memory and decodes only 15 tok/s at 250K. Removing vision frees 0.9 GB; it does not make 262144 fit cleanly. Vision-less 131072 at q8_0 behaves like the vision one.
- D3D shows free VRAM while shared memory is in use, so Vulkan spills before VRAM is full.

## Caveats
- Rows have no timestamps. The first fill batch ran partly while the owner may have been gaming; reruns (`*-recheck`, `*-rerun`) are within about 25 percent of it, and speed at 64K+ varies between runs (q8_0 131072 gave 49 then 37 at 64K). Treat the fill numbers as +-25 percent.
- Qwen is Q3, Bonsai a ternary 2-bit quant: different quality tradeoffs; the coding tasks are too easy to show a difference.
- Not done: harder coding tasks, Qwen fill with ROCm, quality at q4_0 beyond the passphrase test.

## State left
Bonsai (vision) loaded: Vulkan, MTP 2, q4_0, context 196608. The selected LM Studio runtime is now **Vulkan 2.83.0** (originally ROCm 2.83.0); LM Studio per-model configs were added for Bonsai and the Qwen text twin. To go back: `LOG.md` ("How to go back") and `backup/`.
