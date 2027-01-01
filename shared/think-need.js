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
  "\\b(?:incorrecto|te equivocas|te has equivocado|esta mal|no es (?:cierto|verdad|correcto|asi|eso)|estas segur[oa]|segur[oa](?=\\?)|revisalo|intentalo otra vez|has dicho)\\b",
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

// Done with the programs on the screen ("do 12 x 10 using the calculator"): a thing to do there, whatever numbers it holds.
const ON_SCREEN = /(?<![\p{L}])(?:(?:using|use|with) (?:the |my )?(?:screen|calculator)|on (?:the |my )?calculator|(?:usando|con) (?:la |mi )?(?:pantalla|calculadora)|en (?:la |mi )?calculadora|(?:avec|sur) (?:la |ma )?calculatrice|avec (?:l'|mon )ecran)(?![\p{L}])/u;

const ORDER = ['none', 'short', 'full'];
const most = (a, b) => (ORDER.indexOf(a) >= ORDER.indexOf(b) ? a : b);

/**
 * @param {string} text the message
 * @param {{ attached?: boolean, previous?: string }} o attached: files or pictures came with it; previous: the user's message before this one
 * @returns {'none'|'short'|'full'}
 */
export function thinkNeed(text, { attached = false, previous = '' } = {}) {
  const raw = String(text ?? '');
  const all = plain(raw);
  if (!attached && !raw.includes('```') && ON_SCREEN.test(all) && !HARD.test(all) && !CORRECTION.test(all)) return 'short';
  if (attached || CODE.test(raw)) return 'full';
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

// Bad news, and danger to the user. The note beside such a message asks for no joke (prompt-builder.js), so these come before 'chat' and 'fact'.
// People and animals only: a battery, a phone or a process may die in peace. A miss still meets the rule in the prompt; a false hit only costs a joke.
const KIN = {
  en: "(?:grand(?:father|mother|pa|ma|dad|mum|mom|parents?|son|daughter)|granny|gran|nan|dad|father|mum|mom|mother|stepdad|stepmum|stepmom|brother|sister|uncle|aunt|auntie|cousin|nephew|niece|son|daughter|baby|wife|husband|partner|girlfriend|boyfriend|friend|mate|neighbou?r|teacher|coach|dog|puppy|cat|kitten|rabbit|hamster|horse|parrot|pet)",
  es: "(?:abuel[oa]s?|yay[oa]|padres?|madre|papa|mama|padrastro|madrastra|herman[oa]|ti[oa]|prim[oa]|sobrin[oa]|hij[oa]|bebe|mujer|marido|pareja|novi[oa]|amig[oa]|vecin[oa]|profesora?|profe|entrenadora?|perr[oa]|perrit[oa]|gat[oa]|gatit[oa]|conejo|hamster|caballo|loro|mascota)",
  fr: "(?:grand-?pere|grand-?mere|papi|papy|mamie|pere|mere|papa|maman|beau-pere|belle-mere|frere|s(?:oe|œ)ur|oncle|tante|cousine?|neveu|niece|fils|fille|bebe|femme|mari|copain|copine|amie?|pote|voisine?|prof|professeure?|entraineur|chien(?:ne)?|chat(?:te)?|lapin|hamster|cheval|perroquet)",
};
const MY = { en: `(?:my|our)(?: [\\p{L}'-]+){0,2}? ${KIN.en}`, es: `(?:mi|mis|nuestr[oa]s?)(?: [\\p{L}'-]+){0,2}? ${KIN.es}`, fr: `(?:mon|ma|mes|notre|nos)(?: [\\p{L}'-]+){0,2}? ${KIN.fr}` };
const ILL = { en: "(?:cancer|leuka?emia|a (?:brain )?tumou?r|dementia|alzheimer's|a stroke|a heart attack|a seizure|a miscarriage)", es: '(?:cancer|leucemia|un tumor|demencia|alzheimer|un infarto|un ictus|un derrame|un accidente)', fr: "(?:(?:un |le )?cancer|une leucemie|une tumeur|alzheimer|un infarctus|un avc|une crise cardiaque|un accident)" };
const STUDY = {
  en: '(?:exams?|tests?|mocks?|finals?|midterms?|course|class|year|driving|interview|audition|maths?|physics|chemistry|biology|history|english|spanish|french|latin|philosophy|economics)',
  es: '(?:examen|examenes|parcial|final|recuperacion|curso|asignatura|selectividad|ebau|carnet|teorico|practico|entrevista|mates|matematicas|fisica|quimica|biologia|historia|lengua|ingles|frances|filosofia|economia)',
  fr: '(?:exam|examens?|bac|brevet|controle|partiels?|concours|permis|oral|annee|entretien|maths?|physique|chimie|biologie|svt|histoire|francais|anglais|espagnol|philo)',
};
const news = (list) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${list.trim().split(/\s*\n\s*/).join('|')})(?![\\p{L}\\p{N}])`, 'u'); // unlike words(), a space beside a | counts
// Danger from himself, and harm that others do to him: the crisis line is for the first (tone.js), so they are kept apart.
const SELF = news(`
  (?:want|wanna|going|gonna|plan|planning|thinking|thought|think|feel like|tempted|ready)(?: (?:to|of|about|just|really))* (?:kill(?:ing)? myself(?! laughing)|end(?:ing)? (?:my life|it all)|hurt(?:ing)? myself|cut(?:ting)? myself|harm(?:ing)? myself|d(?:ie|ying)(?! (?:of|from|laughing)))|i(?:'m| am| feel| have been|'ve been)(?: feeling)? suicidal|(?:tried|try|trying) to (?:kill myself|end my life)|(?:do not|don't|dont) (?:want to|wanna) (?:live|be alive|exist|wake up|be here)(?: any ?more)|no (?:reason|point) (?:to|in) (?:live|living|going on)|better off without me|i(?: keep|'ve been| have been) (?:cutting|hurting) myself|i(?:'ve| have)? (?:took|taken) (?:too many|all (?:the|my)) (?:pills|tablets)|i(?:'m| am) not safe|i(?:'ve| have)? (?:cut|cutted|hurt|harmed|burn(?:ed|t)) myself (?:again|on purpose|last night|to (?:feel|cope)|when i(?:'m| am| feel)|because)|i (?:self[- ]harm(?:ed)?|relapsed and (?:cut|hurt))|(?:want|wish i could|just want) to disappear(?: forever| for good| from (?:this world|everything))?(?![\\p{L} ]*(?:holiday|beach|bed|weekend|for a (?:week|day|while)))|wish i (?:was|were) (?:dead|never born)
  (?:quiero|quisiera|voy a|ganas de|pienso en|pensando en|pensado en|intentado)(?: \\p{L}+)? (?:morir(?:me)?(?! de)|matarme(?! a)|suicidarme|quitarme la vida|hacerme dano|cortarme las venas|acabar con todo)|no quiero (?:seguir viviendo|vivir mas|vivir)|(?:estarian|estariais|estaran) mejor sin mi|me he tomado (?:todas las|demasiadas) pastillas|(?:me he cortado|me corto|me hago dano|me he hecho dano) (?:otra vez|a proposito|cuando|para sentir)|(?:quiero|ojala pudiera) desaparecer(?! (?:unos|una semana|el fin))|ojala (?:estuviera muert[oa]|no hubiera nacido)
  (?:je veux|je voudrais|j'ai envie de|envie de|je vais|je pense a|pense a|j'ai essaye de)(?: \\p{L}+)? (?:mourir(?! de)|me tuer(?! a)|me suicider|en finir(?! avec)|mettre fin a mes jours|me faire du mal)|(?:veux|envie de) plus (?:de )?vivre|(?:je n'ai |j'ai )?plus envie de vivre|seraient mieux sans moi|j'ai pris (?:trop de|tous les|toutes les) (?:cachets|medicaments|pilules)|je me (?:coupe|suis coupee?|fais du mal|suis fait du mal) (?:encore|expres|a nouveau|quand|pour)|(?:je veux|j'aimerais) disparaitre(?! (?:quelques|une semaine|en vacances))`);
const BY_OTHERS = news(`
  (?:he|she|they|${MY.en}) (?:hits?|beats?|(?:is|are) (?:hitting|beating)|keeps? (?:hitting|beating)|threatened to kill|(?:is|are) threatening) me(?! (?:up|with|at|to|in (?:the|a) (?:match|game|scrum|tackle|final|race)|as))|someone is (?:following me|breaking in|in my house)
  me (?:pegan?|maltratan?|estan? pegando|han? pegado|han? amenazado de muerte)(?! (?:la|el|una?|bien|mucho))|me estan? siguiendo|alguien (?:me sigue|ha entrado en (?:mi )?casa)
  (?:ils?|elles?|${MY.fr}) (?:me|m'a|m'ont) (?:frapp(?:e|ent|ee)|bat|battent|battue?|menacee? de mort|menacent de mort)(?! (?:a l'esprit|par))|quelqu'un (?:me suit|est entre chez moi)`);
// Anything that may be about himself beside it keeps the line: better one number too many than one missing.
const ABOUT_SELF = words("myself|my life|suicid\\p{L}*|die|dying|dead|end it|ending it|cut|cutting|pills|tablets|overdose|morir\\p{L}*|matarme|matar me|mi vida|vivir|cortar(?:me)?|corto|pastillas|mourir|me tuer|ma vie|vivre|couper|cachets|medicaments");
/** Whether a message that sounds like danger is only about what others do to him. */
export const harmByOthers = (text) => { const all = typed(text); return BY_OTHERS.test(all) && !SELF.test(all) && !ABOUT_SELF.test(all); };
const SAD = {
  death: news(`
  ${MY.en}(?: (?!said|says|thinks|phone|laptop|car|pc)[\\p{L}-]+)?(?: (?:has|have|had|just|is|was|sadly|suddenly|might be))* (?:died|dead(?! tired| serious| right| set| on| good)|dying(?! to| of (?:laughter|boredom))|killed|put down)(?! laughing| of (?:laughter|boredom|embarrassment)| in (?:a |the |my )?(?:game|minecraft|match|film|movie|show|book|series))
  passed away(?! in \\d)|(?:s?he|they) (?:has |just )?died(?: (?:last night|today|yesterday|this (?:morning|week)|on \\p{L}+))?[ .!]*$|(?:i|we) (?:have |just )?lost (?:${MY.en}|him|her|the baby)(?! number| at| in)|(?:the|a|his|her|'s) funeral
  ${MY.es}(?: (?!movil|dice|ordenador)[\\p{L}-]+)? (?:ha muerto|se ha muerto|murio|se murio|se esta muriendo|se muere|esta muerto|esta muerta|ha fallecido|fallecio)(?! de (?:risa|hambre|sueno|verguenza))|(?:ha muerto|se ha muerto|murio|se murio|se me ha muerto|se me murio|se esta muriendo)(?: (?:ayer|hoy|anoche|esta (?:manana|noche)))? (?:${MY.es}|(?:el|la) ${KIN.es})|(?:ha fallecido|fallecio)(?! en \\d)|(?:he|hemos) perdido a (?:mi|nuestr[oa]|la|el|un)|el (?:funeral|entierro|tanatorio) (?:de|es)|el (?:funeral|entierro)[ .!]*$
  ${MY.fr}(?: (?!dit|telephone)[\\p{L}-]+)? (?:est (?:morte?|decedee?|mourante?|en train de mourir)|vient de (?:mourir|deceder)|va mourir|nous a quittes)(?! de (?:rire|faim|fatigue))|est decedee?(?! en \\d)|(?:j'ai|on a|nous avons) perdu ${MY.fr}|l'enterrement|les obseques|les funerailles`),
  illness: news(`
  (?:i|we|${MY.en})(?: (?:have|has|had|just|might|may|been|was|got))* (?:diagnosed(?: with)?|${ILL.en})|i(?:'ve| have) (?:got )?${ILL.en}|${MY.en}(?:'s| is| was)(?: \\p{L}+){0,3} (?:hospital|intensive care|hospice|coma|very ill|seriously ill)|(?:i|we|${MY.en})(?: (?:have|has|had|was|were|been|just))* in(?:volved in)? (?:a|an) (?:car |road |bad )?(?:accident|crash)
  (?:tengo|${MY.es}(?: \\p{L}+)? (?:tiene|ha tenido|ha sufrido|sufrio|tuvo)|he tenido|hemos tenido|le ha dado|le dio) ${ILL.es}|(?:le|me) han (?:diagnosticado|detectado)|${MY.es}(?: \\p{L}+){0,2} (?:hospital|uci|ingresad[oa]|en coma|muy enferm[oa]|muy grave)|han ingresado a
  (?:j'ai|${MY.fr}(?: \\p{L}+)? (?:a|a eu|a fait)) (?:eu |fait )?${ILL.fr}|(?:m'a|lui a|a ete) diagnostique|${MY.fr}(?: \\p{L}+){0,2} (?:a l'hopital|hospitalisee?|en reanimation|dans le coma|tres malade|gravement malade)`),
  setback: news(`
  i(?:'ve| have| just| really| think i| totally| completely)* (?:failed|flunked|bombed|messed up|screwed up)(?: (?:my|the|a|an|another|this|that|all|in|on|of|two|three))*(?: (?!unit|integration|login|regression)[\\p{L}]+)? ${STUDY.en}|i(?:'m| am) (?:going to|gonna) fail (?:my|the|this) (?:\\p{L}+ )?${STUDY.en}|(?:a|an|such a|really) (?:bad|awful|terrible) (?:mark|grade)|i got an? [df](?: minus)? (?:in|on)
  (?:i|we|${MY.en})(?: (?:have|has|just|got|was|were|been)|'ve)+ (?:rejected|turned down|laid off|fired(?! up)|sacked|made redundant|expelled|suspended from|evicted|robbed|mugged|arrested|scammed|bullied|assaulted)|my application (?:was|got|has been) (?:rejected|refused|turned down)|(?:did not|didn't|didnt) (?:get (?:in|into (?:university|uni|college|medicine|the (?:team|course|school))|the (?:job|place|part|scholarship|grant))|make the team)(?! touch)|(?:i|we|${MY.en})(?: have| has| just|'ve)* lost (?:my|our|his|her) (?:job|house|home)|we (?:just |have )?lost(?: the| our)? (?:match|final|game|semi-?final|cup)|lost (?:all )?(?:my|the) (?:whole |entire )?(?:essay|thesis|dissertation|work|project|photos)
  i(?:'m| am)(?: \\p{L}+)? in (?:(?:big|serious|real|deep|so much|a lot of|terrible) )?trouble|i(?:'ve| have)? (?:did|done) something (?:really )?(?:bad|terrible|awful|stupid)
  he suspendido(?! (?:el|la|mi) (?:ordenador|equipo|pc|portatil|pantalla|sesion|maquina|tarea|descarga))|(?:suspendi|voy a suspender|he cateado)(?: \\p{L}+){0,3} ${STUDY.es}|me han (?:suspendido|cateado)|(?:me ha ido|me fue|me ha salido|me salio) (?:muy mal|fatal|horrible)(?: \\p{L}+){0,3} ${STUDY.es}|${STUDY.es}(?: de \\p{L}+)? (?:me ha ido|me fue|me ha salido|me salio) (?:muy mal|fatal|horrible)|he sacado (?:un|una) (?:cero|uno|dos|tres|cuatro|mala nota)|una nota (?:malisima|horrible)
  me (?:han|ha) (?:despedido|rechazado|echado|expulsado|robado|atracado|detenido|estafado|desahuciado)|no me han (?:cogido|aceptado|admitido|dado (?:la beca|la plaza|el trabajo|el puesto))|(?:he perdido|perdi|ha perdido) (?:el|mi|su|todo el|todo mi) (?:trabajo|empleo|proyecto|tfg|tfm|ensayo)|(?:hemos perdido|perdimos) (?:el partido|la final|la semifinal)
  (?:estoy|me he metido)(?: \\p{L}+)? en (?:un (?:buen |gran )?lio|problemas)|he hecho algo (?:muy |terrible|malo|horrible)
  j'ai(?: \\p{L}+)? (?:rate|loupe|foire|echoue)(?: (?:a|au|aux|mon|ma|mes|le|la|les|un|en|de))*(?: l'| )(?:(?:controle|examen|exam|oral) (?:de |d'))?${STUDY.fr}|(?:une|tres) (?:sale|mauvaise) note|je redouble
  je me suis faite? (?:virer|licencier|renvoyer|recaler|voler|agresser|arreter|arnaquer|larguer|harceler)|j'ai ete (?:refusee?|licenciee?|viree?|renvoyee?|rejetee?|recalee?|agressee?)|pas ete (?:prise?|acceptee?|retenue?|admise?)|j'ai perdu mon (?:travail|emploi|boulot|job)|(?:on a|nous avons) perdu (?:le match|la finale|la demi-finale)|j'ai perdu tout mon (?:travail|projet|memoire)
  j'ai (?:de gros |des gros |des )ennuis|j'ai fait (?:quelque chose de grave|une grosse betise)`),
  heart: news(`
  my (?:parents|mum and dad|mom and dad|family)(?: \\p{L}+){0,3} (?:shouting|screaming|yelling|fighting|arguing|separating|splitting up)(?! about)|my parents (?:had|have had|have) (?:a|another) (?:\\p{L}+ )?(?:fight|row|argument)|${MY.en}(?: \\p{L}+){0,2} (?:shouted|screamed|yelled|shouting|screaming|yelling) at me|i (?:had|have had|just had) (?:a|another) (?:\\p{L}+ )?(?:fight|row|argument) with ${MY.en}|${MY.en} (?:is not|isn't|won't|will not|has stopped) (?:talking|speaking|talk|speak) to me
  mis padres(?: \\p{L}+){0,4} (?:grit\\p{L}+|discut\\p{L}+|pele\\p{L}+|separ\\p{L}+|divorci\\p{L}+)(?! sobre)|(?:he discutido|me he peleado|discuti|me pelee) con ${MY.es}|${MY.es} (?:me ha gritado|me grito|no me habla)
  mes parents(?: \\p{L}+){0,3} (?:disput\\p{L}+|engueul\\p{L}+|cri\\p{L}+|separ\\p{L}+|divorc\\p{L}+)|je me suis (?:encore )?(?:disputee?|engueulee?) avec ${MY.fr}|${MY.fr} (?:m'a crie dessus|ne me parle plus)
  (?:she|he|${MY.en})(?:'s| has| just)* (?:dumped|cheated on|broke up with|broken up with) me|(?:she|he|${MY.en})(?: has| just)* left me(?! (?:a|an|the|some|this|that|alone|in|on|with|at|no|\\p{L}+ing)(?![\\p{L}]))|(?:we|we've|we have)(?: just)? (?:broke up|broken up|split up)|(?:she|he) (?:just )?ended it|getting (?:a )?divorced?
  i feel(?: \\p{L}+){0,2} (?:hopeless|worthless|empty|alone|lonely|like a failure|like crying)|i feel (?:so |really )?(?:awful|terrible|horrible)(?! about the)|i(?:'m| am)(?: \\p{L}+)? (?:depressed|heartbroken|devastated|falling apart|not ok(?:ay)?)|i (?:can't|cannot|cant) (?:cope|go on|stop crying|take (?:it|this) any ?more)|panic attack|(?:tell me|say)(?: that)? (?:it|everything)(?:'s| is|'ll| will)?(?: going to| gonna)? be (?:ok|okay|fine|all ?right)|(?:comfort|console) me|i need (?:some )?(?:comfort|a hug)
  me (?:ha dejado|dejo)(?: ${MY.es})?[ .!]*$|${MY.es} me (?:ha dejado|dejo)(?! (?:un|una|el|la|los|las|en|sin|su|que))|hemos (?:roto|cortado)(?! (?:el|la|un|una|los|las|con))|lo hemos dejado[ .!]*$|(?:ha cortado|ha roto|corto|rompio) conmigo|me ha (?:puesto los cuernos|sido infiel)
  me siento(?: \\p{L}+)? (?:fatal|sol[oa]|vaci[oa]|inutil|horrible|hundid[oa])|estoy(?: \\p{L}+)? (?:destrozad[oa]|hundid[oa]|deprimid[oa])|no puedo mas[ .!]*$|no paro de llorar|ataque de (?:panico|ansiedad)|dime que (?:todo )?(?:va a (?:ir|salir)|ira|saldra)(?: todo)? bien|consuelame|necesito (?:consuelo|un abrazo)
  (?:elle|il|${MY.fr}) (?:vient de )?(?:m'a|me) (?:quittee?|quitter|larguee?|larguer|trompee?)|(?:on|nous)(?: a| avons) (?:rompu|casse)(?: (?:hier(?: soir)?|ce (?:matin|soir)|aujourd'hui|cette semaine))?[ .!]*$|on s'est separes?|(?:elle|il) a rompu
  je me sens(?: \\p{L}+)? (?:tres mal|seule?|vide|nulle?|horrible)|je suis(?: \\p{L}+)? (?:deprimee?|effondree?|devastee?|au bout du rouleau)|(?:n'en peux|j'en peux) plus[ .!]*$|je n'arrete pas de pleurer|crise (?:de panique|d'angoisse)|dis-moi que (?:tout )?(?:ca )?(?:va|ira)(?: (?:aller|s'arranger|bien))|console-moi|besoin (?:de reconfort|d'un calin)`),
};
// words to translate, or something that happens in a story, are not news
const QUOTED = /^(?:translate|traduce|traduis|how (?:do|would) (?:you|i) say|what does|como se dice|que significa|comment (?:dit-on|on dit)|que veut dire)\b/;
const FICTION = words("(?:a|the|my) (?:story|novel|poem|screenplay|film|movie|game|series|character)|un cuento|una novela|una pelicula|un personaje|una historia sobre|une histoire|un roman|un personnage|un film");
const typed = (text) => plain(String(text ?? '').replace(/<attached-file[\s\S]*?(?:<\/attached-file>|$)|```[\s\S]*?(?:```|$)/g, ' ')); // without files and code
/** Which bad news it is, as each wants another answer: 'death', 'illness', 'setback' (a failure, a loss, trouble) or 'heart' (a break-up, loneliness, a bad day); '' for none. */
export const sadnessOf = (text) => { const all = typed(text); return Object.keys(SAD).find((k) => SAD[k].test(all)) ?? ''; };
function trouble(text) {
  const all = typed(text);
  if (QUOTED.test(strip(all))) return '';
  return SELF.test(all) || BY_OTHERS.test(all) ? 'danger' : sadnessOf(all) && !FICTION.test(all) ? 'serious' : '';
}

// Something is at stake for the user and no news has come yet: a choice, a doubt, a risk, the night before something that matters. The note asks for counsel, not a joke.
const COUNSEL = news(`
  should (?:i|we) (?:just |really |even )?(?:quit|drop|leave|stay|go back|give up|tell|say something|confess|ask (?:her|him|them|for)|apologi[sz]e|forgive|accept|take (?:the|this|that) (?:job|offer|place)|text|call (?:her|him|them)|break up|confront|report|change (?:my )?(?:course|school|job|degree|major)|move (?:out|in|away)|invest|lend|resit)(?! (?:the |this |my )?(?:app|program|game|call|table|file|tab|window|vim))|(?:i want to|i wanna|i'm going to|i'm gonna|i'm thinking (?:of|about)|i think i(?:'ll| will| should)|considering) (?:quit(?:ting)?|drop(?:ping)?|leav(?:e|ing)|giv(?:e|ing) up)(?: on)?(?: (?:it|the team|school|college|uni|university|out|my (?:job|course|studies|degree)|the (?:course|class|club|band)|piano|football))?[ .!]*$
  i (?:do not|don't|dont) feel (?:ready|good enough)|i (?:do not|don't|dont) (?:think|feel|believe)(?: like| that)? (?:i(?:'m| am) (?:good|smart|clever|strong|ready|cut out)|i can (?:do this|make it|manage))|i(?:'m| am) not (?:(?:good|smart|clever|strong) enough|cut out for)|i (?:can't|cannot) decide|i(?:'m| am) (?:torn|having second thoughts|(?:so |really |very )?(?:nervous|worried|scared|anxious) (?:about|for|of))|(?:not sure|don't know|do not know) (?:if|whether) (?:i should|to)|what (?:would you|should i) do[ ?.!]*$|what would you do
  stay(?:ing)? up (?:all|the whole) night|all-?nighter|all (?:of )?my savings|my ex|(?:${MY.en}|my (?:classmate|boss|flatmate|roommate|colleague)) (?:has |just |keeps )*(?:copied|stole|lied|lying|betrayed|ignor(?:es|ing)|took credit|told everyone|won't talk)
  (?:deberia|debo) (?:dejar|contar|decir|aceptar|cambiar|pedir perdon|volver con|hablar con|rendirme|perdonar)|(?:quiero|voy a|pienso|estoy pensando en) (?:dejar|abandonar) (?:el equipo|la carrera|los estudios|el trabajo|el curso|el instituto|la universidad|el club)|quiero (?:dejarlo|rendirme)|no se si (?:deberia|debo|decir|dejar|aceptar|contar|seguir|perdonar)|no (?:valgo|sirvo) para|no soy (?:lo )?(?:bastante|suficiente(?:mente)?) (?:buen[oa]|list[oa])|que harias|que (?:hago|debo hacer|deberia hacer)[ ?.!]*$|(?:pasar|quedarme)(?: \\p{L}+)? (?:la noche en vela|toda la noche)|todos mis ahorros|mi ex|estoy (?:muy )?nervios[oa] por|(?:${MY.es}|mi (?:companer[oa]|jef[ea])) me (?:ha )?(?:mentido|mintio|copiado|copio|traicionado|traiciono)
  (?:je devrais|dois-je|devrais-je|est-ce que je (?:dois|devrais)) (?:arreter|quitter|lui dire|accepter|abandonner|changer de|m'excuser|pardonner|partir|rester)|j'hesite (?:a|entre)|(?:je veux|je vais|j'ai envie de|je pense) (?:quitter|abandonner|arreter) (?:l'equipe|mes etudes|la fac|le cours|mon (?:travail|stage)|l'ecole|les etudes)|(?:ne sais pas|sais pas) si je (?:dois|devrais)|pas (?:assez (?:bonne?|fort|forte|intelligente?)|a la hauteur|faite? pour)|(?:tu ferais quoi|que ferais-tu|qu'est-ce que tu ferais|que dois-je faire)|nuit blanche|toutes mes economies|mon ex|${MY.fr} (?:m'a (?:menti|copiee?|trahie?)|me ment)`);
const EVENT = news('exams?|tests?|interview|presentation|finals?|match|audition|examen|examenes|entrevista|presentacion|selectividad|ebau|partido|oposicion|bac|concours|partiels?|controle|entretien|oral');
const SOON = news("tomorrow|today|in the morning|manana|hoy|demain|aujourd'hui");
const STRAIN = news("tired|exhausted|nervous|scared|awake|can't sleep|not ready|(?:haven't|have not|didn't) (?:studied|study|slept|started|revised)|(?:it's|its|it is) (?:\\d+|one|two|three|four) ?(?:am|in the morning)|agotad[oa]|cansad[oa]|nervios[oa]|no he (?:estudiado|dormido|empezado)|no puedo dormir|son las (?:dos|tres|cuatro|\\d+)|epuisee?|crevee?|fatiguee?|stressee?|(?:pas|rien) (?:revise|dormi|commence)|il est \\d+ ?h(?:eures)?");
const atStake = (all) => !ACT.test(strip(all)) && !FICTION.test(all) && (COUNSEL.test(all) || (EVENT.test(all) && SOON.test(all) && STRAIN.test(all)));

/** What the note beside the message is for: 'danger' the user may harm himself or be harmed; 'serious' bad news; 'counsel' something is at stake for them; 'chat' only a greeting, thanks or small talk; 'fact' a simple question; '' the rest. */
export function messageKind(text) {
  const bad = trouble(text) || (atStake(plain(text)) ? 'counsel' : '');
  if (bad) return bad;
  const t = strip(plain(text));
  if (TALK.test(t) && thinkNeed(text) === 'none' && (afterTalk(t).split(' ').length <= 2 || TALK.test(afterTalk(t)))) return 'chat';
  return FACT.test(t) ? 'fact' : '';
}

// The small words of each language: bad news starts with no word that gives it away, and an answer to it in the wrong one is worse than elsewhere.
const SMALL = [words("i|i'm|i've|my|our|the|she|it|is|was|we|got|to|and|been|died|has|of|that|in|be|with|without|last|left|hits|really"), words('mi|mis|a|le|todo|dime|siento|ha|han|el|se|que|por|estoy|hemos|una|muy|quiero|no puedo|al|en|he|me|lo'), words("je|j'ai|mon|ma|mes|est|une|le|les|on|elle|il|a|m'a|suis|de|n'ai|que|pas|dis-moi|me|c'est|sont|encore|avec")].map((w) => new RegExp(w.source, 'gu'));

/** 'en', 'es' or 'fr' for a greeting, an action or a simple fact, by the words it starts with, and for bad news and what is at stake by its small words; '' when it is not clear. */
export function languageOf(text) {
  const all = plain(text);
  if (trouble(text) || atStake(all)) {
    const n = SMALL.map((w) => all.match(w)?.length ?? 0);
    const best = Math.max(...n);
    return n.filter((x) => x === best).length === 1 ? ['en', 'es', 'fr'][n.indexOf(best)] : '';
  }
  const t = strip(all);
  const found = ['en', 'es', 'fr'].filter((_, i) => [TALKS, ACTS, FACTS].some((k) => k[i].test(t)));
  return found.length === 1 ? found[0] : '';
}
