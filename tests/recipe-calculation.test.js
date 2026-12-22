const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateRecipeTotals, resolveRecipeIngredients } = require('../server/recipeEngine');
const { loadReferenceFoods } = require('../server/foodSearch');
const recipes = require('../data/recipes_seed.json');

test('calculateRecipeTotals additionne les macros des ingrédients', () => {
  const recipe = calculateRecipeTotals({
    name: 'Bowl poulet riz',
    ingredients: [
      { name: 'Poulet blanc', grams: 200, calories_per_100g: 165, protein_g_100g: 31, carbs_g_100g: 0, fat_g_100g: 3.6 },
      { name: 'Riz blanc cuit', grams: 250, calories_per_100g: 130, protein_g_100g: 2.7, carbs_g_100g: 28.2, fat_g_100g: 0.3 }
    ]
  });
  assert.equal(recipe.serving_size_g, 450);
  assert.equal(Math.round(recipe.calories), 655);
  assert.equal(Math.round(recipe.proteins), 69);
  assert.equal(Math.round(recipe.carbs), 71);
  assert.equal(Math.round(recipe.fats), 8);
});

test('chaque ingrédient des recettes fournies existe dans la table de référence', () => {
  const names = new Set(loadReferenceFoods().map((food) => food.name));
  for (const recipe of recipes) {
    for (const ingredient of recipe.ingredients) assert.ok(names.has(ingredient.name), `${recipe.name} : ${ingredient.name}`);
  }
});

test('un ingrédient tapé à la main est relié, un inconnu est signalé', () => {
  const { resolved, unknown } = resolveRecipeIngredients(
    [{ name: 'oeuf', grams: 100 }, { name: 'poudre de licorne', grams: 10 }],
    loadReferenceFoods()
  );
  assert.equal(resolved.length, 1);
  assert.ok(resolved[0].calories_per_100g > 100);
  assert.deepEqual(unknown, ['poudre de licorne']);
});

test('des valeurs nulles choisies volontairement sont conservées', () => {
  const zero = { name: 'Eau', grams: 200, calories_per_100g: 0, protein_g_100g: 0, carbs_g_100g: 0, fat_g_100g: 0 };
  const { resolved, unknown } = resolveRecipeIngredients([zero], []);
  assert.equal(unknown.length, 0);
  assert.equal(resolved[0].calories_per_100g, 0);
});
