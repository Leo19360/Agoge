/* Photos de progression. Elles ne sont jamais servies par une adresse publique :
   leur contenu part dans la réponse de l'API, au compte connecté seulement. */
const fs = require('fs');
const path = require('path');
const { getEnv } = require('./config');

// Les premières versions d'Agoge rangeaient les photos dans un dossier, sous le nom photo_path
const FOLDER = path.resolve(getEnv('UPLOADS_DIR') || path.join(__dirname, '..', 'uploads'));
const MIMES = { '.png': 'image/png', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif' };

const dataUrl = (data, mime) => (data ? `data:${mime || 'image/jpeg'};base64,${data.toString('base64')}` : null);

// L'image d'une ligne de la table photos, prête à afficher, ou null si le fichier a disparu
async function image({ photo_data: data, photo_mime: mime, photo_path: file }) {
  if (data || !file) return dataUrl(data, mime);
  const name = path.basename(file.replace(/\\/g, '/'));
  const content = await fs.promises.readFile(path.join(FOLDER, name)).catch(() => null);
  return dataUrl(content, mime || MIMES[path.extname(name).toLowerCase()]);
}

module.exports = { dataUrl, image };
