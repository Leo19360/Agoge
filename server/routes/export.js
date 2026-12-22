/* Téléchargement de ses données : tableaux pour Excel (CSV) ou copie complète (JSON) */
const express = require('express');
const db = require('../db');
const { authMiddleware } = require('./auth');

const router = express.Router();
router.use(authMiddleware);

const MEAL_LABELS = { petit_dejeuner: 'Petit-déjeuner', dejeuner: 'Déjeuner', collation: 'Collation', diner: 'Dîner' };

// Excel en français : séparateur « ; », virgule décimale, et BOM pour les accents.
// Un texte qui commence par = + - @ serait exécuté comme une formule : l'apostrophe l'en empêche.
function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(Math.round(value * 100) / 100).replace('.', ',');
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[";\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const toCsv = (columns, rows) => `\ufeff${[columns, ...rows].map((row) => row.map(cell).join(';')).join('\r\n')}\r\n`;

const TABLES = {
  async repas(userId) {
    const rows = await db.all('SELECT * FROM food_entries WHERE user_id = ? ORDER BY date, id', userId);
    return toCsv(['Date', 'Repas', 'Aliment', 'Quantité', 'Unité', 'Calories (kcal)', 'Protéines (g)', 'Glucides (g)', 'Lipides (g)'],
      rows.map((r) => [r.date, MEAL_LABELS[r.meal_type] || '', r.food_name, r.quantity, r.unit, r.calories, r.proteins, r.carbs, r.fats]));
  },
  async seances(userId) {
    const rows = await db.all(`
      SELECT s.date, s.name AS session, e.name, e.muscle_group, st.set_number, st.reps, st.weight
      FROM sessions s JOIN exercises e ON e.session_id = s.id JOIN sets st ON st.exercise_id = e.id
      WHERE s.user_id = ? AND s.is_template = 0 AND st.reps > 0
      ORDER BY s.date, s.id, e.sort_order, e.id, st.set_number`, userId);
    return toCsv(['Date', 'Séance', 'Exercice', 'Muscle', 'Série', 'Répétitions', 'Charge (kg)'],
      rows.map((r) => [r.date, r.session, r.name, r.muscle_group, r.set_number, r.reps, r.weight]));
  },
  async poids(userId) {
    const rows = await db.all('SELECT date, weight FROM weight_entries WHERE user_id = ? ORDER BY date, id', userId);
    return toCsv(['Date', 'Poids (kg)'], rows.map((r) => [r.date, r.weight]));
  }
};

const withoutUser = (rows) => rows.map(({ user_id, ...row }) => row);
const byUser = async (table, userId, order = 'id') => withoutUser(await db.all(`SELECT * FROM ${table} WHERE user_id = ? ORDER BY ${order}`, userId));
const dataUrl = (data, mime) => (data ? `data:${mime || 'image/jpeg'};base64,${data.toString('base64')}` : null);

async function everything(userId) {
  const { password_hash, token_version, photo_data, photo_mime, ...profile } = await db.get('SELECT * FROM users WHERE id = ?', userId);
  const children = (table, parent, parentTable) => db.all(
    `SELECT c.* FROM ${table} c JOIN ${parentTable} p ON p.id = c.${parent} WHERE p.user_id = ? ORDER BY c.id`, userId
  );
  const nest = (parents, items, key, name) => parents.map((parent) => ({ ...parent, [name]: items.filter((i) => i[key] === parent.id) }));

  const sets = await db.all(`
    SELECT st.* FROM sets st JOIN exercises e ON e.id = st.exercise_id JOIN sessions s ON s.id = e.session_id
    WHERE s.user_id = ? ORDER BY st.id`, userId);
  const exercises = nest(await children('exercises', 'session_id', 'sessions'), sets, 'exercise_id', 'sets');
  const photos = await byUser('photos', userId);

  return {
    exported_at: new Date().toISOString(),
    profile: { ...profile, photo: dataUrl(photo_data, photo_mime) },
    goals: (await byUser('goals', userId, 'user_id'))[0] || null,
    reminders: (await byUser('notification_settings', userId, 'user_id'))[0] || null,
    sessions: nest(await byUser('sessions', userId), exercises, 'session_id', 'exercises'),
    exercise_library: await byUser('exercise_library', userId),
    food_entries: await byUser('food_entries', userId),
    water_entries: await byUser('water_entries', userId),
    recipes: nest(await byUser('recipes', userId), await children('recipe_ingredients', 'recipe_id', 'recipes'), 'recipe_id', 'ingredients'),
    meals: nest(await byUser('meals', userId), await children('meal_items', 'meal_id', 'meals'), 'meal_id', 'items'),
    weight_entries: await byUser('weight_entries', userId),
    body_measurements: await byUser('body_measurements', userId),
    photos: photos.map(({ photo_data: data, photo_mime: mime, photo_path, ...photo }) => ({ ...photo, image: dataUrl(data, mime) }))
  };
}

router.get('/:name', async (req, res) => {
  const { name } = req.params;
  if (name !== 'tout' && !Object.hasOwn(TABLES, name)) return res.status(404).json({ error: 'Export inconnu' });
  try {
    if (name === 'tout') {
      res.type('application/json').send(JSON.stringify(await everything(req.userId), null, 2));
    } else {
      res.type('text/csv; charset=utf-8').send(await TABLES[name](req.userId));
    }
  } catch (e) {
    console.error('Export :', e);
    res.status(500).json({ error: "L'export a échoué" });
  }
});

module.exports = router;
