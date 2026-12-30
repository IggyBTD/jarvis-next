// Keyboard shortcuts: Ctrl plus a key for the things you would otherwise reach for with the mouse.
// Chosen to avoid what a text field or the webview already does with Ctrl (A, C, V, X, Z, F, R, P).
// They work while typing in the message field. /keys lists them in the app.
import { isWhiteboardMode, enterWhiteboardMode, exitWhiteboardMode, toggleSettings } from './whiteboard-mode.js';
import { toggleWidget, openWidget, openArtifact, closePanelById, openPanelIds } from './whiteboard.js';
import { visibleArtifacts } from './artifacts.js';
import { zoomBy, zoomReset } from './zoom.js';
import { toggleLatexMode } from './latex-mode.js';

const input = document.getElementById('hud-chat-input');
const PANEL = { d: 'changes', b: 'browser', f: 'files' }; // with Shift
const PRESETS = ['btn-code', 'btn-abliterated', 'btn-general']; // the model menu, top to bottom

export const SHORTCUTS = [
  { keys: 'Ctrl+B', does: 'Show or hide the workspace beside the chat' },
  { keys: 'Ctrl+I', does: 'Show the System tab (again to hide the panel)' },
  { keys: 'Ctrl+Shift+D, B, F', does: 'Open the Changes, Browser or Files tab in the panel' },
  { keys: 'Ctrl+`', does: 'Open a terminal in the panel' },
  { keys: 'Ctrl+1 to 9', does: 'Open or close the tab of the 1st to 9th artifact of this session' },
  { keys: 'Ctrl+\\', does: 'Hide or show the sidebar' },
  { keys: 'Ctrl+Shift+O', does: 'Start a new chat' },
  { keys: 'Ctrl+K', does: 'Search the chats' },
  { keys: 'Ctrl+,', does: 'Open or close Settings' },
  { keys: 'Ctrl+ + / Ctrl+ - / Ctrl+0', does: 'Zoom the app in, out, or back to 100% (Ctrl and the mouse wheel too)' },
  { keys: 'Ctrl+L', does: 'Type maths and get LaTeX (a pad: x^2/2, 6rt(x) for a 6th root, or words; Enter copies)' },
  { keys: 'Ctrl+J', does: 'Jump to the message field' },
  { keys: 'Esc or Ctrl+.', does: 'Stop the reply that is running (Esc closes an open menu or dialog first)' },
  { keys: 'Ctrl+Shift+J', does: 'Jarvis Mode: only JARVIS and your voice (again, or Esc, to go back)' },
  { keys: 'Space (in Jarvis Mode)', does: 'Hold to talk, or press to start and press again to send' },
  { keys: 'Ctrl+M', does: 'Microphone on or off' },
  { keys: 'F8 (hold)', does: 'Talk while held, release to send (keys are in config/voice.json)' },
  { keys: 'F9', does: 'Press to start talking, press again to send' },
  { keys: 'Ctrl+Shift+1 to 3', does: 'Model: Bonsai 2.5, Qwen 3.8 Abliterated, Qwen 3' },
  { keys: 'Shift+Tab (in the message field)', does: 'On the Code page, the permission mode: Auto, Manual (asks before every change), Plan' },
  ];

function togglePanelNumber(n) {
  const artifact = visibleArtifacts()[n - 1];
  if (!artifact) return;
  if (openPanelIds().includes(artifact.id)) closePanelById(artifact.id);
  else openArtifact(artifact.id);
}

// Returns true when the key was a shortcut (and has been handled).
function run(e) {
  const key = e.key.toLowerCase();
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)?.[1];
  if (e.shiftKey && key !== '+') {
    if (digit && Number(digit) <= PRESETS.length) document.getElementById(PRESETS[Number(digit) - 1])?.click();
    else if (key === 'j') document.dispatchEvent(new CustomEvent('jarvis:mode'));
    else if (key === 'o') document.getElementById('new-chat').click();
    else if (PANEL[key]) openWidget(PANEL[key]);
    else return false;
    return true;
  }
  if (digit && key !== '0') togglePanelNumber(Number(digit));
  else if (key === 'b') (isWhiteboardMode() ? exitWhiteboardMode : enterWhiteboardMode)();
  else if (key === 'i') toggleWidget('system');
  else if (key === 'l') toggleLatexMode();
  else if (key === '`' || e.code === 'Backquote') openWidget('terminal');
  else if (key === 'j') input.focus();
  else if (key === '\\') document.dispatchEvent(new CustomEvent('jarvis:sidebar'));
  else if (key === ',') toggleSettings();
  else if (key === '=' || key === '+') zoomBy(1);
  else if (key === '-') zoomBy(-1);
  else if (key === '0') zoomReset();
  else if (key === '.') document.dispatchEvent(new CustomEvent('jarvis:stop'));
  else if (key === 'm') document.getElementById('dock-mic')?.click();
  else if (key === 'k') document.dispatchEvent(new CustomEvent('jarvis:search-chats'));
  else return false;
  return true;
}

window.addEventListener('keydown', (e) => {
  if (!e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  if (e.repeat) { e.preventDefault(); return; }
  if (run(e)) e.preventDefault();
}, true);

// Esc stops the reply that is running, but only when nothing else wants the key. That is looked at before anyone handles it: a menu this
// Esc closes is already gone by the time the key reaches the window again. chat-ui.js also keeps out of it while an approval waits.
const WANTS_ESC = 'dialog, [role="dialog"], [role="alertdialog"], [role="menu"], #command-palette, #chat-search, .ci-edit, .av.is-full, #latex-chip, .drag-ghost';
const inAnotherField = () => { const f = document.activeElement; return f !== input && !!f?.matches('input, textarea, select, [contenteditable="true"]'); };
let escIsFree = false;
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  escIsFree = !e.repeat && !e.isComposing && ['chat', 'code', 'intel'].includes(document.body.dataset.page)
    && !inAnotherField() && ![...document.querySelectorAll(WANTS_ESC)].some((el) => el.checkVisibility({ visibilityProperty: true }));
}, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && escIsFree && !e.defaultPrevented) document.dispatchEvent(new CustomEvent('jarvis:stop', { detail: { esc: true } }));
});

// Ctrl and the wheel zooms too (the webview would do it by itself, but not remember it).
window.addEventListener('wheel', (e) => {
  if (!e.ctrlKey) return;
  e.preventDefault();
  zoomBy(e.deltaY < 0 ? 1 : -1);
}, { passive: false });
