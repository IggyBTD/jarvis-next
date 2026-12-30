// Words for the memory: the same words written differently count as one, common words count for nothing, dates like "last week" become days,
// and secrets are recognised so they are never kept. English, Spanish and French, without accents. Pure functions, no state.

export const plain = (t) => String(t ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
const list = (t) => t.trim().split(/\s+/);

// A message without attached files, code and quoted lines. From the first opening tag to the LAST closing one, so a file that holds a closing
// tag cannot pass the rest of itself off as his words.
export const noBlocks = (text) => String(text ?? '').replace(/<attached-file\b[\s\S]*<\/attached-file>|<attached-file\b[\s\S]*$/g, ' ').replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/^\s*>.*$/gm, ' ').trim();
const TASK = /(?:translat|proofread|summari[sz]|rewrite|rephrase|correct this|corrige|traduc|traduz|tradui|resum|reescrib|reformul|analy[sz]e this|analiza|what does|qué significa|que signifie)[^\n:"“«]*[:"“«]/iu;
const ONE_MESSAGE = 1500; // a longer paragraph was pasted, not typed
/** Only what the person says as himself: also without long quotations, pasted text and the text of a translation or homework task. */
export function ownWords(text) {
  let t = noBlocks(text).replace(/[“«][^”»]{40,}[”»]|"[^"]{40,}"/g, ' ');
  const task = TASK.exec(t);
  if (task) t = t.slice(0, task.index + task[0].length);
  const pasted = /:[ \t]*\n/.exec(t);
  if (pasted && t.length - pasted.index > 200) t = t.slice(0, pasted.index);
  return t.split(/\n+/).filter((p) => p.length <= ONE_MESSAGE).join('\n').trim();
}

// Words that say nothing about the subject: grammar, and what everybody says about everything. One list for each language (langOf uses that).
// ponytail: a list, not statistics. A memory that comes up out of place means its cue is too common: add the word here and the message to the test.
const COMMON = {
  en: new Set(list(`a an the and or but if so as at by for from in into of off on onto out over to up down with without about above after again against all almost also always any anyone anything around away back be been being before below between both can cannot could did do does doing done down each either else enough even ever every everyone everything few first get gets getting give given go goes going gone gonna good got great had has have having he her here hers him his how i im id ill ive is isn it its just keep kind know last later least less let lets like likes little long look looks lot made make makes making many may maybe me mean might mine more most much must my myself need needs never new next nice no none not nothing now ok okay old on once one ones only other others our ours own people perhaps please pretty put quite rather really right said same say says see seem seems shall she should show since some someone something soon still such sure take takes tell than thank thanks that their them then there these they thing things think this those though through till time today together tomorrow tonight too try two three under until us use used user using very want wants was way we well went were what whatever when where whether which while who whom whose why will wish won work works working would yeah yes yesterday yet you your yours yourself don doesn didn isn aren wasn weren ll ve re couldn wouldn shouldn hasn haven hadn sir jarvis hey hi hello day days week weeks month months year years morning afternoon evening night hour hours minute minutes question answer idea ideas problem help better best bad worse big small high low part name named called call remember remind forget find found start started stop come comes came coming talk talking told ask asked bit feel feeling felt happy fine actually already anyway probably everybody nobody somebody dont cant wont whats thats plan plans prefer prefers another open close play set turn send read write written number word words example second end place point case fact reason guess hope left mention mentioned discuss discussed conversation chat home house city town school walk`)),
  es: new Set(list(`a al algo alguien algun alguna algunas algunos alli ahi aqui ahora antes aquel aquella asi aun aunque ayer bien bueno buena buenos buenas cada casi como con contra cosa cosas creo cual cuales cuando cuanto de del desde despues dia dias dice dijo donde dos el ella ellas ello ellos en entonces entre era eran es esa esas ese eso esos esta estaba estado estan estar estas este esto estos estoy fue fueron fui gran grande ha haber habia hace hacer haces hago han hasta hay he hecho hola hora horas hoy ir la las le les lo los luego malo manana mas mayor me mejor menos mes meses mi mia mio mis mismo mucha muchas mucho muchos muy nada nadie ni ningun ninguna no noche nos nosotros nuestro nueva nuevo nunca o os otra otras otro otros para pero poco podria por porque pues puede puedes puedo que quien quiero quieres quiere quizas se sea semana semanas senor ser sera si sido siempre sin sobre solo son soy su sus tal tambien tan tanto tarde te tener tengo tiene tienes tiempo toda todas todo todos trabajo tres tu tus un una unas uno unos usuario va vamos van vaya ver vez veces voy y ya yo dime dame recuerda recuerdas olvida pregunta idea ideas problema ayuda llama llamas llamo decir digo haciendo gusta gustan prefiere acuerdas hablar hablamos dijiste dije casa ciudad colegio escuela llamaba`)),
  fr: new Set(list(`a ai as au aux aussi autre autres avant avec avoir avait avez beaucoup bien bon bonne car ce ceci cela celle celui ces cet cette chaque chez chose choses comme comment dans de deja demain depuis des deux dire dis dit dois doit donc du elle elles en encore entre es est et etais etait etant etat ete etes etre eu eux fais fait faire faut fois hier ici il ils j je jour jours jusque l la le les leur leurs lui m ma maintenant mais mal matin me meme merci mes mien moi moins mois mon monsieur n ne ni non nos notre nous nouveau nouvelle on ont ou oui par parce pas peu peut peux plus pour pourquoi pourrais pres puis qu quand que quel quelle quelles quels quelque quelques qui quoi rien s sa sais sans sera ses seulement si sien soir sommes sont sous souvent soit suis sur ta tant te tellement temps tes toi ton toujours tous tout toute toutes tres trois trop tu un une utilisateur vais vas vers veut veux voici voila voir vos votre vous vrai vraiment semaine semaines an ans annee heure heures aujourd hui question idee idees probleme aide appelle appelles souviens rappelle oublie parler parle disais aime aimes prefere travail grand petit mieux meilleur maison ville ecole`)),
};
// Grammar in one of the lists, and a thing in another language: a car, a son, the sea, a van, a French cat. Such a word counts for nothing
// only in a text whose other small words are of the language that lists it; alone, as a cue is, it counts.
const ELSEWHERE = { car: 'fr', son: 'es fr', sea: 'es', van: 'es', chat: 'en' };
function isCommon(w, lang) {
  if (Object.hasOwn(ELSEWHERE, w)) return !!lang && ELSEWHERE[w].includes(lang);
  return COMMON.en.has(w) || COMMON.es.has(w) || COMMON.fr.has(w);
}
function grammarOf(all) {
  const rest = all.filter((w) => !Object.hasOwn(ELSEWHERE, w));
  const lang = langOf(rest.join(' '));
  return rest.some((w) => COMMON[lang].has(w)) ? lang : null;
}

// When something is, not what it is about: read as a date (whenOf), never as a cue.
const WHEN_WORDS = new Set(list(`monday tuesday wednesday thursday friday saturday sunday lunes martes miercoles jueves viernes sabado domingo lundi mardi mercredi jeudi vendredi samedi dimanche weekend ago pasado pasada proximo proxima dernier derniere prochain prochaine
  january february march april june july august september october november december enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre`));

// The family is one word each, whatever the language.
const KIN = Object.fromEntries(['mother mom mum mommy mummy mama madre mere maman', 'father dad daddy padre pere papa', 'sister hermana soeur', 'brother hermano frere', 'grandmother grandma granny abuela grandmere mamie', 'grandfather grandpa grandad abuelo grandpere papi',
  'son hijo fils', 'daughter hija fille', 'uncle tio oncle', 'aunt tia tante', 'cousin primo prima cousine', 'parents padres', 'wife esposa mujer', 'husband esposo marido mari', 'girlfriend novia copine', 'boyfriend novio copain'].flatMap((g) => list(g).map((w) => [w, `=${list(g)[0]}`])));
export const isKin = (s) => s.startsWith('=');

// "exams" and "exam", "cansado" and "cansada", "training" and "train" are the same word. Rough on purpose; both sides go through it.
export function stem(w) {
  if (Object.hasOwn(KIN, w)) return KIN[w];
  if (w.length > 3 && w.endsWith('s') && Object.hasOwn(KIN, w.slice(0, -1))) return KIN[w.slice(0, -1)];
  let s = w;
  if (s.length >= 7 && s.endsWith('ing')) s = s.slice(0, -3).replace(/([^aeiouls])\1$/, '$1');
  else if (s.length >= 6 && s.endsWith('ed')) s = s.slice(0, -2).replace(/([^aeiouls])\1$/, '$1');
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1);
  else if (s.length >= 4 && /(?:eau|eu)x$/.test(s)) s = s.slice(0, -1); // French bateaux, cheveux
  else if (s.length >= 5 && s.endsWith('aux')) s = `${s.slice(0, -3)}al`; // animaux
  if (s.length >= 6 && s.endsWith('ee')) s = s.slice(0, -2); // French fatiguee and fatigue
  else if (s.length >= 5 && /[aeo]$/.test(s)) s = s.slice(0, -1);
  if (s.length >= 4 && s.endsWith('ce')) s = s.slice(0, -1); // Spanish luces and luz
  return s.replace(/y$/, 'i').replace(/(?<=..)z$/, 'c');
}
export const words = (t) => plain(t).replace(/œ/g, 'oe').replace(/grand-([mp])ere/g, 'grand$1ere').match(/[\p{L}\p{N}]+/gu) ?? [];
const says = (w, lang) => w.length > 1 && !/^\d+$/.test(w) && !isCommon(w, lang) && !WHEN_WORDS.has(w);
/** The words that say what a text is about, each once. */
export const stems = (t) => { const all = words(t), lang = grammarOf(all); return [...new Set(all.filter((w) => says(w, lang)).map(stem))]; };
export const commonWord = (w) => !says(w);

/** 'en', 'es' or 'fr' by the small words of a text. */
export function langOf(t) {
  const all = words(t);
  const n = (l) => all.filter((w) => COMMON[l].has(w)).length + (l === 'es' && /[ñ¿¡]/i.test(t) ? 1 : 0) + (l === 'fr' && /[çèêœ]/i.test(t) ? 1 : 0);
  const [en, es, fr] = [n('en'), n('es'), n('fr')];
  return es > en && es >= fr ? 'es' : fr > en ? 'fr' : 'en';
}

// ---- subjects that need tact ------------------------------------------------------------------------------------------------
const anyOf = (t) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${t.trim().split(/\s*\|\s*/).filter(Boolean).join('|')})(?![\\p{L}\\p{N}])`, 'u');
// health, grief, love, money trouble, conflict, belief
const DELICATE = anyOf(`cancer|tumou?r|chemo(?:therapy)?|illness|disease|diagnos(?:ed|is)|depress(?:ed|ion|ive)|anxiety|panic attacks?|therap(?:y|ist)|treatment|hospital|surgery|miscarriage|pregnan(?:t|cy)|suicid(?:e|al)|self-harm|addict(?:ed|ion)|alcoholic|died|dead|death|dying|funeral|passed away|grief|divorced?|break ?up|broke up|broken up|cheated on|in debt|debts?|bankrupt(?:cy)?|laid off|bullied|bullying|abus(?:e|ed|ive)|atheist|religio(?:n|us)|
  tumor|quimio(?:terapia)?|enfermedad|enferm[oa]|diagnostico|depresion|deprimid[oa]|ansiedad|ataques? de panico|terapia|psicologo|tratamiento|operacion|cirugia|aborto|embarazada|suicid(?:io|arse)|adiccion|murio|muerto|muerta|muerte|fallecio|fallecido|funeral|entierro|duelo|divorci(?:o|ado|ada)|separacion|ruptura|rompi(?:o|mos)|deudas?|despidieron|acoso|maltrato|ateo|
  maladie|malade|diagnostic|depression|deprimee?|anxiete|crises? d'angoisse|therapie|psychologue|traitement|hopital|chirurgie|fausse couche|enceinte|suicide|mort|morte|decedee?|deces|enterrement|obseques|deuil|divorcee?|rupture|rompu|dettes?|licencie|harcelement|athee`);
export const isDelicate = (t) => DELICATE.test(plain(t));
const BAD_NEWS = anyOf(`failed|fail|rejected|rejection|fired|lost|lose|losing|sacked|sick|ill|in pain|hurts?|accident|crashed|sad|crying|cried|awful|terrible|horrible|worst|devastated|ended it|left me|dumped|bad (?:news|day|mark|grade)|
  suspendi(?:do)?|suspenso|rechazad[oa]|rechazaron|perdi|perdimos|perdido|accidente|triste|llorando|fatal|me (?:ha )?dej(?:o|ado)|malas? (?:noticias?|notas?)|
  rate|echoue|recalee?|refusee?|viree?|perdu|pleure|affreux|m'a (?:quittee?|larguee?)|mauvaises? (?:nouvelles?|notes?)`);
export const isBadNews = (t) => BAD_NEWS.test(plain(t)) || isDelicate(t);
export const isFirstPerson = (t) => /(?<![\p{L}])(?:i|me|my|mine|myself|yo|mi|mis|tengo|estoy|soy|je|j'\p{L}+|moi|mon|ma|mes|m'\p{L}+)(?![\p{L}])/u.test(plain(t));

// ---- days ------------------------------------------------------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
/** The local day of a date, 'YYYY-MM-DD'. */
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** A stored date: a bare day is that day here, not in Greenwich. null when it is not one. */
export function toDate(v) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v ?? '');
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(v ?? NaN);
  return Number.isNaN(+d) || (m && d.getDate() !== +m[3]) ? null : d;
}
const MONTH = ['january enero janvier', 'february febrero fevrier', 'march marzo mars', 'april abril avril', 'may mayo mai', 'june junio juin', 'july julio juillet', 'august agosto aout', 'september septiembre septembre', 'october octubre octobre', 'november noviembre novembre', 'december diciembre decembre'].map(list);
const WEEKDAY = ['sunday domingo dimanche', 'monday lunes lundi', 'tuesday martes mardi', 'wednesday miercoles mercredi', 'thursday jueves jeudi', 'friday viernes vendredi', 'saturday sabado samedi'].map(list);
const COUNT = { a: 1, an: 1, one: 1, un: 1, una: 1, une: 1, uno: 1, two: 2, dos: 2, deux: 2, three: 3, tres: 3, trois: 3, four: 4, cuatro: 4, quatre: 4, five: 5, cinco: 5, cinq: 5, six: 6, seis: 6 };
const MN = MONTH.flat().join('|'), WD = WEEKDAY.flat().join('|'), CN = `\\d{1,3}|${Object.keys(COUNT).join('|')}`;
const UNIT = { d: /^(?:da|di|jo)/, w: /^(?:we|se)/, m: /^m/, y: /^(?:y|an)/ };
const unitOf = (u) => Object.keys(UNIT).find((k) => UNIT[k].test(u));
const indexIn = (groups, w) => groups.findIndex((g) => g.includes(w));
const on = (y, m, d) => new Date(y, m, d);

/**
 * The days a text speaks of: { from, to, rest } (to is not included; rest is the text without the date), or null.
 * A month or weekday without more is the last one, or the coming one with ahead.
 */
export function whenOf(text, now = new Date(), { ahead = false } = {}) {
  const t = plain(text), y = now.getFullYear(), m = now.getMonth(), d = now.getDate();
  const span = (u, n) => { // the whole day, week, month or year, n units from now
    if (u === 'd') return [on(y, m, d + n), on(y, m, d + n + 1)];
    if (u === 'w') { const mon = d - ((now.getDay() + 6) % 7) + n * 7; return [on(y, m, mon), on(y, m, mon + 7)]; }
    if (u === 'm') return [on(y, m + n, 1), on(y, m + n + 1, 1)];
    return [on(y + n, 0, 1), on(y + n + 1, 0, 1)];
  };
  const month = (i, year) => { const yy = year ? +year : ahead ? (i < m ? y + 1 : y) : i > m ? y - 1 : y; return [on(yy, i, 1), on(yy, i + 1, 1)]; };
  const day = (dd, name, year) => { const i = indexIn(MONTH, name); let yy = year ? +year : y; if (!year && !ahead && on(yy, i, +dd) > now) yy -= 1; if (!year && ahead && on(yy, i, +dd) < on(y, m, d)) yy += 1; return [on(yy, i, +dd), on(yy, i, +dd + 1)]; };
  const rules = [
    [/\b(\d{4})-(\d\d)-(\d\d)\b/, (x) => [on(+x[1], x[2] - 1, +x[3]), on(+x[1], x[2] - 1, +x[3] + 1)]],
    [/\b(?:the )?day before yesterday\b|\banteayer\b|\bavant-hier\b/, () => span('d', -2)],
    [/\b(?:the )?day after tomorrow\b|\bpasado manana\b|\bapres-demain\b/, () => span('d', 2)],
    [/\byesterday\b|\blast night\b|\bayer\b|\banoche\b|\bhier\b/, () => span('d', -1)],
    [/\btoday\b|\btonight\b|\bthis (?:morning|afternoon|evening)\b|\bhoy\b|\besta (?:manana|tarde|noche)\b|\baujourd'hui\b|\bce (?:matin|soir)\b/, () => span('d', 0)],
    [/\btomorrow\b|(?<!\b(?:la|una|cada) )\bmanana\b|\bdemain\b/, () => span('d', 1)],
    [new RegExp(`\\b(${CN}) (days?|weeks?|months?|years?) ago\\b`), (x) => span(unitOf(x[2]), -(COUNT[x[1]] ?? +x[1]))],
    [new RegExp(`\\b(?:hace|il y a) (${CN}) (dias?|semanas?|mes(?:es)?|anos?|jours?|semaines?|mois|ans?)\\b`), (x) => span(unitOf(x[2]), -(COUNT[x[1]] ?? +x[1]))],
    [/\b(last|this|next) (week|month|year)\b/, (x) => span(x[2][0], { last: -1, this: 0, next: 1 }[x[1]])],
    [/\b(?:la|el) (semana|mes|ano) (pasad[oa]|que viene|proxim[oa])\b/, (x) => span(unitOf(x[1]), x[2].startsWith('pas') ? -1 : 1)],
    [/\best[ae] (semana|mes|ano)\b/, (x) => span(unitOf(x[1]), 0)],
    [/\b(?:la |le |l')?(semaine|mois|an|annee) (derniere?|passee?|prochaine?)\b/, (x) => span(unitOf(x[1]), x[2].startsWith('pr') ? 1 : -1)],
    [/\b(?:cette|ce) (semaine|mois|annee)\b/, (x) => span(unitOf(x[1]), 0)],
    [new RegExp(`\\b(?:the |el |le )?(\\d{1,2})(?:st|nd|rd|th|er)? (?:of |de )?(${MN})(?: (?:de |of )?(\\d{4}))?\\b`), (x) => day(x[1], x[2], x[3])],
    [new RegExp(`\\b(${MONTH.map((g) => g[0]).join('|')}) (?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b`), (x) => day(x[2], x[1], x[3])],
    // "may" and "mars" are words too: a month needs in, en or last in front, or a year behind
    [new RegExp(`\\b(?:in|during|since|last|en|de|desde|depuis|(this|next)) (${MN})(?: (?:de |of )?(\\d{4}))?\\b`), (x) => month(indexIn(MONTH, x[2]), x[3] ?? (x[1] ? (x[1] === 'next' && indexIn(MONTH, x[2]) <= m ? y + 1 : y) : undefined))],
    [new RegExp(`\\b(${MN}) (?:de |of )?(\\d{4})\\b`), (x) => month(indexIn(MONTH, x[1]), x[2])],
    [new RegExp(`\\b(?:(last|next|this|on|el|le|ce) )?(${WD})(?: (pasado|que viene|proximo|dernier|passe|prochain))?\\b`), (x) => {
      const mark = x[1] === 'last' || /^(?:pasad|dern|pass)/.test(x[3] ?? '') ? 'past' : x[1] === 'next' || /^(?:que|prox|proch)/.test(x[3] ?? '') ? 'next' : '';
      const diff = (indexIn(WEEKDAY, x[2]) - now.getDay() + 7) % 7; // days until it, 0 is today
      return span('d', mark === 'next' || (ahead && mark !== 'past') ? diff || (mark ? 7 : 0) : diff - 7);
    }],
    [/\b(?:in|en) (20\d\d)\b/, (x) => [on(+x[1], 0, 1), on(+x[1] + 1, 0, 1)]],
  ];
  for (const [re, make] of rules) {
    const x = re.exec(t);
    if (!x) continue;
    const [from, to] = make(x);
    return { from, to, rest: `${t.slice(0, x.index)} ${t.slice(x.index + x[0].length)}`.trim() };
  }
  return null;
}

// ---- secrets ---------------------------------------------------------------------------------------------------------------
const luhn = (n) => [...n].reverse().reduce((s, c, i) => { const v = i % 2 ? +c * 2 : +c; return s + (v > 9 ? v - 9 : v); }, 0) % 10 === 0;
const IS = "(?:\\s*[=:]\\s*|\\s+(?:is|was|es|era|est|c'est)\\s*:?\\s+)";
const STRONG = "(?:pass ?words?|pass ?codes?|pass ?phrases?|passwd|pwd|contrasenas?|mots? de passe|mdp|(?<!\\b(?:le|un|du) )pin(?: ?(?:code|number))?|api[ _-]?keys?|private keys?|secret keys?|access tokens?|recovery (?:codes?|phrase)|seed phrase|cvv|cvc)";
const FILLER = '(?:too|very|not|so|really|always|never|still|wrong|weak|strong|the same|expired|gone|changed|different|muy|no|siempre|la misma|demasiado|trop|tres|pas|toujours|le meme|en|in|on|to|needed|required|safe|saved|stored)\\b';
const SECRET = [
  new RegExp(`\\b${STRONG}\\b(?: [^\\s;]+){0,6}?${IS}(?!${FILLER})\\S`), // "the wifi password at home is ..."
  new RegExp(`\\b${STRONG}[ :="']+(?=\\S*\\d)\\S{3,}`), //                "password hunter2"
  // a code, a key, a token: ordinary words, so only with something like a value behind them
  /(?<!\b(?:error|status|http|exit|zip|postal|post|country|area|dress|source|colou?r|de error|de estado) )\b(?:codes?|codigos?|pin|clave|token|secret|secreto|jeton|cle|combination|combinacion|combinaison)\b(?: (?!postale?\b|error\b|erreur\b|de error\b|d'erreur\b|review\b)[^\s;]+){0,5}?(?:\s*[=:]\s*|\s+)(?=[\p{L}\-_#]*\d)(?!(?:19|20)\d\d\b)[\p{L}\d\-_#]{4,}(?![.,/]\d)/u,
  new RegExp(`\\b\\d{3,8} (?:is|es|est)\\b(?: \\S+){0,3}? (?:${STRONG}|code|codigo|clave)\\b`),
  /\b(?:passport|pasaporte|passeport|dni|nie|nif|national insurance|social security|seguridad social|securite sociale|ssn|identity card|driving licen[cs]e|account number|numero de cuenta|numero de compte|cuenta bancaria|sort code|routing number|card number|numero de (?:la )?tarjeta|numero de (?:la )?carte)\b[^;]{0,30}?\b(?:[a-z]{0,3}\d[\d -]{4,}\d|(?=(?:[a-z]*\d){5})[a-z\d]{6,})/,
];
const TOKENS = [
  /-----BEGIN [A-Z ]+/, /:\/\/[^\s/:@]+:[^\s/@]+@/, /\beyJ[\w-]{10,}\.[\w-]+/, /\b(?:sk|pk|rk|ghp|gho|ghs|glpat|xox[abps]|hf|npm|tskey|github_pat|ntn|secret)[-_][\w-]{8,}/, /\b(?:AKIA|AIza)[\w-]{12,}/, /\bya29\.[\w-]+/,
  /\b[0-9a-f]{32,}\b/i, /(?<![\w/.-])(?=[\w+=-]*[a-z])(?=[\w+=-]*[A-Z])(?=[\w+=-]*\d[\w+=-]*\d)[\w+=-]{20,}(?![\w/.])/,
  /\b\d{3}-\d{2}-\d{4}\b/, /\b[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]\b/, /\b[12] ?\d{2} ?(?:0[1-9]|1[0-2]) ?(?:\d{2}|2[AB]) ?\d{3} ?\d{3}(?: ?\d{2})?\b/, // identity numbers: US, UK, France
];
/** True when a text holds a password, code, token, key, card, bank or identity number. Exam marks, dates, prices and phone numbers pass. */
export function secretIn(text) {
  const raw = String(text ?? ''), t = plain(raw);
  if (SECRET.some((r) => r.test(t)) || TOKENS.some((r) => r.test(raw))) return true;
  for (const [n] of raw.replace(/\b\d{4}-\d\d-\d\d\b/g, ';').matchAll(/(?<![\d+])\d(?:[ -]?\d){12,18}(?!\d)/g)) if (luhn(n.replace(/\D/g, ''))) return true; // cards
  for (const [n] of raw.toUpperCase().matchAll(/\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,3})?\b/g)) if (n.replace(/\D/g, '').length >= 12) return true; // IBAN
  for (const [, x, n, c] of raw.toUpperCase().matchAll(/\b([XYZ]?)(\d{7,8})[ -]?([A-Z])\b/g)) if ((x + n).length === 8 && 'TRWAGMYFPDXBNJZSQVHLCKE'[+`${x ? 'XYZ'.indexOf(x) : ''}${n}` % 23] === c) return true; // Spanish DNI and NIE
  return false;
}

/** A search for one word (a stem) in plain texts, in every way it is written: (plainText) => its place, or -1. Fast enough for old chats. */
export function finder(s) {
  const root = s.replace(/i$/, '');
  // "luc" is also written luz, "animal" also animaux
  const starts = isKin(s) ? Object.keys(KIN).filter((w) => KIN[w] === s) : [root, ...(root.endsWith('c') ? [`${root.slice(0, -1)}z`] : []), ...(root.endsWith('al') ? [`${root.slice(0, -1)}u`] : [])];
  return (text) => {
    for (const p of starts) {
      for (let i = text.indexOf(p); i >= 0; i = text.indexOf(p, i + 1)) {
        if ((!i || !/[\p{L}\p{N}]/u.test(text[i - 1])) && stem(/^[\p{L}\p{N}]+/u.exec(text.slice(i, i + 40))[0]) === s) return i;
      }
    }
    return -1;
  };
}
