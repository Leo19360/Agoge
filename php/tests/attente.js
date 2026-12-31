/* Page d'attente pendant un déménagement : node attente.js FICHIER.bin
   Remplace le site sur le port 3000 et ne donne qu'un seul fichier, la copie chiffrée. */
const fs = require('fs');
const path = require('path');

const file = process.argv[2];
const page = '<!DOCTYPE html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Agoge</title><body style="font:18px/1.5 system-ui;background:#14110f;color:#eee;text-align:center;padding:20vh 1rem"><h1>Agoge déménage</h1><p>Le site revient dans quelques minutes. Tes données sont en sécurité.</p>';
require('http').createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (file && req.method === 'GET' && req.url === `/${path.basename(file)}`) {
    res.setHeader('Content-Type', 'application/octet-stream');
    return res.end(fs.readFileSync(file));
  }
  res.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': '300' });
  res.end(page);
}).listen(Number(process.env.PORT || 3000), '127.0.0.1', () => console.log('page d’attente prête'));
