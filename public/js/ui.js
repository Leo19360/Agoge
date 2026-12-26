/* ============================================
   AGOGE - Boîte à outils de l'interface
   ============================================ */
const UI = (() => {
  // ---------- HTML SÛR ----------
  // html`<b>${nom}</b>` échappe toute valeur insérée. Seul un autre html`...` passe tel quel :
  // un nom d'aliment piégé s'affiche comme du texte, il ne s'exécute jamais.
  class SafeHtml {
    constructor(value) { this.value = value; }
    toString() { return this.value; }
  }

  const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function render(value) {
    if (value === null || value === undefined || value === false || value === true) return '';
    if (value instanceof SafeHtml) return value.value;
    if (Array.isArray(value)) return value.map(render).join('');
    return String(value).replace(/[&<>"']/g, (char) => ESCAPES[char]);
  }

  function html(strings, ...values) {
    return new SafeHtml(strings.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ''), ''));
  }

  const icon = (name) => new SafeHtml(window.AgogeIcons[name] || '');
  const setHtml = (el, content) => { el.innerHTML = render(content); };

  // ---------- NOMBRES ----------
  const formatters = {};
  function num(value, digits = 0) {
    if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '–';
    formatters[digits] = formatters[digits] || new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits });
    return formatters[digits].format(Number(value));
  }

  // Lit une saisie française ("72,5") ou anglaise ("72.5")
  function parse(value) {
    const n = parseFloat(String(value ?? '').replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }

  // ---------- DATES (toujours dans le fuseau de l'utilisateur) ----------
  function iso(date) {
    const pad = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }
  const today = () => iso(new Date());
  const toDate = (day) => new Date(`${day}T00:00:00`);
  function addDays(day, count) {
    const d = toDate(day);
    d.setDate(d.getDate() + count);
    return iso(d);
  }
  const formatDate = (day, options = { day: 'numeric', month: 'short' }) => toDate(day).toLocaleDateString('fr-FR', options);
  function relativeDay(day) {
    if (day === today()) return "Aujourd'hui";
    if (day === addDays(today(), -1)) return 'Hier';
    if (day === addDays(today(), 1)) return 'Demain';
    return formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  // ---------- ACTIONS ----------
  // Un seul écouteur par type d'événement ; le HTML désigne l'action par son nom :
  // data-act (clic), data-submit (formulaire), data-input et data-change (saisie).
  const handlers = {};
  function on(actions) { Object.assign(handlers, actions); }

  async function dispatch(name, args, el, event) {
    if (!handlers[name]) return;
    try {
      await handlers[name](args, el, event);
    } catch (e) {
      console.error(e);
      toast(e.message || 'Une erreur est survenue', 'error');
    }
  }

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-act]');
    if (!el || el.disabled) return;
    event.preventDefault();
    dispatch(el.dataset.act, el.dataset, el, event);
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target.closest('[data-submit]');
    if (!form) return;
    event.preventDefault();
    const buttons = form.querySelectorAll('button[type="submit"], button:not([type])');
    if ([...buttons].some((b) => b.disabled)) return;
    buttons.forEach((b) => { b.disabled = true; });
    await dispatch(form.dataset.submit, Object.fromEntries(new FormData(form)), form, event);
    buttons.forEach((b) => { b.disabled = false; });
  });

  for (const type of ['input', 'change']) {
    document.addEventListener(type, (event) => {
      const el = event.target.closest(`[data-${type}]`);
      if (el) dispatch(el.dataset[type], el.dataset, el, event);
    });
  }

  // Une photo de produit introuvable laisse la place à son icône
  document.addEventListener('error', (event) => {
    if (event.target.matches && event.target.matches('.thumb img')) event.target.remove();
  }, true);

  // ---------- FENÊTRES ----------
  function modal(title, content, { onClose, wide = false } = {}) {
    const dialog = document.createElement('dialog');
    dialog.className = wide ? 'sheet sheet-wide' : 'sheet';
    setHtml(dialog, html`
      <header class="sheet-head">
        <h2>${title}</h2>
        <button type="button" class="icon-btn" data-act="ui:close" aria-label="Fermer">${icon('close')}</button>
      </header>
      <div class="sheet-body">${content}</div>`);
    dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (onClose) onClose();
    });
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
  }

  const topModal = () => [...document.querySelectorAll('dialog[open]')].pop();
  function closeModal() { const top = topModal(); if (top) top.close(); }
  function closeAllModals() { [...document.querySelectorAll('dialog[open]')].reverse().forEach((d) => d.close()); }

  function confirm(title, message, action = 'Confirmer', danger = true) {
    return new Promise((resolve) => {
      let answer = false;
      const dialog = modal(title, html`
        <p class="muted">${message}</p>
        <div class="sheet-actions">
          <button type="button" class="btn" data-answer="no">Annuler</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-answer="yes">${action}</button>
        </div>`, { onClose: () => resolve(answer) });
      dialog.addEventListener('click', (event) => {
        const button = event.target.closest('[data-answer]');
        if (!button) return;
        answer = button.dataset.answer === 'yes';
        dialog.close();
      });
    });
  }

  on({ 'ui:close': (args, el) => el.closest('dialog').close() });

  // ---------- MESSAGES ----------
  let toastTimer = null;
  function toast(message, type = 'ok') {
    const el = document.getElementById('toast');
    setHtml(el, html`${icon(type === 'error' ? 'warning' : 'check')}<span>${message}</span>`);
    el.classList.toggle('toast-error', type === 'error');
    // Repasse au-dessus d'une fenêtre ouverte
    if (el.hidePopover) { if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (el.hidePopover) el.hidePopover(); }, 3200);
  }

  // ---------- VUE COURANTE ----------
  // Chaque page demande un jeton : si l'utilisateur a changé de page pendant
  // le chargement, l'ancienne réponse n'écrase pas la nouvelle page.
  let viewToken = 0;
  let viewName = '';
  async function view(name, load, draw) {
    const token = ++viewToken;
    const container = document.getElementById('view');
    if (name !== viewName) {
      setHtml(container, html`<div class="loading" role="status">Chargement…</div>`);
      window.scrollTo(0, 0);
    }
    viewName = name;
    try {
      const data = await load();
      if (token !== viewToken) return;
      setHtml(container, draw(data));
      container.querySelectorAll('[data-mount]').forEach((el) => handlers[el.dataset.mount](el, data));
    } catch (e) {
      if (token !== viewToken) return;
      console.error(e);
      setHtml(container, html`
        <div class="empty">
          <h2>Impossible de charger la page</h2>
          <p>${e.message}</p>
          <button type="button" class="btn btn-primary" data-act="app:reload">Réessayer</button>
        </div>`);
    }
  }
  function resetView() { viewToken++; viewName = ''; document.getElementById('view').innerHTML = ''; }

  // ---------- PHOTOS ----------
  // Redessine une photo avant l'envoi, au plus à `maxSide` pixels. Seuls les pixels sont gardés :
  // les informations cachées du fichier, dont le lieu de la prise de vue, ne quittent pas l'appareil.
  async function redraw(file, maxSide, square = false) {
    const image = await createImageBitmap(file).catch(() => { throw new Error('Cette image ne peut pas être lue'); });
    const side = Math.min(image.width, image.height);
    const [width, height] = square ? [side, side] : [image.width, image.height];
    const scale = Math.min(1, maxSide / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d').drawImage(image, (image.width - width) / 2, (image.height - height) / 2, width, height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  // ---------- FICHIERS ----------
  async function saveFile(file) {
    // Agoge installé sur iPhone : seul le menu de partage permet d'enregistrer un fichier
    if (navigator.standalone && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file] }).catch((e) => { if (e.name !== 'AbortError') throw e; });
      return;
    }
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60 * 1000);
  }

  // ---------- COMPOSANTS ----------
  function goalState(value, goal) {
    if (!(goal > 0)) return '';
    const ratio = value / goal;
    if (ratio > 1.15) return 'is-over';
    if (ratio > 1.02) return 'is-warn';
    return ratio >= 0.9 ? 'is-ok' : '';
  }

  function calorieRing(value, goal) {
    const radius = 54;
    const length = 2 * Math.PI * radius;
    const ratio = goal > 0 ? Math.min(1, value / goal) : 0;
    const left = goal > 0 ? goal - value : null;
    return html`
      <div class="ring ${goalState(value, goal)}">
        <svg viewBox="0 0 128 128" aria-hidden="true">
          <circle class="ring-track" cx="64" cy="64" r="${radius}"></circle>
          <circle class="ring-value" cx="64" cy="64" r="${radius}"
            stroke-dasharray="${(length * ratio).toFixed(1)} ${length.toFixed(1)}"></circle>
        </svg>
        <div class="ring-text">
          <strong>${num(left === null ? value : Math.abs(left))}</strong>
          <span>${left === null ? 'kcal' : left >= 0 ? 'kcal restantes' : 'kcal en trop'}</span>
        </div>
      </div>`;
  }

  function macroBar(label, value, goal, kind) {
    const percent = goal > 0 ? Math.min(100, (value / goal) * 100) : 0;
    return html`
      <div class="macro macro-${kind} ${goalState(value, goal)}">
        <div class="macro-head"><span>${label}</span><span><b>${num(value)}</b>${goal > 0 ? ` / ${num(goal)}` : ''} g</span></div>
        <div class="bar"><i style="width:${percent.toFixed(1)}%"></i></div>
      </div>`;
  }

  const daySummary = (totals, goal) => html`
    <div class="day-summary">
      ${calorieRing(totals.calories, goal && goal.calories)}
      <div class="macros">
        <p class="day-eaten"><b>${num(totals.calories)}</b>${goal && goal.calories > 0 ? ` / ${num(goal.calories)} kcal` : ' kcal mangées'}</p>
        ${macroBar('Protéines', totals.proteins, goal && goal.proteins, 'p')}
        ${macroBar('Glucides', totals.carbs, goal && goal.carbs, 'c')}
        ${macroBar('Lipides', totals.fats, goal && goal.fats, 'f')}
      </div>
    </div>`;

  const waterPanel = (water, date) => html`
    <section class="panel water">
      <div class="panel-head">
        <h2>Eau</h2>
        <button type="button" class="link" data-act="water:goal" data-goal="${water.goal_ml}">Objectif ${num(water.goal_ml / 1000, 2)} l</button>
      </div>
      <p class="water-total"><strong>${num(water.total_ml / 1000, 2)}</strong> l</p>
      <div class="bar bar-water"><i style="width:${Math.min(100, (water.total_ml / water.goal_ml) * 100).toFixed(1)}%"></i></div>
      <div class="chips">
        ${[250, 500].map((ml) => html`<button type="button" class="chip" data-act="water:add" data-ml="${ml}" data-date="${date}">+ ${ml} ml</button>`)}
        ${water.entries.length ? html`<button type="button" class="chip chip-quiet" data-act="water:undo" data-id="${water.entries[0].id}">Annuler le dernier</button>` : ''}
      </div>
    </section>`;

  return {
    html, icon, setHtml, num, parse,
    today, iso, addDays, formatDate, relativeDay,
    on, modal, topModal, closeModal, closeAllModals, confirm, toast, redraw, saveFile,
    view, resetView,
    calorieRing, macroBar, daySummary, waterPanel
  };
})();

window.UI = UI;
