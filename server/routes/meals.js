const express = require('express');
const { body, param, validationResult } = require('express-validator');
const db = require('../db');
const { authMiddleware } = require('./auth');
const validators = require('../validators');
const { httpsImage } = require('../foodSearch');

const router = express.Router();
router.use(authMiddleware);

const COLUMNS = 'food_name, quantity, unit, source, source_ref, image_url, calories, proteins, carbs, fats';

const mealType = body('meal_type').optional({ values: 'null' }).isIn(validators.MEAL_TYPES);
const day = (field) => body(field).custom((value) => Boolean(db.normalizeDate(value)));

// Valide la requête puis exécute l'action ; toute erreur inattendue devient une réponse 500
const handle = (rules, action) => [...rules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors) });
  try {
    return await action(req, res);
  } catch (e) {
    console.error('Repas :', e);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}];

// Repas favoris de l'utilisateur, avec leurs aliments
router.get('/', handle([], async (req, res) => {
  const meals = await db.all('SELECT id, name FROM meals WHERE user_id = ? ORDER BY name', req.userId);
  const items = meals.length
    ? await db.all(`SELECT meal_id, ${COLUMNS} FROM meal_items WHERE meal_id IN (?) ORDER BY id`, meals.map((m) => m.id))
    : [];
  res.json(meals.map((meal) => {
    const own = items.filter((item) => item.meal_id === meal.id);
    const sum = (key) => own.reduce((total, item) => total + (item[key] || 0), 0);
    return { ...meal, items: own, calories: sum('calories'), proteins: sum('proteins'), carbs: sum('carbs'), fats: sum('fats') };
  }));
}));

// Au plus 100 aliments par copie : sinon, copier un jour sur l'autre en boucle double la base à chaque fois
const MAX_COPIED = 100;

// Garde un repas du journal comme favori
router.post('/', handle([
  body('name').isString().trim().notEmpty().isLength({ max: 255 }), day('date'), mealType
], async (req, res) => {
  const { name, date, meal_type = null } = req.body;
  const where = 'user_id = ? AND date = ? AND meal_type <=> ?';
  const { count } = await db.get(`SELECT COUNT(*) AS count FROM food_entries WHERE ${where}`, req.userId, date, meal_type);
  if (!Number(count)) return res.status(400).json({ error: 'Ce repas est vide' });
  const { lastInsertRowid: id } = await db.run('INSERT INTO meals (user_id, name) VALUES (?, ?)', req.userId, db.sanitizeText(name));
  await db.run(`INSERT INTO meal_items (meal_id, ${COLUMNS}) SELECT ?, ${COLUMNS} FROM food_entries WHERE ${where} ORDER BY id LIMIT ${MAX_COPIED}`,
    id, req.userId, date, meal_type);
  return res.status(201).json({ id });
}));

// Repas reçu dans la discussion avec le coach : gardé en favori, ou ajouté au journal si `date` est donnée
const MACROS = ['calories', 'proteins', 'carbs', 'fats'];
router.post('/import', handle([
  body('name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('date').optional({ values: 'null' }).custom((value) => Boolean(db.normalizeDate(value))),
  mealType,
  body('items').isArray({ min: 1, max: 50 }),
  body('items.*').isObject(),
  body('items.*.food_name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('items.*.quantity').isFloat({ gt: 0, max: 10000 }).toFloat(),
  body('items.*.unit').isIn(['g', 'ml']),
  body('items.*.source').optional({ values: 'null' }).isIn(['generic', 'local', 'off', 'recipe', 'manual']),
  body('items.*.source_ref').optional({ values: 'null' }).isString().isLength({ max: 255 }),
  body('items.*.image_url').optional({ values: 'null' }).isString().isLength({ max: 500 }),
  body(MACROS.map((key) => `items.*.${key}`)).isFloat({ min: 0, max: 100000 }).toFloat()
], async (req, res) => {
  const { name, date, meal_type = null, items } = req.body;
  const rows = items.map((item) => [
    db.sanitizeText(item.food_name), item.quantity, item.unit,
    // Une recette du coach n'existe pas dans ce compte
    item.source === 'recipe' ? 'manual' : item.source || 'manual', item.source === 'recipe' ? null : item.source_ref || null,
    httpsImage(item.image_url) || null, ...MACROS.map((key) => item[key])
  ]);
  if (date) {
    await db.run(`INSERT INTO food_entries (user_id, date, meal_type, ${COLUMNS}) VALUES ?`, rows.map((row) => [req.userId, date, meal_type, ...row]));
    return res.status(201).json({ count: rows.length });
  }
  const { lastInsertRowid: id } = await db.run('INSERT INTO meals (user_id, name) VALUES (?, ?)', req.userId, db.sanitizeText(name));
  await db.run(`INSERT INTO meal_items (meal_id, ${COLUMNS}) VALUES ?`, rows.map((row) => [id, ...row]));
  return res.status(201).json({ id });
}));

// Copie un jour du journal, ou un seul de ses repas, vers un autre jour
router.post('/copy', handle([day('from'), day('to'), mealType], async (req, res) => {
  const { from, to, meal_type } = req.body;
  if (from === to) return res.status(400).json({ error: 'Choisis un autre jour que celui affiché' });
  const { changes } = await db.run(
    `INSERT INTO food_entries (user_id, date, meal_type, ${COLUMNS})
     SELECT user_id, ?, meal_type, ${COLUMNS} FROM food_entries
     WHERE user_id = ? AND date = ? ${meal_type ? 'AND meal_type = ?' : ''} ORDER BY id LIMIT ${MAX_COPIED}`,
    to, req.userId, from, ...(meal_type ? [meal_type] : [])
  );
  return res.status(201).json({ count: changes });
}));

// Ajoute un repas favori au journal
router.post('/:id/add', handle([param('id').isInt(), day('date'), mealType], async (req, res) => {
  const { date, meal_type = null } = req.body;
  const { changes } = await db.run(
    `INSERT INTO food_entries (user_id, date, meal_type, ${COLUMNS})
     SELECT m.user_id, ?, ?, ${COLUMNS} FROM meal_items i JOIN meals m ON m.id = i.meal_id
     WHERE m.id = ? AND m.user_id = ? ORDER BY i.id`,
    date, meal_type, req.params.id, req.userId
  );
  if (!changes) return res.status(404).json({ error: 'Repas introuvable' });
  return res.status(201).json({ count: changes });
}));

router.delete('/:id', handle([param('id').isInt()], async (req, res) => {
  const { changes } = await db.run('DELETE FROM meals WHERE id = ? AND user_id = ?', req.params.id, req.userId);
  if (!changes) return res.status(404).json({ error: 'Repas introuvable' });
  return res.json({ success: true });
}));

module.exports = router;
