// Chooses which tools the model sees on a request. A 27B model gets worse with a long tool list, so the list is a small base every chat
// starts with, plus the categories the person's words ask for (English, Spanish, French, with or without accents).
// The list stands before the whole conversation in the prompt, so every change of it, also one at the end, makes the model server read the
// chat again from the start (docs/decisions.md L-08). So a chat keeps its list (`kept`): the same order, new tools at the end, a whole
// category at once, and only when the list would pass CHAT_MAX does the category unused for longest go. list_action_categories lets the
// model unlock another category itself. Deterministic: same input, same list.

// WORDS: what asks for a category. Matched against text in lower case without accents. Everyday words (start, close, port, page, event,
// school, load, issue, son, red) count only next to something that makes them a request for the computer.
const near = (a, b, n = 40) => `\\b(?:${a})\\b[^.!?\\n]{0,${n}}?\\b(?:${b})\\b|\\b(?:${b})\\b[^.!?\\n]{0,${n}}?\\b(?:${a})\\b`;
// an order: the word opens the sentence or follows "can you", "and", "por favor", "tu peux" and the like
const LEAD = String.raw`(?:^|[.!?;:,\n¿¡]|\b(?:and|then|please|pls|jarvis|sir|can you|could you|would you|will you|you to|just|now|also|to|let'?s|go ahead and|y|luego|ahora|tambien|por favor|puedes|podrias|quiero que|necesito que|para|et|puis|ensuite|maintenant|aussi|s'il te plait|stp|tu peux|peux-tu|pourrais-tu|tu pourrais|il faut|veux que tu))\s*`;
const order = (verbs, not = '') => `${LEAD}(?:me |m'|le |la |les |lo )?(?:${verbs})\\b${not ? `(?!\\s+(?:${not})\\b)` : ''}`;
const w = (list) => `\\b(?:${list})\\b`;
const PC = 'pc|computer|laptop|desktop|mac|macbook|machine|ordenador|equipo|portatil|ordinateur|ordi';

const WORDS = {
  apps: [w('apps?|url|programs? (?:running|open)|aplicacion(?:es)?|applis?'), near('applications?|programas?|programmes?', `open|running|installed|close|abr\\w*|cierra|ejecut\\w*|ouvr\\w*|ferme\\w*|${PC}`),
    order('open|launch|start|close|quit|run|abre|abreme|abrir|cierra|cerrar|lanza|lanzar|ejecuta|ejecutar|ouvre|ouvrir|ferme|fermer|lance|lancer', 'with|by|from|over|again|out|to|a new|your|the day'), near('windows?|ventanas?|fenetres?', `tile|close|minimi[sz]e|focus|switch|list|cierra|ferme|app|${PC}`), near('websites?|site', 'open|visit')],
  workspaces: [w('workspaces?|dev servers?|espacios? de trabajo|entornos? de (?:trabajo|desarrollo)|environnements? de (?:travail|developpement)'), near('workflows?', 'start|run|open|launch|close|my')],
  audio: [w("(?:un)?mute|volumen?(?! (?:of|de|del|d'|du) (?:an?|the|la|el|un|una|une|le|cette|esta|this) )|(?:le|du) son|silencia\\w*|sonido"), near('volumen?', `speakers?|music|spotify|headphones|${PC}|altavoces|musica|musique|turn|sube|baja|baisse|monte`), near('sound', `turn|up|down|off|no|output|device|speakers?|${PC}`),
    near('music|musica|musique|songs?|cancion(?:es)?|morceaux?|tracks?|audio', 'play|pause|stop|skip|next|previous|resume|louder|quieter|pon|ponme|para|quita|siguiente|anterior|reproduce|sube|baja|mets|monte|baisse|arrete|joue|suivante?|precedente?|coupe|output|device'), order('pause')],
  display: [w("brightness|wallpapers?|dark mode|night light|luminosite|fondos? de pantalla|modo oscuro|fonds? d'ecran|mode sombre"), near('screens?|displays?|monitors?|pantallas?|ecrans?', `turn|off|dim|dimmer|bright\\w*|second|external|resolution|apaga\\w*|brillo|segunda|eteins|deuxieme|${PC}`), near('brillo', 'sube|baja|pon|pantalla')],
  power: [w('hibernate|shut ?down|power plan|sign(?:ed)? out|reboot|mise en veille|log out of windows'), near(`${PC}|screen|pantalla|ecran|session|sesion|windows`, 'lock|sleep|restart|awake|turn off|power|bloque\\w*|dormir|suspend\\w*|apag\\w*|reinici\\w*|verrouill\\w*|veille|etein\\w*|redemarr\\w*'),
    order('lock|restart|bloquea|suspende|apaga|reinicia|verrouille|eteins|redemarre', 'with|up|the (?:door|essay|chapter|story|light|lights)|la luz|la lumiere|las luces'), near('battery|bateria|batterie', `my|level|left|percent|status|charge|how much|queda|nivel|reste|niveau|${PC}`)],
  performance: [w('fps|gaming mode|recycle bin|temp files|papelera|corbeille|task manager|startup (?:apps?|programs?|items?)|game mode|modo juego|mode jeu'), near('games?|gaming|juegos?|jugar|jeux?|jouer', `mode|modo|fps|lag|lags|laggy|going to|about to|gonna|voy a|vais|faster|${PC}`), near('process|processes|procesos?|processus', `kill|running|end|cpu|priority|using|mata|tue|${PC}`), near('priority|rendimiento|performance', `process|cpu|${PC}`), near('trash', 'empty'), order('kill')],
  system: [w("cpu|gpu|graphics card|tarjeta grafica|carte graphique|v?ram|uptime|hardware|specs|disks?|disque dur|disco duro|my system|system (?:info\\w*|status|check|load|specs|resources)|sistema operativo|(?:estado|carga|informacion) del sistema|(?:etat|charge|infos?) du systeme"),
    near(PC, "how|slow|slower|hot|running|status|doing|como|lento|caliente|temperaturas?|comment|lent|chaude?|chauffe|temperatures?|memory|storage|memoria|memoire|load|carga|charge"), near('memory|memoria|memoire', 'eating|taking|hogging|usage|using|used|free|full|gb|how much|process\\w*|uso|usada|usando|libre|utilise\\w*'),
    near('storage|space|espacio|espace|disco|disque|(?:c|d|hard) drive', 'left|free|full|gb|queda|libre|lleno|reste|plein'), near('temperatures?|temperaturas?|temps', `my|your|${PC}|card|core|tarjeta|carte|procesador|processeur`), String.raw`\b(?:what|how|que|quelles?)\b.{0,15}\b(?:temps|temperatures|temperaturas)\s*\W*$`],
  network: [w('wi-?fi|ip address|dns|tailscale|wake on lan|adresse ip|direccion ip|open ports|ports? \\d{2,5}|puertos? \\d{2,5}|port (?:is )?in use|reseau (?:wifi|local)'), order('ping'), near('network|networks', `my|info|status|slow|connected|connect|home|${PC}`), near('ports?', 'listening|firewall|server|localhost|blocked|scan'),
    near('internet|conexion|connexion|connection', 'slow|speed|down|working|connected|internet|lenta?|funciona|cae|va mal|marche|coupe'), near('(?:la|mi) red', `wi-?fi|conect\\w*|conexion|lenta|cae|funciona|${PC}`), near('reseau', `connect\\w*|lent|marche|${PC}`)],
  files: [w('folders?|director(?:y|ies)|downloads|archivos?|carpetas?|ficheros?|fichiers?|descargas|telechargements|save (?:it|this|that|as)|saved as'), String.raw`\bfiles?\b(?!\s+(?:an?|for)\b)`, String.raw`\w\.(?:md|txt|pdf|docx?|xlsx?|csv|json|zip)\b|\s\.(?:md|txt)\b`,
    near('dossiers?', `ouvre|bureau|cree|supprime|copie|deplace|dans|${PC}`), order('download|zip|copier?|copy|move|delete|duplicate|copiar?|mueve|mover|borra|borrar|copie|deplace|deplacer|supprime|supprimer', 'on|to|that style|up|house|away|in with'), near('save|guarda|guardalo|enregistre|write|copy|move', 'desktop|documents|escritorio|documentos|bureau')],
  // looking at files (agent/registry/documents.js): the same words, and what people call a file by what is in it
  documents: [w('folders?|directories|downloads folder|archivos?|carpetas?|ficheros?|fichiers?|pdfs?|spreadsheets?|csv|xlsx|docx|pptx|powerpoints?|hojas? de calculo|feuilles? de calcul|tableur'), String.raw`\b(?:my|the|in|on|en|mis?|las?|dans|mes|sur|el|le|this|that|from|of|check) (?:\w+ )?(?:downloads|descargas|telechargements)\b`, String.raw`\bfiles?\b(?!\s+(?:an?|for)\b)`, String.raw`\w\.(?:md|txt|pdf|docx?|xlsx?|csv|tsv|json|pptx?|py|js)\b`,
    near('worksheets?|handouts?|syllabus|slides|bank statement|extracto|apuntes|fichas?|diapositivas|releve de compte', 'my|find|open|read|where|summari[sz]e|look|search|busca|lee|abre|resume|mis?|cherche|lis|mon|mes'), near('documents?|documentos?|excel', 'my|find|open|read|where|summari[sz]e|look in|search|busca|lee|abre|resume|mis|cherche|lis|mes', 25), near(PC, 'find|saved|stored|search|busca|guardado|cherche|enregistre'), near('dossiers?', `ouvre|bureau|dans|${PC}`)],
  // using programs on the screen (computer-tools.js): said outright, a button to press, or something to do inside a program
  computer: [w('computer use|use my (?:computer|pc|screen)|(?:on|at) my screen|(?:mi|la) pantalla|(?:mon|l)[ \'](?:e|é)cran|usa (?:mi|el) (?:ordenador|pc)|utilise mon (?:ordi|ordinateur|pc)|what am i looking at'), order('click|press|right[- ]click|double[- ]click|scroll|haz clic|pulsa|clica|clique|appuie|fill in|rellena|remplis', 'on with|charges?|release'),
    // a task he was shown (shown-routines.js)
    w('(?:what|the (?:task|thing|way|steps?)|like|how) (?:i|I) (?:showed|taught)(?: you)?|(?:task|thing|routine) (?:i )?(?:showed|taught) you|lo que te (?:ensene|mostre)|(?:tarea|como) que? ?te (?:ensene|mostre)|(?:ce que|la tache que) je t\'ai (?:montre|appris)e?'),
    near('spotify|discord|rekordbox|word|excel|powerpoint|notepad|steam|obs|photoshop|blender|vlc|paint|whatsapp|telegram|slack|teams|outlook|minecraft', '(?:in|inside|on|en|dans|sur) (?:the )?(?:app )?(?:spotify|discord|rekordbox|word|excel|powerpoint|notepad|steam|obs|photoshop|blender|vlc|paint|whatsapp|telegram|slack|teams|outlook|minecraft)'), near('button|menu|window|tab|settings|boton|ventana|bouton|fenetre', 'click|press|pulsa|clique|program|app|programa|programme')],
  clipboard: [w("clipboard|screenshots?|portapapeles|presse-papiers?|capture d'ecran|captura de pantalla"), near('notifications?|notificacion(?:es)?', 'show|send|me|muestra|envia|envoie|affiche'), order('notify|captura|copy (?:this|that|it)|copia(?:lo| esto| eso)|copie (?:ca|cela)')],
  memory: [w('memori[sz]e|note that|keep in mind|recuerdalo|souviens|retiens|(?:what|que|qu\'est-ce que) .{0,12}(?:remember|recuerdas|sais) (?:about|de|sur) (?:me|mi|moi)'), order('remember|forget|recuerda|olvida|oublie', "when|how|that time|it$")],
  time: [w("timers?|reminders?|remind|alarms?|temporizador(?:es)?|recordatorios?|recuerdame|avisame|rappels?|rappelle|minuteurs?"), near("(?:in|within|for|en|dentro de|dans) (?:an?|una?|une|\\d+) ?(?:minutes?|mins?|minutos?|hours?|horas?|heures?)", 'tell|wake|warn|ping|set|let me know|despiertame|dime|pon|mets|previens|reveille|dis-moi'), near('schedules?', 'list|show|jobs?|tasks?|every|delete|cancel')],
  dev: [w('git|docker|vscode|vs code|repos?|the diff'), near('terminal|editor', 'open|abre|ouvre|run|code|here|project'), near('repository|repositories|repositorios?|depots?|branch|branches|commits?|diff', 'git|github|repo|code|push|pull|merge|checkout|current|last|my|changes|mi|mis|codigo|mon|mes')],
  maintenance: [w('restore point|antivirus|defender|copias? de seguridad|back ?ups?'), near('updates?|upgrades?|actualiza\\w*|mises? a jour|mets a jour', `windows|check|install|pending|drivers?|software|apps?|system|sistema|busca|instala|installe|${PC}`), near('sauvegardes?|sauvegarder?', `${PC}|fichiers?|dossiers?|fais|faire`)],
  mac: [w('applescript|spotlight'), near('shortcuts?|atajos?|raccourcis?', 'run|mac|my|start|ejecuta|lanza|lance|mi|mon')],
  browser: [w("websites?|webpages?|browse|browser|search online|https?|www|youtube|navegador|navigateur|web (?:page|site|search)|la web de\\w*|(?:pagina|sitio)s? web|sites? web|(?:on|search|en|sur|check) (?:the |la |le )?web|actualites|meteo"), String.raw`(?<![@\w.-])[a-z0-9-]{2,}(?:\.[a-z0-9-]+)*\.(?:com|org|net|es|fr|io|dev|co|uk|eu|de|edu|gov)\b`, w('google(?! (?:calendar|drive|docs?|sheets?|account|mail))'), order('browse|search up'), order("(?:search for|search the|busca|buscame|cherche|cherche-moi|recherche)\\b(?![^.!?\\n]*\\b(?:files?|folders?|downloads|notes?|e?-?mails?|inbox|repos?|drive|notion|archivos?|carpetas?|notas|correos?|fichiers?|dossiers?|pc)\\b)"),
    String.raw`\blook (?:it |that |this |them |him |her )?up\b(?! (?:at|to|and down))`, near('site|sites|sitio', 'open|visit|go|going|log|check|this|abre|entra|visita|ouvre|va|visite|web'), near('page(?!\\s*\\d)|pagina(?!\\s*\\d)', 'web|go to|entra|va a|va sur|open|reload|refresh|scroll|site|link|tab|browser|loads?|this|that|abre|recarga|enlace|ouvre|recharge|lien|onglet'),
    near('online|internet|en linea|en ligne', 'search|find|look|check|buy|order|book|shop|watch|busca\\w*|compra\\w*|mira\\w*|cherche|achete|trouve|regarde|recherche'), String.raw`\b(?<!(?:good|bad|great|have|no|sad) )news\b(?! (?:to me|for you))`, near('noticias', 'hoy|ultimas|las|busca|que'),
    String.raw`\bforecast\b|\bweather (?:in|for|like|today|tomorrow|tonight|now|this|on|outside|report)\b|\b(?:what|how)(?:'s| is| will)?(?: be)? the weather\b|\bthe weather\W*$|\bcheck the weather\b`, String.raw`\btiempo (?:hace|hara|hoy|manana|va a hacer|este|para|de (?:hoy|manana))\b|\b(?:going to|will it|va a|va-t-il) (?:rain|snow|llover|nevar|pleuvoir|neiger)\b|\bel tiempo en (?!la|el|que)|\bprevision\b|\bquel temps\b`,
    near('prices?|precios?|prix', "current|latest|cheapest|best|check|find|compare|look|what's|today|now|cual|actual|busca|compara|mira|hoy|quel|cherche|actuel"), String.raw`\b(?:the|what'?s(?: the)?) latest\b|\blatest (?:news|version|release|score|episode|update|model|on)\b`,
    String.raw`\bbook (?:me )?(?:an? |the )?(?:\w+ )?(?:flights?|tables?|hotels?|rooms?|tickets?|appointments?|taxis?|cabs?|trains?|trips?|restaurants?)\b|\bsign (?:me )?up\b`],
  // and what the ready-made ones are for (scripts/user), by words that mean nothing else: "calculate" alone does not, the tool is there from the start anyway
  scripts: [near('scripts?', 'run|execute|my|list|user|python|powershell|ejecuta|lanza|lance|execute'),
    w("camelot|bpm|black[- ]scholes|implied vol(?:atility)?|fahrenheit|two'?s complement|truth tables?|simultaneous equations|system of equations|sistema de ecuaciones|determinant|determinante|eigenvalues?|valores propios|complex numbers?|numeros complejos|(?:arithmetic|geometric) (?:sequence|series|progression)|uncertaint(?:y|ies)|incertidumbres?|projectile|suvat|price (?:ceiling|floor)|deadweight loss|consumer surplus|elasticit(?:y|ies)|elasticidad|compound interest|interes compuesto|net present value|sharpe|drawdown|iron condor|straddle|break-?even|subnet|base64|regex|roll (?:a |the |\\d ?)?(?:die|dice)|flip a coin|cara o cruz|coin toss|hexadecimal|standard deviation|desviacion (?:tipica|estandar)|ecart[- ]type|quartiles?|cuartiles?|binomial|poisson distribution|word count"),
    near('options?', 'greeks|strike|theta|vega'), near('grades?|marks?|nota', 'what do i need|need to get|average|weighted|que necesito'), near('loan|mortgage|prestamo|hipoteca', 'payment|monthly|interest|cuota|interes'), near('free (?:time|slots?)|huecos?', 'when|between|find|my|today|tomorrow|this week|libre'), near('shuffle|random', 'list|order|number|pick|choose|names'), near('ib', 'points|total|diploma|puntos'), String.raw`\b(?:in|to|into|en|a) (?:binary|hex|octal|binario|binaire)\b`, near('convert|convierte|convertir|convertis', '\\d[\\d.,]*'),
    String.raw`\bhow many (?:days|weeks)\b[^.!?\n]*\b(?:until|till|to|between|left)\b|\bcuantos dias (?:faltan|quedan|hay)\b|\bcombien de jours\b`, String.raw`\d ?(?:%|per ?cent|por ciento|pour cent) (?:of|de)\b`, String.raw`\d ?[x×*^÷] ?\d`],
  github: [w('github|pull requests?|issues? #?\\d+|open issues|prs? #?\\d+|repos?'), near('prs?', 'open|merge|review|my|the'), String.raw`\b(?:open|close|create|file|reopen|comment on)\s+(?:(?:an?|the|this|that|my|new)\s+){0,2}issues?\b`, near('repository|repositories|repositorios?|depots?', 'git|code|branch|commit|clone|my|codigo|mis?|branche|mes')],
  notion: [String.raw`\bnotion\b(?!\s*(?:of|that|de|d'|du|des|qu))`, String.raw`\b(?:my|in|on|en|mi|dans|sur|mon) notion\b`, w('my notes'), near('mis notas|mes notes', 'busca|mira|en|abre|anade|apunta|lee|cherche|ajoute|dans|regarde|lis|ouvre')],
  google: [w("gmail|e-?mails?|e-?mailed|mails?|inbox|unread|(?<!(?:gregorian|julian|mayan|lunar|advent) )calendars?(?! year)|appointments?|google (?:drive|docs?|sheets?)|outlook(?! (?:on|for))|onedrive|icloud|apple (?:mail|calendar)|correos?|calendarios?|reunion(?:es)?|courriels?|calendriers?|rendez-vous|microsoft (?:account|mail|calendar|files?)"),
    near('meetings?', 'my|add|create|schedule|next|cancel|move|have|set up|at|tomorrow|today|book|any'), String.raw`\b(?:add|create|schedule|cancel|delete|upcoming|next|my|new)\s+(?:\w+\s+){0,2}events?\b|\bevents? (?:today|tomorrow|this week|on (?:mon|tue|wed|thu|fri|sat|sun))`,
    near('agenda', 'my|today|tomorrow|week|mi|hoy|manana|semana|tengo|mon|ma|aujourd|demain|add|anade|ajoute'), near('upcoming', 'week|anything|exams?|what|days?'), String.raw`\b(?:what|anything|something|have|got)\b.{0,25}\bcoming up\b`, String.raw`\b(?:my|one|in|on|from|mi|en|mon|dans|sur) (?:the )?drive\b(?! (?:to|home|from|there|back|was|is|takes))`,
    near('school', 'account|messages?'), String.raw`\b(?:anything|any|new|something) (?:\w+ )?from (?:the |my )?school\b`, near('citas?', 'medico|dentista|tengo|pide|anade|cancela|hoy|manana|proxima|a las'), String.raw`\breply (?:to|saying|and say|that)\b`, near('invite|invitation|invitacion', 'accept|decline|send|event|envia|acepta|accepte|envoie'), near('courriers?|borrador|brouillon', 'mes|nouveaux?|lire|guarda|envia|envoie|enregistre|carpeta')],
};
// The tools of a group that are not in every chat from the start (BASE) stand in a group of their own, asked for by the same words.
WORDS.web = WORDS.browser; // web_search and web_fetch come with the browser's words
for (const c of ['apps', 'workspaces', 'audio', 'power', 'performance', 'files', 'time']) WORDS[`${c}_more`] = WORDS[c];
const COMPILED = Object.fromEntries(Object.entries(WORDS).map(([cat, list]) => [cat, list.map((s) => new RegExp(s, 'im'))]));

// the person's own words: an attached file is data, and a long one has every word there is in it
const plain = (text) => text.replace(/<attached-file [\s\S]*?(?:<\/attached-file>|$)/g, ' ').replace(/[’‘]/g, "'").normalize('NFD').replace(/\p{M}/gu, '');

export const categoryScores = (text) => { const t = plain(text); return Object.fromEntries(Object.entries(COMPILED).map(([c, list]) => [c, list.reduce((n, r) => n + (r.test(t) ? 1 : 0), 0)])); };

// What every chat starts with, category by category while each fits whole: with them always there, most daily requests change nothing.
// The last two do not fit in 16 now; a higher maxToolsPerRequest (24) lets them in.
const BASE = ['apps', 'audio', 'time', 'memory', 'power', 'workspaces', 'files', 'clipboard', 'scripts', 'system', 'performance'];
// The tools of connected accounts come in larger families (read and change, for each service), and only when the chat is about them: in a new
// list they may go this far over the cap, so asking about mail does not lose the tool that answers it. Machine tools keep to the cap itself.
const ACCOUNTS = new Set(['google', 'github', 'notion']);
const ACCOUNT_ROOM = 12;
export const CHAT_MAX = 40; // the longest list a chat grows to, the browser counted

/**
 * @param {{defs: {name: string, category: string}[], text: string, recent?: string[], unlocked?: Set<string>, max?: number,
 *   kept?: {names?: string[], used?: Record<string, number>}, turn?: number, hold?: string[]}} o
 * kept: the chat's list so far, changed in place. turn: how many messages of the person there are. hold: categories that must stay.
 * @returns {{tools: object[], categories: string[]}}
 */
export function selectTools({ defs, text, recent = [], unlocked = new Set(), max = 15, kept = {}, turn = 0, hold = [] }) {
  const of = (cat) => defs.filter((d) => d.category === cat);
  const present = allCategories(defs);
  const byName = new Map(defs.map((d) => [d.name, d]));
  const scores = categoryScores(text);
  const asked = Object.keys(scores).filter((c) => scores[c] > 0 && present.includes(c)).sort((a, b) => scores[b] - scores[a] || present.indexOf(a) - present.indexOf(b));
  // a tool whose things the person named: its group is what this message is about
  const said = ` ${plain(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  const called = defs.filter((d) => d.named?.some((n) => { const t = plain(n).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); return t.length >= 3 && said.includes(` ${t} `); })).map((d) => d.category);
  const now = [...new Set([...hold, ...called, ...asked, ...recent.map((n) => byName.get(n)?.category)])].filter((c) => present.includes(c)); // what this message is about
  const used = kept.used ??= {};
  let list = (kept.names ?? []).map((n) => byName.get(n)).filter(Boolean); // switched off or signed out since: gone at once
  const add = (tools, room) => { for (const d of tools) if (list.length < room && !list.includes(d)) list.push(d); };

  if (!kept.names) {
    const order = [...new Set([...now, ...unlocked])].filter((c) => present.includes(c));
    const web = order.includes('browser') ? of('browser').length : 0; // its tools never count against the others here
    add(of('browser').filter(() => web), CHAT_MAX);
    add(defs.filter((d) => recent.includes(d.name)), web + max);
    for (const cat of order) add(of(cat), Math.min(CHAT_MAX, web + max + (ACCOUNTS.has(cat) ? ACCOUNT_ROOM : 0)));
    let machine = list.filter((d) => d.category !== 'browser' && !ACCOUNTS.has(d.category)).length;
    for (const cat of BASE) {
      const more = of(cat);
      if (order.includes(cat) || machine + more.length > max || list.length + more.length > Math.min(CHAT_MAX, web + max + ACCOUNT_ROOM)) continue;
      add(more, CHAT_MAX);
      machine += more.length;
    }
    // the base stands first, so that most new chats begin with the very same list
    const place = (d) => (recent.includes(d.name) ? -1 : BASE.includes(d.category) ? BASE.indexOf(d.category) : BASE.length + order.indexOf(d.category));
    list.sort((a, b) => place(a) - place(b));
  } else {
    // room for `n` more: whole categories go, the one unused for longest first, never one this message is about, never his memory (MEM-05)
    const makeRoom = (n) => {
      while (list.length + n > CHAT_MAX) {
        const out = allCategories(list).filter((c) => !now.includes(c) && c !== 'memory').reverse().sort((a, b) => (used[a] ?? 0) - (used[b] ?? 0))[0];
        if (!out) return;
        list = list.filter((d) => d.category !== out);
        kept.names = kept.names.filter((name) => byName.get(name)?.category !== out);
        unlocked.delete(out);
      }
    };
    makeRoom(0); // one that was away came back
    const before = new Set(allCategories(list));
    for (const cat of new Set([...now, ...[...unlocked].filter((c) => !before.has(c))])) {
      const more = of(cat).filter((d) => !list.includes(d));
      if (!more.length) continue;
      if (!now.includes(cat)) now.push(cat); // unlocked just now
      makeRoom(more.length);
      add(more, CHAT_MAX);
    }
  }
  for (const c of now) used[c] = turn;
  kept.names = [...new Set([...(kept.names ?? []), ...list.map((d) => d.name)])]; // one that is only away now comes back to its place
  return { tools: list, categories: allCategories(list) };
}

export const allCategories = (defs) => [...new Set(defs.map((d) => d.category))];
