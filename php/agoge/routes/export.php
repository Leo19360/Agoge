<?php
/* Téléchargement de ses données : tableaux pour Excel (CSV) ou copie complète (JSON) */
declare(strict_types=1);

// Excel en français : séparateur « ; », virgule décimale, et BOM pour les accents.
// Un texte qui commence par = + - @ serait exécuté comme une formule : l'apostrophe l'en empêche.
function csv_cell(mixed $value): string
{
    if ($value === null) return '';
    if (is_int($value) || is_float($value)) return strtr(text(js_round($value * 100) / 100), '.', ',');
    $text = preg_match('/^[=+\-@\t\r]/', $value) ? "'$value" : $value;
    return preg_match('/[";\n\r]/', $text) ? '"' . str_replace('"', '""', $text) . '"' : $text;
}

function csv(array $columns, array $rows): Response
{
    $lines = array_map(fn($row) => implode(';', array_map('csv_cell', $row)) . "\r\n", [$columns, ...$rows]);
    return new Response("\u{FEFF}" . implode('', $lines), type: 'text/csv; charset=utf-8');
}

function export_meals(int $userId): Response
{
    $labels = ['petit_dejeuner' => 'Petit-déjeuner', 'dejeuner' => 'Déjeuner', 'collation' => 'Collation', 'diner' => 'Dîner'];
    return csv(['Date', 'Repas', 'Aliment', 'Quantité', 'Unité', 'Calories (kcal)', 'Protéines (g)', 'Glucides (g)', 'Lipides (g)'],
        array_map(fn($r) => [$r['date'], $labels[$r['meal_type']] ?? '', $r['food_name'], $r['quantity'], $r['unit'], $r['calories'], $r['proteins'], $r['carbs'], $r['fats']],
            DB::all('SELECT * FROM food_entries WHERE user_id = ? ORDER BY date, id', $userId)));
}

function export_workouts(int $userId): Response
{
    $rows = DB::all(
        'SELECT s.date, s.name AS session, e.name, e.muscle_group, st.set_number, st.reps, st.weight, e.done_seconds
         FROM sessions s JOIN exercises e ON e.session_id = s.id LEFT JOIN sets st ON st.exercise_id = e.id
         WHERE s.user_id = ? AND s.is_template = 0 AND (st.reps > 0 OR e.done_seconds > 0)
         ORDER BY s.date, s.id, e.sort_order, e.id, st.set_number', $userId
    );
    return csv(['Date', 'Séance', 'Exercice', 'Muscle', 'Série', 'Répétitions', 'Charge (kg)', 'Durée (min)'],
        array_map(fn($r) => [...array_values(array_slice($r, 0, 7)), $r['done_seconds'] ? $r['done_seconds'] / 60 : null], $rows));
}

function export_weight(int $userId): Response
{
    return csv(['Date', 'Poids (kg)'], array_map('array_values', DB::all('SELECT date, weight FROM weight_entries WHERE user_id = ? ORDER BY date, id', $userId)));
}

function export_all(int $userId): Response
{
    $own = fn(string $table, string $order = 'id') => array_map(fn($row) => array_diff_key($row, ['user_id' => 1]), DB::all("SELECT * FROM $table WHERE user_id = ? ORDER BY $order", $userId));
    $children = fn(string $table, string $parent, string $parentTable) => DB::all("SELECT c.* FROM $table c JOIN $parentTable p ON p.id = c.$parent WHERE p.user_id = ? ORDER BY c.id", $userId);
    $nest = function (array $parents, array $items, string $key, string $name): array {
        $groups = [];
        foreach ($items as $item) $groups[$item[$key]][] = $item;
        return array_map(fn($parent) => $parent + [$name => $groups[$parent['id']] ?? []], $parents);
    };

    $user = DB::get('SELECT * FROM users WHERE id = ?', $userId);
    $profile = array_diff_key($user, ['password_hash' => 1, 'token_version' => 1, 'photo_data' => 1, 'photo_mime' => 1]);
    $sets = DB::all('SELECT st.* FROM sets st JOIN exercises e ON e.id = st.exercise_id JOIN sessions s ON s.id = e.session_id WHERE s.user_id = ? ORDER BY st.id', $userId);
    $exercises = $nest($children('exercises', 'session_id', 'sessions'), $sets, 'exercise_id', 'sets');

    // Les messages n'y sont pas : le serveur ne sait pas les lire
    $links = DB::all(
        "SELECT IF(l.coach_id = ?, 'coach', 'athlète') AS my_role, COALESCE(NULLIF(u.first_name, ''), u.name) AS with_name, l.created_at AS since
         FROM coach_links l JOIN users u ON u.id = IF(l.coach_id = ?, l.athlete_id, l.coach_id)
         WHERE l.coach_id = ? OR l.athlete_id = ? ORDER BY l.id", $userId, $userId, $userId, $userId
    );
    $mine = fn(string $table) => DB::all("SELECT t.* FROM $table t JOIN coach_links l ON l.id = t.link_id WHERE l.athlete_id = ?", $userId);

    $data = [
        'exported_at' => gmdate('Y-m-d\TH:i:s.000\Z'),
        'profile' => $profile + ['photo' => data_url($user['photo_data'], $user['photo_mime'])],
        'goals' => $own('goals', 'user_id')[0] ?? null,
        'coach' => ['links' => $links, 'goals' => $mine('coach_goals')[0] ?? null, 'days' => $mine('coach_days')],
        'reminders' => $own('notification_settings', 'user_id')[0] ?? null,
        'sessions' => $nest($own('sessions'), $exercises, 'session_id', 'exercises'),
        'exercise_library' => $own('exercise_library'),
        'food_entries' => $own('food_entries'),
        'water_entries' => $own('water_entries'),
        'recipes' => $nest($own('recipes'), $children('recipe_ingredients', 'recipe_id', 'recipes'), 'recipe_id', 'ingredients'),
        'meals' => $nest($own('meals'), $children('meal_items', 'meal_id', 'meals'), 'meal_id', 'items'),
        'weight_entries' => $own('weight_entries'),
        'body_measurements' => $own('body_measurements'),
        'photos' => array_map(fn($row) => ['id' => $row['id'], 'date' => $row['date'], 'created_at' => $row['created_at'], 'image' => photo_image($row)], $own('photos')),
    ];
    return new Response(to_json($data, JSON_PRETTY_PRINT), type: 'application/json; charset=utf-8');
}

Routes::add('GET', '/export/:name', fn(Request $req) => match ($req->params->name) {
    'repas' => export_meals($req->userId),
    'seances' => export_workouts($req->userId),
    'poids' => export_weight($req->userId),
    'tout' => export_all($req->userId),
    default => throw new Refusal(404, 'Export inconnu'),
}, limits: ['heavy'], error: "L'export a échoué");
