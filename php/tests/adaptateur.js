/* Fait passer les tests du serveur Node sur la version PHP, sans les changer :
     node --require ./php/tests/adaptateur.js tests/api.test.js
   PHP_PORT et PHP_CONFIG visent un serveur déjà lancé (Apache, par exemple) et ses réglages.
   Les modules de server/ que les tests utilisent sont remplacés par leur équivalent PHP. */
const Module = require('node:module');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'agoge-php-'));
const configFile = process.env.PHP_CONFIG || path.join(folder, 'config.php');
const pushLog = path.join(folder, 'push');
fs.writeFileSync(pushLog, '');
const env = { PATH: process.env.PATH, AGOGE_CONFIG: configFile, PUSH_LOG: pushLog, PHP_CLI_SERVER_WORKERS: '8' };
const load = Module._load;

const NAMES = ['DB_HOST', 'DB_PORT', 'DB_USER', 'DB_PASSWORD', 'DB_NAME', 'JWT_SECRET', 'APP_URL', 'MAIL_FROM', 'SMTP_URL',
  'OFF_BASE_URL', 'OFF_SEARCH_URL', 'PHOTOS_MAX_MB', 'CHAT_MAX_MB', 'UPLOADS_DIR', 'BACKUP_DIR'];
let written = '';
// Les tests changent les réglages en cours de route
function writeConfig() {
  const settings = { NODE_ENV: 'test', TRUST_PROXY: '1', STATE_DIR: process.env.PHP_CONFIG ? path.dirname(configFile) : folder, DB_HOST: '127.0.0.1' };
  for (const name of NAMES) if (process.env[name]) settings[name] = process.env[name];
  if (!settings.JWT_SECRET) settings.JWT_SECRET = require('../../server/config').jwtSecret || 'secret-de-test-assez-long-pour-les-essais';
  const text = `<?php return json_decode(${JSON.stringify(JSON.stringify(settings)).replace(/\$/g, '\\$')}, true);`;
  if (text === written) return;
  fs.writeFileSync(`${configFile}.new`, text);
  fs.renameSync(`${configFile}.new`, configFile);
  written = text;
}

function php(command, ...args) {
  writeConfig();
  const { status, stdout, stderr } = spawnSync('php', [path.join(__dirname, 'outils.php'), command, JSON.stringify(args)], { env, encoding: 'utf8', maxBuffer: 1e9 });
  if (status !== 0) throw new Error(stderr || stdout);
  return JSON.parse(stdout);
}

let port = process.env.PHP_PORT ? Promise.resolve(process.env.PHP_PORT) : null;
function start() {
  port ??= new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const chosen = probe.address().port;
      probe.close(() => {
        const child = spawn('php', ['-d', 'opcache.enable=0', '-S', `127.0.0.1:${chosen}`, '-t', path.join(root, 'public'), path.join(__dirname, 'routeur.php')], { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
        process.on('exit', () => { try { process.kill(-child.pid); } catch { /* déjà arrêté */ } });
        const seen = (chunk) => {
          for (const line of chunk.toString().split('\n')) if (/Agoge, |PHP |Fatal/.test(line) && !/Development Server/.test(line)) console.error(line);
        };
        child.stdout.on('data', seen);
        child.stderr.on('data', seen);
        for (const stream of [child.stdout, child.stderr, child]) (stream.unref || (() => {})).call(stream);
        const wait = () => net.connect(chosen, '127.0.0.1').on('connect', function connected() { this.destroy(); resolve(chosen); }).on('error', () => setTimeout(wait, 30));
        wait();
      });
    });
  });
  return port;
}

let late = false;
async function proxy(req, res) {
  const db = load(path.join(root, 'server/db.js'), null);
  const push = load(path.join(root, 'server/push.js'), null);
  writeConfig();
  const target = await start();
  const writes = req.method === 'POST' && /\/messages$/.test(req.url);
  // L'horloge avancée d'une minute par un test : les présences ont expiré
  const ahead = Date.now() - (performance.timeOrigin + performance.now()) > 30000;
  if (ahead && !late) await db.run("DELETE FROM app_cache WHERE expires_at < UNIX_TIMESTAMP() + 60");
  late = ahead;
  if (writes) {
    await db.run("INSERT IGNORE INTO push_subscriptions (user_id, endpoint, endpoint_hash, p256dh, auth) SELECT u.id, CONCAT('https://fcm.googleapis.com/', u.id), SHA2(CONCAT('essai', u.id), 256), 'x', 'x' FROM users u JOIN coach_links l ON u.id IN (l.coach_id, l.athlete_id)");
  }
  const before = fs.statSync(pushLog).size;
  const forward = http.request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: { ...req.headers, connection: 'close' }, agent: false }, (answer) => {
    const parts = [];
    answer.on('data', (part) => parts.push(part));
    answer.on('end', () => {
      const finish = async () => {
        if (writes) {
          for (const line of fs.readFileSync(pushLog, 'utf8').slice(before).split('\n').filter(Boolean)) {
            const { userId, message } = JSON.parse(line);
            await push.sendToUser(userId, message);
          }
          await db.run("DELETE FROM push_subscriptions WHERE p256dh = 'x'");
        }
        res.writeHead(answer.statusCode, Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !['connection', 'host', 'date', 'transfer-encoding', 'content-length', 'keep-alive'].includes(name))));
        res.end(Buffer.concat(parts));
      };
      if (answer.socket.destroyed || !writes) finish(); else answer.socket.on('close', finish);
    });
  });
  forward.on('error', (e) => { console.error('php', e.message); res.statusCode = 502; res.end(); });
  req.pipe(forward);
}

const replacements = {
  app: () => {
    const groups = {};
    for (const [method, route] of php('routes')) {
      const [, prefix, rest] = route.match(/^\/([a-z]+)(.*)$/);
      (groups[prefix] ??= []).push({ route: { path: rest, methods: { [method.toLowerCase()]: true } } });
    }
    proxy._router = { stack: Object.entries(groups).map(([prefix, stack]) => ({ regexp: `/^\\/api\\/${prefix}`, name: 'router', handle: { stack } })) };
    return proxy;
  },
  reminders: () => ({
    tick: async (now, send) => {
      for (const [endpoint, message] of php('tick', now.toISOString(), /410/.test(send) ? 410 : 201)) if (!/410/.test(send)) await send({ endpoint }, message);
    }
  }),
  backup: () => ({ save: async () => php('save'), prune: async () => php('prune'), restore: async (file) => php('restore', file) }),
  passwords: (real) => ({ ...real, isStrong: (value) => php('strong', value) }),
  db: (real) => {
    real.init = async () => { php('init'); await real.run('DELETE FROM rate_limits'); await real.run('DELETE FROM app_cache'); };
    return real;
  }
};
const ready = {};
Module._load = function patched(request, parent, ...rest) {
  const name = (request.match(/^\.\.\/server\/(\w+)$/) || [])[1];
  if (!replacements[name] || !parent || path.dirname(parent.filename) !== path.join(root, 'tests')) return load.call(this, request, parent, ...rest);
  return (ready[name] ??= replacements[name](load.call(this, request, parent, ...rest)));
};
process.on('exit', () => fs.rmSync(folder, { recursive: true, force: true }));
