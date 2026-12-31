<?php
/* Physique : poids, mensurations, photos de progression */
declare(strict_types=1);

const PHOTO_MAX = 10 * 1024 * 1024;
const PHOTO_ACCOUNT_QUOTA = 100 * 1024 * 1024;
const MEASURES = ['waist', 'chest', 'arms', 'thighs', 'hips', 'shoulders'];

// Efface une ligne si elle appartient au compte
function delete_own(string $table, mixed $id, int $userId, string $notFound): array
{
    if (!DB::run("DELETE FROM $table WHERE id = ? AND user_id = ?", $id, $userId)) throw new Refusal(404, $notFound);
    return ['success' => true];
}

// Le tri suit la date puis l'heure d'ajout : plusieurs relevés d'un même jour restent dans l'ordre
Routes::add('GET', '/body/weight', fn(Request $req) => DB::all('SELECT * FROM weight_entries WHERE user_id = ? ORDER BY date ASC, created_at ASC, id ASC', $req->userId));

Routes::add('POST', '/body/weight', function (Request $req) {
    $id = DB::insert('INSERT INTO weight_entries (user_id, date, weight) VALUES (?,?,?)', $req->userId, date_or_today(field($req->body, 'date')), number($req->body->weight));
    return created(DB::get('SELECT * FROM weight_entries WHERE id = ?', $id));
}, rules: [body('weight')->isFloat(min: 1, max: 500), body('date')->optional()->isISO8601()]);

Routes::add('DELETE', '/body/weight/:id', fn(Request $req) => delete_own('weight_entries', $req->params->id, $req->userId, 'Entrée introuvable'), rules: [param('id')->isInt()->toInt()]);

Routes::add('GET', '/body/measurements', fn(Request $req) => DB::all('SELECT * FROM body_measurements WHERE user_id = ? ORDER BY date ASC', $req->userId));

Routes::add('POST', '/body/measurements', function (Request $req) {
    $values = array_map(fn($key) => number(field($req->body, $key)) ?: null, MEASURES);
    $id = DB::insert('INSERT INTO body_measurements (user_id, date, ' . implode(', ', MEASURES) . ', notes) VALUES (?,?,?,?,?,?,?,?,?)',
        $req->userId, date_or_today(field($req->body, 'date')), ...[...$values, clean_text(field($req->body, 'notes'), 1000)]);
    return created(DB::get('SELECT * FROM body_measurements WHERE id = ?', $id));
}, rules: [
    body('date')->optional()->isISO8601(),
    ...array_map(fn($key) => body($key)->optional('null')->isFloat(min: 0, max: 500), MEASURES),
    body('notes')->optional('null')->isString()->isLength(max: 1000),
]);

Routes::add('DELETE', '/body/measurements/:id', fn(Request $req) => delete_own('body_measurements', $req->params->id, $req->userId, 'Mesure introuvable'));

function photo_json(array $photo): array
{
    $url = photo_image($photo);
    unset($photo['photo_data'], $photo['photo_path']);
    return $photo + ['url' => $url];
}

Routes::add('GET', '/body/photos', fn(Request $req) => array_map('photo_json', DB::all('SELECT * FROM photos WHERE user_id = ? ORDER BY date DESC', $req->userId)), limits: ['heavy']);

Routes::add('POST', '/body/photos', function (Request $req) {
    // Au-delà de post_max_size, PHP jette tout l'envoi sans erreur
    if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > PHOTO_MAX + 100 * 1024) throw new Refusal(413, 'Envoi trop lourd');
    if (array_diff(array_keys($_FILES), ['photo']) || is_array($_FILES['photo']['name'] ?? null)) throw new Refusal(400, 'Demande invalide');
    $file = $_FILES['photo'] ?? null;
    if ($file && (in_array($file['error'], [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || $file['size'] > PHOTO_MAX)) throw new Refusal(413, 'Envoi trop lourd');
    if (!$file || $file['error'] !== UPLOAD_ERR_OK || !in_array($file['type'], ['image/jpeg', 'image/png', 'image/webp'], true)) throw new Refusal(400, 'Photo requise (JPEG, PNG ou WebP)');

    // Sans limite de place, quelques comptes suffiraient à remplir la base
    $used = DB::get('SELECT COALESCE(SUM(LENGTH(photo_data)), 0) AS site, COALESCE(SUM(IF(user_id = ?, LENGTH(photo_data), 0)), 0) AS account FROM photos', $req->userId);
    if ($used['account'] + $file['size'] > PHOTO_ACCOUNT_QUOTA) throw new Refusal(413, 'Tu as atteint la limite de 100 Mo de photos. Supprime une ancienne photo pour en ajouter une.');
    if ($used['site'] + $file['size'] > ((int) env('PHOTOS_MAX_MB') ?: 2000) * 1024 * 1024) throw new Refusal(413, "Il n'y a plus de place pour les photos sur ce serveur");
    $id = DB::insert('INSERT INTO photos (user_id, date, photo_data, photo_mime) VALUES (?,?,?,?)',
        $req->userId, date_or_today(field($req->body, 'date')), new Bytes(file_get_contents($file['tmp_name'])), $file['type']);
    return created(photo_json(DB::get('SELECT * FROM photos WHERE id = ?', $id)));
});

Routes::add('DELETE', '/body/photos/:id', fn(Request $req) => delete_own('photos', $req->params->id, $req->userId, 'Photo introuvable'));
