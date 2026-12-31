<?php
/* Commandes du serveur, à lancer dans un terminal :
   php commande.php taches                 rappels et sauvegarde de nuit (tâche cron, chaque minute)
   php commande.php sauvegarde             sauvegarde la base tout de suite ; jamais effacée automatiquement
   php commande.php restaurer FICHIER      remet la base dans l'état d'une sauvegarde
   php commande.php mot-de-passe ADRESSE   crée un lien de réinitialisation, valable une heure */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/app.php';

try {
    $argument = $argv[2] ?? '';
    switch ($argv[1] ?? '') {
        case 'taches':
            Schema::prepare();
            run_jobs();
            break;
        case 'sauvegarde':
            echo 'Base sauvegardée : ', Backup::save(Backup::labelled('manuelle')), "\n";
            break;
        case 'restaurer':
            if ($argument === '') throw new RuntimeException('Indique le fichier à restaurer');
            echo "Base restaurée. Son état d'avant est gardé dans ", Backup::restore($argument), "\n";
            break;
        case 'mot-de-passe':
            Schema::prepare();
            $user = DB::get('SELECT id FROM users WHERE email = ?', normalize_email(trim($argument)));
            if (!$user) throw new RuntimeException('Aucun compte avec cette adresse');
            echo "Lien valable une heure, à ouvrir dans le navigateur :\n", app_url(), '/#/mot-de-passe/', create_reset_token($user['id']), "\n";
            break;
        default:
            throw new RuntimeException('Commandes : taches, sauvegarde, restaurer FICHIER, mot-de-passe ADRESSE');
    }
} catch (Throwable $e) {
    fwrite(STDERR, $e->getMessage() . "\n");
    exit(1);
}
