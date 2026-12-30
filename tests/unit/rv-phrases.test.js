// From the review of 2026-12-29 (docs/decisions.md, RV).
// A phrase is only taught when what it stands for is an order to JARVIS, not something that happens when the person says a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taught } from '../../server/memory/phrases.js';

const PHRASES = [
  // English
  'When I say lock me in, open Spotify and play jazz noir',
  'when i say lock me in open spotify and play jazz noir',
  'open Spotify when I say lock me in',
  'If I say like Jarvis lock me in, it opens Spotify, jazz noir, and turns on do not disturb',
  'If I say movie night, it dims the lights and plays something quiet',
  'Whenever I say "battle stations", I want you to open Notion and lower the volume. Got it?',
  'When I say good night: turn off the display and pause the music',
  'When I say focus time, please close Discord and mute the sound',
  'Every time I say wrap up, can you close the browser and lock the pc',
  "When I say deep work, you should open Notion and play rain sounds",
  'When I say study mode, also open my notes and start a timer',
  'When I say morning briefing then check my calendar and read my mail',
  'if I tell you red alert, lock the screen and mute everything',
  'When I say lights out it means turn off the screen',
  'Lower the volume and open Teams when I say meeting time',
  // Spanish
  'Cuando diga modo estudio, abre Notion y pon jazz',
  'cuando diga modo estudio abre Notion y pon jazz',
  'Abre Spotify y pon jazz cuando diga a trabajar',
  'Si te digo buenas noches, apaga la pantalla y para la música',
  'Cada vez que diga a jugar, quiero que abras Steam y bajes el volumen',
  'Cuando yo diga hora de dormir, por favor cierra todo y apaga la pantalla',
  'Cuando diga a currar, ábreme el correo y el calendario',
  // French
  'Quand je dis au boulot, ouvre Notion et mets du jazz',
  'quand je dis au boulot ouvre Notion et mets du jazz',
  'Ouvre Spotify et mets du jazz quand je dis au travail',
  'Si je dis bonne nuit, éteins l’écran et coupe la musique',
  'Chaque fois que je dis pause café, je veux que tu lances la playlist calme',
  'Lorsque je te dis mode cinéma, baisse la lumière et ouvre Netflix',
];

const NOT_PHRASES = [
  // English
  'When I say goodbye, she starts crying. What should I do?',
  'When I say goodbye she starts crying',
  'Every time I type my name the app closes itself',
  'When I write code it shows errors everywhere',
  'When I write code, it shows errors everywhere',
  'When I type in the box it closes the window',
  'Every time I say hello, it gives me an error',
  'When I say it twice, it turns red',
  'When I say something, it starts crying',
  'When I say sit, the dog runs to the door',
  'When I say bedtime the kids run upstairs',
  'When I say goodbye they start crying',
  'When I say dinner my brothers run to the table',
  'If I say no, he closes the door on me',
  'When I say goodbye, my heart stops for a second',
  'When I say her name I start to shake',
  'When I write an email, the computer shows a blue screen',
  'It shows an error when I type my password wrong',
  'The app closes itself when I type a long word',
  'She starts crying when I say goodbye',
  'My mum gets upset if I say I will not open the shop',
  'I always close my eyes when I say a prayer',
  'When I say this out loud, does it sound right? Tell me honestly',
  'When I write fast, mistakes show up everywhere',
  'When I say goodbye people cry and close the door',
  'Every time I say sorry, people tell me to stop',
  // Spanish
  'Cuando digo adiós, ella empieza a llorar. ¿Qué hago?',
  'Cuando digo adiós ella se pone a llorar',
  'Cuando digo que no, él cierra la puerta',
  'Cada vez que escribo mi nombre la aplicación se cierra sola',
  'Cuando digo hola mi jefe apaga el ordenador',
  'Cuando escribo código salen errores por todas partes',
  'Si digo la verdad, mis padres paran de hablarme',
  // French
  'Quand je dis non, il ferme la porte',
  'Quand je dis au revoir, elle commence à pleurer. Que faire ?',
  'Quand je dis au revoir elle se met à pleurer',
  'Chaque fois que je dis ça, ils coupent le son',
  'Quand je dis bonjour mon chien court vers la porte',
  'Quand je écris du code, des erreurs apparaissent partout',
  'Si je dis la vérité, mes parents arrêtent de me parler',
  'Il ferme la porte quand je dis non',
  'L’application se ferme quand je dis stop',
];

test('phrases are kept', () => {
  assert.ok(PHRASES.length >= 25);
  for (const text of PHRASES) assert.ok(taught(text), text);
});

test('what only tells of something is no phrase', () => {
  assert.ok(NOT_PHRASES.length >= 40);
  assert.deepEqual(NOT_PHRASES.map((t) => [t, taught(t)]).filter(([, x]) => x), []);
});
