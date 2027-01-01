# Things only you can do

Exact commands are for the PC (PowerShell) unless a line says Mac. Nothing below was run for you. Tick items off as you go.

## 1. First start (PC)
```powershell
cd C:\Users\bethe\Jarvis-Next
npm install
npm run gen-tokens        # creates data\tokens\ui.token, pc.token, mac.token
npm test                  # must be green before anything else
```

## 2. Model on the PC
1. Install LM Studio 0.4.14 or newer, or `llama-server`. Load Qwen3.8-27B at Q4. Keep it bound to localhost:1234.
2. Set the model alias to `local` (LM Studio: model settings, API identifier) and the context to 65536.
3. Run `npm run bench -- --label "rocm mtp-off" --write` (scripts\bench-model.js) and record the numbers in `docs\benchmarks.md`. Try MTP on and off, ROCm and Vulkan.
4. Confirm the thinking switch works: `node scripts\bench-model.js --check-thinking`. If thinking text still appears, change `thinkingMethod` in `config\server\models.json` to `no_think`.

## 3. Network
1. Install Tailscale on both machines. Set the machine names to `pc` and `mac` (or edit `host` in `config\server\machines.json`).
2. Copy `data\tokens\mac.token` and `data\tokens\ui.token` to the Mac by hand (USB or AirDrop, not iCloud and not chat). Keep them at `~/jarvis/data/tokens/`.
3. Firewall, one command per port, scoped to the Tailscale range. Run in an elevated PowerShell:
```powershell
New-NetFirewallRule -DisplayName "JARVIS server" -Direction Inbound -Protocol TCP -LocalPort 7410 -RemoteAddress 100.64.0.0/10 -Action Allow
```
   On LAN only, use `-RemoteAddress 192.168.0.0/16` (weaker guarantee, see docs\network.md). The PC agent (7421) listens on localhost only and needs no rule.
4. Wake-on-LAN (optional): enable it in BIOS and in the network adapter's Power Management tab, then put the PC's MAC address in `machines.json` (`mac` field of `pc`).

## 4. Google (digest)
1. Google Cloud console: new project, enable Gmail API and Google Calendar API.
2. OAuth consent screen: External, add yourself as a test user, then set Publishing status to **In production** (otherwise refresh tokens die after 7 days). The unverified-app warning is expected for personal use.
3. Credentials: OAuth client ID, type Desktop. Download the JSON to `data\tokens\google-client.json`.
4. `node scripts\google-auth.js` and follow the link. Scopes are read-only (gmail.readonly, calendar.readonly).
4a. A login that ends every 7 days means the project is External and in Testing. Create a new project in Personal mode instead (it cannot be switched later; https://support.google.com/cloud/answer/15549945), make a Desktop client there, replace `data\tokens\google-client.json` and connect again.
4b. Also enable the Google Drive API in the same Cloud project. Settings, Accounts asks for Gmail, Calendar and Drive, for reading and changing. An account connected before 2026-12-22 can only read: press Allow changes next to it. To add text to Google Docs or rows to Sheets, also enable the Google Docs API and the Google Sheets API in that project.
5. Set `JARVIS_TOKEN_KEY` (any long random string) in the environment of the server task. It encrypts the saved Google token.

## 5. Mac
```bash
xcode-select --install
# install Node 22+, then:
git clone <your private remote> ~/jarvis && cd ~/jarvis   # not inside iCloud Desktop or Documents
npm install
node scripts/install.js --os darwin --apply
```
Grant Accessibility, Automation and Microphone (and Screen Recording if you enable `screenshot`) when macOS asks. Then run the Mac action checklist in `docs/setup-mac.md`.

## 6. Install autostart (PC)
```powershell
node scripts\install.js --os win32   # preview; add --apply to register the startup tasks (firewall commands are only printed)
node scripts\doctor.js                                              # pass/fail table
```

## 7. Real-action checks
Each enabled action category is only trusted after you ran it for real:
```powershell
$env:JARVIS_REAL_ACTIONS = "1"; npm run test:real
```
Checklist (tick when verified on that OS): open_app, set_volume/get_volume, lock_screen, game_mode_on/off (check the power plan afterwards), open_workspace, system info set.
Then flip `enabled` to `true` in `config\server\actions.json` one category at a time.

## 8. OpenCode (both machines)
Install the pinned version (see `config\server\policy.json`, `opencode.version`) and run `node scripts/opencode-verify.js` against it. It checks the permission endpoints and that `POST /session/:id/shell` is never needed. Acceptance: "clone this repo and run its tests" in the workspace, every non-allowlisted command asks.

## 9. Voice
The voice sidecar (`sidecars/voice`, port 8765) now serves the OpenAI-style routes the server uses, and `config\server\voice.json` points at it and is enabled. It must be running: the desktop app starts it, a server on its own needs `cd sidecars\voice && node server.mjs`. Still to do: test with a real microphone in English, Spanish and French (Spanish and French were weak when a synthetic voice was the speaker).

## 10. Other decisions
- Decide whether the PC should wake for the 07:00 digest (BIOS wake timer) or stay on.
- Sync method between machines: a private git remote.
- The window: `npm run window` on the PC (Rust); the launcher then uses it instead of Chrome.

## 11. Light Mac setup (the short path)
1. On the PC: `node scripts/make-mac-bundle.js` (makes `dist-mac\jarvis-mac.zip`, about 80 KB) and `node scripts/client-link.js` (the link for the Mac browser; treat it like a password).
2. Move `jarvis-mac.zip` and `data\tokens\mac.token` to the Mac by AirDrop or USB.
3. Paste the prompt in `docs/MAC_PROMPT.md` into Claude Code on the Mac (fill in the PC's address).
4. When it tells you the Mac's address, put it into the PC's `config\server\machines.json` as `machines.mac.host`, then restart the server (`npm run server`).
5. Open the link from step 1 in a browser on the Mac.

## 12. After the security fixes (docs/security-fixes-progress.md)

1. Pair every device and end the old shared token: the six steps under "What changes for you" in docs/security-fixes-progress.md (PIN, desktop, phone, Mac, revoke legacy, delete dist-mac/jarvis-mac-with-tokens.zip).
2. Run OpenCode as its own low-privilege user, so the commands it runs cannot read JARVIS's files or tokens: the plan in docs/security/secrets-design.md section 4 (it needs an administrator). Until then the clean child environment, the T3 patterns and the tripwire (an OpenCode permission answered outside JARVIS stops the task and shows a "Security:" message) are what stands in the way.
3. Check on the real OpenCode 1.19.1 whether its server password can reach it other than through OPENCODE_SERVER_PASSWORD (opencode serve --help, the config schema), and whether its commands inherit that variable. If they do not, write it in docs/decisions.md.

## 13. The vision eye (model switcher)

1. On every PC that runs the server, once: `npm run vision-twin`. It hard-links the 27B's GGUF into a folder without the vision file, so the eye can load the model without vision. Without it the eye shows as on and cannot be switched off.
2. Try it: pick Qwen 3.8 27B, click the eye (the model reloads, about a minute), and watch the context change from 64K to 80K in the model menu. It was tested against a fake LM Studio and read-only against the real one; no model was swapped on the real one.

## 14. The server key (F4-1), once, on both computers

Since 2026-12-28 a computer takes coding work, permission answers and terminals only with the server's signature. The key is made by itself; the Mac gets its public half with the update. No file has to be copied. In this order:

1. PC, PowerShell: restart the server and the agent (restarting the PC does the same):
```powershell
schtasks /End /TN "JARVIS server"; schtasks /End /TN "JARVIS agent"
schtasks /Run /TN "JARVIS server"; schtasks /Run /TN "JARVIS agent"
```
2. Mac, in the JARVIS folder:
```bash
node scripts/update.js
launchctl kickstart -k gui/$(id -u)/com.jarvis.agent
```
3. PC: `node scripts\doctor.js`. "Server key", "Server key on pc" and "Server key on mac" must say PASS. FAIL names the step that is missing.

Until step 2 is done the Mac works as before, without the protection. A Mac set up by git clone needs `node scripts/update.js` once too: the key is not in git. Never copy `data\tokens\server-key.pem` anywhere. If you think someone has read it: `node scripts\gen-tokens.js --rotate server-key`, then steps 1 to 3 again. Both clocks must be on automatic time (more than 2 minutes apart is refused).

## 15. After the update of 2026-12-29

1. Restart the PC's server and agent first, then update the Mac (section 14, the same commands). On the Mac also run `npm install` once in the JARVIS folder, or it cannot read PDF files.
2. Pair the launchers again, so they can only start the server: `node scripts/client-link.js phone` for the phone's home-screen page, `node scripts/client-link.js launcher` for the Mac. Then revoke the old ones in Settings.
3. Try with the real model: "what is in my downloads?", "summarise the pdf ...", "how much did I spend on food according to ...csv", "a truth table for A and not B". Check that it calls the tool and does not make the answer up.
4. The folders it may look in are in `config/server/files.json`. Take one out if he should not read it.

## 16. Programs on the screen and the new tools (PC)

None of this has run on a real Windows yet. After restarting the server and agent (section 15):

1. Ask: "use the Calculator app on my screen, type 12 times 7". The first time takes some seconds longer, the helper is being built. You should see one question, then a notch at the top of the screen that says what he does, a teal line around the window and a teal pointer. If the build fails, the answer says why: copy it.
2. Press Esc while he works: he must stop and say so. Press Esc while he asks before a step: the question must close by itself. The question must stand next to his pointer, beside the button; click "Don't allow", then try again with "Allow once". Move your mouse while he works: he must wait.
3. Ask him to use the terminal, and to press Allow in JARVIS: he must refuse both.
4. In Discord, let him type a message to yourself: he must ask before Enter.
5. Try once each: next song, change the audio output, night light on and off, a PDF attached to a mail, "make a Word file of this", a reminder every weekday and cancelling it, sending a file to the Mac.
6. If Windows Security stops `data\desktop\jarvis-desktop-....exe`, do not switch it off: write down what it says. The file is built from `agent/desktop/JarvisDesktop.cs` on your own PC.
7. Mac, only for changing the audio output: `brew install switchaudio-osx`.

### 16b. The newer parts (2026-12-29), after the Calculator works

Run `npm install` once on the PC and on the Mac first (reading scans needs new packages).

1. Task list: ask for a job with three or more steps in one program. A second row stands in the notch; the list hangs down for four seconds, never over a question.
2. Undo: let him turn a switch or fill a field, then press Undo under the step. Do it again, but change the thing yourself first: he must refuse.
3. Ask about this: Ctrl+Alt+Space, move over a few programs (does the mouse stay smooth?), click something. The program must not get the click. Try a password field (black in the picture) and your password manager (refused).
4. Show JARVIS a task (Scheduled page): show him something short in two programs, with one text field. Read the steps before you save. Then Run. Also try: a password field, a browser ("Not watching"), Esc.
5. Scans: drop a scanned worksheet into the chat and ask what question 2 is.
6. The Mac: leave `computerUse.mac` off until all of this works on the PC.


## 17. After the fixes from the review (branch claude/friendly-rubin-kjqqjt)

Restart the server and the agents first. Update the Mac too.

1. Claude Code guard, on the PC and on the Mac: `node --test tests/real/claude-guard.test.js`. It starts your real `claude` against a pretend model (no cost, no sign-in) and must say `pass 1`, not `skipped`.
2. Coding tasks: start one with OpenCode in Auto and let it run `git status`, then edit a file. Both must work without a question. If it uses a sub-agent and that one is refused everything, write it down.
3. Press Stop while a question from JARVIS is open: the question must close at once, on the phone too.
4. Computer use on the PC, after the Calculator test of section 16 still works. In each case he must ask or refuse:
   - Excel: "press Alt+F11" (refuses). "Type =SUM(1,2) in A1" must go through without a question.
   - Notepad, Ctrl+O: any text he types in that window (asks).
   - Explorer: right click on a file, then a menu item (asks). Arrow keys: no question.
   - Discord: let him ask to press Enter, then change the text in the field yourself before you allow it. He must say that it changed.
   - Two windows of one program (two Word documents): let him work in one, click on the other while he works. He must stop and look again.
   - Type in another window while he starts a step: your letters must not land in his program.
   - If he now asks too often in a program you use a lot (rekordbox, Spotify), write down which step.
5. (Gone: the app without the server was removed.)
6. Voice: press and let go of F8 quickly with the microphone off (the light of the microphone must go out). Leave Jarvis Mode while Windows asks for the microphone, then allow it: it must not stay on. Say "switch to the Mac", then "ok what is the weather": he must answer the weather and stay on the PC.
7. Accounts: "Connect again" on School, and pick the Personal address in Google's window: he must refuse. The digest the next morning must have the calendars and mail of all accounts.
8. Scripts, on the PC: open VS Code on this folder and run `npm run dev` in another project, then `Stop-Jarvis`: both must stay, and JARVIS must be gone. Then `Start-Jarvis` again.
9. Phone: ask for something that needs the PIN and type a wrong one: the question must stay with the reason under it. Switch from Wi-Fi to mobile data while the app is open: it must connect again within some seconds.
10. Run `npm install` on both computers: packages with known holes were updated.
11. Google: sign in again once (Settings, Accounts), so that JARVIS may list all your calendars. The old sign-in keeps working but shows fewer.
12. Windows: ask him to open a folder with a space in its name in VS Code and in the terminal, to put the PC to sleep (it must sleep, not hibernate), and which program uses port 7410. Stop a Claude Code task: no program it started may stay in the Task Manager.
13. Mac: play and pause, next, previous, and brightness.
14. Browse for ten minutes with him. He now asks before Save, Share, Follow and Log out, not for cookie notices. If he asks too often, write down which button.
15. Backup: `node scripts/backup-data.js`, stop JARVIS, then `node scripts/backup-data.js <name of the folder it made>`. Reminders, memory and accounts must be there afterwards, and your phone must still be paired.
16. Mac: open the app once after this update (it installs packages by itself, which takes a minute), then the Terminal tab must open a shell.
17. Phone, if it is on the home screen: open it twice while the PC is on, then once with the PC off. It must open and say that it is not connected.

## 18. The server is the only way (branch claude/server-only)

Before you switch: `node scripts/backup-data.js`. Then `npm install` and restart everything with `Start-Jarvis`, on the PC and on the Mac.

1. Chats, memories and rules that were made only in the old app without the server are not copied to the server. The files stay where they were (`data/sessions/`, `memory/`).
2. Start from the JARVIS NEXT shortcut: the app opens and is connected. Stop the server: the app must say so, and what you type must stay in the field.
3. Retry and Edit on a message with a picture, Duplicate in the chat list, `/btw what did I just ask` while he is writing, `/compact` in a long chat.
4. `/` shows your skills; run one with a task. Ask him something that needs a web search, then switch Internet off and ask again.
5. Pick another model in the model menu, with vision on and off, then Load.
6. The microphone button and Ctrl+Space. F8 and F9 are gone.
7. Write in a project chat something its instructions decide (for example the language): he must follow them now.
