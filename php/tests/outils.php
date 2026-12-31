<?php
/* Accès direct au code PHP, pour adaptateur.js : une commande, ses arguments en JSON, un résultat en JSON */
require __DIR__ . '/../agoge/app.php';
$args = json_decode($argv[2] ?? '[]', true);
try {
    $result = match ($argv[1]) {
        'init' => Schema::init(),
        'routes' => array_map(fn($route) => [$route['method'], $route['path']], Routes::$all),
        'strong' => is_strong($args[0]),
        'save' => Backup::save(...$args),
        'prune' => Backup::prune(),
        'restore' => Backup::restore($args[0]),
        'tick' => (function () use ($args) {
            $sent = [];
            Push::$transport = function (array $rows, array $message) use (&$sent, $args) {
                foreach ($rows as $row) $sent[] = [$row['endpoint'], $message];
                return array_map(fn() => $args[1], $rows);
            };
            Reminders::tick(new DateTimeImmutable($args[0]));
            return $sent;
        })(),
    };
    echo json_encode($result, JSON_THROW_ON_ERROR);
} catch (Throwable $e) {
    fwrite(STDERR, $e->getMessage() . ' ' . $e->getFile() . ':' . $e->getLine());
    exit(1);
}
