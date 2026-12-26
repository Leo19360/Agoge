/* ============================================
   AGOGE - Coach et athlète : lien, discussion chiffrée, objectifs et séances du coach
   Le serveur garde les messages sans pouvoir les lire : ils sont chiffrés et déchiffrés dans
   l'appareil (public/js/chatCrypto.js). Il voit seulement qui écrit à qui, quand, et la taille.
   ============================================ */
const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const { body, param, query, validationResult } = require('express-validator');
const db = require('../db');
const push = require('../push');
const limits = require('../limits');
const goals = require('../goals');
const validators = require('../validators');
const { getEnv } = require('../config');
const { exerciseKey } = require('../progression');
const { insertExercises, getSessionFull } = require('./sessions');
const { authMiddleware } = require('./auth');

const router = express.Router();
router.use(authMiddleware);

const MAX_BODY = 60 * 1000; // un message, en octets chiffrés
const MAX_ATTACHMENT = 1000 * 1000; // une photo
const ROW_COST = 300; // place d'un message vide dans la base, pour que des milliers de lignes comptent aussi
const LINK_QUOTA = 50 * 1024 * 1024;
const SITE_QUOTA = (Number(getEnv('CHAT_MAX_MB')) || 2000) * 1024 * 1024;
const PAGE = 50;
const MAX_INVITES = 10;

// Valide la requête puis exécute l'action. Une erreur { status, message } devient la réponse.
// Seul le message d'une erreur inattendue va dans le journal, jamais le contenu de la requête.
class Refusal extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
const handle = (rules, action) => [...rules, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) return res.status(400).json({ error: validators.firstError(errors) });
  try {
    return await action(req, res);
  } catch (e) {
    if (e instanceof Refusal) return res.status(e.status).json({ error: e.message, ...e.extra });
    console.error('Coach :', e.message);
    return res.status(500).json({ error: 'Erreur serveur' });
  }
}];

const base64 = (field, min, max) => body(field).isString().bail().isLength({ min, max }).bail().matches(/^[A-Za-z0-9+/]+={0,2}$/);
const id = param('id').isInt({ min: 1 }).toInt();
const NAME = "COALESCE(NULLIF(u.first_name, ''), u.name)";

// ---------- CLÉS ----------
const publicKey = body('public_key').isString().bail().custom((value) => {
  const raw = Buffer.from(value, 'base64');
  if (raw.length !== 65 || raw.toString('base64') !== value) throw new Error('Clé invalide');
  return Boolean(crypto.ECDH.convertKey(raw, 'prime256v1')); // refuse un point hors de la courbe
});
const wrappedKey = [base64('salt', 24, 24), base64('wrapped', 100, 600)];
const recoveryKey = [base64('recovery_salt', 24, 24), base64('recovery_wrapped', 100, 600)];

const currentKey = (userId) => db.get('SELECT * FROM user_keys WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId);

async function checkPassword(req) {
  const user = await db.get('SELECT password_hash FROM users WHERE id = ?', req.userId);
  if (!(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) throw new Refusal(400, 'Mot de passe incorrect');
}

async function ownKey(req) {
  const key = await currentKey(req.userId);
  if (!key || key.id !== Number(req.body.key_id)) throw new Refusal(409, 'Ta clé a changé sur un autre appareil. Recharge la page.', { code: 'key_changed' });
  return key;
}

router.get('/keys', handle([], async (req, res) => {
  const key = await currentKey(req.userId);
  if (!key) return res.json({ key: null });
  const { user_id, created_at, stale, ...rest } = key;
  return res.json({ key: { ...rest, stale: Boolean(Number(stale)) } });
}));

// Vérifie le mot de passe avant de montrer le code de secours
router.post('/keys/check', limits.auth, handle([], async (req, res) => {
  await checkPassword(req);
  res.json({ success: true });
}));

// Active la discussion, ou repart de zéro avec `replace`. L'ancienne clé publique reste :
// l'autre personne en a besoin pour relire les anciens messages.
router.post('/keys', limits.auth, handle([publicKey, ...wrappedKey, ...recoveryKey, body('replace').optional().isBoolean().toBoolean()], async (req, res) => {
  await checkPassword(req);
  const existing = await currentKey(req.userId);
  if (existing && !req.body.replace) throw new Refusal(409, 'La discussion est déjà activée sur ton compte. Recharge la page.', { code: 'key_changed' });
  const { public_key, salt, wrapped, recovery_salt, recovery_wrapped } = req.body;
  const info = await db.run(
    'INSERT INTO user_keys (user_id, public_key, salt, wrapped, recovery_salt, recovery_wrapped) VALUES (?,?,?,?,?,?)',
    req.userId, public_key, salt, wrapped, recovery_salt, recovery_wrapped
  );
  await db.run('UPDATE user_keys SET salt = NULL, wrapped = NULL, recovery_salt = NULL, recovery_wrapped = NULL WHERE user_id = ? AND id < ?',
    req.userId, info.lastInsertRowid);
  res.status(201).json({ id: info.lastInsertRowid });
}));

// Même clé, protégée par le mot de passe actuel (après une réinitialisation)
router.put('/keys/password', limits.auth, handle(wrappedKey, async (req, res) => {
  await checkPassword(req);
  const key = await ownKey(req);
  await db.run('UPDATE user_keys SET salt = ?, wrapped = ?, stale = 0 WHERE id = ?', req.body.salt, req.body.wrapped, key.id);
  res.json({ success: true });
}));

// Nouveau code de secours : l'ancien ne marche plus
router.put('/keys/recovery', limits.auth, handle(recoveryKey, async (req, res) => {
  await checkPassword(req);
  const key = await ownKey(req);
  await db.run('UPDATE user_keys SET recovery_salt = ?, recovery_wrapped = ? WHERE id = ?', req.body.recovery_salt, req.body.recovery_wrapped, key.id);
  res.json({ success: true });
}));

// ---------- LIENS ----------
// Le lien, vu par l'un de ses deux membres. Pour toute autre personne, il n'existe pas.
async function linkOf(req, linkId = req.params.id) {
  const link = await db.get('SELECT * FROM coach_links WHERE id = ? AND (coach_id = ? OR athlete_id = ?)', linkId, req.userId, req.userId);
  if (!link) throw new Refusal(404, 'Lien introuvable');
  const isCoach = link.coach_id === req.userId;
  return { ...link, isCoach, peerId: isCoach ? link.athlete_id : link.coach_id };
}

async function athleteLink(req) {
  const link = await db.get('SELECT * FROM coach_links WHERE athlete_id = ?', req.userId);
  if (!link) throw new Refusal(404, "Tu n'as pas de coach");
  return link;
}

// Messages reçus et pas encore lus, et heure du dernier message, par lien
const unreadByLink = (userId) => db.all(
  `SELECT l.id, l.coach_id, l.created_at AS since, l.athlete_id, ${NAME} AS name,
     (SELECT COUNT(*) FROM coach_messages m WHERE m.link_id = l.id AND m.sender_id <> ? AND m.withdrawn = 0
        AND m.id > IF(l.coach_id = ?, l.coach_read_id, l.athlete_read_id)) AS unread,
     (SELECT UNIX_TIMESTAMP(MAX(m.created_at)) FROM coach_messages m WHERE m.link_id = l.id) AS last_at
   FROM coach_links l JOIN users u ON u.id = IF(l.coach_id = ?, l.athlete_id, l.coach_id)
   WHERE l.coach_id = ? OR l.athlete_id = ? ORDER BY name, l.id`,
  userId, userId, userId, userId, userId
);

router.get('/', handle([], async (req, res) => {
  const links = (await unreadByLink(req.userId)).map((l) => ({
    id: l.id, name: l.name, since: l.since, unread: Number(l.unread), last_at: l.last_at, role: l.coach_id === req.userId ? 'coach' : 'athlete'
  }));
  const invites = await db.all('SELECT id, UNIX_TIMESTAMP(expires_at) AS expires_at FROM coach_invites WHERE coach_id = ? AND expires_at > NOW() ORDER BY id', req.userId);
  const current = await goals.forDate(req.userId, db.normalizeDate(req.query.date) || new Date().toISOString().slice(0, 10));
  res.json({
    coach: links.find((l) => l.role === 'athlete') || null,
    athletes: links.filter((l) => l.role === 'coach'),
    invites,
    goals: current && current.source === 'coach' ? current : null
  });
}));

router.get('/unread', handle([], async (req, res) => {
  const links = await unreadByLink(req.userId);
  res.json({ links: links.length, count: links.reduce((sum, l) => sum + Number(l.unread), 0) });
}));

// Sans I, L, O, 0 ni 1, faciles à confondre
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newCode = () => Array.from({ length: 10 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
const cleanCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 40);
const fingerprint = (code) => crypto.createHash('sha256').update(code).digest('hex');

async function requireKey(userId) {
  if (!(await currentKey(userId))) throw new Refusal(409, "Active d'abord la discussion", { code: 'key_missing' });
}

router.post('/invites', limits.invite, handle([], async (req, res) => {
  await requireKey(req.userId);
  await db.run('DELETE FROM coach_invites WHERE expires_at <= NOW()');
  const code = newCode();
  const info = await db.run('INSERT INTO coach_invites (coach_id, code_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))', req.userId, fingerprint(code));
  await db.run(
    `DELETE FROM coach_invites WHERE coach_id = ? AND id NOT IN (
       SELECT id FROM (SELECT id FROM coach_invites WHERE coach_id = ? ORDER BY id DESC LIMIT ${MAX_INVITES}) AS latest)`, req.userId, req.userId
  );
  res.status(201).json({ id: info.lastInsertRowid, code });
}));

router.delete('/invites/:id', handle([id], async (req, res) => {
  const { changes } = await db.run('DELETE FROM coach_invites WHERE id = ? AND coach_id = ?', req.params.id, req.userId);
  if (!changes) throw new Refusal(404, 'Invitation introuvable');
  res.json({ success: true });
}));

async function findInvite(req) {
  const invite = await db.get(
    `SELECT i.*, ${NAME} AS name FROM coach_invites i JOIN users u ON u.id = i.coach_id WHERE i.code_hash = ? AND i.expires_at > NOW()`,
    fingerprint(cleanCode(req.body.code))
  );
  if (!invite) throw new Refusal(404, 'Ce code est faux, a expiré ou a déjà servi');
  if (invite.coach_id === req.userId) throw new Refusal(400, "C'est ton propre code : envoie-le à ton athlète");
  if (await db.get('SELECT id FROM coach_links WHERE athlete_id = ?', req.userId)) throw new Refusal(409, "Tu as déjà un coach. Coupe d'abord ce lien.");
  return invite;
}

// Qui invite ? L'athlète le voit avant d'accepter.
router.post('/invites/check', limits.code, handle([], async (req, res) => {
  res.json({ name: (await findInvite(req)).name });
}));

router.post('/invites/accept', limits.code, handle([], async (req, res) => {
  const invite = await findInvite(req);
  await requireKey(req.userId);
  // La suppression réussit pour une seule requête : le code ne sert qu'une fois
  const { changes } = await db.run('DELETE FROM coach_invites WHERE id = ?', invite.id);
  if (!changes) throw new Refusal(404, 'Ce code est faux, a expiré ou a déjà servi');
  try {
    const info = await db.run('INSERT INTO coach_links (coach_id, athlete_id) VALUES (?, ?)', invite.coach_id, req.userId);
    res.status(201).json({ id: info.lastInsertRowid });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new Refusal(409, "Tu as déjà un coach. Coupe d'abord ce lien.");
    throw e;
  }
}));

// Les messages et les objectifs du coach partent avec le lien ; les séances ajoutées restent à l'athlète
router.delete('/links/:id', handle([id], async (req, res) => {
  const link = await linkOf(req);
  await db.run('DELETE FROM coach_links WHERE id = ?', link.id);
  res.json({ success: true });
}));

// ---------- DISCUSSION ----------
// Dernier passage de chacun : pas de notification à quelqu'un qui a la discussion sous les yeux
const watching = new Map();
const WATCH_MS = 15 * 1000;

async function notify(link) {
  const last = watching.get(`${link.id} ${link.peerId}`);
  if (last && Date.now() - last < WATCH_MS) return;
  await push.sendToUser(link.peerId, { title: 'Agoge', body: 'Nouveau message', url: '/#/coach', tag: 'chat' });
}

router.get('/links/:id/messages', handle([
  id, query(['after', 'before']).optional().isInt({ min: 0 }).toInt()
], async (req, res) => {
  const link = await linkOf(req);
  if (watching.size > 5000) watching.clear();
  watching.set(`${link.id} ${req.userId}`, Date.now());
  const { after, before } = req.query;
  const [where, value, order] = after !== undefined ? ['AND m.id > ?', after, 'ASC'] : before !== undefined ? ['AND m.id < ?', before, 'DESC'] : ['AND m.id > ?', 0, 'DESC'];
  const rows = await db.all(
    `SELECT m.id, m.sender_id, m.sender_key_id, m.recipient_key_id, m.iv, m.body, LENGTH(m.attachment) AS attachment_size, m.withdrawn,
       UNIX_TIMESTAMP(m.created_at) AS created_at
     FROM coach_messages m WHERE m.link_id = ? ${where} ORDER BY m.id ${order} LIMIT ${PAGE + 1}`, link.id, value
  );
  const more = rows.length > PAGE;
  const page = rows.slice(0, PAGE);
  if (order === 'DESC') page.reverse();
  const peer = await db.get(`SELECT u.id, ${NAME} AS name FROM users u WHERE u.id = ?`, link.peerId);
  const keys = await db.all('SELECT id, public_key FROM user_keys WHERE user_id = ? ORDER BY id', link.peerId);
  const withdrawn = await db.all('SELECT id FROM coach_messages WHERE link_id = ? AND withdrawn = 1 ORDER BY id DESC LIMIT 200', link.id);
  res.json({
    role: link.isCoach ? 'coach' : 'athlete',
    peer: { ...peer, keys },
    messages: page.map((m) => ({ ...m, withdrawn: Boolean(Number(m.withdrawn)), body: m.body ? m.body.toString('base64') : null })),
    more,
    withdrawn: withdrawn.map((m) => m.id)
  });
}));

router.post('/links/:id/messages', limits.message, handle([
  id, base64('iv', 16, 16), base64('body', 24, Math.ceil(MAX_BODY / 3) * 4),
  base64('attachment', 24, Math.ceil(MAX_ATTACHMENT / 3) * 4).optional({ values: 'null' }),
  body(['sender_key_id', 'recipient_key_id']).isInt({ min: 1 }).toInt()
], async (req, res) => {
  const link = await linkOf(req);
  const [mine, theirs] = await Promise.all([currentKey(req.userId), currentKey(link.peerId)]);
  if (!mine || !theirs || mine.id !== req.body.sender_key_id || theirs.id !== req.body.recipient_key_id) {
    throw new Refusal(409, 'Une clé de la discussion a changé. Recharge la page.', { code: 'key_changed' });
  }
  const content = Buffer.from(req.body.body, 'base64');
  const attachment = req.body.attachment ? Buffer.from(req.body.attachment, 'base64') : null;
  const size = content.length + (attachment ? attachment.length : 0) + ROW_COST;
  const { site, used } = await db.get('SELECT COALESCE(SUM(size), 0) AS site, COALESCE(SUM(IF(link_id = ?, size, 0)), 0) AS used FROM coach_messages', link.id);
  if (Number(used) + size > LINK_QUOTA) throw new Refusal(413, 'Cette discussion est pleine (50 Mo). Retire d’anciennes photos pour continuer.');
  if (Number(site) + size > SITE_QUOTA) throw new Refusal(413, "Il n'y a plus de place pour les messages sur ce serveur");
  const info = await db.run(
    'INSERT INTO coach_messages (link_id, sender_id, sender_key_id, recipient_key_id, iv, body, attachment, size) VALUES (?,?,?,?,?,?,?,?)',
    link.id, req.userId, mine.id, theirs.id, req.body.iv, content, attachment, size
  );
  res.status(201).json({ id: info.lastInsertRowid });
  notify(link).catch((e) => console.warn('Notification de message non envoyée :', e.message));
}));

const messageId = param('message').isInt({ min: 1 }).toInt();

router.get('/links/:id/messages/:message/attachment', limits.heavy, handle([id, messageId], async (req, res) => {
  const link = await linkOf(req);
  const row = await db.get('SELECT attachment FROM coach_messages WHERE id = ? AND link_id = ?', req.params.message, link.id);
  if (!row || !row.attachment) throw new Refusal(404, 'Photo introuvable');
  res.json({ attachment: row.attachment.toString('base64') });
}));

// Retirer un message : son contenu disparaît du serveur, il ne reste que « Message retiré »
router.delete('/links/:id/messages/:message', handle([id, messageId], async (req, res) => {
  const link = await linkOf(req);
  const { changes } = await db.run(
    "UPDATE coach_messages SET withdrawn = 1, iv = '', body = NULL, attachment = NULL, size = ? WHERE id = ? AND link_id = ? AND sender_id = ?",
    ROW_COST, req.params.message, link.id, req.userId
  );
  if (!changes) throw new Refusal(404, 'Message introuvable');
  res.json({ success: true });
}));

router.put('/links/:id/read', handle([id, body('message').isInt({ min: 1 }).toInt()], async (req, res) => {
  const link = await linkOf(req);
  const column = link.isCoach ? 'coach_read_id' : 'athlete_read_id';
  const { last } = await db.get('SELECT COALESCE(MAX(id), 0) AS last FROM coach_messages WHERE link_id = ?', link.id);
  await db.run(`UPDATE coach_links SET ${column} = GREATEST(${column}, ?) WHERE id = ?`, Math.min(Number(last), req.body.message), link.id);
  res.json({ success: true });
}));

// ---------- CE QUE L'ATHLÈTE AJOUTE À SON COMPTE ----------
const macros = (prefix, max = 20000) => goals.MACROS.map((key) => `${prefix}${key}`).map((key) => body(key).isFloat({ min: 0, max }).toFloat());

router.put('/goals', handle([
  ...macros('training.'),
  body('training.calories').isFloat({ min: 1 }),
  body('rest').optional({ values: 'null' }).isObject(),
  ...goals.MACROS.map((key) => body(`rest.${key}`).if(body('rest').isObject()).isFloat({ min: key === 'calories' ? 1 : 0, max: 20000 }).toFloat()),
  body('message').isInt({ min: 1 }).toInt()
], async (req, res) => {
  const link = await athleteLink(req);
  const { training, rest, message } = req.body;
  const values = [...goals.MACROS.map((key) => training[key]), ...goals.MACROS.map((key) => (rest ? rest[key] : null)), message];
  const columns = [...goals.MACROS, ...goals.MACROS.map((key) => `rest_${key}`), 'message_id'];
  await db.run(
    `INSERT INTO coach_goals (link_id, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE ${columns.map((key) => `${key} = VALUES(${key})`).join(', ')}`, link.id, ...values
  );
  res.json({ success: true });
}));

// Revenir à ses propres objectifs sans couper le lien
router.delete('/goals', handle([], async (req, res) => {
  const link = await athleteLink(req);
  await db.run('DELETE FROM coach_goals WHERE link_id = ?', link.id);
  res.json({ success: true });
}));

router.get('/goals', handle([], async (req, res) => {
  const link = await athleteLink(req);
  res.json({ goals: await db.get('SELECT * FROM coach_goals WHERE link_id = ?', link.id) || null });
}));

// Jour d'entraînement ou de repos ; `type` vide laisse Agoge choisir
router.put('/day', handle([
  body('date').custom((value) => Boolean(db.normalizeDate(value))),
  body('type').optional({ values: 'null' }).isIn(['training', 'rest'])
], async (req, res) => {
  const link = await athleteLink(req);
  const { date, type } = req.body;
  if (type) await db.run('INSERT INTO coach_days (link_id, date, type) VALUES (?,?,?) ON DUPLICATE KEY UPDATE type = VALUES(type)', link.id, date, type);
  else await db.run('DELETE FROM coach_days WHERE link_id = ? AND date = ?', link.id, date);
  res.json({ goal: await goals.forDate(req.userId, date) });
}));

// Une charge que le coach n'a pas fixée garde celle de l'athlète.
// Un exercice présent deux fois : le premier va avec le premier, le second avec le second.
function keepWeights(exercises, previous) {
  const before = new Map();
  for (const ex of previous) before.set(exerciseKey(ex.name), [...(before.get(exerciseKey(ex.name)) || []), ex.sets]);
  return exercises.map((ex) => {
    const old = (before.get(exerciseKey(ex.name)) || []).shift() || [];
    const count = Number(ex.nb_sets) || (ex.sets || []).length || 3;
    const sets = Array.from({ length: count }, (_, i) => {
      const set = (ex.sets || [])[i] || {};
      return { ...set, target_weight: Number(set.target_weight) || (old[i] && old[i].target_weight) || 0 };
    });
    return { ...ex, sets };
  });
}

// Ajoute une séance envoyée par le coach, ou la remplace par sa nouvelle version
router.post('/workouts', handle([
  ...validators.sessionCreate,
  body('exercises').isArray({ min: 1 }),
  body('ref').isString().bail().matches(/^[\w-]{8,40}$/),
  body('version').isInt({ min: 1, max: 2147483647 }).toInt()
], async (req, res) => {
  const link = await athleteLink(req);
  const { ref, version, exercises, notes } = req.body;
  const name = db.sanitizeText(req.body.name, { maxLength: 255 });
  const safeNotes = db.sanitizeText(notes, { maxLength: 2000 }) || '';
  const { sessionId, created } = await db.transaction(async (tx) => {
    // Une demande à la fois par lien : deux appuis rapides n'ajoutent pas la séance deux fois
    if (!(await tx.get('SELECT id FROM coach_links WHERE id = ? FOR UPDATE', link.id))) throw new Refusal(404, 'Lien introuvable');
    const existing = await tx.get('SELECT id, coach_version FROM sessions WHERE user_id = ? AND coach_link_id = ? AND coach_ref = ? AND is_template = 1', req.userId, link.id, ref);
    if (existing && Number(existing.coach_version) >= version) throw new Refusal(409, 'Tu as déjà cette version de la séance');
    if (!existing) {
      const { lastInsertRowid } = await tx.run(
        'INSERT INTO sessions (user_id, name, date, notes, is_template, coach_link_id, coach_ref, coach_version) VALUES (?,?,?,?,1,?,?,?)',
        req.userId, name, new Date().toISOString().slice(0, 10), safeNotes, link.id, ref, version
      );
      await insertExercises(lastInsertRowid, exercises, tx);
      return { sessionId: lastInsertRowid, created: true };
    }
    const previous = await getSessionFull(existing.id, req.userId, tx);
    await tx.run('UPDATE sessions SET name = ?, notes = ?, coach_version = ? WHERE id = ?', name, safeNotes, version, existing.id);
    await tx.run('DELETE FROM exercises WHERE session_id = ?', existing.id);
    await insertExercises(existing.id, keepWeights(exercises, previous.exercises), tx);
    return { sessionId: existing.id, created: false };
  });
  res.status(created ? 201 : 200).json(await getSessionFull(sessionId, req.userId));
}));

module.exports = router;
