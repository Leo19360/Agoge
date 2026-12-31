<?php
/* Programmes, séances en cours, historique, librairie d'exercices */
declare(strict_types=1);

function full_session(int $sessionId, int $userId): ?array
{
    $session = DB::get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', $sessionId, $userId);
    if (!$session) return null;
    $exercises = DB::all('SELECT * FROM exercises WHERE session_id = ? ORDER BY sort_order, id', $sessionId);
    $sets = [];
    foreach (DB::all('SELECT s.* FROM sets s JOIN exercises e ON e.id = s.exercise_id WHERE e.session_id = ? ORDER BY s.set_number, s.id', $sessionId) as $set) $sets[$set['exercise_id']][] = $set;
    // `key` relie l'exercice à sa progression
    $session['exercises'] = array_map(fn($ex) => $ex + ['key' => exercise_key($ex['name']), 'sets' => $sets[$ex['id']] ?? []], $exercises);
    $session['done_exercises'] = count(array_filter($exercises, fn($ex) => $ex['done']));
    $session['total_exercises'] = count($exercises);
    return $session;
}

function own_session(Request $req): array
{
    return DB::get('SELECT * FROM sessions WHERE id = ? AND user_id = ?', $req->params->id, $req->userId) ?? throw new Refusal(404, 'Séance introuvable');
}

// Ajoute les exercices d'un programme et leurs séries. Un cardio a une durée à la place des séries.
function insert_exercises(int $sessionId, array $exercises): void
{
    foreach ($exercises as $order => $ex) {
        $sets = field($ex, 'sets') ?? [];
        $cardio = (int) field($ex, 'cardio_seconds') ?: null;
        $count = $cardio ? 0 : ((int) number(field($ex, 'nb_sets')) ?: count($sets) ?: 3);
        $exerciseId = DB::insert(
            'INSERT INTO exercises (session_id, name, muscle_group, nb_sets, rest_seconds, sort_order, cardio_seconds) VALUES (?,?,?,?,?,?,?)',
            $sessionId, clean_text(field($ex, 'name')) ?? 'Exercice', either(field($ex, 'muscle_group'), null), $count,
            number(field($ex, 'rest_seconds')) ?: 90, $order, $cardio
        );
        $rows = [];
        for ($i = 0; $i < $count; $i++) {
            $set = $sets[$i] ?? new stdClass();
            $weight = number(field($set, 'target_weight')) ?: 0;
            $rows[] = [$exerciseId, $i + 1, $weight, 0, either(field($set, 'target_reps'), null), $weight, 0];
        }
        if ($rows) DB::run('INSERT INTO sets (exercise_id, set_number, weight, reps, target_reps, target_weight, done) VALUES ?', new Rows($rows));
    }
}

// Copie une séance faite dans l'historique, puis remet le programme à zéro pour la prochaine fois
function save_to_history(array $session, int $userId, string $date, array $stats = []): int
{
    return DB::transaction(function () use ($session, $userId, $date, $stats) {
        $columns = [
            'user_id' => $userId, 'name' => $session['name'], 'date' => $date, 'notes' => $session['notes'] ?? '', 'is_template' => 0,
            'coach_link_id' => $session['coach_link_id'], 'coach_ref' => $session['coach_ref'], ...$stats,
        ];
        $id = DB::insert('INSERT INTO sessions (' . implode(', ', array_keys($columns)) . ') VALUES ?', new Rows([$columns]));
        foreach ($session['exercises'] as $ex) {
            $exerciseId = DB::insert(
                'INSERT INTO exercises (session_id, name, muscle_group, nb_sets, rest_seconds, sort_order, done, cardio_seconds, done_seconds) VALUES (?,?,?,?,?,?,?,?,?)',
                $id, $ex['name'], $ex['muscle_group'], $ex['nb_sets'], $ex['rest_seconds'], $ex['sort_order'], $ex['done'], $ex['cardio_seconds'], $ex['done_seconds']
            );
            if ($ex['sets']) {
                DB::run('INSERT INTO sets (exercise_id, set_number, weight, reps, rpe, target_reps, target_weight, done) VALUES ?', new Rows(array_map(
                    fn($set) => [$exerciseId, $set['set_number'], $set['weight'], $set['reps'], $set['rpe'], $set['target_reps'], $set['target_weight'], $set['done']], $ex['sets']
                )));
            }
        }
        reset_program($session['id']);
        return $id;
    });
}

function reset_program(int $sessionId): void
{
    DB::run('UPDATE exercises SET done = 0, done_seconds = 0 WHERE session_id = ?', $sessionId);
    DB::run('UPDATE sets s JOIN exercises e ON e.id = s.exercise_id SET s.done = 0, s.weight = s.target_weight, s.reps = 0 WHERE e.session_id = ?', $sessionId);
}

// Programmes permanents (is_template = 1), puis historique
Routes::add('GET', '/sessions', fn(Request $req) => array_map(fn($s) => [
    ...$s,
    'nb_exercises' => (int) $s['nb_exercises'], 'done_exercises' => (int) $s['done_exercises'], 'nb_cardio' => (int) $s['nb_cardio'],
    'cardio_seconds' => (int) $s['cardio_seconds'], 'nb_sets' => (int) $s['nb_sets'],
], DB::all(
    'SELECT s.*, c.nb_exercises, c.done_exercises, c.nb_cardio, c.cardio_seconds, n.nb_sets
     FROM sessions s
     LEFT JOIN (SELECT e.session_id, COUNT(*) AS nb_exercises, SUM(e.done <> 0) AS done_exercises, SUM(COALESCE(e.cardio_seconds, 0) > 0) AS nb_cardio, SUM(COALESCE(e.cardio_seconds, 0)) AS cardio_seconds
       FROM exercises e JOIN sessions o ON o.id = e.session_id WHERE o.user_id = ? GROUP BY e.session_id) c ON c.session_id = s.id
     LEFT JOIN (SELECT e.session_id, COUNT(*) AS nb_sets
       FROM sets st JOIN exercises e ON e.id = st.exercise_id JOIN sessions o ON o.id = e.session_id WHERE o.user_id = ? GROUP BY e.session_id) n ON n.session_id = s.id
     WHERE s.user_id = ? ORDER BY s.is_template DESC, s.created_at DESC, s.id DESC', $req->userId, $req->userId, $req->userId
)));

Routes::add('GET', '/sessions/:id([0-9]+)', fn(Request $req) => full_session($req->params->id, $req->userId) ?? throw new Refusal(404, 'Séance introuvable'), rules: [id_param()]);

// Progression de chaque exercice, calculée depuis les séances terminées
Routes::add('GET', '/sessions/progress', fn(Request $req) => summarize_progress(DB::all(
    'SELECT s.id AS session_id, s.date, e.name, e.muscle_group, st.weight, st.reps, st.target_reps, st.done
     FROM sessions s JOIN exercises e ON e.session_id = s.id JOIN sets st ON st.exercise_id = e.id
     WHERE s.user_id = ? AND s.is_template = 0
     ORDER BY s.date DESC, s.id DESC, e.sort_order, e.id, st.set_number', $req->userId
)));

Routes::add('POST', '/sessions', function (Request $req) {
    $b = $req->body;
    $id = DB::transaction(function () use ($b, $req) {
        $id = DB::insert('INSERT INTO sessions (user_id, name, date, notes, is_template) VALUES (?,?,?,?,1)', $req->userId, clean_text($b->name), today(), clean_text(field($b, 'notes'), 2000) ?? '');
        insert_exercises($id, field($b, 'exercises') ?? []);
        return $id;
    });
    return created(full_session($id, $req->userId));
}, rules: session_create_rules());

Routes::add('PUT', '/sessions/:id([0-9]+)', function (Request $req) {
    $b = $req->body;
    $session = own_session($req);
    // L'athlète note ses charges et ses répétitions, mais seul le coach change les exercices
    if ($session['coach_link_id']) throw new Refusal(403, 'Cette séance vient de ton coach : demande-lui de la modifier');
    DB::transaction(function () use ($b, $session) {
        DB::run('UPDATE sessions SET name = ?, notes = ? WHERE id = ?', clean_text(field($b, 'name')) ?? $session['name'], clean_text(field($b, 'notes'), 2000) ?? $session['notes'], $session['id']);
        if (property_exists($b, 'exercises')) {
            DB::run('DELETE FROM exercises WHERE session_id = ?', $session['id']); // les séries partent avec
            insert_exercises($session['id'], $b->exercises);
        }
    });
    return full_session($session['id'], $req->userId);
}, rules: [
    id_param(),
    body('name')->optional()->isString()->trim()->isLength(max: 255),
    body('notes')->optional()->isString()->isLength(max: 2000),
    ...exercise_rules(),
]);

// Coche un exercice, note la durée d'un cardio, ou pré-remplit le poids des séries qui restent
Routes::add('PUT', '/sessions/exercises/:exId', function (Request $req) {
    $b = $req->body;
    $id = $req->params->exId;
    $exercise = DB::get('SELECT e.* FROM exercises e JOIN sessions s ON s.id = e.session_id WHERE e.id = ? AND s.user_id = ?', $id, $req->userId);
    if (!$exercise) throw new Refusal(404, 'Exercice introuvable');
    if (property_exists($b, 'done')) DB::run('UPDATE exercises SET done = ? WHERE id = ?', truthy($b->done), $id);
    if (property_exists($b, 'done_seconds') && $exercise['cardio_seconds']) DB::run('UPDATE exercises SET done_seconds = ? WHERE id = ?', $b->done_seconds, $id);
    if (property_exists($b, 'default_weight')) {
        $weight = number($b->default_weight);
        DB::run('UPDATE sets SET target_weight = ?, weight = ? WHERE exercise_id = ? AND done = 0', $weight, $weight, $id);
    }
    return DB::get('SELECT * FROM exercises WHERE id = ?', $id) + ['sets' => DB::all('SELECT * FROM sets WHERE exercise_id = ? ORDER BY set_number', $id)];
}, rules: [
    id_param('exId'),
    body('done')->optional()->isBoolean(),
    body('default_weight')->optional()->isFloat(min: 0, max: 10000),
    body('done_seconds')->optional()->isInt(min: 0, max: 36000)->toInt(),
]);

Routes::add('PUT', '/sessions/sets/:setId', function (Request $req) {
    $b = $req->body;
    $set = DB::get('SELECT s.* FROM sets s JOIN exercises e ON e.id = s.exercise_id JOIN sessions se ON se.id = e.session_id WHERE s.id = ? AND se.user_id = ?', $req->params->setId, $req->userId);
    if (!$set) throw new Refusal(404, 'Série introuvable');
    DB::run(
        'UPDATE sets SET weight = ?, reps = ?, done = ?, target_reps = ?, target_weight = ? WHERE id = ?',
        field($b, 'weight', $set['weight']), field($b, 'reps', $set['reps']), property_exists($b, 'done') ? truthy($b->done) : $set['done'],
        field($b, 'target_reps', $set['target_reps']), field($b, 'target_weight', $set['target_weight']), $set['id']
    );
    return DB::get('SELECT * FROM sets WHERE id = ?', $set['id']);
}, rules: [
    id_param('setId'),
    body('weight', 'target_weight')->optional()->isFloat(min: 0, max: 10000),
    body('reps')->optional()->isInt(min: 0, max: 10000),
    body('done')->optional()->isBoolean(),
    body('target_reps')->optional('null')->isString()->isLength(max: 20),
]);

Routes::add('POST', '/sessions/:id([0-9]+)/reset', function (Request $req) {
    $session = own_session($req);
    reset_program($session['id']);
    return full_session($session['id'], $req->userId);
}, rules: [id_param()]);

// Terminer une séance sans chronomètre : copie datée dans l'historique
Routes::add('POST', '/sessions/:id([0-9]+)/complete', function (Request $req) {
    $session = full_session($req->params->id, $req->userId) ?? throw new Refusal(404, 'Séance introuvable');
    $id = save_to_history($session, $req->userId, date_or_today(field($req->body, 'date')));
    return created(full_session($id, $req->userId));
}, rules: [id_param()]);

// ---------- LIBRAIRIE ----------
// Exercices fournis (user_id = 0) et ceux créés par l'utilisateur
Routes::add('GET', '/sessions/library', fn(Request $req) => DB::all('SELECT * FROM exercise_library WHERE user_id = 0 OR user_id = ? ORDER BY muscle_group, name', $req->userId));

Routes::add('GET', '/sessions/library/search', function (Request $req) {
    $query = mb_substr(js_trim(text(field($req->query, 'q'))), 0, 100);
    if ($query === '') return [];
    $column = match (field($req->query, 'field')) { 'muscle' => 'muscle_group', 'category' => 'category', default => 'name' };
    return DB::all("SELECT * FROM exercise_library WHERE (user_id = 0 OR user_id = ?) AND $column LIKE ? ORDER BY muscle_group, name LIMIT 30", $req->userId, '%' . escape_like($query) . '%');
});

Routes::add('POST', '/sessions/library', function (Request $req) {
    $b = $req->body;
    if (DB::get('SELECT id FROM exercise_library WHERE user_id = ? AND name = ?', $req->userId, $b->name)) throw new Refusal(409, 'Cet exercice existe déjà dans ta librairie');
    $id = DB::insert('INSERT INTO exercise_library (user_id, name, muscle_group, category, description, rest_seconds) VALUES (?,?,?,?,?,?)', $req->userId, $b->name,
        either(field($b, 'muscle_group'), null), either(field($b, 'category'), null), either(field($b, 'description'), null), number(field($b, 'rest_seconds')) ?: 90);
    return created(DB::get('SELECT * FROM exercise_library WHERE id = ?', $id));
}, rules: [
    body('name')->isString()->trim()->notEmpty()->isLength(max: 255),
    body('muscle_group', 'category')->optional('null')->isString()->isLength(max: 100),
    body('description')->optional('null')->isString()->isLength(max: 2000),
    body('rest_seconds')->optional('null')->isFloat(min: 0, max: 3600),
]);

// ---------- SÉANCE EN COURS ----------
Routes::add('POST', '/sessions/:id([0-9]+)/start', function (Request $req) {
    $session = own_session($req);
    if (!$session['is_template']) throw new Refusal(400, 'Seul un programme permanent peut être démarré');
    DB::run('INSERT INTO active_sessions (user_id, session_id) VALUES (?,?) ON DUPLICATE KEY UPDATE session_id = VALUES(session_id), started_at = NOW(), ended_at = NULL', $req->userId, $session['id']);
    return created(['active' => DB::get('SELECT * FROM active_sessions WHERE user_id = ?', $req->userId), 'session' => full_session($session['id'], $req->userId)]);
}, rules: [id_param()]);

Routes::add('GET', '/sessions/active', function (Request $req) {
    $active = DB::get('SELECT * FROM active_sessions WHERE user_id = ?', $req->userId);
    return $active ? ['active' => $active, 'session' => full_session($active['session_id'], $req->userId)] : ['active' => null];
});

// Terminer la séance en cours : durée, volume (poids × répétitions des séries faites), séries, répétitions
Routes::add('POST', '/sessions/:id([0-9]+)/finish', function (Request $req) {
    $active = DB::get('SELECT TIMESTAMPDIFF(SECOND, started_at, NOW()) AS seconds FROM active_sessions WHERE user_id = ? AND session_id = ?', $req->userId, $req->params->id);
    if (!$active) throw new Refusal(404, 'Aucune séance active');
    $session = full_session($req->params->id, $req->userId) ?? throw new Refusal(404, 'Séance introuvable');
    $done = array_filter(array_merge(...array_column($session['exercises'], 'sets')), fn($set) => $set['done']);
    $stats = [
        'duration_min' => max(1, js_round($active['seconds'] / 60)),
        'volume' => array_sum(array_map(fn($set) => ($set['weight'] ?? 0) * ($set['reps'] ?? 0), $done)),
        'total_sets' => count($done),
        'total_reps' => array_sum(array_column($done, 'reps')),
    ];
    $id = save_to_history($session, $req->userId, today(), $stats);
    DB::run('DELETE FROM active_sessions WHERE user_id = ? AND session_id = ?', $req->userId, $session['id']);
    return created(['history' => full_session($id, $req->userId), 'summary' => ['volume' => js_round($stats['volume'])] + $stats]);
}, rules: [id_param()]);

// Abandonner la séance en cours sans l'enregistrer
Routes::add('DELETE', '/sessions/active', function (Request $req) {
    DB::run('DELETE FROM active_sessions WHERE user_id = ?', $req->userId);
    return ['success' => true];
});

Routes::add('DELETE', '/sessions/:id([0-9]+)', fn(Request $req) => delete_own('sessions', $req->params->id, $req->userId, 'Séance introuvable'));
