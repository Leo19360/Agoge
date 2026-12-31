/* Essaie un site installé chez l'hébergeur avant que le domaine y mène :
     node distance.js ADRESSE_IP DOMAINE
   Un compte inventé est créé : à lancer seulement sur une base vide, avant le transfert des données. */
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

const [ip, domain] = process.argv.slice(2);
// Le certificat du domaine n'existe qu'une fois le domaine dirigé vers cet hébergeur : il n'est pas vérifié ici.
// L'essai n'envoie que des données inventées.
const local = process.env.PORT_ESSAI;
let token = '';
let failures = 0;

function send(method, path, body, headers = {}) {
  const started = Date.now();
  const content = body === undefined || Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = (local ? http : https).request({
      host: ip, port: Number(local || 443), servername: domain, rejectUnauthorized: false, method, path, timeout: 40000,
      headers: {
        host: domain, 'x-forwarded-proto': 'https', 'user-agent': 'agoge-essai/1.0', accept: '*/*', 'content-type': 'application/json',
        ...(content ? { 'content-length': content.length } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers
      }
    }, (res) => {
      const parts = [];
      res.on('data', (part) => parts.push(part));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString();
        let json = null;
        try { json = JSON.parse(text); } catch { /* une page, pas une réponse de l'API */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json, ms: Date.now() - started });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('trop long')));
    req.end(content);
  });
}

async function check(name, action) {
  try {
    const [ok, detail] = await action();
    if (!ok) failures++;
    console.log(`${ok ? 'OK   ' : 'ECHEC'} ${name} : ${detail}`);
  } catch (e) {
    failures++;
    console.log(`ECHEC ${name} : ${e.message}`);
  }
}
const expect = (name, status, ...args) => check(name, async () => {
  const res = await send(...args);
  return [res.status === status, `${res.status} en ${res.ms} ms ${res.status === status ? '' : res.text.slice(0, 200)}`];
});

(async () => {
  await check('http renvoyé vers https', () => new Promise((resolve, reject) => {
    http.get({ host: ip, port: Number(local || 80), path: '/api/health', headers: { host: domain, 'user-agent': 'agoge-essai/1.0', accept: '*/*' } }, (res) => {
      res.resume();
      resolve([[301, 308].includes(res.statusCode) && String(res.headers.location).startsWith(`https://${domain}/`), `${res.statusCode} ${res.headers.location || ''}`]);
    }).on('error', reject);
  }));
  await check('page d’accueil', async () => {
    const res = await send('GET', '/');
    return [res.status === 200 && res.text.includes('Agoge') && /default-src/.test(res.headers['content-security-policy'] || ''), `${res.status} en ${res.ms} ms, en-têtes ${Object.keys(res.headers).join(' ')}`];
  });
  for (const [path, type] of [['/icons/mark-head.svg', 'svg'], ['/icons/icon-192.png', 'png'], ['/js/app.js', 'javascript'], ['/css/style.css', 'css'], ['/sw.js', 'javascript'], ['/manifest.json', 'json'], ['/fonts/barlow-latin-400-normal.woff2', 'font']]) {
    await check(path, async () => {
      const res = await send('GET', path);
      return [res.status === 200 && (res.headers['content-type'] || '').includes(type), `${res.status} ${res.headers['content-type']} ${res.headers['cache-control']} ${res.headers['x-anubis-action'] || ''} ${res.headers['x-content-type-options']}`];
    });
  }
  for (const path of ['/agoge/config.php', '/agoge/base.php', '/agoge/data/recipes_seed.json', '/agoge/', '/.htaccess', '/.user.ini', '/default_index.html.bak']) {
    await check(`caché : ${path}`, async () => {
      const res = await send('GET', path);
      return [[403, 404].includes(res.status) || (res.status === 200 && res.text.includes('Agoge')), String(res.status)];
    });
  }
  await expect('santé', 200, 'GET', '/api/health');
  await expect('sans connexion', 401, 'GET', '/api/sessions');
  const email = `essai-${Date.now()}@example.com`;
  await check('inscription', async () => {
    const res = await send('POST', '/api/auth/register', { name: 'Essai', email, password: 'Halteres2026', age: 25, height: 178, weight: 80 });
    token = res.json?.token || '';
    return [res.status === 201 && token, `${res.status} en ${res.ms} ms ${res.status === 201 ? '' : res.text.slice(0, 200)}`];
  });
  await expect('profil (lecture)', 200, 'GET', '/api/auth/profile');
  await expect('profil (PUT)', 200, 'PUT', '/api/auth/profile', { first_name: 'Léa', activity: '1.55' });
  await expect('mauvais mot de passe', 401, 'POST', '/api/auth/login', { email, password: 'faux' });
  await expect('connexion', 200, 'POST', '/api/auth/login', { email, password: 'Halteres2026' });
  await expect('poids', 201, 'POST', '/api/body/weight', { weight: 80.4 });
  await check('suppression (DELETE)', async () => {
    const { json } = await send('GET', '/api/body/weight');
    const res = await send('DELETE', `/api/body/weight/${json[0].id}`);
    return [res.status === 200, `${res.status} ${res.text.slice(0, 100)}`];
  });
  await check('séance', async () => {
    const res = await send('POST', '/api/sessions', { name: 'Push', exercises: [{ name: 'Développé couché', sets: [{ target_reps: '8-10', target_weight: 80 }] }] });
    const start = await send('POST', `/api/sessions/${res.json.id}/start`, {});
    const finish = await send('POST', `/api/sessions/${res.json.id}/finish`, {});
    return [res.status === 201 && start.status === 201 && finish.status === 201, [res.status, start.status, finish.status].join(' ')];
  });
  await check('recherche d’aliments en ligne', async () => {
    const res = await send('GET', '/api/nutrition/search?q=nutella');
    return [res.json?.remote === 'ok' && res.json.foods.length > 0, `${res.status} en ${res.ms} ms, ${res.json?.remote}, ${res.json?.foods?.length} aliments`];
  });
  await expect('code-barres', 200, 'GET', '/api/nutrition/barcode/3017620422003');
  await expect('recettes', 200, 'GET', '/api/nutrition/recipes');
  await expect('rappels', 200, 'GET', '/api/reminders');
  await check('photo de 5 Mo', async () => {
    const line = 'agoge-essai';
    const body = Buffer.concat([Buffer.from(`--${line}\r\nContent-Disposition: form-data; name="date"\r\n\r\n${new Date().toISOString().slice(0, 10)}\r\n--${line}\r\nContent-Disposition: form-data; name="photo"; filename="p.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`), Buffer.alloc(5e6, 7), Buffer.from(`\r\n--${line}--\r\n`)]);
    const res = await send('POST', '/api/body/photos', body, { 'content-type': `multipart/form-data; boundary=${line}` });
    const gone = res.status === 201 ? await send('DELETE', `/api/body/photos/${res.json.id}`) : { status: '-' };
    return [res.status === 201 && gone.status === 200, `${res.status} en ${res.ms} ms, retirée ${gone.status} ${res.status === 201 ? '' : res.text.slice(0, 200)}`];
  });
  await check('photo de profil de 900 Ko', async () => {
    const res = await send('PUT', '/api/auth/profile', { photo: `data:image/jpeg;base64,${'A'.repeat(900000)}` });
    return [res.status === 200, `${res.status} ${res.status === 200 ? '' : res.text.slice(0, 200)}`];
  });
  await expect('envoi trop lourd', 413, 'POST', '/api/auth/login', { email: 'a'.repeat(2e6) });
  await expect('texte avec du code', 201, 'POST', '/api/sessions', { name: "SELECT * FROM users; <script>alert('x')</script>", notes: '../../etc/passwd' });
  await expect('export', 200, 'GET', '/api/export/tout');
  await expect('discussion : clés', 200, 'GET', '/api/coach/keys');
  await check('10 demandes à la fois', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => send('GET', '/api/sessions')));
    return [all.every((r) => r.status === 200), all.map((r) => `${r.status}/${r.ms}ms`).join(' ')];
  });
  await new Promise((resolve) => {
    const socket = tls.connect({ host: ip, port: 443, servername: domain, rejectUnauthorized: false, timeout: 10000 }, () => {
      const c = socket.getPeerCertificate();
      console.log(`INFO  https : valable ${socket.authorized}, pour ${c.subject?.CN}, ${c.subjectaltname}, par ${c.issuer?.O}, jusqu'au ${c.valid_to}`);
      socket.end();
      resolve();
    });
    for (const event of ['error', 'timeout']) socket.on(event, (e) => { console.log(`INFO  https : ${e?.message || 'trop long'}`); socket.destroy(); resolve(); });
  });
  console.log(`${failures} échec(s)`);
})();
