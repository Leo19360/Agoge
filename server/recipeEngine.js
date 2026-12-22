const { buildSearchTerms, scoreFood, normalizeText } = require('./foodSearch');

function calculateRecipeTotals({ name, ingredients = [] }) {
  const totals = { grams: 0, calories: 0, proteins: 0, carbs: 0, fats: 0 };
  for (const ingredient of ingredients) {
    const grams = Number(ingredient.grams) || 0;
    const ratio = grams / 100;
    totals.grams += grams;
    totals.calories += (Number(ingredient.calories_per_100g) || 0) * ratio;
    totals.proteins += (Number(ingredient.protein_g_100g) || 0) * ratio;
    totals.carbs += (Number(ingredient.carbs_g_100g) || 0) * ratio;
    totals.fats += (Number(ingredient.fat_g_100g) || 0) * ratio;
  }

  return {
    name: name || 'Recette',
    serving_size_g: Number(totals.grams.toFixed(2)),
    calories: Number(totals.calories.toFixed(2)),
    proteins: Number(totals.proteins.toFixed(2)),
    carbs: Number(totals.carbs.toFixed(2)),
    fats: Number(totals.fats.toFixed(2))
  };
}

const NUTRIENTS = ['calories_per_100g', 'protein_g_100g', 'carbs_g_100g', 'fat_g_100g'];

function hasNutrition(ingredient) {
  return NUTRIENTS.some((key) => ingredient[key] !== undefined && ingredient[key] !== null);
}

function findReferenceFood(name, rows) {
  const wanted = normalizeText(name).trim();
  const exact = rows.find((row) => normalizeText(row.name) === wanted);
  if (exact) return exact;
  const terms = buildSearchTerms(name);
  let best = null;
  for (const row of rows) {
    const score = scoreFood(row.name, terms, row.aliases || '');
    if (score >= 0 && (!best || score > best.score)) best = { row, score };
  }
  return best && best.row;
}

// Relie chaque ingrédient à ses valeurs pour 100 g. Un ingrédient choisi dans la
// recherche les apporte déjà ; sinon on le cherche dans la table de référence.
// Ceux qui restent introuvables sont renvoyés à part, jamais comptés à 0 en silence.
function resolveRecipeIngredients(ingredients, lookupRows = []) {
  const resolved = [];
  const unknown = [];
  for (const ingredient of ingredients) {
    const name = String(ingredient.name || '').trim();
    if (hasNutrition(ingredient)) {
      resolved.push({ ...ingredient, name });
      continue;
    }
    const match = findReferenceFood(name, lookupRows);
    if (!match) {
      unknown.push(name);
      continue;
    }
    const values = {};
    for (const key of NUTRIENTS) values[key] = Number(match[key]) || 0;
    resolved.push({ ...ingredient, name, ...values });
  }
  return { resolved, unknown };
}

module.exports = { calculateRecipeTotals, resolveRecipeIngredients };
