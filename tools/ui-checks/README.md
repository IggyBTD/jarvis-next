# UI checks

The scripts that drove the app without the server (stand-ins for Tauri and for LM Studio) went with it. The browser tests in
`tests/browser` check the interface against a fake server and model.

| Script | What it does |
|---|---|
| `sidecar-start.mjs` | Speech sidecar: time until the recognizer and the synthesizer are ready. |

## Model comparison

`tools/model-compare/compare.cjs <out.json> <modelKey>...` runs the same five tasks on local LM Studio models (two Python functions with hidden tests, a to-do app driven in headless Chrome, a shell command, a concept explanation with a keyword rubric) and records time, tokens and tokens per second. Env: `TASKS=...`, `CTX=32768` (both models are loaded at that context; LM Studio's default cuts long thinking off), `RESTORE=<key>`. A background command is stopped after 10 minutes, so run the long Python tasks as separate commands; results merge into the output file after each task. Model-written shell commands are never executed.
