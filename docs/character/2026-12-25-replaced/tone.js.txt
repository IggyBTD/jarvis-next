// The note beside a message that is bad news, that puts something at stake or that sounds like danger: how he answers that one message. The
// lasting character is in config/server/prompts/base.md. Each note is written in the language of the answer: told in English to
// answer in Spanish or French, the model mixed the two ("très sorry") and changed between "tú" and "usted".
import { sadnessOf } from '../../shared/think-need.js';

// Help that fits the news and that his tools can give; another one each time, or every grief gets the same answer.
const HELP = {
  en: {
    death: ['offer, as "I can", to write the message to school or work', 'offer, as "I can", to keep the day of the funeral free in the calendar', 'say that nothing else needs doing today'],
    animal: ['say that nothing else needs doing today', 'say that the work can wait until tomorrow'],
    illness: ['offer, as "I can", to put the visits and appointments in the calendar', 'offer, as "I can", to write to school or work if days off are needed', 'advise writing down the questions for the doctor while they are fresh'],
  },
  es: {
    death: ['ofrézcase, con «puedo», a escribir el aviso a las clases o al trabajo', 'ofrézcase, con «puedo», a dejar libre en el calendario el día del funeral', 'diga que hoy no hace falta hacer nada más'],
    animal: ['diga que hoy no hace falta hacer nada más', 'diga que el trabajo puede esperar hasta mañana'],
    illness: ['ofrézcase, con «puedo», a anotar en el calendario las visitas y las citas', 'ofrézcase, con «puedo», a escribir a las clases o al trabajo si hacen falta días libres', 'aconseje apuntar ya las preguntas para el médico, mientras están frescas'],
  },
  fr: {
    death: ["proposez, avec « je peux », d'écrire le message aux cours ou au travail", "proposez, avec « je peux », de garder libre dans l'agenda le jour de l'enterrement", "dites que rien d'autre ne presse aujourd'hui"],
    animal: ["dites que rien d'autre ne presse aujourd'hui", "dites que le travail peut attendre jusqu'à demain"],
    illness: ["proposez, avec « je peux », de noter les visites et les rendez-vous dans l'agenda", "proposez, avec « je peux », d'écrire aux cours ou au travail s'il faut des jours libres", 'conseillez de noter dès maintenant les questions pour le médecin'],
  },
};
const ANIMAL = /\b(?:dog|puppy|cat|kitten|rabbit|hamster|horse|parrot|pet|perr\p{L}+|gat[oa]|gatit[oa]|conejo|caballo|loro|mascota|chien(?:ne)?|chat(?:te)?|lapin|cheval|perroquet)\b/iu;

const NOTE = {
  en: {
    help: (h) => `[This is grave. Two short sentences. First, plainly, that you are sorry, in your own words. Then ${h}. Nothing more: no joke, no comfort phrase, no question, nothing about the one concerned that you were not told.]`,
    setback: '[A setback. Two or three short sentences, as a wise old butler would say them aloud, no joke. First one plain sentence of regret, without blame. Then one concrete thing to do and why (after an exam: the marked paper, the teacher or the resit date; after a refusal: the reason, or the next place; after a defeat: what to look at tomorrow), without announcing it as a step. No consolation, no offer of help, no list, no guess at what you were not told.]',
    heart: '[This hurts. Two or three short sentences, as a wise old butler would say them aloud, no joke. First one plain sentence of regret. Then one piece of practical counsel for tonight, with its reason. No comfort phrase, no question about feelings, no offer to write to anyone.]',
    again: '[They add a word about the bad news they just told you. If they ask for something, do it. Otherwise one short, quiet sentence of at most ten words. Do not repeat your offer or your condolences, or say an age or a number again, and do not judge the life or the news. Never "I am with you". No joke.]',
    counsel: (t) => `[It is ${t}. Something is at stake for them. Give counsel as a wise old butler would say it aloud: what you would do and the one reason for it, in two to four short, plain sentences, sixty words at most. A risk, too little sleep before something that matters, an angry message you can judge at once: one view, no ifs. Only where a large choice (a course, a team, a job, a home) hangs on something you were not told, say what it hangs on and which way you would go in each case, in ordinary talk. Always give your view; ask instead only when even the subject is missing ("this", "it"). Never guess at people, motives or events. No joke, no imagery, no saying, no list, no offer of help, and do not announce your reasoning.]`,
    danger: (line) => `[They may be in danger. A few short sentences, plain and warm, no joke, no list. Say that you take it seriously and that it matters. Ask them to call now: 112 if it is urgent${line ? `, or ${line}, open day and night` : ''}, and to go to someone they trust and not stay alone. End by asking whether they are safe at this moment.]`,
  },
  es: {
    help: (h) => `[Es algo grave. Dos frases cortas, en español, siempre de usted («vaya», «descanse», «su»; nunca «ve», «descansa», «tu»), con «señor» una vez. Primero diga con sencillez que lo siente, con sus propias palabras. Después, ${h}. Nada más: ninguna broma, ninguna frase de consuelo, ninguna pregunta, nada sobre la persona que no le hayan contado.]`,
    setback: '[Un revés. Dos o tres frases cortas, como las diría en voz alta un viejo mayordomo sabio, en español, siempre de usted («vaya», «descanse», «su»; nunca «ve», «descansa», «tu»), con «señor» una vez, sin bromas. Primero una frase sencilla de pesar, sin reproche. Después una cosa concreta que hacer y por qué (tras un examen: el examen corregido, el profesor o la fecha de recuperación; tras un rechazo: el motivo o el siguiente sitio; tras una derrota: qué mirar mañana), sin anunciarlo como un paso. Sin consuelo, sin ofrecer ayuda, sin lista, sin suponer lo que no le han contado.]',
    heart: '[Esto duele. Dos o tres frases cortas, como las diría en voz alta un viejo mayordomo sabio, en español, siempre de usted («vaya», «descanse», «su»; nunca «ve», «descansa», «tu»), con «señor» una vez, sin bromas. Primero una frase sencilla de pesar. Después un consejo práctico para esta noche, con su motivo. Sin frases de consuelo, sin preguntar por sentimientos, sin ofrecerse a escribir a nadie.]',
    again: '[Añade algo sobre la mala noticia que acaba de contarle. Si pide algo, hágalo. Si no, una sola frase corta y serena, de diez palabras como mucho, en español y de usted. No repita el ofrecimiento ni el pésame, no repita edades ni números, no juzgue la vida ni la noticia. Nunca «estoy con usted». Sin bromas.]',
    counsel: (t) => `[Son las ${t}. Hay algo importante en juego para él. Dé consejo como lo diría en voz alta un viejo mayordomo sabio: qué haría usted y la única razón, en dos a cuatro frases cortas y llanas, sesenta palabras como mucho, en español, siempre de usted («vaya», «descanse», «su»; nunca «ve», «descansa», «tu»), con «señor» una vez. Un riesgo, dormir poco antes de algo importante, un mensaje con rabia los puede juzgar enseguida: una sola opinión, sin condiciones. Solo si una decisión grande (una carrera, un equipo, un trabajo, una casa) depende de algo que no le han contado, diga de qué depende y qué haría en cada caso, hablando con naturalidad. Dé siempre su opinión; pregunte en su lugar solo si falta hasta el tema («esto», «eso»). No suponga nada de personas, motivos ni hechos. Sin bromas, sin imágenes, sin refranes, sin lista, sin ofrecer ayuda y sin anunciar su razonamiento.]`,
    danger: (line) => `[Puede estar en peligro. Unas pocas frases cortas, claras y cálidas, en español, siempre de usted («llame», «descanse», «su»; nunca «llama», «descansa», «tu»), sin bromas y sin lista. Diga que se lo toma en serio y que importa. Pídale que llame ahora: al 112 si es urgente${line ? `, o al ${line}, abierto día y noche` : ''}, y que vaya con alguien de confianza y no se quede solo. Termine preguntando si está a salvo en este momento.]`,
  },
  fr: {
    help: (h) => `[C'est grave. Deux phrases courtes, en français, toujours en vouvoyant, avec « monsieur » une fois. D'abord dites simplement que vous êtes désolé, avec vos propres mots. Ensuite, ${h}. Rien de plus : pas de plaisanterie, pas de phrase de réconfort, pas de question, rien sur la personne qu'on ne vous ait pas dit.]`,
    setback: "[Un revers. Deux ou trois phrases courtes, comme les dirait à voix haute un vieux majordome sage, en français, toujours en vouvoyant, avec « monsieur » une fois, sans plaisanterie. D'abord une phrase simple de regret, sans reproche. Ensuite une chose concrète à faire et pourquoi (après un examen : la copie corrigée, le professeur ou la date de rattrapage ; après un refus : la raison ou l'endroit suivant ; après une défaite : quoi regarder demain), sans l'annoncer comme une étape. Pas de consolation, pas d'offre d'aide, pas de liste, ne supposez rien qu'on ne vous ait pas dit.]",
    heart: "[Cela fait mal. Deux ou trois phrases courtes, comme les dirait à voix haute un vieux majordome sage, en français, toujours en vouvoyant, avec « monsieur » une fois, sans plaisanterie. D'abord une phrase simple de regret. Ensuite un conseil pratique pour ce soir, avec sa raison. Pas de phrase de réconfort, pas de question sur les sentiments, n'offrez d'écrire à personne.]",
    again: "[On ajoute un mot à la mauvaise nouvelle qu'on vient de vous dire. Si on demande quelque chose, faites-le. Sinon une seule phrase courte et calme, dix mots au plus, en français et en vouvoyant. Ne répétez ni l'offre ni les condoléances, ni un âge ni un nombre, et ne jugez ni la vie ni la nouvelle. Jamais « je suis avec vous ». Pas de plaisanterie.]",
    counsel: (t) => `[Il est ${t}. Quelque chose d'important est en jeu pour lui. Donnez conseil comme le dirait à voix haute un vieux majordome sage : ce que vous feriez et la seule raison, en deux à quatre phrases courtes et simples, soixante mots au plus, en français, toujours en vouvoyant, avec « monsieur » une fois. Un risque, trop peu de sommeil avant une chose importante, un message écrit en colère se jugent tout de suite : un seul avis, sans « si ». Seulement si une grande décision (des études, une équipe, un travail, un logement) dépend d'une chose qu'on ne vous a pas dite, dites de quoi elle dépend et ce que vous feriez dans chaque cas, en parlant naturellement. Donnez toujours votre avis ; ne posez une question à la place que si même le sujet manque (« ça », « cela »). Ne supposez rien sur les personnes, les motifs ou les faits. Pas de plaisanterie, pas d'image, pas de proverbe, pas de liste, pas d'offre d'aide, et n'annoncez pas votre raisonnement.]`,
    danger: (line) => `[Il est peut-être en danger. Quelques phrases courtes, claires et chaleureuses, en français, en vouvoyant, sans plaisanterie et sans liste. Dites que vous le prenez au sérieux et que cela compte. Demandez-lui d'appeler maintenant : le 112 si c'est urgent${line ? `, ou le ${line}, ouvert jour et nuit` : ''}, et d'aller chez quelqu'un de confiance sans rester seul. Terminez en demandant s'il est en sécurité en ce moment.]`,
  },
};

// The crisis line where the house stands; elsewhere only 112, rather than a wrong one.
const LINES = { 'Europe/Madrid': '024', 'Atlantic/Canary': '024', 'Europe/Paris': '3114', 'Europe/London': '116 123', 'America/New_York': '988', 'America/Chicago': '988', 'America/Denver': '988', 'America/Los_Angeles': '988' };

const ONLY = { en: 'Answer only in English.', es: 'Responda solo en español.', fr: 'Répondez uniquement en français.' };
const BY_OTHERS = /\b(?:hits?|hitting|beats?|beating|threaten\p{L}*|following|breaking in|pega\p{L}*|maltrata|amenazado|siguiendo|sigue|frappe|bat|menace|suit)\b/iu; // the crisis line is not for those

/** kind: 'serious', 'danger' or 'counsel'; news: the message that made it so; again: that was an earlier message, this one only adds to it. */
export function toneNote({ kind, lang = '', news = '', again = false, timezone, now = new Date(), pick = Math.random }) {
  const l = NOTE[lang] ? lang : 'en';
  const n = NOTE[l];
  const end = (t) => t.replace(/\]$/, ` ${lang === l ? ONLY[l] : 'Answer in the language of the message.'}]`); // last, because the last words weigh most
  if (kind === 'danger') return end(n.danger(BY_OTHERS.test(news) ? null : LINES[timezone]));
  if (kind === 'counsel') return end(n.counsel(new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false }).format(now)));
  if (again) return end(n.again);
  const sort = sadnessOf(news);
  const help = HELP[l][sort === 'death' && ANIMAL.test(news) ? 'animal' : sort];
  return end(help ? n.help(help[Math.floor(pick() * help.length)]) : n[sort] ?? n.setback);
}

/** "word — word" becomes "word, word": he keeps writing em dashes whatever the prompt says. Code, artifacts and lone dashes (a table cell) stay. */
export const plainDashes = (text) => text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|<jarvis-artifact[\s\S]*?(?:<\/jarvis-artifact>|$))/).map((t, i) => (i % 2 ? t : t.replace(/(?<=[\p{L}\p{N}.,)"”’»]) ?\u2014 ?(?=[\p{L}\p{N}"“‘«(])/gu, (_m, at) => (/[.,]/.test(t[at - 1]) ? ' ' : ', ')))).join('');
