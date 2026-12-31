/* ============================================
   AGOGE - Page de présentation
   Vue avant la connexion : à quoi sert le site, et comment l'installer.
   Les aperçus utilisent les vrais composants de l'application, avec des données d'exemple.
   ============================================ */
const WelcomePage = (() => {
  const { html, icon } = UI;

  // Dessins des boutons d'iOS, d'Android et de Chrome : absents de js/icons.js
  const glyph = (content) => html`<svg class="agoge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${content}</svg>`;
  const GLYPHS = {
    share: glyph(html`<path d="M12 15V3m0 0L8 7m4-4 4 4M7 11H5v10h14V11h-2"></path>`),
    addSquare: glyph(html`<rect x="3" y="3" width="18" height="18" rx="4"></rect><path d="M12 8v8m-4-4h8"></path>`),
    dots: glyph(html`<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="4"></path>`),
    dotsVertical: glyph(html`<path d="M12 5v.01M12 12v.01M12 19v.01" stroke-width="4"></path>`),
    screen: glyph(html`<rect x="2" y="4" width="20" height="13" rx="2"></rect><path d="M8 21h8M12 8v5m0 0-2-2m2 2 2-2"></path>`)
  };

  const DEVICES = [
    { id: 'iphone', label: 'iPhone', browser: 'Avec Safari', steps: [
      [GLYPHS.dots, 'Touche les trois points', "À droite de l'adresse. Sur un iPhone moins récent, passe à l'étape suivante."],
      [GLYPHS.share, 'Touche « Partager »', 'Le carré avec une flèche vers le haut.'],
      [GLYPHS.addSquare, "Choisis « Sur l'écran d'accueil »", 'Fais défiler la liste si tu ne le vois pas.'],
      [icon('check'), 'Touche « Ajouter »', "Laisse « Ouvrir comme app web » activé s'il apparaît."]
    ] },
    { id: 'android', label: 'Android', browser: 'Avec Chrome', steps: [
      [GLYPHS.dotsVertical, 'Touche les trois points', "En haut à droite, à côté de l'adresse."],
      [GLYPHS.addSquare, "Choisis « Ajouter à l'écran d'accueil »", "Selon le téléphone, c'est écrit « Installer l'application »."],
      [icon('check'), 'Confirme', "L'icône Agoge arrive avec tes autres applications."]
    ] },
    { id: 'pc', label: 'Ordinateur', browser: 'Avec Chrome ou Edge', steps: [
      [GLYPHS.screen, "Clique sur l'icône d'installation", "À droite dans la barre d'adresse."],
      [icon('check'), 'Clique sur « Installer »', "Agoge s'ouvre alors dans sa propre fenêtre."]
    ] }
  ];

  function currentDevice() {
    // Un iPad récent se présente comme un Mac, mais avec un écran tactile
    if (/iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)) return 'iphone';
    return /Android/.test(navigator.userAgent) ? 'android' : 'pc';
  }

  const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

  // ---------- APERÇUS ----------
  const set = (number, label, done) => html`<span class="set ${done ? 'is-done' : ''}"><small>S${number}</small>${label}</span>`;

  const phone = () => html`
    <div class="phone" aria-hidden="true" inert>
      <div class="phone-screen">
        <p class="brand"><span class="mark"></span><span class="wordmark">Agoge</span></p>
        <div class="hero">
          <p>Prochaine séance</p>
          <h2>Pecs et épaules</h2>
          <p>4 exercices, 14 séries</p>
          <span class="btn btn-primary">${icon('play')} Démarrer</span>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Régularité</h2></div>
          <p class="big-value"><strong>8</strong> jours d'affilée</p>
          <ol class="week">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((day) => html`<li class="is-done"><i>${icon('check')}</i><span>${day}</span></li>`)}</ol>
        </div>
        <div class="panel">
          <div class="panel-head"><h2>Poids</h2></div>
          <p class="big-value"><strong>77,2</strong> kg</p>
        </div>
      </div>
    </div>`;

  const workout = () => html`
    <h2 class="muscle">Pectoraux</h2>
    <div class="exercise">
      <h3>Développé couché</h3>
      <p class="muted">4 séries de 8 à 10, repos 1 min 30</p>
      <div class="sets">${set(1, '70 kg × 10', true)}${set(2, '70 kg × 9', true)}${set(3, '70 kg × 9', true)}${set(4, '70 kg × 8-10')}</div>
    </div>
    <div class="welcome-rest"><div class="bar"><i style="width:62%"></i></div><span>Repos</span><strong>0:56</strong></div>`;

  const food = () => html`
    <div class="panel-head"><h3>Aujourd'hui</h3><span class="muted">Objectif prise de masse</span></div>
    ${UI.daySummary({ calories: 1433, proteins: 115, carbs: 160, fats: 37 }, { calories: 2830, proteins: 140, carbs: 370, fats: 88 })}`;

  const body = () => html`
    <div class="panel-head"><h3>Poids</h3><span class="muted">+2 kg sur 30 jours</span></div>
    <div class="chart-box" data-welcome-chart></div>`;

  // Une demande de repas et la réponse du coach, comme dans la discussion
  const chat = () => html`
    <div class="feature-preview" aria-hidden="true" inert>
      <ul class="messages">
        <li class="message is-mine"><div class="bubble"><p class="bubble-title">${icon('bowlFood')} <b>Demande de repas</b></p><p>Une idée de dîner simple après la séance ?</p></div></li>
        <li class="message"><div class="bubble">
          <p class="bubble-title">${icon('star')} <b>Poulet, riz et brocoli</b></p>
          <ul class="bubble-rows">
            <li><span>Poulet blanc cuit</span><span>160 g</span></li>
            <li><span>Riz blanc cuit</span><span>250 g</span></li>
            <li><span>Brocoli cuit</span><span>150 g</span></li>
          </ul>
          <p class="muted">623 kcal · P 59, G 81, L 5</p>
          <span class="btn btn-small btn-primary">Ajouter</span>
        </div></li>
        <li class="message is-mine"><div class="bubble"><p>Parfait, merci coach.</p></div></li>
      </ul>
    </div>`;

  const COACHING = [
    { title: 'Tu es athlète', intro: "Tu décides de ce que ton coach voit.", items: [
      ['star', 'Demande des repas', "Ton coach t'en propose, tu les ajoutes à ton journal."],
      ['dumbbell', 'Envoie tes séances terminées', 'Charges et répétitions comprises.'],
      ['bowlFood', "Partage une journée d'alimentation", 'Avec tes calories et tes macros.'],
      ['weightScale', 'Montre ton évolution', 'Poids, mensurations et photos.']
    ] },
    { title: 'Tu es coach', intro: 'Invite tes athlètes avec un code.', items: [
      ['dumbbell', 'Envoie des séances', "L'athlète les retrouve avec les siennes, et reçoit tes modifications."],
      ['bowlFood', 'Propose des repas', 'Aliments, quantités et macros déjà calculées.'],
      ['sliders', 'Fixe les objectifs du jour', "Calories et macros, différents les jours de repos si tu veux."],
      ['camera', 'Échange messages et photos', 'Une discussion par athlète.']
    ] }
  ];

  const coaching = () => html`
    <section class="welcome-coach">
      <h2>Coach et athlète, reliés</h2>
      <p>Un code suffit pour relier deux comptes. Ensuite, tout se passe dans une discussion privée : ce que le coach envoie, l'athlète l'ajoute à son compte d'un geste.</p>
      <div class="coach-sides">
        ${COACHING.map((side) => html`
          <div class="coach-side">
            <h3>${side.title}</h3>
            <p class="muted">${side.intro}</p>
            <ul>${side.items.map(([name, title, detail]) => html`<li><i>${icon(name)}</i><div><b>${title}</b><span>${detail}</span></div></li>`)}</ul>
          </div>`)}
        ${chat()}
      </div>
      <p class="coach-lock">${icon('lock')} Messages et photos sont chiffrés : Agoge ne peut pas les lire.</p>
    </section>`;

  const FEATURES = [
    { title: 'Tes séances', preview: workout, text: "Crée tes programmes ou colle ceux de tes notes. Coche tes séries, le minuteur gère le repos, et tu retrouves tes charges de la dernière fois.", points: ['Programmes, cardio et minuteur', 'Progression exercice par exercice'] },
    { title: 'Tes repas', preview: food, text: "Cherche un aliment ou scanne son code-barres : calories, protéines, glucides et lipides se comptent tout seuls.", points: ['Objectifs calculés selon ton profil', "Recettes et suivi de l'eau"] },
    { title: 'Ton physique', preview: body, text: "Note ton poids et tes mensurations, ajoute des photos et compare-les. Tu vois ce qui change vraiment.", points: ['Courbe de poids', 'Photos avant / après'] }
  ];

  // ---------- PAGE ----------
  const page = () => html`
    <header class="welcome-top">
      <span class="brand"><span class="mark" aria-hidden="true"></span><span class="wordmark">Agoge</span></span>
      <a class="btn btn-small" href="#/connexion">Se connecter</a>
    </header>

    <section class="welcome-hero">
      <div>
        <h1><span>Tes séances, </span><span>tes repas, </span><span>ton physique</span></h1>
        <p>Agoge réunit tout ton suivi de musculation au même endroit, sur ton téléphone comme sur ton ordinateur.</p>
        <div class="welcome-actions">
          <a class="btn btn-primary" href="#/inscription">Créer mon compte</a>
          <button type="button" class="btn" data-welcome="install">${icon('download')} Installer Agoge</button>
        </div>
      </div>
      ${phone()}
    </section>

    <div class="welcome-features">
      ${FEATURES.map((f) => html`
        <section class="feature">
          <div class="feature-text">
            <h2>${f.title}</h2>
            <p>${f.text}</p>
            <ul>${f.points.map((point) => html`<li>${icon('check')} ${point}</li>`)}</ul>
          </div>
          <div class="feature-preview" aria-hidden="true" inert>${f.preview()}</div>
        </section>`)}
    </div>

    ${coaching()}

    <section class="welcome-install" id="welcome-install">
      <h2>Mets Agoge sur ton écran d'accueil</h2>
      <p>Rien à télécharger sur un store. Le site s'ouvre ensuite comme une application, en plein écran, et reste consultable sans réseau.</p>
      <button type="button" class="btn btn-primary" data-welcome="prompt" hidden>${icon('download')} Installer maintenant</button>
      <div class="chips" role="group" aria-label="Ton appareil">
        ${DEVICES.map((d) => html`<button type="button" class="chip" data-welcome="device" data-device="${d.id}">${d.label}</button>`)}
      </div>
      <div class="install-guides">
        ${DEVICES.map((d) => html`
          <div class="install-guide" data-guide="${d.id}">
            <h3>${d.label}</h3>
            <p class="muted">${d.browser}</p>
            <ol>${d.steps.map(([image, title, detail]) => html`<li><i>${image}</i><div><b>${title}</b><span>${detail}</span></div></li>`)}</ol>
          </div>`)}
      </div>
    </section>

    <section class="welcome-end">
      <span class="mark" aria-hidden="true"></span>
      <div>
        <h2>Prêt à commencer ?</h2>
        <p>À Sparte, l'agogé était l'entraînement qui formait les guerriers. Ici, c'est toi qui fixes le programme.</p>
        <a class="btn" href="#/inscription">Créer mon compte</a>
        <p>Déjà inscrit ? <a class="welcome-login" href="#/connexion">Se connecter</a></p>
        <p class="welcome-note">Les aperçus de cette page montrent des données d'exemple.</p>
      </div>
    </section>`;

  let root = null;
  let installPrompt = null; // Chrome et Edge permettent d'installer d'un seul bouton

  function updatePrompt() {
    if (root) root.querySelector('[data-welcome="prompt"]').hidden = !installPrompt;
  }

  function chooseDevice(id) {
    root.querySelectorAll('[data-device]').forEach((chip) => chip.setAttribute('aria-pressed', String(chip.dataset.device === id)));
    root.querySelectorAll('[data-guide]').forEach((guide) => guide.classList.toggle('is-chosen', guide.dataset.guide === id));
  }

  async function onClick(event) {
    const button = event.target.closest('[data-welcome]');
    if (!button) return;
    const action = button.dataset.welcome;
    if (action === 'device') chooseDevice(button.dataset.device);
    if (action === 'install') root.querySelector('#welcome-install').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (action === 'prompt' && installPrompt) {
      const prompt = installPrompt;
      installPrompt = null; // Le navigateur n'accepte de l'utiliser qu'une fois
      updatePrompt();
      await prompt.prompt();
    }
  }

  function render(el) {
    if (root) return;
    root = el;
    UI.setHtml(root, page());
    root.addEventListener('click', onClick);
    chooseDevice(currentDevice());
    updatePrompt();
    const weights = [75.2, 75.4, 75.3, 75.8, 76, 76.1, 76.5, 76.4, 76.9, 77.2];
    Charts.line(root.querySelector('[data-welcome-chart]'),
      weights.map((value, i) => ({ date: UI.addDays(UI.today(), (i - weights.length + 1) * 3), value })),
      { label: 'Exemple de courbe de poids', unit: 'kg' });
  }

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    installPrompt = event;
    updatePrompt();
  });
  window.addEventListener('appinstalled', () => { installPrompt = null; updatePrompt(); });

  return { render, isInstalled };
})();

window.WelcomePage = WelcomePage;
