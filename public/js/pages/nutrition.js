/* ============================================
   AGOGE - Page Alimentation
   ============================================ */
const NutritionPage = (() => {
  const { html, icon, num, parse, on, toast } = UI;

  let date = UI.today();
  let state = null;          // données affichées
  let editing = null;        // entrée du journal en cours de modification
  let draft = null;          // recette en cours de création

  const saved = (result, message) => toast(result && result.queued ? 'Enregistré, sera synchronisé au retour du réseau' : message);

  async function load() {
    const [journal, recipes, meals, stats, water] = await Promise.all([
      API.nutrition.entries(date),
      API.nutrition.recipes().catch(() => []),
      API.meals.list().catch(() => []),
      API.nutrition.stats(UI.today()).catch(() => null),
      API.nutrition.water(date).catch(() => null)
    ]);
    state = { ...journal, recipes, meals, stats, water };
    return state;
  }

  const render = () => UI.view('alimentation', load, draw);

  // ---------- PAGE ----------
  const entryRow = (entry) => html`
    <li><button type="button" class="row" data-act="entry:edit" data-id="${entry.id}">
      ${FoodPicker.thumb(entry.image_url, entry.source === 'recipe' ? 'clipboard' : 'bowlFood')}
      <span class="row-main">
        <span class="row-title">${entry.food_name}</span>
        <span class="row-sub">${num(entry.quantity)} ${entry.unit} · P ${num(entry.proteins)}, G ${num(entry.carbs)}, L ${num(entry.fats)}</span>
      </span>
      <span class="row-value"><b>${num(entry.calories)}</b><small>kcal</small></span>
    </button></li>`;

  function mealSection(id, label, entries) {
    const total = entries.reduce((sum, e) => sum + e.calories, 0);
    return html`
      <section class="meal">
        <div class="meal-head">
          <h3>${label}</h3>
          ${entries.length ? html`<span>${num(total)} kcal</span>
            <button type="button" class="icon-btn icon-quiet" data-act="meal:keep" data-meal="${id}" data-label="${label}" aria-label="Garder ce repas en favori : ${label}">${icon('star')}</button>` : ''}
          <button type="button" class="icon-btn" data-act="journal:add" data-meal="${id}" aria-label="Ajouter : ${label}">${icon('plus')}</button>
        </div>
        ${entries.length ? html`<ul class="rows">${entries.map(entryRow)}</ul>` : ''}
      </section>`;
  }

  // Les objectifs calculés dépendent du poids : au-delà de 2 kg d'écart, ils ne sont plus justes
  function weightChangeHtml(goal, weight) {
    const change = goal.weight_kg && weight ? weight - goal.weight_kg : 0;
    if (Math.abs(change) < 2) return '';
    return html`
      <p class="note">${icon('weightScale')} <span>Ton poids a ${change > 0 ? 'augmenté' : 'baissé'} de ${num(Math.abs(change), 1)} kg depuis ton dernier calcul.
        <button type="button" class="link" data-act="goals:calculate">Recalculer mes objectifs</button></span></p>`;
  }

  // Objectifs du coach : d'où ils viennent, et le jour d'entraînement ou de repos qu'ils supposent
  const DAY_SOURCES = { choice: 'ton choix', session: 'séance terminée ce jour-là', reminder: 'jours de tes rappels', default: 'par défaut' };
  function coachGoalHtml(goal, day) {
    if (!goal || goal.source !== 'coach') return '';
    const chip = (type, label) => html`<button type="button" class="chip" data-act="coach:day" data-date="${day}" data-type="${type}" aria-pressed="${goal.day_type === type ? 'true' : 'false'}">${label}</button>`;
    return html`
      <div class="coach-day">
        <p class="muted">Objectifs de ton coach, ${goal.coach_name}${goal.has_rest ? html`. Jour ${goal.day_type === 'rest' ? 'de repos' : "d'entraînement"} (${DAY_SOURCES[goal.day_source]})` : ''}</p>
        ${goal.has_rest ? html`<div class="chips">${chip('training', 'Entraînement')}${chip('rest', 'Repos')}</div>` : ''}
      </div>`;
  }

  function draw({ entries, totals, goal, recipes, meals, stats, water, current_weight }) {
    const others = entries.filter((e) => !FoodPicker.MEALS.some(([id]) => id === e.meal_type));
    return html`
      <header class="page-head">
        <h1>Alimentation</h1>
        <div class="day-nav">
          <button type="button" class="icon-btn" data-act="journal:day" data-step="-1" aria-label="Jour précédent">${icon('arrowLeft')}</button>
          <label><span>${UI.relativeDay(date)}</span><input type="date" value="${date}" max="${UI.addDays(UI.today(), 365)}" data-change="journal:date" aria-label="Choisir une date"></label>
          <button type="button" class="icon-btn" data-act="journal:day" data-step="1" aria-label="Jour suivant">${icon('arrowRight')}</button>
        </div>
      </header>

      <button type="button" class="searchbar" data-act="journal:add">${icon('magnify')} Chercher un aliment à ajouter</button>

      <div class="columns">
        <div class="col-main">
          <section class="panel">
            <div class="panel-head">
              <h2>Journal</h2>
              <button type="button" class="link" data-act="journal:copy">Copier un autre jour</button>
            </div>
            ${FoodPicker.MEALS.map(([id, label]) => mealSection(id, label, entries.filter((e) => e.meal_type === id)))}
            ${others.length ? mealSection('', 'Sans repas précisé', others) : ''}
          </section>

          ${meals.length ? html`
            <section class="panel">
              <div class="panel-head"><h2>Repas favoris</h2></div>
              <ul class="rows">${meals.map((meal) => FoodPicker.mealRow(meal, 'meal:open'))}</ul>
            </section>` : ''}

          <section class="panel">
            <div class="panel-head">
              <h2>Recettes</h2>
              <button type="button" class="btn btn-small" data-act="recipe:new">${icon('plus')} Créer</button>
            </div>
            <ul class="rows">
              ${recipes.map((recipe) => html`
                <li><button type="button" class="row" data-act="recipe:open" data-id="${recipe.id}">
                  <span class="row-main">
                    <span class="row-title">${recipe.name} ${recipe.own ? html`<span class="badge">Perso</span>` : ''}</span>
                    <span class="row-sub">${num(recipe.serving_size_g)} g · P ${num(recipe.proteins)}, G ${num(recipe.carbs)}, L ${num(recipe.fats)}</span>
                  </span>
                  <span class="row-value"><b>${num(recipe.calories)}</b><small>kcal</small></span>
                </button></li>`)}
            </ul>
          </section>
        </div>

        <div class="col-side">
          <section class="panel panel-first">
            <div class="panel-head">
              <h2>Bilan du jour</h2>
              <button type="button" class="link" data-act="goals:edit">Objectifs</button>
            </div>
            ${UI.daySummary(totals, goal)}
            ${coachGoalHtml(goal, date)}
            ${goal && goal.calories > 0 ? weightChangeHtml(goal, current_weight) : html`<button type="button" class="btn btn-primary btn-block" data-act="goals:calculate">Calculer mes objectifs</button>`}
          </section>
          ${water ? UI.waterPanel(water, date) : ''}
          ${stats ? html`
            <section class="panel">
              <div class="panel-head">
                <h2>7 derniers jours</h2>
                ${stats.averages.tracked_days ? html`<span class="muted">Moyenne ${num(stats.averages.calories)} kcal</span>` : ''}
              </div>
              ${stats.averages.tracked_days
                ? html`<div class="chart-box" data-mount="chart:calories"></div>`
                : html`<p class="muted">Tes calories de la semaine s'affichent ici dès ton premier aliment.</p>`}
              ${stats.averages.tracked_days && goal && goal.calories > 0 ? html`<p class="hint chart-legend"><i></i> Objectif${goal.has_rest ? ' de chaque jour' : ` : ${num(goal.calories)} kcal`}</p>` : ''}
            </section>` : ''}
        </div>
      </div>`;
  }

  // ---------- JOURNAL ----------
  function addFood(meal) {
    FoodPicker.open({
      title: 'Ajouter un aliment',
      action: 'Ajouter au journal',
      meal: meal || FoodPicker.currentMeal(),
      recipes: state ? state.recipes : [],
      meals: state ? state.meals : [],
      onRecipe: (recipe) => openRecipe(recipe, meal),
      onMeal: (saved) => openMeal(saved, meal),
      onPick: async (food, grams, chosenMeal) => {
        const result = await API.nutrition.addEntry({
          date,
          food_name: food.name,
          quantity: grams,
          unit: food.liquid ? 'ml' : 'g',
          meal_type: chosenMeal,
          source: food.source,
          source_ref: food.ref || null,
          image: food.image || null,
          ...FoodPicker.scale(food, grams)
        });
        UI.closeAllModals();
        saved(result, `${food.name} ajouté`);
        return App.refresh();
      }
    });
  }

  function editEntry(entry) {
    editing = entry;
    const dialog = UI.modal(entry.food_name, html`
      <form class="stack" data-submit="entry:save">
        <label class="field">Quantité en ${entry.unit}
          <input type="number" name="quantity" class="input-big" min="1" max="10000" step="any" inputmode="decimal" required value="${entry.quantity}" data-input="entry:preview">
        </label>
        <div class="nutrition-preview" aria-live="polite">${FoodPicker.previewHtml(entry)}</div>
        <label class="field">Repas
          <select name="meal_type">
            ${entry.meal_type ? '' : html`<option value="">Sans repas précisé</option>`}
            ${FoodPicker.MEALS.map(([id, label]) => html`<option value="${id}" ${id === entry.meal_type ? html`selected` : ''}>${label}</option>`)}
          </select>
        </label>
        <div class="sheet-actions">
          <button type="button" class="btn btn-danger" data-act="entry:remove">Retirer</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </form>`);
    return dialog;
  }

  // ---------- COPIE ET REPAS FAVORIS ----------
  const itemsHtml = (items) => html`
    <ul class="ingredients">
      ${items.map((i) => html`<li><span>${i.food_name}</span><span>${num(i.quantity)} ${i.unit}</span><span>${num(i.calories)} kcal</span></li>`)}
    </ul>`;

  const mealSelect = (current, first = '') => html`
    <label class="field">Repas
      <select name="meal">${first}${FoodPicker.MEALS.map(([id, label]) => html`<option value="${id}" ${id === current ? html`selected` : ''}>${label}</option>`)}</select>
    </label>`;

  function openMeal(meal, chosen) {
    UI.modal(meal.name, html`
      ${itemsHtml(meal.items)}
      <form class="stack" data-submit="meal:add">
        <input type="hidden" name="id" value="${meal.id}">
        <div class="nutrition-preview">${FoodPicker.previewHtml(meal)}</div>
        ${mealSelect(chosen || FoodPicker.currentMeal())}
        <div class="sheet-actions">
          <button type="button" class="btn btn-danger" data-act="meal:remove" data-id="${meal.id}">Supprimer</button>
          <button type="submit" class="btn btn-primary">Ajouter au journal</button>
        </div>
      </form>`);
  }

  function keepMeal(meal, label) {
    UI.modal('Garder ce repas', html`
      <form class="stack" data-submit="meal:save">
        <input type="hidden" name="meal_type" value="${meal}">
        <label class="field">Nom du repas<input type="text" name="name" required maxlength="255" value="${label}"></label>
        <p class="muted">Tu pourras l'ajouter en un geste depuis la recherche d'aliments.</p>
        <button type="submit" class="btn btn-primary btn-block">Garder en favori</button>
      </form>`);
  }

  function copyDay() {
    const dialog = UI.modal('Copier un autre jour', html`
      <form class="stack" data-submit="journal:save-copy">
        <div class="field-row">
          <label class="field">Jour à copier<input type="date" name="from" required value="${UI.addDays(date, -1)}"></label>
          ${mealSelect('', html`<option value="">Toute la journée</option>`)}
        </div>
        <div class="copy-preview" aria-live="polite"></div>
        <button type="submit" class="btn btn-primary btn-block">Ajouter au journal</button>
      </form>`);
    const form = dialog.querySelector('form');
    const preview = async () => {
      const [from, meal] = [form.from.value, form.meal.value];
      const day = from ? await API.nutrition.entries(from).catch(() => null) : null;
      if (from !== form.from.value || meal !== form.meal.value) return;
      const entries = day ? day.entries.filter((e) => !meal || e.meal_type === meal).reverse() : [];
      form.querySelector('[type="submit"]').disabled = !entries.length || from === date;
      UI.setHtml(form.querySelector('.copy-preview'), entries.length ? itemsHtml(entries) : html`<p class="muted">Rien dans le journal ce jour-là.</p>`);
    };
    form.addEventListener('change', preview);
    preview();
  }

  // ---------- RECETTES ----------
  function openRecipe(recipe, meal) {
    UI.modal(recipe.name, html`
      ${recipe.description ? html`<p class="muted">${recipe.description}</p>` : ''}
      <ul class="ingredients">
        ${recipe.ingredients.map((i) => html`<li><span>${i.name}</span><span>${num(i.grams)} g</span><span>${num((i.calories_per_100g * i.grams) / 100)} kcal</span></li>`)}
      </ul>
      <form class="stack" data-submit="recipe:add">
        <input type="hidden" name="id" value="${recipe.id}">
        <label class="field">Quantité mangée en g
          <input type="number" name="grams" class="input-big" min="1" max="10000" step="any" inputmode="decimal" required value="${recipe.serving_size_g}" data-input="recipe:preview" data-id="${recipe.id}">
        </label>
        <div class="nutrition-preview" aria-live="polite">${FoodPicker.previewHtml(recipe)}</div>
        <label class="field">Repas
          <select name="meal">${FoodPicker.MEALS.map(([id, label]) => html`<option value="${id}" ${id === (meal || FoodPicker.currentMeal()) ? html`selected` : ''}>${label}</option>`)}</select>
        </label>
        <div class="sheet-actions">
          ${recipe.own ? html`<button type="button" class="btn btn-danger" data-act="recipe:remove" data-id="${recipe.id}">Supprimer</button>` : ''}
          <button type="submit" class="btn btn-primary">Ajouter au journal</button>
        </div>
      </form>`);
  }

  function draftTotals() {
    const totals = { calories: 0, proteins: 0, carbs: 0, fats: 0 };
    for (const { food, grams } of draft.items) {
      const values = FoodPicker.scale(food, grams);
      for (const key of Object.keys(totals)) totals[key] += values[key];
    }
    return totals;
  }

  const draftHtml = () => html`
    ${draft.items.length ? html`
      <ul class="ingredients">
        ${draft.items.map(({ food, grams }, i) => html`
          <li><span>${food.name}</span><span>${num(grams)} ${food.liquid ? 'ml' : 'g'}</span>
            <span>${num((food.calories * grams) / 100)} kcal</span>
            <button type="button" class="icon-btn" data-act="recipe:drop" data-index="${i}" aria-label="Retirer ${food.name}">${icon('close')}</button></li>`)}
      </ul>
      <div class="nutrition-preview">${FoodPicker.previewHtml(draftTotals())}</div>`
    : html`<p class="muted">Ajoute les ingrédients un par un, les valeurs se calculent toutes seules.</p>`}`;

  function newRecipe() {
    draft = { items: [] };
    draft.dialog = UI.modal('Créer une recette', html`
      <form class="stack" data-submit="recipe:save">
        <label class="field">Nom<input type="text" name="name" required maxlength="255" placeholder="Bowl poulet riz"></label>
        <div class="draft">${draftHtml()}</div>
        <button type="button" class="btn btn-block" data-act="recipe:ingredient">${icon('plus')} Ajouter un ingrédient</button>
        <button type="submit" class="btn btn-primary btn-block">Enregistrer la recette</button>
      </form>`);
  }

  const redrawDraft = () => UI.setHtml(draft.dialog.querySelector('.draft'), draftHtml());

  // ---------- OBJECTIFS ----------
  async function saveGoals(goals) {
    await API.nutrition.setGoals(goals);
    UI.closeAllModals();
    toast('Objectifs enregistrés');
    return App.refresh();
  }

  async function editGoals() {
    const goal = (state && state.goal) || {};
    if (goal.source === 'coach') {
      return UI.modal('Objectifs de ton coach', html`
        <div class="stack">
          <div class="nutrition-preview">${FoodPicker.previewHtml(goal)}</div>
          <p class="muted">${goal.coach_name} fixe ces objectifs, tu choisis tes plats. Tes objectifs d'avant sont gardés et reviendront si tu arrêtes.</p>
          <button type="button" class="btn btn-block" data-act="coach:own-goals">Revenir à mes objectifs</button>
        </div>`);
    }
    const field = (label, name, value) => html`
      <label class="field">${label}<input type="number" name="${name}" min="0" max="20000" step="any" inputmode="decimal" required value="${value > 0 ? Math.round(value) : ''}"></label>`;
    const dialog = UI.modal('Objectifs du jour', html`
      <button type="button" class="btn btn-block" data-calc>${icon('sliders')} Calculer mes besoins</button>
      <form class="stack" data-submit="goals:save">
        <input type="hidden" name="weight_kg" value="${goal.weight_kg}">
        ${field('Calories (kcal)', 'calories', goal.calories)}
        <div class="field-row field-row-3">
          ${field('Protéines (g)', 'proteins', goal.proteins)}
          ${field('Glucides (g)', 'carbs', goal.carbs)}
          ${field('Lipides (g)', 'fats', goal.fats)}
        </div>
        <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
      </form>`);
    dialog.querySelector('[data-calc]').addEventListener('click', () => {
      CalorieCalculator.open((result) => {
        for (const [key, value] of Object.entries(result)) dialog.querySelector(`[name="${key}"]`).value = value;
      });
    });
    // Un nombre retouché à la main ne vient plus du calcul
    dialog.querySelector('form').addEventListener('input', () => { dialog.querySelector('[name="weight_kg"]').value = ''; });
  }

  on({
    'journal:add': ({ meal }) => addFood(meal),
    'journal:day': ({ step }) => { date = UI.addDays(date, Number(step)); return render(); },
    'journal:date': (args, el) => { if (el.value) { date = el.value; return render(); } },

    'entry:edit': ({ id }) => editEntry(state.entries.find((e) => e.id === Number(id))),
    'entry:preview': (args, el) => {
      const ratio = (parse(el.value) || 0) / editing.quantity;
      const scaled = Object.fromEntries(['calories', 'proteins', 'carbs', 'fats'].map((key) => [key, editing[key] * ratio]));
      UI.setHtml(el.closest('dialog').querySelector('.nutrition-preview'), FoodPicker.previewHtml(scaled));
    },
    'entry:save': async (data) => {
      const result = await API.nutrition.updateEntry(editing.id, { quantity: parse(data.quantity), meal_type: data.meal_type || null });
      UI.closeAllModals();
      saved(result, 'Aliment modifié');
      return App.refresh();
    },
    'entry:remove': async () => {
      const result = await API.nutrition.removeEntry(editing.id);
      UI.closeAllModals();
      saved(result, `${editing.food_name} retiré`);
      return App.refresh();
    },

    'journal:copy': () => copyDay(),
    'journal:save-copy': async ({ from, meal }) => {
      const result = await API.meals.copy({ from, to: date, meal_type: meal || null });
      UI.closeAllModals();
      saved(result, `${result.count} aliment${result.count > 1 ? 's' : ''} copié${result.count > 1 ? 's' : ''}`);
      return App.refresh();
    },
    'meal:open': ({ id }) => openMeal(state.meals.find((m) => m.id === Number(id))),
    'meal:keep': ({ meal, label }) => keepMeal(meal, label),
    'meal:save': async ({ name, meal_type }) => {
      await API.meals.create({ name, date, meal_type: meal_type || null });
      UI.closeAllModals();
      toast(`${name} gardé en favori`);
      return App.refresh();
    },
    'meal:add': async ({ id, meal }) => {
      const result = await API.meals.add(id, { date, meal_type: meal });
      UI.closeAllModals();
      saved(result, 'Repas ajouté au journal');
      return App.refresh();
    },
    'meal:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer ce favori ?', 'Les repas déjà enregistrés dans ton journal ne changent pas.', 'Supprimer'))) return;
      await API.meals.remove(id);
      UI.closeAllModals();
      toast('Favori supprimé');
      return App.refresh();
    },

    'recipe:open': ({ id }) => openRecipe(state.recipes.find((r) => r.id === Number(id))),
    'recipe:preview': ({ id }, el) => {
      const recipe = state.recipes.find((r) => r.id === Number(id));
      const ratio = (parse(el.value) || 0) / recipe.serving_size_g;
      const scaled = Object.fromEntries(['calories', 'proteins', 'carbs', 'fats'].map((key) => [key, recipe[key] * ratio]));
      UI.setHtml(el.closest('dialog').querySelector('.nutrition-preview'), FoodPicker.previewHtml(scaled));
    },
    'recipe:add': async (data) => {
      const result = await API.nutrition.addRecipe(data.id, { date, meal_type: data.meal, grams: parse(data.grams) });
      UI.closeAllModals();
      saved(result, 'Recette ajoutée au journal');
      return App.refresh();
    },
    'recipe:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer la recette ?', 'Les repas déjà enregistrés dans ton journal ne changent pas.', 'Supprimer'))) return;
      await API.nutrition.removeRecipe(id);
      UI.closeAllModals();
      toast('Recette supprimée');
      return App.refresh();
    },
    'recipe:new': () => newRecipe(),
    'recipe:ingredient': () => FoodPicker.open({
      title: 'Ajouter un ingrédient',
      action: 'Ajouter à la recette',
      onPick: (food, grams) => {
        draft.items.push({ food, grams });
        while (UI.topModal() !== draft.dialog) UI.closeModal();
        redrawDraft();
      }
    }),
    'recipe:drop': ({ index }) => { draft.items.splice(Number(index), 1); redrawDraft(); },
    'recipe:save': async (data) => {
      if (!draft.items.length) return toast('Ajoute au moins un ingrédient', 'error');
      await API.nutrition.createRecipe({
        name: data.name,
        ingredients: draft.items.map(({ food, grams }) => ({
          name: food.name,
          grams,
          calories_per_100g: food.calories,
          protein_g_100g: food.proteins,
          carbs_g_100g: food.carbs,
          fat_g_100g: food.fats
        }))
      });
      UI.closeAllModals();
      toast('Recette enregistrée');
      return App.refresh();
    },

    'goals:edit': () => editGoals(),
    'goals:calculate': () => CalorieCalculator.open(async (goals) => {
      try {
        await saveGoals(goals);
      } catch (e) {
        toast(e.message, 'error');
      }
    }),
    'goals:save': ({ weight_kg, ...data }) => saveGoals({
      ...Object.fromEntries(Object.entries(data).map(([key, value]) => [key, parse(value) || 0])),
      weight_kg: parse(weight_kg)
    }),

    'water:add': async ({ ml, date: day }) => {
      saved(await API.nutrition.addWater({ amount_ml: Number(ml), date: day }), `${ml} ml ajoutés`);
      return App.refresh();
    },
    'water:undo': async ({ id }) => { await API.nutrition.removeWater(id); return App.refresh(); },
    'water:goal': ({ goal }) => {
      UI.modal("Objectif d'eau", html`
        <form class="stack" data-submit="water:save-goal">
          <label class="field">Litres par jour
            <input type="number" name="litres" class="input-big" min="0.5" max="10" step="any" inputmode="decimal" required value="${Number(goal) / 1000}">
          </label>
          <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
        </form>`);
    },
    'water:save-goal': async (data) => {
      await API.nutrition.setWaterGoal(Math.round(parse(data.litres) * 1000));
      UI.closeAllModals();
      return App.refresh();
    },

    'chart:calories': (el, { stats, goal }) => Charts.calories(el, stats.days, goal && goal.calories)
  });

  // Depuis l'accueil : ajoute au journal d'aujourd'hui
  async function addToday() {
    date = UI.today();
    state = { entries: [], recipes: await API.nutrition.recipes().catch(() => []) };
    addFood();
  }

  return { render, addToday };
})();

window.NutritionPage = NutritionPage;
