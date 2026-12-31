<?php
/* ============================================
   AGOGE - Aliments : recherche, Open Food Facts, recettes
   Un seul format d'aliment pour toutes les sources, pour 100 g (ou 100 ml) :
   generic (table de référence), local (table `aliments`), off (Open Food Facts en direct).
   ============================================ */
declare(strict_types=1);

const KJ_PER_KCAL = 4.184;
const STOP_WORDS = ['de', 'du', 'des', 'la', 'le', 'les', 'au', 'aux', 'et', 'un', 'une', 'a', 'l', 'd', 'en'];

function normalize_text(mixed $value): string
{
    return without_accents(strtr(mb_strtolower(text($value)), ['œ' => 'oe', 'æ' => 'ae']));
}

// "1,5 %" et "1.5%" donnent le même mot, "1_5%" ; le pluriel est retiré
function tokenize(mixed $value): array
{
    $text = preg_replace(['/([0-9])[.,](?=[0-9])/', '/([0-9])\s+%/u'], ['$1_', '$1%'], normalize_text($value));
    $words = preg_split('/[^a-z0-9%_]+/', $text, -1, PREG_SPLIT_NO_EMPTY);
    return array_map(fn($word) => strlen($word) > 3 ? preg_replace('/[sx]$/D', '', $word) : $word, $words);
}

function search_terms(mixed $query): array
{
    $words = tokenize($query);
    return array_values(array_diff($words, STOP_WORDS)) ?: $words;
}

// "lait 1,5%" : le taux est rarement dans le nom du produit. Il aide au classement, sans être obligatoire.
function required_terms(array $terms): array
{
    return array_values(array_filter($terms, fn($term) => !preg_match('/^[0-9]+(_[0-9]+)?%$|^[0-9]+_[0-9]+$/D', $term))) ?: $terms;
}

function starts_a_word(array $words, string $term): bool
{
    foreach ($words as $word) if (str_starts_with($word, $term)) return true;
    return false;
}

// Tous les mots cherchés doivent être présents, sauf un taux ; -1 = hors sujet.
function score_food(mixed $name, array $terms, string $extra = ''): int
{
    $nameWords = tokenize($name);
    if (!$nameWords) return -1;
    if (!$terms) return 0;
    $extraWords = tokenize($extra);
    $required = required_terms($terms);
    $score = 0;
    foreach ($terms as $term) {
        $position = array_search($term, $nameWords, true);
        if ($position === 0) $score += 50;
        elseif ($position !== false) $score += 30;
        elseif (starts_a_word($nameWords, $term)) $score += 15;
        elseif (in_array($term, $extraWords, true)) $score += 12;
        elseif (starts_a_word($extraWords, $term)) $score += 6;
        elseif (in_array($term, $required, true)) return -1;
    }
    if ($nameWords === $terms) $score += 100;
    return $score - min(count($nameWords), 10);
}

function quantity_of(mixed $value): int|float|null
{
    if ($value === null || $value === '' || is_array($value)) return null;
    $number = number($value);
    return $number !== null && $number >= 0 ? $number : null;
}

function is_liquid(mixed $quantity): bool
{
    return preg_match('/[0-9]\s*(ml|cl|dl|l|litres?)\b/i', text($quantity)) === 1;
}

function https_image(mixed $url): string
{
    if (!is_string($url) || !preg_match('#^\s*https?://([^/?\#:@\\\\\s]+)(/[^\s\\\\]*)?$#iD', $url, $m)) return '';
    $host = strtolower($m[1]);
    return preg_match('/(^|\.)openfoodfacts\.(org|net)$/D', $host) ? "https://$host" . ($m[2] ?? '/') : '';
}

function generic_food(array $row): array
{
    return [
        'source' => 'generic',
        'ref' => $row['name'],
        'name' => $row['name'],
        'category' => $row['category'] ?? '' ?: '',
        'aliases' => $row['aliases'] ?? '',
        'brands' => '',
        'quantity' => '',
        'image' => '',
        'liquid' => !empty($row['liquid']) || stripos($row['quantity'] ?? '', 'ml') !== false,
        'portions' => $row['portions'] ?? [],
        'calories' => quantity_of($row['calories_per_100g'] ?? null) ?? 0,
        'proteins' => quantity_of($row['protein_g_100g'] ?? null) ?? 0,
        'carbs' => quantity_of($row['carbs_g_100g'] ?? null) ?? 0,
        'fats' => quantity_of($row['fat_g_100g'] ?? null) ?? 0,
        'fibers' => quantity_of($row['fiber_g_100g'] ?? null),
        'sugars' => quantity_of($row['sugar_g_100g'] ?? null),
        'salt' => quantity_of($row['salt_g_100g'] ?? null),
        'nutriscore' => '',
        'nova' => null,
        'ingredients' => '',
        'allergens' => '',
        'sourceLabel' => ($row['source_name'] ?? '') ?: 'USDA',
    ];
}

// Les 14 allergènes réglementaires, tels qu'Open Food Facts les nomme
const ALLERGENS = [
    'gluten' => 'gluten', 'crustaceans' => 'crustacés', 'eggs' => 'œufs', 'fish' => 'poisson', 'peanuts' => 'arachides',
    'soybeans' => 'soja', 'milk' => 'lait', 'nuts' => 'fruits à coque', 'celery' => 'céleri', 'mustard' => 'moutarde',
    'sesame-seeds' => 'sésame', 'sulphur-dioxide-and-sulphites' => 'sulfites', 'lupin' => 'lupin', 'molluscs' => 'mollusques',
];

// ["en:milk", "en:nuts"] ou "en:milk,en:nuts" → "lait, fruits à coque"
function allergen_names(mixed $value): string
{
    $names = array_map(function ($tag) {
        $id = preg_replace('/^[a-z]{2}:/', '', trim(text($tag)));
        return ALLERGENS[strtolower($id)] ?? str_replace('-', ' ', $id);
    }, is_array($value) ? $value : explode(',', text($value)));
    return implode(', ', array_unique(array_filter($names, fn($name) => $name !== '')));
}

function nutriscore(mixed $grade): string
{
    return preg_match('/^[a-e]$/iD', text($grade)) ? strtolower($grade) : '';
}

function local_food(array $row): array
{
    return [
        'source' => 'local',
        'ref' => (string) $row['code'],
        'name' => trim(($row['product_name'] ?: $row['generic_name']) ?? ''),
        'brands' => $row['brands'] ?? '',
        'quantity' => $row['quantity'] ?? '',
        'image' => https_image($row['image_url']),
        'liquid' => is_liquid($row['quantity']),
        'portions' => [],
        'calories' => quantity_of($row['energy_kcal_100g']) ?? to_fixed((quantity_of($row['energy_kj_100g']) ?? 0) / KJ_PER_KCAL),
        'proteins' => quantity_of($row['proteins_100g']) ?? 0,
        'carbs' => quantity_of($row['carbohydrates_100g']) ?? 0,
        'fats' => quantity_of($row['fat_100g']) ?? 0,
        'fibers' => quantity_of($row['fiber_100g']),
        'sugars' => quantity_of($row['sugars_100g']),
        'salt' => quantity_of($row['salt_100g']),
        'nutriscore' => nutriscore($row['nutriscore_grade']),
        'nova' => $row['nova_group'] ?: null,
        'ingredients' => $row['ingredients_text'] ?? '',
        'allergens' => allergen_names($row['allergens']),
        'sourceLabel' => 'Open Food Facts',
    ];
}

// "Huile d\'olive" : des barres obliques traînent dans certaines fiches
function off_text(mixed $value): string
{
    return trim(preg_replace('/\\\\+(?=[\'"])/', '', text($value)));
}

// Des calories sans rapport avec les macros : la fiche contient une erreur de saisie.
// Sans protéines ni lipides, l'écart peut venir de l'alcool ou des édulcorants.
function is_coherent(array $food): bool
{
    if ($food['proteins'] + $food['fats'] < 1) return true;
    $label = $food['proteins'] * 4 + $food['carbs'] * 4 + $food['fats'] * 9 + ($food['fibers'] ?? 0) * 2;
    return abs($label - $food['calories']) <= max(40, $food['calories'] * 0.25);
}

// "Ferrero, Nutella" dans une fiche ; ["xx:ferrero", "xx:nutella"] dans la recherche
function brand_names(mixed $value): string
{
    if (!is_array($value)) return off_text($value);
    $names = array_filter(array_map(fn($tag) => trim(preg_replace('/^[a-z]{2}:/', '', off_text($tag))), $value), fn($name) => $name !== '');
    return implode(', ', array_unique(array_map(fn($name) => mb_strtoupper(mb_substr($name, 0, 1)) . mb_substr($name, 1), $names)));
}

// null si le produit n'a pas de nom ou pas de valeurs nutritionnelles exploitables
function off_food(array $p): ?array
{
    $name = off_text(($p['product_name_fr'] ?? '') ?: ($p['product_name'] ?? '') ?: ($p['generic_name'] ?? ''));
    $n = is_array($p['nutriments'] ?? null) ? $p['nutriments'] : [];
    $value = fn(string $key) => quantity_of($n[$key] ?? null);
    // `energy_100g` est en kJ : le lire comme des kcal multiplierait les calories par 4
    $kj = $value('energy-kj_100g') ?? $value('energy_100g');
    $calories = $value('energy-kcal_100g') ?? ($kj === null ? null : $kj / KJ_PER_KCAL);
    if ($name === '' || empty($p['code']) || $calories === null) return null;
    $portion = quantity_of($p['serving_quantity'] ?? null);
    return [
        'source' => 'off',
        'ref' => (string) $p['code'],
        'name' => $name,
        'brands' => brand_names($p['brands'] ?? ''),
        'quantity' => $p['quantity'] ?? '',
        'image' => https_image(($p['image_front_small_url'] ?? '') ?: ($p['image_front_url'] ?? '')),
        'liquid' => is_liquid($p['quantity'] ?? ''),
        'portions' => $portion ? [['label' => 'Portion', 'grams' => $portion]] : [],
        'calories' => to_fixed($calories),
        'proteins' => $value('proteins_100g') ?? 0,
        'carbs' => $value('carbohydrates_100g') ?? 0,
        'fats' => $value('fat_100g') ?? 0,
        'fibers' => $value('fiber_100g'),
        'sugars' => $value('sugars_100g'),
        'salt' => $value('salt_100g'),
        'nutriscore' => nutriscore($p['nutriscore_grade'] ?? ''),
        'nova' => ($p['nova_group'] ?? null) ?: null,
        'ingredients' => off_text($p['ingredients_text_fr'] ?? ''),
        'allergens' => allergen_names(($p['allergens_tags'] ?? null) ?: ($p['allergens'] ?? '')),
        'sourceLabel' => 'Open Food Facts',
    ];
}

// Le même produit en plusieurs tailles : même nom, une marque en commun, valeurs presque égales
function same_product(array $a, array $b): bool
{
    if ($a['source'] !== 'off' || $b['source'] !== 'off' || normalize_text($a['name']) !== normalize_text($b['name'])) return false;
    $brands = fn($food) => array_filter(array_map('trim', explode(',', normalize_text($food['brands']))), fn($brand) => $brand !== '');
    [$first, $second] = [$brands($a), $brands($b)];
    if ($first && $second && !array_intersect($first, $second)) return false;
    foreach (['proteins', 'carbs', 'fats'] as $macro) if (abs($a[$macro] - $b[$macro]) > 2) return false;
    return abs($a['calories'] - $b['calories']) <= max(5, $a['calories'] * 0.03);
}

// Pertinence d'abord, puis aliments bruts, produits importés, produits en ligne. Un même code-barres n'apparaît qu'une fois.
function merge_foods(string $query, int $limit, array $foods): array
{
    $terms = search_terms($query);
    $priority = ['generic' => 2, 'local' => 1, 'off' => 0];
    $seen = $found = $kept = [];
    foreach ($foods as $food) {
        if ($food['name'] === '') continue;
        $key = $food['source'] === 'generic' ? "generic:{$food['ref']}" : 'code:' . ltrim($food['ref'], '0');
        if ($food['ref'] !== '' && isset($seen[$key])) continue;
        $score = score_food($food['name'], $terms, implode(' ', [$food['aliases'] ?? '', $food['category'] ?? '', $food['brands']]));
        if ($score < 0) continue;
        $seen[$key] = true;
        $found[] = [$score, $priority[$food['source']], $food];
    }
    usort($found, fn($a, $b) => $b[0] <=> $a[0] ?: $b[1] <=> $a[1]);
    foreach ($found as [, , $food]) {
        foreach ($kept as $other) if (same_product($other, $food)) continue 2;
        $kept[] = $food;
        if (count($kept) === $limit) break;
    }
    return $kept;
}

function reference_foods(): array
{
    static $foods = null;
    return $foods ??= data_file('generic_foods_seed.json');
}

// La table generic_foods fait foi pour les valeurs ; le fichier de référence ajoute les synonymes et les portions.
function generic_rows(): array
{
    $extra = array_column(reference_foods(), null, 'name');
    $rows = DB::all('SELECT * FROM generic_foods');
    if (!$rows) return reference_foods();
    return array_map(fn($row) => $row + array_intersect_key($extra[$row['name']] ?? [], ['aliases' => 1, 'portions' => 1, 'liquid' => 1]), $rows);
}

function imported_foods(string $query, int $limit): array
{
    $terms = required_terms(search_terms($query));
    if (!$terms) return [];
    $where = implode(' AND ', array_fill(0, count($terms), '(product_name LIKE ? OR generic_name LIKE ? OR brands LIKE ?)'));
    $params = [];
    foreach ($terms as $term) array_push($params, ...array_fill(0, 3, '%' . escape_like($term) . '%'));
    $foods = array_map('local_food', DB::all("SELECT * FROM aliments WHERE $where LIMIT ?", ...[...$params, $limit]));
    return array_values(array_filter($foods, fn($food) => $food['name'] !== '' && $food['ref'] !== ''));
}

// ---------- OPEN FOOD FACTS ----------
// Recherche par mots : search.openfoodfacts.org ; fiche d'un code-barres : world.openfoodfacts.org.
// Les réponses sont gardées six heures, et l'API n'est jamais appelée pendant la frappe.
const OFF_FIELDS = [
    'code', 'product_name', 'product_name_fr', 'generic_name', 'brands', 'quantity', 'serving_quantity',
    'image_front_url', 'image_front_small_url', 'nutriments', 'ingredients_text_fr', 'allergens_tags', 'nutriscore_grade', 'nova_group',
];

function off_fetch(string $url): ?array
{
    $curl = curl_init($url);
    curl_setopt_array($curl, [
        CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 3, CURLOPT_TIMEOUT => 7, CURLOPT_ENCODING => '',
        CURLOPT_PROTOCOLS_STR => 'http,https',
        CURLOPT_USERAGENT => 'Agoge/1.0 (https://gym-agoge.fr; contact@gym-agoge.fr)', CURLOPT_HTTPHEADER => ['Accept: application/json'],
    ]);
    $content = curl_exec($curl);
    $status = curl_getinfo($curl, CURLINFO_RESPONSE_CODE);
    if ($content === false) throw new RuntimeException('Open Food Facts injoignable : ' . curl_error($curl));
    if ($status === 404) return null;
    if ($status !== 200) throw new RuntimeException("Open Food Facts HTTP $status");
    return json_decode($content, true, 64, JSON_THROW_ON_ERROR);
}

// La recherche a sa propre syntaxe (champ:"valeur", AND, parenthèses) : on ne garde que des mots.
// Un nombre à virgule serait coupé en deux et fausserait les résultats : le classement s'en charge.
function plain_words(string $query): string
{
    return trim(preg_replace(
        ['/[’‘`]/u', '/[0-9]+[.,][0-9]+\s*%?/u', '/[^\p{L}\p{N}\' ]+/u', '/(^|\s)\'+|\'+(?=\s|$)/u', '/\s+/u'],
        ["'", ' ', ' ', ' ', ' '],
        mb_strtolower($query)
    ));
}

// Une valeur absente deviendrait 0 g : on écarte ces fiches, il en reste assez d'autres
function has_macros(mixed $product): bool
{
    foreach (['proteins_100g', 'carbohydrates_100g', 'fat_100g'] as $key) {
        if (!is_array($product) || !isset($product['nutriments'][$key]) || number($product['nutriments'][$key]) === null) return false;
    }
    return true;
}

// Produits vendus en France, les plus scannés d'abord
function off_search(string $query): array
{
    $words = plain_words($query);
    if ($words === '') return [];
    $cached = Cache::read("off q:$words");
    if ($cached !== null) return $cached;
    // La recherche appelle « allergens » ce que la fiche appelle « allergens_tags »
    $data = off_fetch(rtrim(env('OFF_SEARCH_URL', 'https://search.openfoodfacts.org'), '/') . '/search?' . http_build_query([
        'q' => "$words countries:\"en:france\"", 'langs' => 'fr', 'sort_by' => '-unique_scans_n', 'page_size' => '50',
        'fields' => str_replace('allergens_tags', 'allergens', implode(',', OFF_FIELDS)),
    ]));
    if (!is_array($data['hits'] ?? null)) throw new RuntimeException('Open Food Facts : réponse de recherche inattendue');
    $foods = array_map('off_food', array_filter($data['hits'], 'has_macros'));
    $foods = array_values(array_filter($foods, fn($food) => $food && is_coherent($food)));
    Cache::write("off q:$words", $foods, 6 * 3600);
    return $foods;
}

// null = produit inconnu ; une exception = service injoignable
function off_product(string $barcode): ?array
{
    $cached = Cache::read("off b:$barcode");
    if ($cached !== null) return $cached;
    $data = off_fetch(rtrim(env('OFF_BASE_URL', 'https://world.openfoodfacts.org'), '/') . "/api/v2/product/$barcode.json?lc=fr&fields=" . implode(',', OFF_FIELDS));
    if (!is_array($data['product'] ?? null)) return null;
    $food = off_food($data['product'] + ['code' => $barcode]);
    if ($food) Cache::write("off b:$barcode", $food, 6 * 3600);
    return $food;
}

// ---------- RECETTES ----------
const NUTRIENTS = ['calories_per_100g', 'protein_g_100g', 'carbs_g_100g', 'fat_g_100g'];

function recipe_totals(string $name, array $ingredients): array
{
    $sum = fn(string $key) => to_fixed(array_sum(array_map(fn($i) => safe_number($i[$key] ?? 0) * (safe_number($i['grams'] ?? 0) / 100), $ingredients)));
    return [
        'name' => $name ?: 'Recette',
        'serving_size_g' => to_fixed(array_sum(array_map(fn($i) => safe_number($i['grams'] ?? 0), $ingredients))),
        'calories' => $sum('calories_per_100g'), 'proteins' => $sum('protein_g_100g'), 'carbs' => $sum('carbs_g_100g'), 'fats' => $sum('fat_g_100g'),
    ];
}

function find_reference_food(string $name, array $rows): ?array
{
    $wanted = trim(normalize_text($name));
    foreach ($rows as $row) if (normalize_text($row['name']) === $wanted) return $row;
    $terms = search_terms($name);
    $best = null;
    $bestScore = -1;
    foreach ($rows as $row) {
        $score = score_food($row['name'], $terms, $row['aliases'] ?? '');
        if ($score >= 0 && (!$best || $score > $bestScore)) [$best, $bestScore] = [$row, $score];
    }
    return $best;
}

// Relie chaque ingrédient à ses valeurs pour 100 g. Un ingrédient choisi dans la recherche les apporte déjà ;
// sinon on le cherche dans la table de référence. Les introuvables sont rendus à part, jamais comptés à 0 en silence.
function resolve_ingredients(array $ingredients, array $rows): array
{
    $resolved = $unknown = [];
    foreach ($ingredients as $ingredient) {
        $ingredient = (array) $ingredient;
        $ingredient['name'] = trim(text($ingredient['name'] ?? ''));
        if (!array_filter(NUTRIENTS, fn($key) => isset($ingredient[$key]))) {
            $match = find_reference_food($ingredient['name'], $rows);
            if (!$match) {
                $unknown[] = $ingredient['name'];
                continue;
            }
            foreach (NUTRIENTS as $key) $ingredient[$key] = safe_number($match[$key] ?? 0);
        }
        $resolved[] = $ingredient;
    }
    return [$resolved, $unknown];
}

function insert_ingredients(int $recipeId, array $ingredients): void
{
    $rows = array_map(fn($i) => [$recipeId, $i['name'], $i['grams'], ...array_map(fn($key) => $i[$key] ?? null, NUTRIENTS)], $ingredients);
    DB::run('INSERT INTO recipe_ingredients (recipe_id, name, grams, ' . implode(', ', NUTRIENTS) . ') VALUES ?', new Rows($rows));
}
