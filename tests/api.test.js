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
  process.env.OFF_BASE_URL = `http://127.0.0.1:${await listen(offServer)}`;
  const smtpPort = await listen(smtpServer);
  process.env.SMTP_URL = process.env.MAIL_FROM = process.env.APP_URL = '';
  process.env.PHOTOS_MAX_MB = '1';
  process.env.DB_NAME = process.env.DB_TEST_NAME || 'agoge_test';
  process.env.DATABASE_URL = process.env.MYSQL_URL = process.env.MYSQL_DATABASE_URL = '';
  const backupDir = process.env.BACKUP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agoge-'));
  const db = require('../server/db');
  const server = http.createServer(require('../server/app'));
  t.after(async () => {
    server.close();
    offServer.close();
    smtpServer.close();
    fs.rmSync(backupDir, { recursive: true });
    await db.close();
  });

  try {
    await db.init();
  } catch (e) {
    if (process.env.CI) throw e; // sur GitHub, des tests ignorés passeraient inaperçus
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
  async function signUp(name) {
    token = (await call('POST', '/auth/register', { name, email: `${name}-${Date.now()}@example.com`, password: 'Motdepasse1' })).body.token;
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
    await signUp('autre');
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
    const oldToken = token = (await call('POST', '/auth/register', { name: 'Mdp', email, password: 'Motdepasse1' })).body.token;
    assert.equal((await call('PUT', '/auth/password', { current_password: 'Faux12345', password: 'Nouveau12345' })).status, 400);
    assert.equal((await call('PUT', '/auth/password', { current_password: 'Motdepasse1', password: 'court1' })).status, 400);
    const changed = await call('PUT', '/auth/password', { current_password: 'Motdepasse1', password: 'Nouveau12345' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await call('GET', '/auth/profile')).status, 401, 'ancien jeton refusé');
    token = changed.body.token;
    const profile = await call('GET', '/auth/profile');
    assert.equal(profile.status, 200);
    assert.ok(!('password_hash' in profile.body) && !('token_version' in profile.body));
    assert.notEqual(token, oldToken);
    assert.equal((await call('POST', '/auth/login', { email, password: 'Motdepasse1' })).status, 401);
    assert.equal((await call('POST', '/auth/login', { email, password: 'Nouveau12345' })).status, 200);
  });

  await t.test('mot de passe oublié : lien par e-mail, utilisable une seule fois', async () => {
    const email = `oubli-${Date.now()}@example.com`;
    token = (await call('POST', '/auth/register', { name: 'Oubli', email, password: 'Motdepasse1' })).body.token;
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
    for (let i = 0; i <= 10; i++) {
      const email = `serie-${i}-${Date.now()}@example.com`;
      statuses.push((await call('POST', '/auth/register', { name: 'Robot', email, password: 'Motdepasse1' })).status);
    }
    assert.equal(statuses.at(-1), 429);
    assert.ok(statuses.every((status) => status === 201 || status === 429), statuses.join());
  });
});
