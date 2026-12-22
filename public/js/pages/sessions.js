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
  let library = null;   // exercices proposés à la création
  let editingId = null; // programme en cours de modification

  const percent = (done, total) => (total ? Math.round((done / total) * 100) : 0);
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  // ---------- LISTE ----------
  function drawList(all) {
    const programs = all.filter((s) => Number(s.is_template));
    const history = all.filter((s) => !Number(s.is_template)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
    return html`
      <header class="page-head">
        <h1>Séances</h1>
        <button type="button" class="btn btn-primary" data-act="program:new">${icon('plus')} Programme</button>
      </header>
      ${programs.length ? html`
        <ul class="programs">
          ${programs.map((p) => html`
            <li class="program">
              <a href="#/seances/${p.id}">
                <h2>${p.name}</h2>
                <p>${p.nb_exercises} exercices, ${p.nb_sets} séries</p>
                ${p.done_exercises ? html`<div class="bar"><i style="width:${percent(p.done_exercises, p.nb_exercises)}%"></i></div>
                  <p class="accent">En cours, ${p.done_exercises} sur ${p.nb_exercises}</p>` : ''}
              </a>
              <div class="program-actions">
                <a class="btn ${p.done_exercises ? 'btn-primary' : ''}" href="#/seances/${p.id}">${icon('play')} ${p.done_exercises ? 'Reprendre' : 'Démarrer'}</a>
                <button type="button" class="icon-btn" data-act="program:edit" data-id="${p.id}" aria-label="Modifier ${p.name}">${icon('edit')}</button>
                <button type="button" class="icon-btn" data-act="session:remove" data-id="${p.id}" aria-label="Supprimer ${p.name}">${icon('trash')}</button>
              </div>
            </li>`)}
        </ul>` : html`
        <div class="empty">
          <span class="mark" aria-hidden="true"></span>
          <h2>Aucun programme</h2>
          <p>Un programme se crée une fois et se réutilise à chaque séance.</p>
          <button type="button" class="btn btn-primary" data-act="program:new">Créer mon premier programme</button>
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
    return UI.view(`seance-${id}`, () => API.sessions.get(id), (data) => {
      session = data;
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

  // "2× 6-8 reps + 1× 12 reps"
  function targetText(sets) {
    const parts = [];
    for (const set of sets) {
      if (!set.target_reps) continue;
      const last = parts[parts.length - 1];
      if (last && last.reps === set.target_reps) last.count++;
      else parts.push({ reps: set.target_reps, count: 1 });
    }
    return parts.map((p) => `${p.count}× ${p.reps} reps`).join(' + ') || `${sets.length} séries`;
  }

  const isDone = (set) => Number(set.done) === 1 || set.reps > 0;
  const setLabel = (set) => {
    const reps = isDone(set) ? set.reps : set.target_reps || '–';
    const weight = isDone(set) ? set.weight : set.target_weight;
    return `${reps} × ${weight > 0 ? `${num(weight, 2)} kg` : '–'}`;
  };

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
            <button type="button" class="icon-btn" data-act="program:edit" data-id="${s.id}" aria-label="Modifier le programme">${icon('edit')}</button>`}
        ${readOnly ? '' : html`<div class="bar"><i style="width:${percent(done, total)}%"></i></div>`}
      </header>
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
        ${set.target_reps ? html`<p class="muted">Objectif : ${set.target_reps} reps${set.target_weight > 0 ? ` à ${num(set.target_weight, 2)} kg` : ''}</p>` : ''}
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
    UI.modal(program ? 'Modifier le programme' : 'Nouveau programme', html`
      <form class="stack" data-submit="program:save">
        <label class="field">Nom du programme<input type="text" name="name" required maxlength="255" placeholder="Pecs et épaules" value="${program && program.name}"></label>
        <div class="builders">${(program && program.exercises.length ? program.exercises : [{}]).map(exerciseForm)}</div>
        <button type="button" class="btn btn-block" data-act="builder:add">${icon('plus')} Ajouter un exercice</button>
        <button type="submit" class="btn btn-primary btn-block">${program ? 'Enregistrer' : 'Créer le programme'}</button>
        <datalist id="exercise-library">${library.map((ex) => html`<option value="${ex.name}">${ex.muscle_group}</option>`)}</datalist>
      </form>`, { wide: true });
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
    'program:new': () => editProgram(null),
    'program:edit': ({ id }) => editProgram(id),
    'program:save': async (data, form) => {
      const exercises = readExercises(form);
      if (!exercises.length) return toast('Ajoute au moins un exercice avec une série', 'error');
      const payload = { name: data.name, exercises };
      const result = editingId ? await API.sessions.update(editingId, payload) : await API.sessions.create(payload);
      UI.closeAllModals();
      toast(editingId ? 'Programme enregistré' : 'Programme créé');
      return editingId ? App.refresh() : App.navigate(`seances/${result.id}`);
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

  return { render, open, stopRest };
})();

window.SessionsPage = SessionsPage;
