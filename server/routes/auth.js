const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { body, validationResult } = require('express-validator');
const { getEnv, isProduction } = require('../config');
const limits = require('../limits');
const photos = require('../photos');
const validators = require('../validators');
const passwords = require('../passwords');
const mailer = require('../mailer');
const goals = require('../goals');

const router = express.Router();

// L'application envoie une image de 320 px, d'environ 30 Ko
const MAX_AVATAR = 1024 * 1024;

// Le secret signe les sessions : qui le connaît ouvre n'importe quel compte.
// Aucune valeur de secours dans le code, puisque le dépôt est public.
function loadSecret() {
  const secret = getEnv('JWT_SECRET') || getEnv('SESSION_SECRET');
  if (secret.length >= 32) return secret;
  if (isProduction) throw new Error('JWT_SECRET doit contenir au moins 32 caractères aléatoires');
  console.warn('⚠️ JWT_SECRET absent ou trop court : il faudra se reconnecter à chaque redémarrage.');
  return crypto.randomBytes(48).toString('hex');
}
const JWT_SECRET = loadSecret();

function signToken(user) {
  return jwt.sign({ id: user.id, v: Number(user.token_version) || 0 }, JWT_SECRET, { algorithm: 'HS256', expiresIn: '30d' });
}

// Nettoie l'utilisateur avant envoi au client (jamais le hash)
function cleanUser(user) {
  if (!user) return null;
  const u = { ...user };
  delete u.password_hash;
  delete u.token_version;
  delete u.photo_data;
  return u;
}

// Validation des champs optionnels
function validateOptionalInt(val, min, max) {
  if (val === null || val === undefined || val === '') return null;
  const n = parseInt(val, 10);
  if (isNaN(n) || n < min || n > max) return null;
  return n;
}

// Inscription enrichie
router.post('/register', limits.auth, limits.register, [
  validators.email,
  body('name').isString().trim().notEmpty().isLength({ max: 255 }),
  ...validators.profileFields,
  body('age').optional({ values: 'falsy' }).isInt({ min: 10, max: 120 }),
  body('height').optional({ values: 'falsy' }).isInt({ min: 100, max: 250 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { email, password, password_confirm, name, first_name, birth_date, sex, age, height, weight, goal } = req.body;
  if (password_confirm !== undefined && password !== password_confirm) {
    return res.status(400).json({ error: 'Les mots de passe ne correspondent pas' });
  }
  if (!passwords.isStrong(password)) return res.status(400).json({ error: passwords.POLICY_MESSAGE });
  try {
    const exists = await db.get('SELECT id FROM users WHERE email = ?', email.toLowerCase());
    if (exists) {
      return res.status(409).json({ error: 'Un compte existe déjà avec cet email' });
    }

    // Validation des champs optionnels
    const validAge = validateOptionalInt(age, 10, 120);
    const validHeight = validateOptionalInt(height, 100, 250);
    const validSex = ['male', 'female', 'M', 'F', 'homme', 'femme', null, undefined, ''].includes(sex) ? (sex || null) : null;

    const hash = await passwords.hash(password);
    const info = await db.run(
      `INSERT INTO users (email, password_hash, name, first_name, birth_date, sex, age, height, goal)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      email.toLowerCase(), hash, name, first_name || null, birth_date || null, validSex,
      validAge, validHeight, goal || null
    );
    // Poids initial
    if (weight && parseFloat(weight) > 0) {
      const d = new Date().toISOString().slice(0, 10);
      await db.run('INSERT INTO weight_entries (user_id, date, weight) VALUES (?,?,?)',
        info.lastInsertRowid, d, parseFloat(weight));
    }
    const user = await db.get('SELECT * FROM users WHERE id = ?', info.lastInsertRowid);
    res.status(201).json({ token: signToken(user), user: cleanUser(user) });
  } catch (e) {
    console.error('❌ Erreur inscription:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Connexion
router.post('/login', limits.auth, limits.account, [
  validators.email,
  body('password').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { email, password } = req.body;

  try {
    const user = await db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
    // Même durée sans compte : le temps de réponse ne révèle pas quelles adresses sont inscrites
    const valid = await bcrypt.compare(String(password), user ? user.password_hash : await passwords.decoyHash);
    if (!user || !valid) {
      return res.status(401).json({ error: 'Email ou mot de passe incorrect' });
    }
    res.json({ token: signToken(user), user: cleanUser(user) });
  } catch (e) {
    console.error('❌ Erreur login:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Middleware d'authentification : jeton valide, et mot de passe inchangé depuis sa création
async function authMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Non authentifié' });
  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (e) {
    return res.status(401).json({ error: 'Token invalide ou expiré' });
  }
  try {
    const user = await db.get('SELECT token_version FROM users WHERE id = ?', decoded.id);
    if (!user || Number(user.token_version) !== (decoded.v || 0)) {
      return res.status(401).json({ error: 'Session expirée' });
    }
  } catch (e) {
    return res.status(500).json({ error: 'Erreur serveur' });
  }
  req.userId = decoded.id;
  next();
}

// ---------- MOT DE PASSE ----------
// L'écran de connexion ne propose la récupération que si le serveur peut envoyer un e-mail
router.get('/options', (req, res) => res.json({ password_reset: mailer.isConfigured() }));

// Changer son mot de passe en étant connecté
// chat_key, facultatif : la clé de discussion chiffrée par le nouveau mot de passe
router.put('/password', authMiddleware, limits.auth, [
  body('chat_key').optional({ values: 'null' }).isObject(),
  body('chat_key.key_id').if(body('chat_key').isObject()).isInt({ min: 1 }).toInt(),
  body('chat_key.salt').if(body('chat_key').isObject()).isString().isLength({ min: 24, max: 24 }).isBase64(),
  body('chat_key.wrapped').if(body('chat_key').isObject()).isString().isLength({ min: 100, max: 600 }).isBase64()
], async (req, res) => {
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Données invalides' });
  const { current_password, password, chat_key } = req.body;
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    // 400 et non 401 : la session reste valable, seul le mot de passe tapé est faux
    if (!(await bcrypt.compare(String(current_password || ''), user.password_hash))) {
      return res.status(400).json({ error: 'Mot de passe actuel incorrect' });
    }
    if (!passwords.isStrong(password)) return res.status(400).json({ error: passwords.POLICY_MESSAGE });
    await passwords.change(user.id, password, chat_key);
    res.json({ token: signToken({ ...user, token_version: Number(user.token_version) + 1 }) });
  } catch (e) {
    console.error('❌ Erreur mot de passe:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Demander un lien. La réponse est la même que le compte existe ou non.
router.post('/forgot', limits.reset, [validators.email], async (req, res) => {
  if (!mailer.isConfigured()) {
    return res.status(503).json({ error: "L'envoi d'e-mails n'est pas configuré sur ce serveur" });
  }
  if (!validationResult(req).isEmpty()) return res.status(400).json({ error: 'Email : valeur invalide' });
  res.json({ success: true });
  // Après la réponse : sa durée ne révèle pas si le compte existe
  try {
    const user = await db.get('SELECT * FROM users WHERE email = ?', req.body.email.toLowerCase());
    if (user) await mailer.sendPasswordReset(user, await passwords.createResetToken(user.id));
  } catch (e) {
    console.error('❌ E-mail de réinitialisation non envoyé :', e.message);
  }
});

// Choisir un nouveau mot de passe avec le lien reçu
router.post('/reset', limits.auth, async (req, res) => {
  const { token, password } = req.body;
  if (!passwords.isStrong(password)) return res.status(400).json({ error: passwords.POLICY_MESSAGE });
  try {
    const userId = await passwords.consumeResetToken(token);
    if (!userId) return res.status(400).json({ error: 'Ce lien a expiré ou a déjà servi. Demande un nouveau lien.' });
    await passwords.change(userId, password);
    const user = await db.get('SELECT * FROM users WHERE id = ?', userId);
    res.json({ token: signToken(user), user: cleanUser(user) });
  } catch (e) {
    console.error('❌ Erreur réinitialisation:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Calcule l'IMC depuis la taille et le dernier poids
async function computeImc(userId, user) {
  if (!user.height) return null;
  const lastWeight = await db.get('SELECT weight FROM weight_entries WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 1', userId);
  const w = lastWeight ? Number(lastWeight.weight) : null;
  if (!w) return null;
  const hM = Number(user.height) / 100;
  return Math.round((w / (hM * hM)) * 10) / 10;
}

// Niveaux d'activité du calculateur d'objectifs
const ACTIVITY_LEVELS = ['1.2', '1.375', '1.55', '1.725', '1.9'];

// Profil (avec IMC, objectifs, photo)
router.get('/profile', authMiddleware, async (req, res) => {
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });
    const imc = await computeImc(req.userId, user);
    const lastWeight = await db.get('SELECT * FROM weight_entries WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 1', req.userId);
    const profile = cleanUser(user);
    if (user.photo_data) {
      profile.photo = photos.dataUrl(user.photo_data, user.photo_mime);
    }
    profile.imc = imc;
    profile.current_weight = lastWeight ? Number(lastWeight.weight) : null;
    profile.goals = await goals.forDate(req.userId, db.normalizeDate(req.query.date) || new Date().toISOString().slice(0, 10));
    res.json(profile);
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Mise à jour du profil (texte + photo base64 optionnelle)
router.put('/profile', authMiddleware, [
  body('name').optional().isString().trim().notEmpty().isLength({ max: 255 }),
  ...validators.profileFields
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors) });
  const { name, first_name, birth_date, sex, age, height, goal, photo, theme, activity } = req.body;
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    if (!user) return res.status(404).json({ error: 'Utilisateur introuvable' });

    // Validation des champs
    const validAge = age !== undefined && age !== null && age !== '' ? validateOptionalInt(age, 10, 120) : user.age;
    const validHeight = height !== undefined && height !== null && height !== '' ? validateOptionalInt(height, 100, 250) : user.height;
    const validSex = (sex !== undefined && sex !== null) ? (['male', 'female', 'M', 'F', 'homme', 'femme', null, ''].includes(sex) ? (sex || null) : user.sex) : user.sex;

    await db.run(
      `UPDATE users SET name = ?, first_name = ?, birth_date = ?, sex = ?, age = ?, height = ?, goal = ?, theme = ?, activity = ? WHERE id = ?`,
      name ?? user.name, first_name ?? user.first_name, birth_date ?? user.birth_date, validSex,
      validAge, validHeight, goal ?? user.goal, theme ?? user.theme,
      ACTIVITY_LEVELS.includes(activity) ? activity : user.activity, req.userId
    );
    // Photo de profil optionnelle (data URL ou null pour supprimer)
    if (photo !== undefined) {
      if (typeof photo === 'string') {
        if (photo.length > MAX_AVATAR) return res.status(400).json({ error: 'La photo de profil est trop lourde' });
        const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photo);
        if (!m) return res.status(400).json({ error: 'Photo de profil : image JPEG, PNG ou WebP attendue' });
        await db.run('UPDATE users SET photo_data = ?, photo_mime = ? WHERE id = ?', Buffer.from(m[2], 'base64'), m[1], req.userId);
      } else if (photo === null) {
        await db.run('UPDATE users SET photo_data = NULL, photo_mime = NULL WHERE id = ?', req.userId);
      }
    }
    const updated = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    const imc = await computeImc(req.userId, updated);
    const profile = cleanUser(updated);
    if (updated.photo_data) {
      profile.photo = photos.dataUrl(updated.photo_data, updated.photo_mime);
    }
    profile.imc = imc;
    res.json(profile);
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
module.exports.authMiddleware = authMiddleware;
