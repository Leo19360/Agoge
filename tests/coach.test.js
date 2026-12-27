/* Tests de l'espace coach : chiffrement, clé de discussion, puis API avec une vraie base.
   Les modules du navigateur tournent ici tels quels : Node a le même WebCrypto. */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { lockDatabase } = require('./helpers');

const load = (file, names, ...values) => {
  const window = {};
  new Function('window', ...names, fs.readFileSync(path.join(__dirname, '../public/js', file), 'utf8'))(window, ...values);
  return window;
};
const { ChatCrypto } = load('chatCrypto.js', []);
const { createChatKeys } = load('components/chatKeys.js', ['ChatCrypto'], ChatCrypto);

const listen = (server) => new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server.address().port)); });
const base64 = (text) => Buffer.from(text).toString('base64');

// Rangement d'un appareil, en mémoire
const newStore = () => {
  const data = new Map();
  return {
    data,
    get: async (store, id) => data.get(`${store} ${id}`),
    set: async (store, id, value) => { data.set(`${store} ${id}`, value); },
    remove: async (store, id) => { data.delete(`${store} ${id}`); }
  };
};

test('chiffrement', async (t) => {
  const [coach, athlete, other] = await Promise.all([ChatCrypto.newPair(), ChatCrypto.newPair(), ChatCrypto.newPair()]);
  const key = async (own, peer, link = 7) => ChatCrypto.linkKey(await ChatCrypto.usable(own.pkcs8), peer.publicKey, link);
  const sent = await ChatCrypto.encrypt(await key(coach, athlete), 7, 1, { kind: 'text', text: 'Séance à 18 h 💪' }, Buffer.from('photo'));

  await t.test('aller-retour, photo comprise', async () => {
    const shared = await key(athlete, coach);
    const content = await ChatCrypto.decrypt(shared, 7, 1, sent);
    assert.equal(content.text, 'Séance à 18 h 💪');
    assert.equal(Buffer.from(await ChatCrypto.decryptAttachment(shared, 7, 1, content.attachment, sent.attachment)).toString(), 'photo');
  });

  await t.test('message modifié, déplacé ou attribué à un autre : refusé', async () => {
    const shared = await key(athlete, coach);
    const bytes = Buffer.from(sent.body, 'base64');
    bytes[3] ^= 1;
    await assert.rejects(ChatCrypto.decrypt(shared, 7, 1, { ...sent, body: bytes.toString('base64') }));
    await assert.rejects(ChatCrypto.decrypt(shared, 7, 2, sent), 'autre auteur');
    await assert.rejects(ChatCrypto.decrypt(shared, 8, 1, sent), 'autre lien');
    await assert.rejects(ChatCrypto.decrypt(await key(athlete, coach, 8), 7, 1, sent), 'clé d’un autre lien');
    await assert.rejects(ChatCrypto.decrypt(await key(other, coach), 7, 1, sent), 'troisième personne');
    const { attachment } = await ChatCrypto.decrypt(shared, 7, 1, sent);
    await assert.rejects(ChatCrypto.decryptAttachment(shared, 7, 2, attachment, sent.attachment));
  });

  await t.test('code de secours et numéro de sécurité', async () => {
    const codes = new Set(Array.from({ length: 200 }, ChatCrypto.newRecoveryCode));
    assert.equal(codes.size, 200);
    for (const code of codes) assert.match(code, /^([A-HJKMNP-Z2-9]{4}-){6}[A-HJKMNP-Z2-9]{4}$/);
    assert.ok(28 * Math.log2(31) >= 128);
    assert.equal(ChatCrypto.cleanRecoveryCode(' abcd-efgh '), 'ABCDEFGH');
    const number = await ChatCrypto.securityNumber(coach.publicKey, athlete.publicKey);
    assert.match(number, /^(\d{5} ){5}\d{5}$/);
    assert.equal(number, await ChatCrypto.securityNumber(athlete.publicKey, coach.publicKey));
    assert.notEqual(number, await ChatCrypto.securityNumber(other.publicKey, coach.publicKey));
  });
});

test('espace coach', async (t) => {
  process.env.DB_NAME = process.env.DB_TEST_NAME || 'agoge_test';
  process.env.DATABASE_URL = process.env.MYSQL_URL = process.env.MYSQL_DATABASE_URL = '';
  const release = await lockDatabase();
  const db = require('../server/db');
  const passwords = require('../server/passwords');
  const push = require('../server/push');
  const server = http.createServer(require('../server/app'));
  t.after(async () => {
    server.close();
    await db.close();
    await release();
  });
  try {
    await db.init();
  } catch (e) {
    if (process.env.CI) throw e;
    return t.skip(`MySQL injoignable : ${e.message}`);
  }
  const base = `http://127.0.0.1:${await listen(server)}/api`;

  const requests = []; // tout ce qui part vers le serveur
  let visitor = 0;
  async function call(who, method, url, body) {
    requests.push(JSON.stringify(body || null));
    const res = await fetch(base + url, {
      method,
      headers: { 'x-forwarded-for': `10.1.${(++visitor >> 8) % 256}.${visitor % 256}`, 'content-type': 'application/json', ...(who.token ? { authorization: `Bearer ${who.token}` } : {}) },
      body: body && JSON.stringify(body)
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }
  const ok = async (...args) => {
    const { status, body } = await call(...args);
    assert.ok(status < 300, `${args[1]} ${args[2]} : ${status} ${JSON.stringify(body)}`);
    return body;
  };
  const refused = async (status, ...args) => assert.equal((await call(...args)).status, status, `${args[1]} ${args[2]}`);

  async function person(name) {
    const who = { name, email: `${name.toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`, password: 'Halteres2026' };
    const { token, user } = await ok({}, 'POST', '/auth/register', { name, email: who.email, password: who.password });
    return Object.assign(who, { token, id: user.id });
  }
  // La clé d'une personne sur un appareil
  const device = (who, store = newStore()) => {
    const keys = createChatKeys({
      store, account: () => who.id,
      api: {
        get: () => ok(who, 'GET', '/coach/keys'),
        check: (password) => ok(who, 'POST', '/coach/keys/check', { password }),
        create: (data) => ok(who, 'POST', '/coach/keys', data),
        setPassword: (data) => ok(who, 'PUT', '/coach/keys/password', data),
        setRecovery: (data) => ok(who, 'PUT', '/coach/keys/recovery', data)
      }
    });
    return Object.assign(keys, { store });
  };
  async function activate(who) {
    const keys = device(who);
    const { code, commit } = await keys.prepare(who.password);
    await commit();
    who.keys = keys;
    who.code = code;
    return who;
  }
  async function connect(coach, athlete) {
    const { code } = await ok(coach, 'POST', '/coach/invites');
    return (await ok(athlete, 'POST', '/coach/invites/accept', { code })).id;
  }
  async function write(who, keys, link, content, attachment) {
    const { peer } = await ok(who, 'GET', `/coach/links/${link}/messages`);
    const key = peer.keys[peer.keys.length - 1];
    const sealed = await ChatCrypto.encrypt(await ChatCrypto.linkKey(keys.ready().privateKey, key.public_key, link), link, who.id, content, attachment);
    return ok(who, 'POST', `/coach/links/${link}/messages`, { ...sealed, sender_key_id: keys.ready().id, recipient_key_id: key.id });
  }
  async function readAll(who, keys, link) {
    const { peer, messages } = await ok(who, 'GET', `/coach/links/${link}/messages`);
    return Promise.all(messages.filter((m) => !m.withdrawn).map(async (m) => {
      const keyId = m.sender_id === who.id ? m.recipient_key_id : m.sender_key_id;
      const key = peer.keys.find((k) => k.id === keyId);
      return (await ChatCrypto.decrypt(await ChatCrypto.linkKey(keys.ready().privateKey, key.public_key, link), link, m.sender_id, m)).text;
    }));
  }
  // Mot de passe oublié : le vrai chemin, sans l'e-mail
  async function reset(who, password) {
    const { token } = await ok({}, 'POST', '/auth/reset', { token: await passwords.createResetToken(who.id), password });
    Object.assign(who, { password, token });
  }
  const logIn = async (who) => { who.token = (await ok({}, 'POST', '/auth/login', { email: who.email, password: who.password })).token; };

  const [coach, athlete, stranger] = await Promise.all(['Carla', 'Achille', 'Tiers'].map(person));
  await Promise.all([coach, athlete, stranger].map(activate));
  let link;

  await t.test('invitation : fausse, expirée, la sienne, déjà servie', async () => {
    const newcomer = await person('Nouveau');
    await refused(409, newcomer, 'POST', '/coach/invites');
    await refused(404, athlete, 'POST', '/coach/invites/check', { code: 'ABCDEFGHJK' });
    await refused(404, athlete, 'POST', '/coach/invites/check', { code: { a: 1 } });

    const expired = await ok(coach, 'POST', '/coach/invites');
    await db.run('UPDATE coach_invites SET expires_at = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE id = ?', expired.id);
    await refused(404, athlete, 'POST', '/coach/invites/accept', { code: expired.code });

    const cancelled = await ok(coach, 'POST', '/coach/invites');
    await refused(404, stranger, 'DELETE', `/coach/invites/${cancelled.id}`);
    await ok(coach, 'DELETE', `/coach/invites/${cancelled.id}`);
    await refused(404, athlete, 'POST', '/coach/invites/accept', { code: cancelled.code });

    const { id, code } = await ok(coach, 'POST', '/coach/invites');
    assert.match(code, /^[A-Z2-9]{10}$/);
    assert.ok(!JSON.stringify(await db.get('SELECT * FROM coach_invites WHERE id = ?', id)).includes(code), 'code gardé en clair');
    await refused(400, coach, 'POST', '/coach/invites/accept', { code });
    const typed = `${code.slice(0, 5)}-${code.slice(5)}`.toLowerCase();
    assert.deepEqual(await ok(athlete, 'POST', '/coach/invites/check', { code: typed }), { name: 'Carla' }, 'le nom, jamais l’e-mail');
    await refused(409, newcomer, 'POST', '/coach/invites/accept', { code });
    link = (await ok(athlete, 'POST', '/coach/invites/accept', { code: typed })).id;
    await refused(404, stranger, 'POST', '/coach/invites/accept', { code });

    const second = await ok(stranger, 'POST', '/coach/invites');
    await refused(409, athlete, 'POST', '/coach/invites/accept', { code: second.code });
    const overview = await ok(athlete, 'GET', '/coach?date=2026-03-02');
    assert.deepEqual([overview.coach.name, overview.athletes, overview.goals], ['Carla', [], null]);
    assert.ok(!JSON.stringify([overview, await ok(coach, 'GET', '/coach'), await ok(coach, 'GET', `/coach/links/${link}/messages`)]).includes('@'), 'un e-mail est montré');
  });

  await t.test('un code n’accepte qu’une personne, même en même temps', async () => {
    const people = await Promise.all(['Un', 'Deux'].map((name) => person(name).then(activate)));
    const { code } = await ok(coach, 'POST', '/coach/invites');
    const answers = await Promise.all(people.map((who) => call(who, 'POST', '/coach/invites/accept', { code })));
    assert.deepEqual(answers.map((a) => a.status).sort(), [201, 404]);
    await ok(coach, 'DELETE', `/coach/links/${answers.find((a) => a.status === 201).body.id}`);
  });

  const secret = 'Secret-du-chat-8417';
  await t.test('messages : lus par les deux, jamais en clair sur le serveur', async (s) => {
    const pushes = [];
    const now = Date.now;
    s.mock.method(Date, 'now', () => now() + 60000); // le coach n'a plus la discussion ouverte
    s.mock.method(push, 'sendToUser', async (userId, message) => { pushes.push({ userId, ...message }); });
    const { id } = await write(athlete, athlete.keys, link, { kind: 'text', text: secret });
    await write(coach, coach.keys, link, { kind: 'text', text: `${secret} bien reçu` });
    assert.deepEqual(await readAll(coach, coach.keys, link), [secret, `${secret} bien reçu`]);
    assert.deepEqual(await readAll(athlete, athlete.keys, link), [secret, `${secret} bien reçu`]);
    assert.deepEqual(pushes, [{ userId: coach.id, title: 'Agoge', body: 'Nouveau message', url: '/#/coach', tag: 'chat' }], 'rien à l’athlète, qui lit la discussion');

    assert.equal((await ok(coach, 'GET', '/coach/unread')).count, 1);
    const [shown] = (await ok(coach, 'GET', '/coach')).athletes;
    const { messages } = await ok(coach, 'GET', `/coach/links/${link}/messages`);
    assert.equal(shown.last_at, messages[messages.length - 1].created_at, 'heure du dernier message');
    await ok(coach, 'PUT', `/coach/links/${link}/read`, { message: id });
    assert.deepEqual(await ok(coach, 'GET', '/coach/unread'), { links: 1, count: 0 });
  });

  await t.test('photo de 950 Ko, puis message retiré par son auteur seulement', async () => {
    const photo = Buffer.alloc(950000, 7);
    const { id } = await write(athlete, athlete.keys, link, { kind: 'photo' }, photo);
    const { peer, messages } = await ok(coach, 'GET', `/coach/links/${link}/messages`);
    const row = messages.find((m) => m.id === id);
    assert.ok(row.attachment_size > 950000 && !row.attachment);
    const shared = await ChatCrypto.linkKey(coach.keys.ready().privateKey, peer.keys[0].public_key, link);
    const content = await ChatCrypto.decrypt(shared, link, athlete.id, row);
    const { attachment } = await ok(coach, 'GET', `/coach/links/${link}/messages/${id}/attachment`);
    assert.ok(photo.equals(Buffer.from(await ChatCrypto.decryptAttachment(shared, link, athlete.id, content.attachment, attachment))));

    await refused(404, coach, 'DELETE', `/coach/links/${link}/messages/${id}`);
    await ok(athlete, 'DELETE', `/coach/links/${link}/messages/${id}`);
    const left = await db.get('SELECT body, attachment, iv FROM coach_messages WHERE id = ?', id);
    assert.deepEqual([left.body, left.attachment, left.iv], [null, null, '']);
    await refused(404, coach, 'GET', `/coach/links/${link}/messages/${id}/attachment`);
    assert.deepEqual((await ok(coach, 'GET', `/coach/links/${link}/messages?after=${id}`)).withdrawn, [id]);
  });

  await t.test('messages : pages, taille et clés', async () => {
    const { iv, body } = await ChatCrypto.encrypt(await ChatCrypto.linkKey(coach.keys.ready().privateKey, athlete.keys.ready().publicKey, link), link, coach.id, { kind: 'text', text: 'x' });
    const good = { iv, body, sender_key_id: coach.keys.ready().id, recipient_key_id: athlete.keys.ready().id };
    const url = `/coach/links/${link}/messages`;
    await refused(409, coach, 'POST', url, { ...good, sender_key_id: athlete.keys.ready().id });
    await refused(400, coach, 'POST', url, { ...good, body: 'pas du base64 !!!!!!!!!!!' });
    await refused(400, coach, 'POST', url, { ...good, body: 'A'.repeat(90000) });
    await refused(400, coach, 'POST', url, { ...good, attachment: 'A'.repeat(1400000) });
    const rows = Array.from({ length: 60 }, () => [link, coach.id, good.sender_key_id, good.recipient_key_id, iv, Buffer.from(body, 'base64'), 100]);
    await db.run('INSERT INTO coach_messages (link_id, sender_id, sender_key_id, recipient_key_id, iv, body, size) VALUES ?', rows);
    const last = await ok(athlete, 'GET', url);
    assert.deepEqual([last.messages.length, last.more], [50, true]);
    const older = await ok(athlete, 'GET', `${url}?before=${last.messages[0].id}`);
    assert.deepEqual([older.messages.length, older.more], [13, false]);
    assert.ok(older.messages[12].id < last.messages[0].id);
    assert.equal((await ok(athlete, 'GET', `${url}?after=${last.messages[48].id}`)).messages.length, 1);
    await db.run('UPDATE coach_messages SET size = 52428800 WHERE link_id = ? AND size = 100 LIMIT 1', link);
    await refused(413, coach, 'POST', url, good);
    await db.run('DELETE FROM coach_messages WHERE size IN (100, 52428800)');
  });

  const macros = (calories) => ({ calories, proteins: 150, carbs: 200, fats: 70 });
  await t.test('objectifs du coach : jours de repos, puis retour aux siens', async () => {
    const goalOn = async (date) => (await ok(athlete, 'GET', `/nutrition/entries?date=${date}`)).goal;
    await ok(athlete, 'PUT', '/nutrition/goals', { ...macros(2000) });
    const own = await goalOn('2026-03-02');
    assert.equal(own.calories, 2000);
    assert.equal(own.source, undefined);

    await refused(400, athlete, 'PUT', '/coach/goals', { training: { calories: 0, proteins: 1, carbs: 1, fats: 1 }, rest: null, message: 1 });
    await ok(athlete, 'PUT', '/coach/goals', { training: macros(2800), rest: macros(2300), message: 1 });
    const training = await goalOn('2026-03-02');
    assert.deepEqual([training.calories, training.source, training.coach_name, training.day_type, training.day_source], [2800, 'coach', 'Carla', 'training', 'default']);
    await ok(athlete, 'PUT', '/coach/day', { date: '2026-03-03', type: 'rest' });
    assert.deepEqual([(await goalOn('2026-03-03')).calories, (await goalOn('2026-03-04')).calories], [2300, 2800]);
    await ok(athlete, 'PUT', '/coach/day', { date: '2026-03-03', type: null });
    assert.equal((await goalOn('2026-03-03')).calories, 2800);

    await db.run("INSERT INTO notification_settings (user_id, workout_enabled, workout_days) VALUES (?, 1, '1,3') ON DUPLICATE KEY UPDATE workout_enabled = 1, workout_days = '1,3'", athlete.id);
    assert.deepEqual([(await goalOn('2026-03-02')).calories, (await goalOn('2026-03-03')).calories], [2800, 2300], 'lundi et mardi');
    assert.equal((await ok(athlete, 'GET', '/auth/profile?date=2026-03-03')).goals.calories, 2300);
    const week = (await ok(athlete, 'GET', '/nutrition/stats?days=7')).days;
    assert.deepEqual([...new Set(week.map((d) => d.goal))].sort(), [2300, 2800]);

    await ok(athlete, 'DELETE', '/coach/goals');
    assert.deepEqual(await goalOn('2026-03-03'), own);
    await ok(athlete, 'PUT', '/coach/goals', { training: macros(2700), rest: null, message: 2 });
    assert.deepEqual([(await goalOn('2026-03-03')).calories, (await goalOn('2026-03-03')).has_rest], [2700, false]);
  });

  let program;
  await t.test('séance du coach : ajout, mise à jour, charges gardées, résultat', async () => {
    const workout = (version, exercises) => ({ ref: 'seance-de-test-1', version, name: 'Haut du corps', exercises });
    const bench = (reps, weight) => ({ name: 'Développé couché', rest_seconds: 90, sets: [{ target_reps: reps, target_weight: weight }, { target_reps: reps, target_weight: weight }] });
    program = await ok(athlete, 'POST', '/coach/workouts', workout(1, [bench('8', 0)]));
    assert.deepEqual([program.coach_link_id, program.coach_version, Number(program.is_template)], [link, 1, 1]);
    await refused(409, athlete, 'POST', '/coach/workouts', workout(1, [bench('8', 0)]));
    await refused(400, athlete, 'POST', '/coach/workouts', workout(2, []));
    await refused(403, athlete, 'PUT', `/sessions/${program.id}`, { name: 'À moi' });
    await db.run('UPDATE sets SET target_weight = 60 WHERE exercise_id = ?', program.exercises[0].id);

    const updated = await ok(athlete, 'POST', '/coach/workouts', workout(2, [bench('10', 0), { name: 'Tractions', sets: [{ target_reps: '6', target_weight: 5 }] }]));
    assert.equal(updated.id, program.id);
    assert.deepEqual(updated.exercises.map((ex) => ex.sets.map((s) => [String(s.target_reps), s.target_weight])), [[['10', 60], ['10', 60]], [['6', 5]]]);
    await refused(409, athlete, 'POST', '/coach/workouts', workout(1, [bench('8', 0)]));

    // Le même exercice deux fois : chacun garde ses charges
    const twice = (version) => ({ ...workout(version, [bench('5', 0), bench('10', 0)]), ref: 'seance-de-test-2' });
    const double = await ok(athlete, 'POST', '/coach/workouts', twice(1));
    for (const [i, weight] of [140, 90].entries()) await db.run('UPDATE sets SET target_weight = ? WHERE exercise_id = ?', weight, double.exercises[i].id);
    const kept = await ok(athlete, 'POST', '/coach/workouts', twice(Math.floor(Date.now() / 1000)));
    assert.deepEqual(kept.exercises.map((ex) => ex.sets.map((s) => s.target_weight)), [[140, 140], [90, 90]]);

    // Une mise à jour interrompue ne laisse rien à moitié, et peut être refaite
    await db.run("CREATE TRIGGER panne BEFORE INSERT ON exercises FOR EACH ROW BEGIN IF NEW.name = 'Panne' THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
      const broken = [bench('5', 0), { name: 'Panne', sets: [{ target_reps: '5' }] }];
      await refused(500, athlete, 'POST', '/coach/workouts', { ...workout(2000000000, broken), ref: 'seance-de-test-2' });
      await refused(500, athlete, 'POST', '/coach/workouts', { ...workout(1, broken), ref: 'seance-de-test-3' });
    } finally {
      await db.run('DROP TRIGGER panne');
    }
    assert.deepEqual(await ok(athlete, 'GET', `/sessions/${kept.id}`), kept);
    assert.equal((await ok(athlete, 'GET', '/sessions')).length, 2);
    const both = await Promise.all([1, 2].map(() => call(athlete, 'POST', '/coach/workouts', { ...twice(1), ref: 'seance-de-test-4' })));
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409], 'deux appuis rapides');

    await ok(athlete, 'POST', `/sessions/${program.id}/complete`, { date: '2026-03-05' });
    const done = (await ok(athlete, 'GET', '/sessions')).find((s) => !Number(s.is_template));
    assert.equal(done.coach_link_id, link, 'de quoi proposer l’envoi du résultat');
    assert.equal((await ok(coach, 'GET', '/sessions')).length, 0, 'le coach ne voit rien tout seul');
  });

  await t.test('repas du coach : journal ou favori', async () => {
    const item = { food_name: 'Riz', quantity: 150, unit: 'g', source: 'generic', source_ref: null, image_url: 'http://piege.example/x.png', calories: 195, proteins: 4, carbs: 42, fats: 0.5 };
    assert.deepEqual(await ok(athlete, 'POST', '/meals/import', { name: 'Bowl', date: '2026-03-06', meal_type: 'dejeuner', items: [item, { ...item, source: 'recipe', source_ref: '99' }] }), { count: 2 });
    const { entries } = await ok(athlete, 'GET', '/nutrition/entries?date=2026-03-06');
    assert.deepEqual(entries.map((e) => [e.food_name, e.source, e.source_ref]), [['Riz', 'manual', null], ['Riz', 'generic', null]]);
    assert.ok(entries.every((e) => !e.image_url || e.image_url.startsWith('https://')));
    await ok(athlete, 'POST', '/meals/import', { name: 'Bowl', items: [item] });
    assert.deepEqual((await ok(athlete, 'GET', '/meals')).map((m) => [m.name, m.items.length]), [['Bowl', 1]]);
    await refused(400, athlete, 'POST', '/meals/import', { name: 'Vide', items: [] });
    await refused(400, athlete, 'POST', '/meals/import', { name: 'Faux', items: [{ ...item, calories: -5 }] });
  });

  await t.test('un tiers n’a accès à rien', async () => {
    const { id: message } = await write(athlete, athlete.keys, link, { kind: 'photo' }, Buffer.from('photo privée'));
    const url = `/coach/links/${link}`;
    const sealed = { iv: 'A'.repeat(16), body: 'A'.repeat(40), sender_key_id: stranger.keys.ready().id, recipient_key_id: athlete.keys.ready().id };
    const routes = [
      ['GET', `${url}/messages`], ['GET', `${url}/messages?after=0`], ['POST', `${url}/messages`, sealed],
      ['GET', `${url}/messages/${message}/attachment`], ['DELETE', `${url}/messages/${message}`], ['PUT', `${url}/read`, { message }], ['DELETE', url],
      ['GET', '/coach/goals'], ['PUT', '/coach/goals', { training: macros(1), rest: null, message: 1 }], ['DELETE', '/coach/goals'],
      ['PUT', '/coach/day', { date: '2026-03-02', type: 'rest' }],
      ['POST', '/coach/workouts', { ref: 'seance-de-test-1', version: 9, name: 'Piège', exercises: [{ name: 'Squat' }] }]
    ];
    for (const [method, path_, body] of routes) await refused(404, stranger, method, path_, body);
    for (const [method, path_, body] of routes) await refused(401, {}, method, path_, body);
    // Le coach n'est pas l'athlète : il ne fixe rien tout seul dans son compte
    for (const [method, path_, body] of routes.slice(7)) await refused(404, coach, method, path_, body);
    // Un message d'un autre lien ne s'ouvre pas en passant par le sien
    const friend = await activate(await person('Ami'));
    const other = await connect(stranger, friend);
    await refused(404, stranger, 'GET', `/coach/links/${other}/messages/${message}/attachment`);
    await refused(404, stranger, 'DELETE', `/coach/links/${other}/messages/${message}`);
    assert.deepEqual(await ok(stranger, 'GET', '/coach/unread'), { links: 1, count: 0 });
    // Une clé d'un autre compte ne se remplace pas
    await refused(409, stranger, 'PUT', '/coach/keys/password', { key_id: athlete.keys.ready().id, password: stranger.password, salt: 'A'.repeat(24), wrapped: 'A'.repeat(120) });
    await refused(400, athlete, 'POST', '/coach/keys/check', { password: 'faux' });
  });

  await t.test('export « tout » : lien et objectifs, sans les messages', async () => {
    const { coach: mine } = await ok(athlete, 'GET', '/export?type=tout').catch(() => ok(athlete, 'GET', '/export/tout'));
    assert.deepEqual(mine.links.map((l) => [l.my_role, l.with_name]), [['athlète', 'Carla']]);
    assert.equal(mine.goals.calories, 2700);
  });

  const history = await readAll(athlete, athlete.keys, link);
  await t.test('changer de mot de passe ne perd rien', async () => {
    const chat_key = await athlete.keys.forNewPassword(athlete.password, 'Nouveau12345');
    athlete.token = (await ok(athlete, 'PUT', '/auth/password', { current_password: athlete.password, password: 'Nouveau12345', chat_key })).token;
    athlete.password = 'Nouveau12345';
    const phone = device(athlete);
    assert.deepEqual(await phone.status(), { state: 'locked' });
    assert.equal(await phone.login('Halteres2026'), 'locked');
    assert.equal(await phone.login(athlete.password), 'ready');
    assert.ok(history.includes(secret));
    assert.deepEqual(await readAll(athlete, phone, link), history);
  });

  await t.test('mot de passe oublié : un appareil qui a la clé rétablit tout, à la connexion', async () => {
    await reset(athlete, 'Reset1234567');
    const phone = device(athlete);
    assert.equal(await phone.login(athlete.password), 'stale', 'un appareil sans la clé ne la remplace pas');
    assert.deepEqual(await athlete.keys.status(), { state: 'ready', refresh: true });
    athlete.keys.lock(); // déconnexion forcée : la copie de l'appareil reste
    await logIn(athlete);
    assert.equal(await athlete.keys.login(athlete.password), 'ready');
    assert.deepEqual(await athlete.keys.status(), { state: 'ready', refresh: false });
    assert.equal(await phone.login(athlete.password), 'ready');
    assert.deepEqual(await readAll(athlete, phone, link), history);
  });

  await t.test('mot de passe oublié : code de secours, faux ou remplacé', async () => {
    const first = athlete.code;
    const next = await athlete.keys.prepareCode(athlete.password);
    await next.commit();
    athlete.code = next.code;
    await reset(athlete, 'Reset2345678');
    const phone = device(athlete);
    assert.equal(await phone.login(athlete.password), 'stale');
    await assert.rejects(phone.recoverWithCode(ChatCrypto.newRecoveryCode(), athlete.password), /ne correspond pas/);
    await assert.rejects(phone.recoverWithCode(first, athlete.password), /ne correspond pas/, 'code remplacé');
    await assert.rejects(phone.recoverWithCode(next.code, 'mauvais'));
    await phone.recoverWithCode(next.code.toLowerCase().replace(/-/g, ' '), athlete.password);
    assert.deepEqual(await readAll(athlete, phone, link), history);
    assert.equal(await device(athlete).login(athlete.password), 'ready', 'la copie du serveur suit');
  });

  await t.test('mot de passe oublié : ancien mot de passe', async () => {
    const old = athlete.password;
    await reset(athlete, 'Reset3456789');
    const phone = device(athlete);
    await phone.login(athlete.password);
    await assert.rejects(phone.recoverWithOldPassword('Halteres2026', athlete.password));
    await phone.recoverWithOldPassword(old, athlete.password);
    assert.deepEqual(await readAll(athlete, phone, link), history);
    athlete.keys = phone;
  });

  await t.test('appareil partagé et déconnexion voulue', async () => {
    const shared = athlete.keys.store;
    const other = device(stranger, shared);
    assert.equal((await other.status()).state, 'locked', 'un autre compte ne se sert pas de la clé gardée');
    assert.equal(other.ready(), null);
    assert.equal(await other.isActive(), true);
    assert.equal(await device(await person('Sans')).isActive(), false);
    await athlete.keys.forget();
    assert.ok(![...shared.data.keys()].some((name) => name === `keys ${athlete.id}`));
    assert.equal(athlete.keys.ready(), null);
    assert.equal((await athlete.keys.status()).state, 'locked');
    assert.equal(await athlete.keys.login(athlete.password), 'ready', 'les messages reviennent avec le mot de passe');
  });

  await t.test('repartir de zéro : l’autre est prévenu, chacun garde ce qu’il peut lire', async () => {
    assert.deepEqual(await coach.keys.unknownPeerKeys(link, [athlete.keys.ready().publicKey]), []);
    const phone = device(athlete);
    const { code, commit } = await phone.prepare(athlete.password);
    await assert.rejects(commit(), /409/);
    await commit(true);
    athlete.keys = phone;
    athlete.code = code;
    const { peer } = await ok(coach, 'GET', `/coach/links/${link}/messages`);
    assert.equal(peer.keys.length, 2);
    const all = peer.keys.map((k) => k.public_key);
    assert.deepEqual(await coach.keys.unknownPeerKeys(link, all), [phone.ready().publicKey]);
    await coach.keys.trustPeerKeys(link, all);
    assert.deepEqual(await coach.keys.unknownPeerKeys(link, all), []);
    assert.deepEqual(await readAll(coach, coach.keys, link), history);
    await assert.rejects(readAll(athlete, phone, link));
    await write(coach, coach.keys, link, { kind: 'text', text: 'On repart' });
    const { messages } = await ok(athlete, 'GET', `/coach/links/${link}/messages`);
    assert.equal(messages[messages.length - 1].recipient_key_id, phone.ready().id);
  });

  await t.test('ni code, ni clé, ni message en clair dans les requêtes ou la base', async () => {
    const pkcs8 = async (keys, who) => {
      const copy = keys.store.data.get(`keys ${who.id}`);
      return Buffer.from(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: copy.iv }, copy.deviceKey, copy.data));
    };
    const keys = [await pkcs8(coach.keys, coach), await pkcs8(athlete.keys, athlete), await pkcs8(stranger.keys, stranger)];
    const clear = [secret, base64(secret), ...[coach, athlete, stranger].flatMap((w) => [w.code, ChatCrypto.cleanRecoveryCode(w.code)]), ...keys.flatMap((k) => [k.toString('base64'), k.toString('hex')])];
    const tables = await db.all('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
    const dump = [];
    for (const { name } of tables) {
      for (const row of await db.all(`SELECT * FROM \`${name}\``)) for (const value of Object.values(row)) dump.push(Buffer.isBuffer(value) ? value : Buffer.from(String(value)));
    }
    const stored = Buffer.concat(dump);
    assert.ok(stored.includes(Buffer.from('Haut du corps')), 'la recherche doit trouver ce qui est en clair');
    const sent = requests.join('\n');
    for (const value of clear) {
      assert.ok(value.length > 10 && !stored.includes(Buffer.from(value)), 'en clair dans la base');
      assert.ok(!sent.includes(value), 'en clair dans une requête');
    }
    for (const key of keys) assert.ok(!stored.includes(key));
  });

  await t.test('couper le lien, des deux côtés', async () => {
    await ok(athlete, 'DELETE', `/coach/links/${link}`);
    await refused(404, coach, 'GET', `/coach/links/${link}/messages`);
    await refused(404, athlete, 'GET', `/coach/links/${link}/messages`);
    for (const table of ['coach_messages', 'coach_goals', 'coach_days']) {
      assert.equal((await db.all(`SELECT * FROM ${table} WHERE link_id = ?`, link)).length, 0, table);
    }
    const { goal } = await ok(athlete, 'GET', '/nutrition/entries?date=2026-03-03');
    assert.deepEqual([goal.calories, goal.source], [2000, undefined], 'ses objectifs reviennent');
    const kept = await ok(athlete, 'GET', `/sessions/${program.id}`);
    assert.deepEqual([kept.name, kept.coach_link_id, kept.exercises.length], ['Haut du corps', null, 2]);
    await ok(athlete, 'PUT', `/sessions/${program.id}`, { name: 'À moi maintenant' });

    const again = await connect(coach, athlete);
    await ok(coach, 'DELETE', `/coach/links/${again}`);
    assert.equal((await ok(athlete, 'GET', '/coach')).coach, null);
  });

  await t.test('une base d’avant l’espace coach se met à jour sans rien perdre', async () => {
    const sessions = await db.all('SELECT id, name, date FROM sessions ORDER BY id');
    await db.run('ALTER TABLE sessions DROP FOREIGN KEY fk_sessions_coach_link');
    for (const column of ['coach_link_id', 'coach_ref', 'coach_version']) await db.run(`ALTER TABLE sessions DROP COLUMN ${column}`);
    for (const table of ['coach_days', 'coach_goals', 'coach_messages', 'coach_links', 'coach_invites', 'user_keys']) await db.run(`DROP TABLE ${table}`);
    await db.init();
    await db.init();
    assert.deepEqual(await db.all('SELECT id, name, date FROM sessions ORDER BY id'), sessions);
    await logIn(athlete);
    assert.equal((await ok(athlete, 'GET', '/nutrition/entries?date=2026-03-03')).goal.calories, 2000);
    assert.deepEqual(await ok(athlete, 'GET', '/coach/keys'), { key: null });
  });
});
