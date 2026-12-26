/* Les fichiers de test tournent en même temps et partagent la même base : un seul s'en sert à la fois. */
const mysql = require('mysql2/promise');

// À appeler une fois DB_NAME choisi ; rend de quoi libérer la base. Sans serveur MySQL, ne fait rien.
async function lockDatabase() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost', port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root', password: process.env.DB_PASSWORD || '',
    ...(process.env.DB_SSL === 'true' ? { ssl: { rejectUnauthorized: false } } : {})
  }).catch(() => null);
  if (!connection) return async () => {};
  await connection.query('SELECT GET_LOCK(?, 600)', [`test ${process.env.DB_NAME}`]);
  return () => connection.end();
}

module.exports = { lockDatabase };
