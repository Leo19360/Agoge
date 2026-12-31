<?php
/* Serveur d'essai : php -S 127.0.0.1:PORT -t public php/tests/routeur.php
   Les notifications ne partent pas : elles sont écrites dans le fichier PUSH_LOG. */
$file = realpath($_SERVER['DOCUMENT_ROOT'] . rawurldecode(explode('?', $_SERVER['REQUEST_URI'], 2)[0]));
if ($file && is_file($file) && str_starts_with($file, realpath($_SERVER['DOCUMENT_ROOT']) . '/') && basename($file) !== 'index.html') return false;
require __DIR__ . '/../agoge/app.php';
if (getenv('PUSH_LOG')) {
    Push::$transport = function (array $rows, array $message): array {
        foreach ($rows as $row) file_put_contents(getenv('PUSH_LOG'), to_json(['endpoint' => $row['endpoint'], 'userId' => $row['user_id'], 'message' => $message]) . "\n", FILE_APPEND);
        return array_map(fn() => 201, $rows);
    };
}
run_site($_SERVER['DOCUMENT_ROOT']);
