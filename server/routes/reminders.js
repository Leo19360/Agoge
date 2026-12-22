const express = require('express');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const push = require('../push');
const { authMiddleware } = require('./auth');

const router = express.Router();
router.use(authMiddleware);

const FIELDS = [
  'workout_enabled', 'workout_time', 'workout_days', 'meal_enabled', 'meal_time',
  'weigh_enabled', 'weigh_time', 'weigh_day', 'hydration_enabled', 'hydration_interval', 'timezone'
];
const DEFAULTS = {
  workout_enabled: 0, workout_time: '18:00', workout_days: '1,3,5',
  meal_enabled: 0, meal_time: '20:30',
  weigh_enabled: 0, weigh_time: '08:00', weigh_day: 1,
  hydration_enabled: 0, hydration_interval: 120
};

const isTimeZone = (value) => {
  try { return Boolean(new Intl.DateTimeFormat('fr', { timeZone: value })); } catch (e) { return false; }
};

const endpoint = body('endpoint').isString().isLength({ max: 1000 }).custom(push.isPushEndpoint);

const handle = (rules, message, action) => [...rules, async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: message });
  try {
    return await action(req, res);
  } catch (e) {
    console.error('Rappels :', e);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}];

router.get('/', handle([], '', async (req, res) => {
  const row = await db.get('SELECT * FROM notification_settings WHERE user_id = ?', req.userId);
  const settings = Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, (row && row[key]) ?? value]));
  res.json({ settings, public_key: (await push.getKeys()).publicKey });
}));

router.put('/', handle([
  body(['workout_enabled', 'meal_enabled', 'weigh_enabled', 'hydration_enabled']).isBoolean().toBoolean(),
  body(['workout_time', 'meal_time', 'weigh_time']).matches(/^([01]\d|2[0-3]):[0-5]\d$/),
  body('workout_days').matches(/^([1-7](,[1-7]){0,6})?$/),
  body('weigh_day').isInt({ min: 1, max: 7 }).toInt(),
  body('hydration_interval').isIn(['60', '120', '180', 60, 120, 180]).toInt(),
  body('timezone').isString().isLength({ max: 64 }).custom(isTimeZone)
], 'Vérifie les heures des rappels', async (req, res) => {
  const values = FIELDS.map((key) => req.body[key]);
  await db.run(
    `INSERT INTO notification_settings (user_id, ${FIELDS.join(', ')}) VALUES (?, ${FIELDS.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE ${FIELDS.map((key) => `${key} = VALUES(${key})`).join(', ')}`,
    req.userId, ...values
  );
  res.json({ success: true });
}));

router.post('/subscribe', handle([
  endpoint,
  body(['keys.p256dh', 'keys.auth']).isString().isLength({ min: 10, max: 200 }).matches(/^[\w+/=-]+$/)
], 'Cet appareil ne peut pas recevoir de notification', async (req, res) => {
  await push.subscribe(req.userId, req.body);
  res.status(201).json({ success: true });
}));

router.post('/unsubscribe', handle([endpoint], 'Appareil inconnu', async (req, res) => {
  await push.unsubscribe(req.userId, req.body.endpoint);
  res.json({ success: true });
}));

const testLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Attends quelques minutes avant un nouvel essai' }
});

router.post('/test', testLimiter, handle([], '', async (req, res) => {
  const count = await push.sendToUser(req.userId, {
    title: 'Agoge', body: 'Les rappels marchent sur cet appareil.', url: '/#/profil', tag: 'test'
  });
  if (!count) return res.status(502).json({ error: "La notification n'est pas partie. Désactive puis réactive les rappels." });
  return res.json({ count });
}));

module.exports = router;
