const test = require('node:test');
const assert = require('node:assert/strict');
const { exerciseKey, parseTarget, estimateMax, suggest, summarize } = require('../server/progression');

const sets = (reps, weight, target = '8-10') => reps.map((r) => ({ reps: r, weight, target_reps: target, done: r > 0 }));

test('un exercice est reconnu malgré la casse, les accents et les espaces', () => {
  assert.equal(exerciseKey('  Développé  Couché '), exerciseKey('developpe couche'));
});

test('objectif de répétitions : fourchette, nombre seul, texte libre', () => {
  assert.deepEqual(parseTarget('8-10'), { low: 8, high: 10 });
  assert.deepEqual(parseTarget('12'), { low: 12, high: 12 });
  assert.equal(parseTarget('max'), null);
});

test('maximum estimé : exact sur une répétition, absent au-delà de 12', () => {
  assert.equal(estimateMax(100, 1), 100);
  assert.equal(estimateMax(90, 10), 120);
  assert.equal(estimateMax(50, 15), null);
  assert.equal(estimateMax(0, 10), null);
});

test('charge conseillée : on monte seulement quand toutes les séries atteignent le haut de la fourchette', () => {
  assert.deepEqual(suggest(sets([10, 10, 10], 60), 'Pectoraux'), { action: 'up', weight: 62.5 });
  assert.deepEqual(suggest(sets([10, 10, 10], 100), 'Quadriceps'), { action: 'up', weight: 105 });
  assert.deepEqual(suggest(sets([12, 12], 10, '12'), 'Épaules'), { action: 'up', weight: 11 });
  assert.deepEqual(suggest(sets([10, 10, 9], 60), 'Pectoraux'), { action: 'keep', weight: 60 });
  assert.deepEqual(suggest(sets([10, 10, 0], 60), 'Pectoraux'), { action: 'keep', weight: 60 }, 'série non faite');
  assert.equal(suggest(sets([10, 10], 0), 'Dos'), null, 'poids du corps');
  assert.equal(suggest(sets([10, 10], 60, 'max'), 'Dos'), null, 'objectif sans nombre');
});

test('pyramide : seules les séries à la charge la plus haute comptent', () => {
  const pyramid = [...sets([12], 60, '12'), ...sets([8], 80, '6-8')];
  assert.deepEqual(suggest(pyramid, 'Dos'), { action: 'up', weight: 82.5 });
});

test('résumé : records, dernière séance et historique dans l’ordre des dates', () => {
  const row = (session_id, date, reps, weight, name = 'Squat') => ({
    session_id, date, name, muscle_group: 'Quadriceps', reps, weight, target_reps: '5', done: reps ? 1 : 0
  });
  const [squat, ...others] = summarize([
    row(3, '2026-03-01', 4, 100, 'SQUAT'), row(3, '2026-03-01', 0, 100, 'SQUAT'),
    row(1, '2026-01-01', 5, 90), row(2, '2026-02-01', 5, 100),
    row(4, '2026-04-01', 0, 100)
  ]);
  assert.equal(others.length, 0);
  assert.equal(squat.count, 3, 'une séance sans série faite ne compte pas');
  assert.deepEqual(squat.best, { weight: 100, reps: 5, date: '2026-02-01' });
  assert.equal(squat.last.date, '2026-03-01');
  assert.deepEqual(squat.last.sets, [{ weight: 100, reps: 4 }]);
  assert.deepEqual(squat.history.map((h) => h.weight), [90, 100, 100]);
  assert.deepEqual(squat.suggestion, { action: 'keep', weight: 100 });
});
