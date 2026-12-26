/* ============================================
   AGOGE - Objectifs du jour
   Ceux du compte (table goals), ou ceux du coach tant que l'athlète les suit.
   Les objectifs du compte ne sont jamais modifiés : ils reviennent quand le lien est coupé.
   ============================================ */
const db = require('./db');

const MACROS = ['calories', 'proteins', 'carbs', 'fats'];

// 1 = lundi, 7 = dimanche
const weekday = (date) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

// Entraînement ou repos : le choix de l'athlète, sinon une séance terminée ce jour-là,
// sinon les jours de séance de ses rappels, sinon entraînement.
async function dayType(userId, linkId, date) {
  const choice = await db.get('SELECT type FROM coach_days WHERE link_id = ? AND date = ?', linkId, date);
  if (choice) return { day_type: choice.type, day_source: 'choice' };
  const done = await db.get('SELECT id FROM sessions WHERE user_id = ? AND is_template = 0 AND date = ? LIMIT 1', userId, date);
  if (done) return { day_type: 'training', day_source: 'session' };
  // Rappel éteint : ses jours sont ceux proposés par défaut, pas un choix
  const reminder = await db.get('SELECT workout_days FROM notification_settings WHERE user_id = ? AND workout_enabled = 1', userId);
  if (reminder && reminder.workout_days) {
    const training = reminder.workout_days.split(',').map(Number).includes(weekday(date));
    return { day_type: training ? 'training' : 'rest', day_source: 'reminder' };
  }
  return { day_type: 'training', day_source: 'default' };
}

const coachGoals = (userId) => db.get(
  `SELECT g.*, COALESCE(NULLIF(u.first_name, ''), u.name) AS coach_name
   FROM coach_goals g JOIN coach_links l ON l.id = g.link_id JOIN users u ON u.id = l.coach_id
   WHERE l.athlete_id = ?`, userId
);

// Objectifs à appliquer un jour donné, ou null
async function forDate(userId, date) {
  const own = await db.get('SELECT * FROM goals WHERE user_id = ?', userId) || null;
  const coach = await coachGoals(userId);
  if (!coach) return own;
  const hasRest = coach.rest_calories !== null;
  const day = hasRest ? await dayType(userId, coach.link_id, date) : { day_type: 'training', day_source: 'default' };
  const prefix = day.day_type === 'rest' ? 'rest_' : '';
  return {
    ...own,
    ...Object.fromEntries(MACROS.map((key) => [key, coach[prefix + key]])),
    weight_kg: null, // ces objectifs ne viennent pas du calculateur
    source: 'coach', coach_name: coach.coach_name, has_rest: hasRest, ...day
  };
}

module.exports = { MACROS, forDate };
