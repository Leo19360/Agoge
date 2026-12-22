const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mergeNutritionResults, loadReferenceFoods, toGenericFoodRow, toLocalFood, toOffFood, httpsImage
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

test('Open Food Facts : les kJ sont convertis, jamais lus comme des kcal', () => {
  const food = toOffFood({ code: '1234567', product_name: 'Test', nutriments: { energy_100g: 2255 } });
  assert.equal(Math.round(food.calories), 539);
  assert.equal(toOffFood({ code: '1234567', product_name: 'Sans valeurs', nutriments: {} }), null);
});

test('seules les images d’Open Food Facts sont acceptées', () => {
  assert.equal(httpsImage('http://images.openfoodfacts.org/a.jpg'), 'https://images.openfoodfacts.org/a.jpg');
  assert.equal(httpsImage('https://evil.test/?openfoodfacts.org'), '');
  assert.equal(httpsImage('https://openfoodfacts.org.evil.test/a.jpg'), '');
  assert.equal(httpsImage('javascript:alert(1)//openfoodfacts.org'), '');
});

test('table de référence : noms uniques et énergie cohérente avec les macros', () => {
  assert.equal(new Set(reference.map((f) => f.name)).size, reference.length);
  for (const food of reference) {
    if (food.name === 'Bière') continue; // l'énergie vient surtout de l'alcool
    const fromMacros = food.proteins * 4 + food.carbs * 4 + food.fats * 9;
    const gap = Math.abs(fromMacros - food.calories);
    assert.ok(gap <= Math.max(25, food.calories * 0.25), `${food.name} : ${food.calories} kcal, macros ${fromMacros}`);
  }
});
