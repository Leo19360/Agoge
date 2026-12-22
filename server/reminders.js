/* ============================================
   AGOGE - Rappels : séance, journal, pesée, eau
   Vérifiés chaque minute, à l'heure locale de chaque utilisateur.
   ============================================ */
const db = require('./db');
const push = require('./push');

const GRACE_MINUTES = 5; // un redémarrage du serveur ne fait pas perdre un rappel
const WATER_FROM = 9 * 60;
const WATER_TO = 20 * 60;

const toMinutes = (time) => {
  const [, hours, minutes] = /^(\d{2}):(\d{2})$/.exec(time || '') || [];
  return hours === undefined ? null : Number(hours) * 60 + Number(minutes);
};

const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

// Date, jour de la semaine (1 = lundi) et minute de la journée dans un fuseau
function localTime(now, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS[parts.weekday],
    minutes: Number(parts.hour) * 60 + Number(parts.minute)
  };
}

// Rappels à envoyer maintenant : [{ kind, slot }]. `slot` identifie le créneau, pour n'envoyer qu'une fois.
function dueReminders(settings, { date, weekday, minutes }) {
  const isNow = (at) => at !== null && minutes >= at && minutes < at + GRACE_MINUTES;
  const days = String(settings.workout_days || '').split(',').map(Number);
  const due = [];
  const add = (kind, at) => due.push({ kind, slot: `${date} ${at}` });

  const workout = toMinutes(settings.workout_time);
  if (Number(settings.workout_enabled) && days.includes(weekday) && isNow(workout)) add('workout', workout);
  const meal = toMinutes(settings.meal_time);
  if (Number(settings.meal_enabled) && isNow(meal)) add('meal', meal);
  const weigh = toMinutes(settings.weigh_time);
  if (Number(settings.weigh_enabled) && Number(settings.weigh_day) === weekday && isNow(weigh)) add('weigh', weigh);
  const interval = Number(settings.hydration_interval);
  if (Number(settings.hydration_enabled) && interval >= 30 && minutes >= WATER_FROM && minutes < WATER_TO + GRACE_MINUTES) {
    const at = minutes - ((minutes - WATER_FROM) % interval);
    if (at <= WATER_TO && isNow(at)) add('hydration', at);
  }
  return due;
}

const exists = async (sql, ...params) => Boolean(await db.get(`${sql} LIMIT 1`, ...params));

// Le message à envoyer, ou null si c'est déjà fait aujourd'hui
const MESSAGES = {
  async workout(userId, date) {
    if (await exists('SELECT id FROM sessions WHERE user_id = ? AND is_template = 0 AND date = ?', userId, date)) return null;
    return { title: "C'est l'heure de ta séance", body: 'Ouvre ton programme et lance la première série.', url: '/#/seances' };
  },
  async meal(userId, date) {
    if (await exists('SELECT id FROM food_entries WHERE user_id = ? AND date = ?', userId, date)) return null;
    return { title: "Ton journal est vide aujourd'hui", body: 'Note tes repas, ou copie ceux d’hier.', url: '/#/alimentation' };
  },
  async weigh(userId, date) {
    if (await exists('SELECT id FROM weight_entries WHERE user_id = ? AND date = ?', userId, date)) return null;
    return { title: 'Jour de pesée', body: 'De préférence à jeun, comme les autres fois.', url: '/#/physique' };
  },
  async hydration(userId, date) {
    const goal = await db.get('SELECT water_goal FROM goals WHERE user_id = ?', userId);
    const { total } = await db.get('SELECT COALESCE(SUM(amount_ml), 0) AS total FROM water_entries WHERE user_id = ? AND date = ?', userId, date);
    const target = (goal && goal.water_goal) || 2500;
    if (Number(total) >= target) return null;
    const litres = (ml) => (ml / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    return { title: "Pense à boire", body: `${litres(Number(total))} l sur ${litres(target)} l aujourd'hui.`, url: '/#/alimentation' };
  }
};

async function tick(now = new Date(), send = undefined) {
  const users = await db.all(`
    SELECT n.* FROM notification_settings n
    WHERE (n.workout_enabled OR n.meal_enabled OR n.weigh_enabled OR n.hydration_enabled)
      AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = n.user_id)
  `);
  let sent = 0;
  for (const settings of users) {
    try {
      const local = localTime(now, settings.timezone || 'Europe/Paris');
      for (const { kind, slot } of dueReminders(settings, local)) {
        // La base garantit un seul envoi par créneau, même avec deux serveurs
        const { changes } = await db.run('INSERT IGNORE INTO reminders_sent (user_id, kind, slot) VALUES (?,?,?)', settings.user_id, kind, slot);
        const message = changes ? await MESSAGES[kind](settings.user_id, local.date) : null;
        if (message) sent += await push.sendToUser(settings.user_id, { ...message, tag: kind }, send);
      }
    } catch (e) {
      console.warn(`Rappels de l'utilisateur ${settings.user_id} ignorés :`, e.message);
    }
  }
  return sent;
}

function start() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
      await db.run('DELETE FROM reminders_sent WHERE sent_at < DATE_SUB(NOW(), INTERVAL 3 DAY)');
    } catch (e) {
      console.warn('Rappels ignorés :', e.message);
    }
    running = false;
  };
  return setInterval(run, 60 * 1000);
}

module.exports = { toMinutes, localTime, dueReminders, tick, start };
