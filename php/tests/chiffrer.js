/* Chiffre une sauvegarde pour la page php/installation.php d'un nouveau serveur.
   node chiffrer.js SAUVEGARDE CLE_PUBLIQUE DOSSIER : écrit DOSSIER/<nom au hasard>.bin, affiche son nom et son SHA-256 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const [, , backup, publicKey, folder] = process.argv;
const recipient = crypto.createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), Buffer.from(publicKey, 'hex')]), format: 'der', type: 'spki' });
const pair = crypto.generateKeyPairSync('x25519');
const sender = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
const shared = crypto.diffieHellman({ privateKey: pair.privateKey, publicKey: recipient });
const key = Buffer.from(crypto.hkdfSync('sha256', shared, sender, 'agoge-copie', 32));
const iv = crypto.randomBytes(12);
const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
const text = Buffer.concat([cipher.update(fs.readFileSync(backup)), cipher.final()]);
const file = Buffer.concat([sender, iv, cipher.getAuthTag(), text]);
const name = `${crypto.randomBytes(16).toString('hex')}.bin`;
fs.writeFileSync(path.join(folder, name), file);
console.log(`${name} ${crypto.createHash('sha256').update(file).digest('hex')}`);
