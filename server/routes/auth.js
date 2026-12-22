const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { body, validationResult } = require('express-validator');
const rateLimit = require('express-rate-limit');
const { getEnv, isProduction } = require('../config');
const validators = require('../validators');
const passwords = require('../passwords');
const mailer = require('../mailer');

const router = express.Router();

// L'application envoie une image de 320 px, d'environ 30 Ko
const MAX_AVATAR = 1024 * 1024;

// JWT_SECRET : en production, il devrait être défini via l'environnement,
// mais un fallback local stable évite les blocages si la variable n'a pas encore été injectée.

let JWT_SECRET;
function getSecret() {
  if (!JWT_SECRET) {
    JWT_SECRET = getEnv('JWT_SECRET') || getEnv('SESSION_SECRET');
    if (!JWT_SECRET) {
      if (isProduction) throw new Error('JWT_SECRET is required in production');
      console.warn('⚠️ JWT_SECRET absent : secret de développement utilisé, à définir avant la mise en ligne.');
      JWT_SECRET = 'agoge-development-secret';
    }
  }
  return JWT_SECRET;
}

// Rate limiter pour routes sensibles (inscription / connexion)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // 10 échecs par IP ; une connexion réussie ne compte pas
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives, réessaie plus tard' }
});

// Chaque demande de lien peut envoyer un e-mail : toutes comptent, même réussies
// Freine les robots qui créent des comptes en série : 10 comptes par heure et par IP.
// Les essais ratés sont déjà comptés par authLimiter.
const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  skipFailedRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de comptes créés depuis cette connexion, réessaie dans une heure' }
});

const resetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de demandes, réessaie dans une heure' }
});

function signToken(user) {
  return jwt.sign({ id: user.id, email: user.email, v: Number(user.token_version) || 0 }, getSecret(), { expiresIn: '30d' });
}

// Nettoie l'utilisateur avant envoi au client (jamais le hash)
function cleanUser(user) {
  if (!user) return null;
  const u = { ...user };
  delete u.password_hash;
  delete u.token_version;
  delete u.photo_data;
  if (u.photo_mime) {
    // photo peut être transmise ailleurs ; on conserve le mime pour l'upload
  }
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
router.post('/register', authLimiter, registerLimiter, [
  body('email').isEmail().normalizeEmail(),
  body('password').isLength({ min: 8 }),
  body('name').trim().notEmpty().isLength({ max: 255 }),
  body('age').optional({ values: 'falsy' }).isInt({ min: 10, max: 120 }),
  body('height').optional({ values: 'falsy' }).isInt({ min: 100, max: 250 })
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { email, password, password_confirm, name, first_name, birth_date, sex, age, height, weight, goal } = req.body;
  if (!email || !password || !name) {
    return res.status(400).json({ error: 'Email, mot de passe et nom sont requis' });
  }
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
router.post('/login', authLimiter, [
  body('email').isEmail().normalizeEmail(),
  body('password').notEmpty()
], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors), errors: errors.array() });
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email et mot de passe requis' });
  }
  try {
    const user = await db.get('SELECT * FROM users WHERE email = ?', email.toLowerCase());
    if (!user || !(await bcrypt.compare(String(password), user.password_hash))) {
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
    decoded = jwt.verify(token, getSecret());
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
router.put('/password', authMiddleware, authLimiter, async (req, res) => {
  const { current_password, password } = req.body;
  try {
    const user = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    // 400 et non 401 : la session reste valable, seul le mot de passe tapé est faux
    if (!(await bcrypt.compare(String(current_password || ''), user.password_hash))) {
      return res.status(400).json({ error: 'Mot de passe actuel incorrect' });
    }
    if (!passwords.isStrong(password)) return res.status(400).json({ error: passwords.POLICY_MESSAGE });
    await passwords.change(user.id, password);
    res.json({ token: signToken({ ...user, token_version: Number(user.token_version) + 1 }) });
  } catch (e) {
    console.error('❌ Erreur mot de passe:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Demander un lien. La réponse est la même que le compte existe ou non.
router.post('/forgot', resetLimiter, [body('email').isEmail().normalizeEmail()], async (req, res) => {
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
router.post('/reset', authLimiter, async (req, res) => {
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
    const goals = await db.get('SELECT * FROM goals WHERE user_id = ?', req.userId);
    const profile = cleanUser(user);
    if (user.photo_data) {
      profile.photo = `data:${user.photo_mime || 'image/jpeg'};base64,${user.photo_data.toString('base64')}`;
    }
    profile.imc = imc;
    profile.current_weight = lastWeight ? Number(lastWeight.weight) : null;
    profile.goals = goals || null;
    res.json(profile);
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// Mise à jour du profil (texte + photo base64 optionnelle)
router.put('/profile', authMiddleware, async (req, res) => {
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
      if (typeof photo === 'string' && photo.startsWith('data:image')) {
        if (photo.length > MAX_AVATAR) return res.status(400).json({ error: 'La photo de profil est trop lourde' });
        const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(photo);
        if (m) {
          await db.run('UPDATE users SET photo_data = ?, photo_mime = ? WHERE id = ?', Buffer.from(m[2], 'base64'), m[1], req.userId);
        }
      } else if (photo === null) {
        await db.run('UPDATE users SET photo_data = NULL, photo_mime = NULL WHERE id = ?', req.userId);
      }
    }
    const updated = await db.get('SELECT * FROM users WHERE id = ?', req.userId);
    const imc = await computeImc(req.userId, updated);
    const profile = cleanUser(updated);
    if (updated.photo_data) {
      profile.photo = `data:${updated.photo_mime || 'image/jpeg'};base64,${updated.photo_data.toString('base64')}`;
    }
    profile.imc = imc;
    res.json(profile);
  } catch (e) {
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = router;
module.exports.authMiddleware = authMiddleware;
