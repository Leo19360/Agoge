<?php
/* ============================================
   AGOGE - Contrôle des champs reçus
   Mêmes règles que server/validators.js (express-validator).
   ============================================ */
declare(strict_types=1);

final class Rule
{
    private array $steps = [];
    private string $optional = '';
    private $condition = null;

    public function __construct(private string $in, private array $names)
    {
    }

    // Facultatif : 'missing' (absent), 'null' (absent ou null), 'falsy' (absent ou vide)
    public function optional(string $mode = 'missing'): static
    {
        $this->optional = $mode;
        return $this;
    }

    public function if(callable $condition): static
    {
        $this->condition = $condition;
        return $this;
    }

    public function custom(callable $test): static
    {
        $this->steps[] = ['test', $test];
        return $this;
    }

    public function change(callable $change): static
    {
        $this->steps[] = ['change', $change];
        return $this;
    }

    public function bail(): static
    {
        $this->steps[] = ['bail', null];
        return $this;
    }

    // Un objet ou une liste n'est jamais un texte valable
    private function check(callable $test): static
    {
        return $this->custom(fn($value) => !is_array($value) && (!is_object($value) || $value instanceof Missing) && $test(text($value)));
    }

    public function isString(): static { return $this->custom('is_string'); }
    public function isObject(): static { return $this->custom(fn($value) => $value instanceof stdClass); }
    public function isArray(int $min = 0, int $max = PHP_INT_MAX): static
    {
        return $this->custom(fn($value) => is_array($value) && count($value) >= $min && count($value) <= $max);
    }
    public function notEmpty(): static { return $this->check(fn($text) => $text !== ''); }
    public function matches(string $pattern): static { return $this->check(fn($text) => preg_match($pattern, $text) === 1); }
    public function isIn(array $values): static { return $this->check(fn($text) => in_array($text, array_map('strval', $values), true)); }
    public function isBoolean(): static { return $this->isIn(['true', 'false', '1', '0']); }
    public function isBase64(): static { return $this->check(fn($text) => strlen($text) % 4 === 0 && preg_match('#^[A-Za-z0-9+/]+={0,2}$#D', $text) === 1); }
    public function isEmail(): static { return $this->check('is_email'); }
    public function isLength(int $min = 0, int $max = PHP_INT_MAX): static
    {
        return $this->check(fn($text) => mb_strlen($text) >= $min && mb_strlen($text) <= $max);
    }
    public function isInt(int $min = PHP_INT_MIN, int $max = PHP_INT_MAX): static
    {
        return $this->check(fn($text) => preg_match('/^[-+]?[0-9]+$/D', $text) === 1 && (float) $text >= $min && (float) $text <= $max);
    }
    public function isFloat(float $min = -INF, float $max = INF, float $gt = -INF): static
    {
        return $this->check(fn($text) => preg_match('/^[-+]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/D', $text) === 1
            && is_finite((float) $text) && (float) $text >= $min && (float) $text <= $max && (float) $text > $gt);
    }
    public function isISO8601(): static
    {
        return $this->matches('/^([\+-]?\d{4}(?!\d{2}\b))((-?)((0[1-9]|1[0-2])(\3([12]\d|0[1-9]|3[01]))?|W([0-4]\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\d|[12]\d{2}|3([0-5]\d|6[1-6])))([T\s]((([01]\d|2[0-3])((:?)[0-5]\d)?|24:?00)([\.,]\d+(?!:))?)?(\17[0-5]\d([\.,]\d+)?)?([zZ]|([\+-])([01]\d|2[0-3]):?([0-5]\d)?)?)?)?$/D');
    }

    public function trim(): static { return $this->change(fn($value) => js_trim(text($value))); }
    public function toInt(): static { return $this->change(fn($value) => (int) text($value)); }
    public function toFloat(): static { return $this->change(fn($value) => (float) text($value)); }
    public function toBoolean(): static { return $this->change(fn($value) => !in_array(text($value), ['', '0', 'false'], true)); }
    public function normalizeEmail(): static { return $this->change(fn($value) => is_string($value) ? normalize_email($value) : $value); }

    private function skipped(mixed $value): bool
    {
        return match ($this->optional) {
            'missing' => $value instanceof Missing,
            'null' => $value instanceof Missing || $value === null,
            'falsy' => $value instanceof Missing || $value === null || !truthy($value),
            default => false,
        };
    }

    // Vérifie et corrige les champs dans la requête ; rend les erreurs
    public function run(Request $req): array
    {
        if ($this->condition && !($this->condition)($req)) return [];
        $source = $req->{$this->in};
        $paths = [];
        foreach ($this->names as $name) array_push($paths, ...self::expand($source, explode('.', $name)));
        $errors = [];
        $failed = $stopped = [];
        foreach ($this->steps as [$kind, $step]) {
            foreach ($paths as $i => $path) {
                $value = self::read($source, $path);
                if (isset($stopped[$i]) || $this->skipped($value)) continue;
                if ($kind === 'bail') {
                    if (isset($failed[$i])) $stopped[$i] = true;
                } elseif ($kind === 'change') {
                    $changed = $step($value);
                    if ($changed !== $value && !($value instanceof Missing && $changed === '')) self::write($source, $path, $changed);
                } elseif (!$step($value)) {
                    $failed[$i] = true;
                    $error = ['type' => 'field', 'msg' => 'Invalid value', 'path' => self::label($path), 'location' => $this->in === 'params' ? 'params' : $this->in];
                    $errors[] = $value instanceof Missing ? $error : ['value' => $value] + $error;
                }
            }
        }
        return $errors;
    }

    // `exercises.*.name` devient un chemin par exercice présent
    private static function expand(mixed $source, array $parts): array
    {
        $star = array_search('*', $parts, true);
        if ($star === false) return [$parts];
        $before = array_slice($parts, 0, $star);
        $list = self::read($source, $before);
        $paths = [];
        if (is_array($list) || $list instanceof stdClass) {
            foreach (array_keys((array) $list) as $key) array_push($paths, ...self::expand($source, [...$before, $key, ...array_slice($parts, $star + 1)]));
        }
        return $paths;
    }

    private static function read(mixed $value, array $path): mixed
    {
        foreach ($path as $key) {
            if (is_array($value) && array_key_exists($key, $value)) $value = $value[$key];
            elseif ($value instanceof stdClass && property_exists($value, (string) $key)) $value = $value->{(string) $key};
            else return Missing::Value;
        }
        return $value;
    }

    private static function write(mixed &$target, array $path, mixed $value): void
    {
        $key = array_shift($path);
        if ($key === null) $target = $value;
        elseif (is_array($target)) self::write($target[$key], $path, $value);
        elseif ($target instanceof stdClass) {
            if (!property_exists($target, (string) $key)) $target->{(string) $key} = null;
            self::write($target->{(string) $key}, $path, $value);
        }
    }

    private static function label(array $path): string
    {
        return ltrim(implode('', array_map(fn($key) => is_int($key) ? "[$key]" : ".$key", $path)), '.');
    }
}

function body(string ...$names): Rule { return new Rule('body', $names); }
function param(string $name): Rule { return new Rule('params', [$name]); }
function query(string ...$names): Rule { return new Rule('query', $names); }

function check(array $rules, Request $req): array
{
    $errors = [];
    foreach ($rules as $rule) array_push($errors, ...$rule->run($req));
    return $errors;
}

const FIELD_LABELS = [
    'email' => 'Email', 'password' => 'Mot de passe', 'name' => 'Nom', 'age' => 'Âge', 'height' => 'Taille',
    'weight' => 'Poids', 'quantity' => 'Quantité', 'food_name' => "Nom de l'aliment", 'date' => 'Date',
    'calories' => 'Calories', 'proteins' => 'Protéines', 'carbs' => 'Glucides', 'fats' => 'Lipides',
    'first_name' => 'Prénom', 'birth_date' => 'Date de naissance', 'goal' => 'Objectif', 'exercises' => 'Exercices', 'sets' => 'Séries',
    'ingredients' => 'Ingrédients', 'amount_ml' => "Quantité d'eau", 'goal_ml' => "Objectif d'eau",
];

function first_error(array $errors): string
{
    $field = preg_split('/[.\[]/', $errors[0]['path'])[0];
    return isset(FIELD_LABELS[$field]) ? FIELD_LABELS[$field] . ' : valeur invalide' : 'Données invalides';
}

// ---------- ADRESSES E-MAIL ----------
function is_email(string $email): bool
{
    if (mb_strlen($email) > 254) return false;
    $at = strrpos($email, '@');
    if ($at === false) return false;
    [$user, $domain] = [substr($email, 0, $at), substr($email, $at + 1)];
    if (strlen($user) > 64 || strlen($domain) > 254) return false;
    $parts = explode('.', $domain);
    if (count($parts) < 2 || !preg_match('/^([a-z\x{A1}-\x{A8}\x{AA}-\x{D7FF}\x{F900}-\x{FDCF}\x{FDF0}-\x{FFEF}]{2,}|xn[a-z0-9-]{2,})$/iuD', end($parts))) return false;
    foreach ($parts as $part) {
        if (mb_strlen($part) > 63 || !preg_match('/^[a-z\x{A1}-\x{FF00}\x{FF5F}-\x{FFFF}0-9-]+$/iuD', $part) || preg_match('/^-|-$/D', $part)) return false;
    }
    if (strlen($user) > 1 && $user[0] === '"' && str_ends_with($user, '"')) {
        return preg_match('/^([\s\x01-\x08\x0b\x0c\x0e-\x1f\x7f\x21\x23-\x5b\x5d-\x7e\x{A0}-\x{D7FF}\x{F900}-\x{FDCF}\x{FDF0}-\x{FFEF}]|(\\\\[\x01-\x09\x0b\x0c\x0d-\x7f\x{A0}-\x{D7FF}\x{F900}-\x{FDCF}\x{FDF0}-\x{FFEF}]))*$/iuD', substr($user, 1, -1)) === 1;
    }
    foreach (explode('.', $user) as $part) {
        if (!preg_match('/^[a-z0-9!#$%&\'*+\-\/=?^_`{|}~\x{A1}-\x{D7FF}\x{F900}-\x{FDCF}\x{FDF0}-\x{FFEF}]+$/iuD', $part)) return false;
    }
    return true;
}

// Même mise en forme qu'à l'inscription avec Node : sinon un compte existant ne serait plus retrouvé
function normalize_email(string $email): string
{
    static $outlook = null;
    $outlook ??= [
        ...array_map(fn($end) => "hotmail.$end", explode(' ', 'at be ca cl co.il co.nz co.th co.uk com com.ar com.au com.br com.gr com.mx com.pe com.tr com.vn cz de dk es fr hu id ie in it jp kr lv my ph pt sa sg sk')),
        ...array_map(fn($end) => "live.$end", explode(' ', 'be co.uk com com.ar com.mx de es eu fr it nl')),
        ...array_map(fn($end) => "outlook.$end", explode(' ', 'at be cl co.il co.nz co.th com com.ar com.au com.br com.gr com.pe com.tr com.vn cz de dk es fr hu id ie in it jp kr lv my ph pt sa sg sk')),
        'msn.com', 'passport.com',
    ];
    $at = strrpos($email, '@');
    if ($at === false) return $email;
    $user = substr($email, 0, $at);
    $domain = mb_strtolower(substr($email, $at + 1));
    if ($domain === 'gmail.com' || $domain === 'googlemail.com') {
        $user = preg_replace('/(?<!\.)\.(?!\.)/', '', explode('+', $user)[0]);
        $domain = 'gmail.com';
    } elseif (in_array($domain, ['icloud.com', 'me.com'], true) || in_array($domain, $outlook, true)) {
        $user = explode('+', $user)[0];
    } elseif (in_array($domain, ['rocketmail.com', 'yahoo.ca', 'yahoo.co.uk', 'yahoo.com', 'yahoo.de', 'yahoo.fr', 'yahoo.in', 'yahoo.it', 'ymail.com'], true)) {
        $dash = strrpos($user, '-');
        if ($dash !== false) $user = substr($user, 0, $dash);
    } elseif (in_array($domain, ['yandex.ru', 'yandex.ua', 'yandex.kz', 'yandex.com', 'yandex.by', 'ya.ru'], true)) {
        $domain = 'yandex.ru';
    }
    return $user === '' ? '' : mb_strtolower($user) . "@$domain";
}

// ---------- RÈGLES PARTAGÉES ----------
const MEAL_TYPES = ['petit_dejeuner', 'dejeuner', 'collation', 'diner'];
const MACROS = ['calories', 'proteins', 'carbs', 'fats'];

function id_param(string $name = 'id'): Rule
{
    return param($name)->isInt(min: 1)->toInt();
}

function email_rule(): Rule
{
    return body('email')->isString()->bail()->isEmail()->isLength(max: 255)->normalizeEmail();
}

function profile_rules(): array
{
    return [
        body('first_name')->optional('null')->isString()->isLength(max: 255),
        body('birth_date')->optional('falsy')->isString()->bail()->isISO8601()->isLength(max: 10),
        body('goal')->optional('null')->isString()->isLength(max: 50),
        body('theme')->optional('null')->isString()->isLength(max: 20),
    ];
}

// Un programme : assez pour toute séance réelle, trop peu pour remplir le disque
function exercise_rules(): array
{
    return [
        body('exercises')->optional()->isArray(max: 40),
        body('exercises.*')->isObject(),
        body('exercises.*.name')->optional('null')->isString()->isLength(max: 255),
        body('exercises.*.muscle_group')->optional('null')->isString()->isLength(max: 100),
        body('exercises.*.rest_seconds')->optional('null')->isFloat(min: 0, max: 3600),
        body('exercises.*.nb_sets')->optional('null')->isInt(min: 0, max: 30),
        body('exercises.*.cardio_seconds')->optional('null')->isInt(min: 60, max: 36000)->toInt(),
        body('exercises.*.sets')->optional('null')->isArray(max: 30),
        body('exercises.*.sets.*')->isObject(),
        body('exercises.*.sets.*.target_reps')->optional('null')->isLength(max: 20),
        body('exercises.*.sets.*.target_weight')->optional('null')->isFloat(min: 0, max: 10000),
    ];
}

function session_create_rules(): array
{
    return [
        body('name')->isString()->trim()->notEmpty()->isLength(max: 255),
        body('notes')->optional()->isString()->isLength(max: 2000),
        ...exercise_rules(),
    ];
}
