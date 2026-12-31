<?php
/* Comptes : inscription, connexion, mot de passe, profil */
declare(strict_types=1);

const MAX_AVATAR = 1024 * 1024; // l'application envoie une image de 320 px, d'environ 30 Ko
const ACTIVITY_LEVELS = ['1.2', '1.375', '1.55', '1.725', '1.9'];
const SEXES = ['male', 'female', 'M', 'F', 'homme', 'femme', '', null];

// Jamais l'empreinte du mot de passe
function clean_user(array $user): array
{
    unset($user['password_hash'], $user['token_version'], $user['photo_data']);
    return $user;
}

function int_between(mixed $value, int $min, int $max): ?int
{
    $number = parse_int($value);
    return $number !== null && $number >= $min && $number <= $max ? $number : null;
}

function session_of(array $user): array
{
    return ['token' => sign_token($user['id'], $user['token_version']), 'user' => clean_user($user)];
}

function last_weight(int $userId): ?float
{
    $row = DB::get('SELECT weight FROM weight_entries WHERE user_id = ? ORDER BY date DESC, id DESC LIMIT 1', $userId);
    return $row ? (float) $row['weight'] : null;
}

function profile_of(int $userId): array
{
    $user = DB::get('SELECT * FROM users WHERE id = ?', $userId) ?? throw new Refusal(404, 'Utilisateur introuvable');
    $profile = clean_user($user);
    if ($user['photo_data']) $profile['photo'] = data_url($user['photo_data'], $user['photo_mime']);
    $weight = last_weight($userId);
    $profile['imc'] = $user['height'] && $weight ? js_round($weight / ($user['height'] / 100) ** 2 * 10) / 10 : null;
    return $profile;
}

Routes::add('POST', '/auth/register', function (Request $req) {
    $b = $req->body;
    $password = field($b, 'password');
    if (property_exists($b, 'password_confirm') && $b->password_confirm !== $password) throw new Refusal(400, 'Les mots de passe ne correspondent pas');
    if (!is_strong($password)) throw new Refusal(400, PASSWORD_POLICY);
    if (DB::get('SELECT id FROM users WHERE email = ?', $b->email)) throw new Refusal(409, 'Un compte existe déjà avec cet email');
    $sex = field($b, 'sex');
    $id = DB::insert(
        'INSERT INTO users (email, password_hash, name, first_name, birth_date, sex, age, height, goal) VALUES (?,?,?,?,?,?,?,?,?)',
        $b->email, hash_password($password), $b->name, either(field($b, 'first_name'), null), either(field($b, 'birth_date'), null),
        in_array($sex, SEXES, true) ? either($sex, null) : null,
        int_between(field($b, 'age'), 10, 120), int_between(field($b, 'height'), 100, 250), either(field($b, 'goal'), null)
    );
    $weight = parse_float(field($b, 'weight'));
    if ($weight > 0) DB::run('INSERT INTO weight_entries (user_id, date, weight) VALUES (?,?,?)', $id, today(), $weight);
    return created(session_of(DB::get('SELECT * FROM users WHERE id = ?', $id)));
}, open: true, limits: ['auth', 'register'], rules: [
    email_rule(),
    body('name')->isString()->trim()->notEmpty()->isLength(max: 255),
    ...profile_rules(),
    body('age')->optional('falsy')->isInt(min: 10, max: 120),
    body('height')->optional('falsy')->isInt(min: 100, max: 250),
]);

Routes::add('POST', '/auth/login', function (Request $req) {
    $user = DB::get('SELECT * FROM users WHERE email = ?', $req->body->email);
    // Même durée sans compte : le temps de réponse ne révèle pas quelles adresses sont inscrites
    $valid = same_password($req->body->password, $user['password_hash'] ?? DECOY_HASH);
    if (!$user || !$valid) throw new Refusal(401, 'Email ou mot de passe incorrect');
    return session_of($user);
}, open: true, limits: ['auth', 'account'], rules: [email_rule(), body('password')->notEmpty()]);

// L'écran de connexion ne propose la récupération que si le serveur peut envoyer un e-mail
Routes::add('GET', '/auth/options', fn() => ['password_reset' => mail_configured()], open: true);

$hasChatKey = fn(Request $req) => field($req->body, 'chat_key') instanceof stdClass;
Routes::add('PUT', '/auth/password', function (Request $req) {
    $user = DB::get('SELECT * FROM users WHERE id = ?', $req->userId);
    // 400 et non 401 : la session reste valable, seul le mot de passe tapé est faux
    if (!same_password(field($req->body, 'current_password'), $user['password_hash'])) throw new Refusal(400, 'Mot de passe actuel incorrect');
    $password = field($req->body, 'password');
    if (!is_strong($password)) throw new Refusal(400, PASSWORD_POLICY);
    change_password($user['id'], $password, field($req->body, 'chat_key'));
    return ['token' => sign_token($user['id'], $user['token_version'] + 1)];
}, limits: ['auth'], error: 'Données invalides', rules: [
    body('chat_key')->optional('null')->isObject(),
    body('chat_key.key_id')->if($hasChatKey)->isInt(min: 1)->toInt(),
    body('chat_key.salt')->if($hasChatKey)->isString()->isLength(24, 24)->isBase64(),
    body('chat_key.wrapped')->if($hasChatKey)->isString()->isLength(100, 600)->isBase64(),
]);

// Demander un lien. La réponse est la même que le compte existe ou non.
Routes::add('POST', '/auth/forgot', function (Request $req) {
    if (!mail_configured()) throw new Refusal(503, "L'envoi d'e-mails n'est pas configuré sur ce serveur");
    if (check([email_rule()], $req)) throw new Refusal(400, 'Email : valeur invalide');
    later(function () use ($req) {
        $user = DB::get('SELECT * FROM users WHERE email = ?', $req->body->email);
        if ($user) send_password_reset($user, create_reset_token($user['id']));
    });
    return ['success' => true];
}, open: true, limits: ['reset']);

Routes::add('POST', '/auth/reset', function (Request $req) {
    $password = field($req->body, 'password');
    if (!is_strong($password)) throw new Refusal(400, PASSWORD_POLICY);
    $userId = consume_reset_token(field($req->body, 'token'));
    if (!$userId) throw new Refusal(400, 'Ce lien a expiré ou a déjà servi. Demande un nouveau lien.');
    change_password($userId, $password);
    return session_of(DB::get('SELECT * FROM users WHERE id = ?', $userId));
}, open: true, limits: ['auth']);

Routes::add('GET', '/auth/profile', fn(Request $req) => profile_of($req->userId) + [
    'current_weight' => last_weight($req->userId),
    'goals' => goals_for($req->userId, date_or_today(field($req->query, 'date'))),
]);

Routes::add('PUT', '/auth/profile', function (Request $req) {
    $b = $req->body;
    $user = DB::get('SELECT * FROM users WHERE id = ?', $req->userId);
    $number = function (string $key, int $min, int $max) use ($b, $user) {
        $value = field($b, $key);
        return $value === null || $value === '' ? $user[$key] : int_between($value, $min, $max);
    };
    $sex = field($b, 'sex');
    $activity = field($b, 'activity');
    DB::run(
        'UPDATE users SET name = ?, first_name = ?, birth_date = ?, sex = ?, age = ?, height = ?, goal = ?, theme = ?, activity = ? WHERE id = ?',
        field($b, 'name') ?? $user['name'], field($b, 'first_name') ?? $user['first_name'], field($b, 'birth_date') ?? $user['birth_date'],
        $sex !== null && in_array($sex, SEXES, true) ? either($sex, null) : $user['sex'],
        $number('age', 10, 120), $number('height', 100, 250), field($b, 'goal') ?? $user['goal'], field($b, 'theme') ?? $user['theme'],
        in_array($activity, ACTIVITY_LEVELS, true) ? $activity : $user['activity'], $req->userId
    );
    // Photo de profil : une image en texte, ou null pour la supprimer
    $photo = field($b, 'photo', Missing::Value);
    if (is_string($photo)) {
        if (strlen($photo) > MAX_AVATAR) throw new Refusal(400, 'La photo de profil est trop lourde');
        if (!preg_match('#^data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]++)$#D', $photo, $m)) throw new Refusal(400, 'Photo de profil : image JPEG, PNG ou WebP attendue');
        DB::run('UPDATE users SET photo_data = ?, photo_mime = ? WHERE id = ?', new Bytes((string) base64_decode($m[2])), $m[1], $req->userId);
    } elseif ($photo === null) {
        DB::run('UPDATE users SET photo_data = NULL, photo_mime = NULL WHERE id = ?', $req->userId);
    }
    return profile_of($req->userId);
}, rules: [body('name')->optional()->isString()->trim()->notEmpty()->isLength(max: 255), ...profile_rules()]);
