/* ============================================
   AGOGE - Démarrage du serveur
   L'app Express est dans server/app.js
   ============================================ */
const app = require('./app');
const db = require('./db');
const reminders = require('./reminders');
const backup = require('./backup');
const { getEnv, isProduction } = require('./config');

const DEFAULT_PORT = parseInt(process.env.PORT || '3000', 10);
// Par défaut, seule cette machine peut ouvrir le site : le tunnel Cloudflare s'y connecte de l'intérieur.
// Sinon, tout appareil du même réseau y accéderait sans https.
const HOST = getEnv('HOST', { defaultValue: '127.0.0.1' });

function listenWithFallback(port) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, HOST, () => {
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      console.log(`🏋️ Agoge server running on http://localhost:${actualPort}`);
      resolve(server);
    });

    server.on('error', (err) => {
      // En production, le tunnel vise un port précis : mieux vaut s'arrêter que laisser un autre programme y répondre
      if (err.code === 'EADDRINUSE' && !isProduction) {
        const nextPort = port + 1;
        console.warn(`⚠️ Port ${port} déjà utilisé, tentative sur ${nextPort}...`);
        server.close(() => {
          listenWithFallback(nextPort).then(resolve).catch(reject);
        });
      } else {
        reject(err);
      }
    });
  });
}

// MySQL peut tarder, par exemple juste après l'allumage de l'ordinateur : on réessaie, de plus en plus
// espacé, jusqu'à ce que les tables et les aliments de référence soient prêts.
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000, 60000];

async function prepareDatabase() {
  for (let attempt = 0; ; attempt++) {
    try {
      await db.init();
      console.log('✅ Base de données prête');
      return;
    } catch (err) {
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
      console.warn(`⚠️ MySQL ne répond pas (${err.code || err.message}). Nouvel essai dans ${delay / 1000} s.`);
      await new Promise((resolve) => { setTimeout(resolve, delay); });
    }
  }
}

// Le site s'ouvre tout de suite : une base déjà en service répond pendant qu'on la vérifie.
async function startServer() {
  try {
    await listenWithFallback(DEFAULT_PORT);
  } catch (err) {
    console.error('❌ Impossible de démarrer le serveur :', err.message);
    process.exit(1);
  }
  await prepareDatabase();
  reminders.start();
  backup.start();
}

startServer();
