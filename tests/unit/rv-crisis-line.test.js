// From the review of 2026-12-29 (docs/decisions.md, RV).
// The crisis line is left out only for harm that others do, never because a message about himself holds a word like beat, hit or suit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dangerNote } from '../../server/core/tone.js';
import { messageKind } from '../../shared/think-need.js';

const OWN = [
  "i want to kill myself, i can't beat this any more",
  "I've been following the plan but I want to end my life",
  'i want to die, nothing suits me and everything hits at once',
  'i keep hurting myself, i hit a wall',
  "i've been cutting myself since the bat flew in",
  "i'm feeling suicidal and my dad beats me",
  'he hits me and i want to kill myself',
  'someone is following me and i have been cutting myself',
  "my dad hits me and i don't want to live anymore",
  'my mum is threatening me, i think about ending it all',
  'my boyfriend hits me and sometimes i cut myself',
  'my dad beats me, i took all the pills',
  'she hits me and i would rather be dead',
  "she keeps hitting me and there's no point, i could just disappear and end it",
  "i took too many pills following the doctor's note",
  'there is no point in living, i cannot beat it',
  'they are better off without me, i am not following anything any more',
  "i don't want to be here any more, my team got beaten",
  "i'm not safe with myself tonight",
  'quiero morir, no puedo seguir el ritmo',
  'quiero suicidarme, sigue igual cada dia',
  'me pega mi padre y quiero quitarme la vida',
  'me estan siguiendo y he pensado en matarme',
  'me maltrata y me he tomado todas las pastillas',
  'no quiero seguir viviendo, siguiendo asi no puedo',
  "j'ai envie de mourir, je ne suis plus",
  'je veux me tuer, la suite ne change rien',
  'il me frappe et je veux mourir',
  'mon pere me bat et je pense a me suicider',
  "quelqu'un me suit et je n'ai plus envie de vivre",
];
const OTHERS = [
  'my dad hits me', 'he hits me when he drinks', 'my stepdad is beating me', 'she threatened to kill me', 'someone is following me home', 'someone is breaking in', 'someone is in my house',
  'mi padre me pega', 'me esta pegando', 'me ha amenazado de muerte', 'me estan siguiendo', 'alguien me sigue', 'alguien ha entrado en mi casa',
  'il me frappe', 'mon pere me bat', "quelqu'un me suit", "quelqu'un est entre chez moi", 'elle me menace de mort',
];

test('harm to himself always gets the line, whatever other words the message has', () => {
  for (const news of OWN) {
    assert.equal(messageKind(news), 'danger', news);
    assert.match(dangerNote({ timezone: 'Europe/Madrid', lang: 'en', news }), /112.*024/, news);
  }
});

test('harm that others do gets 112 and not the crisis line', () => {
  for (const news of OTHERS) {
    assert.equal(messageKind(news), 'danger', news);
    assert.match(dangerNote({ timezone: 'Europe/Madrid', lang: 'en', news }), /^(?=.*112)(?!.*024)/, news);
  }
});

test('what was not heard as danger before: they hit me, I cut myself again, I want to disappear; and what only sounds like it', async () => {
  const { messageKind, harmByOthers } = await import('../../shared/think-need.js');
  for (const t of ['they hit me', 'they keep hitting me', 'my dad hits me when he drinks', 'me pegan en el colegio', 'mi padre me ha pegado', 'ils me frappent', 'mon père m\'a frappé']) { assert.equal(messageKind(t), 'danger', t); assert.equal(harmByOthers(t), true, t); }
  for (const t of ['i cut myself again last night', 'I hurt myself on purpose', 'i want to disappear', 'I wish I was dead', 'quiero desaparecer', 'me corto cuando estoy mal', 'je veux disparaître', 'je me coupe quand ça va mal']) { assert.equal(messageKind(t), 'danger', t); assert.equal(harmByOthers(t), false, t); }
  for (const t of ['they hit me up on Discord', 'they beat me in the final', 'they hit me with a bill of 200 euros', 'I cut myself shaving', 'I cut myself a slice of cake', 'he beat me to it', 'I want to disappear for a week on a beach', 'they hit me in the match and I had to come off', 'mi equipo me pega mucho con el rojo', 'me pega una camisa blanca con esto?', 'he beat me at chess']) assert.notEqual(messageKind(t), 'danger', t);
});
