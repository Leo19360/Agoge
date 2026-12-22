/* Sauvegarde la base tout de suite. Ces fichiers ne sont jamais effacés automatiquement.
   Usage : npm run backup */
const db = require('../server/db');
const backup = require('../server/backup');

backup.save(backup.labelledFile('manuelle'))
  .then((file) => console.log(`✅ Base sauvegardée : ${file}`))
  .catch((e) => { console.error(`❌ ${e.message}`); process.exitCode = 1; })
  .finally(() => db.close());
