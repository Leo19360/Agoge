/* Crée un lien de réinitialisation sans passer par l'e-mail, pour dépanner un compte.
   Usage : npm run reset-password -- adresse@exemple.fr */
const { body } = require('express-validator');
const db = require('../server/db');
const passwords = require('../server/passwords');

async function main() {
  // Même mise en forme qu'à l'inscription (les points d'une adresse Gmail sont retirés)
  const req = { body: { email: String(process.argv[2] || '').trim() } };
  await body('email').normalizeEmail().run(req);
  const email = String(req.body.email).toLowerCase();
  if (!process.argv[2]) throw new Error('Usage : npm run reset-password -- adresse@exemple.fr');
  await db.init();
  const user = await db.get('SELECT id FROM users WHERE email = ?', email);
  if (!user) throw new Error(`Aucun compte avec l'adresse ${email}`);
  const token = await passwords.createResetToken(user.id);
  const base = (process.env.APP_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/+$/, '');
  console.log(`\nLien valable une heure, à ouvrir dans le navigateur :\n${base}/#/mot-de-passe/${token}\n`);
}

main()
  .catch((e) => { console.error(`❌ ${e.message}`); process.exitCode = 1; })
  .finally(() => db.close());
