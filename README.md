# Agoge

Suivi sportif pour la musculation : programmes et séances, progression par exercice, journal alimentaire, eau, poids, mensurations et photos. L'application s'installe sur le téléphone et continue de fonctionner sans réseau.

## Installer

Il faut [Node.js](https://nodejs.org) 20 ou plus récent, et MySQL ou MariaDB (Laragon convient).

1. Copie `.env.example` en `.env`, puis remplis les accès à la base et `JWT_SECRET`.
2. Lance :

```bash
npm install
npm start
```

3. Ouvre http://localhost:3000.

La base, les tables et les aliments de référence se créent au premier démarrage. Une base existante est mise à jour sans perdre les comptes ni les journaux.

Trois fonctions dépendent de la façon dont le site est ouvert ou réglé :

| Fonction | Ce qu'il faut |
| --- | --- |
| Lien « Mot de passe oublié » | `SMTP_URL`, `MAIL_FROM` et `APP_URL` dans `.env`. Sans eux, `npm run reset-password -- adresse@exemple.fr` crée le lien à la main. |
| Scan des codes-barres | Le site ouvert en https, ou sur `localhost`. |
| Rappels | Le site ouvert en https, et le serveur allumé à l'heure du rappel. Sur iPhone (iOS 16.4 ou plus récent), Agoge doit être ajouté à l'écran d'accueil. |

## Mettre en ligne depuis chez soi

Un tunnel Cloudflare relie le nom de domaine au serveur sans ouvrir de port sur la box. Le domaine doit être géré par un compte Cloudflare, gratuit. Dans `.env`, règle alors `NODE_ENV=production`, `JWT_SECRET` et `APP_URL` avec l'adresse du site. Le tunnel doit viser `http://127.0.0.1:3000` : le serveur ne répond qu'à sa propre machine, sauf si `HOST` dit le contraire.

L'inscription est ouverte à tous. Pour protéger la machine, une même connexion crée au plus 10 comptes par heure, un compte garde au plus 100 Mo de photos, et tous les comptes ensemble 2 Go (`PHOTOS_MAX_MB`).

## Sécurité

Les tests automatiques vérifient ces points, sauf le nettoyage des photos, qui se fait dans le navigateur :

- Toute route de l'API exige une connexion, sauf celles de l'écran d'accueil. Une nouvelle route oubliée fait échouer les tests.
- Un compte ne peut ni lire, ni modifier, ni effacer les données d'un autre.
- Les photos n'ont pas d'adresse publique. L'application les redessine avant l'envoi, ce qui retire le lieu et l'appareil enregistrés par le téléphone.
- Après 10 échecs, une adresse ne peut plus se connecter pendant 15 minutes. Un compte n'accepte pas plus de 60 échecs par heure, toutes adresses confondues.
- En production, le serveur refuse de démarrer si `JWT_SECRET` compte moins de 32 caractères.

Ce que le site ne peut pas protéger seul :

- Le disque du serveur contient la base, les photos, les sauvegardes et `.env` en clair. Chiffre-le, avec BitLocker par exemple : sinon, qui prend le disque lit tout.
- Cloudflare déchiffre le trafic pour le transmettre au tunnel.
- L'inscription dit si une adresse a déjà un compte, faute d'e-mail de confirmation.
- Le navigateur charge les photos des produits chez Open Food Facts, qui voit donc l'adresse IP du visiteur.

## Sauvegarder et restaurer

Le serveur sauvegarde la base chaque jour à partir de 3 h, ou dès qu'il démarre s'il était éteint la nuit. Il garde les 14 dernières copies dans le dossier `backups`. Une copie posée sur le même disque que la base disparaît avec lui : règle `BACKUP_DIR` dans `.env` vers un autre disque.

```bash
npm run backup
npm run restore -- backups/agoge-2026-12-22.sql.gz
```

La première commande fait une copie tout de suite, jamais effacée automatiquement. La seconde remplace le contenu de la base ; arrête le site avant de la lancer. L'état d'avant est gardé dans un fichier `agoge-avant-restauration-…`. Les produits importés dans la table `aliments` ne font pas partie des copies.

## Coach et athlète

L'onglet « Coaching » relie deux comptes, et tout s'y passe : invitations, discussions, code de secours. Le coach crée un code et l'envoie lui-même ; l'athlète voit qui l'invite, puis accepte. Un compte peut avoir un coach et des athlètes à la fois. Le coach ne voit que ce que l'athlète lui envoie dans la discussion. Ses séances, objectifs et repas ne changent le compte de l'athlète que lorsque celui-ci touche « Ajouter ». Chacun peut couper le lien : la discussion est effacée, les séances ajoutées restent, et les objectifs d'avant reviennent.

Les messages et les photos sont chiffrés dans l'appareil (`public/js/chatCrypto.js`). La clé privée n'arrive sur le serveur que chiffrée, par le mot de passe et par un code de secours. Après un mot de passe oublié, elle revient par un appareil qui l'a encore, par le code de secours ou par l'ancien mot de passe. Sans aucun des trois, les anciens messages sont perdus.

Ce que ce chiffrement ne cache pas :

- Le serveur sait qui parle à qui, quand, et la taille des messages.
- Une séance, un objectif ou un repas ajouté au compte est enregistré en clair, comme le reste du site.
- Le serveur fournit aussi le code de la page. Qui en prend le contrôle pourrait le modifier pour lire les messages suivants. Le numéro de sécurité, sous le cadenas de la discussion, permet de vérifier les clés, pas le code.

Les notifications disent « Nouveau message », rien de plus. `CHAT_MAX_MB` limite la place prise par toutes les discussions.

## Cardio

Un programme peut contenir du cardio (course, marche, vélo ou autre) : une durée à la place des séries, avec son minuteur. Le minuteur se règle au départ, se met en pause et s'allonge ; la durée vraiment faite est notée dans l'historique. Il est gardé dans l'appareil et reprend au bon endroit si la page se ferme, mais un téléphone verrouillé ne sonne pas à la fin.

## Importer ses séances

Sur la page Séances, « Importer » lit un programme copié depuis des notes, un message ou un tableau, par exemple `Développé couché 4x10 80kg repos 2min`. Un aperçu montre ce qui a été compris et ce qui n'est pas repris, puis chaque jour devient un programme. La lecture se fait dans l'appareil (`public/js/components/programParser.js`) : le texte n'est envoyé nulle part, seuls les programmes créés le sont. Si une écriture est mal lue, ajoute-la à `tests/program-parser.test.js`.

## Les aliments

Toutes les pages utilisent la même recherche et la même forme d'aliment, avec des valeurs pour 100 g ou 100 ml.

| Source | Contenu | Utilisée quand |
| --- | --- | --- |
| Aliments de référence | 162 aliments, `data/generic_foods_seed.json` | pendant la frappe et dans les recettes |
| Table `aliments` | produits importés avec `scripts/import-aliments.js`, facultatif | recherche complète, code-barres |
| Open Food Facts | produits du commerce | recherche complète, code-barres |

Open Food Facts limite le nombre de demandes par minute. L'application ne l'appelle donc que lorsqu'on valide la recherche, et garde les réponses 6 heures. La recherche montre les produits vendus en France dont les trois macros sont remplies et cohérentes avec les calories, les plus scannés d'abord. S'il ne répond pas, les aliments d'Agoge restent disponibles.

Les valeurs suivent la règle des étiquettes européennes : les glucides ne contiennent pas les fibres, et les calories valent 4 kcal par gramme de protéines et de glucides, 9 de lipides et 2 de fibres. Ciqual ajoute l'alcool, les acides et les polyols quand il y en a. `npm test` vérifie que chaque aliment reste cohérent avec ce calcul. Pour ajouter un aliment, prends d'abord ses valeurs dans Ciqual. Les tables américaines comptent les fibres dans les glucides : il faut alors les retirer.

Les totaux des recettes sont toujours calculés à partir de leurs ingrédients. Pour ajouter une recette fournie, complète `data/recipes_seed.json` avec des noms présents dans les aliments de référence.

## Organisation

- `server/` : API Express. `foodSearch.js` cherche et normalise les aliments, `openFoodFacts.js` interroge Open Food Facts, `recipeEngine.js` calcule les recettes, `db.js` crée et met à jour la base. `progression.js` calcule les records et la charge conseillée, `reminders.js` choisit les rappels à envoyer, `push.js` les envoie, `backup.js` sauvegarde la base, `limits.js` fixe les limites de fréquence, `goals.js` choisit les objectifs du jour (les siens ou ceux du coach).
- `public/` : l'interface, sans framework ni étape de compilation. `js/ui.js` regroupe les outils communs, `js/pages/` les pages, `css/style.css` les styles et les quatre thèmes.
- `scripts/generate-icons.js` : régénère `public/js/icons.js` (`npm run icons`).
- `scripts/copy-scanner.js` : recopie le lecteur de codes-barres dans `public/vendor/scanner` après une mise à jour (`npm run scanner`).
- `scripts/migrate-sqlite-to-mysql.js` et `scripts/export-sqlite-to-sql.js` : reprise des comptes de l'ancienne version, qui utilisait SQLite.

Dans l'interface, écris toujours le HTML avec `` UI.html`...` `` : les valeurs insérées sont échappées automatiquement.

## Tester

```bash
npm test
```

Les tests de l'API et de l'espace coach utilisent leur propre base, `agoge_test`, chacun leur tour, et un faux Open Food Facts. Ils sont ignorés si MySQL n'est pas démarré. GitHub lance tous les tests, avec MariaDB, sur chaque pull request (`.github/workflows/tests.yml`).

## Sources et licences

- Aliments de référence, 151 sur 162 : Anses, table de composition nutritionnelle des aliments [Ciqual 2020](https://ciqual.anses.fr) (CC BY 4.0). `source_ref` est le code Ciqual de l'aliment.
- Neuf aliments sans équivalent convenable dans Ciqual : Food nutrition data from TempoLife (tempolife.app), CC-BY-4.0, d'après USDA FoodData Central. Valeurs modifiées : fibres retirées des glucides, calories recalculées.
- Skyr nature et Coca-Cola Zero : valeurs des étiquettes.
- Produits du commerce : [Open Food Facts](https://fr.openfoodfacts.org), base sous licence ODbL, photos sous licence CC-BY-SA.
- Polices Barlow, Cinzel et Big Shoulders : SIL Open Font License, voir `public/fonts/LICENSE-OFL.txt`.
- Icônes : Font Awesome Free (CC BY 4.0), via react-icons.
- Lecteur de codes-barres : [barcode-detector](https://github.com/Sec-ant/barcode-detector) et [zxing-wasm](https://github.com/Sec-ant/zxing-wasm) (MIT), qui contient ZXing-C++ (Apache 2.0). Textes dans `public/vendor/scanner`.
