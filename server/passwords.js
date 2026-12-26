/* ============================================
   AGOGE - Mots de passe : règle, changement, liens de réinitialisation
   ============================================ */
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('./db');

const POLICY_MESSAGE = 'Le mot de passe doit contenir au moins 10 caractères, une lettre et un chiffre, et ne pas être un mot courant';

// Les premiers essayés par les pirates : un de ces mots, suivi de chiffres ou de signes
const COMMON = /^(mot ?de ?passe|password|passw0rd|azerty(uiop)?|qwerty(uiop)?|qwertz(uiop)?|abcdef[a-z]*|abc|agoge|gym|bonjour|soleil|doudou|chouchou|loulou|admin|welcome|iloveyou|jetaime|football|marseille|musculation)[^a-z]*$/i;

const isStrong = (password) => typeof password === 'string'
  && password.length >= 10 && /[A-Za-z]/.test(password) && /[0-9]/.test(password)
  && !COMMON.test(password) && new Set(password).size >= 5;

const hash = (password) => bcrypt.hash(password, 10);

// Comparée quand l'adresse n'a pas de compte ; aucun mot de passe ne lui correspond
const decoyHash = hash(crypto.randomBytes(32).toString('hex'));

// Change le mot de passe et déconnecte tous les appareils : les anciens jetons ne valent plus rien.
// chatKey : la clé de discussion, chiffrée de nouveau par le nouveau mot de passe. Sans elle, la copie
// gardée ici ne s'ouvre plus qu'avec l'ancien : elle est marquée, et l'appareil proposera comment la retrouver.
async function change(userId, password, chatKey = null) {
  await db.run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', await hash(password), userId);
  const { changes } = chatKey
    ? await db.run('UPDATE user_keys SET salt = ?, wrapped = ?, stale = 0 WHERE id = ? AND user_id = ? AND wrapped IS NOT NULL', chatKey.salt, chatKey.wrapped, chatKey.key_id, userId)
    : { changes: 0 };
  if (!changes) await db.run('UPDATE user_keys SET stale = 1 WHERE user_id = ?', userId);
  await db.run('DELETE FROM password_resets WHERE user_id = ?', userId);
  await db.run('DELETE FROM push_subscriptions WHERE user_id = ?', userId);
}

// Seule l'empreinte du jeton est gardée en base : une fuite de la base ne donne pas de lien utilisable
const fingerprint = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

async function createResetToken(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  await db.run('DELETE FROM password_resets WHERE user_id = ? OR expires_at < NOW()', userId);
  await db.run('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))',
    userId, fingerprint(token));
  return token;
}

// Le jeton ne sert qu'une fois : la suppression réussit pour une seule requête
async function consumeResetToken(token) {
  const row = await db.get('SELECT id, user_id FROM password_resets WHERE token_hash = ? AND expires_at > NOW()', fingerprint(token));
  if (!row) return null;
  const { changes } = await db.run('DELETE FROM password_resets WHERE id = ?', row.id);
  return changes === 1 ? row.user_id : null;
}

module.exports = { POLICY_MESSAGE, isStrong, hash, decoyHash, change, createResetToken, consumeResetToken };
