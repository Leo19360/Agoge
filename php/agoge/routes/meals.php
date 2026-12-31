<?php
/* Repas favoris, copie d'un jour du journal */
declare(strict_types=1);

const FOOD_COLUMNS = 'food_name, quantity, unit, source, source_ref, image_url, calories, proteins, carbs, fats';
// Au plus 100 aliments par copie : sinon, copier un jour sur l'autre en boucle double la base à chaque fois
const MAX_COPIED = 100;

function meal_type_rule(): Rule
{
    return body('meal_type')->optional('null')->isIn(MEAL_TYPES);
}

function day_rule(string $name): Rule
{
    return body($name)->custom(fn($value) => valid_date($value) !== null);
}

Routes::add('GET', '/meals', function (Request $req) {
    $meals = DB::all('SELECT id, name FROM meals WHERE user_id = ? ORDER BY name', $req->userId);
    $items = $meals ? DB::all('SELECT meal_id, ' . FOOD_COLUMNS . ' FROM meal_items WHERE meal_id IN (?) ORDER BY id', new Values(array_column($meals, 'id'))) : [];
    return array_map(function ($meal) use ($items) {
        $meal['items'] = array_values(array_filter($items, fn($item) => $item['meal_id'] === $meal['id']));
        foreach (MACROS as $key) $meal[$key] = array_sum(array_column($meal['items'], $key));
        return $meal;
    }, $meals);
});

// Garde un repas du journal comme favori
Routes::add('POST', '/meals', function (Request $req) {
    $where = 'user_id = ? AND date = ? AND meal_type <=> ? ORDER BY id LIMIT ' . MAX_COPIED;
    $from = [$req->userId, $req->body->date, field($req->body, 'meal_type')];
    if (!DB::get("SELECT id FROM food_entries WHERE $where", ...$from)) throw new Refusal(400, 'Ce repas est vide');
    $id = DB::insert('INSERT INTO meals (user_id, name) VALUES (?, ?)', $req->userId, clean_text($req->body->name));
    DB::run('INSERT INTO meal_items (meal_id, ' . FOOD_COLUMNS . ') SELECT ?, ' . FOOD_COLUMNS . " FROM food_entries WHERE $where", $id, ...$from);
    return created(['id' => $id]);
}, rules: [body('name')->isString()->trim()->notEmpty()->isLength(max: 255), day_rule('date'), meal_type_rule()]);

// Repas reçu dans la discussion avec le coach : gardé en favori, ou ajouté au journal si `date` est donnée
Routes::add('POST', '/meals/import', function (Request $req) {
    $b = $req->body;
    $rows = array_map(function (object $item) {
        // Une recette du coach n'existe pas dans ce compte
        $recipe = field($item, 'source') === 'recipe';
        return [
            clean_text($item->food_name), $item->quantity, $item->unit, $recipe ? 'manual' : either(field($item, 'source'), 'manual'),
            $recipe ? null : either(field($item, 'source_ref'), null), https_image(field($item, 'image_url')) ?: null,
            ...array_map(fn($key) => $item->$key, MACROS),
        ];
    }, $b->items);
    if (truthy(field($b, 'date'))) {
        DB::run('INSERT INTO food_entries (user_id, date, meal_type, ' . FOOD_COLUMNS . ') VALUES ?',
            new Rows(array_map(fn($row) => [$req->userId, $b->date, field($b, 'meal_type'), ...$row], $rows)));
        return created(['count' => count($rows)]);
    }
    $id = DB::insert('INSERT INTO meals (user_id, name) VALUES (?, ?)', $req->userId, clean_text($b->name));
    DB::run('INSERT INTO meal_items (meal_id, ' . FOOD_COLUMNS . ') VALUES ?', new Rows(array_map(fn($row) => [$id, ...$row], $rows)));
    return created(['id' => $id]);
}, rules: [
    body('name')->isString()->trim()->notEmpty()->isLength(max: 255),
    day_rule('date')->optional('null'),
    meal_type_rule(),
    body('items')->isArray(1, 50),
    body('items.*')->isObject(),
    body('items.*.food_name')->isString()->trim()->notEmpty()->isLength(max: 255),
    body('items.*.quantity')->isFloat(max: 10000, gt: 0)->toFloat(),
    body('items.*.unit')->isIn(['g', 'ml']),
    body('items.*.source')->optional('null')->isIn(['generic', 'local', 'off', 'recipe', 'manual']),
    body('items.*.source_ref')->optional('null')->isString()->isLength(max: 255),
    body('items.*.image_url')->optional('null')->isString()->isLength(max: 500),
    body(...array_map(fn($key) => "items.*.$key", MACROS))->isFloat(min: 0, max: 100000)->toFloat(),
]);

// Copie un jour du journal, ou un seul de ses repas, vers un autre jour
Routes::add('POST', '/meals/copy', function (Request $req) {
    ['from' => $from, 'to' => $to] = (array) $req->body;
    if ($from === $to) throw new Refusal(400, 'Choisis un autre jour que celui affiché');
    $type = field($req->body, 'meal_type');
    return created(['count' => DB::run(
        'INSERT INTO food_entries (user_id, date, meal_type, ' . FOOD_COLUMNS . ')
         SELECT user_id, ?, meal_type, ' . FOOD_COLUMNS . ' FROM food_entries
         WHERE user_id = ? AND date = ? ' . ($type ? 'AND meal_type = ?' : '') . ' ORDER BY id LIMIT ' . MAX_COPIED,
        ...[$to, $req->userId, $from, ...($type ? [$type] : [])]
    )]);
}, rules: [day_rule('from'), day_rule('to'), meal_type_rule()]);

// Ajoute un repas favori au journal
Routes::add('POST', '/meals/:id/add', function (Request $req) {
    $count = DB::run(
        'INSERT INTO food_entries (user_id, date, meal_type, ' . FOOD_COLUMNS . ')
         SELECT m.user_id, ?, ?, ' . FOOD_COLUMNS . ' FROM meal_items i JOIN meals m ON m.id = i.meal_id
         WHERE m.id = ? AND m.user_id = ? ORDER BY i.id',
        $req->body->date, field($req->body, 'meal_type'), $req->params->id, $req->userId
    );
    if (!$count) throw new Refusal(404, 'Repas introuvable');
    return created(['count' => $count]);
}, rules: [param('id')->isInt()->toInt(), day_rule('date'), meal_type_rule()]);

Routes::add('DELETE', '/meals/:id', fn(Request $req) => delete_own('meals', $req->params->id, $req->userId, 'Repas introuvable'), rules: [param('id')->isInt()->toInt()]);
