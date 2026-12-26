/* ============================================
   AGOGE - Profil
   ============================================ */
const ProfilePage = (() => {
  const { html, icon, num, parse, on, toast } = UI;

  const GOALS = { prise_masse: 'Prise de masse', seche: 'Sèche', maintien: 'Maintien', force: 'Force' };

  const options = (choices, current) => Object.entries(choices)
    .map(([id, label]) => html`<option value="${id}" ${id === (current || '') ? html`selected` : ''}>${label}</option>`);

  function createdAt(value) {
    const date = new Date(String(value || '').replace(' ', 'T'));
    return Number.isNaN(date.getTime()) ? '' : `Membre depuis ${date.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`;
  }

  let email = '';

  function draw(profile) {
    email = profile.email;
    const name = profile.first_name || profile.name;
    const sex = ['female', 'F', 'femme'].includes(profile.sex) ? 'female' : ['male', 'M', 'homme'].includes(profile.sex) ? 'male' : '';
    return html`
      <header class="profile-head">
        <button type="button" class="avatar" data-act="profile:photo" aria-label="Changer la photo de profil">
          ${profile.photo ? html`<img src="${profile.photo}" alt="">` : html`<span>${String(name || '?')[0].toUpperCase()}</span>`}
          <i>${icon('camera')}</i>
        </button>
        <div>
          <h1>${name}</h1>
          <p class="muted">${[GOALS[profile.goal], createdAt(profile.created_at)].filter(Boolean).join(' · ')}</p>
        </div>
      </header>
      <dl class="stats">
        <div><dt>Poids</dt><dd><b>${num(profile.current_weight, 1)}</b> kg</dd></div>
        <div><dt>Taille</dt><dd><b>${num(profile.height)}</b> cm</dd></div>
        <div><dt>IMC</dt><dd><b>${num(profile.imc, 1)}</b></dd></div>
        <div><dt>Objectif</dt><dd><b>${profile.goals && profile.goals.calories > 0 ? num(profile.goals.calories) : '–'}</b> kcal</dd></div>
      </dl>
      <div class="columns columns-even">
        <section class="panel">
          <div class="panel-head"><h2>Mes informations</h2></div>
          <form class="stack" data-submit="profile:save">
            <div class="field-row">
              <label class="field">Nom ou pseudo<input type="text" name="name" required maxlength="255" value="${profile.name}"></label>
              <label class="field">Prénom<input type="text" name="first_name" maxlength="255" value="${profile.first_name}"></label>
            </div>
            <div class="field-row">
              <label class="field">Âge<input type="number" name="age" min="10" max="120" inputmode="numeric" value="${profile.age}"></label>
              <label class="field">Taille (cm)<input type="number" name="height" min="100" max="250" inputmode="numeric" value="${profile.height}"></label>
            </div>
            <div class="field-row">
              <label class="field">Sexe<select name="sex">${options({ '': 'Non précisé', male: 'Homme', female: 'Femme' }, sex)}</select></label>
              <label class="field">Objectif<select name="goal">${options(GOALS, profile.goal)}</select></label>
            </div>
            <button type="submit" class="btn btn-primary">Enregistrer</button>
          </form>
        </section>
        <div>
          <section class="panel">
            <div class="panel-head"><h2>Apparence</h2></div>
            <div class="themes" role="radiogroup" aria-label="Thème">
              ${ThemeManager.THEMES.map((t) => html`
                <button type="button" class="theme" role="radio" aria-checked="${t.id === ThemeManager.getCurrent() ? 'true' : 'false'}" data-act="profile:theme" data-id="${t.id}">
                  <span class="swatch" style="background:linear-gradient(115deg, ${t.swatch[0]} 58%, ${t.swatch[1]} 58.5%)"></span>
                  <b>${t.label}</b><small>${t.desc}</small>
                </button>`)}
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>Coach</h2></div>
            <p class="muted">Relie-toi à ton coach, ou entraîne quelqu'un : séances, objectifs, repas et discussion privée.</p>
            <div class="account-actions">
              <a class="btn" href="#/coach">${icon('chat')} Ouvrir l'espace coach</a>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>Rappels</h2></div>
            <p class="muted">Une notification pour ta séance, tes repas, ta pesée ou ton eau.</p>
            <div class="account-actions">
              <button type="button" class="btn" data-act="reminders:open">${icon('bell')} Régler les rappels</button>
            </div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>Compte</h2></div>
            <p class="muted">${profile.email}</p>
            <div class="account-actions">
              <button type="button" class="btn" data-act="profile:password">Changer le mot de passe</button>
              <button type="button" class="btn" data-act="profile:export">${icon('download')} Télécharger mes données</button>
              <button type="button" class="btn" data-act="profile:logout">${icon('logout')} Se déconnecter</button>
            </div>
          </section>
        </div>
      </div>`;
  }

  async function download(name, type) {
    const filename = `agoge-${name}-${UI.today()}.${type}`;
    const blob = await API.exportFile(name);
    await UI.saveFile(new File([blob], filename, { type: blob.type }));
  }

  on({
    'profile:export': () => UI.modal('Télécharger mes données', html`
      <div class="stack">
        <p class="muted">Les tableaux s'ouvrent dans Excel ou LibreOffice.</p>
        <button type="button" class="btn btn-block" data-act="profile:download" data-name="seances" data-type="csv">Séances (tableau)</button>
        <button type="button" class="btn btn-block" data-act="profile:download" data-name="repas" data-type="csv">Repas (tableau)</button>
        <button type="button" class="btn btn-block" data-act="profile:download" data-name="poids" data-type="csv">Poids (tableau)</button>
        <button type="button" class="btn btn-block" data-act="profile:download" data-name="tout" data-type="json">Tout, avec les photos (JSON)</button>
      </div>`),
    'profile:download': ({ name, type }) => download(name, type),
    'profile:save': async (data) => {
      await API.updateProfile({ ...data, name: data.name.trim(), first_name: data.first_name.trim(), age: parse(data.age), height: parse(data.height) });
      toast('Profil enregistré');
      return App.refresh();
    },
    'profile:theme': async ({ id }, el) => {
      ThemeManager.apply(id);
      el.parentElement.querySelectorAll('.theme').forEach((b) => b.setAttribute('aria-checked', b === el ? 'true' : 'false'));
      await API.updateProfile({ theme: id });
    },
    'profile:photo': () => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async () => {
        try {
          await API.updateProfile({ photo: (await UI.redraw(input.files[0], 320, true)).toDataURL('image/jpeg', 0.86) });
          toast('Photo mise à jour');
          App.refresh();
        } catch (e) {
          toast(e.message, 'error');
        }
      });
      input.click();
    },
    'profile:password': () => UI.modal('Changer le mot de passe', html`
      <form class="stack" data-submit="profile:save-password">
        <input type="text" name="username" autocomplete="username" value="${email}" hidden>
        <label class="field">Mot de passe actuel<input type="password" name="current_password" required autocomplete="current-password"></label>
        <label class="field">Nouveau mot de passe
          <input type="password" name="password" required minlength="10" autocomplete="new-password">
          <span class="hint">10 caractères minimum, avec une lettre et un chiffre</span>
        </label>
        <label class="field">Confirme le nouveau mot de passe<input type="password" name="password_confirm" required minlength="10" autocomplete="new-password"></label>
        <p class="muted">Tes autres appareils seront déconnectés.</p>
        <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
      </form>`),
    'profile:save-password': async ({ current_password, password, password_confirm }) => {
      if (password !== password_confirm) return toast('Les mots de passe ne correspondent pas', 'error');
      // La clé de discussion suit le nouveau mot de passe : aucun message n'est perdu
      const chat_key = await ChatKeys.forNewPassword(current_password, password);
      await API.changePassword({ current_password, password, ...(chat_key ? { chat_key } : {}) });
      Reminders.sync().catch(() => {});
      UI.closeAllModals();
      return toast('Mot de passe changé');
    },
    'profile:logout': async () => {
      const message = await ChatKeys.isActive() ? html`Tes données restent enregistrées sur ton compte, mais la clé de tes messages avec ton coach ou tes athlètes sera effacée de cet appareil.
        Ils reviendront en te reconnectant avec ton mot de passe. Si tu l'oublies, il te faudra ton code de secours.
        <button type="button" class="link" data-answer="no" data-act="keys:new-code">Créer un nouveau code</button>`
        : 'Tes données restent enregistrées sur ton compte.';
      if (!(await UI.confirm('Se déconnecter ?', message, 'Se déconnecter', false))) return;
      await ChatKeys.forget().catch(() => {});
      await Reminders.unsubscribe().catch(() => {});
      API.setToken(null);
      await IDB.clearCache().catch(() => {});
      window.dispatchEvent(new CustomEvent('agoge:logout'));
    }
  });

  return { render: () => UI.view('profil', () => API.profile(UI.today()), draw) };
})();

window.ProfilePage = ProfilePage;
