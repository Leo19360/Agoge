/* ============================================
   AGOGE - Client Open Food Facts
   Deux services : la recherche par mots (search.openfoodfacts.org) et la
   fiche d'un code-barres (world.openfoodfacts.org, 15 par minute et par IP).
   L'ancienne recherche, /cgi/search.pl, est réservée aux comptes connectés.
   On garde les réponses en mémoire et on n'appelle jamais l'API pendant
   la frappe.
   ============================================ */
const { getEnv } = require('./config');
const { toOffFood, isCoherent } = require('./foodSearch');

const BASE_URL = getEnv('OFF_BASE_URL', { defaultValue: 'https://world.openfoodfacts.org' }).replace(/\/$/, '');
const SEARCH_URL = getEnv('OFF_SEARCH_URL', { defaultValue: 'https://search.openfoodfacts.org' }).replace(/\/$/, '');
const USER_AGENT = 'Agoge/1.0 (https://gym-agoge.fr; contact@gym-agoge.fr)';
const TIMEOUT_MS = 7000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

const FIELDS = [
  'code', 'product_name', 'product_name_fr', 'generic_name', 'brands', 'quantity', 'serving_quantity',
  'image_front_url', 'image_front_small_url', 'nutriments', 'ingredients_text_fr',
  'allergens_tags', 'nutriscore_grade', 'nova_group'
];
// La recherche appelle « allergens » ce que la fiche appelle « allergens_tags »
const SEARCH_FIELDS = FIELDS.map((field) => (field === 'allergens_tags' ? 'allergens' : field));

const cache = new Map();

function readCache(key) {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.time > CACHE_TTL_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value;
}

function writeCache(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { value, time: Date.now() });
  return value;
}

async function fetchOff(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Open Food Facts HTTP ${res.status}`);
  return res.json();
}

// La recherche a sa propre syntaxe (champ:"valeur", AND, parenthèses) : on ne garde que des mots.
// Un nombre à virgule serait coupé en deux et fausserait les résultats : le classement s'en charge.
function plainWords(query) {
  return String(query).toLowerCase().replace(/[’‘`]/g, "'").replace(/\d+[.,]\d+\s*%?/g, ' ').replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/(^|\s)'+|'+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Une valeur absente deviendrait 0 g : on écarte ces fiches, il en reste assez d'autres
const hasMacros = ({ nutriments: n } = {}) => Boolean(n) && ['proteins_100g', 'carbohydrates_100g', 'fat_100g'].every((key) => Number.isFinite(Number(n[key] ?? NaN)));

// Produits vendus en France, les plus scannés d'abord. mergeNutritionResults les classe ensuite par pertinence.
async function searchProducts(query) {
  const words = plainWords(query);
  if (!words) return [];
  const key = `q:${words}`;
  const cached = readCache(key);
  if (cached) return cached;

  const url = new URL(`${SEARCH_URL}/search`);
  url.search = new URLSearchParams({
    q: `${words} countries:"en:france"`, langs: 'fr', sort_by: '-unique_scans_n', page_size: '50', fields: SEARCH_FIELDS.join(',')
  });
  const data = await fetchOff(url);
  if (!data || !Array.isArray(data.hits)) throw new Error('Open Food Facts : réponse de recherche inattendue');
  return writeCache(key, data.hits.filter(hasMacros).map(toOffFood).filter((food) => food && isCoherent(food)));
}

// null = produit inconnu ; une exception = service injoignable.
async function getProduct(barcode) {
  const key = `b:${barcode}`;
  const cached = readCache(key);
  if (cached) return cached;

  const data = await fetchOff(`${BASE_URL}/api/v2/product/${encodeURIComponent(barcode)}.json?lc=fr&fields=${FIELDS.join(',')}`);
  if (!data || !data.product) return null;
  const food = toOffFood({ code: barcode, ...data.product });
  return food ? writeCache(key, food) : null;
}

module.exports = { searchProducts, getProduct };
