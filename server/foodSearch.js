/* ============================================
   AGOGE - Référentiel d'aliments
   Un seul format d'aliment pour toutes les sources :
   - generic : table de référence (data/generic_foods_seed.json)
   - local   : produits importés dans la table `aliments`
   - off     : Open Food Facts en direct
   Toutes les valeurs sont données pour 100 g (ou 100 ml).
   ============================================ */
const path = require('path');
const fs = require('fs');

const KJ_PER_KCAL = 4.184;

function normalizeText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

// "Pâtes complètes" et "pate complete" doivent se retrouver : on retire le pluriel.
function singular(word) {
  return word.length > 3 ? word.replace(/[sx]$/, '') : word;
}

const STOP_WORDS = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'au', 'aux', 'et', 'un', 'une', 'a', 'l', 'd', 'en']);

// "1,5 %" et "1.5%" donnent le même mot, "1_5%"
function tokenize(value) {
  return normalizeText(value).replace(/(\d)[.,](?=\d)/g, '$1_').replace(/(\d)\s+%/g, '$1%').split(/[^a-z0-9%_]+/).filter(Boolean).map(singular);
}

function buildSearchTerms(query) {
  const words = tokenize(query);
  const useful = words.filter((word) => !STOP_WORDS.has(word));
  return useful.length ? useful : words;
}

// "lait 1,5%" : le taux est rarement dans le nom du produit. Il aide au classement, sans être obligatoire.
const isRate = (term) => /^\d+(_\d+)?%$|^\d+_\d+$/.test(term);
function requiredTerms(terms) {
  const words = terms.filter((term) => !isRate(term));
  return words.length ? words : terms;
}

// Tous les mots cherchés doivent être présents, sauf un taux ; -1 = hors sujet.
function scoreFood(name, terms, extra = '') {
  const nameWords = tokenize(name);
  const extraWords = tokenize(extra);
  if (!nameWords.length) return -1;
  if (!terms.length) return 0;

  const required = requiredTerms(terms);
  let score = 0;
  for (const term of terms) {
    const position = nameWords.indexOf(term);
    if (position === 0) score += 50;
    else if (position > 0) score += 30;
    else if (nameWords.some((word) => word.startsWith(term))) score += 15;
    else if (extraWords.includes(term)) score += 12;
    else if (extraWords.some((word) => word.startsWith(term))) score += 6;
    else if (required.includes(term)) return -1;
  }
  if (nameWords.join(' ') === terms.join(' ')) score += 100;
  return score - Math.min(nameWords.length, 10);
}

function num(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function round(value, digits = 2) {
  return value === null ? null : Number(value.toFixed(digits));
}

function isLiquid(quantity) {
  return /\d\s*(ml|cl|dl|l|litres?)\b/i.test(quantity || '');
}

// Open Food Facts exprime `energy_100g` en kJ : le lire comme des kcal multiplie les calories par 4.
function kcalFromNutriments(nutriments) {
  const n = nutriments || {};
  const kcal = num(n['energy-kcal_100g']);
  if (kcal !== null) return kcal;
  const kj = num(n['energy-kj_100g']) ?? num(n.energy_100g);
  return kj === null ? null : kj / KJ_PER_KCAL;
}

function httpsImage(url) {
  try {
    const parsed = new URL(url);
    parsed.protocol = 'https:';
    const host = parsed.hostname;
    const allowed = ['openfoodfacts.org', 'openfoodfacts.net'].some((d) => host === d || host.endsWith(`.${d}`));
    return allowed ? parsed.toString() : '';
  } catch (e) {
    return '';
  }
}

function toGenericFoodRow(row) {
  return {
    source: 'generic',
    ref: row.name,
    name: row.name,
    category: row.category || '',
    aliases: row.aliases || '',
    brands: '',
    quantity: '',
    image: '',
    liquid: Boolean(row.liquid) || /ml/i.test(row.quantity || ''),
    portions: Array.isArray(row.portions) ? row.portions : [],
    calories: num(row.calories_per_100g) ?? 0,
    proteins: num(row.protein_g_100g) ?? 0,
    carbs: num(row.carbs_g_100g) ?? 0,
    fats: num(row.fat_g_100g) ?? 0,
    fibers: num(row.fiber_g_100g),
    sugars: num(row.sugar_g_100g),
    salt: num(row.salt_g_100g),
    nutriscore: '',
    nova: null,
    ingredients: '',
    allergens: '',
    sourceLabel: row.source_name || 'USDA'
  };
}

// Les 14 allergènes réglementaires, tels qu'Open Food Facts les nomme
const ALLERGENS = {
  gluten: 'gluten', crustaceans: 'crustacés', eggs: 'œufs', fish: 'poisson', peanuts: 'arachides',
  soybeans: 'soja', milk: 'lait', nuts: 'fruits à coque', celery: 'céleri', mustard: 'moutarde',
  'sesame-seeds': 'sésame', 'sulphur-dioxide-and-sulphites': 'sulfites', lupin: 'lupin', molluscs: 'mollusques'
};

// ["en:milk", "en:nuts"] ou "en:milk,en:nuts" → "lait, fruits à coque"
function allergenNames(value) {
  const tags = Array.isArray(value) ? value : String(value || '').split(',');
  const names = tags.map((tag) => {
    const id = String(tag).trim().replace(/^[a-z]{2}:/, '');
    return ALLERGENS[id.toLowerCase()] || id.replace(/-/g, ' ');
  });
  return [...new Set(names.filter(Boolean))].join(', ');
}

function toLocalFood(row) {
  return {
    source: 'local',
    ref: String(row.code || ''),
    name: (row.product_name || row.generic_name || '').trim(),
    brands: row.brands || '',
    quantity: row.quantity || '',
    image: httpsImage(row.image_url),
    liquid: isLiquid(row.quantity),
    portions: [],
    calories: num(row.energy_kcal_100g) ?? round((num(row.energy_kj_100g) ?? 0) / KJ_PER_KCAL),
    proteins: num(row.proteins_100g) ?? 0,
    carbs: num(row.carbohydrates_100g) ?? 0,
    fats: num(row.fat_100g) ?? 0,
    fibers: num(row.fiber_100g),
    sugars: num(row.sugars_100g),
    salt: num(row.salt_100g),
    nutriscore: /^[a-e]$/i.test(row.nutriscore_grade || '') ? row.nutriscore_grade.toLowerCase() : '',
    nova: row.nova_group || null,
    ingredients: row.ingredients_text || '',
    allergens: allergenNames(row.allergens),
    sourceLabel: 'Open Food Facts'
  };
}

// "Huile d\'olive" : des barres obliques traînent dans certaines fiches
const cleanText = (value) => String(value || '').replace(/\\+(?=['"])/g, '').trim();

// Des calories sans rapport avec les macros : la fiche contient une erreur de saisie.
// Sans protéines ni lipides, l'écart peut venir de l'alcool ou des édulcorants.
function isCoherent({ calories, proteins, carbs, fats, fibers }) {
  if (proteins + fats < 1) return true;
  const label = proteins * 4 + carbs * 4 + fats * 9 + (fibers || 0) * 2;
  return Math.abs(label - calories) <= Math.max(40, calories * 0.25);
}

// "Ferrero, Nutella" dans une fiche ; ["xx:ferrero", "xx:nutella"] dans la recherche
function brandNames(value) {
  if (!Array.isArray(value)) return cleanText(value);
  const names = value.map((tag) => cleanText(tag).replace(/^[a-z]{2}:/, '').trim()).filter(Boolean);
  return [...new Set(names.map((name) => name.charAt(0).toUpperCase() + name.slice(1)))].join(', ');
}

// Renvoie null si le produit n'a pas de nom ou pas de valeurs nutritionnelles exploitables.
function toOffFood(product) {
  const p = product || {};
  const name = cleanText(p.product_name_fr || p.product_name || p.generic_name);
  const n = p.nutriments || {};
  const calories = kcalFromNutriments(n);
  if (!name || !p.code || calories === null) return null;
  const portionGrams = num(p.serving_quantity);
  return {
    source: 'off',
    ref: String(p.code),
    name,
    brands: brandNames(p.brands),
    quantity: p.quantity || '',
    image: httpsImage(p.image_front_small_url || p.image_front_url),
    liquid: isLiquid(p.quantity),
    portions: portionGrams ? [{ label: 'Portion', grams: portionGrams }] : [],
    calories: round(calories),
    proteins: num(n.proteins_100g) ?? 0,
    carbs: num(n.carbohydrates_100g) ?? 0,
    fats: num(n.fat_100g) ?? 0,
    fibers: num(n.fiber_100g),
    sugars: num(n.sugars_100g),
    salt: num(n.salt_100g),
    nutriscore: /^[a-e]$/i.test(p.nutriscore_grade || '') ? p.nutriscore_grade.toLowerCase() : '',
    nova: p.nova_group || null,
    ingredients: cleanText(p.ingredients_text_fr),
    allergens: allergenNames(p.allergens_tags || p.allergens),
    sourceLabel: 'Open Food Facts'
  };
}

const SOURCE_PRIORITY = { generic: 2, local: 1, off: 0 };

// Le même produit en plusieurs tailles : même nom, une marque en commun, valeurs presque égales
function isSameProduct(a, b) {
  if (a.source !== 'off' || b.source !== 'off' || normalizeText(a.name) !== normalizeText(b.name)) return false;
  const brands = (food) => normalizeText(food.brands).split(',').map((brand) => brand.trim()).filter(Boolean);
  const [first, second] = [brands(a), brands(b)];
  if (first.length && second.length && !first.some((brand) => second.includes(brand))) return false;
  return Math.abs(a.calories - b.calories) <= Math.max(5, a.calories * 0.03)
    && ['proteins', 'carbs', 'fats'].every((macro) => Math.abs(a[macro] - b[macro]) <= 2);
}

// Fusionne des aliments déjà normalisés : pertinence d'abord, puis aliments bruts,
// produits importés, produits en ligne. Un même code-barres n'apparaît qu'une fois.
function mergeNutritionResults({ query, genericFoods = [], localFoods = [], remoteFoods = [], limit = 20 }) {
  const terms = buildSearchTerms(query);
  const seen = new Set();
  const merged = [];

  for (const food of [...genericFoods, ...localFoods, ...remoteFoods]) {
    if (!food || !food.name) continue;
    const key = food.source === 'generic' ? `generic:${food.ref}` : `code:${String(food.ref).replace(/^0+/, '')}`;
    if (food.ref && seen.has(key)) continue;
    const relevance = scoreFood(food.name, terms, `${food.aliases || ''} ${food.category || ''} ${food.brands || ''}`);
    if (relevance < 0) continue;
    seen.add(key);
    merged.push({ food, relevance });
  }

  return merged
    .sort((a, b) => (b.relevance - a.relevance)
      || (SOURCE_PRIORITY[b.food.source] - SOURCE_PRIORITY[a.food.source]))
    .map(({ food }) => food)
    .reduce((kept, food) => (kept.some((other) => isSameProduct(other, food)) ? kept : [...kept, food]), [])
    .slice(0, limit);
}

let referenceFoods = null;
function loadReferenceFoods() {
  if (!referenceFoods) {
    const filePath = path.join(__dirname, '..', 'data', 'generic_foods_seed.json');
    referenceFoods = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  return referenceFoods;
}

module.exports = {
  mergeNutritionResults,
  loadReferenceFoods,
  normalizeText,
  buildSearchTerms,
  requiredTerms,
  isCoherent,
  scoreFood,
  kcalFromNutriments,
  httpsImage,
  toGenericFoodRow,
  toLocalFood,
  toOffFood
};
