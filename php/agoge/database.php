<?php
/* ============================================
   AGOGE - Connexion MySQL
   ============================================ */
declare(strict_types=1);

// Une liste de valeurs pour `IN (?)`
final class Values
{
    public function __construct(public array $list)
    {
    }
}

// Plusieurs lignes pour `VALUES ?`
final class Rows
{
    public function __construct(public array $rows)
    {
    }
}

// Des octets (photo, message chiffré)
final class Bytes
{
    public function __construct(public string $data)
    {
    }
}

final class DB
{
    private static ?PDO $pdo = null;

    public static function pdo(): PDO
    {
        return self::$pdo ??= self::connect();
    }

    public static function connect(bool $buffered = true): PDO
    {
        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => true, // une seule demande au serveur par requête ; PDO protège chaque valeur
            PDO::ATTR_TIMEOUT => 10,
            PDO::MYSQL_ATTR_FOUND_ROWS => true, // compte les lignes trouvées, même si rien ne change
            PDO::MYSQL_ATTR_MULTI_STATEMENTS => false,
            PDO::MYSQL_ATTR_USE_BUFFERED_QUERY => $buffered,
        ];
        if (in_array(env('DB_SSL'), ['true', '1'], true)) {
            $options[PDO::MYSQL_ATTR_SSL_CA] = '';
            $options[PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT] = false;
        }
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', env('DB_HOST', 'localhost'), (int) env('DB_PORT', '3306'), env('DB_NAME', 'agoge'));
        $pdo = new PDO($dsn, env('DB_USER', 'root'), env('DB_PASSWORD'), $options);
        $pdo->exec('SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci');
        return $pdo;
    }

    public static function close(): void
    {
        self::$pdo = null;
    }

    private static function query(string $sql, array $params): PDOStatement
    {
        $values = [];
        $next = 0;
        $sql = preg_replace_callback('/\?/', function () use ($params, &$values, &$next) {
            $value = $params[$next++];
            if ($value instanceof Values) {
                array_push($values, ...$value->list);
                return implode(',', array_fill(0, count($value->list), '?'));
            }
            if ($value instanceof Rows) {
                foreach ($value->rows as $row) array_push($values, ...array_values($row));
                return implode(',', array_map(fn($row) => '(' . implode(',', array_fill(0, count($row), '?')) . ')', $value->rows));
            }
            $values[] = $value;
            return '?';
        }, $sql);

        $statement = self::pdo()->prepare($sql);
        foreach ($values as $i => $value) {
            [$value, $type] = match (true) {
                $value === null, $value instanceof Missing => [null, PDO::PARAM_NULL],
                is_int($value) => [$value, PDO::PARAM_INT],
                is_bool($value) => [(int) $value, PDO::PARAM_INT],
                $value instanceof Bytes => [$value->data, PDO::PARAM_LOB],
                // Un objet ou une liste venus du navigateur restent un texte, jamais un morceau de requête
                default => [text($value), PDO::PARAM_STR],
            };
            $statement->bindValue($i + 1, $value, $type);
        }
        $statement->execute();
        return $statement;
    }

    public static function get(string $sql, mixed ...$params): ?array
    {
        $statement = self::query($sql, $params);
        $row = $statement->fetch();
        $statement->closeCursor();
        return $row ?: null;
    }

    public static function all(string $sql, mixed ...$params): array
    {
        return self::query($sql, $params)->fetchAll();
    }

    // Nombre de lignes concernées
    public static function run(string $sql, mixed ...$params): int
    {
        return self::query($sql, $params)->rowCount();
    }

    // Numéro de la ligne ajoutée
    public static function insert(string $sql, mixed ...$params): int
    {
        self::query($sql, $params);
        return (int) self::pdo()->lastInsertId();
    }

    // Tout ou rien : si `task` échoue, la base reste comme avant
    public static function transaction(callable $task): mixed
    {
        self::pdo()->beginTransaction();
        try {
            $result = $task();
            self::pdo()->commit();
            return $result;
        } catch (Throwable $e) {
            if (self::pdo()->inTransaction()) self::pdo()->rollBack();
            throw $e;
        }
    }
}
