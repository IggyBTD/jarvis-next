// Which messages get a think at Medium (shared/think-need.js) and how much of one (thinkFor). A message judged wrong in use goes in here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thinkNeed, messageKind, languageOf } from '../../shared/think-need.js';
import { thinkFor, SHORT_THINK } from '../../shared/effort.js';

const TALK = `
yoooo jarvis
hey
sup
yo
buenas
hola jarvis
coucou
good morning
im back
you there?
thanks
lol
merci beaucoup
thanks, that's all for today
Morning. I slept terribly.
good evening jarvis, I'm home`;
const NONE = `
hey jarvis
hey jarvis can you search up christmas fire videos on youtube
Hello Jarvis, how are you today?
Morning. I slept terribly.
good evening jarvis, I'm home
thanks, that's all for today
no thanks
turn the volume down to 20 percent
set the volume to twenty-five
Set a timer for 10 minutes
remind me at 5 to call mum
open the code editor
play How to Save a Life
lock the pc
What is the capital of Australia?
who wrote Don Quixote?
what time is it?
what's my gpu temperature?
any mail?
what is on my calendar tomorrow?
hola jarvis, ¿qué tal?
¿Cómo estás?
no, gracias
¿puedes abrir el correo?
pon un temporizador de 10 minutos
abre youtube y busca villancicos
ponme una canción de Quevedo
recuérdame mañana a las nueve que llame a la abuela
¿Qué hora es?
¿cuál es la capital de Francia?
bonjour jarvis
Comment ça va ?
tu peux baisser le son ?
mets le volume à 40
rappelle-moi dans vingt minutes de sortir le pain
ouvre le site du Monde
quelle heure est-il ?
merci beaucoup`;
const FULL = `
What is 47 times 86?
Solve 3(x - 4) + 2 = 5x - 18.
How do computers store images?
tell me why the sky is blue
hey jarvis, why is my fan so loud?
Should I walk or drive there?
compare the two phones
help me plan the week before my exams
Prove that the square root of two is irrational.
8 printers need 8 minutes to print 8 posters. How long do 40 printers need for 40 posters?
A family has two children. At least one of them is a girl. What is the probability that both are girls?
What is the smaller angle between the hands of a clock at 3:40?
The film starts at eight forty-seven and runs two hours and sixteen minutes. When is it over?
No, that is wrong
are you sure?
what does $\\int_0^1 x^2 dx$ give
why does this throw? \`\`\`js foo() \`\`\`
¿Por qué el cielo es azul?
¿Cuánto es el quince por ciento de ochenta y cinco más 3?
explícame la fotosíntesis
La película empieza a las nueve y dura dos horas. ¿Cuándo acaba?
te equivocas
Pourquoi le ciel est bleu ?
compare le train et l'avion
Si je pars à treize heures vingt et que la route dure une heure cinquante-cinq, j'arrive quand ? 13 + 2
c'est faux`;
// in doubt, or only a little to work out
const SHORT = `
what is the date a week from today
remind me an hour ahead of the dentist
remind me in two weeks to renew the library book
recuérdame la víspera del examen que repase
rappelle-moi la veille de mon examen de réviser
thanks, now sort the list by price
great, now do the same for the second one
good morning, what do I have today
I'm tired, what film could I watch
how long until midnight?
what time is it in Tokyo?
When does the film end?
is it raining?
great, is Pluto a planet?
good morning jarvis, is the earth flat?
who is taller, Messi or Ronaldo?
write an email to my landlord
delete the old downloads
find the cheapest kettle on this page
if it rains tomorrow remind me to take an umbrella
How many times does the letter e appear in "nevertheless everywhere"?
¿Cuánto falta para medianoche?
¿A qué hora termina?
Combien de jours jusqu'à Noël ?
Quel est le plus grand océan ?`;
const lines = (t) => t.trim().split('\n');

test('small talk, one clear action and a simple fact are not thought about, in three languages', () => {
  for (const m of lines(NONE)) assert.equal(thinkNeed(m), 'none', m);
  for (const m of lines(TALK)) assert.deepEqual([thinkNeed(m), messageKind(m)], ['none', 'chat'], m);
  for (const [m, kind] of [['open spotify', ''], ['what time is it?', 'fact'], ['hi, what time is it?', 'fact'], ['who wrote Don Quixote?', 'fact'], ['thanks, now sort the list by price', ''], ['good morning, what do I have today', '']]) assert.equal(messageKind(m), kind, m);
});
test('what has to be worked out is, and what is in doubt gets a short think', () => {
  for (const m of lines(FULL)) assert.equal(thinkNeed(m), 'full', m);
  for (const m of lines(SHORT)) assert.equal(thinkNeed(m), 'short', m);
});
test('a file, a picture, a long message, "yes" and "and ...?" ', () => {
  assert.equal(thinkNeed('open this', { attached: true }), 'full');
  assert.equal(thinkNeed('read this\n<attached-file name="a.txt">x</attached-file>'), 'full');
  assert.equal(thinkNeed('and so it went on '.repeat(12)), 'full');
  assert.equal(thinkNeed('yes, do it', { previous: 'open spotify' }), 'none');
  assert.equal(thinkNeed('vale', { previous: 'Plan my week around the two exams' }), 'full');
  assert.equal(thinkNeed('and the capital of Peru?', { previous: 'What is 12 % of 340?' }), 'full');
  assert.equal(thinkNeed(''), 'short');
  assert.equal(thinkNeed(undefined), 'short');
});
test('how much: only Medium looks at the message; a failed tool or a fifth step gives the think back; spoken is short', () => {
  assert.equal(thinkFor({ need: 'none' }), false);
  assert.equal(thinkFor({ need: 'none', step: 2, failed: true }), SHORT_THINK);
  assert.equal(thinkFor({ need: 'none', step: 5 }), SHORT_THINK);
  assert.equal(thinkFor({ need: 'short' }), SHORT_THINK);
  assert.equal(thinkFor({ need: 'full' }), true);
  assert.equal(thinkFor({ need: 'full', spoken: true }), SHORT_THINK);
  assert.equal(thinkFor({ need: 'full', effort: 'bogus' }), true);
  for (const effort of ['high', 'max']) assert.equal(thinkFor({ effort, need: 'none' }), true); // always think
  for (const effort of ['medium', 'high', 'max']) assert.equal(thinkFor({ effort, think: false, need: 'full' }), false); // the toggle is off
});
test('the language of an easy message is known from the word it starts with, and left open when it is not clear', () => {
  for (const [lang, list] of [['en', 'hey|lol|open spotify|who painted Guernica?|play La Vie en Rose'], ['es', 'hola jarvis|buenas|pon un temporizador de 10 minutos|¿cuál es la capital de Australia?|para'], ['fr', 'coucou|mets le volume à 40|ouvre le site du Monde|quelle heure est-il ?'], ['', 'genial|note|a sentence nobody expected']]) for (const m of list.split('|')) assert.equal(languageOf(m), lang, m);
});
