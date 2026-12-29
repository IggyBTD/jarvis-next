// Bottom dock: microphone, attach files, internet access.
import { getSwitches, onSwitchChange, setMic, setInternet } from './switches.js';
import { addFile, removeAttachment, onAttachmentsChange, currentQueue, fileCard, previewOf } from './attachments.js';
import { setIcon } from '../icons/index.js';
import { getThink, setThink, onEvent } from './llm-client.js';
import { cycleMode } from './mode-ui.js';
import { getThinking, setThinking } from './effort-ui.js';
import { serverMode, state as link, onLink } from './server-link.js';

const $ = (id) => document.getElementById(id);
const micBtn = $('dock-mic');
const attachBtn = $('dock-attach');
const webBtn = $('dock-web');
const fileInput = $('attach-input');
const attachRow = $('attach-row');

function paint(btn, on, glyphOn, glyphOff, titleOn, titleOff) {
  btn.classList.toggle('is-on', on);
  btn.classList.toggle('is-off', !on);
  setIcon(btn.firstElementChild, on ? glyphOn : glyphOff);
  btn.title = on ? titleOn : titleOff;
  btn.setAttribute('aria-label', btn.title);
  btn.setAttribute('aria-pressed', String(on));
}

function renderSwitches(s) {
  paint(micBtn, s.mic, 'mic', 'mic_off', 'Microphone on (click to turn off)', 'Microphone off (click to turn on)');
  webBtn.setAttribute('aria-checked', String(s.internet)); // a toggle in the plus menu; the menu stays open
  webBtn.querySelector('.m-sub').textContent = s.internet ? 'This app may reach websites' : 'This app stays off the web';
}

micBtn.addEventListener('click', async () => {
  try {
    await setMic(!getSwitches().mic);
  } catch (e) {
    console.warn('[jarvis] microphone unavailable:', e);
    micBtn.title = `Microphone unavailable: ${e.message}`;
  }
});
webBtn.addEventListener('click', () => setInternet(!getSwitches().internet));

// --- attachments ---------------------------------------------------------
// Files that could not be read are shown in the attach row (in red) until clicked or until
// the next pick, so a refused file is never silent.
function renderRow() {
  const { items, errors, reading } = currentQueue();
  const chips = items.map((f, i) => {
    if (f.scan) { // a scan the server is still reading: a plain line, and a click stops it
      const wait = Object.assign(document.createElement('button'), { type: 'button', className: 'attach-chip busy scanning', textContent: 'Reading the scan...', title: `${f.name}. Click to stop and remove` });
      wait.setAttribute('aria-label', `Reading the scan ${f.name}. Remove`);
      wait.addEventListener('click', () => removeAttachment(i));
      return wait;
    }
    const chip = fileCard(previewOf(f), 'button');
    chip.type = 'button';
    chip.classList.add('attach-chip');
    chip.title = `${f.name}. ${f.kind === 'image' ? 'Image' : f.kind === 'screen' ? 'Read from the screen' : `${f.content.length.toLocaleString()} characters of text`}. Click to remove`;
    chip.setAttribute('aria-label', `Remove ${f.name}`);
    chip.addEventListener('click', () => removeAttachment(i));
    return chip;
  });
  if (reading) {
    const busy = document.createElement('span');
    busy.className = 'attach-chip busy';
    busy.textContent = 'Reading file...';
    chips.push(busy);
  }
  errors.forEach((message, i) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'attach-chip error';
    chip.textContent = message.note ?? `Not attached: ${message}`; // a note: it is attached, but not all of it
    chip.title = 'Dismiss';
    chip.addEventListener('click', () => { errors.splice(i, 1); renderRow(); });
    chips.push(chip);
  });
  attachRow.replaceChildren(...chips);
}

export async function attachFiles(fileList) {
  const to = currentQueue(); // the chat they were given in, even when another one is opened meanwhile
  to.errors = [];
  for (const file of [...fileList]) {
    to.reading += 1;
    renderRow();
    const say = (message) => { to.errors.push(message); renderRow(); };
    const err = await addFile(file, to, { onFail: say, onNote: (note) => say({ note }) });
    to.reading -= 1;
    if (err) to.errors.push(err);
    renderRow();
  }
}

const attachMenu = $('attach-menu');
const setAttachMenu = (open) => {
  attachMenu.hidden = !open;
  attachBtn.setAttribute('aria-expanded', String(open));
  if (!open) return;
  attachMenu.dataset.dir = 'up';
  if (attachMenu.offsetHeight > attachBtn.getBoundingClientRect().top - 16) attachMenu.dataset.dir = 'down';
};
attachBtn.addEventListener('click', () => setAttachMenu(attachMenu.hidden));
$('attach-pc').addEventListener('click', () => { setAttachMenu(false); fileInput.click(); });
document.addEventListener('pointerdown', (e) => { if (!attachMenu.hidden && !e.target.closest('#attach-wrap')) setAttachMenu(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !attachMenu.hidden) { setAttachMenu(false); attachBtn.focus(); } });
fileInput.addEventListener('change', async () => {
  const picked = [...fileInput.files];
  fileInput.value = '';
  await attachFiles(picked);
});

// Ctrl+V: a picture or copied files are attached. Text wins when the clipboard holds both (Excel and Word add a picture of the text);
// the names of copied files, which macOS adds as text, are not text.
const input = $('hud-chat-input');
input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files ?? [])];
  const text = e.clipboardData?.getData('text/plain') ?? '';
  if (!files.length || text.split(/[\r\n]+/).some((line) => line.trim() && !files.some((f) => f.name === line.trim()))) return;
  e.preventDefault();
  attachFiles(files);
});

// Files dropped on the conversation are attached. Anywhere else in the window they are refused, so the webview does not open them in
// place of the app. Something dragged inside the page (a picture in a reply, selected text) is left alone.
const hint = $('drop-hint');
let inPage = false;
document.addEventListener('dragstart', () => {
  inPage = true;
  for (const type of ['dragend', 'pointermove']) document.addEventListener(type, () => { inPage = false; }, { once: true }); // no dragend comes when what was dragged has left the page
});
const bringsFiles = (e) => !inPage && !!e.dataTransfer?.types.includes('Files');
const onConversation = (e) => !!e.target.closest?.('#chat-stack');
const showHint = (on, dragging = on) => {
  hint.classList.toggle('on', on);
  document.body.classList.toggle('dragging-files', dragging); // an artifact's frame would take the drag for itself (composer.css)
};
window.addEventListener('dragover', (e) => {
  if (!bringsFiles(e)) return;
  e.preventDefault();
  const here = onConversation(e);
  e.dataTransfer.dropEffect = here ? 'copy' : 'none';
  showHint(here, true);
});
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) showHint(false); }); // left the window, or cancelled
window.addEventListener('drop', (e) => {
  if (!bringsFiles(e)) return;
  e.preventDefault();
  showHint(false);
  if (!onConversation(e)) return;
  attachFiles(e.dataTransfer.files);
  input.focus();
});

onAttachmentsChange((files) => {
  renderRow();
  attachBtn.querySelector('.dock-badge')?.remove();
  if (files.length) {
    const badge = document.createElement('span');
    badge.className = 'dock-badge';
    badge.textContent = files.length;
    attachBtn.append(badge);
  }
});

onSwitchChange(renderSwitches);
renderSwitches(getSwitches());

// Thinking, a toggle in the model menu. With the server on it is sent with each message (effort-ui.js); a model whose profile never thinks
// says so and cannot be switched. Without the server it is the local setting (off by default, capped at models.json think_budget).
const thinkBtn = $('think-btn');
const paintThink = () => {
  const server = serverMode();
  const able = !server || link.health?.model?.settings?.thinking === 'effort';
  const on = able && (server ? getThinking() : getThink());
  thinkBtn.disabled = !able;
  thinkBtn.setAttribute('aria-checked', String(on));
  thinkBtn.querySelector('.m-sub').textContent = !able ? 'This model answers without thinking' : on ? 'Reasons first, as long as the effort allows' : 'Answers at once';
};
thinkBtn.addEventListener('click', () => (serverMode() ? setThinking(!getThinking()) : setThink(!getThink())));
onEvent((e) => { if (e.type === 'think') paintThink(); });
document.addEventListener('jarvis:thinking', paintThink);
onLink((e) => { if (['health', 'state', 'status', 'settings'].includes(e?.type)) paintThink(); });
$('model-chip').addEventListener('click', paintThink); // current whenever the menu opens
paintThink();

// Shift+Tab in the message box steps through the permission modes (mode-ui.js), on the Code page where the mode is shown.
input.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || !e.shiftKey || e.ctrlKey || e.altKey || document.body.dataset.page !== 'code') return;
  e.preventDefault();
  cycleMode();
});
