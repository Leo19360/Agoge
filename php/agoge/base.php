<?php
/* ============================================
   AGOGE - Outils communs : réglages, requête, réponse, routes
   La version PHP répond exactement comme server/ (Node), avec la même base de données.
   ============================================ */
declare(strict_types=1);

ini_set('display_errors', '0');
ini_set('log_errors', '1');
ini_set('serialize_precision', '-1'); // sinon 0,1 partirait en 0.10000000000000001
error_reporting(E_ALL);
set_error_handler(function (int $level, string $message, string $file, int $line): bool {
    if (!(error_reporting() & $level)) return false;
    throw new ErrorException($message, 0, $level, $file, $line);
});

// ---------- RÉGLAGES ----------
// config.php rend un tableau (voir config.exemple.php). Un réglage absent est lu dans l'environnement.
function env(string $name, string $default = ''): string
{
    static $settings = null;
    if ($settings === null) {
        $file = getenv('AGOGE_CONFIG') ?: __DIR__ . '/config.php';
        $settings = is_file($file) ? (array) require $file : [];
    }
    $value = trim((string) ($settings[$name] ?? (getenv($name) ?: '')));
    return $value !== '' ? $value : $default;
}

date_default_timezone_set(env('TIMEZONE', 'Europe/Paris'));

function is_production(): bool
{
    return env('NODE_ENV', 'production') === 'production';
}

function app_url(): string
{
    return rtrim(env('APP_URL'), '/');
}

function data_file(string $name): array
{
    $folder = is_dir(__DIR__ . '/data') ? __DIR__ . '/data' : __DIR__ . '/../../data';
    return json_decode(file_get_contents("$folder/$name"), true, 64, JSON_THROW_ON_ERROR);
}

// Seul le type de l'erreur et son emplacement : le message d'une erreur SQL peut contenir une donnée personnelle
function log_error(string $where, Throwable $e): void
{
    $detail = $e instanceof PDOException ? 'SQL ' . $e->getCode() : $e->getMessage();
    error_log(sprintf('Agoge, %s : %s (%s:%d)', $where, $detail, basename($e->getFile()), $e->getLine()));
}

// ---------- VALEURS VENUES DU NAVIGATEUR ----------
// Un objet JSON reste un stdClass, une liste reste un tableau. Un champ absent vaut Missing.
enum Missing
{
    case Value;
}

function field(object $source, string $name, mixed $default = null): mixed
{
    return property_exists($source, $name) ? $source->$name : $default;
}

// Vrai au sens de JavaScript : "0" est un texte rempli
function truthy(mixed $value): bool
{
    return $value === '0' || $value === [] || (!$value instanceof Missing && (bool) $value && !(is_float($value) && is_nan($value)));
}

function either(mixed $value, mixed $default): mixed
{
    return truthy($value) ? $value : $default;
}

function text(mixed $value): string
{
    return match (true) {
        $value === null, $value instanceof Missing => '',
        is_bool($value) => $value ? 'true' : 'false',
        is_float($value) => (string) json_encode($value),
        is_array($value) => implode(',', array_map('text', $value)),
        is_object($value) => '[object Object]',
        default => (string) $value,
    };
}

// Number() de JavaScript, null quand ce n'est pas un nombre
function number(mixed $value): int|float|null
{
    if (is_int($value) || is_float($value)) return is_float($value) && !is_finite($value) ? null : $value;
    if ($value === null || $value === '') return 0;
    if (is_bool($value)) return (int) $value;
    return is_string($value) && is_numeric(trim($value)) && is_finite((float) $value) ? $value + 0 : null;
}

function safe_number(mixed $value, int|float $default = 0): int|float
{
    return number($value) ?? $default;
}

function parse_int(mixed $value): ?int
{
    return preg_match('/^\s*([+-]?\d+)/', text($value), $m) ? (int) $m[1] : null;
}

function parse_float(mixed $value): ?float
{
    return preg_match('/^\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/i', text($value), $m) ? (float) $m[1] : null;
}

// Math.round, puis Number(x.toFixed(n))
function js_round(int|float $value): int|float
{
    $rounded = floor($value + 0.5);
    return abs($rounded) < PHP_INT_MAX ? (int) $rounded : $rounded;
}

function to_fixed(int|float $value, int $digits = 2): float
{
    return (float) sprintf("%.{$digits}F", $value);
}

function clean_text(mixed $value, int $max = 255): ?string
{
    if ($value === null || $value instanceof Missing) return null;
    $text = preg_replace('/[\s\x{FEFF}]+/u', ' ', js_trim(text($value)));
    return $text === '' ? null : mb_substr($text, 0, $max);
}

function js_trim(string $value): string
{
    return preg_replace('/^[\s\x{FEFF}]+|[\s\x{FEFF}]+$/u', '', $value);
}

function positive_int(mixed $value, int $min = 1, int $max = 1000000): ?int
{
    $number = number($value);
    return $number !== null && floor($number) == $number && $number >= $min && $number <= $max ? (int) $number : null;
}

function valid_date(mixed $value): ?string
{
    $text = is_string($value) ? trim($value) : '';
    if (!preg_match('/^(\d{4})-(\d{2})-(\d{2})$/D', $text, $m)) return null;
    // Comme new Date() : le 31 février est accepté, le 32 non
    return $m[2] >= 1 && $m[2] <= 12 && $m[3] >= 1 && $m[3] <= 31 ? $text : null;
}

function today(): string
{
    return gmdate('Y-m-d');
}

function date_or_today(mixed $value): string
{
    return valid_date($value) ?? today();
}

function days_before(string $date, int $count): string
{
    return gmdate('Y-m-d', strtotime("$date 00:00:00 UTC") - $count * 86400);
}

function escape_like(string $value): string
{
    return addcslashes($value, '\\%_');
}

function base64url(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function base64url_decode(string $text): string
{
    return (string) base64_decode(strtr($text, '-_', '+/'));
}

// ---------- REQUÊTE ----------
final class Request
{
    public string $method;
    public string $path;
    public string $ip;
    public object $body;
    public object $query;
    public object $params;
    public int $userId = 0;

    public function __construct()
    {
        $this->method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        $this->path = explode('?', $_SERVER['REQUEST_URI'] ?? '/', 2)[0];
        $this->ip = client_ip();
        $this->body = new stdClass();
        $this->params = new stdClass();
        $this->query = (object) array_map(fn($value) => is_string($value) ? mb_scrub($value) : $value, $_GET);
    }

    public function header(string $name): string
    {
        return (string) ($_SERVER['HTTP_' . strtoupper(strtr($name, '-', '_'))] ?? '');
    }

    // La plus grosse requête en JSON est la photo de profil, limitée à 1 Mo
    public function readJson(): void
    {
        $type = strtolower(trim(explode(';', (string) ($_SERVER['CONTENT_TYPE'] ?? ''))[0]));
        if ($type === 'multipart/form-data') {
            $this->body = (object) $_POST;
            return;
        }
        if ($type !== 'application/json') return;
        $limit = 1500 * 1024;
        if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $limit) throw new Refusal(413, 'Envoi trop lourd');
        $raw = (string) file_get_contents('php://input', false, null, 0, $limit + 1);
        if (strlen($raw) > $limit) throw new Refusal(413, 'Envoi trop lourd');
        if ($raw === '') return;
        $body = json_decode($raw);
        if (!is_object($body) && !is_array($body)) throw new Refusal(400, 'Demande invalide');
        if (is_object($body)) $this->body = $body;
    }
}

// Les adresses de Cloudflare (https://www.cloudflare.com/ips/). Elles seules peuvent dire qui est le vrai visiteur.
const CLOUDFLARE = [
    '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18',
    '190.93.240.0/20', '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13',
    '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22', '2400:cb00::/32', '2606:4700::/32', '2803:f800::/32',
    '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32',
];

function ip_in(string $ip, string $range): bool
{
    [$network, $bits] = explode('/', $range);
    $address = @inet_pton($ip);
    $network = inet_pton($network);
    if ($address === false || strlen($address) !== strlen($network)) return false;
    $bytes = intdiv((int) $bits, 8);
    $rest = (int) $bits % 8;
    if (strncmp($address, $network, $bytes) !== 0) return false;
    return !$rest || (ord($address[$bytes]) >> (8 - $rest)) === (ord($network[$bytes]) >> (8 - $rest));
}

function from_cloudflare(): bool
{
    static $answer = null;
    return $answer ??= (bool) array_filter(CLOUDFLARE, fn($range) => ip_in((string) ($_SERVER['REMOTE_ADDR'] ?? ''), $range));
}

function client_ip(): string
{
    $direct = (string) ($_SERVER['REMOTE_ADDR'] ?? '');
    $claimed = '';
    if (from_cloudflare()) $claimed = (string) ($_SERVER['HTTP_CF_CONNECTING_IP'] ?? '');
    // Essais sur un ordinateur, derrière un proxy local
    elseif (env('TRUST_PROXY') === '1') $claimed = trim((string) array_slice(explode(',', (string) ($_SERVER['HTTP_X_FORWARDED_FOR'] ?? '')), -1)[0]);
    return filter_var($claimed, FILTER_VALIDATE_IP) ? $claimed : $direct;
}

// Le visiteur est-il en https ? Cloudflare le dit, sinon le serveur lui-même.
function visitor_scheme(): string
{
    if (from_cloudflare() && preg_match('/"scheme"\s*:\s*"(https?)"/', (string) ($_SERVER['HTTP_CF_VISITOR'] ?? ''), $m)) return $m[1];
    if (($_SERVER['HTTPS'] ?? 'off') !== 'off' && ($_SERVER['HTTPS'] ?? '') !== '') return 'https';
    return strtolower((string) ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '')) === 'https' ? 'https' : 'http';
}

// ---------- RÉPONSE ----------
// Une demande refusée : son message part au navigateur
final class Refusal extends Exception
{
    public function __construct(public int $status, string $message, public array $extra = [])
    {
        parent::__construct($message);
    }
}

final class Response
{
    public function __construct(public mixed $data, public int $status = 200, public ?string $type = null)
    {
    }

    public function send(): void
    {
        http_response_code($this->status);
        header('Content-Type: ' . ($this->type ?? 'application/json; charset=utf-8'));
        $content = $this->type === null ? to_json($this->data) : $this->data;
        header('Content-Length: ' . strlen($content));
        if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'HEAD') echo $content;
    }
}

function to_json(mixed $data, int $flags = 0): string
{
    return json_encode($data, $flags | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR);
}

function created(mixed $data): Response
{
    return new Response($data, 201);
}

// À faire une fois la réponse partie : sa durée ne ralentit pas l'utilisateur et ne révèle rien
function later(?callable $task = null): array
{
    static $tasks = [];
    if ($task) $tasks[] = $task;
    return $tasks;
}

function security_headers(): void
{
    header_remove('X-Powered-By');
    // Identiques dans .htaccess, pour les fichiers que PHP ne sert pas
    header('Content-Security-Policy: ' . implode('; ', [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'", // WebAssembly lit les codes-barres
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "img-src 'self' data: blob: https://*.openfoodfacts.org https://*.openfoodfacts.net",
        "connect-src 'self'",
        "media-src 'self' blob:",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "base-uri 'self'",
        "form-action 'self'",
    ]));
    header('Permissions-Policy: camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
    header('Cross-Origin-Opener-Policy: same-origin');
    header('Cross-Origin-Resource-Policy: same-origin');
    header('Referrer-Policy: no-referrer');
    header('X-Content-Type-Options: nosniff');
    header('X-Frame-Options: SAMEORIGIN');
    if (is_production()) header('Strict-Transport-Security: max-age=31536000; includeSubDomains');
}

// ---------- ROUTES ----------
// Une route demande une connexion, sauf si `open` le dit. Ordre : connexion, limites, contrôle des champs, action.
final class Routes
{
    /** @var array<int, array{method: string, path: string, pattern: string, action: callable, rules: array, limits: array, open: bool, error: string}> */
    public static array $all = [];

    public static function add(string $method, string $path, callable $action, array $rules = [], array $limits = [], bool $open = false, string $error = ''): void
    {
        $pattern = '#^/api' . preg_replace(['/:(\w+)\(([^)]+)\)/', '/:(\w+)/'], ['(?<$1>$2)', '(?<$1>[^/]+)'], $path) . '/?$#D';
        self::$all[] = compact('method', 'path', 'pattern', 'action', 'rules', 'limits', 'open', 'error');
    }

    public static function run(Request $req): Response
    {
        foreach (self::$all as $route) {
            $method = $req->method === 'HEAD' ? 'GET' : $req->method;
            if ($route['method'] !== $method || !preg_match($route['pattern'], $req->path, $found)) continue;
            $req->params = (object) array_map('rawurldecode', array_filter($found, 'is_string', ARRAY_FILTER_USE_KEY));
            if (!$route['open']) authenticate($req);
            foreach ($route['limits'] as $limit) Limits::hit($limit, $req);
            $errors = check($route['rules'], $req);
            if ($errors) throw new Refusal(400, $route['error'] ?: first_error($errors), $route['error'] ? [] : ['errors' => $errors]);
            $result = $route['action']($req);
            return $result instanceof Response ? $result : new Response($result);
        }
        return new Response(['error' => 'Route not found'], 404);
    }
}
