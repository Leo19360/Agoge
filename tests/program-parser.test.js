const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { validationResult } = require('express-validator');
const { sessionCreate } = require('../server/validators');

// Le lecteur de notes est un script de page : on le charge avec le strict nécessaire
const window = {};
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'components', 'programParser.js'), 'utf8'),
  { window }
);
const parse = (text, library) => JSON.parse(JSON.stringify(window.ProgramParser.parse(text, library)));
const exercises = (text, library) => parse(text, library).sessions.flatMap((s) => s.exercises);
// « 4x10@80 » : 4 séries de 10 à 80 kg ; les séries différentes sont séparées par une espace
const sets = (ex) => {
  const groups = [];
  for (const { target_reps: reps, target_weight: weight } of ex.sets) {
    const label = `${reps ?? '?'}${weight ? `@${weight}` : ''}`;
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.count++;
    else groups.push({ label, count: 1 });
  }
  return groups.map((g) => `${g.count}x${g.label}`).join(' ');
};

test('les façons courantes d’écrire séries, répétitions et charge', () => {
  const cases = {
    'Squat 4x10 80kg': '4x10@80',
    'Squat 4 x 10 x 80': '4x10@80',
    'Squat 4x10 80': '4x10@80',
    'Squat 82,5 5x5': '5x5@82.5',
    'Squat : 4 séries de 10 à 80 kg': '4x10@80',
    'Squat 4 séries de 8 à 12 reps': '4x8-12',
    'Squat - 10 reps x 4 séries - 80kg': '4x10@80',
    'Squat 4 séries — 8 à 12 reps — 60 à 70 kg': '4x8-12@60',
    'Squat 10/10/8/8 @80': '2x10@80 2x8@80',
    'Squat 12-10-8-6 80kg': '1x12@80 1x10@80 1x8@80 1x6@80',
    'Squat 3x12,10,8 60/70/80 kg': '1x12@60 1x10@70 1x8@80',
    'Squat 12/10/8 60/70/80': '1x12@60 1x10@70 1x8@80',
    'Squat 3x10 à 60 kg, 1x5 à 90 kg': '3x10@60 1x5@90',
    'Squat 60kg x 10, 80kg x 8': '1x10@60 1x8@80',
    'Fentes 3x10 par jambe 2x12kg': '3x10 par jambe@12',
    'Fentes 2x6-8 + 1x10-12 par jambe': '2x6-8 par jambe 1x10-12 par jambe',
    'Leg extension : 2×12-15 + 1 dégressive': '2x12-15 1xdégressive',
    'Écarté 3x12 (dernière dégressive)': '2x12 1x12 dégressive',
    'Tractions 4 x max': '4xmax',
    'Gainage 3x45s': '3x45 s',
    'Bench press 4 sets of 6-8 @ 185 lbs': '4x6-8@84',
    Squat: '3x?'
  };
  for (const [text, expected] of Object.entries(cases)) {
    const [exercise, ...others] = exercises(text);
    assert.equal(others.length, 0, text);
    assert.equal(sets(exercise), expected, text);
  }
});

test('le temps de repos, écrit en minutes ou en secondes', () => {
  const cases = {
    'Squat 4x10 repos 2min': 120, 'Squat 4x10 80kg 1min30 de récup': 90, "Squat 4x10 R=1'30": 90, 'Squat 4x10 repos 90': 90,
    'Squat 4x10 (récup : 60-90s)': 90, 'Squat 4x10 80kg pause 2 sec en bas': 90
  };
  for (const [text, seconds] of Object.entries(cases)) assert.equal(exercises(text)[0].rest_seconds, seconds, text);
});

test('plusieurs jours collés d’un coup donnent un programme par jour', () => {
  const { sessions, ignored } = parse(`💪 Lundi : Pecs / Triceps
1. DC 5x5 100kg RPE 8
2) Dips 3x12

Mercredi - Dos
- Tractions 4x8
Penser à bien serrer les omoplates

SÉANCE C
[ ] Squat 4x8`);
  assert.deepEqual(sessions.map((s) => [s.name, s.exercises.map((ex) => ex.name)]), [
    ['Lundi : Pecs / Triceps', ['Développé couché', 'Dips']],
    ['Mercredi - Dos', ['Tractions']],
    ['Séance C', ['Squat']]
  ]);
  // Rien ne disparaît en silence
  assert.deepEqual(ignored, ['Développé couché : RPE 8', 'Penser à bien serrer les omoplates']);
});

test('des titres de muscles à l’intérieur d’une séance ne la coupent pas', () => {
  const notes = `– Pectoraux / Triceps A
Pectoraux
Chest press : 2×6-8 + 1×10-12
Triceps
Extension unilatérale poulie : 3×12

– Dos largeur
Tirage prise large : 3×8

- Jambes
Quadriceps
Adducteurs : 2×12-15
Presse : 3×10
Mollets / Abdos
Mollets debout : 3×15
Gainage : 3 séries`;
  const expected = [
    ['Pectoraux / Triceps A', 'Chest press', 'Extension unilatérale poulie'],
    ['Dos largeur', 'Tirage prise large'],
    ['Jambes', 'Adducteurs', 'Presse', 'Mollets debout', 'Gainage']
  ];
  const variants = {
    'tiret devant les titres': notes,
    'sans ligne vide': notes.replace(/\n\n/g, '\n'),
    'sans tiret': notes.replace(/^[–-] /gm, ''),
    'en gras': notes.replace(/^[–-] (.*)$/gm, '**$1**'),
    'exercices avec une puce': notes.replace(/^(?=.*[×:])/gm, '• '),
    'une ligne vide partout': notes.replace(/\n/g, '\n\n')
  };
  for (const [label, text] of Object.entries(variants)) {
    const { sessions, ignored } = parse(text);
    assert.deepEqual(sessions.map((s) => [s.name, ...s.exercises.map((ex) => ex.name)]), expected, label);
    assert.deepEqual(ignored, [], label);
  }
  // Le titre donne le muscle quand le nom ne le dit pas, ou quand les avis divergent
  assert.deepEqual(parse(notes).sessions.flatMap((s) => s.exercises.map((ex) => ex.muscle_group)),
    ['Pectoraux', 'Triceps', 'Dos', 'Quadriceps', 'Quadriceps', 'Mollets', 'Abdominaux']);
});

test('les séries écrites sous le nom de l’exercice', () => {
  const [couche, curl] = exercises(`Développé couché haltères
4 séries
10 répétitions
30 kg
Repos : 1 min 30

Leg curl
40 x 12
45 x 10
45 x 10`);
  assert.equal(couche.name, 'Développé couché haltères');
  assert.equal(sets(couche), '4x10@30');
  assert.equal(couche.rest_seconds, 90);
  assert.equal(sets(curl), '1x12@40 2x10@45');
});

test('un tableau copié depuis Excel, Sheets ou Notion', () => {
  const [squat, presse] = exercises('Exercice\tSéries\tReps\tCharge\tRepos\nSquat\t4\t8\t100\t2min\nPresse\t3\t12\t180kg\t90');
  assert.equal(sets(squat), '4x8@100');
  assert.equal(squat.rest_seconds, 120);
  assert.equal(sets(presse), '3x12@180');
  assert.equal(sets(exercises('| Exercice | Reps | Séries |\n|---|---|---|\n| Squat | 8 | 4 |')[0]), '4x8');
});

test('le muscle vient d’Agoge, du nom de l’exercice, sinon du titre', () => {
  const library = [{ name: 'Tirage vertical', muscle_group: 'Dos', rest_seconds: 75 }];
  const list = exercises('Jour 1\nDos :\nTirages verticaux 4x10\ntirage vertical 4x10\nMollets : 4x15\nMachine bleue 3x10', library);
  assert.deepEqual(list.map((ex) => [ex.name, ex.muscle_group]), [
    ['Tirages verticaux', 'Dos'], ['Tirage vertical', 'Dos'], ['Mollets', 'Mollets'], ['Machine bleue', 'Dos']
  ]);
  assert.equal(list[1].rest_seconds, 75);
});

test('une durée de cardio devient un minuteur, pas une série', () => {
  const cases = { 'Course 30 min': 1800, 'Vélo 1h15': 4500, 'Marche inclinée 1h': 3600, 'Tapis 20-30 min': 1800, '45 min de natation': 2700, 'Tapis 12 min 30': 750 };
  for (const [text, seconds] of Object.entries(cases)) {
    const [ex] = exercises(text);
    assert.deepEqual([ex.cardio_seconds, ex.muscle_group, ex.sets], [seconds, 'Cardio', []], text);
  }
  assert.equal(sets(exercises('Rameur 5x500m')[0]), '5x500 m');
  assert.equal(sets(exercises('Gainage 2 min')[0]), '1x2 min');
  assert.equal(parse('Lundi 18h\nSquat 4x10').sessions[0].name, 'Lundi 18h');
});

test('un texte qui n’est pas un programme ne crée rien', () => {
  for (const text of ['', '   \n\n', 'Liste de courses : lait, oeufs', 'Rappeler maman demain']) assert.deepEqual(parse(text).sessions, [], text);
});

test('ce qui est lu est toujours accepté par le serveur, même avec un texte absurde', async () => {
  const texts = [
    `${'Squat '.repeat(200)} 4x10`, 'Squat 99x10', 'Squat 4x10 par jambe et chaque côté en tenant bien le dos droit', 'Squat 999,99kg 4x999',
    'Squat 3x10 repos 999min', 'Course 999 min\nVélo 1h\nMarche 0 min', Array.from({ length: 90 }, (_, i) => `Exercice ${i} 4x10`).join('\n'), '1 '.repeat(5000), `Squat ${'10-'.repeat(300)}`
  ];
  for (const text of texts) {
    for (const body of parse(text).sessions) {
      const req = { body };
      for (const check of sessionCreate) await check.run(req);
      assert.deepEqual(validationResult(req).array(), [], text.slice(0, 60));
    }
  }
});
