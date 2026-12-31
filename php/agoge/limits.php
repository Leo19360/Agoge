<?php
/* Limites de fréquence, comptées dans la base : PHP n'a pas de mémoire commune entre deux demandes.
   Par défaut, elles comptent par adresse IP (par réseau en IPv6). */
declare(strict_types=1);

final class Limits
{
    // [durée en secondes, nombre permis, message, 'fails' = seuls les échecs comptent / 'ok' = seules les réussites, qui]
    private const RULES = [
        'api' => [60, 300, 'Trop de demandes, réessaie dans une minute', '', 'ip'],
        'auth' => [900, 10, 'Trop de tentatives, réessaie plus tard', 'fails', 'ip'],
        // Contre un pirate qui change d'adresse à chaque essai. Une seule adresse, bloquée après 40 échecs
        // par heure, ne suffit pas à empêcher le propriétaire du compte de se connecter.
        'account' => [3600, 60, 'Trop de tentatives, réessaie plus tard', 'fails', 'email'],
        'register' => [3600, 10, 'Trop de comptes créés depuis cette connexion, réessaie dans une heure', 'ok', 'ip'],
        // Chaque demande de lien peut envoyer un e-mail : toutes comptent, même réussies
        'reset' => [3600, 5, 'Trop de demandes, réessaie dans une heure', '', 'ip'],
        'code' => [3600, 15, 'Trop de codes essayés, réessaie dans une heure', 'fails', 'user'],
        'invite' => [3600, 30, "Trop d'invitations créées, réessaie dans une heure", '', 'user'],
        'message' => [60, 40, 'Tu envoies trop de messages, attends une minute', '', 'user'],
        'testPush' => [600, 5, 'Attends quelques minutes avant un nouvel essai', '', 'ip'],
        // Photos et exports : jusqu'à 100 Mo par réponse
        'heavy' => [60, 20, 'Trop de demandes, réessaie dans une minute', '', 'user'],
    ];

    /** @var array<int, array{string, string}> */
    private static array $counted = [];

    public static function hit(string $name, Request $req): void
    {
        [$window, $limit, $message, $only, $who] = self::RULES[$name];
        // L'adresse et l'e-mail ne sont pas gardés en clair
        $key = hash_hmac('sha256', "$name " . match ($who) {
            'ip' => self::network($req->ip),
            'email' => strtolower(text(field($req->body, 'email'))),
            'user' => "compte $req->userId",
        }, env('JWT_SECRET'));
        $now = time();
        DB::run(
            'INSERT INTO rate_limits (name, hits, expires_at) VALUES (?, 1, ?)
             ON DUPLICATE KEY UPDATE hits = IF(expires_at <= ?, 1, hits + 1), expires_at = IF(expires_at <= ?, ?, expires_at)',
            $key, $now + $window, $now, $now, $now + $window
        );
        $row = DB::get('SELECT hits, expires_at FROM rate_limits WHERE name = ?', $key);
        if ($only) self::$counted[] = [$key, $only];
        if ($row && $row['hits'] > $limit) {
            header('Retry-After: ' . max(1, $row['expires_at'] - $now));
            throw new Refusal(429, $message);
        }
    }

    // Une fois la réponse connue : retire ce qui ne devait pas compter
    public static function settle(int $status): void
    {
        foreach (self::$counted as [$key, $only]) {
            if (($only === 'fails') === ($status < 400)) DB::run('UPDATE rate_limits SET hits = hits - 1 WHERE name = ? AND hits > 0', $key);
        }
        self::$counted = [];
    }

    // Une box IPv6 dispose de milliards d'adresses : on compte par réseau /56
    private static function network(string $ip): string
    {
        $bytes = @inet_pton($ip);
        if ($bytes === false || strlen($bytes) === 4) return $ip;
        if (str_starts_with($bytes, str_repeat("\0", 10) . "\xff\xff")) return (string) inet_ntop(substr($bytes, 12));
        return bin2hex(substr($bytes, 0, 7));
    }
}
