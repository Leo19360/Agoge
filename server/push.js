/* ============================================
   AGOGE - Notifications envoyées aux appareils (Web Push)
   ============================================ */
const crypto = require('crypto');
const db = require('./db');
const { getEnv } = require('./config');

// Services de notification des navigateurs. Le serveur n'écrit à aucune autre adresse :
// sinon un abonnement piégé lui ferait appeler n'importe quel service interne.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/, // Chrome, Edge, Android
  /\.push\.services\.mozilla\.com$/, // Firefox
  /\.push\.apple\.com$/, // iPhone, Safari
  /\.notify\.windows\.com$/ // Edge
];

function isPushEndpoint(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch (e) {
    return false;
  }
}

// Les clés qui identifient ce serveur sont créées une fois, puis gardées en base.
// En changer annulerait tous les abonnements.
let keys = null;
async function getKeys() {
  if (keys) return keys;
  const read = async () => {
    const row = await db.get("SELECT value FROM app_settings WHERE name = 'vapid_keys'");
    return row ? JSON.parse(row.value) : null;
  };
  keys = await read();
  if (!keys) {
    const { generateVAPIDKeys } = await import('web-push');
    await db.run("INSERT IGNORE INTO app_settings (name, value) VALUES ('vapid_keys', ?)", JSON.stringify(generateVAPIDKeys()));
    keys = await read();
  }
  return keys;
}

// Adresse de contact exigée par les services de notification
function contact() {
  const url = getEnv('APP_URL');
  return url.startsWith('https://') ? url : 'https://github.com/Leo19360/Agoge';
}

const fingerprint = (endpoint) => crypto.createHash('sha256').update(endpoint).digest('hex');

async function subscribe(userId, { endpoint, keys: { p256dh, auth } }) {
  await db.run(
    `INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth) VALUES (?,?,?,?,?)
     ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)`,
    userId, fingerprint(endpoint), endpoint, p256dh, auth
  );
  // Les 10 derniers appareils suffisent : sinon un compte pourrait faire envoyer des milliers de notifications
  await db.run(
    `DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (
       SELECT id FROM (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 10) AS latest)`,
    userId, userId
  );
}

const unsubscribe = (userId, endpoint) => db.run(
  'DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?', userId, fingerprint(endpoint)
);

async function deliver(subscription, message) {
  const { sendNotification } = await import('web-push');
  const { publicKey, privateKey } = await getKeys();
  return sendNotification(subscription, JSON.stringify(message), {
    vapidDetails: { subject: contact(), publicKey, privateKey },
    TTL: 3600, // au-delà d'une heure, un rappel n'a plus de sens
    timeout: 10000
  });
}

// Envoie à tous les appareils de l'utilisateur. Un appareil désabonné est oublié.
async function sendToUser(userId, message, send = deliver) {
  const rows = await db.all('SELECT * FROM push_subscriptions WHERE user_id = ?', userId);
  const results = await Promise.all(rows.map(async (row) => {
    try {
      await send({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, message);
      return true;
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) await db.run('DELETE FROM push_subscriptions WHERE id = ?', row.id);
      else console.warn('Notification non envoyée :', e.statusCode || '', e.message);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}

module.exports = { isPushEndpoint, getKeys, subscribe, unsubscribe, sendToUser };
