<?php
/* ============================================
   AGOGE - Tâches de fond : rappels (chaque minute) et sauvegarde de la base (chaque nuit)
   ============================================ */
declare(strict_types=1);

final class Reminders
{
    private const GRACE_MINUTES = 5; // un serveur occupé ne fait pas perdre un rappel
    private const WATER_FROM = 9 * 60;
    private const WATER_TO = 20 * 60;

    public static function isTimeZone(mixed $value): bool
    {
        if (!is_string($value) || !preg_match('#^[A-Za-z0-9_+/-]+$#D', $value)) return false;
        return in_array(strtolower($value), array_map('strtolower', DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC)), true);
    }

    private static function minutes(?string $time): ?int
    {
        return preg_match('/^(\d{2}):(\d{2})$/D', (string) $time, $m) ? $m[1] * 60 + $m[2] : null;
    }

    // Date, jour de la semaine (1 = lundi) et minute de la journée dans un fuseau
    public static function localTime(DateTimeImmutable $now, string $zone): array
    {
        $local = $now->setTimezone(new DateTimeZone($zone));
        return ['date' => $local->format('Y-m-d'), 'weekday' => (int) $local->format('N'), 'minutes' => $local->format('G') * 60 + (int) $local->format('i')];
    }

    // Rappels à envoyer maintenant : [genre, créneau]. Le créneau sert à n'envoyer qu'une fois.
    public static function due(array $settings, array $time): array
    {
        ['date' => $date, 'weekday' => $weekday, 'minutes' => $minutes] = $time;
        $on = fn(string $key) => !empty($settings["{$key}_enabled"]);
        $isNow = fn(?int $at) => $at !== null && $minutes >= $at && $minutes < $at + self::GRACE_MINUTES;
        $due = [];
        $workout = self::minutes($settings['workout_time'] ?? null);
        if ($on('workout') && in_array((string) $weekday, explode(',', (string) ($settings['workout_days'] ?? '')), true) && $isNow($workout)) $due[] = ['workout', "$date $workout"];
        $meal = self::minutes($settings['meal_time'] ?? null);
        if ($on('meal') && $isNow($meal)) $due[] = ['meal', "$date $meal"];
        $weigh = self::minutes($settings['weigh_time'] ?? null);
        if ($on('weigh') && (int) ($settings['weigh_day'] ?? 0) === $weekday && $isNow($weigh)) $due[] = ['weigh', "$date $weigh"];
        $interval = (int) ($settings['hydration_interval'] ?? 0);
        if ($on('hydration') && $interval >= 30 && $minutes >= self::WATER_FROM && $minutes < self::WATER_TO + self::GRACE_MINUTES) {
            $at = $minutes - ($minutes - self::WATER_FROM) % $interval;
            if ($at <= self::WATER_TO && $isNow($at)) $due[] = ['hydration', "$date $at"];
        }
        return $due;
    }

    // Le message à envoyer, ou null si c'est déjà fait aujourd'hui
    private static function message(string $kind, int $userId, string $date): ?array
    {
        $done = fn(string $table, string $more = '') => (bool) DB::get("SELECT 1 FROM $table WHERE user_id = ? AND date = ? $more LIMIT 1", $userId, $date);
        switch ($kind) {
            case 'workout':
                return $done('sessions', 'AND is_template = 0') ? null
                    : ['title' => "C'est l'heure de ta séance", 'body' => 'Ouvre ton programme et lance la première série.', 'url' => '/#/seances'];
            case 'meal':
                return $done('food_entries') ? null
                    : ['title' => "Ton journal est vide aujourd'hui", 'body' => 'Note tes repas, ou copie ceux d’hier.', 'url' => '/#/alimentation'];
            case 'weigh':
                return $done('weight_entries') ? null
                    : ['title' => 'Jour de pesée', 'body' => 'De préférence à jeun, comme les autres fois.', 'url' => '/#/physique'];
            default:
                $target = DB::get('SELECT water_goal FROM goals WHERE user_id = ?', $userId)['water_goal'] ?? 0 ?: 2500;
                $total = (int) DB::get('SELECT COALESCE(SUM(amount_ml), 0) AS total FROM water_entries WHERE user_id = ? AND date = ?', $userId, $date)['total'];
                $litres = fn(int $ml) => rtrim(rtrim(number_format($ml / 1000, 2, ',', ''), '0'), ',');
                return $total >= $target ? null
                    : ['title' => 'Pense à boire', 'body' => "{$litres($total)} l sur {$litres($target)} l aujourd'hui.", 'url' => '/#/alimentation'];
        }
    }

    public static function tick(?DateTimeImmutable $now = null): int
    {
        $now ??= new DateTimeImmutable();
        $users = DB::all(
            'SELECT n.* FROM notification_settings n
             WHERE (n.workout_enabled OR n.meal_enabled OR n.weigh_enabled OR n.hydration_enabled)
               AND EXISTS (SELECT 1 FROM push_subscriptions p WHERE p.user_id = n.user_id)'
        );
        $sent = 0;
        foreach ($users as $settings) {
            try {
                $local = self::localTime($now, $settings['timezone'] ?: 'Europe/Paris');
                foreach (self::due($settings, $local) as [$kind, $slot]) {
                    // La base garantit un seul envoi par créneau, même si deux tâches se croisent
                    if (!DB::run('INSERT IGNORE INTO reminders_sent (user_id, kind, slot) VALUES (?,?,?)', $settings['user_id'], $kind, $slot)) continue;
                    $message = self::message($kind, $settings['user_id'], $local['date']);
                    if ($message) $sent += Push::send($settings['user_id'], $message + ['tag' => $kind]);
                }
            } catch (Throwable $e) {
                log_error("rappels de l'utilisateur {$settings['user_id']}", $e);
            }
        }
        return $sent;
    }
}

// Un fichier par jour : une instruction SQL par ligne, compressée. Même format que la version Node.
final class Backup
{
    private const KEEP = 14;
    private const NIGHT_HOUR = 3;
    private const BATCH_SIZE = 500 * 1000; // taille d'une instruction INSERT
    private const DAILY = '/^agoge-\d{4}-\d{2}-\d{2}\.sql\.gz$/D';
    private const LAST_STATEMENT = 'SET FOREIGN_KEY_CHECKS = 1;';
    // Des milliers de produits importés qu'un script sait recréer, et des données qui ne durent pas
    private const SKIPPED = ['aliments', 'rate_limits', 'app_cache'];

    public static function folder(): string
    {
        return env('BACKUP_DIR', __DIR__ . '/backups');
    }

    public static function labelled(string $label): string
    {
        return "agoge-$label-" . date('Y-m-d-H-i-s') . '.sql.gz';
    }

    private static function tables(PDO $pdo): array
    {
        $tables = $pdo->query("SHOW FULL TABLES WHERE Table_type = 'BASE TABLE'")->fetchAll(PDO::FETCH_COLUMN);
        return array_values(array_diff($tables, self::SKIPPED));
    }

    private static function dump(PDO $pdo): Generator
    {
        yield "SET NAMES utf8mb4;\nSET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO';\nSET FOREIGN_KEY_CHECKS = 0;\n";
        foreach (self::tables($pdo) as $table) {
            $create = $pdo->query("SHOW CREATE TABLE `$table`")->fetchAll(PDO::FETCH_NUM)[0][1];
            yield "DROP TABLE IF EXISTS `$table`;\n" . preg_replace('/\n\s*/', ' ', $create) . ";\n";
            $binary = [];
            foreach ($pdo->query("SHOW COLUMNS FROM `$table`")->fetchAll() as $column) $binary[$column['Field']] = preg_match('/blob|binary/i', $column['Type']) === 1;
            $start = "INSERT INTO `$table` (`" . implode('`,`', array_keys($binary)) . '`) VALUES ';
            $insert = '';
            foreach ($pdo->query("SELECT * FROM `$table`") as $row) {
                $values = [];
                foreach ($row as $name => $value) {
                    $values[] = match (true) {
                        $value === null => 'NULL',
                        $binary[$name] => "X'" . bin2hex($value) . "'",
                        is_int($value), is_float($value) => json_encode($value),
                        default => $pdo->quote($value),
                    };
                }
                $insert .= ($insert === '' ? $start : ',') . '(' . implode(',', $values) . ')';
                if (strlen($insert) > self::BATCH_SIZE) {
                    yield "$insert;\n";
                    $insert = '';
                }
            }
            if ($insert !== '') yield "$insert;\n";
        }
        yield self::LAST_STATEMENT . "\n";
    }

    // Écrit la sauvegarde et rend son chemin. Le nom définitif n'apparaît qu'une fois le fichier complet.
    public static function save(?string $name = null): string
    {
        $folder = self::folder();
        if (!is_dir($folder)) mkdir($folder, 0700, true);
        $target = "$folder/" . ($name ?? 'agoge-' . date('Y-m-d') . '.sql.gz');
        $partial = "$target.partiel";
        $file = gzopen($partial, 'wb6') ?: throw new RuntimeException('Écriture de la sauvegarde impossible');
        chmod($partial, 0600);
        // Connexion à part, qui lit les lignes une à une : les photos ne tiendraient pas en mémoire
        $pdo = DB::connect(buffered: false);
        // Une image de la base à un instant donné, même si quelqu'un écrit pendant la copie
        $pdo->exec('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        $pdo->exec('START TRANSACTION WITH CONSISTENT SNAPSHOT');
        foreach (self::dump($pdo) as $part) {
            if (gzwrite($file, $part) !== strlen($part)) throw new RuntimeException('Plus de place pour la sauvegarde');
        }
        if (!gzclose($file)) throw new RuntimeException('Écriture de la sauvegarde impossible');
        rename($partial, $target);
        return $target;
    }

    // Garde les 14 dernières sauvegardes quotidiennes ; les autres fichiers ne sont jamais touchés
    public static function prune(): void
    {
        $files = array_values(preg_grep(self::DAILY, scandir(self::folder())));
        sort($files);
        foreach (array_slice($files, 0, -self::KEEP) as $name) unlink(self::folder() . "/$name");
    }

    private static function statements(string $path): Generator
    {
        $file = gzopen($path, 'rb') ?: throw new RuntimeException('Fichier introuvable');
        while (($line = gzgets($file)) !== false) yield rtrim($line, "\n");
        gzclose($file);
    }

    // Remplace le contenu de la base par celui d'une sauvegarde. L'état actuel est sauvegardé avant.
    public static function restore(string $path): string
    {
        $last = '';
        foreach (self::statements($path) as $statement) $last = $statement;
        if ($last !== self::LAST_STATEMENT) throw new RuntimeException('Ce fichier est incomplet ou ne vient pas d’Agoge');

        $previous = self::save(self::labelled('avant-restauration'));
        $pdo = DB::connect();
        $pdo->exec('SET FOREIGN_KEY_CHECKS = 0');
        foreach (self::tables($pdo) as $table) $pdo->exec("DROP TABLE `$table`");
        foreach (self::statements($path) as $statement) $pdo->exec($statement);
        Schema::init(); // une sauvegarde ancienne peut précéder une évolution des tables
        return $previous;
    }

    // Une fois par jour, à partir de 3 h
    public static function nightly(): void
    {
        if ((int) date('G') < self::NIGHT_HOUR || is_file(self::folder() . '/agoge-' . date('Y-m-d') . '.sql.gz')) return;
        self::save();
        self::prune();
    }
}

// Sans tâche cron, les visites font le travail : au plus une fois par minute, après la réponse
function jobs_late(): bool
{
    $mark = jobs_mark();
    clearstatcache(true, $mark);
    return is_production() && (int) @filemtime($mark) < time() - 90;
}

function jobs_mark(): string
{
    return env('STATE_DIR', __DIR__ . '/etat') . '/taches';
}

// Appelé chaque minute par la tâche cron de l'hébergeur
function run_jobs(): void
{
    if (!is_dir(dirname(jobs_mark()))) @mkdir(dirname(jobs_mark()), 0700, true);
    @touch(jobs_mark());
    // Une sauvegarde longue ne doit pas être lancée deux fois
    $free = fn(string $name) => (int) DB::get('SELECT GET_LOCK(?, 0) AS free', 'agoge ' . env('DB_NAME') . " $name")['free'] === 1;
    foreach ([
        'rappels' => fn() => Reminders::tick(),
        'ménage' => function () {
            DB::run('DELETE FROM reminders_sent WHERE sent_at < DATE_SUB(NOW(), INTERVAL 3 DAY)');
            DB::run('DELETE FROM rate_limits WHERE expires_at < ?', time());
            DB::run('DELETE FROM app_cache WHERE expires_at < ?', time());
            $extra = DB::get('SELECT COUNT(*) AS count FROM app_cache')['count'] - 1000;
            if ($extra > 0) DB::run('DELETE FROM app_cache ORDER BY expires_at LIMIT ?', $extra);
        },
        'sauvegarde' => fn() => $free('sauvegarde') && Backup::nightly(),
    ] as $name => $job) {
        try {
            $job();
        } catch (Throwable $e) {
            log_error($name, $e);
        }
    }
}
