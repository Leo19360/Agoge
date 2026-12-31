<?php
/* ============================================
   AGOGE - Page d'installation, à retirer une fois le site en place
   1. copie le code depuis GitHub, à une version précise
   2. écrit les réglages (la clé des sessions est tirée au hasard ici, personne ne la voit)
   3. charge une sauvegarde de la base : envoyée ici, ou prise chiffrée sur l'ancien serveur (outil : php/tests/chiffrer.js)
   4. s'efface elle-même
   Rien ne marche sans la clé dont l'empreinte est dans KEY_HASH.
   ============================================ */
declare(strict_types=1);

const KEY_HASH = 'EMPREINTE'; // sha256 de la clé
const SITE = 'ADRESSE'; // https://…
const ROOT = __DIR__; // dossier du site, si la page est rangée ailleurs
const APP = ROOT . '/agoge';

ini_set('display_errors', '0');
set_time_limit(85);
header('Content-Security-Policy: default-src \'none\'; style-src \'unsafe-inline\'; script-src \'nonce-agoge\'; form-action \'self\'; base-uri \'none\'; frame-ancestors \'none\'');
header('Referrer-Policy: no-referrer');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex');

function get_code(string $commit): string
{
    if (!preg_match('/^[0-9a-f]{40}$/D', $commit)) throw new RuntimeException('Version inconnue');
    $archive = tempnam(sys_get_temp_dir(), 'agoge');
    $file = fopen($archive, 'wb');
    $call = curl_init("https://codeload.github.com/Leo19360/agoge/zip/$commit");
    curl_setopt_array($call, [CURLOPT_FILE => $file, CURLOPT_TIMEOUT => 60, CURLOPT_FAILONERROR => true, CURLOPT_PROTOCOLS_STR => 'https']);
    $received = curl_exec($call);
    fclose($file);
    if (!$received) throw new RuntimeException('GitHub ne répond pas : ' . curl_error($call));
    $zip = new ZipArchive();
    if ($zip->open($archive) !== true) throw new RuntimeException('Archive abîmée');
    // Dossier du dépôt => dossier du site
    $places = ['public/' => '', 'data/' => 'agoge/data/', 'php/agoge/' => 'agoge/', 'php/index.php' => 'index.php', 'php/.htaccess' => '.htaccess', 'php/.user.ini' => '.user.ini'];
    $count = 0;
    for ($i = 0; $i < $zip->numFiles; $i++) {
        $name = explode('/', $zip->getNameIndex($i), 2)[1] ?? '';
        if ($name === '' || str_ends_with($name, '/') || str_contains($name, '..')) continue;
        foreach ($places as $from => $to) {
            if (!str_starts_with($name, $from)) continue;
            $target = ROOT . '/' . $to . substr($name, strlen($from));
            if (!is_dir(dirname($target))) mkdir(dirname($target), 0755, true);
            if (file_put_contents("$target.nouveau", $zip->getFromIndex($i)) === false) throw new RuntimeException("Écriture impossible : $name");
            rename("$target.nouveau", $target);
            $count++;
            break;
        }
    }
    $zip->close();
    unlink($archive);
    return "$count fichiers installés";
}

function set_config(array $values): string
{
    if (is_file(APP . '/config.php')) throw new RuntimeException('Les réglages existent déjà');
    try {
        new PDO("mysql:host=$values[host];dbname=$values[name];charset=utf8mb4", $values['user'], $values['password'], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_TIMEOUT => 10]);
    } catch (PDOException) {
        throw new RuntimeException('La base refuse ces informations. Vérifie le nom, l’utilisateur et le mot de passe.');
    }
    $settings = [
        'APP_URL' => SITE, 'DB_HOST' => $values['host'], 'DB_NAME' => $values['name'], 'DB_USER' => $values['user'], 'DB_PASSWORD' => $values['password'],
        'JWT_SECRET' => bin2hex(random_bytes(48)),
    ] + require APP . '/config.exemple.php';
    file_put_contents(APP . '/config.php', "<?php\nreturn " . var_export($settings, true) . ";\n");
    chmod(APP . '/config.php', 0600);
    require_once APP . '/app.php';
    Schema::prepare();
    return 'Réglages enregistrés, base prête';
}

function load_backup(?array $file): string
{
    if (!$file || $file['error'] !== UPLOAD_ERR_OK) throw new RuntimeException('Aucune sauvegarde reçue');
    require_once APP . '/app.php';
    Backup::restore($file['tmp_name']);
    return 'Sauvegarde chargée. ' . count_rows();
}

const COPY_KEY = APP . '/cle-copie.php'; // moitié secrète de la clé, le temps d'une copie

// Donne la moitié publique : elle sert à chiffrer, seul ce serveur peut ouvrir le résultat
function new_copy_key(): string
{
    $pair = sodium_crypto_box_keypair();
    file_put_contents(COPY_KEY, "<?php\nreturn '" . bin2hex(sodium_crypto_box_secretkey($pair)) . "';\n");
    chmod(COPY_KEY, 0600);
    return 'Clé publique : ' . bin2hex(sodium_crypto_box_publickey($pair));
}

// Fichier : clé publique de l'expéditeur (32), iv (12), sceau (16), sauvegarde chiffrée en AES-256-GCM
function fetch_copy(string $name, string $sha256): string
{
    if (!preg_match('/^[0-9a-f]{32}\.bin$/D', $name)) throw new RuntimeException('Nom de fichier inconnu');
    if (!is_file(COPY_KEY)) throw new RuntimeException('Clé de copie absente');
    $call = curl_init(SITE . "/$name");
    curl_setopt_array($call, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 40, CURLOPT_FAILONERROR => true, CURLOPT_PROTOCOLS_STR => 'https', CURLOPT_USERAGENT => 'agoge-copie/1.0', CURLOPT_HTTPHEADER => ['Accept: */*']]);
    $data = curl_exec($call);
    if (!is_string($data)) throw new RuntimeException('Ancien serveur injoignable : ' . curl_error($call));
    if (!hash_equals($sha256, hash('sha256', $data))) throw new RuntimeException('Le fichier reçu n’est pas celui attendu');
    $sender = substr($data, 0, 32);
    $key = hash_hkdf('sha256', sodium_crypto_scalarmult(hex2bin(require COPY_KEY), $sender), 32, 'agoge-copie', $sender);
    $backup = openssl_decrypt(substr($data, 60), 'aes-256-gcm', $key, OPENSSL_RAW_DATA, substr($data, 32, 12), substr($data, 44, 16));
    if ($backup === false) throw new RuntimeException('Déchiffrement impossible');
    $path = APP . '/copie-' . bin2hex(random_bytes(8)) . '.sql.gz';
    try {
        file_put_contents($path, $backup);
        require_once APP . '/app.php';
        Backup::restore($path);
    } finally {
        if (is_file($path)) unlink($path);
    }
    unlink(COPY_KEY);
    return 'Sauvegarde chargée. ' . count_rows();
}

// Nombre de lignes de chaque table, à comparer avec l'ancien serveur
function count_rows(): string
{
    require_once APP . '/app.php';
    $counts = array_map(fn($row) => array_values($row)[0], DB::all('SHOW TABLES'));
    return implode(' | ', array_map(fn($table) => "$table " . DB::get("SELECT COUNT(*) AS n FROM `$table`")['n'], $counts));
}

$message = '';
if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST') {
    try {
        if (!hash_equals(KEY_HASH, hash('sha256', (string) ($_POST['key'] ?? '')))) throw new RuntimeException('Clé fausse');
        $message = match ($_POST['action'] ?? '') {
            'code' => get_code((string) $_POST['commit']),
            'config' => set_config(array_map(fn($name) => trim((string) ($_POST[$name] ?? '')), ['host' => 'host', 'name' => 'name', 'user' => 'user', 'password' => 'password'])),
            'backup' => load_backup($_FILES['backup'] ?? null),
            'copy-key' => new_copy_key(),
            'copy' => fetch_copy((string) ($_POST['file'] ?? ''), (string) ($_POST['sha256'] ?? '')),
            'count' => count_rows(),
            'end' => unlink(__FILE__) ? 'Page d’installation retirée' : 'Retrait impossible',
        };
    } catch (Throwable $e) {
        http_response_code(400);
        $message = $e instanceof RuntimeException && !$e instanceof PDOException ? $e->getMessage() : 'Erreur : ' . $e::class . ' ligne ' . $e->getLine();
    }
}
?>
<!DOCTYPE html>
<html lang="fr">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Installation d'Agoge</title>
<style>
  body { font: 17px/1.5 system-ui; max-width: 30rem; margin: 2rem auto; padding: 0 1rem; background: #14110f; color: #eee }
  label { display: block; margin: 1rem 0 }
  input { display: block; width: 100%; box-sizing: border-box; font: inherit; padding: .7rem; border-radius: .5rem; border: 1px solid #665; background: #221d19; color: inherit }
  button { font: inherit; font-weight: 600; padding: .8rem 1.2rem; border: 0; border-radius: .5rem; background: #d9a441; color: #14110f }
  .message { padding: .8rem; border: 1px solid #d9a441; border-radius: .5rem }
</style>
<h1>Installation d'Agoge</h1>
<?php if ($message !== '') { ?><p class="message"><?= htmlspecialchars($message) ?></p><?php } ?>
<?php if (is_file(APP . '/config.php')) { ?>
<p>Les réglages de la base sont enregistrés. Tu n'as plus rien à faire ici.</p>
<?php } else { ?>
<p>Recopie les informations de la base de données que LWS t'a données. Elles restent sur ton hébergement.</p>
<form method="post" autocomplete="off">
  <input type="hidden" name="action" value="config">
  <input type="hidden" name="key">
  <label>Serveur <input name="host" required autocapitalize="none" value="localhost"></label>
  <label>Nom de la base <input name="name" required autocapitalize="none"></label>
  <label>Utilisateur <input name="user" required autocapitalize="none"></label>
  <label>Mot de passe <input name="password" type="password" required></label>
  <button>Enregistrer</button>
</form>
<script nonce="agoge">
  // La clé est à la fin du lien, après # : elle n'est ni envoyée ni notée dans les journaux du serveur
  const key = document.querySelector('[name=key]');
  key.value = sessionStorage.cle = location.hash.slice(1) || sessionStorage.cle || '';
  history.replaceState(null, '', location.pathname);
</script>
<?php } ?>
</html>
