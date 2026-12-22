/* Remet la base dans l'état d'une sauvegarde. Arrête le site avant.
   Usage : npm run restore -- backups/agoge-2026-12-22.sql.gz */
const db = require('../server/db');
const backup = require('../server/backup');

async function main() {
  const file = process.argv[2];
  if (!file) throw new Error('Usage : npm run restore -- backups/agoge-2026-12-22.sql.gz');
  const previous = await backup.restore(file);
  console.log(`✅ Base restaurée depuis ${file}`);
  console.log(`   Son état d'avant est gardé dans ${previous}`);
}

main()
  .catch((e) => { console.error(`❌ ${e.message}`); process.exitCode = 1; })
  .finally(() => db.close());
