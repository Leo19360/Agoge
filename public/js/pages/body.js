/* ============================================
   AGOGE - Physique : poids, mensurations, photos
   ============================================ */
const BodyPage = (() => {
  const { html, icon, num, parse, on, toast } = UI;

  const MEASURES = [
    ['shoulders', 'Épaules'], ['chest', 'Poitrine'], ['arms', 'Bras'],
    ['waist', 'Taille'], ['hips', 'Hanches'], ['thighs', 'Cuisses']
  ];

  let state = null;

  async function load() {
    const [weights, measurements, photos] = await Promise.all([
      API.body.weight(),
      API.body.measurements(),
      API.body.photos().catch(() => [])
    ]);
    state = { weights, measurements, photos: photos.filter((p) => p.url) };
    return state;
  }

  const render = () => UI.view('physique', load, draw);
  const signed = (value) => `${value > 0 ? '+' : '−'}${num(Math.abs(value), 1)}`;

  function weightPanel(weights) {
    const last = weights[weights.length - 1];
    const recent = weights.slice(-6).reverse();
    return html`
      <section class="panel">
        <div class="panel-head"><h2>Poids</h2>${last ? html`<span class="muted">${UI.relativeDay(last.date)}</span>` : ''}</div>
        <div class="weight-now">
          ${last ? html`<p class="big-value"><strong>${num(last.weight, 1)}</strong> kg</p>` : ''}
          <form class="inline-form" data-submit="weight:add">
            <input type="number" name="weight" min="20" max="400" step="any" inputmode="decimal" required placeholder="${last ? num(last.weight, 1) : '75'}" aria-label="Poids du jour en kg">
            <button type="submit" class="btn btn-primary">Ajouter</button>
          </form>
        </div>
        ${new Set(weights.map((w) => w.date)).size > 1
          ? html`<div class="chart-box" data-mount="chart:weight"></div>`
          : html`<p class="muted">La courbe apparaît dès la deuxième journée de pesée.</p>`}
        ${recent.length ? html`
          <ul class="plain-rows">
            ${recent.map((w, i) => {
              const previous = weights[weights.length - 2 - i];
              const diff = previous ? w.weight - previous.weight : 0;
              return html`<li>
                <span>${UI.formatDate(w.date, { weekday: 'short', day: 'numeric', month: 'short' })}</span>
                <span class="muted">${Math.abs(diff) >= 0.05 ? signed(diff) : ''}</span>
                <b>${num(w.weight, 1)} kg</b>
                <button type="button" class="icon-btn" data-act="weight:remove" data-id="${w.id}" aria-label="Supprimer la pesée du ${UI.formatDate(w.date)}">${icon('close')}</button></li>`;
            })}
          </ul>` : ''}
      </section>`;
  }

  function measuresPanel(measurements) {
    const latest = MEASURES.map(([key, label]) => {
      const values = measurements.filter((m) => m[key] > 0);
      const last = values[values.length - 1];
      return last && { label, value: last[key], date: last.date, diff: values.length > 1 ? last[key] - values[0][key] : 0, first: values[0].date };
    }).filter(Boolean);
    return html`
      <section class="panel">
        <div class="panel-head"><h2>Mensurations</h2><button type="button" class="btn btn-small" data-act="measure:new">${icon('plus')} Ajouter</button></div>
        ${latest.length ? html`
          <dl class="measures">
            ${latest.map((m) => html`<div><dt>${m.label}</dt><dd><b>${num(m.value, 1)}</b> cm</dd>
              <dd class="muted">${Math.abs(m.diff) >= 0.05 ? `${signed(m.diff)} depuis le ${UI.formatDate(m.first)}` : UI.formatDate(m.date)}</dd></div>`)}
          </dl>
          <details><summary>Tous les relevés</summary>
            <ul class="plain-rows">
              ${measurements.slice().reverse().map((m) => html`<li>
                <span>${UI.formatDate(m.date)}</span>
                <span class="muted">${MEASURES.filter(([key]) => m[key] > 0).map(([key, label]) => `${label} ${num(m[key], 1)}`).join(', ')}</span>
                <button type="button" class="icon-btn" data-act="measure:remove" data-id="${m.id}" aria-label="Supprimer le relevé du ${UI.formatDate(m.date)}">${icon('close')}</button></li>`)}
            </ul>
          </details>` : html`<p class="muted">Note tes mensurations toutes les 2 à 4 semaines pour voir ce que la balance ne montre pas.</p>`}
      </section>`;
  }

  function photosPanel(photos) {
    return html`
      <section class="panel">
        <div class="panel-head">
          <h2>Photos</h2>
          <div class="chips">
            ${photos.length > 1 ? html`<button type="button" class="btn btn-small" data-act="photo:compare">Comparer</button>` : ''}
            <button type="button" class="btn btn-small" data-act="photo:new">${icon('camera')} Ajouter</button>
          </div>
        </div>
        ${photos.length ? html`
          <ul class="photos">
            ${photos.map((p) => html`<li>
              <img src="${p.url}" alt="Photo du ${UI.formatDate(p.date)}" loading="lazy">
              <span>${UI.formatDate(p.date, { day: 'numeric', month: 'short', year: '2-digit' })}</span>
              <button type="button" class="icon-btn" data-act="photo:remove" data-id="${p.id}" aria-label="Supprimer la photo du ${UI.formatDate(p.date)}">${icon('trash')}</button></li>`)}
          </ul>` : html`<p class="muted">Même lumière, même pose, une fois par mois : c'est la meilleure façon de voir tes progrès.</p>`}
      </section>`;
  }

  const draw = ({ weights, measurements, photos }) => html`
    <header class="page-head"><h1>Physique</h1></header>
    <div class="columns columns-even">
      <div>${weightPanel(weights)}</div>
      <div>${measuresPanel(measurements)}${photosPanel(photos)}</div>
    </div>`;

  // ---------- COMPARAISON ----------
  function compare() {
    const photos = state.photos.slice().sort((a, b) => a.date.localeCompare(b.date));
    const side = (name, selected) => html`
      <figure>
        <img src="${photos[selected].url}" alt="">
        <select aria-label="Photo ${name}">${photos.map((p, i) => html`<option value="${i}" ${i === selected ? html`selected` : ''}>${UI.formatDate(p.date, { day: 'numeric', month: 'short', year: 'numeric' })}</option>`)}</select>
      </figure>`;
    const dialog = UI.modal('Comparer', html`<div class="compare">${side('avant', 0)}${side('après', photos.length - 1)}</div>`, { wide: true });
    dialog.addEventListener('change', (event) => {
      event.target.closest('figure').querySelector('img').src = photos[Number(event.target.value)].url;
    });
  }

  on({
    'chart:weight': (el, { weights }) => Charts.line(el, weights.map((w) => ({ date: w.date, value: w.weight })), { label: 'Évolution du poids', unit: 'kg' }),

    'weight:add': async (data) => {
      const result = await API.body.addWeight({ weight: parse(data.weight), date: UI.today() });
      toast(result.queued ? 'Enregistré, sera synchronisé au retour du réseau' : 'Poids enregistré');
      return App.refresh();
    },
    'weight:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer cette pesée ?', 'La courbe sera mise à jour.', 'Supprimer'))) return;
      await API.body.removeWeight(id);
      return App.refresh();
    },

    'measure:new': () => {
      const last = state.measurements[state.measurements.length - 1] || {};
      UI.modal('Nouvelles mensurations', html`
        <form class="stack" data-submit="measure:save">
          <p class="muted">En centimètres. Laisse vide ce que tu ne mesures pas.</p>
          <div class="field-grid">
            ${MEASURES.map(([key, label]) => html`<label class="field">${label}<input type="number" name="${key}" min="1" max="400" step="any" inputmode="decimal" placeholder="${last[key]}"></label>`)}
          </div>
          <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
        </form>`);
    },
    'measure:save': async (data) => {
      const values = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, parse(value)]).filter(([, value]) => value));
      if (!Object.keys(values).length) return toast('Remplis au moins une mesure', 'error');
      await API.body.addMeasurement({ ...values, date: UI.today() });
      UI.closeAllModals();
      toast('Mensurations enregistrées');
      return App.refresh();
    },
    'measure:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer ce relevé ?', 'Cette suppression est définitive.', 'Supprimer'))) return;
      await API.body.removeMeasurement(id);
      return App.refresh();
    },

    'photo:new': () => {
      UI.modal('Ajouter une photo', html`
        <form class="stack" data-submit="photo:save">
          <label class="field">Photo<input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required></label>
          <label class="field">Date<input type="date" name="date" value="${UI.today()}" max="${UI.today()}" required></label>
          <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
        </form>`);
    },
    'photo:save': async (data) => {
      const canvas = await UI.redraw(data.photo, 2000);
      const upload = new FormData();
      upload.append('date', data.date);
      upload.append('photo', await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.88); }), 'photo.jpg');
      await API.body.uploadPhoto(upload);
      UI.closeAllModals();
      toast('Photo ajoutée');
      return App.refresh();
    },
    'photo:remove': async ({ id }) => {
      if (!(await UI.confirm('Supprimer cette photo ?', 'Cette suppression est définitive.', 'Supprimer'))) return;
      await API.body.removePhoto(id);
      return App.refresh();
    },
    'photo:compare': () => compare()
  });

  return { render };
})();

window.BodyPage = BodyPage;
