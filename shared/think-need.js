// Does this message need a think before it is answered? Decided here from its words, in English, Spanish and French, without asking a model:
// 'none'  small talk, one clear action, a simple fact: thinking about those is only delay (docs/overthinking-2026-12-24-b.md)
// 'full'  something to work out: numbers, conditions, why, how, compare, plan, prove, code, a file, a correction of the last answer
// 'short' everything else: when in doubt, think, but not for long
// ponytail: word lists. A wrong 'none' answers a hard question without thinking; add its words to HARD or WORK and an example to the test.
const words = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.trim().split(/\s*\|\s*|\s*\n\s*/).filter(Boolean).join('|')})(?![\\p{L}\\p{N}])`, 'u');

// lower case, no accents, straight quotes; without "hey jarvis", "please", "can you" and the like in front
const plain = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').replace(/^[\s¿¡]+/, '').trim();
const OPENER = /^(?:(?:hey|hi|hello|good (?:morning|afternoon|evening)|ok|okay|oye|hola|buenos dias|buenas(?: tardes| noches)?|dis|salut|bonjour|bonsoir|yo|so|and now|now|alright|right|bueno|vale|bon|alors)[ ,.!]+)?(?:jarvis|sir)?[ ,.!:?¿¡]*(?:(?:please|por favor|s'il te plait|s'il vous plait|stp|(?:can|could|would|will) you(?: please| just| quickly)?|i want you to|i need you to|i'd like you to|go ahead and|just|quickly|me puedes|puedes|podrias|quiero que|necesito que|(?:est-ce que )?tu peux|peux-tu|peux tu|pourrais-tu|tu pourrais|je veux que tu|j'aimerais que tu)[ ,]+)*/;
const strip = (t) => { const s = t.replace(OPENER, '').trim(); return s || t; };

// Something to work out.
const HARD = words(`
  why|how come|how (?:does|do|would|should|did|to|can)|explain|compare|comparison|difference|differ|versus|vs|pros and cons|trade-?offs?|better|worse|should i|should we|worth it|prove|debug|traceback|stack trace|refactor|algorithm|regex|analy[sz]e|calculate|compute|solve|work out|figure out|estimate|average|percent of|percentage|probability|chances?|odds|equation|derivative|integral|angle|ratio|step by step|in detail|think (?:about|through|hard|carefully|of)|riddle|puzzle|must i|do i have to
  por que|porque|como (?:funciona|se|puedo|hago|hacer|es que)|explica|explicame|explicar|compara|comparar|diferencia|ventajas|desventajas|mejor|peor|deberia|debo|merece la pena|vale la pena|planifica|planificar|planea|demuestra|demostrar|depura|analiza|analizar|calcula|calcular|resuelve|resolver|estima|porcentaje|probabilidad|ecuacion|derivada|integral|angulo|paso a paso|en detalle|piensa|acertijo
  pourquoi|comment (?:fonctionne|marche|on|se|puis-je|je|faire)|explique|expliquer|explique-moi|comparer|difference|avantages|inconvenients|mieux|meilleure?|pire|devrais|dois-je|je dois|vaut la peine|planifier|planifie|prouve|prouver|demontre|deboguer|analyse|analyser|calcule|calculer|resous|resoudre|estime|moyenne|pourcentage|probabilite|equation|derivee|integrale|etape par etape|en detail|reflechis|enigme`);
// The same as a subject, but not as the thing an action is done to ("open the code editor").
const TOPIC = words(`plan|proof|bug|function|code|error|analysis|area|speed|strategy|design|essay|reasons?|codigo|funcion|plan|media|velocidad|estrategia|ensayo|erreur|fonction|vitesse|strategie|dissertation`);
// Sums, spans of time and conditions: only a word or two, easily answered wrong at once.
const WORK = words(`
  how (?:many|much|long|old|far|often|big|tall|fast|late|early)|when (?:does|do|will|did|should|must) .*(?:end|ends|over|finish|finished|start|arrive|land|leave|close|open)|what time (?:does|do|will|did|should|must|is it in|is (?:the|my|it) .*over)|what time .* in|time zone|what day (?:is|was|will|does)|until|till|total|sum|times|plus|minus|divided|half|double|twice|per|left over|remaining|from (?:now|today|tomorrow)|in (?:a|one|two|three|four|six|\\d+) (?:days?|weeks?|months?)|next (?:week|month)|ahead|in advance|the eve of|older|younger|bigger|smaller|taller|longer|shorter|cheaper|cheapest|best|fastest|most|least|which|if|unless|except|without|but|instead|either|both|or|whether|not|because|so that|then|after that|before|after|also|as well as|translate|write|draft|rewrite|summari[sz]e|email|mail to|send|delete|remove|uninstall|restart|shut down|shutdown|kill|move|rename|edit|change
  cuant[oa]s?|que hora (?:es en|sera|termina|acaba|empieza)|a que hora|hasta|falta|faltan|vispera|dia anterior|dentro de (?:un|una|dos|tres|cuatro|\\d+) (?:dias?|semanas?|mes(?:es)?)|(?:semana|mes) que viene|total|suma|menos|por ciento|doble|mitad|mayor|menor|mas (?:grande|barat[oa]|rapid[oa]|larg[oa]|cort[oa]|alt[oa]|viej[oa]|joven)|si|salvo|excepto|sin|pero|en vez de|ambos|o|luego|despues|antes|tambien|traduce|traducir|escribe|escribir|redacta|resume|resumir|envia|enviar|borra|borrar|elimina|eliminar|desinstala|reinicia|mueve|cambia|cambiar
  combien|quelle heure (?:est-il a|sera)|a quelle heure|jusqu'a|jusque|veille|dans (?:une?|deux|trois|quatre|\\d+) (?:jours?|semaines?|mois)|(?:semaine|mois) prochaine?|a l'avance|reste|somme|moins|pour cent|moitie|plus (?:grande?|petite?|chere?|rapide|longue?|vieux|vieille|jeune)|si|sauf|sans|mais|au lieu|ou bien|ou|ne|pas|ensuite|apres|puis|avant|aussi|traduis|traduire|ecris|ecrire|redige|resume|resumer|envoie|envoyer|supprime|supprimer|efface|desinstalle|redemarre|deplace|change|changer`);
// "No, that is wrong": he has to look again.
const CORRECTION = new RegExp([
  "^(?:no|nope|non|nein)[ ,.:!]+(?!thanks|thank you|gracias|merci|problem|worries|need|pasa nada|importa)\\p{L}",
  "\\b(?:wrong|incorrect|not (?:right|true|correct|what i)|are you sure|that's not|that isn't|you (?:missed|forgot|said)|check (?:it |that )?again|try again|mistake)\\b",
  "\\b(?:incorrecto|te equivocas|te has equivocado|esta mal|no es (?:cierto|verdad|correcto|asi|eso)|estas seguro|segur[oa]\\?|revisalo|intentalo otra vez|has dicho)\\b",
  "\\b(?:c'est faux|faux|incorrecte?|tu te trompes|tu es sur|t'es sur|c'est pas|ce n'est pas|verifie|tu as dit|refais)\\b",
].join('|'), 'u');
const CODE = /```|<attached-file|\$[^$\n]+\$|\\[a-z]+\{|=>|\)\s*\{|;\s*$|https?:\/\/\S+\s+\S+.*https?:\/\/|[>=^]=?\s*-?\d|\d\s*[-+*/x×÷^]\s*\d/m;
const NUM = `(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|trece|catorce|quince|dieci\\p{L}+|veint\\p{L}+|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|mil|deux|trois|quatre|cinq|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|vingt|trente|quarante|cinquante|soixante|cent|mille)`;
const NUMBER = new RegExp(`\\d+(?:[.,:]\\d+)*|(?<![\\p{L}])${NUM}(?:[- ](?:and |y |et )?${NUM})*(?![\\p{L}])`, 'gu'); // "twenty-five" is one

// What needs no thought when nothing above is in it.
// One line for each language, English, Spanish, French, so a match also says which it is (languageOf).
const perLine = (list, wrap) => { const all = list.trim().split(/\s*\n\s*/); return [wrap(all.join('|')), all.map(wrap)]; };
const starts = (list) => new RegExp(`^(?:${list})(?![\\p{L}])`, 'u');
const [TALK, TALKS] = perLine(`
  he+y+|hi+|hello+|hiya|howdy|good (?:morning|afternoon|evening|night)|morning|afternoon|evening|yo+|(?:wa(?:s|z)+)?su+p|whats up|thanks|thank you|thx|ty|cheers|bye|goodbye|see you|how are you|how's it going|how are things|how(?:'s| is| was) your (?:day|night|morning|evening)|what's up|you there|are you (?:there|awake)|well done|good job|nice|great|perfect|cool|awesome|(?:ha)+h?|lo+l|lmao|never ?mind|that's (?:all|it)[^,.?!]*|no,? thanks|no,? thank you|i(?:'| a)?m (?:home|back|tired|bored|off|awake|here|hungry|cold)|i slept[^,.?!]*|tell me a joke|joke
  hola+|buenas|buenos dias|buenas (?:tardes|noches)|gracias|jaja(?:ja)*|no,? gracias|adios|hasta (?:luego|manana)|que tal|como estas|estas ahi|genial|perfecto|bien hecho|estoy (?:cansad[oa]|aburrid[oa]|en casa)|ya estoy|he dormido[^,.?!]*|cuentame un chiste|chiste
  coucou|salut|bonjour|mdr|bonsoir|bonne (?:nuit|journee|soiree)|merci|non,? merci|au revoir|a (?:plus|demain|bientot)|ca va|comment (?:ca va|vas-tu|allez-vous|tu vas)|tu es la|super|parfait|genial|bravo|je suis (?:fatiguee?|rentree?|la|de retour)|j'ai (?:mal|bien) dormi[^,.?!]*|raconte-moi une blague|blague`, starts);
const TITLE = /^(?:play|reproduce|joue|put on|watch)\b/; // what follows is a name, not a question: "play How to Save a Life"
const [ACT, ACTS] = perLine(`
  open|close|play|pause|resume|stop|start|launch|run|search|look up|look for|google|find|show|bring up|pull up|put on|put|turn|switch|set|mute|unmute|raise|lower|lock|remind|wake|go to|go back|scroll|click|press|type|take a screenshot|take a note|remember|forget|note|call|skip|next|check|read|list|tell me|give me|increase|decrease|reload|refresh|copy|save|let's (?:open|play|watch)
  abre|abrir|abreme|cierra|cerrar|pon|poner|ponme|pausa|para|parar|sigue|busca|buscar|buscame|muestra|muestrame|ensename|mostrar|enciende|apaga la|apaga el|sube|subir|baja|bajar|silencia|silenciar|bloquea|bloquear|recuerdame|recordarme|avisame|despiertame|ve a|vuelve|haz una captura|recuerda|olvida|apunta|lanza|inicia|lee|leeme|leer|dime|dame|reproduce|reproducir|quita|activa|desactiva
  ouvre|ouvrir|ouvre-moi|ferme|fermer|mets|mettre|mets-moi|joue|arrete|lance|lancer|cherche|chercher|cherche-moi|recherche|montre|montre-moi|affiche|allume|eteins la|eteins le|monte|monter|baisse|baisser|coupe|couper|verrouille|verrouiller|rappelle-moi|me rappeler|reveille-moi|va sur|va a|reviens|fais une capture|souviens-toi|oublie|note|lis|lis-moi|dis-moi|donne-moi|active|desactive`, starts);
const [FACT, FACTS] = perLine([
  "what(?:'s| is| are| was| were) (?:the|my|a|an|your|on|in)", 'what time is it', 'what day is (?:it|today)', "what's today", "who(?:'s| is| was| are| wrote| made| painted| invented| directed)", "where(?:'s| is| are| was)", "when(?:'s| is| was)", 'what does .* mean', 'define', 'any (?:new |unread |more )?(?:mail|e-?mails?|messages|reminders|events|meetings)', '(?:do i have|have i got|are there) any(?:thing)?',
  'que (?:hora es|dia es|es|son|significa|tengo|hay)', 'cual es (?:la|el|mi)', 'quien (?:es|fue|era|escribio|pinto|invento)', 'donde (?:esta|estan|queda)', 'cuando (?:es|fue)', '(?:tengo|hay) (?:algun |algo |correo|mensajes|reuniones|recordatorios)',
  "quelle heure est[- ]il", "quel jour (?:est|sommes)", "(?:quelle|quel) est (?:la|le|l'|ma|mon)", "c'est quoi", "qu'est-ce que(?: c'est)?", "qui (?:est|etait|a ecrit|a peint|a invente)", "ou (?:est|sont|se trouve)", "quand (?:est|etait)", "(?:j'ai|ai-je|est-ce que j'ai) (?:des |un |du )(?:mails?|messages|courriels?|rendez-vous|rappels)",
].join('|').replace(/\|(?=que \(\?:hora es|quelle heure est)/g, '\n'), starts);
// "yes", "go on", "do it": the answer to what was asked before
const GO_ON = /^(?:yes|yep|yeah|sure|ok(?:ay)?|do it|go (?:on|ahead)|continue|please do|correct|exactly|si|claro|vale|hazlo|adelante|sigue|continua|exacto|oui|ouais|d'accord|vas-y|fais-le|continue|exactement)(?:[ ,]+(?:please|sir|jarvis|por favor|s'il te plait|do it|go ahead|hazlo|vas-y|thanks|gracias|merci))*[ .!]*$/;
const AND = /^(?:and|y|et|what about|how about|que tal|y si|et si|same for|lo mismo|pareil)\b/;

const ORDER = ['none', 'short', 'full'];
const most = (a, b) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/**
 * @param {string} text the message
 * @param {{ attached?: boolean, previous?: string }} o attached: files or pictures came with it; previous: the user's message before this one
 * @returns {'none'|'short'|'full'}
 */
export function thinkNeed(text, { attached = false, previous = '' } = {}) {
  const raw = String(text ?? '');
  if (attached || CODE.test(raw)) return 'full';
  const all = plain(raw);
  if (GO_ON.test(all)) return previous ? thinkNeed(previous) : 'none';
  const t = strip(all);
  const own = need(all, t);
  return previous && AND.test(all) ? most(own, thinkNeed(previous)) : own;
}

function need(all, t) {
  const count = t.split(' ').length;
  if (count > 45 || CORRECTION.test(all)) return 'full';
  if (TITLE.test(t) && count <= 10) return 'none';
  const act = ACT.test(t);
  const numbers = (t.match(NUMBER) ?? []).length;
  if (HARD.test(t) || (!act && (numbers > 1 || TOPIC.test(t)))) return 'full';
  if (count > 20 || numbers > 1 || WORK.test(t)) return 'short';
  if (act) return 'none';
  if (numbers) return 'short';
  if (FACT.test(t) && count <= 12) return 'none';
  if (!TALK.test(t)) return 'short';
  const rest = afterTalk(t); // "thanks. is Pluto a planet?", "great, now do the second one"
  return rest.split(' ').length > 2 ? need(rest, rest) : 'none';
}
const afterTalk = (t) => t.replace(TALK, '').replace(/^[ ,.!?¿¡]*(?:jarvis|sir)?[ ,.!?¿¡]*/, '');

/** What the note beside the message is for: 'chat' only a greeting, thanks or small talk; 'fact' a simple question; '' the rest. */
export function messageKind(text) {
  const t = strip(plain(text));
  if (TALK.test(t) && thinkNeed(text) === 'none' && (afterTalk(t).split(' ').length <= 2 || TALK.test(afterTalk(t)))) return 'chat';
  return FACT.test(t) ? 'fact' : '';
}

/** 'en', 'es' or 'fr' for a greeting, an action or a simple fact, by the words it starts with; '' when it is not clear. */
export function languageOf(text) {
  const t = strip(plain(text));
  const found = ['en', 'es', 'fr'].filter((_, i) => [TALKS, ACTS, FACTS].some((k) => k[i].test(t)));
  return found.length === 1 ? found[0] : '';
}
