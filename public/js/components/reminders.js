/* ============================================
   AGOGE - Rappels sur cet appareil
   ============================================ */
const Reminders = (() => {
  const { html, on, toast } = UI;

  const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
  const INTERVALS = { 60: 'toutes les heures', 120: 'toutes les 2 heures', 180: 'toutes les 3 heures' };
  const KINDS = ['workout', 'meal', 'weigh', 'hydration'];

  let publicKey = '';

  // Pourquoi cet appareil ne peut pas recevoir de rappel (vide si tout va bien)
  function obstacle() {
    if (!window.isSecureContext) return 'Les rappels demandent que le site soit ouvert en https.';
    if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) {
      const apple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1); // iPad se présente comme un Mac
      return apple
        ? "Sur iPhone et iPad, ajoute d'abord Agoge à l'écran d'accueil : bouton Partager de Safari, puis « Sur l'écran d'accueil ». Ouvre-le ensuite depuis son icône et reviens ici."
        : 'Ce navigateur ne sait pas recevoir de rappel.';
    }
    if (Notification.permission === 'denied') return 'Les notifications sont bloquées pour ce site. Autorise-les dans les réglages du navigateur, puis reviens ici.';
    return '';
  }

  const currentSubscription = async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return registration && registration.pushManager ? registration.pushManager.getSubscription() : null;
  };

  const toBytes = (base64url) => Uint8Array.from(atob(base64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  async function subscribe() {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Rappels enregistrés, mais les notifications ne sont pas autorisées sur cet appareil');
    const { pushManager } = await navigator.serviceWorker.ready;
    const options = { userVisibleOnly: true, applicationServerKey: toBytes(publicKey) };
    let subscription;
    try {
      subscription = await pushManager.subscribe(options);
    } catch (e) {
      // Abonnement laissé par une ancienne installation du serveur : on repart de zéro
      const old = await pushManager.getSubscription();
      if (!old) throw new Error('Rappels enregistrés, mais le service de notification du navigateur ne répond pas');
      await old.unsubscribe();
      subscription = await pushManager.subscribe(options);
    }
    await API.reminders.subscribe(subscription.toJSON());
  }

  async function unsubscribe() {
    const subscription = obstacle() ? null : await currentSubscription();
    if (!subscription) return;
    await API.reminders.unsubscribe(subscription.endpoint).catch(() => {});
    await subscription.unsubscribe();
  }

  // Le serveur oublie les appareils quand le mot de passe change : celui-ci se présente à nouveau
  async function sync() {
    const subscription = obstacle() ? null : await currentSubscription();
    if (subscription) await API.reminders.subscribe(subscription.toJSON());
  }

  const checked = (value) => (value ? html`checked` : '');
  const options = (entries, current) => entries.map(([id, label]) => html`<option value="${id}" ${String(id) === String(current) ? html`selected` : ''}>${label}</option>`);
  const timeField = (name, value, label) => html`<label class="field">${label}<input type="time" name="${name}" value="${value}"></label>`;

  const reminder = (kind, title, enabled, details) => html`
    <fieldset class="reminder">
      <label class="check"><input type="checkbox" name="${kind}_enabled" ${checked(enabled)}> <b>${title}</b></label>
      <div class="reminder-details">${details}</div>
    </fieldset>`;

  async function open() {
    const { settings: s, public_key } = await API.reminders.get();
    publicKey = public_key;
    const problem = obstacle();
    const subscribed = !problem && Boolean(await currentSubscription());
    const workoutDays = String(s.workout_days).split(',');

    UI.modal('Rappels', html`
      ${problem ? html`<p class="note">${problem}</p>` : ''}
      <form class="stack" data-submit="reminders:save">
        ${reminder('workout', 'Séance', s.workout_enabled, html`
          <div class="days" role="group" aria-label="Jours de séance">
            ${DAYS.map((day, i) => html`<label title="${day}"><input type="checkbox" name="workout_day_${i + 1}" aria-label="${day}" ${checked(workoutDays.includes(String(i + 1)))}><span>${day[0].toUpperCase()}</span></label>`)}
          </div>
          ${timeField('workout_time', s.workout_time, 'Heure')}`)}
        ${reminder('meal', 'Repas', s.meal_enabled, html`
          <p class="hint">Seulement si ton journal du jour est vide.</p>
          ${timeField('meal_time', s.meal_time, 'Heure')}`)}
        ${reminder('weigh', 'Pesée', s.weigh_enabled, html`
          <div class="field-row">
            <label class="field">Jour<select name="weigh_day">${options(DAYS.map((day, i) => [i + 1, day]), s.weigh_day)}</select></label>
            ${timeField('weigh_time', s.weigh_time, 'Heure')}
          </div>`)}
        ${reminder('hydration', 'Eau', s.hydration_enabled, html`
          <p class="hint">De 9 h à 20 h, jusqu'à ce que ton objectif soit atteint.</p>
          <label class="field">Fréquence<select name="hydration_interval">${options(Object.entries(INTERVALS), s.hydration_interval)}</select></label>`)}
        <button type="submit" class="btn btn-primary btn-block">Enregistrer</button>
        ${subscribed ? html`<button type="button" class="btn btn-block" data-act="reminders:test">Envoyer un essai</button>` : ''}
      </form>`);
  }

  on({
    'reminders:open': open,
    'reminders:save': async (data) => {
      const enabled = Object.fromEntries(KINDS.map((kind) => [`${kind}_enabled`, Boolean(data[`${kind}_enabled`])]));
      const days = DAYS.map((_, i) => i + 1).filter((day) => data[`workout_day_${day}`]);
      if (enabled.workout_enabled && !days.length) return toast('Choisis au moins un jour de séance', 'error');
      const { workout_time, meal_time, weigh_time, weigh_day, hydration_interval } = data;
      const wanted = Object.values(enabled).some(Boolean);
      const problem = obstacle();
      // La demande d'autorisation doit suivre le clic sans attendre : les navigateurs la refusent sinon
      const subscribed = wanted && !problem ? subscribe().then(() => null, (e) => e) : null;

      await API.reminders.save({
        ...enabled, workout_time, meal_time, weigh_time, weigh_day, hydration_interval, workout_days: days.join(','),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Paris'
      });
      const failure = await subscribed;
      if (!wanted) await unsubscribe();
      UI.closeAllModals();
      if (failure) return toast(failure.message, 'error');
      if (wanted && problem) return toast('Rappels enregistrés, mais pas activés sur cet appareil', 'error');
      return toast(wanted ? 'Rappels activés sur cet appareil' : 'Rappels désactivés');
    },
    'reminders:test': async () => {
      await API.reminders.test();
      toast('Essai envoyé');
    }
  });

  return { sync, unsubscribe };
})();

window.Reminders = Reminders;
