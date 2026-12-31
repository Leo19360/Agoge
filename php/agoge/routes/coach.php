<?php
/* ============================================
   AGOGE - Coach et athlète : lien, discussion chiffrée, objectifs et séances du coach
   Le serveur garde les messages sans pouvoir les lire : ils sont chiffrés et déchiffrés dans
   l'appareil (public/js/chatCrypto.js). Il voit seulement qui écrit à qui, quand, et la taille.
   ============================================ */
declare(strict_types=1);

const MAX_MESSAGE = 60 * 1000; // en octets chiffrés
const MAX_ATTACHMENT = 1000 * 1000; // une photo
const ROW_COST = 300; // place d'un message vide dans la base, pour que des milliers de lignes comptent aussi
const LINK_QUOTA = 50 * 1024 * 1024;
const MESSAGE_PAGE = 50;
const WATCH_SECONDS = 15;
const PEER_NAME = "COALESCE(NULLIF(u.first_name, ''), u.name)";

function base64_rule(string $name, int $min, int $max): Rule
{
    return body($name)->isString()->bail()->isLength($min, $max)->bail()->matches('#^[A-Za-z0-9+/]++={0,2}$#D');
}

// ---------- CLÉS ----------
function wrapped_rules(string $prefix = ''): array
{
    return [base64_rule("{$prefix}salt", 24, 24), base64_rule("{$prefix}wrapped", 100, 600)];
}

function valid_chat_key(mixed $value): bool
{
    $raw = base64_decode($value, true);
    if ($raw === false || base64_encode($raw) !== $value) return false;
    try {
        Push::publicKey($raw); // refuse un point hors de la courbe
        return true;
    } catch (RuntimeException) {
        return false;
    }
}

function current_key(int $userId): ?array
{
    return DB::get('SELECT * FROM user_keys WHERE user_id = ? ORDER BY id DESC LIMIT 1', $userId);
}

function require_password(Request $req): void
{
    $user = DB::get('SELECT password_hash FROM users WHERE id = ?', $req->userId);
    if (!same_password(field($req->body, 'password'), $user['password_hash'])) throw new Refusal(400, 'Mot de passe incorrect');
}

function own_key(Request $req): int
{
    $key = current_key($req->userId);
    if (!$key || $key['id'] !== number(field($req->body, 'key_id'))) throw new Refusal(409, 'Ta clé a changé sur un autre appareil. Recharge la page.', ['code' => 'key_changed']);
    return $key['id'];
}

Routes::add('GET', '/coach/keys', function (Request $req) {
    $key = current_key($req->userId);
    if (!$key) return ['key' => null];
    return ['key' => ['stale' => (bool) $key['stale']] + array_diff_key($key, ['user_id' => 1, 'created_at' => 1])];
});

// Vérifie le mot de passe avant de montrer le code de secours
Routes::add('POST', '/coach/keys/check', function (Request $req) {
    require_password($req);
    return ['success' => true];
}, limits: ['auth']);

// Active la discussion, ou repart de zéro avec `replace`. L'ancienne clé publique reste :
// l'autre personne en a besoin pour relire les anciens messages.
Routes::add('POST', '/coach/keys', function (Request $req) {
    $b = $req->body;
    require_password($req);
    if (current_key($req->userId) && !field($b, 'replace')) throw new Refusal(409, 'La discussion est déjà activée sur ton compte. Recharge la page.', ['code' => 'key_changed']);
    $id = DB::insert('INSERT INTO user_keys (user_id, public_key, salt, wrapped, recovery_salt, recovery_wrapped) VALUES (?,?,?,?,?,?)',
        $req->userId, $b->public_key, $b->salt, $b->wrapped, $b->recovery_salt, $b->recovery_wrapped);
    DB::run('UPDATE user_keys SET salt = NULL, wrapped = NULL, recovery_salt = NULL, recovery_wrapped = NULL WHERE user_id = ? AND id < ?', $req->userId, $id);
    return created(['id' => $id]);
}, limits: ['auth'], rules: [
    body('public_key')->isString()->bail()->custom('valid_chat_key'),
    ...wrapped_rules(), ...wrapped_rules('recovery_'),
    body('replace')->optional()->isBoolean()->toBoolean(),
]);

// Même clé, protégée par le mot de passe actuel (après une réinitialisation)
Routes::add('PUT', '/coach/keys/password', function (Request $req) {
    require_password($req);
    DB::run('UPDATE user_keys SET salt = ?, wrapped = ?, stale = 0 WHERE id = ?', $req->body->salt, $req->body->wrapped, own_key($req));
    return ['success' => true];
}, limits: ['auth'], rules: wrapped_rules());

// Nouveau code de secours : l'ancien ne marche plus
Routes::add('PUT', '/coach/keys/recovery', function (Request $req) {
    require_password($req);
    DB::run('UPDATE user_keys SET recovery_salt = ?, recovery_wrapped = ? WHERE id = ?', $req->body->recovery_salt, $req->body->recovery_wrapped, own_key($req));
    return ['success' => true];
}, limits: ['auth'], rules: wrapped_rules('recovery_'));

// ---------- LIENS ----------
// Le lien, vu par l'un de ses deux membres. Pour toute autre personne, il n'existe pas.
function link_of(Request $req): array
{
    $link = DB::get('SELECT * FROM coach_links WHERE id = ? AND (coach_id = ? OR athlete_id = ?)', $req->params->id, $req->userId, $req->userId);
    if (!$link) throw new Refusal(404, 'Lien introuvable');
    $isCoach = $link['coach_id'] === $req->userId;
    return $link + ['is_coach' => $isCoach, 'peer_id' => $isCoach ? $link['athlete_id'] : $link['coach_id']];
}

function athlete_link(Request $req): int
{
    return DB::get('SELECT id FROM coach_links WHERE athlete_id = ?', $req->userId)['id'] ?? throw new Refusal(404, "Tu n'as pas de coach");
}

// Messages reçus et pas encore lus, et heure du dernier message, par lien
function links_with_unread(int $userId): array
{
    return DB::all(
        'SELECT l.id, l.coach_id, l.created_at AS since, ' . PEER_NAME . ' AS name,
           (SELECT COUNT(*) FROM coach_messages m WHERE m.link_id = l.id AND m.sender_id <> ? AND m.withdrawn = 0
              AND m.id > IF(l.coach_id = ?, l.coach_read_id, l.athlete_read_id)) AS unread,
           (SELECT UNIX_TIMESTAMP(MAX(m.created_at)) FROM coach_messages m WHERE m.link_id = l.id) AS last_at
         FROM coach_links l JOIN users u ON u.id = IF(l.coach_id = ?, l.athlete_id, l.coach_id)
         WHERE l.coach_id = ? OR l.athlete_id = ? ORDER BY name, l.id',
        $userId, $userId, $userId, $userId, $userId
    );
}

Routes::add('GET', '/coach', function (Request $req) {
    $links = array_map(fn($l) => [
        'id' => $l['id'], 'name' => $l['name'], 'since' => $l['since'], 'unread' => $l['unread'], 'last_at' => $l['last_at'],
        'role' => $l['coach_id'] === $req->userId ? 'coach' : 'athlete',
    ], links_with_unread($req->userId));
    $with = fn(string $role) => array_values(array_filter($links, fn($l) => $l['role'] === $role));
    $goals = goals_for($req->userId, date_or_today(field($req->query, 'date')));
    return [
        'coach' => $with('athlete')[0] ?? null,
        'athletes' => $with('coach'),
        'invites' => DB::all('SELECT id, UNIX_TIMESTAMP(expires_at) AS expires_at FROM coach_invites WHERE coach_id = ? AND expires_at > NOW() ORDER BY id', $req->userId),
        'goals' => ($goals['source'] ?? '') === 'coach' ? $goals : null,
    ];
});

Routes::add('GET', '/coach/unread', function (Request $req) {
    $links = links_with_unread($req->userId);
    return ['links' => count($links), 'count' => array_sum(array_column($links, 'unread'))];
});

function invite_fingerprint(mixed $code): string
{
    return hash('sha256', substr(preg_replace('/[^A-Z0-9]/', '', strtoupper(text($code))), 0, 40));
}

function require_key(int $userId): void
{
    if (!current_key($userId)) throw new Refusal(409, "Active d'abord la discussion", ['code' => 'key_missing']);
}

Routes::add('POST', '/coach/invites', function (Request $req) {
    require_key($req->userId);
    DB::run('DELETE FROM coach_invites WHERE expires_at <= NOW()');
    // Sans I, L, O, 0 ni 1, faciles à confondre
    $alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    $code = '';
    while (strlen($code) < 10) $code .= $alphabet[random_int(0, strlen($alphabet) - 1)];
    $id = DB::insert('INSERT INTO coach_invites (coach_id, code_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 7 DAY))', $req->userId, invite_fingerprint($code));
    // Au plus 10 codes en attente
    DB::run(
        'DELETE FROM coach_invites WHERE coach_id = ? AND id NOT IN (
           SELECT id FROM (SELECT id FROM coach_invites WHERE coach_id = ? ORDER BY id DESC LIMIT 10) AS latest)', $req->userId, $req->userId
    );
    return created(['id' => $id, 'code' => $code]);
}, limits: ['invite']);

Routes::add('DELETE', '/coach/invites/:id', function (Request $req) {
    if (!DB::run('DELETE FROM coach_invites WHERE id = ? AND coach_id = ?', $req->params->id, $req->userId)) throw new Refusal(404, 'Invitation introuvable');
    return ['success' => true];
}, rules: [id_param()]);

const WRONG_CODE = 'Ce code est faux, a expiré ou a déjà servi';
const ONE_COACH = "Tu as déjà un coach. Coupe d'abord ce lien.";

function find_invite(Request $req): array
{
    $invite = DB::get('SELECT i.*, ' . PEER_NAME . ' AS name FROM coach_invites i JOIN users u ON u.id = i.coach_id WHERE i.code_hash = ? AND i.expires_at > NOW()', invite_fingerprint(field($req->body, 'code')));
    if (!$invite) throw new Refusal(404, WRONG_CODE);
    if ($invite['coach_id'] === $req->userId) throw new Refusal(400, "C'est ton propre code : envoie-le à ton athlète");
    if (DB::get('SELECT id FROM coach_links WHERE athlete_id = ?', $req->userId)) throw new Refusal(409, ONE_COACH);
    return $invite;
}

// Qui invite ? L'athlète le voit avant d'accepter.
Routes::add('POST', '/coach/invites/check', fn(Request $req) => ['name' => find_invite($req)['name']], limits: ['code']);

Routes::add('POST', '/coach/invites/accept', function (Request $req) {
    $invite = find_invite($req);
    require_key($req->userId);
    // La suppression réussit pour une seule demande : le code ne sert qu'une fois
    if (!DB::run('DELETE FROM coach_invites WHERE id = ?', $invite['id'])) throw new Refusal(404, WRONG_CODE);
    try {
        return created(['id' => DB::insert('INSERT INTO coach_links (coach_id, athlete_id) VALUES (?, ?)', $invite['coach_id'], $req->userId)]);
    } catch (PDOException $e) {
        throw ($e->errorInfo[1] ?? 0) === 1062 ? new Refusal(409, ONE_COACH) : $e;
    }
}, limits: ['code']);

// Les messages et les objectifs du coach partent avec le lien ; les séances ajoutées restent à l'athlète
Routes::add('DELETE', '/coach/links/:id', function (Request $req) {
    DB::run('DELETE FROM coach_links WHERE id = ?', link_of($req)['id']);
    return ['success' => true];
}, rules: [id_param()]);

// ---------- DISCUSSION ----------
Routes::add('GET', '/coach/links/:id/messages', function (Request $req) {
    $link = link_of($req);
    // Pas de notification à quelqu'un qui a la discussion sous les yeux
    Cache::write("present $link[id] $req->userId", 1, WATCH_SECONDS);
    $after = field($req->query, 'after');
    $before = field($req->query, 'before');
    [$where, $value, $order] = $after !== null ? ['m.id > ?', $after, 'ASC'] : ($before !== null ? ['m.id < ?', $before, 'DESC'] : ['m.id > ?', 0, 'DESC']);
    $rows = DB::all(
        "SELECT m.id, m.sender_id, m.sender_key_id, m.recipient_key_id, m.iv, m.body, LENGTH(m.attachment) AS attachment_size, m.withdrawn, UNIX_TIMESTAMP(m.created_at) AS created_at
         FROM coach_messages m WHERE m.link_id = ? AND $where ORDER BY m.id $order LIMIT " . (MESSAGE_PAGE + 1), $link['id'], $value
    );
    $page = array_slice($rows, 0, MESSAGE_PAGE);
    if ($order === 'DESC') $page = array_reverse($page);
    return [
        'role' => $link['is_coach'] ? 'coach' : 'athlete',
        'peer' => DB::get('SELECT u.id, ' . PEER_NAME . ' AS name FROM users u WHERE u.id = ?', $link['peer_id'])
            + ['keys' => DB::all('SELECT id, public_key FROM user_keys WHERE user_id = ? ORDER BY id', $link['peer_id'])],
        'messages' => array_map(fn($m) => ['withdrawn' => (bool) $m['withdrawn'], 'body' => $m['body'] ? base64_encode($m['body']) : null] + $m, $page),
        'more' => count($rows) > MESSAGE_PAGE,
        'withdrawn' => array_column(DB::all('SELECT id FROM coach_messages WHERE link_id = ? AND withdrawn = 1 ORDER BY id DESC LIMIT 200', $link['id']), 'id'),
    ];
}, rules: [id_param(), query('after', 'before')->optional()->isInt(min: 0)->toInt()]);

Routes::add('POST', '/coach/links/:id/messages', function (Request $req) {
    $b = $req->body;
    $link = link_of($req);
    if ((current_key($req->userId)['id'] ?? 0) !== $b->sender_key_id || (current_key($link['peer_id'])['id'] ?? 0) !== $b->recipient_key_id) {
        throw new Refusal(409, 'Une clé de la discussion a changé. Recharge la page.', ['code' => 'key_changed']);
    }
    $content = base64_decode($b->body);
    $attachment = truthy(field($b, 'attachment')) ? base64_decode($b->attachment) : null;
    $size = strlen($content) + strlen($attachment ?? '') + ROW_COST;
    $used = DB::get('SELECT COALESCE(SUM(size), 0) AS site, COALESCE(SUM(IF(link_id = ?, size, 0)), 0) AS link FROM coach_messages', $link['id']);
    if ($used['link'] + $size > LINK_QUOTA) throw new Refusal(413, 'Cette discussion est pleine (50 Mo). Retire d’anciennes photos pour continuer.');
    if ($used['site'] + $size > ((int) env('CHAT_MAX_MB') ?: 2000) * 1024 * 1024) throw new Refusal(413, "Il n'y a plus de place pour les messages sur ce serveur");
    $id = DB::insert(
        'INSERT INTO coach_messages (link_id, sender_id, sender_key_id, recipient_key_id, iv, body, attachment, size) VALUES (?,?,?,?,?,?,?,?)',
        $link['id'], $req->userId, $b->sender_key_id, $b->recipient_key_id, $b->iv, new Bytes($content), $attachment === null ? null : new Bytes($attachment), $size
    );
    later(function () use ($link) {
        if (Cache::read("present $link[id] $link[peer_id]")) return;
        Push::send($link['peer_id'], ['title' => 'Agoge', 'body' => 'Nouveau message', 'url' => '/#/coach', 'tag' => 'chat']);
    });
    return created(['id' => $id]);
}, limits: ['message'], rules: [
    id_param(),
    base64_rule('iv', 16, 16),
    base64_rule('body', 24, intdiv(MAX_MESSAGE + 2, 3) * 4),
    base64_rule('attachment', 24, intdiv(MAX_ATTACHMENT + 2, 3) * 4)->optional('null'),
    body('sender_key_id', 'recipient_key_id')->isInt(min: 1)->toInt(),
]);

Routes::add('GET', '/coach/links/:id/messages/:message/attachment', function (Request $req) {
    $row = DB::get('SELECT attachment FROM coach_messages WHERE id = ? AND link_id = ?', $req->params->message, link_of($req)['id']);
    if (!$row || !$row['attachment']) throw new Refusal(404, 'Photo introuvable');
    return ['attachment' => base64_encode($row['attachment'])];
}, limits: ['heavy'], rules: [id_param(), id_param('message')]);

// Retirer un message : son contenu disparaît du serveur, il ne reste que « Message retiré »
Routes::add('DELETE', '/coach/links/:id/messages/:message', function (Request $req) {
    $changed = DB::run(
        "UPDATE coach_messages SET withdrawn = 1, iv = '', body = NULL, attachment = NULL, size = ? WHERE id = ? AND link_id = ? AND sender_id = ?",
        ROW_COST, $req->params->message, link_of($req)['id'], $req->userId
    );
    if (!$changed) throw new Refusal(404, 'Message introuvable');
    return ['success' => true];
}, rules: [id_param(), id_param('message')]);

Routes::add('PUT', '/coach/links/:id/read', function (Request $req) {
    $link = link_of($req);
    $column = $link['is_coach'] ? 'coach_read_id' : 'athlete_read_id';
    $last = DB::get('SELECT COALESCE(MAX(id), 0) AS last FROM coach_messages WHERE link_id = ?', $link['id'])['last'];
    DB::run("UPDATE coach_links SET $column = GREATEST($column, ?) WHERE id = ?", min($last, $req->body->message), $link['id']);
    return ['success' => true];
}, rules: [id_param(), body('message')->isInt(min: 1)->toInt()]);

// ---------- CE QUE L'ATHLÈTE AJOUTE À SON COMPTE ----------
$hasRest = fn(Request $req) => field($req->body, 'rest') instanceof stdClass;
Routes::add('PUT', '/coach/goals', function (Request $req) {
    ['training' => $training, 'message' => $message] = (array) $req->body;
    $rest = field($req->body, 'rest');
    $values = [];
    foreach (MACROS as $key) $values[$key] = $training->$key;
    foreach (MACROS as $key) $values["rest_$key"] = $rest?->$key;
    $values['message_id'] = $message;
    $columns = array_keys($values);
    DB::run(
        'INSERT INTO coach_goals (link_id, ' . implode(', ', $columns) . ') VALUES (?' . str_repeat(', ?', count($columns)) . ')
         ON DUPLICATE KEY UPDATE ' . implode(', ', array_map(fn($key) => "$key = VALUES($key)", $columns)), athlete_link($req), ...array_values($values)
    );
    return ['success' => true];
}, rules: [
    ...array_map(fn($key) => body("training.$key")->isFloat(min: $key === 'calories' ? 1 : 0, max: 20000)->toFloat(), MACROS),
    body('rest')->optional('null')->isObject(),
    ...array_map(fn($key) => body("rest.$key")->if($hasRest)->isFloat(min: $key === 'calories' ? 1 : 0, max: 20000)->toFloat(), MACROS),
    body('message')->isInt(min: 1)->toInt(),
]);

// Revenir à ses propres objectifs sans couper le lien
Routes::add('DELETE', '/coach/goals', function (Request $req) {
    DB::run('DELETE FROM coach_goals WHERE link_id = ?', athlete_link($req));
    return ['success' => true];
});

Routes::add('GET', '/coach/goals', fn(Request $req) => ['goals' => DB::get('SELECT * FROM coach_goals WHERE link_id = ?', athlete_link($req))]);

// Jour d'entraînement ou de repos ; `type` vide laisse Agoge choisir
Routes::add('PUT', '/coach/day', function (Request $req) {
    $link = athlete_link($req);
    $date = $req->body->date;
    $type = field($req->body, 'type');
    if ($type) DB::run('INSERT INTO coach_days (link_id, date, type) VALUES (?,?,?) ON DUPLICATE KEY UPDATE type = VALUES(type)', $link, $date, $type);
    else DB::run('DELETE FROM coach_days WHERE link_id = ? AND date = ?', $link, $date);
    return ['goal' => goals_for($req->userId, $date)];
}, rules: [day_rule('date'), body('type')->optional('null')->isIn(['training', 'rest'])]);

// Une charge que le coach n'a pas fixée garde celle de l'athlète.
// Un exercice présent deux fois : le premier va avec le premier, le second avec le second.
function keep_weights(array $exercises, array $previous): array
{
    $before = [];
    foreach ($previous as $ex) $before['k' . exercise_key($ex['name'])][] = $ex['sets'];
    foreach ($exercises as $ex) {
        $key = 'k' . exercise_key(field($ex, 'name'));
        $old = isset($before[$key]) ? array_shift($before[$key]) ?? [] : [];
        $sets = field($ex, 'sets') ?? [];
        $count = (int) number(field($ex, 'nb_sets')) ?: count($sets) ?: 3;
        $ex->sets = [];
        for ($i = 0; $i < $count; $i++) {
            $set = $sets[$i] ?? new stdClass();
            $set->target_weight = number(field($set, 'target_weight')) ?: ($old[$i]['target_weight'] ?? 0);
            $ex->sets[] = $set;
        }
    }
    return $exercises;
}

// Ajoute une séance envoyée par le coach, ou la remplace par sa nouvelle version
Routes::add('POST', '/coach/workouts', function (Request $req) {
    $b = $req->body;
    $link = athlete_link($req);
    [$id, $status] = DB::transaction(function () use ($b, $link, $req) {
        // Une demande à la fois par lien : deux appuis rapides n'ajoutent pas la séance deux fois
        if (!DB::get('SELECT id FROM coach_links WHERE id = ? FOR UPDATE', $link)) throw new Refusal(404, 'Lien introuvable');
        $name = clean_text($b->name);
        $notes = clean_text(field($b, 'notes'), 2000) ?? '';
        $existing = DB::get('SELECT id, coach_version FROM sessions WHERE user_id = ? AND coach_link_id = ? AND coach_ref = ? AND is_template = 1', $req->userId, $link, $b->ref);
        if ($existing && $existing['coach_version'] >= $b->version) throw new Refusal(409, 'Tu as déjà cette version de la séance');
        if (!$existing) {
            $id = DB::insert('INSERT INTO sessions (user_id, name, date, notes, is_template, coach_link_id, coach_ref, coach_version) VALUES (?,?,?,?,1,?,?,?)',
                $req->userId, $name, today(), $notes, $link, $b->ref, $b->version);
            insert_exercises($id, $b->exercises);
            return [$id, 201];
        }
        $previous = full_session($existing['id'], $req->userId);
        DB::run('UPDATE sessions SET name = ?, notes = ?, coach_version = ? WHERE id = ?', $name, $notes, $b->version, $existing['id']);
        DB::run('DELETE FROM exercises WHERE session_id = ?', $existing['id']);
        insert_exercises($existing['id'], keep_weights($b->exercises, $previous['exercises']));
        return [$existing['id'], 200];
    });
    return new Response(full_session($id, $req->userId), $status);
}, rules: [
    ...session_create_rules(),
    body('exercises')->isArray(min: 1),
    body('ref')->isString()->bail()->matches('/^[A-Za-z0-9_-]{8,40}$/D'),
    body('version')->isInt(min: 1, max: 2147483647)->toInt(),
]);
