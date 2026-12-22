/* Copie le lecteur de codes-barres dans public/vendor/scanner.
   Il sert aux navigateurs sans lecteur intégré : iPhone, Firefox, Windows.
   Usage, après une mise à jour de barcode-detector : npm run scanner */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const source = path.join(root, 'node_modules');
const target = path.join(root, 'public', 'vendor', 'scanner');

const FILES = {
  'barcode-detector/dist/iife/ponyfill.js': 'barcode-detector.js',
  'barcode-detector/LICENSE': 'LICENSE-barcode-detector.txt',
  'zxing-wasm/dist/reader/zxing_reader.wasm': 'zxing_reader.wasm',
  'zxing-wasm/LICENSE': 'LICENSE-zxing-wasm.txt'
};

fs.mkdirSync(target, { recursive: true });
for (const [from, to] of Object.entries(FILES)) {
  fs.copyFileSync(path.join(source, from), path.join(target, to));
  console.log(`Copié : public/vendor/scanner/${to}`);
}
