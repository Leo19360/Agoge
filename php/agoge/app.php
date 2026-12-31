<?php
/* ============================================
   AGOGE - Démarrage : charge le code, répond à une demande
   ============================================ */
declare(strict_types=1);

foreach (['base', 'database', 'validation', 'limits', 'progression', 'foods', 'services', 'jobs', 'schema'] as $module) require_once __DIR__ . "/$module.php";
foreach (['auth', 'body', 'meals', 'reminders', 'export', 'nutrition', 'sessions', 'coach'] as $module) require_once __DIR__ . "/routes/$module.php";
Routes::add('GET', '/health', fn() => ['status' => 'ok'], open: true);

function answer(Request $req, string $public): Response
{
    // Une adresse mal codée, comme /%E0%A4%A
    if (preg_match('/%(?![0-9A-Fa-f]{2})/', $req->path) || !mb_check_encoding(rawurldecode($req->path), 'UTF-8')) throw new Refusal(400, 'Demande invalide');
    if ($req->path !== '/api' && !str_starts_with($req->path, '/api/')) {
        // Toute autre adresse ouvre l'application, qui choisit sa page
        if (!in_array($req->method, ['GET', 'HEAD'], true)) return new Response(['error' => 'Page not found'], 404);
        header('Cache-Control: no-cache'); // sinon une mise à jour reste invisible
        return new Response(file_get_contents("$public/index.html"), type: 'text/html; charset=utf-8');
    }
    // Données personnelles : ni Cloudflare, ni l'hébergeur, ni le navigateur ne doivent en garder une copie
    header('Cache-Control: no-store');
    if ($req->path === '/api/health') return Routes::run($req);
    jwt_secret(); // rien ne marche sans un vrai secret
    Schema::prepare();
    Limits::hit('api', $req);
    $req->readJson();
    return Routes::run($req);
}

function run_site(string $public): void
{
    security_headers();
    // Une visite en http est renvoyée vers https. L'adresse vient du réglage, jamais de la demande.
    if (is_production() && str_starts_with(app_url(), 'https://') && visitor_scheme() === 'http') {
        header('Location: ' . app_url() . ($_SERVER['REQUEST_URI'] ?? '/'), true, 308);
        return;
    }
    $req = new Request();
    try {
        $response = answer($req, $public);
    } catch (Refusal $e) {
        $response = new Response(['error' => $e->getMessage()] + $e->extra, $e->status);
    } catch (Throwable $e) {
        // Le détail reste dans le journal du serveur, jamais dans la réponse
        log_error("$req->method $req->path", $e);
        $response = new Response(['error' => 'Erreur serveur'], 500);
    }
    try {
        Limits::settle($response->status);
    } catch (Throwable $e) {
        log_error('limites', $e);
    }
    if (jobs_late()) {
        later(function () {
            Schema::prepare();
            run_jobs();
        });
    }
    $response->send();
    if (!later()) return;
    if (function_exists('fastcgi_finish_request')) fastcgi_finish_request();
    foreach (later() as $task) {
        try {
            $task();
        } catch (Throwable $e) {
            log_error('après la réponse', $e);
        }
    }
}
