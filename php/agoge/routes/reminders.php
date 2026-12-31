<?php
/* Réglage des rappels et appareils abonnés */
declare(strict_types=1);

const REMINDER_DEFAULTS = [
    'workout_enabled' => 0, 'workout_time' => '18:00', 'workout_days' => '1,3,5',
    'meal_enabled' => 0, 'meal_time' => '20:30',
    'weigh_enabled' => 0, 'weigh_time' => '08:00', 'weigh_day' => 1,
    'hydration_enabled' => 0, 'hydration_interval' => 120,
];

Routes::add('GET', '/reminders', function (Request $req) {
    $row = DB::get('SELECT * FROM notification_settings WHERE user_id = ?', $req->userId);
    $settings = [];
    foreach (REMINDER_DEFAULTS as $key => $default) $settings[$key] = $row[$key] ?? $default;
    return ['settings' => $settings, 'public_key' => Push::keys()['publicKey']];
});

Routes::add('PUT', '/reminders', function (Request $req) {
    $fields = [...array_keys(REMINDER_DEFAULTS), 'timezone'];
    DB::run(
        'INSERT INTO notification_settings (user_id, ' . implode(', ', $fields) . ') VALUES (?' . str_repeat(', ?', count($fields)) . ')
         ON DUPLICATE KEY UPDATE ' . implode(', ', array_map(fn($key) => "$key = VALUES($key)", $fields)),
        $req->userId, ...array_map(fn($key) => $req->body->$key, $fields)
    );
    return ['success' => true];
}, error: 'Vérifie les heures des rappels', rules: [
    body('workout_enabled', 'meal_enabled', 'weigh_enabled', 'hydration_enabled')->isBoolean()->toBoolean(),
    body('workout_time', 'meal_time', 'weigh_time')->matches('/^([01][0-9]|2[0-3]):[0-5][0-9]$/D'),
    body('workout_days')->matches('/^([1-7](,[1-7]){0,6})?$/D')->change(fn($value) => text($value)),
    body('weigh_day')->isInt(min: 1, max: 7)->toInt(),
    body('hydration_interval')->isIn(['60', '120', '180'])->toInt(),
    body('timezone')->isString()->isLength(max: 64)->custom([Reminders::class, 'isTimeZone']),
]);

function endpoint_rule(): Rule
{
    return body('endpoint')->isString()->isLength(max: 1000)->custom([Push::class, 'isEndpoint']);
}

Routes::add('POST', '/reminders/subscribe', function (Request $req) {
    Push::subscribe($req->userId, $req->body);
    return created(['success' => true]);
}, error: 'Cet appareil ne peut pas recevoir de notification', rules: [
    endpoint_rule(),
    body('keys.p256dh', 'keys.auth')->isString()->isLength(10, 200)->matches('#^[A-Za-z0-9_+/=-]+$#D'),
]);

Routes::add('POST', '/reminders/unsubscribe', function (Request $req) {
    DB::run('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?', $req->userId, hash('sha256', $req->body->endpoint));
    return ['success' => true];
}, error: 'Appareil inconnu', rules: [endpoint_rule()]);

Routes::add('POST', '/reminders/test', function (Request $req) {
    $count = Push::send($req->userId, ['title' => 'Agoge', 'body' => 'Les rappels marchent sur cet appareil.', 'url' => '/#/profil', 'tag' => 'test']);
    if (!$count) throw new Refusal(502, "La notification n'est pas partie. Désactive puis réactive les rappels.");
    return ['count' => $count];
}, limits: ['testPush']);
