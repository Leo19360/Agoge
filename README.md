# Agoge

Suivi sportif pour la musculation : programmes et séances, journal alimentaire, eau, poids, mensurations et photos. L'application s'installe sur le téléphone et continue de fonctionner sans réseau.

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

## Les aliments

Toutes les pages utilisent la même recherche et la même forme d'aliment, avec des valeurs pour 100 g ou 100 ml.

| Source | Contenu | Utilisée quand |
| --- | --- | --- |
| Aliments de référence | 154 aliments, `data/generic_foods_seed.json` | pendant la frappe et dans les recettes |
| Table `aliments` | produits importés avec `scripts/import-aliments.js`, facultatif | recherche complète, code-barres |
| Open Food Facts | produits du commerce | recherche complète, code-barres |

Open Food Facts limite le nombre de recherches par minute. L'application ne l'appelle donc que lorsqu'on valide la recherche, et garde les réponses 6 heures. S'il ne répond pas, les aliments d'Agoge restent disponibles.

Les valeurs suivent la règle des étiquettes européennes : les glucides ne contiennent pas les fibres, et les calories valent 4 kcal par gramme de protéines et de glucides, 9 de lipides et 2 de fibres. Ciqual ajoute l'alcool, les acides et les polyols quand il y en a. `npm test` vérifie que chaque aliment reste cohérent avec ce calcul. Pour ajouter un aliment, prends d'abord ses valeurs dans Ciqual. Les tables américaines comptent les fibres dans les glucides : il faut alors les retirer.

Les totaux des recettes sont toujours calculés à partir de leurs ingrédients. Pour ajouter une recette fournie, complète `data/recipes_seed.json` avec des noms présents dans les aliments de référence.

## Organisation

- `server/` : API Express. `foodSearch.js` cherche et normalise les aliments, `openFoodFacts.js` interroge Open Food Facts, `recipeEngine.js` calcule les recettes, `db.js` crée et met à jour la base.
- `public/` : l'interface, sans framework ni étape de compilation. `js/ui.js` regroupe les outils communs, `js/pages/` les pages, `css/style.css` les styles et les quatre thèmes.
- `scripts/generate-icons.js` : régénère `public/js/icons.js` (`npm run icons`).

Dans l'interface, écris toujours le HTML avec `` UI.html`...` `` : les valeurs insérées sont échappées automatiquement.

## Tester

```bash
npm test
```

Les tests de l'API utilisent leur propre base, `agoge_test`, et un faux Open Food Facts. Ils sont ignorés si MySQL n'est pas démarré.

## Sources et licences

- Aliments de référence, 143 sur 154 : Anses, table de composition nutritionnelle des aliments [Ciqual 2020](https://ciqual.anses.fr) (CC BY 4.0). `source_ref` est le code Ciqual de l'aliment.
- Neuf aliments sans équivalent convenable dans Ciqual : Food nutrition data from TempoLife (tempolife.app), CC-BY-4.0, d'après USDA FoodData Central. Valeurs modifiées : fibres retirées des glucides, calories recalculées.
- Skyr nature et Coca-Cola Zero : valeurs des étiquettes.
- Produits du commerce : [Open Food Facts](https://fr.openfoodfacts.org), base sous licence ODbL, photos sous licence CC-BY-SA.
- Polices Barlow, Cinzel et Big Shoulders : SIL Open Font License, voir `public/fonts/LICENSE-OFL.txt`.
- Icônes : Font Awesome Free (CC BY 4.0), via react-icons.
