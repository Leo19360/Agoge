<?php
/* ============================================
   AGOGE - Tables et données de départ
   Mêmes tables que server/db.js, plus deux tables propres à PHP (rate_limits et app_cache).
   ============================================ */
declare(strict_types=1);

const TABLES = [
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS users (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS sessions (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS exercises (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS sets (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS food_entries (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS goals (
    user_id INT PRIMARY KEY,
    calories DOUBLE DEFAULT 0,
    proteins DOUBLE DEFAULT 0,
    carbs DOUBLE DEFAULT 0,
    fats DOUBLE DEFAULT 0,
    water_goal INT DEFAULT 2500,
    weight_kg DOUBLE NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS weight_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    weight DOUBLE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS body_measurements (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS exercise_library (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL DEFAULT 0,
    name VARCHAR(255) NOT NULL,
    muscle_group VARCHAR(100) NULL,
    category VARCHAR(100) NULL,
    description TEXT NULL,
    rest_seconds INT DEFAULT 90,
    UNIQUE KEY uq_lib (user_id, name),
    INDEX idx_lib_muscle (muscle_group)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS water_entries (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    amount_ml INT NOT NULL DEFAULT 250,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS active_sessions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL UNIQUE,
    session_id INT NOT NULL,
    started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS notification_settings (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS photos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    photo_path VARCHAR(500) NULL,
    photo_data MEDIUMBLOB NULL,
    photo_mime VARCHAR(50) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS sync_queue (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    action VARCHAR(255) NOT NULL,
    payload TEXT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS aliments (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS generic_foods (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS recipes (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS recipe_ingredients (
    id INT AUTO_INCREMENT PRIMARY KEY,
    recipe_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    grams DOUBLE DEFAULT 0,
    calories_per_100g DOUBLE DEFAULT 0,
    protein_g_100g DOUBLE DEFAULT 0,
    carbs_g_100g DOUBLE DEFAULT 0,
    fat_g_100g DOUBLE DEFAULT 0,
    FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Repas favoris : copie des aliments au moment où le repas est gardé
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS meals (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    name VARCHAR(255) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS meal_items (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Réglages du serveur créés au premier usage (clés des notifications)
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS app_settings (
    name VARCHAR(50) PRIMARY KEY,
    value TEXT NOT NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Un appareil abonné aux rappels par ligne
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    endpoint_hash CHAR(64) NOT NULL UNIQUE,
    endpoint TEXT NOT NULL,
    p256dh VARCHAR(200) NOT NULL,
    auth VARCHAR(200) NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS reminders_sent (
    user_id INT NOT NULL,
    kind VARCHAR(20) NOT NULL,
    slot VARCHAR(20) NOT NULL,
    sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, kind, slot),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS password_resets (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Clé de discussion d'un compte ; la dernière ligne est la clé actuelle. La clé privée n'arrive ici
  // que chiffrée, une fois par le mot de passe et une fois par le code de secours.
  // stale : le mot de passe a changé sans que la copie chiffrée suive.
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS user_keys (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS coach_invites (
    id INT AUTO_INCREMENT PRIMARY KEY,
    coach_id INT NOT NULL,
    code_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    FOREIGN KEY (coach_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Un seul coach par athlète. Tout ce qui dépend du lien disparaît avec lui.
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS coach_links (
    id INT AUTO_INCREMENT PRIMARY KEY,
    coach_id INT NOT NULL,
    athlete_id INT NOT NULL UNIQUE,
    coach_read_id INT NOT NULL DEFAULT 0,
    athlete_read_id INT NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (coach_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (athlete_id) REFERENCES users(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // iv, body et attachment sont illisibles pour le serveur
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS coach_messages (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Objectifs du coach acceptés par l'athlète ; ceux du compte restent dans goals
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS coach_goals (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  <<<'SQL'
  CREATE TABLE IF NOT EXISTS coach_days (
    link_id INT NOT NULL,
    date VARCHAR(20) NOT NULL,
    type VARCHAR(10) NOT NULL,
    PRIMARY KEY (link_id, date),
    FOREIGN KEY (link_id) REFERENCES coach_links(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Compteurs des limites de fréquence, sans adresse ni e-mail en clair
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS rate_limits (
    name CHAR(64) PRIMARY KEY,
    hits INT NOT NULL,
    expires_at INT NOT NULL,
    INDEX idx_rate_expires (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL,

  // Réponses d'Open Food Facts et présence dans une discussion : tout peut être vidé sans perte
  <<<'SQL'
  CREATE TABLE IF NOT EXISTS app_cache (
    name CHAR(64) PRIMARY KEY,
    value MEDIUMTEXT NOT NULL,
    expires_at INT NOT NULL,
    INDEX idx_cache_expires (expires_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  SQL
];

// Colonnes arrivées après la première version : [table, colonne]
const LATER_COLUMNS = [
  ['photos', 'photo_data MEDIUMBLOB NULL'],
  ['photos', 'photo_mime VARCHAR(50) NULL'],
  ['exercises', 'muscle_group VARCHAR(100) NULL AFTER name'],
  ['exercises', 'done TINYINT(1) DEFAULT 0 AFTER sort_order'],
  ['sets', 'target_reps VARCHAR(20) NULL AFTER reps'],
  ['sets', 'target_weight DOUBLE DEFAULT 0 AFTER target_reps'],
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
  ['exercises', "done_seconds INT NOT NULL DEFAULT 0"],
];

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
  ['Développé haltères', 'Pectoraux', 'Isolation', 'Développé couché haltères', 90],
];

// Anciennes entrées de référence remplacées (valeurs fausses ou doublons renommés)
const OBSOLETE_GENERIC_FOODS = [
  'Saumon frais', 'Escalope de dinde', 'Riz basmati cru',
  'Monster Ultra', 'Kinder Bueno', 'Pizza Sodebo',
  'Yaourt grec nature', 'Bacon grillé', 'Jambon cuit', 'Chocolat noir 60-69%',
];

const GENERIC_FOOD_COLUMNS = [
  'name', 'category', 'source_name', 'source_url',
  'calories_per_100g', 'protein_g_100g', 'carbs_g_100g', 'fat_g_100g',
  'fiber_g_100g', 'sugar_g_100g', 'salt_g_100g', 'sodium_g_100g', 'quantity',
];

final class Schema
{
    // À changer quand les tables ou les données de départ changent : la mise à jour se fait alors toute seule
    private const VERSION = 1;

    // Une fois par version, à la première demande. Un fichier vide retient que c'est fait.
    public static function prepare(): void
    {
        $mark = env('STATE_DIR', __DIR__ . '/etat') . '/base-' . substr(hash('sha256', self::VERSION . env('DB_HOST') . env('DB_NAME')), 0, 16);
        if (is_file($mark)) return;
        $lock = 'agoge ' . env('DB_NAME') . ' init';
        DB::get('SELECT GET_LOCK(?, 60)', $lock);
        if (!is_file($mark)) {
            self::init();
            if (!is_dir(dirname($mark))) mkdir(dirname($mark), 0700, true);
            touch($mark);
        }
        DB::get('SELECT RELEASE_LOCK(?)', $lock);
    }

    // Peut être relancé sans risque : chaque étape vérifie ce qui existe déjà
    public static function init(): void
    {
        foreach (TABLES as $sql) DB::run($sql);
        foreach (LATER_COLUMNS as [$table, $definition]) {
            if (!DB::all("SHOW COLUMNS FROM `$table` LIKE ?", explode(' ', $definition)[0])) DB::run("ALTER TABLE `$table` ADD COLUMN $definition");
        }
        self::linkCoachSessions();
        self::seed();
    }

    // Une séance du coach redevient une séance ordinaire quand le lien est coupé
    private static function linkCoachSessions(): void
    {
        if (DB::get(
            "SELECT 1 FROM information_schema.KEY_COLUMN_USAGE
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'coach_link_id' AND REFERENCED_TABLE_NAME = 'coach_links'"
        )) return;
        DB::run('ALTER TABLE sessions ADD CONSTRAINT fk_sessions_coach_link FOREIGN KEY (coach_link_id) REFERENCES coach_links(id) ON DELETE SET NULL');
    }

    private static function seed(): void
    {
        if (!DB::get('SELECT id FROM exercise_library LIMIT 1')) {
            DB::run('INSERT INTO exercise_library (user_id, name, muscle_group, category, description, rest_seconds) VALUES ?',
                new Rows(array_map(fn($exercise) => [0, ...$exercise], DEFAULT_EXERCISES)));
        }
        if (!DB::get('SELECT id FROM users WHERE email = ?', 'system@agoge.local')) {
            DB::run('INSERT INTO users (email, password_hash, name, first_name) VALUES (?,?,?,?)', 'system@agoge.local', 'system', 'Système', 'Système');
        }

        $updates = implode(', ', array_map(fn($column) => "$column = VALUES($column)", array_slice(GENERIC_FOOD_COLUMNS, 1)));
        DB::run('INSERT INTO generic_foods (' . implode(', ', GENERIC_FOOD_COLUMNS) . ") VALUES ? ON DUPLICATE KEY UPDATE $updates",
            new Rows(array_map(fn($food) => array_map(fn($column) => $food[$column] ?? null, GENERIC_FOOD_COLUMNS), reference_foods())));
        DB::run('DELETE FROM generic_foods WHERE name IN (?)', new Values(OBSOLETE_GENERIC_FOODS));

        // Les totaux des recettes fournies sont calculés depuis leurs ingrédients : ils ne peuvent pas diverger
        $system = DB::get('SELECT id FROM users WHERE email = ?', 'system@agoge.local')['id'];
        foreach (data_file('recipes_seed.json') as $recipe) {
            [$ingredients, $unknown] = resolve_ingredients($recipe['ingredients'], reference_foods());
            if ($unknown) {
                error_log("Agoge, recette « {$recipe['name']} » ignorée, ingrédients inconnus : " . implode(', ', $unknown));
                continue;
            }
            $totals = recipe_totals($recipe['name'], $ingredients);
            $values = [$recipe['description'] ?? '', $totals['serving_size_g'], $totals['calories'], $totals['proteins'], $totals['carbs'], $totals['fats']];
            $id = DB::get('SELECT id FROM recipes WHERE user_id = ? AND name = ?', $system, $recipe['name'])['id'] ?? null;
            if ($id) {
                DB::run('UPDATE recipes SET description = ?, serving_size_g = ?, calories = ?, proteins = ?, carbs = ?, fats = ? WHERE id = ?', ...[...$values, $id]);
                DB::run('DELETE FROM recipe_ingredients WHERE recipe_id = ?', $id);
            } else {
                $id = DB::insert('INSERT INTO recipes (description, serving_size_g, calories, proteins, carbs, fats, user_id, name) VALUES (?,?,?,?,?,?,?,?)', ...[...$values, $system, $recipe['name']]);
            }
            insert_ingredients($id, $ingredients);
        }
    }
}
