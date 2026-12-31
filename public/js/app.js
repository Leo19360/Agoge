/* ============================================
   AGOGE - Démarrage, connexion et navigation
   Adresses : #/accueil, #/seances, #/seances/12, #/progression, #/alimentation, #/physique, #/profil,
   #/coach, #/coach/CODE (invitation), #/coach/chat/12
   Sans connexion : / (présentation), #/connexion, #/inscription
   ============================================ */
const App = (() => {
  const { on, toast } = UI;
  const $ = (id) => document.getElementById(id);

  const ROUTES = {
    accueil: () => HomePage.render(),
    seances: (id) => (id ? SessionsPage.open(id) : SessionsPage.render()),
    progression: () => SessionsPage.renderProgress(),
    alimentation: () => NutritionPage.render(),
    physique: () => BodyPage.render(),
    profil: () => ProfilePage.render(),
    coach: (param, id) => {
      if (param === 'chat' && Number(id)) return CoachPage.open(Number(id));
      // Le code ne sert qu'une fois : il quitte l'adresse, pour qu'actualiser la page ne le repropose pas
      if (param) history.replaceState(null, '', '#/coach');
      return CoachPage.render(param);
    }
  };

  function currentRoute() {
    const [name, param, extra] = location.hash.replace(/^#\/?/, '').split('/');
    if (name === 'coach') return { name, params: [param, extra] };
    return ROUTES[name] ? { name, params: [param && Number(param)] } : { name: 'accueil', params: [] };
  }

  function renderRoute() {
    if ($('app').hidden) return;
    UI.closeAllModals();
    const { name, params } = currentRoute();
    const section = name === 'progression' ? 'seances' : name;
    document.querySelectorAll('.nav a').forEach((link) => {
      if (link.hash === `#/${section}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    ROUTES[name](...params);
  }

  function navigate(path) {
    if (location.hash === `#/${path}`) renderRoute();
    else location.hash = `#/${path}`;
  }

  // Recharge les données de la page affichée, sans fermer ce que l'utilisateur est en train de faire
  function refresh() {
    const { name, params } = currentRoute();
    return ROUTES[name](...params);
  }

  // ---------- CONNEXION ----------
  const AUTH_FORMS = ['login', 'register', 'forgot', 'reset'];
  const resetToken = () => (location.hash.match(/^#\/mot-de-passe\/([0-9a-f]{64})$/) || [])[1];

  function showAuthForm(name) {
    for (const form of AUTH_FORMS) $(`${form}-form`).hidden = form !== name;
    if (name === 'login' && resetToken()) history.replaceState(null, '', '/');
  }

  // Sans connexion, on voit la présentation, même en se déconnectant depuis une autre page.
  // Un lien de coach (invitation, discussion) et l'application installée mènent droit à la connexion.
  const AUTH_ROUTES = { '#/connexion': 'login', '#/inscription': 'register' };
  const wantsWelcome = () => !WelcomePage.isInstalled() && !resetToken() && !AUTH_ROUTES[location.hash] && !location.hash.startsWith('#/coach/');

  function showAuth() {
    UI.closeAllModals();
    UI.resetView();
    SessionsPage.stopTimers();
    $('app').hidden = true;
    const welcome = wantsWelcome();
    $('welcome-screen').hidden = !welcome;
    $('auth-screen').hidden = welcome;
    $('auth-back').hidden = WelcomePage.isInstalled();
    window.scrollTo(0, 0);
    if (welcome) {
      history.replaceState(null, '', '/'); // L'adresse de la page quittée ne sert plus
      return WelcomePage.render($('welcome-screen'));
    }
    showAuthForm(resetToken() ? 'reset' : AUTH_ROUTES[location.hash] || 'login');
    API.authOptions().then((options) => { $('forgot-link').hidden = !options.password_reset; }).catch(() => {});
  }

  function showApp(user) {
    if (user && user.theme) ThemeManager.apply(user.theme);
    if (AUTH_ROUTES[location.hash]) history.replaceState(null, '', '#/accueil');
    $('welcome-screen').hidden = true;
    $('auth-screen').hidden = true;
    $('app').hidden = false;
    renderRoute();
    SessionsPage.resumeCardio();
    sync();
    Reminders.sync().catch(() => {});
    CoachPage.watch();
  }

  // Avec le mot de passe tapé, l'appareil retrouve la clé de discussion sans rien demander
  const openChat = (password) => { ChatKeys.login(password).catch((e) => console.warn('Clé de discussion :', e.message)); };

  function checkPasswords(data) {
    if (data.password !== data.password_confirm) throw new Error('Les mots de passe ne correspondent pas');
  }

  function setupAuth() {
    document.querySelectorAll('[data-auth]').forEach((button) => {
      button.addEventListener('click', () => showAuthForm(button.dataset.auth));
    });

    const bind = (form, action) => form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const error = form.querySelector('.form-error');
      const button = form.querySelector('[type="submit"]');
      error.hidden = true;
      button.disabled = true;
      try {
        const user = await action(Object.fromEntries(new FormData(form)));
        form.reset();
        if (user) showApp(user);
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      }
      button.disabled = false;
    });

    bind($('login-form'), async (data) => {
      const user = await API.login(data);
      openChat(data.password);
      return user;
    });
    bind($('register-form'), (data) => {
      checkPasswords(data);
      return API.register(data);
    });
    bind($('forgot-form'), async ({ email }) => {
      await API.forgotPassword(email);
      const message = $('forgot-form').querySelector('.form-ok');
      message.textContent = `Si un compte existe pour ${email}, le lien arrive dans quelques minutes. Regarde aussi dans tes spams.`;
      message.hidden = false;
    });
    bind($('reset-form'), async (data) => {
      checkPasswords(data);
      const user = await API.resetPassword(resetToken(), data.password);
      openChat(data.password);
      history.replaceState(null, '', '/');
      toast('Mot de passe changé');
      return user;
    });
  }

  // ---------- HORS LIGNE ----------
  async function sync() {
    const count = await API.syncNow().catch(() => 0);
    if (!count) return;
    toast(count > 1 ? `${count} actions synchronisées` : 'Action synchronisée');
    refresh();
  }

  function updateOnlineState() {
    $('offline-badge').hidden = navigator.onLine;
    if (navigator.onLine) sync();
  }

  on({ 'app:reload': () => renderRoute() });

  // ---------- DÉMARRAGE ----------
  async function init() {
    setupAuth();
    window.addEventListener('hashchange', () => (resetToken() || $('app').hidden ? showAuth() : renderRoute()));
    window.addEventListener('agoge:logout', showAuth);
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Mode hors ligne indisponible :', e.message));
    }

    // Raccourcis de l'application installée : /?route=alimentation
    const shortcut = new URLSearchParams(location.search).get('route');
    if (ROUTES[shortcut]) history.replaceState(null, '', `/#/${shortcut}`);

    if (!API.getToken() || resetToken()) return showAuth();
    try {
      showApp(await API.profile());
    } catch (e) {
      // 401 : l'écran de connexion est déjà affiché. Sinon, la page explique le problème.
      if (e.status !== 401) showApp(null);
    }
    updateOnlineState();
  }

  document.addEventListener('DOMContentLoaded', init);
  return { navigate, refresh };
})();

window.App = App;
