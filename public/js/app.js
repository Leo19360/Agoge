/* ============================================
   AGOGE - Démarrage, connexion et navigation
   Adresses : #/accueil, #/seances, #/seances/12, #/progression, #/alimentation, #/physique, #/profil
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
    profil: () => ProfilePage.render()
  };

  function currentRoute() {
    const [name, param] = location.hash.replace(/^#\/?/, '').split('/');
    return ROUTES[name] ? { name, param } : { name: 'accueil' };
  }

  function renderRoute() {
    if ($('app').hidden) return;
    UI.closeAllModals();
    const { name, param } = currentRoute();
    const section = name === 'progression' ? 'seances' : name;
    document.querySelectorAll('.nav a').forEach((link) => {
      if (link.hash === `#/${section}`) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    ROUTES[name](param && Number(param));
  }

  function navigate(path) {
    if (location.hash === `#/${path}`) renderRoute();
    else location.hash = `#/${path}`;
  }

  // Recharge les données de la page affichée, sans fermer ce que l'utilisateur est en train de faire
  function refresh() {
    const { name, param } = currentRoute();
    return ROUTES[name](param && Number(param));
  }

  // ---------- CONNEXION ----------
  function showAuth() {
    UI.closeAllModals();
    UI.resetView();
    SessionsPage.stopRest();
    $('app').hidden = true;
    $('auth-screen').hidden = false;
  }

  function showApp(user) {
    if (user && user.theme) ThemeManager.apply(user.theme);
    $('auth-screen').hidden = true;
    $('app').hidden = false;
    renderRoute();
    sync();
  }

  function setupAuth() {
    document.querySelectorAll('[data-auth]').forEach((button) => {
      button.addEventListener('click', () => {
        $('login-form').hidden = button.dataset.auth !== 'login';
        $('register-form').hidden = button.dataset.auth !== 'register';
      });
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
        showApp(user);
      } catch (e) {
        error.textContent = e.message;
        error.hidden = false;
      }
      button.disabled = false;
    });

    bind($('login-form'), (data) => API.login(data));
    bind($('register-form'), (data) => {
      if (data.password !== data.password_confirm) throw new Error('Les mots de passe ne correspondent pas');
      return API.register(data);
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
    window.addEventListener('hashchange', renderRoute);
    window.addEventListener('agoge:logout', showAuth);
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch((e) => console.warn('Mode hors ligne indisponible :', e.message));
    }

    // Raccourcis de l'application installée : /?route=alimentation
    const shortcut = new URLSearchParams(location.search).get('route');
    if (ROUTES[shortcut]) history.replaceState(null, '', `/#/${shortcut}`);

    if (!API.getToken()) return showAuth();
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
