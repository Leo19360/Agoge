/* ============================================
   AGOGE - Connexion MySQL
   Compatible local (Laragon) et cloud (Render/Aiven)
   ============================================ */
const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const { getEnv } = require('./config');
const { loadReferenceFoods } = require('./foodSearch');
const { calculateRecipeTotals, resolveRecipeIngredients } = require('./recipeEngine');

const DB_HOST = getEnv('DB_HOST', { defaultValue: 'localhost' });
const DB_PORT = parseInt(getEnv('DB_PORT', { defaultValue: '3306' }), 10);
const DB_USER = getEnv('DB_USER', { defaultValue: 'root' });
const DB_PASSWORD = getEnv('DB_PASSWORD', { defaultValue: '' });
const DB_NAME = getEnv('DB_NAME', { defaultValue: 'agoge' });
const DATABASE_URL = getEnv('DATABASE_URL', { defaultValue: '' }) || getEnv('MYSQL_URL', { defaultValue: '' }) || getEnv('MYSQL_DATABASE_URL', { defaultValue: '' });

function sslConfig() {
  const shouldUseSsl =
    process.env.DB_SSL === 'true' ||
    process.env.DB_SSL === '1' ||
    process.env.AIVEN_SSL === 'true' ||
    process.env.AIVEN_SSL === '1' ||
    /(?:^|[?&])(ssl|sslmode)=/i.test(DATABASE_URL);

  if (!shouldUseSsl) return undefined;
  return {
    rejectUnauthorized: false
  };
}

function getConnectionConfig(options = {}) {
  const { includeDatabase = true } = options;
  const ssl = sslConfig();

  if (DATABASE_URL) {
    try {
      const parsedUrl = new URL(DATABASE_URL);
      const databaseName = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, '')) || DB_NAME;

      return {
        host: parsedUrl.hostname || DB_HOST,
        port: parseInt(parsedUrl.port || DB_PORT, 10),
        user: decodeURIComponent(parsedUrl.username || DB_USER),
        password: decodeURIComponent(parsedUrl.password || DB_PASSWORD),
        ...(includeDatabase ? { database: databaseName } : {}),
        ...(ssl ? { ssl } : {})
      };
    } catch (err) {
      console.warn('⚠️ DATABASE_URL invalide, utilisation des variables DB_* :', err.message);
    }
  }

  return {
    host: DB_HOST,
    port: DB_PORT,
    user: DB_USER,
    password: DB_PASSWORD,
    ...(includeDatabase ? { database: DB_NAME } : {}),
    ...(ssl ? { ssl } : {})
  };
}

// Pool lazy : il n'est créé qu'à la première requête.
// Indispensable en serverless : les fonctions Netlify peuvent
// importer db.js sans connexion active au démarrage.
let pool = null;

function getPool() {
  if (!pool) {
    const config = getConnectionConfig();
    pool = mysql.createPool({
      ...config,
      waitForConnections: true,
      connectionLimit: 10,
      connectTimeout: 20000, // 10 s ne suffisent pas toujours quand le disque de la base est très occupé
      charset: 'utf8mb4_unicode_ci',
      dateStrings: true,
      // Un objet envoyé à la place d'un texte reste un texte : il ne peut pas désigner une colonne
      stringifyObjects: true
    });
  }
  return pool;
}

// Crée la base de données si elle n'existe pas.
// Non bloquante : si les privilèges CREATE sont refusés (typique en cloud),
// on continue — la base doit alors être créée manuellement.
async function ensureDatabase() {
  try {
    const config = getConnectionConfig({ includeDatabase: false });
    const conn = await mysql.createConnection({
      ...config,
      database: undefined
    });
    const databaseName = (DATABASE_URL ? new URL(DATABASE_URL).pathname.replace(/^\/+/, '') : DB_NAME) || DB_NAME;
    await conn.query(`CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.end();
  } catch (e) {
    console.warn('⚠️  ensureDatabase ignoré (privilèges insuffisants en cloud) :', e.message);
  }
}

async function query(sql, params) {
  try {
    return await getPool().query(sql, params);
  } catch (e) {
    delete e.sql; // contient les valeurs envoyées : e-mail, empreinte du mot de passe... qui finiraient dans le journal
    throw e;
  }
}

// Wrappers compatibles avec l'ancienne API SQLite (promesses)
async function get(sql, ...params) {
  const [rows] = await query(sql, params);
  return rows[0];
}

async function all(sql, ...params) {
  const [rows] = await query(sql, params);
  return rows;
}

async function run(sql, ...params) {
  const [result] = await query(sql, params);
  return { lastInsertRowid: result.insertId, changes: result.affectedRows };
}

// Connexion réservée à une seule tâche, fermée ensuite : ses réglages ne débordent pas sur les autres requêtes
async function withConnection(task) {
  const conn = await getPool().getConnection();
  try {
    return await task(conn);
  } finally {
    conn.destroy();
  }
}

// Tout ou rien : si `task` échoue ou si la connexion se coupe, la base reste comme avant
function transaction(task) {
  return withConnection(async (conn) => {
    const tx = {
      get: async (sql, ...params) => (await conn.query(sql, params))[0][0],
      all: async (sql, ...params) => (await conn.query(sql, params))[0],
      run: async (sql, ...params) => {
        const [result] = await conn.query(sql, params);
        return { lastInsertRowid: result.insertId, changes: result.affectedRows };
      }
    };
    try {
      await conn.beginTransaction();
      const result = await task(tx);
      await conn.commit();
      return result;
    } catch (e) {
      delete e.sql; // comme dans query()
      throw e; // withConnection ferme la connexion : MySQL annule tout
    }
  });
}

function sanitizeText(value, { maxLength = 255, allowEmpty = true } = {}) {
  if (value === null || value === undefined) return allowEmpty ? null : null;
  const str = String(value).trim();
  if (!str) return allowEmpty ? null : null;
  const cleaned = str.replace(/\s+/g, ' ');
  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

function parsePositiveInt(value, min = 1, max = 1000000) {
  const num = Number(value);
  if (!Number.isFinite(num)) return null;
  if (!Number.isInteger(num)) return null;
  if (num < min || num > max) return null;
  return num;
}

function normalizeDate(value) {
  if (!value) return null;
  const str = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const date = new Date(`${str}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return str;
}

function escapeLikeTerm(value) {
  return String(value || '').replace(/[\\%_]/g, '\\$&');
}

const TABLES = [
  `CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    name VARCHAR(255) NOT NULL,
    first_name VARCHAR(255) NULL,
    birth_date VARCHAR(20) NULL,
    sex VARCHAR(20) NULL,
    age INT NULL,
    height INT NULL,
    goal VARCHAR(50) NULL,
    photo_data MEDIUMBLOB NULL,
    photo_mime VARCHAR(50) NULL,
    theme VARCHAR(20) NULL,
    token_version INT NOT NULL DEFAULT 0,
    activity VARCHAR(10) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    date VARCHAR(20) NOT NULL,
    notes TEXT NULL,
    is_template TINYINT(1) DEFAULT 0,
    duration_min INT NULL,
    volume DOUBLE DEFAULT 0,
    total_sets INT DEFAULT 0,
    total_reps INT DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS exercises (
    id INT AUTO_INCREMENT PRIMARY KEY,
    session_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    muscle_group VARCHAR(100) NULL,
    nb_sets INT DEFAULT 3,
    rest_seconds INT DEFAULT 90,
    sort_order INT DEFAULT 0,
    done TINYINT(1) DEFAULT 0,
    cardio_seconds INT NULL,
    done_seconds INT NOT NULL DEFAULT 0,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    exercise_id INT NOT NULL,
    set_number INT NOT NULL,
    weight DOUBLE DEFAULT 0,
    reps INT DEFAULT 0,
    rpe VARCHAR(10) NULL,
    target_reps VARCHAR(20) NULL,
    target_weight DOUBLE DEFAULT 0,
    done TINYINT(1) DEFAULT 0,
    FOREIGN KEY (exercise_id) REFERENCES exercises(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS food_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    food_name VARCHAR(255) NOT NULL,
    quantity DOUBLE DEFAULT 100,
    unit VARCHAR(10) DEFAULT 'g',
    meal_type VARCHAR(20) NULL,
    source VARCHAR(20) NULL,
    source_ref VARCHAR(255) NULL,
    image_url VARCHAR(500) NULL,
    calories DOUBLE DEFAULT 0,
    proteins DOUBLE DEFAULT 0,
    carbs DOUBLE DEFAULT 0,
    fats DOUBLE DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS goals (
    user_id INT PRIMARY KEY,
    calories DOUBLE DEFAULT 0,
    proteins DOUBLE DEFAULT 0,
    carbs DOUBLE DEFAULT 0,
    fats DOUBLE DEFAULT 0,
    water_goal INT DEFAULT 2500,
    weight_kg DOUBLE NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS weight_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    weight DOUBLE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS body_measurements (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    waist DOUBLE NULL,
    chest DOUBLE NULL,
    arms DOUBLE NULL,
    forearms DOUBLE NULL,
    thighs DOUBLE NULL,
    calves DOUBLE NULL,
    hips DOUBLE NULL,
    shoulders DOUBLE NULL,
    neck DOUBLE NULL,
    notes TEXT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS exercise_library (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL DEFAULT 0,
    name VARCHAR(255) NOT NULL,
    muscle_group VARCHAR(100) NULL,
    category VARCHAR(100) NULL,
    description TEXT NULL,
    rest_seconds INT DEFAULT 90,
    UNIQUE KEY uq_lib (user_id, name),
    INDEX idx_lib_muscle (muscle_group)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS water_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    amount_ml INT NOT NULL DEFAULT 250,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS active_sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    session_id INT NOT NULL,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS notification_settings (
    user_id INT PRIMARY KEY,
    workout_enabled TINYINT(1) DEFAULT 0,
    workout_time VARCHAR(10) NULL,
    meal_enabled TINYINT(1) DEFAULT 0,
    meal_time VARCHAR(10) NULL,
    weigh_enabled TINYINT(1) DEFAULT 0,
    weigh_time VARCHAR(10) NULL,
    hydration_enabled TINYINT(1) DEFAULT 0,
    hydration_interval INT DEFAULT 60,
    workout_days VARCHAR(20) NULL,
    weigh_day TINYINT NULL,
    timezone VARCHAR(64) NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS photos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    photo_path VARCHAR(500) NULL,
    photo_data MEDIUMBLOB NULL,
    photo_mime VARCHAR(50) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS sync_queue (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    action VARCHAR(255) NOT NULL,
    payload TEXT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS aliments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    code VARCHAR(20) NOT NULL,
    product_name VARCHAR(255) NULL,
    generic_name VARCHAR(255) NULL,
    brands VARCHAR(255) NULL,
    quantity VARCHAR(100) NULL,
    categories VARCHAR(500) NULL,
    countries_en VARCHAR(255) NULL,
    ingredients_text MEDIUMTEXT NULL,
    allergens VARCHAR(500) NULL,
    nutriscore_grade VARCHAR(10) NULL,
    nova_group INT NULL,
    image_url VARCHAR(500) NULL,
    image_small_url VARCHAR(500) NULL,
    energy_kj_100g DOUBLE NULL,
    energy_kcal_100g DOUBLE NULL,
    fat_100g DOUBLE NULL,
    saturated_fat_100g DOUBLE NULL,
    carbohydrates_100g DOUBLE NULL,
    sugars_100g DOUBLE NULL,
    fiber_100g DOUBLE NULL,
    proteins_100g DOUBLE NULL,
    salt_100g DOUBLE NULL,
    sodium_100g DOUBLE NULL,
    unique_scans_n INT NULL,
    INDEX idx_code (code),
    INDEX idx_product_name (product_name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS generic_foods (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    category VARCHAR(100) NULL,
    source_name VARCHAR(50) NOT NULL DEFAULT 'USDA',
    source_url VARCHAR(500) NULL,
    calories_per_100g DOUBLE DEFAULT 0,
    protein_g_100g DOUBLE DEFAULT 0,
    carbs_g_100g DOUBLE DEFAULT 0,
    fat_g_100g DOUBLE DEFAULT 0,
    fiber_g_100g DOUBLE DEFAULT 0,
    sugar_g_100g DOUBLE DEFAULT 0,
    salt_g_100g DOUBLE DEFAULT 0,
    sodium_g_100g DOUBLE DEFAULT 0,
    quantity VARCHAR(100) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_generic_name (name),
    INDEX idx_generic_name (name)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS recipes (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    description TEXT NULL,
    serving_size_g DOUBLE DEFAULT 0,
    calories DOUBLE DEFAULT 0,
    proteins DOUBLE DEFAULT 0,
    carbs DOUBLE DEFAULT 0,
    fats DOUBLE DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id INT AUTO_INCREMENT PRIMARY KEY,
    recipe_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    grams DOUBLE DEFAULT 0,
    calories_per_100g DOUBLE DEFAULT 0,
    protein_g_100g DOUBLE DEFAULT 0,
    carbs_g_100g DOUBLE DEFAULT 0,
    fat_g_100g DOUBLE DEFAULT 0,
    FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Repas favoris : copie des aliments au moment où le repas est gardé
  `CREATE TABLE IF NOT EXISTS meals (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS meal_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    meal_id INT NOT NULL,
    food_name VARCHAR(255) NOT NULL,
    quantity DOUBLE DEFAULT 100,
    unit VARCHAR(10) DEFAULT 'g',
    source VARCHAR(20) NULL,
    source_ref VARCHAR(255) NULL,
    image_url VARCHAR(500) NULL,
    calories DOUBLE DEFAULT 0,
    proteins DOUBLE DEFAULT 0,
    carbs DOUBLE DEFAULT 0,
    fats DOUBLE DEFAULT 0,
    FOREIGN KEY (meal_id) REFERENCES meals(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Réglages du serveur créés au premier usage (clés des notifications)
  `CREATE TABLE IF NOT EXISTS app_settings (
    name VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Un appareil abonné aux rappels par ligne
  `CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    endpoint_hash CHAR(64) NOT NULL UNIQUE,
    endpoint TEXT NOT NULL,
    p256dh VARCHAR(200) NOT NULL,
    auth VARCHAR(200) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS reminders_sent (
    user_id INT NOT NULL,
    kind VARCHAR(20) NOT NULL,
    slot VARCHAR(20) NOT NULL,
    sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, kind, slot),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS password_resets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Clé de discussion d'un compte ; la dernière ligne est la clé actuelle. La clé privée n'arrive ici
  // que chiffrée, une fois par le mot de passe et une fois par le code de secours.
  // stale : le mot de passe a changé sans que la copie chiffrée suive.
  `CREATE TABLE IF NOT EXISTS user_keys (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    public_key VARCHAR(100) NOT NULL,
    salt VARCHAR(40) NULL,
    wrapped VARCHAR(600) NULL,
    recovery_salt VARCHAR(40) NULL,
    recovery_wrapped VARCHAR(600) NULL,
    stale TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS coach_invites (
    id INT AUTO_INCREMENT PRIMARY KEY,
    coach_id INT NOT NULL,
    code_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (coach_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Un seul coach par athlète. Tout ce qui dépend du lien disparaît avec lui.
  `CREATE TABLE IF NOT EXISTS coach_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    coach_id INT NOT NULL,
    athlete_id INT NOT NULL UNIQUE,
    coach_read_id INT NOT NULL DEFAULT 0,
    athlete_read_id INT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (coach_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (athlete_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // iv, body et attachment sont illisibles pour le serveur
  `CREATE TABLE IF NOT EXISTS coach_messages (
    id INT AUTO_INCREMENT PRIMARY KEY,
    link_id INT NOT NULL,
    sender_id INT NOT NULL,
    sender_key_id INT NOT NULL,
    recipient_key_id INT NOT NULL,
    iv VARCHAR(24) NOT NULL,
    body MEDIUMBLOB NULL,
    attachment MEDIUMBLOB NULL,
    size INT NOT NULL,
    withdrawn TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (link_id) REFERENCES coach_links(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  // Objectifs du coach acceptés par l'athlète ; ceux du compte restent dans goals
  `CREATE TABLE IF NOT EXISTS coach_goals (
    link_id INT PRIMARY KEY,
    calories DOUBLE NOT NULL,
    proteins DOUBLE NOT NULL,
    carbs DOUBLE NOT NULL,
    fats DOUBLE NOT NULL,
    rest_calories DOUBLE NULL,
    rest_proteins DOUBLE NULL,
    rest_carbs DOUBLE NULL,
    rest_fats DOUBLE NULL,
    message_id INT NOT NULL,
    FOREIGN KEY (link_id) REFERENCES coach_links(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS coach_days (
    link_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    type VARCHAR(10) NOT NULL,
    PRIMARY KEY (link_id, date),
    FOREIGN KEY (link_id) REFERENCES coach_links(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
];

// Migration : ajoute photo_data / photo_mime sur les anciennes bases
async function migratePhotosColumn() {
  try {
    const rows = await getPool().query('SHOW COLUMNS FROM photos LIKE \'photo_data\'');
    if (rows[0].length === 0) {
      await getPool().query('ALTER TABLE photos ADD COLUMN photo_data MEDIUMBLOB NULL');
      await getPool().query('ALTER TABLE photos ADD COLUMN photo_mime VARCHAR(50) NULL');
      console.log('✅ Migration photos : colonnes photo_data ajoutées');
    }
  } catch (e) {
    if (e.fatal) throw e; // MySQL injoignable : init() doit échouer pour être relancé
    console.warn('⚠️  Migration photos ignorée :', e.message);
  }
}

// Migration : ajoute les colonnes de la refonte "séances permanentes"
async function migrateSessionsColumns() {
  const migrations = [
    'ALTER TABLE exercises ADD COLUMN muscle_group VARCHAR(100) NULL AFTER name',
    'ALTER TABLE exercises ADD COLUMN done TINYINT(1) DEFAULT 0 AFTER sort_order',
    'ALTER TABLE sets ADD COLUMN target_reps VARCHAR(20) NULL AFTER reps',
    'ALTER TABLE sets ADD COLUMN target_weight DOUBLE DEFAULT 0 AFTER target_reps'
  ];
  for (const sql of migrations) {
    try {
      await getPool().query(sql);
      console.log('✅ Migration séances : colonne ajoutée');
    } catch (e) {
      if (e.fatal) throw e;
      // Colonne déjà présente : on ignore
    }
  }
}

// ---- Migration v3 : colonnes de la refonte complète ----
async function hasColumn(table, column) {
  const [rows] = await getPool().query('SHOW COLUMNS FROM `' + table + '` LIKE ?', [column]);
  return rows.length > 0;
}

async function addColumnIfMissing(table, definition) {
  const col = /^\w+/.exec(definition);
  if (!col) return;
  try {
    if (!(await hasColumn(table, col[0]))) {
      await getPool().query(`ALTER TABLE \`${table}\` ADD COLUMN ${definition}`);
      console.log(`✅ Migration v3 : ${table}.${col[0]} ajouté`);
    }
  } catch (e) {
    if (e.fatal) throw e;
    // Table inexistante, etc.
  }
}

async function migrateV3() {
  const cols = [
    ['users', "first_name VARCHAR(255) NULL AFTER name"],
    ['users', "birth_date VARCHAR(20) NULL AFTER first_name"],
    ['users', "sex VARCHAR(20) NULL AFTER birth_date"],
    ['users', "photo_data MEDIUMBLOB NULL AFTER goal"],
    ['users', "photo_mime VARCHAR(50) NULL AFTER photo_data"],
    ['users', "theme VARCHAR(20) NULL AFTER photo_mime"],
    ['users', "token_version INT NOT NULL DEFAULT 0 AFTER theme"],
    ['users', "activity VARCHAR(10) NULL AFTER token_version"],
    ['sessions', "duration_min INT NULL AFTER is_template"],
    ['sessions', "volume DOUBLE DEFAULT 0 AFTER duration_min"],
    ['sessions', "total_sets INT DEFAULT 0 AFTER volume"],
    ['sessions', "total_reps INT DEFAULT 0 AFTER total_sets"],
    ['sets', "rpe VARCHAR(10) NULL AFTER reps"],
    ['food_entries', "meal_type VARCHAR(20) NULL AFTER unit"],
    ['food_entries', "source VARCHAR(20) NULL AFTER meal_type"],
    ['food_entries', "source_ref VARCHAR(255) NULL AFTER source"],
    ['food_entries', "image_url VARCHAR(500) NULL AFTER source_ref"],
    ['goals', "water_goal INT DEFAULT 2500 AFTER fats"],
    ['goals', "weight_kg DOUBLE NULL AFTER water_goal"],
    ['notification_settings', "workout_days VARCHAR(20) NULL"],
    ['notification_settings', "weigh_day TINYINT NULL"],
    ['notification_settings', "timezone VARCHAR(64) NULL"],
    ['body_measurements', "forearms DOUBLE NULL AFTER arms"],
    ['body_measurements', "calves DOUBLE NULL AFTER thighs"],
    ['body_measurements', "neck DOUBLE NULL AFTER shoulders"],
    ['sessions', "coach_link_id INT NULL"],
    ['sessions', "coach_ref VARCHAR(40) NULL"],
    ['sessions', "coach_version INT NULL"],
    // Cardio : durée prévue (vide pour un exercice en séries) et durée faite
    ['exercises', "cardio_seconds INT NULL"],
    ['exercises', "done_seconds INT NOT NULL DEFAULT 0"]
  ];
  for (const [table, def] of cols) {
    await addColumnIfMissing(table, def);
  }
}

// Une séance du coach redevient une séance ordinaire quand le lien est coupé.
// Sans cette règle dans la base, elle resterait bloquée : une erreur arrête donc init(), qui sera relancé.
async function linkCoachSessions() {
  const rows = await all(
    `SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'coach_link_id' AND REFERENCED_TABLE_NAME = 'coach_links'`
  );
  if (rows.length) return;
  await run('ALTER TABLE sessions ADD CONSTRAINT fk_sessions_coach_link FOREIGN KEY (coach_link_id) REFERENCES coach_links(id) ON DELETE SET NULL');
}

// ---- Seed : librairie d'exercices par défaut (globale, user_id=0) ----
const DEFAULT_EXERCISES = [
  ['Squat', 'Quadriceps', 'Composé', 'Squat complet avec barre', 120],
  ['Soulevé de terre', 'Dos', 'Composé', 'Soulevé de terre classique', 150],
  ['Développé couché', 'Pectoraux', 'Composé', 'Développé couché à la barre', 120],
  ['Développé militaire', 'Épaules', 'Composé', 'Développé épaules à la barre', 120],
  ['Rowing barre', 'Dos', 'Composé', 'Rowing buste penché à la barre', 120],
  ['Tractions', 'Dos', 'Poids du corps', 'Tractions pronation ou supination', 90],
  ['Dips', 'Pectoraux', 'Poids du corps', 'Dips aux barres parallèles', 90],
  ['Pompes', 'Pectoraux', 'Poids du corps', 'Pompes classiques', 60],
  ['Fentes', 'Quadriceps', 'Composé', 'Fentes marchées avec haltères', 90],
  ['Presse à cuisses', 'Quadriceps', 'Machine', 'Presse à cuisses inclinée', 120],
  ['Leg curl', 'Ischio-jambiers', 'Machine', 'Leg curl allongé', 90],
  ['Leg extension', 'Quadriceps', 'Machine', 'Leg extension assis', 90],
  ['Élévations latérales', 'Épaules', 'Isolation', 'Élévations latérales haltères', 60],
  ['Curl biceps', 'Biceps', 'Isolation', 'Curl biceps à la barre ou haltères', 60],
  ['Extension triceps', 'Triceps', 'Isolation', 'Extension triceps à la poulie', 60],
  ['Curl marteau', 'Biceps', 'Isolation', 'Curl marteau haltères', 60],
  ['Gainage', 'Abdominaux', 'Gainage', 'Planche ventrale', 45],
  ['Crunch', 'Abdominaux', 'Isolation', 'Crunch au sol', 45],
  ['Mollets debout', 'Mollets', 'Machine', 'Extension mollets debout', 60],
  ['Développé haltères', 'Pectoraux', 'Isolation', 'Développé couché haltères', 90]
];

async function seedExerciseLibrary() {
  try {
    const [rows] = await getPool().query('SELECT COUNT(*) AS c FROM exercise_library');
    if (Number(rows[0].c) > 0) return;
    for (const ex of DEFAULT_EXERCISES) {
      await getPool().query(
        'INSERT INTO exercise_library (user_id, name, muscle_group, category, description, rest_seconds) VALUES (0,?,?,?,?,?)',
        ex
      );
    }
    console.log('✅ Seed librairie : exercices par défaut ajoutés');
  } catch (e) {
    if (e.fatal) throw e; // MySQL injoignable : init() doit échouer pour être relancé
    console.warn('⚠️  Seed librairie ignoré :', e.message);
  }
}

async function seedSystemUser() {
  try {
    const [rows] = await getPool().query('SELECT COUNT(*) AS c FROM users WHERE email = ?', ['system@agoge.local']);
    if (Number(rows[0].c) > 0) return;

    await getPool().query(
      'INSERT INTO users (email, password_hash, name, first_name) VALUES (?, ?, ?, ?)',
      ['system@agoge.local', 'system', 'Système', 'Système']
    );
    console.log('✅ Seed users : compte système ajouté');
  } catch (e) {
    if (e.fatal) throw e; // MySQL injoignable : init() doit échouer pour être relancé
    console.warn('⚠️  Seed users ignoré :', e.message);
  }
}

// Anciennes entrées de référence remplacées (valeurs fausses ou doublons renommés)
const OBSOLETE_GENERIC_FOODS = [
  'Saumon frais', 'Escalope de dinde', 'Riz basmati cru',
  'Monster Ultra', 'Kinder Bueno', 'Pizza Sodebo',
  'Yaourt grec nature', 'Bacon grillé', 'Jambon cuit', 'Chocolat noir 60-69%'
];

const GENERIC_FOOD_COLUMNS = [
  'name', 'category', 'source_name', 'source_url',
  'calories_per_100g', 'protein_g_100g', 'carbs_g_100g', 'fat_g_100g',
  'fiber_g_100g', 'sugar_g_100g', 'salt_g_100g', 'sodium_g_100g', 'quantity'
];

async function seedGenericFoods() {
  try {
    const rows = loadReferenceFoods().map((food) => GENERIC_FOOD_COLUMNS.map((column) => food[column] ?? null));
    const updates = GENERIC_FOOD_COLUMNS.slice(1).map((column) => `${column} = VALUES(${column})`).join(', ');
    await getPool().query(
      `INSERT INTO generic_foods (${GENERIC_FOOD_COLUMNS.join(', ')}) VALUES ? ON DUPLICATE KEY UPDATE ${updates}`,
      [rows]
    );
    await getPool().query('DELETE FROM generic_foods WHERE name IN (?)', [OBSOLETE_GENERIC_FOODS]);
    console.log(`✅ Seed nutrition : ${rows.length} aliments de référence`);
  } catch (e) {
    if (e.fatal) throw e; // MySQL injoignable : init() doit échouer pour être relancé
    console.warn('⚠️  Seed nutrition ignoré :', e.message);
  }
}

// Les totaux des recettes fournies sont calculés depuis leurs ingrédients,
// eux-mêmes reliés à la table de référence : ils ne peuvent plus diverger.
async function seedRecipes() {
  try {
    const seedData = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'recipes_seed.json'), 'utf8'));
    const systemUser = await get('SELECT id FROM users WHERE email = ? LIMIT 1', 'system@agoge.local');
    if (!systemUser) return;

    for (const recipe of seedData) {
      const { resolved, unknown } = resolveRecipeIngredients(recipe.ingredients, loadReferenceFoods());
      if (unknown.length) {
        console.warn(`⚠️  Recette « ${recipe.name} » ignorée, ingrédients inconnus : ${unknown.join(', ')}`);
        continue;
      }
      const totals = calculateRecipeTotals({ name: recipe.name, ingredients: resolved });
      const values = [recipe.description || '', totals.serving_size_g, totals.calories, totals.proteins, totals.carbs, totals.fats];
      const existing = await get('SELECT id FROM recipes WHERE user_id = ? AND name = ?', systemUser.id, recipe.name);
      let recipeId;
      if (existing) {
        recipeId = existing.id;
        await run(
          'UPDATE recipes SET description = ?, serving_size_g = ?, calories = ?, proteins = ?, carbs = ?, fats = ? WHERE id = ?',
          ...values, recipeId
        );
        await run('DELETE FROM recipe_ingredients WHERE recipe_id = ?', recipeId);
      } else {
        const info = await run(
          'INSERT INTO recipes (description, serving_size_g, calories, proteins, carbs, fats, user_id, name) VALUES (?,?,?,?,?,?,?,?)',
          ...values, systemUser.id, recipe.name
        );
        recipeId = info.lastInsertRowid;
      }
      await insertRecipeIngredients(recipeId, resolved);
    }
    console.log('✅ Seed nutrition : recettes calculées depuis leurs ingrédients');
  } catch (e) {
    if (e.fatal) throw e; // MySQL injoignable : init() doit échouer pour être relancé
    console.warn('⚠️  Seed recettes ignoré :', e.message);
  }
}

async function insertRecipeIngredients(recipeId, ingredients) {
  await getPool().query(
    'INSERT INTO recipe_ingredients (recipe_id, name, grams, calories_per_100g, protein_g_100g, carbs_g_100g, fat_g_100g) VALUES ?',
    [ingredients.map((i) => [recipeId, i.name, i.grams, i.calories_per_100g, i.protein_g_100g, i.carbs_g_100g, i.fat_g_100g])]
  );
}

async function close() {
  if (pool) await pool.end();
  pool = null;
}

// Initialise la base + les tables
// Peut être relancé sans risque : chaque étape vérifie ce qui existe déjà.
async function init() {
  await ensureDatabase();
  for (const sql of TABLES) {
    await getPool().query(sql);
  }
  await migratePhotosColumn();
  await migrateSessionsColumns();
  await migrateV3();
  await linkCoachSessions();
  await seedExerciseLibrary();
  await seedSystemUser();
  await seedGenericFoods();
  await seedRecipes();
}

module.exports = {
  get,
  all,
  run,
  withConnection,
  transaction,
  pool: getPool,
  init,
  close,
  insertRecipeIngredients,
  sanitizeText,
  parsePositiveInt,
  normalizeDate,
  escapeLikeTerm
};

