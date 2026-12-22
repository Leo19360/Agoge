/* ============================================
   AGOGE - Client Open Food Facts
   Limites de l'API : 10 recherches/min et 15 fiches/min par IP.
   On garde donc les réponses en mémoire et on n'appelle jamais
   l'API pendant la frappe.
   ============================================ */
const { getEnv } = require('./config');
const { toOffFood } = require('./foodSearch');

const BASE_URL = getEnv('OFF_BASE_URL', { defaultValue: 'https://world.openfoodfacts.org' }).replace(/\/$/, '');
const USER_AGENT = 'Agoge/1.0 (https://gym-agoge.fr; contact@gym-agoge.fr)';
const TIMEOUT_MS = 7000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CACHE_MAX = 500;

const FIELDS = [
  'code', 'product_name', 'product_name_fr', 'generic_name', 'brands', 'quantity', 'serving_quantity',
  'image_front_url', 'image_front_small_url', 'nutriments', 'ingredients_text_fr',
  'allergens_tags', 'nutriscore_grade', 'nova_group'
].join(',');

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

async function searchProducts(query, limit = 20) {
  const key = `q:${query.toLowerCase()}:${limit}`;
  const cached = readCache(key);
  if (cached) return cached;

  const url = new URL(`${BASE_URL}/cgi/search.pl`);
  url.search = new URLSearchParams({
    search_terms: query, search_simple: '1', action: 'process', json: '1',
    lc: 'fr', cc: 'fr', page_size: String(limit), fields: FIELDS
  });
  const data = await fetchOff(url);
  const products = data && Array.isArray(data.products) ? data.products : [];
  return writeCache(key, products.map(toOffFood).filter(Boolean));
}

// null = produit inconnu ; une exception = service injoignable.
async function getProduct(barcode) {
  const key = `b:${barcode}`;
  const cached = readCache(key);
  if (cached) return cached;

  const data = await fetchOff(`${BASE_URL}/api/v2/product/${encodeURIComponent(barcode)}.json?lc=fr&fields=${FIELDS}`);
  if (!data || !data.product) return null;
  const food = toOffFood({ code: barcode, ...data.product });
  return food ? writeCache(key, food) : null;
}

module.exports = { searchProducts, getProduct };
