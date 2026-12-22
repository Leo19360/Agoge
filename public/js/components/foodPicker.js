/* ============================================
   AGOGE - Recherche et choix d'un aliment
   Le même parcours sert au journal et aux ingrédients de recette :
   récents → recherche → code-barres → saisie libre → quantité.
   Un aliment a toujours la même forme (voir server/foodSearch.js),
   avec ses valeurs pour 100 g ou 100 ml.
   ============================================ */
const FoodPicker = (() => {
  const { html, icon, num, parse, on } = UI;

  let options = {};     // { title, action, meal, recipes, meals, onPick, onRecipe, onMeal }
  let foods = [];       // aliments actuellement listés
  let recipes = [];
  let meals = [];       // repas favoris
  let selected = null;
  let dialog = null;
  let requestId = 0;
  let typingTimer = null;

  const MEALS = [
    ['petit_dejeuner', 'Petit-déjeuner'],
    ['dejeuner', 'Déjeuner'],
    ['collation', 'Collation'],
    ['diner', 'Dîner']
  ];

  function currentMeal() {
    const hour = new Date().getHours();
    if (hour < 11) return 'petit_dejeuner';
    if (hour < 15) return 'dejeuner';
    if (hour < 18) return 'collation';
    return 'diner';
  }

  function scale(food, grams) {
    const ratio = grams / 100;
    return {
      calories: food.calories * ratio,
      proteins: food.proteins * ratio,
      carbs: food.carbs * ratio,
      fats: food.fats * ratio
    };
  }

  // ---------- LISTES ----------
  const nutriscore = (food) => (food.nutriscore
    ? html`<span class="nutri nutri-${food.nutriscore}" title="Nutri-Score ${food.nutriscore.toUpperCase()}">${food.nutriscore.toUpperCase()}</span>` : '');

  const thumb = (image, name = 'bowlFood') => html`
    <span class="thumb">${icon(name)}${image ? html`<img src="${image}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;

  const foodRow = (food, index) => html`
    <li><button type="button" class="row" data-act="food:choose" data-index="${index}">
      ${thumb(food.image)}
      <span class="row-main">
        <span class="row-title">${food.name} ${nutriscore(food)}</span>
        <span class="row-sub">${food.brands ? `${food.brands} · ` : ''}P ${num(food.proteins, 1)}, G ${num(food.carbs, 1)}, L ${num(food.fats, 1)}</span>
      </span>
      <span class="row-value"><b>${num(food.calories)}</b><small>kcal / 100 ${food.liquid ? 'ml' : 'g'}</small></span>
    </button></li>`;

  const recipeRow = (recipe) => html`
    <li><button type="button" class="row" data-act="food:recipe" data-id="${recipe.id}">
      ${thumb('', 'clipboard')}
      <span class="row-main">
        <span class="row-title">${recipe.name}</span>
        <span class="row-sub">Recette · ${num(recipe.serving_size_g)} g</span>
      </span>
      <span class="row-value"><b>${num(recipe.calories)}</b><small>kcal</small></span>
    </button></li>`;

  const mealRow = (meal, action) => html`
    <li><button type="button" class="row" data-act="${action}" data-id="${meal.id}">
      ${thumb('', 'star')}
      <span class="row-main">
        <span class="row-title">${meal.name}</span>
        <span class="row-sub">${meal.items.map((item) => item.food_name).join(', ')}</span>
      </span>
      <span class="row-value"><b>${num(meal.calories)}</b><small>kcal</small></span>
    </button></li>`;

  const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const matching = (list, query) => list.filter((item) => plain(item.name).includes(plain(query.trim())));

  const mealsHtml = (list) => (list.length
    ? html`<h3>Repas favoris</h3><ul class="rows">${list.map((meal) => mealRow(meal, 'food:meal'))}</ul>` : '');
  const recipesHtml = (list) => (list.length
    ? html`<h3>Recettes</h3><ul class="rows">${list.map(recipeRow)}</ul>` : '');

  function show(content) {
    const box = dialog && dialog.querySelector('.picker-results');
    if (box) UI.setHtml(box, content);
  }

  async function showHome() {
    const id = ++requestId;
    const recent = await API.nutrition.recent().catch(() => []);
    if (id !== requestId) return;
    // Une recette du journal se rajoute depuis la liste des recettes
    foods = recent.filter((food) => food.source !== 'recipe');
    show(html`
      ${mealsHtml(meals)}
      ${foods.length ? html`<h3>Récents</h3><ul class="rows">${foods.map(foodRow)}</ul>` : ''}
      ${recipesHtml(recipes)}
      ${foods.length || recipes.length || meals.length ? '' : html`<p class="muted">Cherche un aliment, par exemple « riz » ou « poulet ».</p>`}`);
  }

  async function search(query, full) {
    const id = ++requestId;
    if (full) show(html`<p class="loading" role="status">Recherche de « ${query} »…</p>`);
    let result;
    try {
      result = await (full ? API.nutrition.search(query) : API.nutrition.quickSearch(query));
    } catch (e) {
      if (id === requestId) show(html`<p class="muted">${e.message}</p>`);
      return;
    }
    if (id !== requestId) return;
    foods = result.foods;
    const foundRecipes = matching(recipes, query);
    const foundMeals = matching(meals, query);
    const nothing = !foods.length && !foundRecipes.length && !foundMeals.length;
    show(html`
      ${result.remote === 'unavailable' ? html`<p class="note">${icon('warning')} Open Food Facts ne répond pas. Voici les aliments d'Agoge.</p>` : ''}
      ${foods.length ? html`<ul class="rows">${foods.map(foodRow)}</ul>` : ''}
      ${mealsHtml(foundMeals)}
      ${recipesHtml(foundRecipes)}
      ${nothing ? html`<p class="muted">${full ? `Aucun aliment trouvé pour « ${query} ».` : 'Rien dans les aliments de base.'}</p>` : ''}
      ${full && result.remote !== 'unavailable' ? '' : html`<button type="button" class="btn btn-block" data-act="food:search-all">${icon('magnify')} ${full ? 'Réessayer' : 'Chercher aussi les produits du commerce'}</button>`}
      ${full ? html`<button type="button" class="btn btn-block" data-act="food:manual">Saisir les valeurs à la main</button>` : ''}`);
  }

  // ---------- QUANTITÉ ----------
  function choose(food) {
    selected = food;
    const unit = food.liquid ? 'ml' : 'g';
    const first = (food.portions && food.portions[0] && food.portions[0].grams) || 100;
    const extra = (label, value) => (value === null || value === undefined ? '' : html`<div><dt>${label}</dt><dd>${num(value, 2)} g</dd></div>`);
    const sheet = UI.modal(food.name, html`
      <div class="food-head">
        ${thumb(food.image)}
        <p class="muted">${[food.brands, food.quantity, food.sourceLabel && `Source : ${food.sourceLabel}`].filter(Boolean).join(' · ')} ${nutriscore(food)}</p>
      </div>
      <form class="stack" data-submit="food:confirm">
        <label class="field">Quantité en ${unit}
          <input type="number" name="grams" class="input-big" min="1" max="10000" step="any" inputmode="decimal" required value="${first}" data-input="food:preview">
        </label>
        <div class="chips">
          ${[...(food.portions || []), { label: `100 ${unit}`, grams: 100 }].map((p) => html`
            <button type="button" class="chip" data-act="food:portion" data-grams="${p.grams}">${p.label}${p.label.startsWith('100') ? '' : ` · ${num(p.grams)} ${unit}`}</button>`)}
        </div>
        <div class="nutrition-preview" aria-live="polite"></div>
        ${options.meal !== undefined ? html`
          <label class="field">Repas
            <select name="meal">${MEALS.map(([id, label]) => html`<option value="${id}" ${id === options.meal ? html`selected` : ''}>${label}</option>`)}</select>
          </label>` : ''}
        <button type="submit" class="btn btn-primary btn-block">${options.action}</button>
      </form>
      ${[food.fibers, food.sugars, food.salt].some((v) => v !== null && v !== undefined) ? html`
        <dl class="facts"><div>Pour 100 ${unit} :</div>${extra('Fibres', food.fibers)}${extra('Sucres', food.sugars)}${extra('Sel', food.salt)}</dl>` : ''}
      ${food.ingredients ? html`<details><summary>Ingrédients</summary><p class="muted">${food.ingredients}</p></details>` : ''}
      ${food.allergens ? html`<p class="note">${icon('warning')} Allergènes : ${food.allergens}</p>` : ''}`);
    preview(sheet);
    sheet.querySelector('[name="grams"]').select();
  }

  const previewHtml = (values) => html`
    <div><b>${num(values.calories)}</b><span>kcal</span></div>
    <div><b>${num(values.proteins, 1)}</b><span>protéines</span></div>
    <div><b>${num(values.carbs, 1)}</b><span>glucides</span></div>
    <div><b>${num(values.fats, 1)}</b><span>lipides</span></div>`;

  function preview(sheet) {
    const grams = parse(sheet.querySelector('[name="grams"]').value) || 0;
    UI.setHtml(sheet.querySelector('.nutrition-preview'), previewHtml(scale(selected, grams)));
  }

  function manual(name = '') {
    UI.modal('Saisie libre', html`
      <form class="stack" data-submit="food:manual-save">
        <label class="field">Nom<input type="text" name="name" required maxlength="255" value="${name}"></label>
        <p class="muted">Valeurs pour 100 g, comme sur l'étiquette.</p>
        <div class="field-row">
          <label class="field">Calories (kcal)<input type="number" name="calories" required min="0" max="900" step="any" inputmode="decimal"></label>
          <label class="field">Protéines (g)<input type="number" name="proteins" min="0" max="100" step="any" inputmode="decimal"></label>
        </div>
        <div class="field-row">
          <label class="field">Glucides (g)<input type="number" name="carbs" min="0" max="100" step="any" inputmode="decimal"></label>
          <label class="field">Lipides (g)<input type="number" name="fats" min="0" max="100" step="any" inputmode="decimal"></label>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Continuer</button>
      </form>`);
  }

  // ---------- CODE-BARRES ----------
  const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
  let detectorReady = null;

  // Le lecteur du navigateur s'il existe (Android, Mac), sinon celui d'Agoge (iPhone, Windows, Firefox)
  async function createDetector() {
    if ('BarcodeDetector' in window) {
      const supported = await window.BarcodeDetector.getSupportedFormats().catch(() => []);
      if (supported.includes('ean_13')) return new window.BarcodeDetector({ formats: FORMATS.filter((f) => supported.includes(f)) });
    }
    await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/scanner/barcode-detector.js';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('Lecteur de codes-barres indisponible')); };
      document.head.append(script);
    });
    const { BarcodeDetector, prepareZXingModule } = window.BarcodeDetectionAPI;
    prepareZXingModule({ overrides: { locateFile: (file, prefix) => (file.endsWith('.wasm') ? `/vendor/scanner/${file}` : prefix + file) } });
    return new BarcodeDetector({ formats: FORMATS });
  }

  function getDetector() {
    detectorReady = detectorReady || createDetector().catch((e) => { detectorReady = null; throw e; });
    return detectorReady;
  }

  function cameraProblem(error) {
    if (!window.isSecureContext) return "La caméra ne marche que si l'adresse du site commence par https.";
    if (error && error.name === 'NotAllowedError') return 'Autorise la caméra dans les réglages du navigateur pour scanner.';
    if (error && error.name === 'NotFoundError') return 'Aucune caméra trouvée sur cet appareil.';
    return 'La caméra ne répond pas.';
  }

  async function scan() {
    let stream = null;
    let active = true;
    const sheet = UI.modal('Code-barres', html`
      <div class="scanner" hidden><video playsinline muted></video><span></span></div>
      <p class="note" hidden></p>
      <form class="stack" data-submit="food:barcode">
        <label class="field">Chiffres sous le code-barres
          <input type="text" name="code" inputmode="numeric" pattern="[0-9 ]{6,20}" required placeholder="3017620422003">
        </label>
        <button type="submit" class="btn btn-primary btn-block">Chercher ce produit</button>
      </form>`, {
      onClose: () => {
        active = false;
        if (stream) stream.getTracks().forEach((track) => track.stop());
      }
    });
    const box = sheet.querySelector('.scanner');
    const video = box.querySelector('video');
    let detector;
    try {
      if (!navigator.mediaDevices) throw new Error('Caméra indisponible');
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      if (!active) return stream.getTracks().forEach((track) => track.stop());
      box.hidden = false;
      video.srcObject = stream;
      await video.play();
      detector = await getDetector();
    } catch (e) {
      if (!active) return;
      if (stream) stream.getTracks().forEach((track) => track.stop());
      console.warn('Scan impossible :', e.message);
      box.hidden = true;
      const note = sheet.querySelector('.note');
      UI.setHtml(note, html`${icon('camera')} <span>${cameraProblem(e)} Tu peux taper le numéro.</span>`);
      note.hidden = false;
      return;
    }
    while (active) {
      const codes = await detector.detect(video).catch(() => []);
      if (active && codes.length) {
        await loadBarcode(codes[0].rawValue, sheet);
        // Produit inconnu : on laisse le temps de viser un autre code
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  async function loadBarcode(code, sheet) {
    try {
      const food = await API.nutrition.barcode(String(code).replace(/\s/g, ''));
      sheet.close();
      choose(food);
    } catch (e) {
      UI.toast(e.message, 'error');
    }
  }

  // ---------- OUVERTURE ----------
  function open(config) {
    options = { action: 'Ajouter', recipes: [], meals: [], ...config };
    ({ recipes, meals } = options);
    foods = [];
    dialog = UI.modal(options.title, html`
      <form class="search" data-submit="food:search" role="search">
        <input type="search" name="q" placeholder="Riz, poulet, skyr…" aria-label="Chercher un aliment" autocomplete="off" enterkeyhint="search" data-input="food:type">
        <button type="submit" class="btn btn-primary" aria-label="Chercher">${icon('magnify')}</button>
        <button type="button" class="btn" data-act="food:scan" aria-label="Code-barres">${icon('camera')}</button>
      </form>
      <div class="picker-results"><p class="loading" role="status">Chargement…</p></div>`, { onClose: () => { requestId++; dialog = null; } });
    dialog.querySelector('input').focus();
    showHome();
  }

  const query = () => (dialog ? dialog.querySelector('[name="q"]').value.trim() : '');

  on({
    'food:type': () => {
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => (query().length < 2 ? showHome() : search(query(), false)), 180);
    },
    'food:search': () => { clearTimeout(typingTimer); if (query()) return search(query(), true); },
    'food:search-all': () => search(query(), true),
    'food:choose': ({ index }) => choose(foods[Number(index)]),
    'food:recipe': ({ id }) => options.onRecipe(recipes.find((r) => r.id === Number(id))),
    'food:meal': ({ id }) => options.onMeal(meals.find((m) => m.id === Number(id))),
    'food:portion': ({ grams }, el) => {
      const sheet = el.closest('dialog');
      sheet.querySelector('[name="grams"]').value = grams;
      preview(sheet);
    },
    'food:preview': (args, el) => preview(el.closest('dialog')),
    'food:confirm': (data) => options.onPick(selected, parse(data.grams), data.meal),
    'food:manual': () => manual(query()),
    'food:manual-save': (data, form) => {
      form.closest('dialog').close();
      choose({
        source: 'manual', ref: '', name: data.name.trim(), brands: '', quantity: '', image: '', liquid: false, portions: [],
        calories: parse(data.calories) || 0, proteins: parse(data.proteins) || 0, carbs: parse(data.carbs) || 0, fats: parse(data.fats) || 0
      });
    },
    'food:scan': () => scan(),
    'food:barcode': (data, form) => loadBarcode(data.code, form.closest('dialog'))
  });

  return { open, scale, previewHtml, thumb, mealRow, currentMeal, MEALS };
})();

window.FoodPicker = FoodPicker;
