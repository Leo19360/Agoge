const express = require('express');
const db = require('../db');
const { authMiddleware } = require('./auth');
const { mergeNutritionResults, loadReferenceFoods, buildSearchTerms, requiredTerms, httpsImage, toGenericFoodRow, toLocalFood } = require('../foodSearch');
const openFoodFacts = require('../openFoodFacts');
const goals = require('../goals');
const { calculateRecipeTotals, resolveRecipeIngredients } = require('../recipeEngine');

const { body, query, param, validationResult } = require('express-validator');
const router = express.Router();
router.use(authMiddleware);
const validators = require('../validators');

// Total macros pour une date
function safeNumber(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

async function totalsForDate(userId, date) {
  const safeDate = db.normalizeDate(date) || new Date().toISOString().slice(0, 10);
  const rows = await db.all('SELECT calories, proteins, carbs, fats FROM food_entries WHERE user_id = ? AND date = ?', userId, safeDate);
  const t = { calories: 0, proteins: 0, carbs: 0, fats: 0, count: rows.length };
  for (const r of rows) {
    t.calories += r.calories || 0;
    t.proteins += r.proteins || 0;
    t.carbs += r.carbs || 0;
    t.fats += r.fats || 0;
  }
  return t;
}

// D'où vient l'aliment du journal, pour pouvoir le retrouver et le rajouter
const FOOD_SOURCES = ['generic', 'local', 'off', 'recipe', 'manual'];

function normalizeMealType(mt) {
  if (!mt) return null;
  const v = String(mt).toLowerCase().replace(/-/g, '_');
  return validators.MEAL_TYPES.includes(v) ? v : null;
}

// Repas d'une date
router.get('/entries', [ query('date').optional().isISO8601() ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const date = db.normalizeDate(req.query.date) || new Date().toISOString().slice(0, 10);
    const entries = await db.all('SELECT * FROM food_entries WHERE user_id = ? AND date = ? ORDER BY id DESC', req.userId, date);
    const totals = await totalsForDate(req.userId, date);
    const goal = await goals.forDate(req.userId, date);
    const weighing = await db.get('SELECT weight FROM weight_entries WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 1', req.userId);
    res.json({ date, entries, totals, goal, current_weight: weighing ? Number(weighing.weight) : null });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

async function insertEntry(userId, entry) {
  const info = await db.run(
    `INSERT INTO food_entries (user_id, date, food_name, quantity, unit, meal_type, source, source_ref, image_url, calories, proteins, carbs, fats)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    userId, entry.date, entry.food_name, entry.quantity, entry.unit, entry.meal_type,
    entry.source, entry.source_ref, entry.image_url,
    entry.calories, entry.proteins, entry.carbs, entry.fats
  );
  return db.get('SELECT * FROM food_entries WHERE id = ?', info.lastInsertRowid);
}

async function journalResponse(userId, entry) {
  return {
    entry,
    totals: await totalsForDate(userId, entry.date),
    goal: await goals.forDate(userId, entry.date)
  };
}

const macroValidators = ['calories', 'proteins', 'carbs', 'fats'].map((key) => body(key).optional().isFloat({ min: 0, max: 100000 }));

// Ajouter un aliment
router.post('/entries', [
  body('food_name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('quantity').optional().isFloat({ gt: 0, max: 10000 }),
  body('unit').optional().isIn(['g', 'ml']),
  body('meal_type').optional({ values: 'null' }).isString(),
  body('source').optional({ values: 'null' }).isIn(FOOD_SOURCES),
  body('source_ref').optional({ values: 'null' }).isString().isLength({ max: 255 }),
  body('image').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  body('date').optional().isISO8601(),
  ...macroValidators
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { date, food_name, quantity, unit, meal_type, source, source_ref, image, calories, proteins, carbs, fats } = req.body;
  try {
    const entry = await insertEntry(req.userId, {
      date: db.normalizeDate(date) || new Date().toISOString().slice(0, 10),
      food_name: db.sanitizeText(food_name, { maxLength: 255 }),
      quantity: safeNumber(quantity, 100),
      unit: unit || 'g',
      meal_type: normalizeMealType(meal_type),
      source: source || 'manual',
      source_ref: source_ref || null,
      image_url: httpsImage(image) || null,
      calories: safeNumber(calories),
      proteins: safeNumber(proteins),
      carbs: safeNumber(carbs),
      fats: safeNumber(fats)
    });
    res.status(201).json(await journalResponse(req.userId, entry));
  } catch (e) {
    console.error('Ajout au journal :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Modifier une entrée. Quand seule la quantité change, les macros suivent la même
// proportion : elles restent liées à l'aliment d'origine.
router.put('/entries/:id', [
  param('id').isInt(),
  body('quantity').optional().isFloat({ gt: 0, max: 10000 }),
  body('unit').optional().isIn(['g', 'ml']),
  body('meal_type').optional({ values: 'null' }).isString(),
  body('food_name').optional().isString().isLength({ max: 255 }),
  ...macroValidators
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const entry = await db.get('SELECT * FROM food_entries WHERE id = ? AND user_id = ?', req.params.id, req.userId);
    if (!entry) return res.status(404).json({ error: 'Entrée introuvable' });
    const { quantity, unit, meal_type, food_name } = req.body;
    const newQuantity = safeNumber(quantity, entry.quantity);
    const ratio = entry.quantity > 0 ? newQuantity / entry.quantity : 1;
    const macro = (key) => safeNumber(req.body[key], (entry[key] || 0) * ratio);
    await db.run(
      `UPDATE food_entries SET food_name = ?, quantity = ?, unit = ?, meal_type = ?,
        calories = ?, proteins = ?, carbs = ?, fats = ? WHERE id = ?`,
      db.sanitizeText(food_name, { maxLength: 255 }) || entry.food_name,
      newQuantity,
      unit || entry.unit,
      normalizeMealType(meal_type) || entry.meal_type,
      macro('calories'), macro('proteins'), macro('carbs'), macro('fats'),
      entry.id
    );
    const updated = await db.get('SELECT * FROM food_entries WHERE id = ?', entry.id);
    res.json(await journalResponse(req.userId, updated));
  } catch (e) {
    console.error('Modification du journal :', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Supprimer un aliment
router.delete('/entries/:id', [ param('id').isInt() ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const entry = await db.get('SELECT * FROM food_entries WHERE id = ? AND user_id = ?', req.params.id, req.userId);
    if (!entry) return res.status(404).json({ error: 'Entrée introuvable' });
    await db.run('DELETE FROM food_entries WHERE id = ?', req.params.id);
    res.json({ success: true, totals: await totalsForDate(req.userId, entry.date), date: entry.date });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Objectifs
router.put('/goals', [
  body('calories').isFloat({ min: 0 }),
  body('proteins').optional().isFloat({ min: 0 }),
  body('carbs').optional().isFloat({ min: 0 }),
  body('fats').optional().isFloat({ min: 0 }),
  // Poids utilisé par le calculateur ; absent quand les objectifs sont saisis à la main
  body('weight_kg').optional({ values: 'null' }).isFloat({ min: 20, max: 400 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { calories, proteins, carbs, fats, weight_kg } = req.body;
  try {
    const safeCalories = safeNumber(calories, 0);
    const safeProteins = safeNumber(proteins, 0);
    const safeCarbs = safeNumber(carbs, 0);
    const safeFats = safeNumber(fats, 0);
    await db.run(`
      INSERT INTO goals (user_id, calories, proteins, carbs, fats, weight_kg)
      VALUES (?,?,?,?,?,?)
      ON DUPLICATE KEY UPDATE
        calories = VALUES(calories),
        proteins = VALUES(proteins),
        carbs = VALUES(carbs),
        fats = VALUES(fats),
        weight_kg = VALUES(weight_kg)
    `, req.userId, safeCalories, safeProteins, safeCarbs, safeFats, weight_kg ?? null);
    res.json(await db.get('SELECT * FROM goals WHERE user_id = ?', req.userId));
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ---- SUIVI D'EAU (water_entries) ----
// Récupère les entrées d'eau d'une date + total + objectif
router.get('/water', [ query('date').optional().isISO8601() ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const date = db.normalizeDate(req.query.date) || new Date().toISOString().slice(0, 10);
    const entries = await db.all(
      'SELECT * FROM water_entries WHERE user_id = ? AND date = ? ORDER BY id DESC',
      req.userId, date
    );
    const goal = await db.get('SELECT water_goal FROM goals WHERE user_id = ?', req.userId);
    const total = entries.reduce((s, e) => s + (e.amount_ml || 0), 0);
    res.json({
      date,
      entries,
      total_ml: total,
      goal_ml: (goal && goal.water_goal) || 2500
    });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Ajoute une entrée d'eau (verre d'eau)
router.post('/water', [ body('amount_ml').isInt({ min: 1, max: 2000 }), body('date').optional().isISO8601() ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { amount_ml, date } = req.body;
  try {
    const d = db.normalizeDate(date) || new Date().toISOString().slice(0, 10);
    const a = db.parsePositiveInt(amount_ml, 1, 2000);
    if (!a) {
      return res.status(400).json({ error: 'Quantité invalide (1-2000 ml)' });
    }
    const info = await db.run(
      'INSERT INTO water_entries (user_id, date, amount_ml) VALUES (?,?,?)',
      req.userId, d, a
    );
    const entry = await db.get('SELECT * FROM water_entries WHERE id = ?', info.lastInsertRowid);
    res.status(201).json(entry);
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Supprime une entrée d'eau
router.delete('/water/:id', [ param('id').isInt() ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const entry = await db.get('SELECT * FROM water_entries WHERE id = ? AND user_id = ?', req.params.id, req.userId);
    if (!entry) return res.status(404).json({ error: 'Entrée introuvable' });
    await db.run('DELETE FROM water_entries WHERE id = ?', req.params.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Met à jour l'objectif d'eau quotidien
router.put('/water-goal', [ body('goal_ml').isInt({ min: 100, max: 10000 }) ], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { goal_ml } = req.body;
  try {
    const g = db.parsePositiveInt(goal_ml, 100, 10000);
    if (!g) {
      return res.status(400).json({ error: 'Objectif invalide (100-10000 ml)' });
    }
    await db.run(`
      INSERT INTO goals (user_id, calories, proteins, carbs, fats, water_goal)
      VALUES (?,0,0,0,0,?)
      ON DUPLICATE KEY UPDATE water_goal = VALUES(water_goal)
    `, req.userId, g);
    res.json({ goal_ml: g });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ---- RECHERCHE D'ALIMENTS ----
// La table generic_foods fait foi pour les valeurs ; le fichier de référence ajoute
// les synonymes et les portions, et sert de secours si la table est inaccessible.
async function genericFoodRows() {
  const reference = loadReferenceFoods();
  try {
    const rows = await db.all('SELECT * FROM generic_foods');
    if (!rows.length) return reference;
    const byName = new Map(reference.map((food) => [food.name, food]));
    return rows.map((row) => {
      const extra = byName.get(row.name) || {};
      return { ...row, aliases: extra.aliases, portions: extra.portions, liquid: extra.liquid };
    });
  } catch (e) {
    return reference;
  }
}

async function searchImportedFoods(query, limit) {
  const terms = requiredTerms(buildSearchTerms(query));
  if (!terms.length) return [];
  const clause = terms.map(() => '(product_name LIKE ? OR generic_name LIKE ? OR brands LIKE ?)').join(' AND ');
  const params = terms.flatMap((term) => Array(3).fill(`%${db.escapeLikeTerm(term)}%`));
  try {
    const rows = await db.all(`SELECT * FROM aliments WHERE ${clause} LIMIT ?`, ...params, limit);
    return rows.map(toLocalFood).filter((food) => food.name && food.ref);
  } catch (e) {
    console.warn('Recherche dans la table aliments ignorée :', e.message);
    return [];
  }
}

// ?scope=quick : aliments de référence seulement, pour la recherche pendant la frappe.
// Sinon : référence + produits importés + Open Food Facts.
// `remote` indique si Open Food Facts a répondu, sans jamais bloquer les autres résultats.
router.get('/search', async (req, res) => {
  const query = String(req.query.q || '').trim().slice(0, 100);
  const quick = req.query.scope === 'quick';
  const limit = db.parsePositiveInt(req.query.limit, 1, 50) || 25;
  if (!query) return res.json({ foods: [], remote: 'skipped' });
  try {
    let remote = quick ? 'skipped' : 'ok';
    const [genericRows, localFoods, remoteFoods] = await Promise.all([
      genericFoodRows(),
      quick ? [] : searchImportedFoods(query, limit),
      quick ? [] : openFoodFacts.searchProducts(query).catch((e) => {
        console.warn('Open Food Facts indisponible :', e.message);
        remote = 'unavailable';
        return [];
      })
    ]);
    const foods = mergeNutritionResults({
      query, limit, genericFoods: genericRows.map(toGenericFoodRow), localFoods, remoteFoods
    });
    res.json({ foods, remote });
  } catch (e) {
    console.error('Recherche aliments :', e);
    res.status(500).json({ error: 'Recherche impossible pour le moment. Réessaie dans quelques secondes.' });
  }
});

// Fiche d'un produit par code-barres
router.get('/barcode/:code', async (req, res) => {
  const code = String(req.params.code).trim();
  if (!/^\d{6,14}$/.test(code)) {
    return res.status(400).json({ error: 'Un code-barres contient entre 6 et 14 chiffres' });
  }
  try {
    const row = await db.get('SELECT * FROM aliments WHERE code = ? LIMIT 1', code).catch(() => null);
    const imported = row ? toLocalFood(row) : null;
    if (imported && imported.name && (imported.calories || imported.proteins || imported.carbs || imported.fats)) {
      return res.json(imported);
    }
    const product = await openFoodFacts.getProduct(code);
    if (!product) return res.status(404).json({ error: 'Produit introuvable, ou sans valeurs nutritionnelles' });
    res.json(product);
  } catch (e) {
    console.warn('Code-barres, Open Food Facts indisponible :', e.message);
    res.status(503).json({ error: 'Open Food Facts ne répond pas. Réessaie dans un instant.' });
  }
});

// Derniers aliments du journal, ramenés à 100 g pour être rajoutés en un geste
router.get('/recent', async (req, res) => {
  try {
    const rows = await db.all(
      `SELECT * FROM food_entries
       WHERE id IN (SELECT MAX(id) FROM food_entries WHERE user_id = ? AND quantity > 0 GROUP BY food_name)
       ORDER BY id DESC LIMIT 15`,
      req.userId
    );
    res.json(rows.map((row) => {
      const per100 = (value) => Number(((value || 0) * 100 / row.quantity).toFixed(2));
      return {
        source: row.source || 'manual',
        ref: row.source_ref || '',
        name: row.food_name,
        brands: '',
        image: row.image_url || '',
        liquid: row.unit === 'ml',
        portions: [{ label: 'Dernière fois', grams: row.quantity }],
        calories: per100(row.calories),
        proteins: per100(row.proteins),
        carbs: per100(row.carbs),
        fats: per100(row.fats),
        fibers: null,
        sugars: null,
        salt: null
      };
    }));
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ---- RECETTES ----
async function systemUserId() {
  const user = await db.get('SELECT id FROM users WHERE email = ? LIMIT 1', 'system@agoge.local');
  return user ? Number(user.id) : 0;
}

// Recettes de l'utilisateur + recettes fournies par Agoge
router.get('/recipes', async (req, res) => {
  try {
    const recipes = await db.all(
      'SELECT * FROM recipes WHERE user_id IN (?, ?) ORDER BY (user_id = ?) DESC, name',
      req.userId, await systemUserId(), req.userId
    );
    const ingredients = recipes.length
      ? await db.all('SELECT * FROM recipe_ingredients WHERE recipe_id IN (?) ORDER BY id', recipes.map((r) => r.id))
      : [];
    res.json(recipes.map(({ user_id, ...recipe }) => ({
      ...recipe,
      own: user_id === req.userId,
      ingredients: ingredients.filter((i) => i.recipe_id === recipe.id)
    })));
  } catch (e) {
    console.error('Liste des recettes :', e);
    res.status(500).json({ error: 'Impossible de charger les recettes' });
  }
});

router.post('/recipes', validators.recipeCreate, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const { resolved, unknown } = resolveRecipeIngredients(req.body.ingredients, await genericFoodRows());
    if (unknown.length) {
      return res.status(400).json({ error: `Ingrédient introuvable : ${unknown.join(', ')}` });
    }
    const name = db.sanitizeText(req.body.name, { maxLength: 255 });
    const description = db.sanitizeText(req.body.description, { maxLength: 2000 }) || '';
    const totals = calculateRecipeTotals({ name, ingredients: resolved });
    const info = await db.run(
      `INSERT INTO recipes (user_id, name, description, serving_size_g, calories, proteins, carbs, fats)
       VALUES (?,?,?,?,?,?,?,?)`,
      req.userId, name, description, totals.serving_size_g, totals.calories, totals.proteins, totals.carbs, totals.fats
    );
    await db.insertRecipeIngredients(info.lastInsertRowid, resolved);
    res.status(201).json({ id: info.lastInsertRowid, ...totals, description, own: true, ingredients: resolved });
  } catch (e) {
    console.error('Création de recette :', e);
    res.status(500).json({ error: 'Impossible de créer la recette' });
  }
});

router.delete('/recipes/:id', [param('id').isInt()], async (req, res) => {
  try {
    const result = await db.run('DELETE FROM recipes WHERE id = ? AND user_id = ?', req.params.id, req.userId);
    if (!result.changes) return res.status(404).json({ error: 'Recette introuvable' });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: 'Impossible de supprimer la recette' });
  }
});

// Ajoute une recette (la sienne ou une recette fournie) au journal
router.post('/recipes/:id/add', [
  param('id').isInt(),
  body('grams').optional().isFloat({ gt: 0, max: 10000 }),
  body('date').optional().isISO8601()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  try {
    const recipe = await db.get(
      'SELECT * FROM recipes WHERE id = ? AND user_id IN (?, ?)',
      req.params.id, req.userId, await systemUserId()
    );
    if (!recipe) return res.status(404).json({ error: 'Recette introuvable' });
    const total = recipe.serving_size_g || 100;
    const grams = safeNumber(req.body.grams, total);
    const ratio = grams / total;
    const entry = await insertEntry(req.userId, {
      date: db.normalizeDate(req.body.date) || new Date().toISOString().slice(0, 10),
      food_name: recipe.name,
      quantity: grams,
      unit: 'g',
      meal_type: normalizeMealType(req.body.meal_type),
      source: 'recipe',
      source_ref: String(recipe.id),
      image_url: null,
      calories: (recipe.calories || 0) * ratio,
      proteins: (recipe.proteins || 0) * ratio,
      carbs: (recipe.carbs || 0) * ratio,
      fats: (recipe.fats || 0) * ratio
    });
    res.status(201).json(await journalResponse(req.userId, entry));
  } catch (e) {
    console.error('Ajout de recette :', e);
    res.status(500).json({ error: 'Impossible d’ajouter la recette' });
  }
});

// Moyennes 7 jours
router.get('/stats', async (req, res) => {
  try {
    // Le client envoie sa date locale : à minuit passé, l'UTC du serveur est encore la veille
    const end = new Date(`${db.normalizeDate(req.query.date) || new Date().toISOString().slice(0, 10)}T00:00:00Z`);
    const fmt = (d) => d.toISOString().slice(0, 10);
    const daysBefore = (count) => {
      const d = new Date(end);
      d.setUTCDate(d.getUTCDate() - count);
      return d;
    };
    const rows = await db.all(
      'SELECT date, SUM(calories) as cal, SUM(proteins) as p, SUM(carbs) as c, SUM(fats) as f FROM food_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date',
      req.userId, fmt(daysBefore(6)), fmt(end)
    );

    const days = [];
    for (let i = 6; i >= 0; i--) {
      const key = fmt(daysBefore(i));
      const found = rows.find(r => r.date === key);
      days.push({
        date: key,
        calories: found ? Number(found.cal) || 0 : 0,
        proteins: found ? Number(found.p) || 0 : 0,
        carbs: found ? Number(found.c) || 0 : 0,
        fats: found ? Number(found.f) || 0 : 0
      });
    }
    // Les objectifs du coach peuvent changer entre un jour d'entraînement et un jour de repos
    const today = await goals.forDate(req.userId, fmt(end));
    if (today && today.source === 'coach') {
      for (const day of days) day.goal = (await goals.forDate(req.userId, day.date)).calories;
    }

    const n = days.filter(d => d.calories > 0).length;
    const avg = (key) => n ? days.reduce((s, d) => s + (d[key] || 0), 0) / n : 0;
    const tracked = await db.all(
      'SELECT DISTINCT date FROM food_entries WHERE user_id = ? AND date BETWEEN ? AND ?',
      req.userId, fmt(daysBefore(365)), fmt(end)
    );
    res.json({
      days,
      tracked_dates: tracked.map((row) => row.date),
      averages: {
        calories: Math.round(avg('calories')),
        proteins: Math.round(avg('proteins')),
        carbs: Math.round(avg('carbs')),
        fats: Math.round(avg('fats')),
        tracked_days: n
      }
    });
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;

