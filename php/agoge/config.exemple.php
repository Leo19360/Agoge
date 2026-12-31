<?php
/* Réglages du site. À copier sous le nom config.php, qui n'est jamais envoyé sur GitHub.
   La page d'installation le crée toute seule. */
return [
    'NODE_ENV' => 'production',
    'APP_URL' => 'https://gym-agoge.fr', // les visites en http y sont renvoyées en https
    'TIMEZONE' => 'Europe/Paris',

    'DB_HOST' => 'localhost',
    'DB_NAME' => '',
    'DB_USER' => '',
    'DB_PASSWORD' => '',

    // Signe les sessions : qui le connaît peut ouvrir n'importe quel compte. 32 caractères au hasard, au moins.
    'JWT_SECRET' => '',

    // Mot de passe oublié : « php » envoie avec le serveur, sinon smtp://identifiant:motdepasse@serveur:587
    'SMTP_URL' => '',
    'MAIL_FROM' => '',

    // Place maximale dans la base (1 Go chez LWS), en Mo : photos, puis discussions
    'PHOTOS_MAX_MB' => '350',
    'CHAT_MAX_MB' => '350',
];
