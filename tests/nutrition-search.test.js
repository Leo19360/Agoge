const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mergeNutritionResults, loadReferenceFoods, toGenericFoodRow, toLocalFood, toOffFood, isCoherent, httpsImage
} = require('../server/foodSearch');

const reference = loadReferenceFoods().map(toGenericFoodRow);
const search = (query, extra = {}) => mergeNutritionResults({ query, genericFoods: reference, ...extra });

test('à pertinence égale : aliment brut, puis produit importé, puis Open Food Facts', () => {
  const result = mergeNutritionResults({
    query: 'poulet',
    genericFoods: [toGenericFoodRow({ name: 'Poulet blanc', calories_per_100g: 165, source_name: 'USDA' })],
    localFoods: [toLocalFood({ code: '111111', product_name: 'Poulet curry', energy_kcal_100g: 240 })],
    remoteFoods: [toOffFood({ code: '222222', product_name: 'Poulet rôti', nutriments: { 'energy-kcal_100g': 200 } })]
  });
  assert.deepEqual(result.map((f) => f.name), ['Poulet blanc', 'Poulet curry', 'Poulet rôti']);
  assert.deepEqual(result.map((f) => f.source), ['generic', 'local', 'off']);
});

test('la recherche ignore accents, pluriels, ligatures et ordre des mots', () => {
  assert.match(search('oeufs')[0].name, /^Œuf/);
  assert.ok(search('pates completes').some((f) => f.name === 'Pâtes complètes cuites'));
  assert.ok(search('cuit riz').some((f) => f.name === 'Riz blanc cuit'));
  assert.ok(search('patate').some((f) => f.name.startsWith('Pommes de terre')));
});

test('un aliment sans rapport avec tous les mots cherchés est écarté', () => {
  assert.equal(search('riz licorne').length, 0);
  assert.ok(search('riz').every((f) => /riz/i.test(f.name)));
});

test('un aliment à 0 kcal reste trouvable', () => {
  assert.equal(search('coca zero')[0].name, 'Coca-Cola Zero');
});

test('un même code-barres importé et en ligne n’apparaît qu’une fois', () => {
  const result = mergeNutritionResults({
    query: 'nutella',
    localFoods: [toLocalFood({ code: '3017620422003', product_name: 'Nutella', energy_kcal_100g: 539 })],
    remoteFoods: [toOffFood({ code: '03017620422003', product_name: 'Nutella', nutriments: { 'energy-kcal_100g': 539 } })]
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].source, 'local');
});

const off = (code, name, brands, [calories, proteins, carbs, fats]) => toOffFood({
  code, product_name: name, brands,
  nutriments: { 'energy-kcal_100g': calories, proteins_100g: proteins, carbohydrates_100g: carbs, fat_100g: fats }
});

test('un taux comme « 1,5% » aide au classement sans vider la recherche', () => {
  const remoteFoods = [off('1111111', 'Lait demi-écrémé', ['xx:lactel'], [46, 3.3, 4.8, 1.5]), off('2222222', 'Lait 1,5 % de MG', [], [47, 3.4, 4.9, 1.5])];
  for (const query of ['lait 1,5%', 'lait 1.5 %', 'lait 1,5']) {
    const names = search(query, { remoteFoods }).map((f) => f.name);
    assert.equal(names[0], 'Lait 1,5 % de MG', query);
    assert.ok(names.includes('Lait demi-écrémé'), query);
  }
  assert.ok(search('coca 0%').length > 0);
});

test('un même produit en plusieurs tailles n’apparaît qu’une fois', () => {
  const remoteFoods = [
    off('1111111', 'Nutella', ['xx:ferrero', 'xx:nutella'], [539, 6.3, 57.5, 30.9]), off('2222222', 'nutella', ['xx:Nutella'], [546, 6, 57, 31.6]),
    off('3333333', '7up', ['xx:7up'], [0, 0, 0, 0]), off('4444444', '7up', ['xx:7up'], [44, 0, 11, 0]),
    off('5555555', 'Riz basmati', ['xx:carrefour'], [350, 8, 77, 1]), off('6666666', 'Riz basmati', ['xx:auchan'], [350, 8, 77, 1])
  ];
  const codes = (query) => mergeNutritionResults({ query, remoteFoods }).map((f) => f.ref);
  assert.deepEqual(codes('nutella'), ['1111111']);
  assert.deepEqual(codes('7up'), ['3333333', '4444444']);
  assert.deepEqual(codes('riz basmati'), ['5555555', '6666666']);
});

test('une fiche dont les calories contredisent les macros est repérée', () => {
  assert.equal(isCoherent(off('1111111', 'Muffin', [], [824, 5.8, 51, 20.2])), false);
  assert.equal(isCoherent(off('1111111', 'Poisson pané', [], [87.5, 11, 19, 9.5])), false);
  assert.equal(isCoherent(off('1111111', 'Muesli', [], [352, 9.4, 63, 5.1])), true);
  assert.equal(isCoherent(off('1111111', 'Vin rouge', [], [85, 0.1, 2.6, 0])), true);
  assert.equal(isCoherent(off('1111111', 'Érythritol', [], [0, 0, 100, 0])), true);
});

test('Open Food Facts : les kJ sont convertis, jamais lus comme des kcal', () => {
  const food = toOffFood({ code: '1234567', product_name: 'Test', nutriments: { energy_100g: 2255 } });
  assert.equal(Math.round(food.calories), 539);
  assert.equal(toOffFood({ code: '1234567', product_name: 'Sans valeurs', nutriments: {} }), null);
  assert.equal(off('1234567', "Huile d\\'olive", '', [900, 0, 0, 100]).name, "Huile d'olive");
});

test('seules les images d’Open Food Facts sont acceptées', () => {
  assert.equal(httpsImage('http://images.openfoodfacts.org/a.jpg'), 'https://images.openfoodfacts.org/a.jpg');
  assert.equal(httpsImage('https://evil.test/?openfoodfacts.org'), '');
  assert.equal(httpsImage('https://openfoodfacts.org.evil.test/a.jpg'), '');
  assert.equal(httpsImage('javascript:alert(1)//openfoodfacts.org'), '');
});

// Règle des étiquettes européennes (règlement 1169/2011) : glucides hors fibres,
// et 4 kcal/g de protéines et de glucides, 9 de lipides, 2 de fibres.
test('table de référence : noms uniques, calories cohérentes avec le calcul des étiquettes', () => {
  assert.equal(new Set(reference.map((f) => f.name)).size, reference.length);
  for (const food of reference) {
    // Ciqual compte aussi l'alcool, les acides organiques et les polyols, absents de ce calcul.
    if (['Bière', 'Vinaigre balsamique', 'Mangue', 'Pruneaux'].includes(food.name)) continue;
    const label = food.proteins * 4 + food.carbs * 4 + food.fats * 9 + (food.fibers || 0) * 2;
    assert.ok(Math.abs(label - food.calories) <= Math.max(7, food.calories * 0.03), `${food.name} : ${food.calories} kcal, calcul ${label}`);
    const total = food.proteins + food.carbs + food.fats + (food.fibers || 0);
    assert.ok(total <= 101, `${food.name} : ${total} g pour 100 g`);
    assert.ok((food.sugars || 0) <= food.carbs + 0.3, `${food.name} : plus de sucres que de glucides`);
  }
});

test('les glucides des aliments de référence ne contiennent pas les fibres', () => {
  const carbs = Object.fromEntries(reference.map((f) => [f.name, f.carbs]));
  assert.ok(carbs.Avocat < 3, `Avocat : ${carbs.Avocat} g`);
  assert.ok(carbs['Graines de chia'] < 10, `Graines de chia : ${carbs['Graines de chia']} g`);
  assert.ok(carbs['Lentilles cuites'] < 17, `Lentilles cuites : ${carbs['Lentilles cuites']} g`);
});
