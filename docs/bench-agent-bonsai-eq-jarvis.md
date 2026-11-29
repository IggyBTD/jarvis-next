# Agent benchmark (OpenCode 1.19.1) 2026-11-29

| Variant | Mean score /100 | Fully passed | Mean seconds per task | Mean requests | Mean tool calls | Mean completion tokens | Mean thinking tokens | Timeouts |
|---|---|---|---|---|---|---|---|---|
| qwen-eq | **99.0** | 5/6 | 294 | 32.3 | 34.5 | 11557 | 0 | 1 |
| bonsai-eq | **100.0** | 6/6 | 176 | 68.7 | 68.8 | 10896 | 0 | 0 |

Per run:
- qwen-eq, audit-chain: 13/13 tests, 42 s
- qwen-eq, cron-schedule: 15/16 tests, 900 s (timed out)
- qwen-eq, router-policy: 15/15 tests, 600 s
- qwen-eq, audit-chain: 13/13 tests, 37 s
- qwen-eq, cron-schedule: 16/16 tests, 82 s
- qwen-eq, router-policy: 15/15 tests, 103 s
- bonsai-eq, audit-chain: 13/13 tests, 24 s
- bonsai-eq, cron-schedule: 16/16 tests, 472 s
- bonsai-eq, router-policy: 15/15 tests, 68 s
- bonsai-eq, audit-chain: 13/13 tests, 23 s
- bonsai-eq, cron-schedule: 16/16 tests, 407 s
- bonsai-eq, router-policy: 15/15 tests, 64 s
