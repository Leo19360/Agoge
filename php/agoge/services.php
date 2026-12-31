<?php
/* ============================================
   AGOGE - Comptes, objectifs du jour, photos, e-mails, notifications, mémoire temporaire
   ============================================ */
declare(strict_types=1);

// ---------- MÉMOIRE TEMPORAIRE ----------
final class Cache
{
    public static function read(string $name): mixed
    {
        $row = DB::get('SELECT value FROM app_cache WHERE name = ? AND expires_at > ?', hash('sha256', $name), time());
        return $row ? json_decode($row['value'], true) : null;
    }

    public static function write(string $name, mixed $value, int $seconds): void
    {
        DB::run('INSERT INTO app_cache (name, value, expires_at) VALUES (?,?,?) ON DUPLICATE KEY UPDATE value = VALUES(value), expires_at = VALUES(expires_at)',
            hash('sha256', $name), to_json($value), time() + $seconds);
    }
}

// ---------- SESSIONS ----------
// Le secret signe les sessions : qui le connaît ouvre n'importe quel compte.
function jwt_secret(): string
{
    $secret = env('JWT_SECRET');
    if (strlen($secret) < 32) throw new RuntimeException('JWT_SECRET doit contenir au moins 32 caractères aléatoires');
    return $secret;
}

function sign_token(int $userId, int $version): string
{
    $part = fn(array $value) => base64url(to_json($value));
    $content = $part(['alg' => 'HS256', 'typ' => 'JWT']) . '.' . $part(['id' => $userId, 'v' => $version, 'iat' => time(), 'exp' => time() + 30 * 86400]);
    return $content . '.' . base64url(hash_hmac('sha256', $content, jwt_secret(), true));
}

function read_token(string $token): ?array
{
    $parts = explode('.', $token);
    if (count($parts) !== 3) return null;
    [$head, $payload, $signature] = $parts;
    $header = json_decode(base64url_decode($head), true);
    if (!is_array($header) || ($header['alg'] ?? '') !== 'HS256') return null;
    if (!hash_equals(base64url(hash_hmac('sha256', "$head.$payload", jwt_secret(), true)), $signature)) return null;
    $data = json_decode(base64url_decode($payload), true);
    return is_array($data) && is_int($data['id'] ?? null) && is_int($data['exp'] ?? null) && $data['exp'] > time() ? $data : null;
}

// Jeton valide, et mot de passe inchangé depuis sa création
function authenticate(Request $req): void
{
    $header = $req->header('Authorization') ?: (string) ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if (!str_starts_with($header, 'Bearer ') || strlen($header) === 7) throw new Refusal(401, 'Non authentifié');
    $token = read_token(substr($header, 7));
    if (!$token) throw new Refusal(401, 'Token invalide ou expiré');
    $user = DB::get('SELECT token_version FROM users WHERE id = ?', $token['id']);
    if (!$user || $user['token_version'] !== ($token['v'] ?? 0)) throw new Refusal(401, 'Session expirée');
    $req->userId = $token['id'];
}

// ---------- MOTS DE PASSE ----------
const PASSWORD_POLICY = 'Le mot de passe doit contenir au moins 10 caractères, une lettre et un chiffre, et ne pas être un mot courant';

// Les premiers essayés par les pirates : un de ces mots, suivi de chiffres ou de signes
const COMMON_PASSWORDS = '/^(mot ?de ?passe|password|passw0rd|azerty(uiop)?|qwerty(uiop)?|qwertz(uiop)?|abcdef[a-z]*|abc|agoge|gym|bonjour|soleil|doudou|chouchou|loulou|admin|welcome|iloveyou|jetaime|football|marseille|musculation)[^a-z]*$/iD';

// Comparée quand l'adresse n'a pas de compte ; aucun mot de passe ne lui correspond
const DECOY_HASH = '$2y$10$Tk02uSvMaFacKi4Fb4u5yOFLd33Tcpn2qj2h6UES9LLYttbILUV/O';

function is_strong(mixed $password): bool
{
    return is_string($password) && mb_strlen($password) >= 10 && !str_contains($password, "\0")
        && preg_match('/[A-Za-z]/', $password) && preg_match('/[0-9]/', $password)
        && !preg_match(COMMON_PASSWORDS, $password) && count(array_unique(mb_str_split($password))) >= 5;
}

function hash_password(string $password): string
{
    return password_hash($password, PASSWORD_BCRYPT, ['cost' => 10]);
}

function same_password(mixed $password, string $hash): bool
{
    return password_verify(text($password), $hash);
}

// Change le mot de passe et déconnecte tous les appareils : les anciens jetons ne valent plus rien.
// chatKey : la clé de discussion, chiffrée de nouveau par le nouveau mot de passe. Sans elle, la copie
// gardée ici ne s'ouvre plus qu'avec l'ancien : elle est marquée, et l'appareil proposera comment la retrouver.
function change_password(int $userId, string $password, ?object $chatKey = null): void
{
    DB::run('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', hash_password($password), $userId);
    $kept = $chatKey ? DB::run('UPDATE user_keys SET salt = ?, wrapped = ?, stale = 0 WHERE id = ? AND user_id = ? AND wrapped IS NOT NULL',
        $chatKey->salt, $chatKey->wrapped, $chatKey->key_id, $userId) : 0;
    if (!$kept) DB::run('UPDATE user_keys SET stale = 1 WHERE user_id = ?', $userId);
    DB::run('DELETE FROM password_resets WHERE user_id = ?', $userId);
    DB::run('DELETE FROM push_subscriptions WHERE user_id = ?', $userId);
}

// Seule l'empreinte du jeton est gardée en base : une fuite de la base ne donne pas de lien utilisable
function create_reset_token(int $userId): string
{
    $token = bin2hex(random_bytes(32));
    DB::run('DELETE FROM password_resets WHERE user_id = ? OR expires_at < NOW()', $userId);
    DB::run('INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 1 HOUR))', $userId, hash('sha256', $token));
    return $token;
}

// Le jeton ne sert qu'une fois : la suppression réussit pour une seule demande
function consume_reset_token(mixed $token): ?int
{
    $row = DB::get('SELECT id, user_id FROM password_resets WHERE token_hash = ? AND expires_at > NOW()', hash('sha256', text($token)));
    return $row && DB::run('DELETE FROM password_resets WHERE id = ?', $row['id']) === 1 ? $row['user_id'] : null;
}

// ---------- OBJECTIFS DU JOUR ----------
// Ceux du compte (table goals), ou ceux du coach tant que l'athlète les suit.
// Entraînement ou repos : le choix de l'athlète, sinon une séance terminée ce jour-là,
// sinon les jours de séance de ses rappels, sinon entraînement.
function day_type(int $userId, int $linkId, string $date): array
{
    $choice = DB::get('SELECT type FROM coach_days WHERE link_id = ? AND date = ?', $linkId, $date);
    if ($choice) return ['day_type' => $choice['type'], 'day_source' => 'choice'];
    if (DB::get('SELECT id FROM sessions WHERE user_id = ? AND is_template = 0 AND date = ? LIMIT 1', $userId, $date)) return ['day_type' => 'training', 'day_source' => 'session'];
    // Rappel éteint : ses jours sont ceux proposés par défaut, pas un choix
    $reminder = DB::get('SELECT workout_days FROM notification_settings WHERE user_id = ? AND workout_enabled = 1', $userId);
    if ($reminder && $reminder['workout_days']) {
        $training = in_array(gmdate('N', strtotime("$date 00:00:00 UTC")), explode(',', $reminder['workout_days']), true);
        return ['day_type' => $training ? 'training' : 'rest', 'day_source' => 'reminder'];
    }
    return ['day_type' => 'training', 'day_source' => 'default'];
}

function goals_for(int $userId, string $date): ?array
{
    $own = DB::get('SELECT * FROM goals WHERE user_id = ?', $userId);
    $coach = DB::get(
        "SELECT g.*, COALESCE(NULLIF(u.first_name, ''), u.name) AS coach_name
         FROM coach_goals g JOIN coach_links l ON l.id = g.link_id JOIN users u ON u.id = l.coach_id
         WHERE l.athlete_id = ?", $userId
    );
    if (!$coach) return $own;
    $hasRest = $coach['rest_calories'] !== null;
    $day = $hasRest ? day_type($userId, $coach['link_id'], $date) : ['day_type' => 'training', 'day_source' => 'default'];
    $goals = $own ?? [];
    foreach (MACROS as $key) $goals[$key] = $coach[($day['day_type'] === 'rest' ? 'rest_' : '') . $key];
    // weight_kg vide : ces objectifs ne viennent pas du calculateur
    return ['weight_kg' => null, 'source' => 'coach', 'coach_name' => $coach['coach_name'], 'has_rest' => $hasRest] + $day + $goals;
}

// ---------- PHOTOS ----------
// Jamais servies par une adresse publique : leur contenu part dans la réponse, au compte connecté seulement.
function data_url(?string $data, ?string $mime): ?string
{
    return $data !== null && $data !== '' ? 'data:' . ($mime ?: 'image/jpeg') . ';base64,' . base64_encode($data) : null;
}

// Les premières versions d'Agoge rangeaient les photos dans un dossier, sous le nom photo_path
function photo_image(array $photo): ?string
{
    if ($photo['photo_data'] || !$photo['photo_path']) return data_url($photo['photo_data'], $photo['photo_mime']);
    $name = basename(strtr($photo['photo_path'], '\\', '/'));
    $file = env('UPLOADS_DIR', __DIR__ . '/uploads') . "/$name";
    $mimes = ['png' => 'image/png', 'webp' => 'image/webp', 'heic' => 'image/heic', 'heif' => 'image/heif'];
    return is_file($file) ? data_url(file_get_contents($file), $photo['photo_mime'] ?: ($mimes[strtolower(pathinfo($name, PATHINFO_EXTENSION))] ?? null)) : null;
}

// ---------- E-MAILS ----------
// Actifs seulement si SMTP_URL, MAIL_FROM et APP_URL sont définis.
// SMTP_URL : smtp(s)://identifiant:motdepasse@serveur:port, ou `php` pour l'envoi fourni par l'hébergeur.
function mail_configured(): bool
{
    return env('SMTP_URL') !== '' && env('MAIL_FROM') !== '' && app_url() !== '';
}

function send_mail(string $to, string $subject, string $text): void
{
    // Un retour à la ligne dans une adresse permettrait d'ajouter des destinataires
    if (preg_match('/[\r\n]/', $to . env('MAIL_FROM'))) throw new RuntimeException('Adresse e-mail refusée');
    $from = env('MAIL_FROM');
    $address = preg_match('/<([^<>]+)>/', $from, $m) ? $m[1] : $from;
    $encoded = '=?UTF-8?B?' . base64_encode($subject) . '?=';
    $domain = substr(strrchr($address, '@') ?: '@localhost', 1);
    $headers = [
        "From: $from", 'Date: ' . date('r'), 'Message-ID: <' . bin2hex(random_bytes(16)) . "@$domain>",
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable',
    ];
    $content = quoted_printable_encode(str_replace("\n", "\r\n", $text));
    if (env('SMTP_URL') === 'php') {
        if (!mail($to, $encoded, $content, implode("\r\n", $headers), "-f$address")) throw new RuntimeException('mail() a échoué');
        return;
    }
    smtp_send($address, $to, implode("\r\n", ["To: $to", "Subject: $encoded", ...$headers]) . "\r\n\r\n" . $content);
}

function smtp_send(string $from, string $to, string $message): void
{
    $url = parse_url(env('SMTP_URL'));
    $secure = $url['scheme'] === 'smtps';
    $host = $url['host'];
    $port = $url['port'] ?? ($secure ? 465 : 587);
    $context = stream_context_create(['ssl' => ['peer_name' => $host]]);
    $socket = stream_socket_client(($secure ? 'ssl' : 'tcp') . "://$host:$port", $code, $error, 15, STREAM_CLIENT_CONNECT, $context);
    if (!$socket) throw new RuntimeException("SMTP injoignable : $error");
    stream_set_timeout($socket, 15);
    $answer = function (int $expected) use ($socket): string {
        $all = '';
        do {
            $line = fgets($socket);
            if ($line === false) throw new RuntimeException('SMTP : connexion coupée');
            $all .= $line;
        } while (($line[3] ?? '') === '-');
        // Une réponse 250 suffit à toute commande attendue en 25x
        if (intdiv((int) $line, 100) !== intdiv($expected, 100)) throw new RuntimeException('SMTP : réponse ' . (int) $line);
        return $all;
    };
    $say = function (string $command, int $expected) use ($socket, $answer): string {
        fwrite($socket, "$command\r\n");
        return $answer($expected);
    };
    $answer(220);
    $name = parse_url(app_url(), PHP_URL_HOST) ?: 'localhost';
    $features = $say("EHLO $name", 250);
    if (!$secure && stripos($features, 'STARTTLS') !== false) {
        $say('STARTTLS', 220);
        if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLSv1_2_CLIENT | STREAM_CRYPTO_METHOD_TLSv1_3_CLIENT)) throw new RuntimeException('SMTP : chiffrement refusé');
        $secure = true;
        $say("EHLO $name", 250);
    }
    if (isset($url['user'])) {
        if (!$secure) throw new RuntimeException('SMTP : pas de mot de passe sans chiffrement');
        $say('AUTH LOGIN', 334);
        $say(base64_encode(rawurldecode($url['user'])), 334);
        $say(base64_encode(rawurldecode($url['pass'] ?? '')), 235);
    }
    $say("MAIL FROM:<$from>", 250);
    $say("RCPT TO:<$to>", 250);
    $say('DATA', 354);
    $say(preg_replace('/^\./m', '..', $message) . "\r\n.", 250);
    fwrite($socket, "QUIT\r\n");
    fclose($socket);
}

function send_password_reset(array $user, string $token): void
{
    $name = $user['first_name'] ?: $user['name'];
    $link = app_url() . "/#/mot-de-passe/$token";
    send_mail($user['email'], 'Agoge : choisis un nouveau mot de passe', <<<TEXT
        Salut $name,

        Tu as demandé à changer ton mot de passe Agoge. Ouvre ce lien, valable une heure :

        $link

        Si tu n'as rien demandé, ignore ce message : ton mot de passe ne change pas.

        TEXT);
}

// ---------- NOTIFICATIONS (Web Push) ----------
final class Push
{
    // Services de notification des navigateurs. Le serveur n'écrit à aucune autre adresse :
    // sinon un abonnement piégé lui ferait appeler n'importe quel service interne.
    private const HOSTS = '/^(fcm\.googleapis\.com|[a-z0-9.-]+\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)$/D';

    /** @var callable|null remplacé dans les tests : fn(array $lignes, array $message): array de codes HTTP */
    public static $transport = null;

    public static function isEndpoint(mixed $value): bool
    {
        if (!is_string($value) || preg_match('/[^\x21-\x7e]|\\\\/', $value)) return false;
        $url = parse_url($value);
        return $url && ($url['scheme'] ?? '') === 'https' && !isset($url['port']) && !isset($url['user']) && !isset($url['pass'])
            && preg_match(self::HOSTS, strtolower($url['host'] ?? '')) === 1;
    }

    // Les clés qui identifient ce serveur sont créées une fois, puis gardées en base.
    // En changer annulerait tous les abonnements.
    public static function keys(): array
    {
        $read = fn() => json_decode(DB::get("SELECT value FROM app_settings WHERE name = 'vapid_keys'")['value'] ?? 'null', true);
        $keys = $read();
        if (!$keys) {
            [$public, $private] = self::newPair();
            DB::run("INSERT IGNORE INTO app_settings (name, value) VALUES ('vapid_keys', ?)", to_json(['publicKey' => base64url($public), 'privateKey' => base64url($private)]));
            $keys = $read();
        }
        return $keys;
    }

    public static function subscribe(int $userId, object $body): void
    {
        DB::run(
            'INSERT INTO push_subscriptions (user_id, endpoint_hash, endpoint, p256dh, auth) VALUES (?,?,?,?,?)
             ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), p256dh = VALUES(p256dh), auth = VALUES(auth)',
            $userId, hash('sha256', $body->endpoint), $body->endpoint, $body->keys->p256dh, $body->keys->auth
        );
        // Les 10 derniers appareils suffisent : sinon un compte pourrait faire envoyer des milliers de notifications
        DB::run(
            'DELETE FROM push_subscriptions WHERE user_id = ? AND id NOT IN (
               SELECT id FROM (SELECT id FROM push_subscriptions WHERE user_id = ? ORDER BY id DESC LIMIT 10) AS latest)', $userId, $userId
        );
    }

    // Envoie à tous les appareils de l'utilisateur et rend le nombre de réussites. Un appareil désabonné est oublié.
    public static function send(int $userId, array $message): int
    {
        $rows = DB::all('SELECT * FROM push_subscriptions WHERE user_id = ?', $userId);
        if (!$rows) return 0;
        $sent = 0;
        foreach ((self::$transport ?? [self::class, 'deliver'])($rows, $message) as $i => $status) {
            if ($status >= 200 && $status < 300) $sent++;
            elseif ($status === 404 || $status === 410) DB::run('DELETE FROM push_subscriptions WHERE id = ?', $rows[$i]['id']);
            else error_log("Agoge, notification non envoyée : $status");
        }
        return $sent;
    }

    private static function deliver(array $rows, array $message): array
    {
        $group = curl_multi_init();
        $calls = $statuses = [];
        foreach ($rows as $i => $row) {
            $statuses[$i] = 0;
            try {
                $body = self::encrypt(to_json($message), base64url_decode($row['p256dh']), base64url_decode($row['auth']));
                $headers = ['Content-Type: application/octet-stream', 'Content-Encoding: aes128gcm', 'TTL: 3600', 'Authorization: ' . self::authorization($row['endpoint'])];
            } catch (Throwable $e) {
                log_error('chiffrement d’une notification', $e); // clé d'appareil abîmée
                continue;
            }
            $calls[$i] = curl_init($row['endpoint']);
            curl_setopt_array($calls[$i], [
                CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers,
                CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_PROTOCOLS_STR => 'https', CURLOPT_FOLLOWLOCATION => false,
            ]);
            curl_multi_add_handle($group, $calls[$i]);
        }
        do {
            $state = curl_multi_exec($group, $running);
            if ($running) curl_multi_select($group, 1);
        } while ($running && $state === CURLM_OK);
        foreach ($calls as $i => $call) $statuses[$i] = curl_getinfo($call, CURLINFO_RESPONSE_CODE);
        return $statuses;
    }

    // Prouve au service de notification qui écrit (RFC 8292)
    public static function authorization(string $endpoint): string
    {
        $keys = self::keys();
        $url = parse_url($endpoint);
        $contact = str_starts_with(app_url(), 'https://') ? app_url() : 'https://github.com/Leo19360/Agoge';
        $part = fn(array $value) => base64url(to_json($value));
        $content = $part(['typ' => 'JWT', 'alg' => 'ES256']) . '.' . $part(['aud' => "https://{$url['host']}", 'exp' => time() + 12 * 3600, 'sub' => $contact]);
        $private = self::privateKey(base64url_decode($keys['privateKey']), base64url_decode($keys['publicKey']));
        if (!openssl_sign($content, $der, $private, OPENSSL_ALGO_SHA256)) throw new RuntimeException('Signature impossible');
        // OpenSSL rend deux nombres emballés (DER) ; le standard les veut bout à bout, sur 32 octets chacun
        $r = substr($der, 4, ord($der[3]));
        $s = substr($der, 6 + ord($der[3]), ord($der[5 + ord($der[3])]));
        $signature = str_pad(ltrim($r, "\0"), 32, "\0", STR_PAD_LEFT) . str_pad(ltrim($s, "\0"), 32, "\0", STR_PAD_LEFT);
        return 'vapid t=' . $content . '.' . base64url($signature) . ', k=' . $keys['publicKey'];
    }

    // Seul l'appareil peut lire la notification (RFC 8291)
    public static function encrypt(string $message, string $devicePublic, string $auth): string
    {
        [$public, , $key] = self::newPair();
        $shared = openssl_pkey_derive(self::publicKey($devicePublic), $key, 32);
        if (!$shared) throw new RuntimeException('Clé d’appareil invalide');
        $secret = hash_hkdf('sha256', $shared, 32, "WebPush: info\0$devicePublic$public", $auth);
        $salt = random_bytes(16);
        $cek = hash_hkdf('sha256', $secret, 16, "Content-Encoding: aes128gcm\0", $salt);
        $nonce = hash_hkdf('sha256', $secret, 12, "Content-Encoding: nonce\0", $salt);
        $sealed = openssl_encrypt("$message\x02", 'aes-128-gcm', $cek, OPENSSL_RAW_DATA, $nonce, $tag);
        return $salt . pack('N', 4096) . chr(65) . $public . $sealed . $tag;
    }

    // Une paire de clés P-256 : [publique (65 octets), privée (32 octets), clé OpenSSL]
    private static function newPair(): array
    {
        $key = openssl_pkey_new(['curve_name' => 'prime256v1', 'private_key_type' => OPENSSL_KEYTYPE_EC]);
        if (!$key) throw new RuntimeException('Création de clé impossible');
        $ec = openssl_pkey_get_details($key)['ec'];
        $pad = fn(string $value) => str_pad($value, 32, "\0", STR_PAD_LEFT);
        return ["\x04" . $pad($ec['x']) . $pad($ec['y']), $pad($ec['d']), $key];
    }

    // Refuse une clé mal formée ou un point hors de la courbe
    public static function publicKey(string $raw): OpenSSLAsymmetricKey
    {
        $key = strlen($raw) === 65 && $raw[0] === "\x04"
            ? openssl_pkey_get_public(self::pem('PUBLIC KEY', hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . $raw)) : false;
        if (!$key) throw new RuntimeException('Clé invalide');
        return $key;
    }

    private static function privateKey(string $private, string $public): OpenSSLAsymmetricKey
    {
        $der = hex2bin('30770201010420') . $private . hex2bin('a00a06082a8648ce3d030107a144034200') . $public;
        return openssl_pkey_get_private(self::pem('EC PRIVATE KEY', $der)) ?: throw new RuntimeException('Clé du serveur illisible');
    }

    private static function pem(string $label, string $der): string
    {
        return "-----BEGIN $label-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END $label-----\n";
    }
}
