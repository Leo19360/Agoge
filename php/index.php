<?php
/* Toutes les demandes que .htaccess ne sert pas lui-même arrivent ici */
require __DIR__ . '/agoge/app.php';
run_site(__DIR__);
