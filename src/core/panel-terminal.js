// A Terminal tab: xterm.js on this side, a real shell run by the computer's agent on the other (server/core/terminals.js). The tab ends its
// shell when it closes; when the shell ends, or the connection drops, a key starts a new one in the same tab.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { onLink, serverMode, isOnline, termSend, state } from './server-link.js';
import { el } from './panel-ui.js';

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const theme = () => ({ background: css('--bg'), foreground: css('--text'), cursor: css('--accent'), cursorAccent: css('--bg'), selectionBackground: css('--border-strong') });

export function mount(pane, tab) {
  const id = `t-${crypto.randomUUID()}`;
  const box = el('div', { className: 'tm-box' });
  const ask = el('form', { className: 'tm-pin', hidden: true }, el('p', { textContent: 'A terminal can do anything on that computer, so from here it needs your PIN.' }), el('input', { type: 'password', className: 'av-input', inputMode: 'numeric', autocomplete: 'off', placeholder: 'PIN', ariaLabel: 'Owner PIN' }), el('button', { type: 'submit', className: 'av-btn', textContent: 'Open' }), el('p', { className: 'tm-say', role: 'alert' }));
  pane.classList.add('tm');
  pane.append(box, ask);
  const term = new Terminal({ fontFamily: css('--mono') || 'monospace', fontSize: 13, lineHeight: 1.25, scrollback: 5000, cursorBlink: false, theme: theme() });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(box);
  let phase = 'off'; // off | opening | on
  const say = (text) => term.write(`\r\n\x1b[2m${text}\x1b[0m\r\n`);
  function start(pin = '') {
    if (phase !== 'off') return;
    if (!serverMode() || !isOnline()) { say('The JARVIS server is not connected. Press Enter to try again.'); return; }
    phase = 'opening';
    fit.fit();
    termSend('open', { id, cols: term.cols, rows: term.rows, ...(pin ? { pin } : {}) });
  }
  const off = onLink((e) => {
    if (e.type === 'status' && !isOnline() && phase !== 'off') { phase = 'off'; say('The connection ended, and the shell with it. Press Enter for a new one.'); return; }
    if (e.id !== id) return;
    if (e.type === 'term.data') term.write(e.data);
    if (e.type === 'term.opened') { phase = 'on'; ask.hidden = true; box.hidden = false; ask.querySelector('input').value = ''; tab.title(`${e.shell === 'powershell' || e.shell === 'pwsh' ? 'PowerShell' : e.shell}${e.machine === 'pc' ? '' : `, ${state.machines[e.machine]?.label ?? e.machine}`}`); fit.fit(); term.focus(); }
    if (e.type === 'term.exit') { phase = 'off'; if (e.reason === 'ended with code 0') tab.close(); else say(`The shell ${e.reason}. Press Enter for a new one.`); }
    if (e.type === 'term.refused') {
      phase = 'off';
      if (e.pin) { box.hidden = true; const again = !ask.hidden; ask.hidden = false; ask.querySelector('.tm-say').textContent = again ? e.reason : ''; ask.querySelector('input').focus(); } else say(`${e.reason}. Press Enter to try again.`);
    }
  });
  ask.addEventListener('submit', (e) => { e.preventDefault(); const pin = ask.querySelector('input').value; if (pin) { term.reset(); start(pin); } });
  term.onData((data) => { if (phase === 'on') termSend('input', { id, data }); else if (phase === 'off' && data === '\r') start(); });
  term.onResize(({ cols, rows }) => { if (phase === 'on') termSend('resize', { id, cols, rows }); });
  // Ctrl+C copies when something is selected, else it goes to the shell; Ctrl+V pastes (the browser's own paste event does it); the app's own
  // Ctrl+Shift keys and Ctrl+` stay with the app
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown' || !(e.ctrlKey || e.metaKey)) return true;
    const k = e.key.toLowerCase();
    if (k === 'c' && term.hasSelection()) { navigator.clipboard.writeText(term.getSelection()).catch(() => {}); term.clearSelection(); return false; }
    return !(k === 'v' || e.shiftKey || k === '`');
  });
  box.addEventListener('keydown', (e) => e.stopPropagation()); // Esc and the letters are the shell's, not the app's
  const size = new ResizeObserver(() => { if (!pane.hidden && box.clientWidth > 40 && box.clientHeight > 40) fit.fit(); });
  size.observe(box);
  const paint = () => { term.options.theme = theme(); };
  document.addEventListener('jarvis:theme', paint);
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  scheme.addEventListener('change', paint);
  let begun = false;
  return {
    show() { fit.fit(); if (!begun) { begun = true; start(); } if (ask.hidden) term.focus(); },
    dispose() { off?.(); size.disconnect(); document.removeEventListener('jarvis:theme', paint); scheme.removeEventListener('change', paint); if (phase !== 'off') termSend('close', { id }); term.dispose(); },
  };
}
