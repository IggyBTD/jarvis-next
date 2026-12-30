// Ctrl+L: LaTeX mode. A "LaTeX" chip beside the input shows it is on. The input is swapped for a maths editor (MathLive): typing "^" opens
// the exponent slot right away with the caret inside it, "/" makes a fraction, "sqrt" a root, "6rt" a 6th root, and everything is typeset as you type.
// The ordinary input stays underneath as the message the chat reads: while the editor is on it holds "$latex$". Turning the mode off
// puts that text back in the ordinary input.
// MathLive is about 1 MB, so it is loaded the first time the mode is turned on, not with the page. Until it is there (a moment, once) the
// ordinary input keeps the caret, and what is typed in it becomes the start of the formula.
import 'katex/dist/katex.min.css'; // the maths fonts (MathLive uses the same ones), bundled locally
import { toLatex } from '../../shared/latex.js';

const input = document.getElementById('hud-chat-input');
const chip = document.getElementById('latex-chip');
let field = null;
let loading = null;
let on = false;

async function load() {
  const { MathfieldElement } = await import('mathlive');
  MathfieldElement.fontsDirectory = null; // the fonts come from the KaTeX stylesheet above
  MathfieldElement.soundsDirectory = null;
  const f = new MathfieldElement();
  f.id = 'latex-field';
  f.hidden = true;
  f.setAttribute('aria-label', 'Message JARVIS in maths. Enter sends.');
  input.after(f); // in the textarea's place in the row, before the microphone and send buttons
  // options can only be set once the field is on the page
  f.mathVirtualKeyboardPolicy = 'manual';
  f.smartMode = false;
  f.menuItems = [];
  f.addEventListener('input', sync);
  f.addEventListener('keydown', onKey, true);
  field = f;
}

// the chat reads the ordinary input: keep it in step with the editor
function sync() {
  const latex = field.value.trim();
  input.value = latex ? `$${latex}$` : '';
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function show() {
  field.hidden = false;
  input.classList.add('latex-off');
  // text already typed becomes the start of the formula
  const typed = input.value.trim();
  // "$...$" is what this mode wrote itself, before it was switched off: it goes back into the editor
  const own = /^\$([^$]+)\$$/.exec(typed)?.[1];
  const latex = own ?? (typed && !typed.startsWith('/') && !typed.startsWith('$') ? toLatex(typed)?.latex : null);
  if (typed && !latex) { toggleLatexMode(); return; } // what the editor cannot hold stays in the ordinary field, untouched
  field.value = latex ?? '';
  sync();
  field.focus();
}

export function toggleLatexMode() {
  on = !on;
  chip.hidden = !on;
  if (on) {
    if (field) { show(); return; }
    loading ??= load().finally(() => { loading = null; });
    loading.then(() => { if (on && field.hidden) show(); }, () => { if (on) toggleLatexMode(); }); // it could not be loaded: back to the ordinary input
  } else {
    if (field) field.hidden = true;
    input.classList.remove('latex-off');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
  }
}

function onKey(e) {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
  e.preventDefault();
  e.stopPropagation();
  sync(); // the editor reports what was typed a moment later: a fast Enter must not send it without its last letter
  document.getElementById('send-btn').click();
  // the chat empties its input when the message goes out: empty the editor with it
  setTimeout(() => { if (!input.value) field.value = ''; }, 60);
}
// something elsewhere in the app focuses the input (a new chat, a click on the card): the editor takes it
input.addEventListener('focus', () => { if (on && field) field.focus(); });
chip.addEventListener('click', toggleLatexMode);
