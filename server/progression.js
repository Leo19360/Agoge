/* ============================================
   AGOGE - Progression par exercice
   Calculs purs, sans base de données : dernière séance, records, charge conseillée.
   ============================================ */

// Même exercice malgré la casse, les accents ou les espaces
const exerciseKey = (name) => String(name || '')
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/\s+/g, ' ').trim();

const LOWER_BODY = ['Quadriceps', 'Ischio-jambiers', 'Fessiers', 'Mollets'];

// "8-10" → { low: 8, high: 10 }, "12" → { low: 12, high: 12 }, "max" → null
function parseTarget(text) {
  const numbers = (String(text || '').match(/\d+/g) || []).map(Number).filter((n) => n > 0);
  if (!numbers.length) return null;
  return { low: Math.min(...numbers.slice(0, 2)), high: Math.max(...numbers.slice(0, 2)) };
}

// Maximum estimé sur une répétition (formule d'Epley), peu fiable au-delà de 12 répétitions
function estimateMax(weight, reps) {
  if (!(weight > 0) || !(reps > 0) || reps > 12) return null;
  return reps === 1 ? weight : Math.round(weight * (1 + reps / 30) * 10) / 10;
}

// La série la plus lourde, puis celle qui a le plus de répétitions
const better = (a, b) => (!b || a.weight > b.weight || (a.weight === b.weight && a.reps > b.reps) ? a : b);

function increment(weight, muscle) {
  if (weight < 20) return 1;
  return LOWER_BODY.includes(muscle) ? 5 : 2.5;
}

// Double progression : on monte en répétitions jusqu'au haut de la fourchette, puis en charge.
function suggest(sets, muscle) {
  const weight = Math.max(0, ...sets.filter((s) => s.done).map((s) => s.weight));
  if (!weight) return null;
  const heavy = sets.filter((s) => s.done && s.weight === weight);
  const targets = heavy.map((s) => parseTarget(s.target_reps));
  if (targets.some((t) => !t)) return null;
  if (sets.every((s) => s.done) && heavy.every((s, i) => s.reps >= targets[i].high)) {
    return { action: 'up', weight: weight + increment(weight, muscle) };
  }
  return { action: 'keep', weight };
}

// rows : séries des séances terminées, avec date, session_id, name, muscle_group
function summarize(rows) {
  const exercises = new Map();
  for (const row of rows) {
    const key = exerciseKey(row.name);
    if (!exercises.has(key)) exercises.set(key, { name: row.name, muscle_group: row.muscle_group, sessions: new Map() });
    const exercise = exercises.get(key);
    if (!exercise.sessions.has(row.session_id)) {
      exercise.sessions.set(row.session_id, { id: row.session_id, date: row.date, sets: [] });
    }
    exercise.sessions.get(row.session_id).sets.push({
      weight: Number(row.weight) || 0,
      reps: Number(row.reps) || 0,
      target_reps: row.target_reps,
      done: Number(row.reps) > 0
    });
  }

  return [...exercises.values()].map(({ name, muscle_group, sessions }) => {
    let best = null;
    let bestMax = null;
    const history = [];
    const ordered = [...sessions.values()].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    for (const session of ordered) {
      const done = session.sets.filter((s) => s.done);
      if (!done.length) continue;
      const top = done.reduce((found, set) => better(set, found), null);
      const max = Math.max(0, ...done.map((s) => estimateMax(s.weight, s.reps) || 0)) || null;
      if (better(top, best) === top) best = { weight: top.weight, reps: top.reps, date: session.date };
      if (max && (!bestMax || max > bestMax.value)) bestMax = { value: max, date: session.date };
      history.push({
        date: session.date,
        session_id: session.id,
        weight: top.weight,
        reps: top.reps,
        estimated_max: max,
        volume: Math.round(done.reduce((sum, s) => sum + s.weight * s.reps, 0)),
        sets: done.map(({ weight, reps }) => ({ weight, reps })),
        all: session.sets
      });
    }
    if (!history.length) return null;
    const last = history[history.length - 1];
    return {
      key: exerciseKey(name),
      name,
      muscle_group,
      count: history.length,
      last: { date: last.date, sets: last.sets },
      best,
      best_max: bestMax,
      suggestion: suggest(last.all, muscle_group),
      history: history.map(({ all, ...point }) => point)
    };
  }).filter(Boolean);
}

module.exports = { exerciseKey, parseTarget, estimateMax, suggest, summarize };
