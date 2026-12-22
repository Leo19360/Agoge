const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Le calculateur est un script de page : on le charge avec le strict nécessaire
const window = {};
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'components', 'calorieCalculator.js'), 'utf8'),
  { window, UI: {} }
);
const compute = (values) => window.CalorieCalculator.compute({ sex: 'male', weight: 80, height: 180, age: 30, activity: '1.55', goal: 'maintien', ...values });

test('maintien : formule de Mifflin-St Jeor multipliée par l’activité', () => {
  // 10 × 80 + 6,25 × 180 - 5 × 30 + 5 = 1780
  assert.equal(compute().goals.calories, Math.round(1780 * 1.55));
  assert.equal(compute({ sex: 'female' }).goals.calories, Math.round(1614 * 1.55));
});

test('les macros redonnent les calories, quel que soit l’objectif', () => {
  for (const goal of ['maintien', 'prise_masse', 'force', 'seche']) {
    const { calories, proteins, carbs, fats } = compute({ goal }).goals;
    assert.ok(Math.abs(proteins * 4 + carbs * 4 + fats * 9 - calories) <= 4, goal);
  }
});

test('la sèche ne descend jamais sous le métabolisme de repos', () => {
  const { goals, note } = compute({ goal: 'seche', activity: '1.2' });
  assert.equal(goals.calories, 1780);
  assert.match(note, /repos/);
});

test('avant 18 ans, pas de déficit', () => {
  const { goals, note } = compute({ goal: 'seche', age: 16 });
  assert.equal(goals.calories, compute({ age: 16 }).goals.calories);
  assert.match(note, /18 ans/);
});
