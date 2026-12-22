/* ============================================
   AGOGE - Sauvegarde de la base
   Un fichier par jour, sans outil à installer : une instruction SQL par ligne, compressée.
   ============================================ */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const mysql = require('mysql2');
const db = require('./db');
const { getEnv } = require('./config');

const FOLDER = path.resolve(getEnv('BACKUP_DIR') || path.join(__dirname, '..', 'backups'));
const KEEP = 14;
const NIGHT_HOUR = 3;
const BATCH_SIZE = 500 * 1000; // taille d'une instruction INSERT, en caractères
const DAILY = /^agoge-\d{4}-\d{2}-\d{2}\.sql\.gz$/;
const LAST_STATEMENT = 'SET FOREIGN_KEY_CHECKS = 1;';
// Des milliers de produits importés, que scripts/import-aliments.js sait recréer
const SKIPPED = ['aliments'];

const day = (now) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
const dailyFile = (now) => `agoge-${day(now)}.sql.gz`;
const labelledFile = (label, now = new Date()) => `agoge-${label}-${day(now)}-${now.toTimeString().slice(0, 8).replace(/:/g, '-')}.sql.gz`;

async function listTables(conn) {
  const [rows] = await conn.query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'");
  return rows.map((row) => Object.values(row)[0]).filter((name) => !SKIPPED.includes(name));
}

async function* dump(conn) {
  yield "SET NAMES utf8mb4;\nSET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO';\nSET FOREIGN_KEY_CHECKS = 0;\n";
  for (const table of await listTables(conn)) {
    const name = mysql.escapeId(table);
    const [[created]] = await conn.query(`SHOW CREATE TABLE ${name}`);
    yield `DROP TABLE IF EXISTS ${name};\n${created['Create Table'].replace(/\n\s*/g, ' ')};\n`;
    let insert = '';
    for await (const row of conn.connection.query(`SELECT * FROM ${name}`).stream()) {
      const columns = Object.keys(row).map((column) => mysql.escapeId(column)).join(',');
      const values = `(${Object.values(row).map((value) => mysql.escape(value)).join(',')})`;
      insert = insert ? `${insert},${values}` : `INSERT INTO ${name} (${columns}) VALUES ${values}`;
      if (insert.length > BATCH_SIZE) { yield `${insert};\n`; insert = ''; }
    }
    if (insert) yield `${insert};\n`;
  }
  yield `${LAST_STATEMENT}\n`;
}

// Écrit la sauvegarde et renvoie son chemin. Le nom définitif n'apparaît qu'une fois le fichier complet.
async function save(filename = dailyFile(new Date())) {
  await fs.promises.mkdir(FOLDER, { recursive: true });
  const target = path.join(FOLDER, filename);
  const partial = `${target}.partiel`;
  await db.withConnection(async (conn) => {
    // Une image de la base à un instant donné, même si quelqu'un écrit pendant la copie
    await conn.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT');
    await pipeline(Readable.from(dump(conn)), zlib.createGzip(), fs.createWriteStream(partial, { mode: 0o600 }));
  });
  await fs.promises.rename(partial, target);
  return target;
}

// Garde les 14 dernières sauvegardes quotidiennes ; les autres fichiers ne sont jamais touchés
async function prune() {
  const files = (await fs.promises.readdir(FOLDER)).filter((name) => DAILY.test(name)).sort();
  await Promise.all(files.slice(0, -KEEP).map((name) => fs.promises.unlink(path.join(FOLDER, name))));
}

// Les instructions d'une sauvegarde, une par ligne
async function* readStatements(file) {
  const source = fs.createReadStream(file);
  const text = zlib.createGunzip().setEncoding('utf8');
  source.on('error', (e) => text.destroy(e));
  let rest = '';
  for await (const chunk of source.pipe(text)) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    yield* lines;
  }
}

// Remplace le contenu de la base par celui d'une sauvegarde. L'état actuel est sauvegardé avant.
async function restore(file) {
  let last = '';
  for await (const statement of readStatements(file)) last = statement;
  if (last !== LAST_STATEMENT) throw new Error('Ce fichier est incomplet ou ne vient pas d’Agoge');

  const previous = await save(labelledFile('avant-restauration'));
  await db.withConnection(async (conn) => {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of await listTables(conn)) await conn.query(`DROP TABLE ${mysql.escapeId(table)}`);
    for await (const statement of readStatements(file)) await conn.query(statement);
  });
  await db.init(); // une sauvegarde ancienne peut précéder une évolution des tables
  return previous;
}

// Une fois par jour, à partir de 3 h. Si la machine était éteinte la nuit, dès qu'elle se rallume.
function start() {
  const check = async () => {
    const now = new Date();
    if (now.getHours() < NIGHT_HOUR || fs.existsSync(path.join(FOLDER, dailyFile(now)))) return;
    try {
      console.log('Base sauvegardée :', await save());
      await prune();
    } catch (e) {
      console.error('⚠️ Sauvegarde de la base impossible :', e.message);
    }
  };
  check();
  return setInterval(check, 15 * 60 * 1000);
}

module.exports = { FOLDER, labelledFile, save, prune, restore, start };
