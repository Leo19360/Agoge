/* ============================================
   AGOGE - Séances : programmes, entraînement, historique
   ============================================ */
const SessionsPage = (() => {
  const { html, icon, num, parse, on, toast } = UI;

  const MUSCLE_GROUPS = [
    'Pectoraux', 'Dos', 'Épaules', 'Biceps', 'Triceps', 'Avant-bras',
    'Quadriceps', 'Ischio-jambiers', 'Fessiers', 'Mollets', 'Abdominaux'
  ];

  let session = null;   // programme ou séance affichée
  let progress = [];    // progression par exercice, depuis les séances terminées
  let library = null;   // exercices proposés à la création
  let editingId = null; // programme en cours de modification
  let onSave = null;    // enregistre le programme du formulaire
  let notes = '';       // texte à importer, gardé si la fenêtre est fermée par erreur
  let imported = [];    // programmes lus dans ce texte, pas encore créés

  const percent = (done, total) => (total ? Math.round((done / total) * 100) : 0);
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  const coachBadge = (s) => (s.coach_link_id ? html`<span class="badge">Coach</span>` : '');

  // ---------- LISTE ----------
  function drawList(all) {
    const programs = all.filter((s) => Number(s.is_template));
    const history = all.filter((s) => !Number(s.is_template)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    return html`
      <header class="page-head">
        <h1>Séances</h1>
        <div class="page-actions">
          ${history.length ? html`<a class="btn" href="#/progression">${icon('chart')} Progression</a>` : ''}
          <button type="button" class="btn" data-act="import:open">Importer</button>
          <button type="button" class="btn btn-primary" data-act="program:new">${icon('plus')} Programme</button>
        </div>
      </header>
      ${programs.length ? html`
        <ul class="programs">
          ${programs.map((p) => html`
            <li class="program">
              <a href="#/seances/${p.id}">
                <h2>${p.name}</h2>
                <p>${p.nb_exercises} exercices, ${p.nb_sets} séries ${coachBadge(p)}</p>
                ${p.done_exercises ? html`<div class="bar"><i style="width:${percent(p.done_exercises, p.nb_exercises)}%"></i></div>
                  <p class="accent">En cours, ${p.done_exercises} sur ${p.nb_exercises}</p>` : ''}
              </a>
              <div class="program-actions">
                <a class="btn ${p.done_exercises ? 'btn-primary' : ''}" href="#/seances/${p.id}">${icon('play')} ${p.done_exercises ? 'Reprendre' : 'Démarrer'}</a>
                ${p.coach_link_id ? '' : html`<button type="button" class="icon-btn" data-act="program:edit" data-id="${p.id}" aria-label="Modifier ${p.name}">${icon('edit')}</button>`}
                <button type="button" class="icon-btn" data-act="session:remove" data-id="${p.id}" aria-label="Supprimer ${p.name}">${icon('trash')}</button>
              </div>
            </li>`)}
        </ul>` : html`
        <div class="empty">
          <span class="mark" aria-hidden="true"></span>
          <h2>Aucun programme</h2>
          <p>Un programme se crée une fois et se réutilise à chaque séance.</p>
          <button type="button" class="btn btn-primary" data-act="program:new">Créer mon premier programme</button>
          <p>Tu as déjà tes séances dans tes notes ?</p>
          <button type="button" class="btn" data-act="import:open">Importer mes notes</button>
        </div>`}
      ${history.length ? html`
        <section class="panel">
          <div class="panel-head"><h2>Historique</h2><span class="muted">${history.length} séance${history.length > 1 ? 's' : ''}</span></div>
          <ul class="rows">
            ${history.map((s) => html`
              <li><a class="row" href="#/seances/${s.id}">
                <span class="date-tile"><b>${UI.formatDate(s.date, { day: 'numeric' })}</b><small>${UI.formatDate(s.date, { month: 'short' })}</small></span>
                <span class="row-main"><span class="row-title">${s.name}</span><span class="row-sub">${s.done_exercises} sur ${s.nb_exercises} exercices faits</span></span>
                ${icon('arrowRight')}
              </a></li>`)}
          </ul>
        </section>` : ''}`;
  }

  const render = () => UI.view('seances', () => API.sessions.list(), drawList);

  // ---------- ENTRAÎNEMENT ----------
  function open(id) {
    const load = () => Promise.all([API.sessions.get(id), API.sessions.progress().catch(() => [])]);
    return UI.view(`seance-${id}`, load, ([data, exercises]) => {
      session = data;
      progress = exercises;
      return drawSession();
    });
  }

  function byMuscle(exercises) {
    const groups = new Map();
    for (const ex of exercises) {
      const key = ex.muscle_group || 'Autres';
      groups.set(key, [...(groups.get(key) || []), ex]);
    }
    return [...groups];
  }

  // "8-10 reps", mais "max" ou "10 par jambe"
  const repsLabel = (reps) => (/\d$/.test(reps) ? `${reps} reps` : reps);

  // "2× 6-8 reps + 1× 12 reps"
  function targetText(sets) {
    const parts = [];
    for (const set of sets) {
      if (!set.target_reps) continue;
      const last = parts[parts.length - 1];
      if (last && last.reps === set.target_reps) last.count++;
      else parts.push({ reps: set.target_reps, count: 1 });
    }
    return parts.map((p) => `${p.count}× ${repsLabel(p.reps)}`).join(' + ') || `${sets.length} séries`;
  }

  const isDone = (set) => Number(set.done) === 1 || set.reps > 0;
  const setLabel = (set) => {
    const reps = isDone(set) ? set.reps : set.target_reps || '–';
    const weight = isDone(set) ? set.weight : set.target_weight;
    return `${reps} × ${weight > 0 ? `${num(weight, 2)} kg` : '–'}`;
  };

  // ---------- PROGRESSION ----------
  const progressOf = (key) => progress.find((p) => p.key === key);
  const load = ({ reps, weight }) => (weight > 0 ? `${reps} × ${num(weight, 2)} kg` : `${reps} reps`);
  // "10, 10, 9 reps à 62,5 kg, puis 12 reps à 50 kg"
  function allSets(sets) {
    const groups = [];
    for (const { weight, reps } of sets) {
      const last = groups[groups.length - 1];
      if (last && last.weight === weight) last.reps.push(reps);
      else groups.push({ weight, reps: [reps] });
    }
    return groups.map((g) => `${g.reps.join(', ')} reps${g.weight > 0 ? ` à ${num(g.weight, 2)} kg` : ''}`).join(', puis ');
  }

  // Séries à la charge la plus haute : ce sont elles que le conseil fait évoluer
  function topSets(ex) {
    const max = Math.max(...ex.sets.map((s) => Number(s.target_weight) || 0));
    return ex.sets.filter((s) => (Number(s.target_weight) || 0) === max);
  }

  function lastTimeHtml(ex) {
    const past = progressOf(ex.key);
    if (!past) return '';
    const advice = past.suggestion;
    const useful = advice && !ex.sets.some(isDone) && Number(topSets(ex)[0].target_weight) !== advice.weight;
    return html`
      <p class="last-time">
        <button type="button" class="link" data-act="progress:open" data-key="${past.key}">Dernière fois</button>
        ${UI.formatDate(past.last.date)} : ${allSets(past.last.sets)}
      </p>
      ${useful ? html`
        <button type="button" class="advice" data-act="exercise:advice" data-id="${ex.id}">
          ${icon(advice.action === 'up' ? 'chart' : 'arrowsRotate')}
          ${advice.action === 'up' ? `Objectif atteint : passe à ${num(advice.weight, 2)} kg` : `Reprends ${num(advice.weight, 2)} kg`}
        </button>` : ''}`;
  }

  function drawProgress(exercises) {
    progress = exercises;
    const rows = [...exercises].sort((a, b) => b.last.date.localeCompare(a.last.date) || a.name.localeCompare(b.name));
    return html`
      <header class="page-head">
        <div class="page-title">
          <a class="icon-btn" href="#/seances" aria-label="Retour aux séances">${icon('arrowLeft')}</a>
          <h1>Progression</h1>
        </div>
      </header>
      ${rows.length ? html`
        <section class="panel">
          <ul class="rows">
            ${rows.map((p) => html`
              <li><button type="button" class="row" data-act="progress:open" data-key="${p.key}">
                <span class="row-main">
                  <span class="row-title">${p.name}</span>
                  <span class="row-sub">${UI.formatDate(p.last.date)}, ${p.count} séance${p.count > 1 ? 's' : ''}</span>
                </span>
                <span class="row-value"><b>${load(p.best)}</b><small>Record</small></span>
                ${icon('arrowRight')}
              </button></li>`)}
          </ul>
        </section>` : html`
        <div class="empty">
          <span class="mark" aria-hidden="true"></span>
          <h2>Rien à montrer pour l'instant</h2>
          <p>Termine une séance avec tes répétitions et tes charges : ta courbe et tes records s'affichent ici.</p>
          <a class="btn btn-primary" href="#/seances">Voir mes programmes</a>
        </div>`}`;
  }

  const renderProgress = () => UI.view('progression', () => API.sessions.progress(), drawProgress);

  function openProgress(key) {
    const p = progressOf(key);
    if (!p) return;
    const weighted = p.best.weight > 0;
    const dialog = UI.modal(p.name, html`
      <dl class="facts-big">
        <div><dt>Record</dt><dd>${load(p.best)}</dd><dd class="hint">${UI.formatDate(p.best.date, { day: 'numeric', month: 'long', year: 'numeric' })}</dd></div>
        ${p.best_max ? html`<div><dt>Maximum estimé</dt><dd>${num(p.best_max.value, 1)} kg</dd><dd class="hint">sur une répétition</dd></div>` : ''}
      </dl>
      ${new Set(p.history.map((h) => h.date)).size > 1
        ? html`<h3>${weighted ? 'Charge la plus lourde (kg)' : 'Répétitions'}</h3><div class="chart-box"></div>`
        : html`<p class="muted">La courbe s'affiche dès ta deuxième séance avec cet exercice.</p>`}
      <h3>Dernières séances</h3>
      <ul class="plain-rows">
        ${p.history.slice(-10).reverse().map((h) => html`
          <li><span>${allSets(h.sets)}</span><span class="muted">${UI.formatDate(h.date)}</span></li>`)}
      </ul>`);
    const box = dialog.querySelector('.chart-box');
    if (box) {
      Charts.line(box, p.history.map((h) => ({ date: h.date, value: weighted ? h.weight : h.reps })),
        { label: `Progression, ${p.name}`, unit: weighted ? 'kg' : 'répétitions' });
    }
  }

  // Compare la série aux séances passées, et garde le nouveau record pour les séries suivantes
  function isRecord(ex, set) {
    const past = progressOf(ex.key);
    if (!past || !(set.reps > 0)) return false;
    const { weight, reps } = past.best;
    if (set.weight < weight || (set.weight === weight && set.reps <= reps)) return false;
    past.best = { weight: set.weight, reps: set.reps, date: UI.today() };
    return true;
  }

  function exerciseHtml(ex, readOnly) {
    const done = Number(ex.done) === 1;
    const max = Math.max(0, ...ex.sets.map((s) => Number(s.weight) || 0));
    return html`
      <li class="exercise ${done && !readOnly ? 'is-done' : ''}">
        <div class="exercise-head">
          <div>
            <h3>${ex.name}</h3>
            <p class="muted">${targetText(ex.sets)}${max > 0 ? html` <span class="max">Max <b>${num(max, 2)} kg</b></span>` : ''}</p>
          </div>
          ${readOnly
            ? html`<span class="tick ${done ? 'is-on' : ''}" role="img" aria-label="${done ? 'Fait' : 'Non fait'}">${done ? icon('check') : ''}</span>`
            : html`<button type="button" class="tick ${done ? 'is-on' : ''}" role="checkbox" aria-checked="${done ? 'true' : 'false'}" aria-label="${ex.name} terminé" data-act="exercise:toggle" data-id="${ex.id}">${done ? icon('check') : ''}</button>`}
        </div>
        ${readOnly ? '' : lastTimeHtml(ex)}
        <div class="sets">
          ${ex.sets.map((set) => (readOnly
            ? html`<span class="set ${isDone(set) ? 'is-done' : ''}"><small>S${set.set_number}</small>${isDone(set) ? setLabel(set) : 'Non faite'}</span>`
            : html`<button type="button" class="set ${isDone(set) ? 'is-done' : ''}" data-act="set:edit" data-id="${set.id}"><small>S${set.set_number}</small>${setLabel(set)}</button>`))}
        </div>
        ${readOnly ? '' : html`
          <div class="exercise-actions">
            <button type="button" class="btn btn-small" data-act="rest:start" data-seconds="${ex.rest_seconds || 90}" data-name="${ex.name}">${icon('stopwatch')} Repos ${clock(ex.rest_seconds || 90)}</button>
            <button type="button" class="btn btn-small" data-act="exercise:weight" data-id="${ex.id}">${icon('weightScale')} Charge</button>
          </div>`}
      </li>`;
  }

  function drawSession() {
    const s = session;
    const readOnly = !Number(s.is_template);
    const done = s.exercises.filter((e) => Number(e.done)).length;
    const total = s.exercises.length;
    const volume = s.exercises.flatMap((e) => e.sets).reduce((sum, set) => sum + (set.weight || 0) * (set.reps || 0), 0);
    return html`
      <header class="workout-head">
        <a class="icon-btn" href="#/seances" aria-label="Retour aux séances">${icon('arrowLeft')}</a>
        <div>
          <h1>${s.name}</h1>
          <p>${readOnly ? `${UI.formatDate(s.date, { weekday: 'long', day: 'numeric', month: 'long' })}, ${done} sur ${total} exercices faits` : `${done} sur ${total} exercices, ${percent(done, total)} %`}</p>
        </div>
        ${readOnly
          ? html`<button type="button" class="icon-btn" data-act="session:remove" data-id="${s.id}" aria-label="Supprimer cette séance">${icon('trash')}</button>`
          : html`
            <button type="button" class="icon-btn" data-act="program:reset" aria-label="Remettre à zéro">${icon('arrowsRotate')}</button>
            ${s.coach_link_id ? '' : html`<button type="button" class="icon-btn" data-act="program:edit" data-id="${s.id}" aria-label="Modifier le programme">${icon('edit')}</button>`}`}
        ${readOnly ? '' : html`<div class="bar"><i style="width:${percent(done, total)}%"></i></div>`}
      </header>
      ${s.coach_link_id && !readOnly ? html`<p class="volume">${coachBadge(s)} Tu notes tes charges et tes répétitions. Pour changer un exercice, écris à ton coach.</p>` : ''}
      ${s.coach_link_id && readOnly ? html`<button type="button" class="btn btn-primary btn-block btn-finish btn-result" data-act="coach:send-result" data-id="${s.id}">${icon('send')} Envoyer le résultat à mon coach</button>` : ''}
      ${readOnly && volume > 0 ? html`<p class="volume">Volume soulevé : <b>${num(volume)} kg</b></p>` : ''}
      <div class="workout">
        ${byMuscle(s.exercises).map(([muscle, exercises]) => html`
          <section>
            <h2 class="muscle">${muscle}</h2>
            <ul>${exercises.map((ex) => exerciseHtml(ex, readOnly))}</ul>
          </section>`)}
      </div>
      ${readOnly ? '' : html`<button type="button" class="btn btn-primary btn-block btn-finish" data-act="program:complete">Terminer la séance</button>`}`;
  }

  const redraw = () => UI.setHtml(document.getElementById('view'), drawSession());
  const findExercise = (id) => session.exercises.find((e) => e.id === Number(id));
  const findSet = (id) => {
    for (const ex of session.exercises) {
      const set = ex.sets.find((s) => s.id === Number(id));
      if (set) return { ex, set };
    }
    return null;
  };

  async function setExerciseDone(ex, done) {
    ex.done = done ? 1 : 0;
    redraw();
    try {
      await API.sessions.updateExercise(ex.id, { done });
    } catch (e) {
      ex.done = done ? 0 : 1;
      redraw();
      throw e;
    }
  }

  function editSet(id) {
    const { ex, set } = findSet(id);
    const done = isDone(set);
    const targetReps = parse(set.target_reps);
    const past = progressOf(ex.key);
    const before = past && past.last.sets[set.set_number - 1];
    UI.modal(`${ex.name}, série ${set.set_number}`, html`
      <form class="stack" data-submit="set:save">
        <input type="hidden" name="id" value="${set.id}">
        <div class="field-row">
          <label class="field">Répétitions
            <input type="number" name="reps" class="input-big" min="0" max="1000" inputmode="numeric" required value="${done ? set.reps : targetReps}">
          </label>
          <label class="field">Charge (kg)
            <input type="number" name="weight" class="input-big" min="0" max="2000" step="any" inputmode="decimal" value="${done ? set.weight : set.target_weight || ''}">
          </label>
        </div>
        ${set.target_reps || before ? html`<p class="muted">${[
          set.target_reps && `Objectif : ${repsLabel(set.target_reps)}${set.target_weight > 0 ? ` à ${num(set.target_weight, 2)} kg` : ''}`,
          before && `Dernière fois : ${load(before)}`
        ].filter(Boolean).join('. ')}.</p>` : ''}
        <button type="submit" class="btn btn-primary btn-block">Valider et lancer le repos</button>
        ${done ? html`<button type="button" class="btn btn-block" data-act="set:clear" data-id="${set.id}">Annuler cette série</button>` : ''}
      </form>`);
  }

  // ---------- REPOS ----------
  // Calculé depuis l'heure de fin : reste juste même si le téléphone met la page en veille
  let rest = null;

  function drawRest() {
    const el = document.getElementById('rest-timer');
    const left = Math.max(0, Math.ceil((rest.end - Date.now()) / 1000));
    el.querySelector('strong').textContent = clock(left);
    el.querySelector('i').style.width = `${(left / rest.total) * 100}%`;
    if (left > 0) return;
    stopRest();
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    toast('Repos terminé, série suivante !');
  }

  function startRest(seconds, name) {
    stopRest();
    rest = { total: seconds, end: Date.now() + seconds * 1000 };
    const el = document.getElementById('rest-timer');
    UI.setHtml(el, html`
      <div class="bar"><i></i></div>
      <div class="rest-text"><span>Repos, ${name}</span><strong></strong></div>
      <button type="button" class="btn btn-small" data-act="rest:add">+ 15 s</button>
      <button type="button" class="icon-btn" data-act="rest:stop" aria-label="Arrêter le repos">${icon('close')}</button>`);
    el.hidden = false;
    drawRest();
    rest.timer = setInterval(drawRest, 250);
  }

  function stopRest() {
    if (rest) clearInterval(rest.timer);
    rest = null;
    document.getElementById('rest-timer').hidden = true;
  }

  // ---------- CRÉATION ET MODIFICATION ----------
  const setRow = (set = {}) => html`
    <li class="set-row">
      <input type="text" data-field="reps" maxlength="20" placeholder="8-10" aria-label="Répétitions visées" value="${set.target_reps}">
      <span>reps</span>
      <input type="number" data-field="weight" min="0" max="2000" step="any" inputmode="decimal" placeholder="0" aria-label="Charge visée en kg" value="${set.target_weight > 0 ? set.target_weight : ''}">
      <span>kg</span>
      <button type="button" class="icon-btn" data-act="builder:drop-set" aria-label="Retirer la série">${icon('close')}</button>
    </li>`;

  const exerciseForm = (ex = {}) => html`
    <fieldset class="builder">
      <div class="builder-head">
        <input type="text" data-field="name" list="exercise-library" maxlength="255" placeholder="Nom de l'exercice" aria-label="Nom de l'exercice" value="${ex.name}" data-change="builder:name">
        <button type="button" class="icon-btn" data-act="builder:drop" aria-label="Retirer l'exercice">${icon('trash')}</button>
      </div>
      <div class="field-row">
        <label class="field">Muscle
          <select data-field="muscle"><option value="">Autres</option>${MUSCLE_GROUPS.map((m) => html`<option ${m === ex.muscle_group ? html`selected` : ''}>${m}</option>`)}</select>
        </label>
        <label class="field">Repos (s)<input type="number" data-field="rest" min="0" max="900" step="5" inputmode="numeric" value="${ex.rest_seconds || 90}"></label>
      </div>
      <ol class="set-rows">${(ex.sets && ex.sets.length ? ex.sets : [{}, {}, {}]).map(setRow)}</ol>
      <button type="button" class="btn btn-small" data-act="builder:add-set">${icon('plus')} Série</button>
    </fieldset>`;

  async function editProgram(id) {
    const [program, exercises] = await Promise.all([
      id ? API.sessions.get(id) : null,
      library || API.sessions.library().catch(() => [])
    ]);
    library = exercises;
    editingId = id ? Number(id) : null;
    programForm({
      title: program ? 'Modifier le programme' : 'Nouveau programme', action: program ? 'Enregistrer' : 'Créer le programme', program,
      save: async (payload) => {
        const result = editingId ? await API.sessions.update(editingId, payload) : await API.sessions.create(payload);
        UI.closeAllModals();
        toast(editingId ? 'Programme enregistré' : 'Programme créé');
        return editingId ? App.refresh() : App.navigate(`seances/${result.id}`);
      }
    });
  }

  // Le même formulaire pour la séance qu'un coach envoie
  async function compose({ title, action, program, onSave: save }) {
    library = library || await API.sessions.library().catch(() => []);
    programForm({ title, action, program, save });
  }

  function programForm({ title, action, program, save }) {
    onSave = save;
    UI.modal(title, html`
      <form class="stack" data-submit="program:save">
        <label class="field">Nom du programme<input type="text" name="name" required maxlength="255" placeholder="Pecs et épaules" value="${program && program.name}"></label>
        <div class="builders">${(program && program.exercises.length ? program.exercises : [{}]).map(exerciseForm)}</div>
        <button type="button" class="btn btn-block" data-act="builder:add">${icon('plus')} Ajouter un exercice</button>
        <button type="submit" class="btn btn-primary btn-block">${action}</button>
        <datalist id="exercise-library">${library.map((ex) => html`<option value="${ex.name}">${ex.muscle_group}</option>`)}</datalist>
      </form>`, { wide: true });
  }

  // ---------- IMPORT DEPUIS DES NOTES ----------
  const NOTES_EXAMPLE = `Lundi : pecs et triceps
Développé couché 4x10 80kg repos 2min
Dips 3x12

Jeudi : jambes
Squat 5x5 à 100 kg
Presse : 3 séries de 12`;

  // "4 × 8-10 reps à 80 kg", "12, 10, 8 reps à 30 kg", "2 × 6-8 reps, puis 1 × 10-12 reps"
  function describeSets(sets) {
    const load = (weight) => (weight > 0 ? ` à ${num(weight, 2)} kg` : '');
    const groups = [];
    for (const { target_reps: reps, target_weight: weight } of sets) {
      const last = groups[groups.length - 1];
      if (last && last.reps === reps && last.weight === weight) last.count++;
      else groups.push({ reps, weight, count: 1 });
    }
    const [first] = groups;
    const single = groups.length > 1 && groups.every((group) => group.count === 1);
    if (single && groups.every((group) => group.reps && group.weight === first.weight)) {
      return repsLabel(sets.map((set) => set.target_reps).join(', ')) + load(first.weight);
    }
    return groups.map(({ reps, weight, count }) => {
      const times = single ? '' : `${count} × `;
      return (reps ? times + repsLabel(reps) : `${count} série${count > 1 ? 's' : ''}`) + load(weight);
    }).join(', puis ');
  }

  const importPreview = (ignored) => html`
    ${imported.map((program) => html`
      <section>
        <h3>${program.name}</h3>
        <ul class="rows">
          ${program.exercises.map((ex) => html`
            <li class="import-row">
              <span class="row-title">${ex.name}</span>
              <span>${describeSets(ex.sets)}</span>
              <span class="muted">${ex.muscle_group || 'Muscle non reconnu'}, repos ${clock(ex.rest_seconds)}</span>
            </li>`)}
        </ul>
      </section>`)}
    ${ignored.length ? html`
      <section>
        <h3>Pas repris</h3>
        <ul class="import-ignored">${ignored.map((text) => html`<li>${text}</li>`)}</ul>
      </section>` : ''}
    ${notes.trim() && !imported.length ? html`<p class="muted">Aucun exercice reconnu. Écris un exercice par ligne, par exemple « Squat 4x8 100kg ».</p>` : ''}`;

  function readNotes(form) {
    notes = form.elements.notes.value;
    const { sessions, ignored } = ProgramParser.parse(notes, library || []);
    imported = sessions;
    drawImport(form, ignored);
  }

  function drawImport(form, ignored = []) {
    UI.setHtml(form.querySelector('.import-preview'), importPreview(ignored));
    const button = form.querySelector('[type="submit"]');
    button.hidden = !imported.length;
    button.textContent = imported.length > 1 ? `Créer ces ${imported.length} programmes` : 'Créer ce programme';
  }

  async function openImport() {
    library = library || await API.sessions.library().catch(() => null);
    const dialog = UI.modal('Importer mes notes', html`
      <form class="stack" data-submit="import:save">
        <label class="field">Tes séances, comme tu les as écrites
          <textarea name="notes" rows="9" maxlength="20000" placeholder="${NOTES_EXAMPLE}" data-input="import:read">${notes}</textarea>
          <span class="hint">Un exercice par ligne. Tu peux coller plusieurs jours d'un coup. Si un détail est faux dans l'aperçu, corrige le texte.</span>
        </label>
        <div class="import-preview"></div>
        <button type="submit" class="btn btn-primary btn-block" hidden></button>
      </form>`, { wide: true });
    readNotes(dialog.querySelector('form'));
  }

  const append = (parent, content) => {
    const holder = document.createElement(parent.tagName);
    UI.setHtml(holder, content);
    const child = holder.firstElementChild;
    parent.append(child);
    return child;
  };

  function readExercises(form) {
    return [...form.querySelectorAll('.builder')].map((box) => {
      const value = (name) => box.querySelector(`[data-field="${name}"]`).value.trim();
      const sets = [...box.querySelectorAll('.set-row')].map((row) => ({
        target_reps: row.querySelector('[data-field="reps"]').value.trim() || null,
        target_weight: parse(row.querySelector('[data-field="weight"]').value) || 0
      }));
      return { name: value('name'), muscle_group: value('muscle'), rest_seconds: parse(value('rest')) || 90, nb_sets: sets.length, sets };
    }).filter((ex) => ex.name && ex.sets.length);
  }

  on({
    'import:open': () => openImport(),
    'import:read': (args, el) => readNotes(el.form),
    'import:save': async (data, form) => {
      const total = imported.length;
      let last = null;
      // Du dernier au premier, car la liste montre d'abord le plus récent. Chaque programme créé quitte
      // `imported` : après une coupure, un nouvel essai reprend au bon endroit.
      while (imported.length) {
        try {
          last = await API.sessions.create(imported[imported.length - 1]);
        } catch (e) {
          drawImport(form);
          if (last) App.refresh();
          throw new Error(total > imported.length ? `${e.message}. Il reste ${imported.length} programme${imported.length > 1 ? 's' : ''} à créer.` : e.message);
        }
        imported.pop();
      }
      notes = '';
      UI.closeAllModals();
      toast(total > 1 ? `${total} programmes créés` : 'Programme créé');
      return total > 1 ? App.refresh() : App.navigate(`seances/${last.id}`);
    },
    'program:new': () => editProgram(null),
    'program:edit': ({ id }) => editProgram(id),
    'program:save': async (data, form) => {
      const exercises = readExercises(form);
      if (!exercises.length) return toast('Ajoute au moins un exercice avec une série', 'error');
      return onSave({ name: data.name, exercises });
    },
    'program:reset': async () => {
      if (!(await UI.confirm('Remettre à zéro ?', 'Les séries et exercices cochés de la séance en cours seront effacés.', 'Remettre à zéro'))) return;
      await API.sessions.reset(session.id);
      stopRest();
      return App.refresh();
    },
    'program:complete': async () => {
      const left = session.exercises.filter((e) => !Number(e.done)).length;
      if (left && !(await UI.confirm('Terminer la séance ?', `Il reste ${left} exercice${left > 1 ? 's' : ''} non coché${left > 1 ? 's' : ''}.`, 'Terminer', false))) return;
      const result = await API.sessions.complete(session.id, UI.today());
      stopRest();
      toast('Séance enregistrée, bien joué !');
      App.navigate(`seances/${result.id}`);
    },
    'session:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer ?', 'Cette suppression est définitive.', 'Supprimer'))) return;
      await API.sessions.remove(id);
      toast('Supprimé');
      App.navigate('seances');
    },

    'exercise:toggle': ({ id }) => {
      const ex = findExercise(id);
      return setExerciseDone(ex, !Number(ex.done));
    },
    'exercise:weight': ({ id }) => {
      const ex = findExercise(id);
      const current = Math.max(0, ...ex.sets.map((s) => Number(s.target_weight) || 0));
      UI.modal(ex.name, html`
        <form class="stack" data-submit="exercise:save-weight">
          <input type="hidden" name="id" value="${ex.id}">
          <label class="field">Charge pour toutes les séries restantes (kg)
            <input type="number" name="weight" class="input-big" min="0" max="2000" step="any" inputmode="decimal" required value="${current || ''}">
          </label>
          <button type="submit" class="btn btn-primary btn-block">Appliquer</button>
        </form>`);
    },
    'exercise:save-weight': async (data) => {
      const weight = parse(data.weight) || 0;
      const ex = findExercise(data.id);
      await API.sessions.updateExercise(ex.id, { default_weight: weight });
      ex.sets.filter((s) => !isDone(s)).forEach((s) => { s.target_weight = weight; s.weight = weight; });
      UI.closeAllModals();
      redraw();
    },

    'exercise:advice': async ({ id }) => {
      const ex = findExercise(id);
      const { weight } = progressOf(ex.key).suggestion;
      for (const set of topSets(ex)) {
        await API.sessions.updateSet(set.id, { target_weight: weight, weight });
        Object.assign(set, { target_weight: weight, weight });
      }
      redraw();
      toast(`${ex.name} : ${num(weight, 2)} kg`);
    },
    'progress:open': ({ key }) => openProgress(key),

    'set:edit': ({ id }) => editSet(id),
    'set:save': async (data) => {
      const { ex, set } = findSet(data.id);
      const values = { reps: Math.round(parse(data.reps) || 0), weight: parse(data.weight) || 0, done: true };
      await API.sessions.updateSet(set.id, values);
      Object.assign(set, values, { done: 1 });
      UI.closeAllModals();
      if (ex.sets.every(isDone) && !Number(ex.done)) await setExerciseDone(ex, true);
      else redraw();
      startRest(ex.rest_seconds || 90, ex.name);
      if (isRecord(ex, set)) toast(`Nouveau record : ${load(set)} !`);
    },
    'set:clear': async ({ id }) => {
      const { ex, set } = findSet(id);
      const values = { reps: 0, weight: set.target_weight || 0, done: false };
      await API.sessions.updateSet(set.id, values);
      Object.assign(set, values, { done: 0 });
      UI.closeAllModals();
      if (Number(ex.done)) await setExerciseDone(ex, false);
      else redraw();
    },

    'rest:start': ({ seconds, name }) => startRest(Number(seconds), name),
    'rest:add': () => { if (rest) { rest.end += 15000; rest.total += 15; drawRest(); } },
    'rest:stop': () => stopRest(),

    'builder:add': (args, el) => append(el.closest('form').querySelector('.builders'), exerciseForm()).querySelector('input').focus(),
    'builder:drop': (args, el) => el.closest('.builder').remove(),
    'builder:add-set': (args, el) => {
      const list = el.closest('.builder').querySelector('.set-rows');
      const last = list.lastElementChild;
      append(list, setRow(last ? {
        target_reps: last.querySelector('[data-field="reps"]').value,
        target_weight: parse(last.querySelector('[data-field="weight"]').value)
      } : {}));
    },
    'builder:drop-set': (args, el) => el.closest('.set-row').remove(),
    'builder:name': (args, el) => {
      const known = library.find((ex) => ex.name.toLowerCase() === el.value.trim().toLowerCase());
      if (!known) return;
      const box = el.closest('.builder');
      box.querySelector('[data-field="muscle"]').value = known.muscle_group || '';
      box.querySelector('[data-field="rest"]').value = known.rest_seconds || 90;
    }
  });

  // Le compte suivant sur cet appareil ne doit rien retrouver du précédent
  window.addEventListener('agoge:logout', () => { notes = ''; imported = []; library = null; session = null; progress = []; });

  return { render, open, renderProgress, stopRest, compose, describeSets };
})();

window.SessionsPage = SessionsPage;
