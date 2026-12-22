/* ============================================
   AGOGE - Accueil
   ============================================ */
const HomePage = (() => {
  const { html, icon, num } = UI;

  async function load() {
    const today = UI.today();
    const [profile, sessions, weights, journal, stats, water] = await Promise.all([
      API.profile(),
      API.sessions.list(),
      API.body.weight(),
      API.nutrition.entries(today),
      API.nutrition.stats(today).catch(() => null),
      API.nutrition.water(today).catch(() => null)
    ]);
    return { profile, sessions, weights, journal, stats, water };
  }

  // Un jour compte s'il contient une séance terminée, une pesée ou un repas
  function trackedDays({ sessions, weights, stats }) {
    const days = new Set(stats ? stats.tracked_dates : []);
    sessions.filter((s) => !Number(s.is_template)).forEach((s) => days.add(s.date));
    weights.forEach((w) => days.add(w.date));
    return days;
  }

  function streak(days) {
    let day = UI.today();
    if (!days.has(day)) day = UI.addDays(day, -1);
    let count = 0;
    while (days.has(day)) {
      count++;
      day = UI.addDays(day, -1);
    }
    return count;
  }

  // Le programme commencé, sinon celui dont la dernière séance est la plus ancienne
  function nextProgram(sessions) {
    const programs = sessions.filter((s) => Number(s.is_template));
    const started = programs.find((s) => s.done_exercises > 0);
    if (started) return started;
    const lastDone = (program) => sessions
      .filter((s) => !Number(s.is_template) && s.name === program.name)
      .reduce((max, s) => (s.date > max ? s.date : max), '');
    return programs.slice().sort((a, b) => lastDone(a).localeCompare(lastDone(b)))[0];
  }

  function hero(sessions) {
    const program = nextProgram(sessions);
    const last = sessions.filter((s) => !Number(s.is_template)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)[0];
    if (!program) {
      return html`
        <section class="hero">
          <p>Pour commencer</p>
          <h2>Crée ton premier programme</h2>
          <button type="button" class="btn btn-primary" data-act="program:new">Créer un programme</button>
        </section>`;
    }
    const started = program.done_exercises > 0;
    return html`
      <section class="hero">
        <p>${started ? 'Séance en cours' : 'Prochaine séance'}</p>
        <h2>${program.name}</h2>
        <p class="hero-meta">${started ? `${program.done_exercises} sur ${program.nb_exercises} exercices faits` : `${program.nb_exercises} exercices, ${program.nb_sets} séries`}</p>
        <a class="btn btn-primary" href="#/seances/${program.id}">${icon('play')} ${started ? 'Reprendre' : 'Démarrer'}</a>
        ${last ? html`<p class="hero-last">Dernière séance : ${last.name}, ${UI.relativeDay(last.date).toLowerCase()}</p>` : ''}
      </section>`;
  }

  function weightPanel(weights) {
    const last = weights[weights.length - 1];
    if (!last) {
      return html`
        <section class="panel">
          <div class="panel-head"><h2>Poids</h2></div>
          <p class="muted">Aucune pesée pour l'instant.</p>
          <a class="btn btn-block" href="#/physique">Ajouter mon poids</a>
        </section>`;
    }
    const since = UI.addDays(UI.today(), -30);
    const base = weights.find((w) => w.date >= since) || last;
    const diff = last.weight - base.weight;
    return html`
      <a class="panel panel-link" href="#/physique">
        <div class="panel-head"><h2>Poids</h2><span class="muted">${UI.relativeDay(last.date)}</span></div>
        <p class="big-value"><strong>${num(last.weight, 1)}</strong> kg</p>
        <p class="muted">${Math.abs(diff) < 0.05 ? 'Stable' : `${diff > 0 ? '+' : '−'}${num(Math.abs(diff), 1)} kg`} sur 30 jours</p>
      </a>`;
  }

  function streakPanel(data) {
    const days = trackedDays(data);
    const count = streak(days);
    const week = Array.from({ length: 7 }, (_, i) => UI.addDays(UI.today(), i - 6));
    return html`
      <section class="panel">
        <div class="panel-head"><h2>Régularité</h2></div>
        <p class="big-value"><strong>${count}</strong> jour${count > 1 ? 's' : ''} d'affilée</p>
        <ol class="week">
          ${week.map((day) => html`<li class="${days.has(day) ? 'is-done' : ''}">
            <i>${days.has(day) ? icon('check') : ''}</i><span>${UI.formatDate(day, { weekday: 'narrow' })}</span></li>`)}
        </ol>
      </section>`;
  }

  function draw(data) {
    const { profile, sessions, weights, journal, water } = data;
    const name = String(profile.first_name || profile.name || '').split(' ')[0];
    const { entries, totals, goal } = journal;
    return html`
      <header class="page-head">
        <div>
          <p class="muted">${UI.formatDate(UI.today(), { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>Salut ${name}</h1>
        </div>
      </header>
      ${hero(sessions)}
      <div class="columns">
        <div class="col-main">
          <section class="panel">
            <div class="panel-head">
              <h2>Alimentation</h2>
              <button type="button" class="btn btn-small" data-act="home:add-food">${icon('plus')} Ajouter</button>
            </div>
            ${UI.daySummary(totals, goal)}
            ${goal && goal.calories > 0 ? '' : html`<button type="button" class="btn btn-block" data-act="goals:calculate">Calculer mes objectifs</button>`}
            ${entries.length ? html`
              <ul class="rows">
                ${entries.slice(0, 4).map((e) => html`
                  <li class="row">
                    ${FoodPicker.thumb(e.image_url, e.source === 'recipe' ? 'clipboard' : 'bowlFood')}
                    <span class="row-main"><span class="row-title">${e.food_name}</span><span class="row-sub">${num(e.quantity)} ${e.unit}</span></span>
                    <span class="row-value"><b>${num(e.calories)}</b><small>kcal</small></span>
                  </li>`)}
              </ul>
              <a class="link" href="#/alimentation">Voir tout le journal</a>` : ''}
          </section>
        </div>
        <div class="col-side">
          ${water ? UI.waterPanel(water, UI.today()) : ''}
          ${weightPanel(weights)}
          ${streakPanel(data)}
        </div>
      </div>`;
  }

  UI.on({
    'home:add-food': () => NutritionPage.addToday()
  });

  return { render: () => UI.view('accueil', load, draw) };
})();

window.HomePage = HomePage;
