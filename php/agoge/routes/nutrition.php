<?php
/* Journal alimentaire, eau, recherche d'aliments, recettes, moyennes */
declare(strict_types=1);

const DEFAULT_WATER = 2500;

function totals_for(int $userId, string $date): array
{
    $rows = DB::all('SELECT calories, proteins, carbs, fats FROM food_entries WHERE user_id = ? AND date = ?', $userId, $date);
    $totals = [];
    foreach (MACROS as $key) $totals[$key] = array_sum(array_column($rows, $key));
    return $totals + ['count' => count($rows)];
}

function meal_type(mixed $value): ?string
{
    $type = is_string($value) ? strtr(strtolower($value), '-', '_') : '';
    return in_array($type, MEAL_TYPES, true) ? $type : null;
}

function journal_response(int $userId, int $entryId): array
{
    $entry = DB::get('SELECT * FROM food_entries WHERE id = ?', $entryId);
    return ['entry' => $entry, 'totals' => totals_for($userId, $entry['date']), 'goal' => goals_for($userId, $entry['date'])];
}

function insert_entry(int $userId, array $entry): Response
{
    $id = DB::insert('INSERT INTO food_entries (user_id, ' . implode(', ', array_keys($entry)) . ') VALUES (?' . str_repeat(',?', count($entry)) . ')', $userId, ...array_values($entry));
    return created(journal_response($userId, $id));
}

function own_entry(string $table, Request $req): array
{
    return DB::get("SELECT * FROM $table WHERE id = ? AND user_id = ?", $req->params->id, $req->userId) ?? throw new Refusal(404, 'Entrée introuvable');
}

function macro_rules(): array
{
    return array_map(fn($key) => body($key)->optional()->isFloat(min: 0, max: 100000), MACROS);
}

Routes::add('GET', '/nutrition/entries', function (Request $req) {
    $date = date_or_today(field($req->query, 'date'));
    return [
        'date' => $date,
        'entries' => DB::all('SELECT * FROM food_entries WHERE user_id = ? AND date = ? ORDER BY id DESC', $req->userId, $date),
        'totals' => totals_for($req->userId, $date),
        'goal' => goals_for($req->userId, $date),
        'current_weight' => last_weight($req->userId),
    ];
}, rules: [query('date')->optional()->isISO8601()]);

Routes::add('POST', '/nutrition/entries', function (Request $req) {
    $b = $req->body;
    return insert_entry($req->userId, [
        'date' => date_or_today(field($b, 'date')),
        'food_name' => clean_text($b->food_name),
        'quantity' => safe_number(field($b, 'quantity', 100)),
        'unit' => field($b, 'unit', 'g'),
        'meal_type' => meal_type(field($b, 'meal_type')),
        'source' => either(field($b, 'source'), 'manual'),
        'source_ref' => either(field($b, 'source_ref'), null),
        'image_url' => https_image(field($b, 'image')) ?: null,
        ...array_combine(MACROS, array_map(fn($key) => safe_number(field($b, $key, 0)), MACROS)),
    ]);
}, rules: [
    body('food_name')->isString()->trim()->notEmpty()->isLength(max: 255),
    body('quantity')->optional()->isFloat(max: 10000, gt: 0),
    body('unit')->optional()->isIn(['g', 'ml']),
    body('meal_type')->optional('null')->isString(),
    body('source')->optional('null')->isIn(['generic', 'local', 'off', 'recipe', 'manual']),
    body('source_ref')->optional('null')->isString()->isLength(max: 255),
    body('image')->optional('null')->isString()->isLength(max: 500),
    body('date')->optional()->isISO8601(),
    ...macro_rules(),
]);

// Quand seule la quantité change, les macros suivent la même proportion : elles restent liées à l'aliment d'origine
Routes::add('PUT', '/nutrition/entries/:id', function (Request $req) {
    $b = $req->body;
    $entry = own_entry('food_entries', $req);
    $quantity = safe_number(field($b, 'quantity', $entry['quantity']));
    $ratio = $entry['quantity'] > 0 ? $quantity / $entry['quantity'] : 1;
    DB::run(
        'UPDATE food_entries SET food_name = ?, quantity = ?, unit = ?, meal_type = ?, calories = ?, proteins = ?, carbs = ?, fats = ? WHERE id = ?',
        clean_text(field($b, 'food_name')) ?? $entry['food_name'], $quantity, field($b, 'unit', $entry['unit']), meal_type(field($b, 'meal_type')) ?? $entry['meal_type'],
        ...[...array_map(fn($key) => safe_number(field($b, $key, ($entry[$key] ?? 0) * $ratio)), MACROS), $entry['id']]
    );
    return journal_response($req->userId, $entry['id']);
}, rules: [
    param('id')->isInt()->toInt(),
    body('quantity')->optional()->isFloat(max: 10000, gt: 0),
    body('unit')->optional()->isIn(['g', 'ml']),
    body('meal_type')->optional('null')->isString(),
    body('food_name')->optional()->isString()->isLength(max: 255),
    ...macro_rules(),
]);

Routes::add('DELETE', '/nutrition/entries/:id', function (Request $req) {
    $entry = own_entry('food_entries', $req);
    DB::run('DELETE FROM food_entries WHERE id = ?', $entry['id']);
    return ['success' => true, 'totals' => totals_for($req->userId, $entry['date']), 'date' => $entry['date']];
}, rules: [param('id')->isInt()->toInt()]);

Routes::add('PUT', '/nutrition/goals', function (Request $req) {
    $b = $req->body;
    $columns = [...MACROS, 'weight_kg'];
    DB::run(
        'INSERT INTO goals (user_id, ' . implode(', ', $columns) . ') VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE ' . implode(', ', array_map(fn($key) => "$key = VALUES($key)", $columns)),
        $req->userId, ...[...array_map(fn($key) => safe_number(field($b, $key, 0)), MACROS), field($b, 'weight_kg')]
    );
    return DB::get('SELECT * FROM goals WHERE user_id = ?', $req->userId);
}, rules: [
    body('calories')->isFloat(min: 0),
    body('proteins', 'carbs', 'fats')->optional()->isFloat(min: 0),
    // Poids utilisé par le calculateur ; absent quand les objectifs sont saisis à la main
    body('weight_kg')->optional('null')->isFloat(min: 20, max: 400),
]);

// ---------- EAU ----------
Routes::add('GET', '/nutrition/water', function (Request $req) {
    $date = date_or_today(field($req->query, 'date'));
    $entries = DB::all('SELECT * FROM water_entries WHERE user_id = ? AND date = ? ORDER BY id DESC', $req->userId, $date);
    $goal = DB::get('SELECT water_goal FROM goals WHERE user_id = ?', $req->userId);
    return ['date' => $date, 'entries' => $entries, 'total_ml' => array_sum(array_column($entries, 'amount_ml')), 'goal_ml' => ($goal['water_goal'] ?? 0) ?: DEFAULT_WATER];
}, rules: [query('date')->optional()->isISO8601()]);

Routes::add('POST', '/nutrition/water', function (Request $req) {
    $id = DB::insert('INSERT INTO water_entries (user_id, date, amount_ml) VALUES (?,?,?)', $req->userId, date_or_today(field($req->body, 'date')), $req->body->amount_ml);
    return created(DB::get('SELECT * FROM water_entries WHERE id = ?', $id));
}, rules: [body('amount_ml')->isInt(min: 1, max: 2000)->toInt(), body('date')->optional()->isISO8601()]);

Routes::add('DELETE', '/nutrition/water/:id', fn(Request $req) => delete_own('water_entries', $req->params->id, $req->userId, 'Entrée introuvable'), rules: [param('id')->isInt()->toInt()]);

Routes::add('PUT', '/nutrition/water-goal', function (Request $req) {
    DB::run('INSERT INTO goals (user_id, calories, proteins, carbs, fats, water_goal) VALUES (?,0,0,0,0,?) ON DUPLICATE KEY UPDATE water_goal = VALUES(water_goal)', $req->userId, $req->body->goal_ml);
    return ['goal_ml' => $req->body->goal_ml];
}, rules: [body('goal_ml')->isInt(min: 100, max: 10000)->toInt()]);

// ---------- RECHERCHE D'ALIMENTS ----------
// ?scope=quick : aliments de référence seulement, pour la recherche pendant la frappe.
// Sinon : référence + produits importés + Open Food Facts. `remote` dit si Open Food Facts a répondu, sans jamais bloquer le reste.
Routes::add('GET', '/nutrition/search', function (Request $req) {
    $query = mb_substr(js_trim(text(field($req->query, 'q'))), 0, 100);
    $quick = field($req->query, 'scope') === 'quick';
    $limit = positive_int(field($req->query, 'limit'), 1, 50) ?? 25;
    if ($query === '') return ['foods' => [], 'remote' => 'skipped'];
    $foods = array_map('generic_food', generic_rows());
    $remote = 'skipped';
    if (!$quick) {
        array_push($foods, ...imported_foods($query, $limit));
        try {
            array_push($foods, ...off_search($query));
            $remote = 'ok';
        } catch (PDOException $e) {
            throw $e;
        } catch (Throwable $e) {
            log_error('Open Food Facts', $e);
            $remote = 'unavailable';
        }
    }
    return ['foods' => merge_foods($query, $limit, $foods), 'remote' => $remote];
}, error: 'Recherche impossible pour le moment. Réessaie dans quelques secondes.');

Routes::add('GET', '/nutrition/barcode/:code', function (Request $req) {
    $code = trim($req->params->code);
    if (!preg_match('/^[0-9]{6,14}$/D', $code)) throw new Refusal(400, 'Un code-barres contient entre 6 et 14 chiffres');
    $row = DB::get('SELECT * FROM aliments WHERE code = ? LIMIT 1', $code);
    $imported = $row ? local_food($row) : null;
    if ($imported && $imported['name'] !== '' && ($imported['calories'] || $imported['proteins'] || $imported['carbs'] || $imported['fats'])) return $imported;
    try {
        $product = off_product($code);
    } catch (PDOException $e) {
        throw $e;
    } catch (Throwable $e) {
        log_error('code-barres', $e);
        throw new Refusal(503, 'Open Food Facts ne répond pas. Réessaie dans un instant.');
    }
    return $product ?? throw new Refusal(404, 'Produit introuvable, ou sans valeurs nutritionnelles');
});

// Derniers aliments du journal, ramenés à 100 g pour être rajoutés en un geste
Routes::add('GET', '/nutrition/recent', fn(Request $req) => array_map(function ($row) {
    $per100 = fn($key) => to_fixed(($row[$key] ?? 0) * 100 / $row['quantity']);
    return [
        'source' => $row['source'] ?: 'manual',
        'ref' => $row['source_ref'] ?? '',
        'name' => $row['food_name'],
        'brands' => '',
        'image' => $row['image_url'] ?? '',
        'liquid' => $row['unit'] === 'ml',
        'portions' => [['label' => 'Dernière fois', 'grams' => $row['quantity']]],
        'calories' => $per100('calories'), 'proteins' => $per100('proteins'), 'carbs' => $per100('carbs'), 'fats' => $per100('fats'),
        'fibers' => null, 'sugars' => null, 'salt' => null,
    ];
}, DB::all(
    'SELECT * FROM food_entries WHERE id IN (SELECT MAX(id) FROM food_entries WHERE user_id = ? AND quantity > 0 GROUP BY food_name) ORDER BY id DESC LIMIT 15', $req->userId
)));

// ---------- RECETTES ----------
function system_user(): int
{
    return DB::get('SELECT id FROM users WHERE email = ? LIMIT 1', 'system@agoge.local')['id'] ?? 0;
}

// Recettes de l'utilisateur, puis recettes fournies par Agoge
Routes::add('GET', '/nutrition/recipes', function (Request $req) {
    $recipes = DB::all('SELECT * FROM recipes WHERE user_id IN (?, ?) ORDER BY (user_id = ?) DESC, name', $req->userId, system_user(), $req->userId);
    $ingredients = $recipes ? DB::all('SELECT * FROM recipe_ingredients WHERE recipe_id IN (?) ORDER BY id', new Values(array_column($recipes, 'id'))) : [];
    return array_map(fn($recipe) => array_diff_key($recipe, ['user_id' => 1]) + [
        'own' => $recipe['user_id'] === $req->userId,
        'ingredients' => array_values(array_filter($ingredients, fn($i) => $i['recipe_id'] === $recipe['id'])),
    ], $recipes);
});

Routes::add('POST', '/nutrition/recipes', function (Request $req) {
    [$ingredients, $unknown] = resolve_ingredients($req->body->ingredients, generic_rows());
    if ($unknown) throw new Refusal(400, 'Ingrédient introuvable : ' . implode(', ', $unknown));
    $name = clean_text($req->body->name);
    $description = clean_text(field($req->body, 'description'), 2000) ?? '';
    $totals = recipe_totals($name, $ingredients);
    $id = DB::insert('INSERT INTO recipes (user_id, name, description, serving_size_g, calories, proteins, carbs, fats) VALUES (?,?,?,?,?,?,?,?)',
        $req->userId, $name, $description, $totals['serving_size_g'], $totals['calories'], $totals['proteins'], $totals['carbs'], $totals['fats']);
    insert_ingredients($id, $ingredients);
    return created(['id' => $id, ...$totals, 'description' => $description, 'own' => true, 'ingredients' => $ingredients]);
}, rules: [
    body('name')->isString()->trim()->notEmpty()->isLength(max: 255),
    body('description')->optional()->isString()->isLength(max: 2000),
    body('ingredients')->isArray(1, 50),
    body('ingredients.*')->isObject(),
    body('ingredients.*.name')->isString()->trim()->notEmpty()->isLength(max: 255),
    body('ingredients.*.grams')->isFloat(max: 10000, gt: 0),
    body(...array_map(fn($key) => "ingredients.*.$key", NUTRIENTS))->optional('null')->isFloat(min: 0, max: 1000),
]);

Routes::add('DELETE', '/nutrition/recipes/:id', fn(Request $req) => delete_own('recipes', $req->params->id, $req->userId, 'Recette introuvable'));

// Ajoute une recette (la sienne ou une recette fournie) au journal
Routes::add('POST', '/nutrition/recipes/:id/add', function (Request $req) {
    $recipe = DB::get('SELECT * FROM recipes WHERE id = ? AND user_id IN (?, ?)', $req->params->id, $req->userId, system_user());
    if (!$recipe) throw new Refusal(404, 'Recette introuvable');
    $total = $recipe['serving_size_g'] ?: 100;
    $grams = safe_number(field($req->body, 'grams', $total));
    return insert_entry($req->userId, [
        'date' => date_or_today(field($req->body, 'date')),
        'food_name' => $recipe['name'],
        'quantity' => $grams,
        'unit' => 'g',
        'meal_type' => meal_type(field($req->body, 'meal_type')),
        'source' => 'recipe',
        'source_ref' => (string) $recipe['id'],
        ...array_combine(MACROS, array_map(fn($key) => ($recipe[$key] ?? 0) * $grams / $total, MACROS)),
    ]);
}, rules: [param('id')->isInt()->toInt(), body('grams')->optional()->isFloat(max: 10000, gt: 0), body('date')->optional()->isISO8601()]);

// ---------- MOYENNES SUR 7 JOURS ----------
Routes::add('GET', '/nutrition/stats', function (Request $req) {
    // Le client envoie sa date locale : à minuit passé, l'UTC du serveur est encore la veille
    $end = date_or_today(field($req->query, 'date'));
    $rows = array_column(DB::all(
        'SELECT date, SUM(calories) AS calories, SUM(proteins) AS proteins, SUM(carbs) AS carbs, SUM(fats) AS fats
         FROM food_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date', $req->userId, days_before($end, 6), $end
    ), null, 'date');
    // Les objectifs du coach peuvent changer entre un jour d'entraînement et un jour de repos
    $fromCoach = (goals_for($req->userId, $end)['source'] ?? '') === 'coach';
    $days = [];
    for ($i = 6; $i >= 0; $i--) {
        $day = ['date' => days_before($end, $i)];
        foreach (MACROS as $key) $day[$key] = $rows[$day['date']][$key] ?? 0;
        if ($fromCoach) $day['goal'] = goals_for($req->userId, $day['date'])['calories'];
        $days[] = $day;
    }
    $tracked = count(array_filter($days, fn($day) => $day['calories'] > 0));
    $averages = [];
    foreach (MACROS as $key) $averages[$key] = $tracked ? js_round(array_sum(array_column($days, $key)) / $tracked) : 0;
    return [
        'days' => $days,
        'tracked_dates' => array_column(DB::all('SELECT DISTINCT date FROM food_entries WHERE user_id = ? AND date BETWEEN ? AND ?', $req->userId, days_before($end, 365), $end), 'date'),
        'averages' => $averages + ['tracked_days' => $tracked],
    ];
});
