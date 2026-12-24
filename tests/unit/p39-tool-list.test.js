// The list of tools a chat has: which words ask for a category (and which only look like it), and that the list stays as it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { categoryScores, selectTools, CHAT_MAX } from '../../server/core/tool-select.js';
import { createConversations } from '../../server/core/conversations.js';
import { makeRig } from '../rig.js';

const cats = (text) => Object.entries(categoryScores(text)).filter(([, n]) => n > 0).map(([c]) => c);

// nothing here asks for the computer, the web or an account
const TALK = [
  'Which should I start from seed?', 'When do I harvest the first one?', 'Does any of them survive frost?', 'Can they all share one pot?', 'The shop is close to my school',
  'My son has red hair', 'He opened his heart to her', 'What is an open question in physics?', 'I drank a glass of port wine', 'I am on page 45 of my book', 'It was a historical event',
  'What is the issue with that argument?', 'That is a heavy load for a bridge', 'I moved to Madrid last year', 'The move from Spain was hard', 'She has a copy of the painting', 'Boil the eggs for ten minutes',
  'My school starts at eight', 'We won the game on Sunday', 'What is the process of photosynthesis?', 'How does the nervous system work?', 'The solar system has eight planets', 'I have a bad memory of that day',
  'I drive to work every day', 'Good news, I passed!', 'He gets hot weather well', 'If the price of an apple is 2 euros, how much are five?', 'Calculate the volume of a sphere of radius 3', 'The notion of freedom in Kant',
  'What is a branch of mathematics?', 'He made a commitment, a commit of faith', 'A spider web is strong', 'Who wrote the script of that film?', 'My priority is sleep', 'I slept badly', 'He lost the battery of tests',
  'She filed a complaint about the noise', 'I like that song', 'The Red Sea is salty', 'Explain the temperature of a star', 'The storage of heat in water', 'Is chess a school of thought?', 'An event in a probability space',
  'el museo abre a las nueve', 'mi hijo son dos', 'La red social más antigua', 'Los romanos son famosos', 'El tiempo es relativo', 'Hierve la pasta diez minutos', 'La página 30 del libro', 'El disco de Newton gira', 'El precio de la libertad',
  'Una cita de Cervantes', 'El proceso de la digestión', 'El juego del ajedrez es difícil', 'el programa de estudios de física', 'Calcula el volumen de la esfera', 'la memoria histórica de España',
  'Mon père et son frère', 'Ses amis sont à l\'école', 'Le prix de la liberté', 'La page 12 du livre', 'Le processus de paix', 'La notion de temps', 'Un réseau social', 'Cuire dix minutes', 'Le jeu d\'échecs est difficile', 'Le musée ouvre à neuf heures',
  'What did you search for in life?', 'He searched for gold', 'What was the Red Army?', 'What makes a good game?', 'When does the shop close?', 'Is it bad to sleep late?', 'How does a car battery work?', 'My brother is at school until five', '¿A qué hora cierra la biblioteca?', 'Son livre est rouge', 'la red de pesca está rota',
];
// what must have its category, whatever else comes along
const ASKS = {
  apps: ['open spotify', 'Can you open Spotify?', 'jarvis start minecraft', 'close chrome', 'please launch steam', 'and then open discord', 'which apps are running?', 'abre spotify', '¿puedes abrir Chrome?', 'cierra el navegador', 'ouvre Spotify', 'tu peux ouvrir Discord ?', 'lance Steam'],
  audio: ['turn the volume down', 'volume to 20', 'mute', 'pause the music', 'next song', 'the sound is off', 'baja el volumen', 'sube la música', 'silencia el pc', 'pon música', 'siguiente canción', 'coupe le son', 'mets le volume à 40', 'baisse le son', 'mets de la musique'],
  power: ['lock my pc', 'lock the screen', 'put the computer to sleep', 'restart', 'shut down the pc in an hour', 'how much battery is left?', 'bloquea el ordenador', 'apaga el pc', 'reinicia', 'verrouille l\'ordinateur', 'éteins le pc', 'redémarre'],
  performance: ['turn on game mode', "I'm about to play a game", 'what is killing my fps?', 'kill the chrome process', 'empty the trash', 'voy a jugar', 'activa el modo juego', 'vacía la papelera', 'je vais jouer', 'vide la corbeille'],
  system: ["what's my gpu temperature?", 'how hot are my temperatures', 'what are the temps', 'how much ram is free?', 'is my pc slow?', 'how much space is left on the disk?', 'how is my memory usage', '¿qué temperatura tiene mi gpu?', '¿cuánta memoria usa el pc?', '¿cuánto espacio queda en el disco?', 'quelle est la température du processeur ?', 'combien de mémoire est utilisée ?', 'mon pc est lent', "what's eating my memory", 'how full is my C drive', 'how hot is my graphics card', 'est-ce que le pc chauffe'],
  network: ['is the wifi ok?', 'what is my ip address', 'open port 8080', 'what is using port 3000?', 'ping google.com', 'my internet is slow', '¿estoy conectado a la red?', 'la conexión a internet va mal', 'le réseau est lent sur le pc', 'la connexion internet est lente'],
  files: ['copy these files', 'move it to the downloads folder', 'save it as notes.md', 'write that to a file', 'delete the old one', 'zip the project', 'read report.pdf', 'copia el archivo', 'mueve la carpeta', 'borra ese fichero', 'supprime le fichier', 'copie le dossier sur le bureau'],
  clipboard: ['copy that', 'what is on my clipboard?', 'take a screenshot', 'copia esto', '¿qué hay en el portapapeles?', 'copie ça', 'fais une capture d\'écran'],
  memory: ['remember that I like tea', 'forget my old address', 'what do you remember about me?', 'recuerda que soy alérgico', 'olvida eso', 'souviens-toi de ça', 'oublie mon adresse'],
  time: ['set a timer for 12 minutes', 'remind me at 5 to call mum', 'wake me in 20 minutes', 'tell me in 10 minutes', 'pon un temporizador de 10 minutos', 'recuérdame mañana llamar', 'avísame en 5 minutos', 'mets un minuteur de 5 minutes', 'rappelle-moi demain'],
  browser: ['open the website example.com', 'go to bbc.com', 'search up christmas fire videos on youtube', 'look it up', 'look up the train times', 'search online for a desk', "what's the weather like?", 'weather in Murcia tomorrow', 'the latest news', 'any news today?', "what's the price of an RTX 5080?", 'find the cheapest price', 'book a table for two', 'reload the page', 'scroll down this page', 'google it', 'open that site',
    'busca en internet hoteles', 'abre youtube y busca villancicos', '¿qué tiempo hace mañana?', 'las noticias de hoy', '¿cuál es el precio de la PS5?', 'recarga la página', 'abre la página web', 'ouvre le site du Monde', 'cherche sur internet', 'la météo de demain', 'quel temps fait-il ?', 'quel est le prix de la PS5 ?', 'recharge la page',
    'go to the login page', 'search for cheap flights to Paris', 'will it rain tomorrow?', 'mira el tiempo de mañana en Murcia', 'míralo en internet', 'abre la web del instituto', 'entra en la página de marca', '¿va a llover mañana?', 'cherche un vélo pas cher'],
  scripts: ['run the backup script', 'ejecuta mi script', 'lance le script'],
  github: ['what is new in my github repositories', 'create an issue about the crash', 'close issue #12', 'open a pull request', 'review my PR', 'any open issues?', 'list my repos', 'mis repositorios de código', 'ouvre une pull request'],
  notion: ['search my notion', 'add it to Notion', 'look in my notes', 'busca en mis notas', 'regarde dans mes notes', 'ajoute ça dans Notion'],
  google: ['any new email?', 'check my mail', 'Do I have anything coming up in my google calendar?', "what's coming up this week?", 'add an event on Friday', "when is my next meeting?", 'reply to Ana', 'find it in my drive', 'anything from school?', 'move the dentist appointment', 'what is on my agenda today?', '¿tengo correo nuevo?', '¿qué tengo en el calendario?', 'tengo una cita con el médico mañana', 'añade una reunión el lunes', "ai-je du courrier ? regarde mes mails", 'ajoute un rendez-vous', "qu'est-ce que j'ai à mon agenda ?"],
};
test('everyday words are not requests', () => { for (const t of TALK) assert.deepEqual(cats(t), [], t); });
test('requests get their category, in three languages', () => { const miss = []; for (const [c, list] of Object.entries(ASKS)) for (const t of list) if (!cats(t).includes(c)) miss.push(`${c}: ${t}`); assert.deepEqual(miss, []); });
test('accents do not matter, and an attached file is not the person speaking', () => {
  assert.ok(cats('recuerdame manana lo de la reunion').includes('time'));
  assert.ok(cats('Pon la mu\u0301sica').includes('audio'));
  assert.deepEqual(cats('What is this about?\n\n<attached-file name="notes.txt">\nopen the website, check my mail and the github repo, gpu, wifi\n</attached-file>'), []);
});

const defs = [['apps', 1], ['workspaces', 1], ['audio', 2], ['power', 1], ['performance', 2], ['system', 7], ['files', 1], ['clipboard', 2], ['time', 3], ['memory', 3], ['scripts', 1], ['google', 9], ['github', 7], ['notion', 3], ['browser', 16]]
  .flatMap(([category, n]) => Array.from({ length: n }, (_, i) => ({ name: `${category}_${i}`, category })));
const chat = (all = defs) => { const c = { kept: {}, unlocked: new Set(), turn: 0, defs: all }; c.say = (text, o = {}) => selectTools({ defs: c.defs, text, kept: c.kept, unlocked: c.unlocked, turn: ++c.turn, ...o }).tools.map((d) => d.name); return c; };

test('a list only grows, at its end, by whole categories', () => {
  const c = chat();
  const first = c.say('hello');
  assert.equal(first.length, 15); // the base
  for (const t of TALK) assert.deepEqual(c.say(t), first, t);
  assert.deepEqual(c.say('open spotify and set a timer for 5 minutes'), first);
  const mail = c.say('check my mail');
  assert.deepEqual(mail, [...first, ...defs.filter((d) => d.category === 'google').map((d) => d.name)]);
  assert.deepEqual(c.say('thanks'), mail);
  c.unlocked.add('system');
  assert.deepEqual(c.say('and now?'), [...mail, ...defs.filter((d) => d.category === 'system').map((d) => d.name)]);
  const other = chat(); assert.deepEqual(other.say('hey'), first); // chats begin alike
});

test('the list has an end: the category unused for longest goes, whole, never one in use or held', () => {
  const c = chat();
  c.say('hello'); c.say('set a timer for 5 minutes'); c.say('check my mail'); c.say('gpu temperature'); c.say('my github repos');
  const full = c.say('open the website example.com');
  assert.ok(full.length <= CHAT_MAX, `${full.length}`);
  assert.equal(full.filter((n) => n.startsWith('browser_')).length, 16);
  for (const cat of new Set(defs.map((d) => d.category))) { const n = full.filter((x) => x.startsWith(`${cat}_`)).length; assert.ok(n === 0 || n === defs.filter((d) => d.category === cat).length, `${cat} is there whole or not at all`); }
  assert.deepEqual(c.say('ok'), full); // and then it is steady again
  const held = chat(); held.say('hello', { hold: ['browser'] }); let last;
  for (const t of ['check my mail', 'my github repos', 'search my notion', 'gpu temperature']) last = held.say(t, { hold: ['browser'] });
  assert.ok(last.includes('browser_0') && last.includes('system_0') && last.length <= CHAT_MAX);
  // a category the model unlocked goes like any other, and does not come back by itself
  const u = chat(); u.say('hello'); u.unlocked.add('notion'); assert.ok(u.say('hm').includes('notion_0'));
  for (const t of ['open the app, pause the music, remember this, set a timer, lock the pc, open the workspace, save it, copy that, run my script', 'check my mail', 'my github repos', 'open the website example.com']) last = u.say(t);
  assert.ok(!u.unlocked.has('notion') && !last.includes('notion_0') && last.includes('apps_0'));
});

test('a tool that was switched off is gone at once, and one that comes back takes its place', () => {
  const c = chat(); c.say('hello'); const mail = c.say('check my mail');
  c.defs = defs.filter((d) => d.name !== 'google_3' && d.category !== 'audio');
  assert.deepEqual(c.say('thanks'), mail.filter((n) => n !== 'google_3' && !n.startsWith('audio_')));
  c.defs = defs; assert.deepEqual(c.say('thanks'), mail);
});

test('the chat keeps its list over a restart, one per machine, and the request carries it', async () => {
  const r = await makeRig();
  const names = async (text, o = r) => { r.model.requests.length = 0; r.model.script({ content: 'ok' }); await o.orchestrator.runTurn({ convId: 'c-list', text }); return r.model.requests[0].body.tools.map((t) => t.function.name); };
  try {
    const first = await names('hello');
    const more = await names("what's my gpu temperature?");
    assert.deepEqual(more.slice(0, first.length), first); assert.ok(more.includes('gpu_usage'));
    for (const t of ['and which herb should I start from seed?', 'one', 'two', 'three', 'four']) assert.deepEqual(await names(t), more, t);
    const again = createConversations({ dir: `${r.cfg.dataDir}/conversations` }).get('c-list');
    const o = { text: 'hello', unlocked: again.unlocked, kept: again.tools, turn: 9 };
    assert.deepEqual(r.router.toolDefs('pc', o).names, more);
    assert.ok(!r.router.toolDefs('mac', o).names.includes('game_mode_on'));
    assert.deepEqual(r.router.toolDefs('pc', o).names, more);
    r.cfg.actions.actions.find((a) => a.name === 'gpu_usage').enabled = false;
    assert.deepEqual(r.router.toolDefs('pc', o).names, more.filter((n) => n !== 'gpu_usage'));
  } finally { await r.close(); }
});
