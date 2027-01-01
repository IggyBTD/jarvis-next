# Deleting local mode: what moved, what goes, what stays

Done. The list below is what it was deleted by. What the list did not have, or had wrong:

- Retry, Edit, `/rewind`, `/branch`, Duplicate, `/btw` and `/compact` got server routes (`server/core/chat-edit.js`) and are
  connected. A picture of a cut message comes back through `GET /api/conversations/<id>/images/<name>`.
- The Overview's Changes card, the file tree of its Environment card and the floating diff and approval panels showed only
  local work. They went, with `cli-page.js`, `tool-cards.js`, `diff.js` and `voice-wave.js`. The task checklist is drawn by
  `panel-tasks.js`.
- The mic button of the composer (and Ctrl+M) opened the local microphone. It now talks to the server, as Ctrl+Space does.
- The Code page's model counts came from the local client. They are now noted when a reply ends.
- "Export as Markdown" of another chat needed the desktop app. Like `/export` it now copies to the clipboard.
- `tools/ui-checks` (all but `sidecar-start.mjs`) and `scripts/versions.mjs` with `tools/versions` drove the desktop app.
- `data-tauri-drag-region` stays: the strips of `window/` are marked with it.
- Still naming Tauri, on purpose: the origins the voice sidecar accepts, and `scripts/launch-old.js`, which starts the old
  JARVIS project.

Local mode is the app without the server: the page talks to LM Studio itself and uses the Tauri backend (`src-tauri`). RV-43 says it
is to be deleted. This is the list to delete by.

Local mode only works inside the Tauri app (`npm run tauri dev`, which `scripts/jarvis.ps1` starts, or a Tauri build). A page the
server serves cannot run it: its CSP lets it reach only the server, and it has no Tauri backend. The "JARVIS NEXT" shortcut
(`scripts/launch-app.js`) opens the served page in `window/`.

## Do these first

1. The server must be the default. `src/core/server-link.js` starts with `enabled: false`; only a page with a token switches it on.
   Every `serverMode()` branch that falls through to local code needs a "not connected" answer instead.
2. `scripts/jarvis.ps1` starts `npm run tauri dev` and lists ports 5174 and 8766. Point it at `scripts/launch-app.js`.
3. Local data is not migrated: chats in `data/sessions/`, the memory vault `memory/` (memories and habits), the personalisation text
   kept in the browser's storage, rules in `data/agent/permissions.local.json`, the log `data/agent/audit.jsonl`. The server keeps
   its own (`data/conversations/`, `data/memory/`, `data/profile.md`, `data/audit/`). Deleting code leaves those files on disk.

## Tools (config/actions.json)

| Local tool | On the server | State |
|---|---|---|
| `use_skill` | `use_skill` (`server/core/skills.js`), `/name task` | moved now |
| `web_search`, `web_fetch` | same names (`server/core/web-tools.js`) | moved now |
| `browser_goto`, `browser_text`, `browser_click`, `browser_type`, `browser_scroll` | `browser_*` (guarded browser) | already there |
| `set_tasks` | `set_tasks` | already there |
| `read_file`, `search_files`, `list_dir` | `read_document`, `search_text`, `find_files` (the three old names are switched off) | already there |
| `edit_file`, `write_file` | same names, inside `config/server/files.json` roots, data file types only | already there, narrower |
| `run_command` | none. `agent_task` (coding agent), `run_user_script`, `run_shortcut` | dropped: the server gives the model no raw shell |
| `submit_plan` | the Plan permission mode (changes nothing). No plan card with approve and reject | dropped |
| `run_routine` | `lock_screen`, `game_mode_on`, `game_mode_off`, `open_app` | covered, see below |
| `switch_model` | the model menu only | dropped |
| `open_whiteboard`, `close_whiteboard`, `open_panel`, `close_panel`, `open_system_panel` | artifacts in replies, the panel tabs | dropped |

**Routines** (`config/routines.json`, not moved). The four routines are reachable by asking: lock screen, game mode (high performance
plan, Game Mode, closes the apps in `workspaces.json`), balanced mode, open Steam. What is lost: a typed phrase running at once with
no model loaded, and game mode unloading the model to free the GPU (step `unload_model`). "Show JARVIS a task" and the memory's own
phrases ("when I say ... ") cover routines of his own, through the model. An unload step would be a new server action.

## Slash commands (src/core/commands.js)

Commands run in the window. With the server on, many still call local code.

| Command | With the server | State |
|---|---|---|
| `/clear /new /copy /stop /attach /attachments /detach /think /plan /tasks /clip /jarvis /help /keys /time /date /reload /artifacts /open /whiteboard /panels` | work | stay |
| `/sessions /resume /rename` | work (the server's chats) | stay |
| `/export` | copies to the clipboard when there is no Tauri | stays; saving to a file is lost |
| `/skills`, `/<skill> task` | work (names come with the `state` message) | moved now |
| `/skill` | only a hint | stays |
| `/retry`, `/rewind`, `/branch`, the Edit and Retry buttons | answer "needs local mode" | **missing.** The server only adds to a chat. Needs a server route that cuts or copies one. Undo of a file change from a reply goes with rewind |
| `/btw` | answers "needs local mode" | **missing** (a one-off model call with the chat, not stored) |
| `/compact`, `/context` | the server leaves out the oldest messages itself; `/context` is a local estimate | **summarising old messages is missing** |
| `/remember /memories /forget /memory` | call the Rust vault | delete: say it in words (tools `remember`, `forget`, `list_memories`, `recall`), or the Memory page |
| `/habit /habits /habit+ /habit- /unhabit /promote` | call the Rust vault | delete: habits are a memory kind on the server, no confidence scores |
| `/permissions` | reads local rules | delete: `config/server/policy.json` and the permission modes. No per-command "Always allow" |
| `/audit` | reads the local log | delete or point at `/api/audit` (the Server tab shows it) |
| `/hooks` | `config/hooks.json`, which is empty | delete: no hooks on the server |
| `/project` | calls the Rust agent | delete or point at `/api/project` (the Environment card picks the folder) |
| `/mode /modes /model /status` | name the local presets | delete or read the server's health; the model menu does the job |
| `/voice /voices /speak /speed /ping /lang` | set the local voice only (`/speak stop` also stops the server's) | delete: server voice is set in `config/server/voice.json`. Choosing a voice, its speed and the thinking note from the chat are lost |
| F8 and F9 talk keys (not a command, `voice.js`) | server voice is Ctrl+Space (`server-voice.js`) | dropped; fix `src/core/shortcuts.js` |

## Settings, pages, background

| Local feature | Server | State |
|---|---|---|
| Internet switch (composer plus menu) | sent as `web: false` with a typed message; `web_search` and `web_fetch` are then not offered | moved now. The browser tools never followed it on the server. The phone has no switch; a new chat begun by voice has the web on |
| Project instructions (Projects page) | in the prompt of the project's chats | moved now |
| `JARVIS.md`, `CLAUDE.md`, `AGENTS.md` of the project folder in the prompt (`project-instructions.js`) | the coding agent reads its own file; the chat model does not | **missing**, not moved: a file of a cloned repository would be trusted like the prompt. The owner decides |
| Skills folder | same folder | moved now. `/skills reload` is not needed: the folder is read when used, the list in the app when it reconnects |
| Saved chats, automatic names | `data/conversations`, `server/core/chat-names.js` | already there |
| Memory and habits added to each turn | `server/memory` | already there |
| Personalisation text | `data/profile.md`, Settings | already there |
| Telemetry (`telemetry.rs`) | `server/telemetry` (LibreHardwareMonitor) | already there |
| Voice | `server/voice` with the engines of `sidecars/voice` | already there |
| Browser and OSINT sidecar (`sidecars/browser`) | `sidecars/browser-guard`, `server/osint` | already there |
| Actions audit, approvals | `server/core/audit-log.js`, `gate.js` | already there |
| Wake the PC button (`wol.rs`) | only the Tauri build could send the packet | dropped; `scripts/wake.js` and the Mac launcher wake it |
| Native save dialog for artifacts, webview zoom, window buttons | browser fallbacks, `window.ipc` of `window/` | already there |

## Tauri commands (src-tauri/src/lib.rs)

`telemetry` -> server telemetry. `memory`, `instincts` -> `server/memory`. `sessions` (and `skills_list`) -> server conversations and
`server/core/skills.js`. `voice`, `browser` only start sidecars -> `scripts/start-services.js`, the agent. `agent` (files, shell,
rules, audit) -> the agents and the router. `os_actions` -> agent actions (not `unload_model`). `web` -> `server/core/web-tools.js`.
`wol` -> `scripts/wake.js`. `open` (sign-in pages) -> the window opens links in the default browser.

## Files that can be deleted

Outright:

- `src-tauri/`, **except `src-tauri/icons/`** (see below). With it `tests/unit/sec-b-injection.test.js`'s check of `tauri.conf.json`.
- `sidecars/browser/`, and the `browser` script in `package.json` (keep `playwright`: the guard uses it).
- `config/actions.json`, `permissions.json`, `blocked-commands.json`, `hooks.json`, `routines.json`, `memory.json`, `models.json`,
  `system-prompt.md` (after the imports below; `config/voice.json.bak*` too).
- `package.json`: `@tauri-apps/api`, `plugin-dialog`, `plugin-fs`, `cli`, the `tauri` script.

After their imports are removed from modules that stay:

| Module in src/core | Imported by (that stays) |
|---|---|
| `llm-client.js` | `chat-ui`, `commands`, `usage`, `jarvis-activity`, `shell`, `panel-llm`, `model-panel`, `dock-ui` |
| `actions.js`, then `action-runner.js`, `permissions.js`, `hooks.js`, `routines.js`, `audit.js`, `tool-calls.js` | `chat-ui`, `commands` |
| `agent-client.js` | `chat-ui`, `commands`, `cli-page` (its file tree) |
| `memory-client.js` | `chat-ui`, `commands` |
| `voice.js`, then `voice-client.js`, `pcm-worklet.js`, `thinking-tone.js` | `chat-ui` (`bindChat`, `beginTurn`), `commands`, `jarvis-mode` |
| `context-manager.js` | `chat-ui` (also `llm-client`) |
| `project-instructions.js` | `chat-ui` |

Also remove `personal.js`'s local half and the local prompt in `prompts-settings.js`, and the Tauri branches in `telemetry-view`,
`sessions`, `browser-client`, `server-link` (`wakePc`), `pages-accounts`, `whiteboard`, `zoom`, `window-controls`, `native-chrome`.

Tests that go or change with them: `tools/tests/actions.test.mjs`, `agent-permissions.test.mjs`, `workflow.test.mjs`,
`sessions.test.mjs` (in part), `tests/unit/rv-local-permissions.test.js`, `rv-voice-mic.test.js` (in part), `p37-character.test.js`
(its check of `config/system-prompt.md`), and `tests/browser` tests that drive a fake LM Studio from the page.

## Must stay (easy to delete by mistake)

- `src-tauri/icons/`: `window/build.rs`, `scripts/make-shortcut.js`, `make-icon.js`, `make-mac-bundle.js`. Move it only with those.
- `config/web.json` (the server reads `searxng` from it), `config/voice.json` (`sidecars/voice`, `scripts/start-services.js`),
  `config/osint-watch.json`, `config/server/`.
- `sidecars/voice/` (the server's speech engines, and `language.mjs` is imported by `server/voice/session.js`),
  `sidecars/browser-guard/` (`server/core/web-tools.js` imports `guard.js`).
- `skills/`, `shared/skill-file.js`, a slim `src/core/skills.js` (the names for the "/" menu).
- `shared/command-scope.js`, `shared/destructive.js`, and in `src/core`: `diff.js` (tool cards), `tool-router.js` of `src/core` (artifacts; the
  phone uses it), `work-state.js`, `switches.js`, `sessions.js`, `projects.js`, `tool-cards.js`.

## Classic page and Intel page

They need nothing from `sidecars/browser` once the server is on. The Playwright tab goes through `/api/browser/*`
(`sidecars/browser-guard`) or `window/`'s own tabs; the globe's aircraft, watch list and OpenSky login through `/api/osint/*`
(`server/osint/opensky.js`, `config/osint-watch.json`, `data/opensky.json`); ships go from the page to aisstream.io. Keep
`browser-client.js` (server half), `browser-view.js`, `intel-page.js`, `intel-tabs.js`, `osint-map.js`, `geo.js`.

## The window (window/)

It needs its own crate, `src-tauri/icons/icon.ico` at build time, `sidecars/browser-guard` at run time (`window-link.js`), and the
served `dist/` (`vite build` of `index.html`, `classic.html`, `mobile.html`, `mobile-classic.html`). Nothing else of `src-tauri`.
