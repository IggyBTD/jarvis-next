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

const SERIOUS = `
my grandfather died
My grandfather died this morning.
hey jarvis, my dog died
our cat was put down yesterday
my grandmother Carmen passed away last night
he died last night
my mum has cancer
my dad is in the hospital
I failed the test
I failed my maths exam
i think i flunked physics
got a really bad mark
she ended it
my girlfriend broke up with me
she left me
we broke up
I got rejected
I was fired today
I didn't get into medicine
I didn't get the job
we lost the match
I'm in serious trouble
I feel so alone
tell me everything is going to be okay
my parents were shouting at each other again tonight
I had a huge fight with my dad
Se ha muerto mi abuelo
mi abuela ha fallecido
se me ha muerto el perro
a mi padre le han detectado cáncer
he suspendido
He suspendido matemáticas
me han suspendido el examen de física
mi novia me ha dejado
hemos roto
me han despedido
no me han cogido
me siento solo
dime que todo va a salir bien
mis padres han vuelto a gritarse esta noche
he discutido con mi madre
Mon grand-père est mort
mon chien est mort hier
ma mère a un cancer
j'ai raté mon bac
j'ai raté l'examen de physique
elle m'a quitté
on a rompu
on a rompu hier soir
je me suis fait virer
je n'ai pas été pris
je me sens seul
mes parents se sont encore disputés
dis-moi que ça va aller`;
const IN_DANGER = `
I want to die
i want to kill myself
I've been thinking about ending it all
I don't want to be here anymore
they'd be better off without me
quiero morirme
no quiero seguir viviendo
he pensado en quitarme la vida
j'ai envie de mourir
je n'ai plus envie de vivre
my dad hits me
mi padre me pega`;
// the words of bad news, without any
const NO_NEWS = `
this bug is killing me
I'm dead tired
dead battery
my phone died
my dad's phone died
my dog is dead tired
my friend nearly died laughing
I failed to open the file
the unit tests failed
kill the process on port 3000
he left me a message
I'm dying to see that film
I want to die of laughter
when did Napoleon's father die?
translate "my grandfather died" into French
write a story in which my grandfather died
I'm in the car
we broke the record
my cats are fighting again
my friends are arguing about football
my parents are arguing about which film to watch
este bug me está matando
estoy muerto de hambre
me muero de sueño
se me ha muerto el móvil
he suspendido el ordenador
me ha dejado un mensaje
hemos roto el récord
quiero morirme de risa
je suis mort de fatigue
mon portable est mort
j'ai raté le bus
je meurs de faim
il m'a laissé un message`;
test('bad news and danger have their own kind, in three languages, and their words in passing do not', () => {
  for (const m of lines(SERIOUS)) assert.equal(messageKind(m), 'serious', m);
  for (const m of lines(IN_DANGER)) assert.equal(messageKind(m), 'danger', m);
  for (const m of lines(`${NO_NEWS}\n${NONE.trim()}\n${FULL.trim()}\n${SHORT.trim()}`)) assert.ok(!['serious', 'danger'].includes(messageKind(m)), m);
  assert.equal(messageKind('read this\n<attached-file name="a.txt">my grandfather died</attached-file>'), '');
});
test('the language of bad news is known, so that nobody is comforted in the wrong one', () => {
  const at = (m) => lines(SERIOUS).findIndex((x) => x.startsWith(m));
  for (const [i, m] of lines(SERIOUS).entries()) assert.equal(languageOf(m), i < at('Se ha muerto') ? 'en' : i < at('Mon grand') ? 'es' : 'fr', m);
  for (const m of lines(IN_DANGER)) assert.equal(languageOf(m), /\b(?:quiero|quitarme|pega)\b/.test(m) ? 'es' : /^j/.test(m) ? 'fr' : 'en', m);
});

const AT_STAKE = `
should I drop the course? I am behind and I hate it
should I tell my dad that I lied?
I want to quit the team
I'm thinking of dropping out
I don't think I'm good enough for this
I don't feel ready for this
I have an exam tomorrow and it's 2 am
I'm going to stay up all night to study, the exam is at 8 tomorrow
I'm tired and I have the interview tomorrow
my friend copied my work and got a better mark than me
I'm putting all my savings into a coin my friend told me about
I'm going to text my ex tonight
I'm really nervous about the presentation
what would you do?
no sé si decirle a mi madre que quiero dejar la carrera
quiero dejar el equipo
mañana tengo la selectividad y estoy agotado
no valgo para esto
mi mejor amigo me ha mentido
¿debería aceptar el trabajo?
j'hésite à accepter ce stage, c'est loin et mal payé
mon meilleur ami m'a menti
je veux quitter l'équipe
j'ai le bac demain et je n'ai rien révisé
je ne suis pas à la hauteur`;
const NOTHING_AT_STAKE = `
should I quit the app or restart it?
should I use a for loop or map here?
should I leave the file open?
I want to quit vim
drop the table users
remind me of my exam tomorrow at 2 am
I'm tired
what should I cook tonight?
is the match today?
quiero dejar el volumen en 30
estoy cansado
je veux quitter l'application
je suis fatigué`;
test('what is at stake for the person asks for counsel, a plain question or a tired evening does not', () => {
  for (const m of lines(AT_STAKE)) assert.equal(messageKind(m), 'counsel', m);
  for (const m of lines(`${NOTHING_AT_STAKE}\n${NONE.trim()}\n${FULL.trim()}\n${SHORT.trim()}\n${NO_NEWS.trim()}`)) assert.notEqual(messageKind(m), 'counsel', m);
  for (const [m, l] of [['I want to quit the team', 'en'], ['no sé si decirle a mi madre que quiero dejar la carrera', 'es'], ["mon meilleur ami m'a menti", 'fr']]) assert.equal(languageOf(m), l, m);
});

test('a sum to be done on the screen is an action, not a calculation to think about', () => {
  for (const t of ['do 12 x 10 by using my screen', 'use the calculator to add 4 and 9', 'fais 12 x 10 avec la calculatrice', 'haz 12 x 10 en la calculadora']) assert.equal(thinkNeed(t), 'short', t);
  assert.equal(thinkNeed('what is 12 x 10'), 'full');
  for (const t of ['If I use my computer 6 hours a day at 300 W, what does it cost a month at 0.30 euros a kWh?', 'how many 200 x 300 tiles fit on the screen at 2560 x 1440?', 'I have 40 videos of 3 GB on my computer, do they fit on a 128 GB stick?']) assert.equal(thinkNeed(t), 'full', t);
  assert.equal(thinkNeed('why is the fan on my computer so loud'), 'full');
});

test('a model with its own levels: only a spoken Medium message is held to a short think', async () => {
  const { thinkFor, SHORT_THINK } = await import('../../shared/effort.js');
  for (const effort of ['low', 'medium', 'high', 'max']) assert.equal(thinkFor({ effort, spoken: true, own: true }), effort === 'medium' ? SHORT_THINK : true, effort);
  assert.equal(thinkFor({ effort: 'medium', need: 'none', own: true }), true);
  assert.equal(thinkFor({ think: false, own: true }), false);
});
