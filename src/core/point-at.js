// "Ask about this": what the person pointed at on the PC's screen (server/core/screen-point.js) becomes a card in the message box. Nothing is sent
// until they send it. A model that cannot see pictures now gets the text alone, and the card says so.
import { onLink, state as link } from './server-link.js';
import { addScreen, setSight, refreshScreen } from './attachments.js';
import { currentPage, setPage } from './whiteboard-mode.js';

// the coding agent on the Code page takes text only (server/api/ws.js)
setSight(() => link.health?.model?.vision?.on === true && !(currentPage() === 'code' && link.codeBackend === 'claude'));

onLink((e) => {
  if (e.type !== 'screen.pointed') { if (['health', 'state', 'backend', 'settings'].includes(e.type)) refreshScreen(); return; }
  if (!['chat', 'code'].includes(currentPage())) setPage('chat');
  addScreen({ name: `${e.name} (${e.app})`, text: e.text, picture: e.picture });
  document.getElementById('hud-chat-input').focus();
});
document.addEventListener('jarvis:page', () => refreshScreen());
