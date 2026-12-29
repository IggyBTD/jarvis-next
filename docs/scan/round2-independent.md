# Review round 2 (independent, 2026-12-28)

Reviewer: a session that did not write this code. Base: 67d3632, branch wip/scan. Unlike `scripts/scan-prompt.md` asks, the owner's task for this round was to fix the clear bugs too, so most findings are closed. Every fix has a test in `tests/unit/scan-round2.test.js` that was run without the fix (fails) and with it (passes).

## Fixed

| Severity | Where | What | Commit |
|---|---|---|---|
| medium | server/core/conversations.js finish() | A stopped or crashed round could leave a tool call without a result when an earlier round had the same call id. Inline calls always get `call_inline_0`, so it is the normal case there. The model server can then refuse the whole chat from then on. | 6dfb483 |
| medium | src/core/projects.js pull() | A project made, edited or deleted while the server was away was undone by the server's list on reconnect; the same when another list arrived within the 300 ms before the save went out. | 686cbea |
| medium | server/accounts/*.js, server/core/reminders.js | A list file that was locked for a moment (virus scanner on Windows) or damaged was read as empty and written back: all accounts or reminders gone. | d472287 |
| medium | server/memory/tools.js forget, server/api/ws.js action.invoke | Lock bypass: a locked window could send `forget` with a common word and got up to five memories back as text, private ones included. | 12cd694 |
| medium | server/core/prompt-builder.js build() | A computer that did not answer once (the server starts before its agent) stayed "could not be reached" with guessed facts in every prompt until a restart or a target switch. | b272f6e |
| medium | server/core/audit-log.js | A write that failed half way (full disk), or a last line that lost only its line end, made the next entry run on in the same line: the chain was broken for good. The repair now shortens the file in place instead of writing it anew. | a8a8eda |
| medium | agent/sidecars/opencode-manager.js spawnOnce() | OpenCode was called ready before its event stream was open, so a permission question asked at once was heard by nobody. Also why p6b-verify failed now and then (4 of 8 runs under load before, 0 of 10 after). | 6d035f7 |
| medium | server/digest/pipeline.js | The digest called everything that is not today "Tomorrow": the day after tomorrow, and a trip that began days ago. | 1792844 |
| medium | server/memory/settle.js resolveDay() | "tomorrow at 9.05" was noted as the 9th of May, "tomorrow at 5.30" as no day. | 4ad2f5a |
| medium | src/core/outbox.js | With the browser storage full, a message was not found again when it was refused: the words were lost. | 74e7a09 |
| low | server/core/scheduler.js tick() | After a day on which a daily job failed three times, it got no retry on any later day. | f9560ea |
| low | server/accounts/google-accounts.js, microsoft-accounts.js | A browser that loads the sign-in answer twice turned a login that worked into an error. | ce15056 |
| low | agent/registry/common.js spawnTracked() | `start_dev_server` and `keep_awake` said started, without a process id, when the program does not exist. | e56caeb |
| low | agent/sidecars/claude-manager.js | A letter such as "ñ" that fell on the edge of two pieces of the stream became two broken signs; a program that ended early raised an uncaught EPIPE. | 0f52ffb |
| low | server/core/project-files.js inside() | With a whole drive as the project (D:\) every file was "outside this project". | 8f70826 |
| low | server/core/writes/microsoft.js get() | An all-day Outlook event told as 23:00 UTC of the evening before (the shape day-facts.js already allows for) stood on the approval card one day early. Not seen on the real service. | 1f975ca |
| low | server/core/chat-lock.js who() | After 500 windows the one opened first was forgotten, even when it was the one in use: it locked and lost its own chat. | f662023 |
| low | server/core/day-facts.js | When no calendar answered (network not up yet) that was kept for 15 minutes. | f60f1ee |
| low | server/core/llm-queue.js run() | Every request of the memory keeper left a listener, with the text of the request, on a signal that lives as long as the server. | 13716a9 |
| low | src/core/server-link.js digest.ready | The date of a new digest was overwritten by the date of the last one. | 8f38ca1 |

## Proven, not fixed (another agent's file, or the owner decides)

- **high, fixed after the merge (tests/unit/task-stop.test.js)** `server/core/agent-tasks.js:86` run(): Stop pressed while a coding task is still starting marks it aborted, but run() goes on after its next `await`, makes the session and sends the prompt. OpenCode then works on a task nobody sees as running, without the time limit's record of it, and the next queued task starts beside it. Proof: abort while `GET /doc` is held back; afterwards `POST /session` and `POST /session/s1/prompt_async` are still sent and the state stays `aborted`. Fix: after every await in run() and runClaude(), stop when `t.state` is no longer `running`; abort a session made meanwhile.
- **medium, fixed on 2026-12-29 (C-07)** `server/core/conversations.js` get(): after a crash in the middle of a tool call the chat says "Cancelled before it ran.", also for a mail that may have gone out. The model can then send it again (it still asks first). Proof: a chat file with `writing` and an open `mail_send`. The sentence is read by the app (`resultState` in shared/steps.js) and by the model, so the wording is the owner's: for example "The server stopped; it is not known whether this ran."
- **medium, fixed on 2026-12-29 (MEM-12)** `server/memory/store.js` clear(): "Forget everything" says everything is forgotten, but a chat not yet read by the keeper (younger than ten quiet minutes) is learned afterwards. Proof: after clear() the cursor of such a chat stands at 0 of 1 and its message is not marked. Decision: put every cursor at the end when clearing?
- **low** `server/memory/text.js` ymd() and toDate() use the computer's time zone, `settle.js` the one in schedules.json. Around midnight they name different days when the two differ (a PC taken abroad). Proof: 23:30 UTC on 28 December is the 28th for recall and the 29th for the keeper with TZ=UTC. Nothing happens while Windows is set to Madrid.

## Not proven

- `agent/registry/portable.js` start_dev_server starts `npm.cmd` without a shell. Node refuses that on Windows since 20.12 (`spawn EINVAL`), so the `jarvis` dev command in workspaces.json probably never starts there. Check on the PC; the way out is node with npm-cli.js.
- `agent/registry/win32.js` open_terminal_at and open_editor_at: `Start-Process -ArgumentList` joins its arguments without quotes, so a folder with a space is likely cut. No PowerShell here to try it.
- `agent/registry/common.js` safePath: a root that is a whole drive (`D:\` in files.json) would refuse everything in it, like the Files tab did. It fails closed and files.json has no such root.
- `src/core/outbox.js` settle(): a second tab that reconnects while the first is still sending pictures could give the message back in the wrong tab.
- `src/mobile/artifacts.js` scan() adds the versions of an artifact again each time its chat changed (memory only, seen by reading).

## The 22 tests that fail in this container

None of them shows a bug in the app.

- 14 cancelled (sec-c-remote 8, day-facts 3, p1-core 3): the first test of each group waits for a timer that is `unref()`ed on purpose; nothing else is open, so Node 22 ends the file and cancels the rest. With one extra open timer all 32 tests of those files pass. A weakness of the tests, not of the code.
- 5 in p6-opencode and 1 in sec-a-coding-agent: the agent's system actions (`resolve_paths`, `git_snapshot`) exist for Windows and macOS only and answer `unsupported` on Linux, so the permission bridge asks, or rates the call T3, as it should.
- 1 in p12-bundle: the agent refuses to start as the Windows machine on Linux.
- 1 in project-folder: `\\server\share` is no absolute path on Linux, so the other of two refusals comes.
- `p6b-verify` was not among the 22 but failed in 4 of 8 runs of the untouched code under load; fixed above.

## Not covered

Rust (src-tauri, window), sidecars/browser-guard and sidecars/voice, scripts, the whole of tool-router and opencode-bridge, src/core drawing modules, icons, Christmas, the globe. Nothing was run on Windows, macOS, an iPhone, LM Studio, OpenCode or a real account.

CRITICAL_HIGH_COUNT: 0
