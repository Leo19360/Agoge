/* Tests de l'API avec une vraie base MySQL/MariaDB et un faux Open Food Facts.
   Ils utilisent leur propre base (agoge_test), jamais celle de l'application.
   Sans serveur MySQL joignable, ils sont ignorés. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const OFF_PRODUCTS = {
  '3017620422003': {
    code: '3017620422003', product_name: 'Nutella', brands: 'Ferrero', serving_quantity: 15,
    allergens_tags: ['en:milk', 'en:nuts'],
    nutriments: { energy_100g: 2255, 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 }
  }
};
let offDown = false;

const offServer = http.createServer((req, res) => {
  if (offDown) { res.statusCode = 503; return res.end(); }
  const url = new URL(req.url, 'http://off');
  const code = (url.pathname.match(/product\/(\d+)/) || [])[1];
  res.setHeader('content-type', 'application/json');
  if (!code) return res.end(JSON.stringify({ products: Object.values(OFF_PRODUCTS) }));
  const product = OFF_PRODUCTS[code];
  res.statusCode = product ? 200 : 404;
  res.end(JSON.stringify({ code, status: product ? 1 : 0, product }));
});

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.2, `${message || ''} ${actual} au lieu de ${expected}`);

test('API', async (t) => {
  process.env.OFF_BASE_URL = `http://127.0.0.1:${await listen(offServer)}`;
  process.env.DB_NAME = process.env.DB_TEST_NAME || 'agoge_test';
  process.env.DATABASE_URL = process.env.MYSQL_URL = process.env.MYSQL_DATABASE_URL = '';
  const db = require('../server/db');
  const server = http.createServer(require('../server/app'));
  t.after(async () => {
    server.close();
    offServer.close();
    await db.close();
  });

  try {
    await db.init();
  } catch (e) {
    return t.skip(`MySQL injoignable : ${e.message}`);
  }
  const base = `http://127.0.0.1:${await listen(server)}/api`;

  let token = '';
  async function call(method, path, body) {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  const date = '2026-01-15';

  await t.test('inscription sans âge ni taille', async () => {
    const { status, body } = await call('POST', '/auth/register', {
      name: 'Test', email: `test-${Date.now()}@example.com`, password: 'Motdepasse1', age: '', height: '', goal: 'maintien'
    });
    assert.ok(status < 300, JSON.stringify(body));
    token = body.token;
  });

  await t.test('le journal exige une connexion', async () => {
    const res = await fetch(`${base}/nutrition/entries?date=${date}`);
    assert.equal(res.status, 401);
  });

  await t.test('recherche rapide : aliments de référence, sans Open Food Facts', async () => {
    const { body } = await call('GET', '/nutrition/search?q=riz&scope=quick');
    assert.equal(body.remote, 'skipped');
    assert.equal(body.foods[0].name, 'Riz blanc cuit');
    assert.ok(body.foods.every((f) => f.source === 'generic'));
  });

  await t.test('recherche complète, puis Open Food Facts en panne', async () => {
    const full = await call('GET', '/nutrition/search?q=nutella');
    assert.equal(full.body.remote, 'ok');
    const nutella = full.body.foods.find((f) => f.ref === '3017620422003');
    assert.equal(nutella.calories, 539);
    assert.equal(nutella.allergens, 'lait, fruits à coque');

    offDown = true;
    const down = await call('GET', '/nutrition/search?q=poulet');
    offDown = false;
    assert.equal(down.status, 200);
    assert.equal(down.body.remote, 'unavailable');
    assert.ok(down.body.foods.length > 0);
  });

  await t.test('code-barres : trouvé, inconnu, invalide, service en panne', async () => {
    assert.equal((await call('GET', '/nutrition/barcode/3017620422003')).body.name, 'Nutella');
    assert.equal((await call('GET', '/nutrition/barcode/4000000000001')).status, 404);
    assert.equal((await call('GET', '/nutrition/barcode/abc')).status, 400);
    offDown = true;
    const down = await call('GET', '/nutrition/barcode/4000000000002');
    offDown = false;
    assert.equal(down.status, 503);
  });

  await t.test('journal : ajout, nouvelle quantité recalculée, récents, suppression', async () => {
    const added = await call('POST', '/nutrition/entries', {
      date, food_name: 'Nutella', quantity: 15, unit: 'g', meal_type: 'petit_dejeuner',
      source: 'off', source_ref: '3017620422003', calories: 80.85, proteins: 0.945, carbs: 8.625, fats: 4.635
    });
    assert.ok(added.status < 300, JSON.stringify(added.body));
    const id = added.body.entry.id;
    assert.equal(added.body.entry.source_ref, '3017620422003');

    await call('PUT', `/nutrition/entries/${id}`, { quantity: 30 });
    const journal = (await call('GET', `/nutrition/entries?date=${date}`)).body;
    near(journal.totals.calories, 161.7, 'calories');
    near(journal.totals.fats, 9.27, 'lipides');

    const recent = (await call('GET', '/nutrition/recent')).body;
    near(recent[0].calories, 539, 'récent ramené à 100 g');

    await call('DELETE', `/nutrition/entries/${id}`);
    assert.equal((await call('GET', `/nutrition/entries?date=${date}`)).body.entries.length, 0);
  });

  await t.test('recettes : totaux égaux à la somme des ingrédients', async () => {
    const recipes = (await call('GET', '/nutrition/recipes')).body;
    assert.ok(recipes.length >= 7);
    for (const recipe of recipes) {
      const sum = recipe.ingredients.reduce((total, i) => total + (i.calories_per_100g * i.grams) / 100, 0);
      assert.ok(Math.abs(sum - recipe.calories) <= 1, `${recipe.name} : ${recipe.calories}, ingrédients ${sum}`);
    }
  });

  await t.test('recette fournie : une demi-portion compte pour moitié dans le journal', async () => {
    const recipe = (await call('GET', '/nutrition/recipes')).body.find((r) => r.name === 'Carbonara');
    const added = await call('POST', `/nutrition/recipes/${recipe.id}/add`, { date, meal_type: 'diner', grams: recipe.serving_size_g / 2 });
    assert.ok(added.status < 300, JSON.stringify(added.body));
    near((await call('GET', `/nutrition/entries?date=${date}`)).body.totals.calories, recipe.calories / 2);
  });

  await t.test('recette perso : ingrédient inconnu refusé, suppression réservée à son auteur', async () => {
    const unknown = await call('POST', '/nutrition/recipes', { name: 'Mystère', ingredients: [{ name: 'Zorglub', grams: 100 }] });
    assert.equal(unknown.status, 400);
    const mine = await call('POST', '/nutrition/recipes', { name: 'Riz seul', ingredients: [{ name: 'Riz blanc cuit', grams: 200 }] });
    assert.ok(mine.status < 300, JSON.stringify(mine.body));
    const rice = (await call('GET', '/nutrition/search?q=riz blanc cuit&scope=quick')).body.foods[0];
    near(mine.body.calories, rice.calories * 2);
    assert.ok((await call('DELETE', `/nutrition/recipes/${mine.body.id}`)).status < 300);
    const provided = (await call('GET', '/nutrition/recipes')).body[0];
    assert.equal((await call('DELETE', `/nutrition/recipes/${provided.id}`)).status, 404);
  });

  await t.test('progression : dernière séance et charge conseillée, sans les données des autres comptes', async () => {
    const program = (await call('POST', '/sessions', {
      name: 'Pecs', exercises: [{ name: 'Développé couché', muscle_group: 'Pectoraux', sets: [{ target_reps: '8', target_weight: 60 }, { target_reps: '8', target_weight: 60 }] }]
    })).body;
    assert.deepEqual((await call('GET', '/sessions/progress')).body, [], 'un programme non terminé ne compte pas');
    for (const set of program.exercises[0].sets) await call('PUT', `/sessions/sets/${set.id}`, { reps: 8, weight: 60, done: true });
    await call('POST', `/sessions/${program.id}/complete`, { date });
    const [bench] = (await call('GET', '/sessions/progress')).body;
    assert.equal(bench.key, program.exercises[0].key);
    assert.deepEqual(bench.last, { date, sets: [{ weight: 60, reps: 8 }, { weight: 60, reps: 8 }] });
    assert.deepEqual(bench.suggestion, { action: 'up', weight: 62.5 });

    const mine = token;
    token = (await call('POST', '/auth/register', { name: 'Autre', email: `autre-${Date.now()}@example.com`, password: 'Motdepasse1' })).body.token;
    assert.deepEqual((await call('GET', '/sessions/progress')).body, []);
    token = mine;
  });

  await t.test('mensurations partielles acceptées', async () => {
    const { status, body } = await call('POST', '/body/measurements', { date, arms: 36.5 });
    assert.ok(status < 300, JSON.stringify(body));
    const saved = (await call('GET', '/body/measurements')).body[0];
    assert.equal(saved.arms, 36.5);
    assert.equal(saved.waist, null);
  });

  await t.test('les anciens proxys ouverts à tous ont disparu', async () => {
    const res = await fetch(`${base}/proxy-image?url=http://127.0.0.1/`);
    assert.ok(!(res.headers.get('content-type') || '').startsWith('image/'));
    assert.notEqual(res.status, 200);
  });
});
