/* ============================================
   AGOGE - Client API + file d'attente hors ligne
   ============================================ */
const API = (() => {
  // À définir seulement si l'API est hébergée ailleurs que le site
  const BASE = String(window.__AGOGE_API_URL__ || '').replace(/\/$/, '');
  const TOKEN_KEY = 'agoge_token';

  const getToken = () => localStorage.getItem(TOKEN_KEY);
  function setToken(token) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  // Identifiant du compte connecté : cache et file d'attente ne se mélangent pas entre comptes
  function accountId() {
    try { return JSON.parse(atob(getToken().split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).id; } catch (e) { return null; }
  }

  class ApiError extends Error {
    constructor(message, status) { super(message); this.status = status; }
  }

  async function send(path, { method = 'GET', body, as } = {}) {
    const headers = {};
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const isForm = body instanceof FormData;
    if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
    let res;
    try {
      res = await fetch(BASE + path, { method, headers, body: isForm || body === undefined ? body : JSON.stringify(body) });
    } catch (e) {
      throw new ApiError('Pas de connexion au serveur', 0);
    }
    if (res.ok && as === 'blob') return res.blob();
    const data = await res.json().catch(() => null);
    if (res.ok) return data;
    if (res.status === 401 && token) {
      setToken(null);
      window.dispatchEvent(new CustomEvent('agoge:logout'));
      throw new ApiError('Session expirée, reconnecte-toi', 401);
    }
    throw new ApiError((data && data.error) || 'Erreur du serveur', res.status);
  }

  // Lecture : réseau d'abord, dernière version connue si le serveur est injoignable
  async function get(path, cachePath = path) {
    const key = `${accountId()}:${cachePath}`;
    try {
      const data = await send(path);
      IDB.cacheSet(key, data).catch(() => {});
      return data;
    } catch (e) {
      if (e.status !== 0) throw e;
      const cached = await IDB.cacheGet(key).catch(() => null);
      if (cached) return cached;
      throw e;
    }
  }

  // Écriture : sans réseau, l'action est gardée et rejouée plus tard (résultat : { queued: true })
  async function write(method, path, body) {
    try {
      return await send(path, { method, body });
    } catch (e) {
      if (e.status !== 0) throw e;
      await IDB.enqueue({ user: accountId(), method, path, body });
      return { queued: true };
    }
  }

  let syncing = false;
  async function syncNow() {
    if (syncing || !getToken()) return 0;
    syncing = true;
    let synced = 0;
    try {
      for (const { key, payload } of await IDB.getQueue()) {
        if (!payload || payload.user !== accountId()) continue;
        try {
          await send(payload.path, payload);
          synced++;
        } catch (e) {
          if (e.status === 0 || e.status === 401 || e.status >= 500) break;
          console.warn('Action hors ligne refusée par le serveur :', payload.path, e.message);
        }
        await IDB.removeFromQueue(key);
      }
    } finally {
      syncing = false;
    }
    return synced;
  }

  async function authenticate(path, body) {
    setToken(null);
    const result = await send(path, { method: 'POST', body });
    setToken(result.token);
    return result.user;
  }

  return {
    getToken, setToken, accountId, syncNow,
    login: (data) => authenticate('/api/auth/login', data),
    register: (data) => authenticate('/api/auth/register', data),
    profile: (date) => get(`/api/auth/profile${date ? `?date=${date}` : ''}`, '/api/auth/profile'),
    authOptions: () => send('/api/auth/options'),
    forgotPassword: (email) => send('/api/auth/forgot', { method: 'POST', body: { email } }),
    resetPassword: (token, password) => authenticate('/api/auth/reset', { token, password }),
    // Les autres appareils sont déconnectés ; celui-ci reçoit un nouveau jeton
    changePassword: async (data) => setToken((await send('/api/auth/password', { method: 'PUT', body: data })).token),
    updateProfile: (data) => send('/api/auth/profile', { method: 'PUT', body: data }),
    exportFile: (name) => send(`/api/export/${name}`, { as: 'blob' }),

    sessions: {
      list: () => get('/api/sessions'),
      get: (id) => get(`/api/sessions/${id}`),
      library: () => get('/api/sessions/library'),
      progress: () => get('/api/sessions/progress'),
      create: (data) => send('/api/sessions', { method: 'POST', body: data }),
      update: (id, data) => send(`/api/sessions/${id}`, { method: 'PUT', body: data }),
      remove: (id) => send(`/api/sessions/${id}`, { method: 'DELETE' }),
      reset: (id) => send(`/api/sessions/${id}/reset`, { method: 'POST', body: {} }),
      complete: (id, date) => send(`/api/sessions/${id}/complete`, { method: 'POST', body: { date } }),
      updateExercise: (id, data) => write('PUT', `/api/sessions/exercises/${id}`, data),
      updateSet: (id, data) => write('PUT', `/api/sessions/sets/${id}`, data)
    },

    nutrition: {
      entries: (date) => get(`/api/nutrition/entries?date=${date}`),
      addEntry: (data) => write('POST', '/api/nutrition/entries', data),
      updateEntry: (id, data) => write('PUT', `/api/nutrition/entries/${id}`, data),
      removeEntry: (id) => write('DELETE', `/api/nutrition/entries/${id}`),
      setGoals: (data) => send('/api/nutrition/goals', { method: 'PUT', body: data }),
      stats: (date) => get(`/api/nutrition/stats?date=${date}`),
      recent: () => get('/api/nutrition/recent'),
      quickSearch: (query) => get(`/api/nutrition/search?scope=quick&q=${encodeURIComponent(query)}`),
      search: (query) => get(`/api/nutrition/search?q=${encodeURIComponent(query)}`),
      barcode: (code) => get(`/api/nutrition/barcode/${encodeURIComponent(code)}`),
      recipes: () => get('/api/nutrition/recipes'),
      createRecipe: (data) => send('/api/nutrition/recipes', { method: 'POST', body: data }),
      removeRecipe: (id) => send(`/api/nutrition/recipes/${id}`, { method: 'DELETE' }),
      addRecipe: (id, data) => write('POST', `/api/nutrition/recipes/${id}/add`, data),
      water: (date) => get(`/api/nutrition/water?date=${date}`),
      addWater: (data) => write('POST', '/api/nutrition/water', data),
      removeWater: (id) => write('DELETE', `/api/nutrition/water/${id}`),
      setWaterGoal: (goal_ml) => send('/api/nutrition/water-goal', { method: 'PUT', body: { goal_ml } })
    },

    meals: {
      list: () => get('/api/meals'),
      create: (data) => send('/api/meals', { method: 'POST', body: data }),
      import: (data) => send('/api/meals/import', { method: 'POST', body: data }),
      remove: (id) => send(`/api/meals/${id}`, { method: 'DELETE' }),
      add: (id, data) => write('POST', `/api/meals/${id}/add`, data),
      copy: (data) => write('POST', '/api/meals/copy', data)
    },

    // Jamais de cache ni de file d'attente ici : rien de la discussion ne reste en clair dans l'appareil
    coach: {
      overview: (date) => send(`/api/coach?date=${date}`),
      unread: () => send('/api/coach/unread'),
      invite: () => send('/api/coach/invites', { method: 'POST', body: {} }),
      dropInvite: (id) => send(`/api/coach/invites/${id}`, { method: 'DELETE' }),
      checkCode: (code) => send('/api/coach/invites/check', { method: 'POST', body: { code } }),
      accept: (code) => send('/api/coach/invites/accept', { method: 'POST', body: { code } }),
      cut: (id) => send(`/api/coach/links/${id}`, { method: 'DELETE' }),
      messages: (id, options) => send(`/api/coach/links/${id}/messages?${new URLSearchParams(options)}`),
      send: (id, data) => send(`/api/coach/links/${id}/messages`, { method: 'POST', body: data }),
      attachment: (id, message) => send(`/api/coach/links/${id}/messages/${message}/attachment`),
      withdraw: (id, message) => send(`/api/coach/links/${id}/messages/${message}`, { method: 'DELETE' }),
      read: (id, message) => send(`/api/coach/links/${id}/read`, { method: 'PUT', body: { message } }),
      goals: () => send('/api/coach/goals'),
      addGoals: (data) => send('/api/coach/goals', { method: 'PUT', body: data }),
      dropGoals: () => send('/api/coach/goals', { method: 'DELETE' }),
      setDay: (data) => send('/api/coach/day', { method: 'PUT', body: data }),
      addWorkout: (data) => send('/api/coach/workouts', { method: 'POST', body: data }),
      keys: {
        get: () => send('/api/coach/keys'),
        check: (password) => send('/api/coach/keys/check', { method: 'POST', body: { password } }),
        create: (data) => send('/api/coach/keys', { method: 'POST', body: data }),
        setPassword: (data) => send('/api/coach/keys/password', { method: 'PUT', body: data }),
        setRecovery: (data) => send('/api/coach/keys/recovery', { method: 'PUT', body: data })
      }
    },

    reminders: {
      get: () => send('/api/reminders'),
      save: (data) => send('/api/reminders', { method: 'PUT', body: data }),
      subscribe: ({ endpoint, keys }) => send('/api/reminders/subscribe', { method: 'POST', body: { endpoint, keys } }),
      unsubscribe: (endpoint) => send('/api/reminders/unsubscribe', { method: 'POST', body: { endpoint } }),
      test: () => send('/api/reminders/test', { method: 'POST', body: {} })
    },

    body: {
      weight: () => get('/api/body/weight'),
      addWeight: (data) => write('POST', '/api/body/weight', data),
      removeWeight: (id) => write('DELETE', `/api/body/weight/${id}`),
      measurements: () => get('/api/body/measurements'),
      addMeasurement: (data) => write('POST', '/api/body/measurements', data),
      removeMeasurement: (id) => write('DELETE', `/api/body/measurements/${id}`),
      photos: () => get('/api/body/photos'),
      uploadPhoto: (formData) => send('/api/body/photos', { method: 'POST', body: formData }),
      removePhoto: (id) => send(`/api/body/photos/${id}`, { method: 'DELETE' })
    }
  };
})();

window.API = API;
