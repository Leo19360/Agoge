/* Le serveur tel qu'il tourne en ligne : lancé pour de vrai, sans base de données */
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const freePort = () => new Promise((resolve) => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

function start(env) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], {
    env: {
      ...process.env, NODE_ENV: 'production', APP_URL: 'https://agoge.example.com/', JWT_SECRET: 'x'.repeat(40), HOST: '',
      DB_HOST: '127.0.0.1', DB_PORT: '1', DATABASE_URL: '', BACKUP_DIR: path.join(os.tmpdir(), 'agoge-jamais'), ...env
    }
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { output += chunk; });
  const exit = new Promise((resolve) => { child.on('exit', (code) => resolve({ code, output })); });
  const ready = () => new Promise((resolve, reject) => {
    child.stdout.on('data', () => { if (output.includes('server running')) resolve(); });
    exit.then(({ output: log }) => reject(new Error(log)));
  });
  const logged = async (pattern) => {
    for (let i = 0; i < 200 && !pattern.test(output); i++) await new Promise((resolve) => { setTimeout(resolve, 50); });
    assert.match(output, pattern);
  };
  return { child, exit, ready, logged };
}

test('en production, un secret absent ou trop court empêche le démarrage', async () => {
  const { code, output } = await start({ JWT_SECRET: 'court', PORT: String(await freePort()) }).exit;
  assert.notEqual(code, 0);
  assert.match(output, /JWT_SECRET doit contenir/);
});

test('en production : https obligatoire, et accès depuis cette machine seulement', async (t) => {
  const port = await freePort();
  const server = start({ PORT: String(port) });
  t.after(() => server.child.kill());
  await server.ready();

  const get = (headers) => fetch(`http://127.0.0.1:${port}/api/health?a=1`, { redirect: 'manual', headers });
  const plain = await get({ 'x-forwarded-proto': 'http', host: 'pirate.example' });
  assert.equal(plain.status, 308);
  assert.equal(plain.headers.get('location'), 'https://agoge.example.com/api/health?a=1');
  const secure = await get({ 'x-forwarded-proto': 'https' });
  assert.equal(secure.status, 200);
  assert.match(secure.headers.get('strict-transport-security'), /max-age=31536000/);

  // MySQL ne répond pas (port 1) : le site s'ouvre quand même, et réessaie seul
  await server.logged(/(Nouvel essai dans[\s\S]*){2}/);

  const lan = Object.values(os.networkInterfaces()).flat().find((address) => !address.internal && address.family === 'IPv4');
  if (lan) {
    const reached = await new Promise((resolve) => {
      const socket = net.connect({ host: lan.address, port, timeout: 2000 });
      socket.on('connect', () => { socket.destroy(); resolve(true); });
      for (const event of ['error', 'timeout']) socket.on(event, () => { socket.destroy(); resolve(false); });
    });
    assert.equal(reached, false, 'le site répond sur le réseau local');
  }

  // Un second serveur sur le même port s'arrête, au lieu d'en ouvrir un autre que le tunnel ne connaît pas
  assert.equal((await start({ PORT: String(port) }).exit).code, 1);
});
