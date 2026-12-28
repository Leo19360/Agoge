/* Tests de l'API avec une vraie base MySQL/MariaDB et un faux Open Food Facts.
   Ils utilisent leur propre base (agoge_test), jamais celle de l'application.
   Sans serveur MySQL joignable, ils sont ignorés. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { lockDatabase } = require('./helpers');

const OFF_PRODUCTS = {
  '3017620422003': {
    code: '3017620422003', product_name: 'Nutella', brands: 'Ferrero', serving_quantity: 15,
    allergens_tags: ['en:milk', 'en:nuts'],
    nutriments: { energy_100g: 2255, 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 }
  }
};
// La recherche rend les marques et les allergènes autrement que la fiche d'un produit
const OFF_HITS = [
  { code: '3017620422003', product_name: 'Nutella', brands: ['xx:ferrero', 'xx:Nutella'], serving_quantity: 15, allergens: ['en:milk', 'en:nuts'],
    nutriments: { 'energy-kcal_100g': 539, 'energy-kj_100g': 2255, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 } },
  { code: '3017620422999', product_name: 'Nutella sans protéines renseignées', nutriments: { 'energy-kcal_100g': 539, carbohydrates_100g: 57.5, fat_100g: 30.9 } },
  { code: '3017620422998', product_name: 'Nutella sans valeurs' }
];
const offSearches = [];
let offDown = false;

const offServer = http.createServer((req, res) => {
  if (offDown) { res.statusCode = 503; return res.end(); }
  const url = new URL(req.url, 'http://off');
  const code = (url.pathname.match(/product\/(\d+)/) || [])[1];
  res.setHeader('content-type', 'application/json');
  if (url.pathname === '/search') {
    offSearches.push(url.searchParams);
    return res.end(JSON.stringify({ hits: OFF_HITS, count: OFF_HITS.length }));
  }
  const product = OFF_PRODUCTS[code];
  res.statusCode = product ? 200 : 404;
  res.end(JSON.stringify({ code, status: product ? 1 : 0, product }));
});

// Faux serveur d'e-mail : accepte tout et garde les messages reçus
const mails = [];
const smtpServer = net.createServer((socket) => {
  let data = null;
  socket.write('220 test\r\n');
  socket.on('data', (chunk) => {
    for (const line of chunk.toString().split('\r\n').slice(0, -1)) {
      if (data) {
        if (line === '.') { mails.push(data.join('\n')); data = null; socket.write('250 ok\r\n'); } else data.push(line);
      } else if (line === 'DATA') { data = []; socket.write('354 ok\r\n'); } else if (line === 'QUIT') socket.end('221 ok\r\n');
      else socket.write('250 ok\r\n');
    }
  });
});
async function nextMail() {
  for (let i = 0; i < 100 && !mails.length; i++) await new Promise((resolve) => { setTimeout(resolve, 20); });
  return mails.shift();
}

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 0.2, `${message || ''} ${actual} au lieu de ${expected}`);

test('API', async (t) => {
  process.env.OFF_BASE_URL = process.env.OFF_SEARCH_URL = `http://127.0.0.1:${await listen(offServer)}`;
  const smtpPort = await listen(smtpServer);
  process.env.SMTP_URL = process.env.MAIL_FROM = process.env.APP_URL = '';
  process.env.PHOTOS_MAX_MB = '1';
  process.env.DB_NAME = process.env.DB_TEST_NAME || 'agoge_test';
  process.env.DATABASE_URL = process.env.MYSQL_URL = process.env.MYSQL_DATABASE_URL = '';
  const uploadsDir = process.env.UPLOADS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agoge-photos-'));
  const backupDir = process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agoge-'));
  const release = await lockDatabase();
  const db = require('../server/db');
  const server = http.createServer(require('../server/app'));
  t.after(async () => {
    server.close();
    offServer.close();
    smtpServer.close();
    fs.rmSync(backupDir, { recursive: true });
    fs.rmSync(uploadsDir, { recursive: true });
    await db.close();
    await release();
  });

  try {
    await db.init();
  } catch (e) {
    if (process.env.CI) throw e; // sur GitHub, des tests ignorés passeraient inaperçus
    return t.skip(`MySQL injoignable : ${e.message}`);
  }
  const base = `http://127.0.0.1:${await listen(server)}/api`;

  let token = '';
  // Chaque appel semble venir d'une autre adresse, comme derrière le tunnel ; `from` en impose une
  let visitor = 0;
  let from = '';
  async function call(method, path, body) {
    const ip = from || `10.0.${(++visitor >> 8) % 256}.${visitor % 256}`;
    const res = await fetch(base + path, {
      method,
      headers: { 'x-forwarded-for': ip, 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  async function signUp(name) {
    token = (await call('POST', '/auth/register', { name, email: `${name}-${Date.now()}@example.com`, password: 'Halteres2026' })).body.token;
  }
  const date = '2026-01-15';

  await t.test('inscription sans âge ni taille', async () => {
    const { status, body } = await call('POST', '/auth/register', {
      name: 'Test', email: `test-${Date.now()}@example.com`, password: 'Halteres2026', age: '', height: '', goal: 'maintien'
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
    assert.equal(nutella.brands, 'Ferrero, Nutella');
    assert.equal(full.body.foods.filter((f) => f.source === 'off').length, 1, 'une fiche sans protéines ne doit pas afficher 0 g');

    // Ce que l'utilisateur tape ne peut pas devenir un filtre de recherche
    await call('GET', `/nutrition/search?q=${encodeURIComponent('Flocons d’avoine "bio" (code:123) AND *')}`);
    assert.equal(offSearches.pop().get('q'), `flocons d'avoine bio code 123 and countries:"en:france"`);
    await call('GET', `/nutrition/search?q=${encodeURIComponent('lait 1,5 %')}`);
    assert.equal(offSearches.pop().get('q'), 'lait countries:"en:france"');
    const count = offSearches.length;
    assert.equal((await call('GET', `/nutrition/search?q=${encodeURIComponent('"(*)"')}`)).body.remote, 'ok');
    assert.equal(offSearches.length, count);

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
    await signUp('autre');
    assert.deepEqual((await call('GET', '/sessions/progress')).body, []);
    token = mine;
  });

  await t.test('cardio : une durée à la place des séries, gardée dans l’historique', async () => {
    const program = (await call('POST', '/sessions', {
      name: 'Jambes et course', exercises: [
        { name: 'Squat', sets: [{ target_reps: '8', target_weight: 60 }] },
        { name: 'Course', muscle_group: 'Cardio', cardio_seconds: 1800, sets: [] }
      ]
    })).body;
    const run = program.exercises[1];
    assert.deepEqual([run.cardio_seconds, run.done_seconds, run.sets], [1800, 0, []]);
    const listed = (await call('GET', '/sessions')).body.find((s) => s.id === program.id);
    assert.deepEqual([listed.nb_exercises, listed.nb_cardio, listed.nb_sets, listed.cardio_seconds], [2, 1, 1, 1800]);

    await call('PUT', `/sessions/exercises/${run.id}`, { done: true, done_seconds: 1500 });
    await call('PUT', `/sessions/exercises/${program.exercises[0].id}`, { done_seconds: 1500 });
    const saved = (await call('POST', `/sessions/${program.id}/complete`, { date })).body;
    assert.deepEqual(saved.exercises.map((e) => [e.done, e.cardio_seconds, e.done_seconds]), [[0, null, 0], [1, 1800, 1500]]);
    const again = (await call('GET', `/sessions/${program.id}`)).body.exercises[1];
    assert.deepEqual([again.done, again.cardio_seconds, again.done_seconds], [0, 1800, 0], 'le programme repart à zéro');
    assert.ok(!(await call('GET', '/sessions/progress')).body.some((p) => p.name === 'Course'));

    const csv = await (await fetch(`${base}/export/seances`, { headers: { authorization: `Bearer ${token}` } })).text();
    assert.match(csv, /;Course;Cardio;;;;25\r\n/);
    for (const cardio_seconds of [30, 40000, 'x']) {
      assert.equal((await call('POST', '/sessions', { name: 'x', exercises: [{ name: 'e', cardio_seconds }] })).status, 400);
    }
    await call('DELETE', `/sessions/${program.id}`);
    await call('DELETE', `/sessions/${saved.id}`);
  });

  await t.test('mensurations partielles acceptées', async () => {
    const { status, body } = await call('POST', '/body/measurements', { date, arms: 36.5 });
    assert.ok(status < 300, JSON.stringify(body));
    const saved = (await call('GET', '/body/measurements')).body[0];
    assert.equal(saved.arms, 36.5);
    assert.equal(saved.waist, null);
  });

  await t.test('copier un jour et garder un repas en favori', async () => {
    const [monday, tuesday, wednesday] = ['2026-02-02', '2026-02-03', '2026-02-04'];
    const add = (food_name, meal_type, calories) => call('POST', '/nutrition/entries', { date: monday, food_name, quantity: 150, unit: 'g', meal_type, source: 'generic', calories, proteins: 1, carbs: 2, fats: 3 });
    await add('Avoine', 'petit_dejeuner', 200);
    await add('Riz', 'dejeuner', 300);
    await add('Poulet', 'dejeuner', 250);
    const journal = async (day) => (await call('GET', `/nutrition/entries?date=${day}`)).body;

    assert.equal((await call('POST', '/meals/copy', { from: monday, to: monday })).status, 400);
    assert.equal((await call('POST', '/meals/copy', { from: 'hier', to: tuesday })).status, 400);
    assert.deepEqual((await call('POST', '/meals/copy', { from: monday, to: tuesday })).body, { count: 3 });
    assert.deepEqual((await call('POST', '/meals/copy', { from: monday, to: wednesday, meal_type: 'dejeuner' })).body, { count: 2 });
    near((await journal(tuesday)).totals.calories, 750);
    assert.deepEqual((await journal(wednesday)).entries.map((e) => e.food_name), ['Poulet', 'Riz']);

    assert.equal((await call('POST', '/meals', { name: 'Vide', date: monday, meal_type: 'diner' })).status, 400);
    const { id } = (await call('POST', '/meals', { name: 'Midi type', date: monday, meal_type: 'dejeuner' })).body;
    const [meal] = (await call('GET', '/meals')).body;
    assert.deepEqual([meal.id, meal.name, meal.calories, meal.items.map((i) => i.food_name)], [id, 'Midi type', 550, ['Riz', 'Poulet']]);
    assert.deepEqual((await call('POST', `/meals/${id}/add`, { date: wednesday, meal_type: 'diner' })).body, { count: 2 });
    assert.equal((await journal(wednesday)).entries.filter((e) => e.meal_type === 'diner').length, 2);

    const mine = token;
    await signUp('voisin');
    assert.deepEqual((await call('GET', '/meals')).body, []);
    assert.equal((await call('POST', `/meals/${id}/add`, { date: monday })).status, 404);
    assert.equal((await call('DELETE', `/meals/${id}`)).status, 404);
    token = mine;
    assert.equal((await call('DELETE', `/meals/${id}`)).status, 200);
    assert.equal((await journal(wednesday)).entries.length, 4, 'le journal ne change pas');
  });

  await t.test("objectifs : le poids du calcul est gardé, l'activité rejoint le profil", async () => {
    await call('POST', '/body/weight', { date, weight: 80 });
    await call('PUT', '/nutrition/goals', { calories: 2759, proteins: 144, carbs: 356, fats: 84, weight_kg: 80 });
    const journal = (await call('GET', `/nutrition/entries?date=${date}`)).body;
    assert.equal(journal.goal.weight_kg, 80);
    assert.equal(journal.current_weight, 80);
    await call('PUT', '/nutrition/goals', { calories: 2500, proteins: 140, carbs: 300, fats: 80, weight_kg: null });
    assert.equal((await call('GET', `/nutrition/entries?date=${date}`)).body.goal.weight_kg, null);

    assert.equal((await call('PUT', '/auth/profile', { activity: '1.725' })).body.activity, '1.725');
    assert.equal((await call('PUT', '/auth/profile', { activity: '99' })).body.activity, '1.725', 'valeur inconnue ignorée');
  });

  await t.test('changer son mot de passe déconnecte les autres appareils', async () => {
    const email = `mdp-${Date.now()}@example.com`;
    const oldToken = token = (await call('POST', '/auth/register', { name: 'Mdp', email, password: 'Halteres2026' })).body.token;
    assert.equal((await call('PUT', '/auth/password', { current_password: 'Faux12345', password: 'Nouveau12345' })).status, 400);
    assert.equal((await call('PUT', '/auth/password', { current_password: 'Halteres2026', password: 'court1234' })).status, 400);
    const changed = await call('PUT', '/auth/password', { current_password: 'Halteres2026', password: 'Nouveau12345' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await call('GET', '/auth/profile')).status, 401, 'ancien jeton refusé');
    token = changed.body.token;
    const profile = await call('GET', '/auth/profile');
    assert.equal(profile.status, 200);
    assert.ok(!('password_hash' in profile.body) && !('token_version' in profile.body));
    assert.notEqual(token, oldToken);
    assert.equal((await call('POST', '/auth/login', { email, password: 'Halteres2026' })).status, 401);
    assert.equal((await call('POST', '/auth/login', { email, password: 'Nouveau12345' })).status, 200);
  });

  await t.test('mot de passe oublié : lien par e-mail, utilisable une seule fois', async () => {
    const email = `oubli-${Date.now()}@example.com`;
    token = (await call('POST', '/auth/register', { name: 'Oubli', email, password: 'Halteres2026' })).body.token;
    assert.deepEqual((await call('GET', '/auth/options')).body, { password_reset: false });
    assert.equal((await call('POST', '/auth/forgot', { email })).status, 503, 'e-mails non configurés');

    process.env.SMTP_URL = `smtp://127.0.0.1:${smtpPort}`;
    process.env.MAIL_FROM = 'Agoge <agoge@example.com>';
    process.env.APP_URL = 'https://agoge.example.com/';
    assert.deepEqual((await call('GET', '/auth/options')).body, { password_reset: true });
    const unknown = await call('POST', '/auth/forgot', { email: 'personne@example.com' });
    const known = await call('POST', '/auth/forgot', { email });
    assert.deepEqual([unknown.status, unknown.body], [known.status, known.body], 'même réponse avec ou sans compte');
    const mail = (await nextMail()).replace(/=\n/g, '');
    assert.match(mail, new RegExp(`^To: ${email}$`, 'm'));
    const [, link] = mail.match(/https:\/\/agoge\.example\.com\/#\/mot-de-passe\/([0-9a-f]{64})/);

    assert.equal((await call('POST', '/auth/reset', { token: 'f'.repeat(64), password: 'Nouveau12345' })).status, 400);
    assert.equal((await call('POST', '/auth/reset', { token: link, password: 'faible' })).status, 400, 'le lien reste valable');
    const reset = await call('POST', '/auth/reset', { token: link, password: 'Nouveau12345' });
    assert.equal(reset.status, 200, JSON.stringify(reset.body));
    assert.equal((await call('GET', '/auth/profile')).status, 401, 'ancienne session fermée');
    assert.equal((await call('POST', '/auth/reset', { token: link, password: 'Encore12345' })).status, 400, 'lien déjà utilisé');
    token = reset.body.token;
    assert.equal((await call('GET', '/auth/profile')).status, 200);
    assert.equal(mails.length, 0, 'aucun e-mail pour une adresse inconnue');
  });

  await t.test("rappels : un seul envoi par créneau, et rien si c'est déjà noté", async () => {
    const reminders = require('../server/reminders');
    await signUp('rappel');
    const endpoint = 'https://fcm.googleapis.com/fcm/send/essai';
    const keys = { p256dh: 'BAbcdefghij_-1234567890', auth: 'abcdefghij_-12' };
    const settings = {
      workout_enabled: true, workout_time: '18:00', workout_days: '2,4', meal_enabled: true, meal_time: '18:00',
      weigh_enabled: false, weigh_time: '08:00', weigh_day: 1, hydration_enabled: false, hydration_interval: 120, timezone: 'Europe/Paris'
    };

    const refused = await call('POST', '/reminders/subscribe', { endpoint: 'https://127.0.0.1/interne', keys });
    assert.equal(refused.status, 400, 'le serveur ne doit pas écrire à une adresse quelconque');
    assert.equal((await call('PUT', '/reminders', { ...settings, timezone: 'Mars/Base' })).status, 400);
    assert.equal((await call('POST', '/reminders/subscribe', { endpoint, keys })).status, 201);
    assert.equal((await call('PUT', '/reminders', settings)).status, 200);
    const saved = await call('GET', '/reminders');
    assert.equal(saved.body.settings.workout_days, '2,4');
    assert.ok(saved.body.public_key.length > 80);
    assert.equal(JSON.stringify(saved.body).includes('privateKey'), false);

    const sent = [];
    const send = async (subscription, message) => { sent.push(`${subscription.endpoint} ${message.tag}`); };
    const tuesday = new Date('2026-12-22T17:01:00Z'); // 18 h 01 à Paris
    await reminders.tick(new Date('2026-12-22T16:59:00Z'), send);
    assert.deepEqual(sent, []);
    await reminders.tick(tuesday, send);
    await reminders.tick(tuesday, send);
    assert.deepEqual(sent, [`${endpoint} workout`, `${endpoint} meal`]);

    sent.length = 0;
    await call('POST', '/nutrition/entries', { date: '2026-12-24', meal_type: 'diner', food_name: 'Riz', quantity: 100, unit: 'g', calories: 130 });
    await reminders.tick(new Date('2026-12-24T17:00:00Z'), send);
    assert.deepEqual(sent, [`${endpoint} workout`]);

    // Appareil désabonné : le service répond 410, on l'oublie
    await reminders.tick(new Date('2026-12-29T17:00:00Z'), async () => { throw Object.assign(new Error('parti'), { statusCode: 410 }); });
    sent.length = 0;
    await reminders.tick(new Date('2026-12-31T17:00:00Z'), send);
    assert.deepEqual(sent, []);
  });

  await t.test('export : ses données seulement, sans le mot de passe', async () => {
    await signUp('export');
    await call('POST', '/nutrition/entries', { date: '2026-12-22', meal_type: 'dejeuner', food_name: '=1+1;piège', quantity: 150, unit: 'g', calories: 210.5 });
    await call('POST', '/body/weight', { date: '2026-12-22', weight: 81.4 });

    const file = async (name) => (await fetch(`${base}/export/${name}`, { headers: { authorization: `Bearer ${token}` } })).text();
    const meals = (await file('repas')).split('\r\n');
    assert.equal(meals.length, 3, 'un titre, une ligne, une fin de fichier');
    assert.ok(meals[1].startsWith('2026-12-22;Déjeuner;"\'=1+1;piège";150;g;210,5;'), meals[1]);
    assert.ok((await file('poids')).endsWith('2026-12-22;81,4\r\n'));

    const everything = await file('tout');
    assert.equal(/password|token_version/.test(everything), false);
    const data = JSON.parse(everything);
    assert.equal(data.weight_entries.length, 1);
    assert.equal(data.food_entries.length, 1);
    assert.ok(Array.isArray(data.photos) && Array.isArray(data.sessions));
    assert.equal((await call('GET', '/export/users')).status, 404);
    token = '';
    assert.equal((await call('GET', '/export/tout')).status, 401);
  });

  await t.test('sauvegarde : la base revient exactement dans son état, photos comprises', async () => {
    const backup = require('../server/backup');
    await signUp('sauvegarde');
    const { id } = (await call('GET', '/auth/profile')).body;
    const tricky = "L'été \\ \"cité\"; DROP\n\r\u2028 😀";
    const image = Buffer.from([0, 255, 39, 10, 92, 26, 13]);
    await db.run('UPDATE users SET first_name = ? WHERE id = ?', tricky, id);
    await db.run('INSERT INTO photos (user_id, date, photo_data, photo_mime) VALUES (?,?,?,?)', id, date, image, 'image/jpeg');

    const file = await backup.save();
    await db.run('DELETE FROM users WHERE id = ?', id);
    await db.run('DROP TABLE meal_items');
    await backup.restore(file);

    assert.equal((await db.get('SELECT first_name FROM users WHERE id = ?', id)).first_name, tricky);
    assert.deepEqual((await db.get('SELECT photo_data FROM photos WHERE user_id = ?', id)).photo_data, image);
    assert.equal((await call('GET', '/meals')).status, 200);

    // Un fichier coupé en route ne doit rien effacer
    const text = zlib.gunzipSync(fs.readFileSync(file)).toString();
    fs.writeFileSync(file, zlib.gzipSync(text.slice(0, text.length / 2)));
    await assert.rejects(backup.restore(file), /incomplet/);
    assert.ok(await db.get('SELECT id FROM users WHERE id = ?', id));

    // Rotation : 14 sauvegardes quotidiennes, et jamais celles faites à la main
    for (let i = 1; i <= 20; i++) fs.writeFileSync(path.join(backupDir, `agoge-2025-01-${String(i).padStart(2, '0')}.sql.gz`), '');
    fs.writeFileSync(path.join(backupDir, 'agoge-manuelle-2024-01-01-08-00-00.sql.gz'), '');
    await backup.prune();
    const files = fs.readdirSync(backupDir);
    assert.equal(files.filter((name) => /^agoge-\d/.test(name)).length, 14);
    assert.ok(files.includes(path.basename(file)) && files.includes('agoge-manuelle-2024-01-01-08-00-00.sql.gz'));
  });

  await t.test("chaque route de l'API exige une connexion, sauf celles listées ici", async () => {
    const open = ['GET /api/health', 'GET /api/auth/options', 'POST /api/auth/login', 'POST /api/auth/register', 'POST /api/auth/forgot', 'POST /api/auth/reset'];
    const app = require('../server/app');
    const routes = [];
    for (const layer of app._router.stack) {
      const prefix = (String(layer.regexp).match(/^\/\^\\\/api\\\/([a-z]+)/) || [])[1];
      const inner = layer.name === 'router' ? layer.handle.stack.filter((l) => l.route) : [];
      for (const { route } of inner) for (const method of Object.keys(route.methods)) routes.push([method.toUpperCase(), `/${prefix}${route.path}`]);
    }
    assert.ok(routes.length > 60, `${routes.length} routes trouvées`);
    const saved = token;
    token = '';
    for (const [method, route] of routes) {
      if (open.includes(`${method} /api${route}`)) continue;
      const url = route.replace(/\(.*?\)/g, '').replace(/:\w+/g, '1');
      const { status, body } = await call(method, url, method === 'GET' ? undefined : {});
      assert.equal(status, 401, `${method} ${url} répond ${status} ${JSON.stringify(body)}`);
    }
    token = saved;
  });

  await t.test("un compte ne lit, ne modifie et n'efface rien d'un autre", async () => {
    await signUp('victime');
    const day = '2026-03-01';
    const program = (await call('POST', '/sessions', { name: 'Secret-programme', exercises: [{ name: 'Secret-exercice', sets: [{ target_reps: '5', target_weight: 100 }] }] })).body;
    await call('POST', `/sessions/${program.id}/start`);
    const food = (await call('POST', '/nutrition/entries', { date: day, food_name: 'Secret-repas', meal_type: 'diner', calories: 500 })).body.entry;
    const water = (await call('POST', '/nutrition/water', { date: day, amount_ml: 300 })).body;
    const recipe = (await call('POST', '/nutrition/recipes', { name: 'Secret-recette', ingredients: [{ name: 'Riz blanc cuit', grams: 100 }] })).body;
    const meal = (await call('POST', '/meals', { name: 'Secret-favori', date: day, meal_type: 'diner' })).body;
    const weight = (await call('POST', '/body/weight', { date: day, weight: 77.7 })).body;
    const measure = (await call('POST', '/body/measurements', { date: day, waist: 80, notes: 'Secret-note' })).body;
    await call('POST', '/sessions/library', { name: 'Secret-librairie' });
    const form = new FormData();
    form.append('photo', new Blob(['Secret-photo'], { type: 'image/jpeg' }), 'p.jpg');
    const photo = await (await fetch(`${base}/body/photos`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form })).json();
    const secrets = /Secret-|77[.,]7|U2VjcmV0LXBob3Rv/;
    const before = (await call('GET', '/export/tout')).body;
    assert.match(JSON.stringify(before), secrets);
    const victim = token;

    await signUp('curieux');
    const attempts = [
      ['GET', `/sessions/${program.id}`], ['PUT', `/sessions/${program.id}`, { name: 'x', exercises: [] }], ['DELETE', `/sessions/${program.id}`],
      ...['reset', 'complete', 'start', 'finish'].map((action) => ['POST', `/sessions/${program.id}/${action}`, {}]),
      ['PUT', `/sessions/exercises/${program.exercises[0].id}`, { done: true, default_weight: 1 }],
      ['PUT', `/sessions/sets/${program.exercises[0].sets[0].id}`, { weight: 1, reps: 1, done: true }],
      ['PUT', `/nutrition/entries/${food.id}`, { quantity: 1 }], ['DELETE', `/nutrition/entries/${food.id}`],
      ['DELETE', `/nutrition/water/${water.id}`],
      ['DELETE', `/nutrition/recipes/${recipe.id}`], ['POST', `/nutrition/recipes/${recipe.id}/add`, { date: day }],
      ['DELETE', `/meals/${meal.id}`], ['POST', `/meals/${meal.id}/add`, { date: day }],
      ['DELETE', `/body/weight/${weight.id}`], ['DELETE', `/body/measurements/${measure.id}`], ['DELETE', `/body/photos/${photo.id}`]
    ];
    for (const [method, url, body] of attempts) {
      const res = await call(method, url, body);
      assert.equal(res.status, 404, `${method} ${url} répond ${res.status}`);
    }
    // Copier un jour ne prend que son propre journal, même en se faisant passer pour un autre
    const { user_id } = await db.get('SELECT user_id FROM sessions WHERE id = ?', program.id);
    assert.deepEqual((await call('POST', '/meals/copy', { from: day, to: '2026-03-02', user_id })).body, { count: 0 });
    for (const url of ['/sessions', '/sessions/progress', '/sessions/active', '/sessions/library', '/sessions/library/search?q=secret', `/nutrition/entries?date=${day}`,
      `/nutrition/water?date=${day}`, '/nutrition/recent', '/nutrition/recipes', `/nutrition/stats?date=${day}`, '/nutrition/search?q=secret', '/meals',
      '/body/weight', '/body/measurements', '/body/photos', '/auth/profile', '/export/tout', `/export/tout?user_id=${user_id}`]) {
      const { status, body } = await call('GET', url);
      assert.equal(status, 200, url);
      assert.doesNotMatch(JSON.stringify(body), secrets, url);
    }
    for (const name of ['repas', 'seances', 'poids']) {
      assert.doesNotMatch(await (await fetch(`${base}/export/${name}`, { headers: { authorization: `Bearer ${token}` } })).text(), secrets, name);
    }

    token = victim;
    const after = (await call('GET', '/export/tout')).body;
    assert.deepEqual({ ...after, exported_at: '' }, { ...before, exported_at: '' }, 'les données de la victime sont intactes');
  });

  await t.test('un jeton de session ne se fabrique pas', async () => {
    const jwt = require('jsonwebtoken');
    await signUp('jeton');
    const real = token;
    const { id } = (await call('GET', '/auth/profile')).body;
    const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
    assert.equal(Buffer.from(real.split('.')[1], 'base64url').toString().includes('@'), false, "l'adresse e-mail n'est pas dans le jeton");
    const [head, , signature] = real.split('.');
    const forged = [
      ...['agoge-development-secret', 'agoge-production-secret-change-me', 'change-me-in-production', 'INSECURE_FALLBACK_DO_NOT_USE_IN_PROD', ' ']
        .map((secret) => jwt.sign({ id, v: 0 }, secret)), // valeurs publiées dans l'historique du dépôt
      `${part({ alg: 'none', typ: 'JWT' })}.${part({ id, v: 0 })}.`,
      `${head}.${part({ id: id - 1, v: 0 })}.${signature}`
    ];
    for (token of forged) assert.equal((await call('GET', '/auth/profile')).status, 401, token);
    token = real;
    assert.equal((await call('GET', '/auth/profile')).status, 200);
  });

  await t.test('réponses : jamais en cache, sans détail technique, fermées aux autres sites', async () => {
    const res = await fetch(`${base}/auth/profile`, { headers: { authorization: `Bearer ${token}`, origin: 'https://pirate.example' } });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.match(res.headers.get('content-security-policy'), /script-src 'self' 'wasm-unsafe-eval';/);
    assert.equal(res.headers.get('x-powered-by'), null);

    const post = (body) => fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    const broken = await post('{"email":');
    assert.deepEqual([broken.status, await broken.json()], [400, { error: 'Demande invalide' }]);
    assert.equal((await post(JSON.stringify({ email: 'a'.repeat(2 * 1024 * 1024) }))).status, 413);
    const site = base.replace('/api', '');
    assert.deepEqual(await (await fetch(`${site}/%E0%A4%A`)).json(), { error: 'Demande invalide' });
    for (const file of ['/.env', '/server/db.js', '/package.json', '/backups/', '/uploads/photo.jpg', '/..%2f.env']) {
      const page = await (await fetch(site + file)).text();
      assert.ok(/<!DOCTYPE html>/i.test(page) || page === '{"error":"Demande invalide"}', `${file} : ${page.slice(0, 80)}`);
    }
  });

  await t.test('les anciennes photos sur disque ne partent que vers leur propriétaire', async () => {
    await signUp('ancien');
    const { id } = (await call('GET', '/auth/profile')).body;
    fs.writeFileSync(path.join(uploadsDir, 'vieille.png'), 'image');
    await db.run('INSERT INTO photos (user_id, date, photo_path) VALUES (?,?,?), (?,?,?)', id, '2024-01-02', 'uploads\\vieille.png', id, '2024-01-01', '../../../etc/passwd');
    const photos = (await call('GET', '/body/photos')).body;
    assert.deepEqual(photos.map((p) => p.url), ['data:image/png;base64,aW1hZ2U=', null]);
    assert.ok(photos.every((p) => !('photo_path' in p)));
    assert.equal((await call('GET', '/export/tout')).body.photos[0].image, 'data:image/png;base64,aW1hZ2U=');
    await db.run('DELETE FROM photos WHERE user_id = ?', id);
  });

  await t.test('envois démesurés ou mal formés : refusés sans erreur du serveur', async () => {
    await signUp('abus');
    const sets = Array(31).fill({ target_reps: '8' });
    const refused = [
      ['POST', '/sessions', { name: 'x', exercises: [{ name: 'e', nb_sets: 1e9 }] }],
      ['POST', '/sessions', { name: 'x', exercises: [{ name: 'e', sets }] }],
      ['POST', '/sessions', { name: 'x', exercises: Array(41).fill({ name: 'e' }) }],
      ['POST', '/sessions', { name: 'x', exercises: [null] }],
      ['POST', '/sessions', { name: { a: 1 } }],
      ['POST', '/sessions/library', { name: 'x', description: 'a'.repeat(3000) }],
      ['PUT', '/auth/profile', { first_name: { password_hash: 'x' } }],
      ['PUT', '/auth/profile', { name: ['a', 'b'] }],
      ['PUT', '/auth/profile', { goal: 'a'.repeat(51) }],
      ['PUT', '/auth/profile', { photo: 'data:image/svg+xml;base64,PHN2Zz4=' }],
      ['POST', '/nutrition/entries', { food_name: { a: 1 } }],
      ['POST', '/body/weight', { weight: { a: 1 } }]
    ];
    for (const [method, url, body] of refused) {
      const res = await call(method, url, body);
      assert.equal(res.status, 400, `${method} ${url} ${JSON.stringify(body).slice(0, 80)} répond ${res.status}`);
    }
    assert.equal((await call('GET', '/sessions/library/search?q[]=a&field=constructor')).status, 200);

    // Copier un jour en boucle ne peut pas doubler la base à chaque fois
    const { id } = (await call('GET', '/auth/profile')).body;
    await db.run('INSERT INTO food_entries (user_id, date, food_name) VALUES ?', Array.from({ length: 150 }, () => [id, '2026-04-01', 'Riz']));
    assert.equal((await call('POST', '/meals/copy', { from: '2026-04-01', to: '2026-04-02' })).body.count, 100);
  });

  await t.test('mots de passe : les plus courants sont refusés', () => {
    const { isStrong } = require('../server/passwords');
    for (const weak of ['court1234', 'sanschiffre', '1234567890', 'Motdepasse1!', 'motdepasse2026', 'Azertyuiop1', 'password123', 'Agoge123456', 'aaaaaaaaa1', ['Halteres2026']]) {
      assert.equal(isStrong(weak), false, String(weak));
    }
    for (const good of ['Halteres2026', 'gym le mardi 18h', 'x7kQp2mZ9w']) assert.equal(isStrong(good), true, good);
  });

  await t.test('photos : la place est limitée', async () => {
    await db.run('DELETE FROM photos');
    await signUp('photos');
    const upload = async () => {
      const form = new FormData();
      form.append('photo', new Blob([Buffer.alloc(600 * 1024)], { type: 'image/jpeg' }), 'photo.jpg');
      const res = await fetch(`${base}/body/photos`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
      return res.status;
    };
    assert.equal(await upload(), 201);
    assert.equal(await upload(), 413, 'le test règle la limite du site à 1 Mo');
    const [photo] = (await call('GET', '/body/photos')).body;
    await call('DELETE', `/body/photos/${photo.id}`);
    assert.equal(await upload(), 201, 'supprimer une photo libère sa place');
    await db.run('DELETE FROM photos');
    const avatar = `data:image/jpeg;base64,${'A'.repeat(1024 * 1024)}`;
    assert.equal((await call('PUT', '/auth/profile', { photo: avatar })).status, 400);
  });

  await t.test('les anciens proxys ouverts à tous ont disparu', async () => {
    const res = await fetch(`${base}/proxy-image?url=http://127.0.0.1/`);
    assert.ok(!(res.headers.get('content-type') || '').startsWith('image/'));
    assert.notEqual(res.status, 200);
  });

  await t.test('inscriptions en série : au plus 10 comptes par heure et par IP', async () => {
    const statuses = [];
    from = '2001:db8::1';
    for (let i = 0; i <= 10; i++) {
      const email = `serie-${i}-${Date.now()}@example.com`;
      statuses.push((await call('POST', '/auth/register', { name: 'Robot', email, password: 'Halteres2026' })).status);
    }
    assert.deepEqual(statuses, [...Array(10).fill(201), 429]);
    from = '2001:db8::2'; // une même box IPv6 dispose de milliards d'adresses
    assert.equal((await call('POST', '/auth/register', { name: 'Robot', email: `v6-${Date.now()}@example.com`, password: 'Halteres2026' })).status, 429);
  });

  await t.test('connexion : 10 échecs par adresse, 60 par compte même en changeant d\'adresse', async () => {
    const email = `cible-${Date.now()}@example.com`;
    const login = async (password, address = '') => { from = address; return (await call('POST', '/auth/login', { email, password })).status; };
    from = '';
    token = '';
    await call('POST', '/auth/register', { name: 'Cible', email, password: 'Halteres2026' });
    for (let i = 0; i < 10; i++) assert.equal(await login(`faux${i}`, '203.0.113.1'), 401);
    assert.equal(await login('Halteres2026', '203.0.113.1'), 429);
    assert.equal(await login('Halteres2026', '203.0.113.2'), 200, 'le propriétaire se connecte encore');
    for (let i = 0; i < 50; i++) assert.equal(await login(`faux${i}`), 401);
    assert.equal(await login('faux'), 429);
  });
});
