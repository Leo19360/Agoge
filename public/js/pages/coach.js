/* ============================================
   AGOGE - Coach et athlète : lien, clé de discussion, envois
   Le serveur ne lit rien : tout est chiffré ici avant l'envoi (js/chatCrypto.js, js/components/chatKeys.js).
   Rien de la discussion ne va dans le cache hors ligne.
   ============================================ */
const CoachPage = (() => {
  const { html, icon, num, parse, on, toast } = UI;

  let overview = null;   // liens et invitations
  let chat = null;       // discussion affichée
  let draft = null;      // repas en préparation
  let pendingCode = '';  // code de secours affiché, pas encore confirmé
  let afterOpen = null;  // envoi choisi sur la page Coaching, à préparer une fois la discussion ouverte

  const goal = (values) => `${num(values.calories)} kcal · P ${num(values.proteins)}, G ${num(values.carbs)}, L ${num(values.fats)}`;
  const plural = (count, word) => `${num(count)} ${word}${count > 1 ? 's' : ''}`;
  const MACROS = [['calories', 'Calories (kcal)'], ['proteins', 'Protéines (g)'], ['carbs', 'Glucides (g)'], ['fats', 'Lipides (g)']];
  const MEASURES = [['shoulders', 'Épaules'], ['chest', 'Poitrine'], ['arms', 'Bras'], ['waist', 'Taille'], ['hips', 'Hanches'], ['thighs', 'Cuisses']];

  // ---------- PAGE COACH ----------
  async function loadOverview() {
    if (!window.isSecureContext) throw new Error("L'espace coach demande que le site soit ouvert en https.");
    const [status, links] = await Promise.all([ChatKeys.status(), API.coach.overview(UI.today())]);
    overview = links;
    invited = links.invites.length > 0;
    if (!links.coach) return { status, ...links };
    const [all, { totals }] = await Promise.all([API.sessions.list(), API.nutrition.entries(UI.today())]);
    return { status, ...links, totals, sessions: all.filter((s) => s.coach_link_id === links.coach.id && Number(s.is_template)) };
  }

  function render(code) {
    afterOpen = null;
    refreshBadge();
    const page = UI.view('coach', loadOverview, draw);
    if (code) page.then(() => overview && checkCode(code)).catch((e) => toast(e.message, 'error'));
    return page;
  }

  const lastText = (link) => {
    if (link.unread) return `${plural(link.unread, 'message')} à lire`;
    if (!link.last_at) return 'Aucun message';
    return `Dernier message ${UI.relativeDay(UI.iso(new Date(link.last_at * 1000))).toLowerCase()} à ${time(link.last_at)}`;
  };

  const codeForm = () => html`
    <form class="code-form" data-submit="coach:check-code">
      <label class="field">Code envoyé par ton coach
        <input type="text" name="code" required maxlength="20" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCDE-FGHJK">
      </label>
      <button type="submit" class="btn">Voir qui m'invite</button>
    </form>`;

  // Compte relié à personne : les deux entrées, puis ce que la discussion apporte
  const doors = () => html`
    <div class="doors">
      <section class="door">
        <h2>J'ai un coach</h2>
        <p>Tape son code. Tu verras qui t'invite avant d'accepter.</p>
        ${codeForm()}
      </section>
      <section class="hero">
        <h2>Je suis coach</h2>
        <p>Crée un code et envoie-le à ton athlète. Il marche une fois, pendant 7 jours.</p>
        <button type="button" class="btn btn-primary" data-act="coach:invite">Inviter un athlète</button>
      </section>
    </div>`;

  const example = () => html`
    <section class="panel example">
      <div class="panel-head"><h2>Ce que vous partagez</h2><span class="badge">Exemple</span></div>
      <ol class="messages">
        <li class="message">
          <div class="bubble">${title('dumbbell', 'Push A')}
            <ul class="bubble-rows">
              <li><span>Développé couché</span><span>4 × 8 à 80 kg</span></li>
              <li><span>Développé incliné haltères</span><span>3 × 10 à 28 kg</span></li>
              <li><span>Extension triceps poulie</span><span>3 × 12</span></li>
            </ul></div>
          <p class="message-meta">Le coach envoie une séance</p>
        </li>
        <li class="message">
          <div class="bubble">${title('bowlFood', 'Objectifs du jour')}
            <ul class="bubble-rows">
              <li><span>Jour d'entraînement</span><span>${goal({ calories: 2900, proteins: 160, carbs: 385, fats: 80 })}</span></li>
              <li><span>Jour de repos</span><span>${goal({ calories: 2500, proteins: 160, carbs: 285, fats: 80 })}</span></li>
            </ul></div>
          <p class="message-meta">Il fixe les calories et les macros</p>
        </li>
        <li class="message is-mine">
          <div class="bubble">${title('dumbbell', 'Push A, terminée')}
            <ul class="bubble-rows"><li><span>Développé couché</span><span>8, 8, 8, 7 reps à 80 kg</span></li></ul>
            <p class="bubble-text">Dernière série très dure !</p></div>
          <p class="message-meta">L'athlète choisit ce qu'il montre</p>
        </li>
      </ol>
    </section>`;

  const steps = () => html`
    <section class="panel">
      <div class="panel-head"><h2>Comment se relier</h2></div>
      <ol class="steps">
        <li><b>Le coach crée un code</b><span>et l'envoie par message.</span></li>
        <li><b>L'athlète tape ce code</b><span>ou ouvre le lien, puis accepte.</span></li>
        <li><b>La discussion s'ouvre</b><span>avec les séances, les objectifs et les repas.</span></li>
      </ol>
    </section>`;

  const privacy = (status, coach) => html`
    <section class="panel privacy">
      <div class="panel-head"><h2>${icon('lock')} Discussion privée</h2></div>
      <p class="muted">Vos messages et vos photos sont chiffrés. Agoge ne peut pas les lire, mais voit qui parle à qui, et quand.</p>
      <button type="button" class="link" data-act="chat:limits">En savoir plus</button>
      ${status.state === 'ready' || coach ? html`<div class="account-actions">
        ${status.state === 'ready' ? html`<button type="button" class="btn" data-act="keys:new-code">Nouveau code de secours</button>` : ''}
        ${coach ? html`<button type="button" class="btn btn-danger" data-act="coach:cut" data-id="${coach.id}" data-name="${coach.name}">Couper le lien avec ${coach.name}</button>` : ''}
      </div>` : ''}
    </section>`;

  const invitesPanel = (invites) => (invites.length ? html`
    <section class="panel">
      <div class="panel-head"><h2>Codes en attente</h2></div>
      <ul class="plain-rows">
        ${invites.map((i) => html`<li><span>Pas encore accepté</span>
          <span class="muted">jusqu'au ${new Date(i.expires_at * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}</span>
          <button type="button" class="icon-btn" data-act="coach:drop-invite" data-id="${i.id}" aria-label="Annuler ce code">${icon('close')}</button></li>`)}
      </ul>
    </section>` : '');

  const coachHero = (coach) => html`
    <section class="hero">
      <p>Ton coach</p>
      <h2>${coach.name}</h2>
      <p class="hero-meta">${lastText(coach)}</p>
      <a class="btn btn-primary" href="#/coach/chat/${coach.id}">${icon('chat')} Ouvrir la discussion</a>
    </section>`;

  // Ce que l'athlète a ajouté depuis la discussion : ses séances et ses objectifs, avec l'avancée du jour
  const coachSessions = (sessions) => html`
    <section class="panel">
      <div class="panel-head"><h2>Séances du coach</h2></div>
      ${sessions.length ? html`<ul class="rows">${sessions.map((s) => html`
        <li><a class="row" href="#/seances/${s.id}">
          <span class="thumb">${icon('dumbbell')}</span>
          <span class="row-main"><span class="row-title">${s.name}</span><span class="row-sub">${s.done_exercises ? `En cours, ${s.done_exercises} sur ${s.nb_exercises}` : SessionsPage.summary(s)}</span></span>
          ${icon('arrowRight')}</a></li>`)}</ul>`
        : html`<p class="muted">Quand ton coach t'envoie une séance, touche « Ajouter » dans la discussion. Tu la retrouveras ici et dans Séances.</p>`}
    </section>`;

  const coachGoals = (goals, totals) => html`
    <section class="panel">
      <div class="panel-head"><h2>Objectifs du coach</h2>${goals ? html`<a class="link" href="#/alimentation">Journal</a>` : ''}</div>
      ${goals ? html`${UI.daySummary(totals, goals)}
        <button type="button" class="link" data-act="coach:own-goals">Revenir à mes objectifs</button>`
        : html`<p class="muted">Ajoute les objectifs que ton coach t'envoie pour suivre ta journée ici. Les tiens restent gardés.</p>`}
    </section>`;

  const QUICK = [['workout', 'dumbbell', 'Séance'], ['diet', 'sliders', 'Objectifs'], ['meal', 'bowlFood', 'Repas']];
  const athleteCard = (link) => html`
    <li class="program athlete">
      <a href="#/coach/chat/${link.id}">
        <span class="initial" aria-hidden="true">${[...link.name.trim()][0]}</span>
        <span class="row-main"><h3>${link.name}</h3><span class="${link.unread ? 'accent' : 'muted'}">${lastText(link)}</span></span>
        ${icon('arrowRight')}
      </a>
      <div>
        <p class="hint" id="quick-${link.id}">Envoyer</p>
        <div class="quick" role="group" aria-labelledby="quick-${link.id}">
          ${QUICK.map(([what, name, label]) => html`<button type="button" data-act="coach:quick" data-id="${link.id}" data-what="${what}">${icon(name)} ${label}</button>`)}
        </div>
      </div>
    </li>`;

  // Le bandeau est à son propre coach, s'il en a un ; sinon à ses athlètes
  function athletesSection(athletes, coach) {
    const waiting = athletes.reduce((total, link) => total + link.unread, 0);
    return html`
      ${coach ? '' : html`
        <section class="hero">
          <p>Tu entraînes</p>
          <h2>${plural(athletes.length, 'athlète')}</h2>
          <p class="hero-meta">${waiting ? `${plural(waiting, 'message')} à lire` : 'Tous les messages sont lus'}</p>
          <button type="button" class="btn btn-primary" data-act="coach:invite">${icon('plus')} Inviter un athlète</button>
        </section>`}
      <h2 class="section-title">Mes athlètes</h2>
      <ul class="programs athletes">
        ${athletes.map(athleteCard)}
        ${coach ? html`<li><button type="button" class="program-add" data-act="coach:invite">${icon('plus')} Inviter un athlète</button></li>` : ''}
      </ul>`;
  }

  function draw({ status, coach, athletes, invites, goals, sessions, totals }) {
    const linked = coach || athletes.length;
    return html`
      <header class="page-head"><h1>Coaching</h1></header>
      ${status.state === 'stale' || status.state === 'locked' ? html`<div class="recovery">${recoveryPanel(status.state)}</div>` : ''}
      ${status.refresh ? html`
        <section class="panel recovery">
          <p>Ton mot de passe a changé. Tape-le une fois pour que tes messages s'ouvrent aussi sur un nouvel appareil.</p>
          ${unlockForm('Enregistrer')}
        </section>` : ''}
      ${linked ? '' : html`
        ${doors()}
        <div class="columns">
          <div class="col-main">${example()}</div>
          <div class="col-side">${invitesPanel(invites)}${steps()}${privacy(status)}</div>
        </div>`}
      ${coach ? html`
        ${coachHero(coach)}
        <div class="columns">
          <div class="col-main">${coachSessions(sessions)}</div>
          <div class="col-side">${coachGoals(goals, totals)}</div>
        </div>` : ''}
      ${athletes.length ? athletesSection(athletes, coach) : ''}
      ${linked ? html`
        <div class="columns coach-last ${coach && athletes.length && !invites.length ? 'is-single' : 'columns-even'}">
          <div>
            ${invitesPanel(invites)}
            ${coach ? '' : html`<section class="panel"><div class="panel-head"><h2>J'ai un coach</h2></div>${codeForm()}</section>`}
            ${athletes.length ? '' : html`<section class="panel"><div class="panel-head"><h2>Je suis coach</h2></div>
              <p class="muted">Tu entraînes aussi quelqu'un ? Envoie-lui un code pour vous relier.</p>
              <button type="button" class="btn btn-block" data-act="coach:invite">Inviter un athlète</button></section>`}
          </div>
          ${privacy(status, coach)}
        </div>` : ''}`;
  }

  const limitsHtml = () => html`
    <ul class="limits">
      <li>Les messages et les photos sont chiffrés dans ton appareil. Agoge ne peut pas les lire, mais voit qui parle à qui, et quand.</li>
      <li>Ils s'ouvrent avec ton mot de passe. Si tu l'oublies, il faut un appareil qui a encore la clé, ton code de secours ou l'ancien mot de passe.</li>
      <li>Ce que tu ajoutes à ton compte (séances, objectifs, repas) est enregistré comme le reste du site, sans ce chiffrement.</li>
      <li>Couper le lien efface la discussion pour vous deux.</li>
    </ul>`;

  // ---------- INVITATIONS ----------
  const invitationLink = (code) => `${location.origin}/#/coach/${code}`;

  async function checkCode(code) {
    const { name } = await API.coach.checkCode(code);
    UI.modal('Invitation', html`
      <div class="stack">
        <p><b>${name}</b> te propose de devenir ton coach.</p>
        <p class="muted">Cette personne pourra t'écrire et t'envoyer des séances, des objectifs et des repas. Elle ne verra que ce que tu lui envoies, jamais ton e-mail. Tu peux couper le lien à tout moment.</p>
        <div class="sheet-actions">
          <button type="button" class="btn" data-act="ui:close">Refuser</button>
          <button type="button" class="btn btn-primary" data-act="coach:accept" data-code="${code}">Accepter</button>
        </div>
      </div>`);
  }

  async function invite() {
    const { code } = await API.coach.invite();
    const shown = `${code.slice(0, 5)}-${code.slice(5)}`;
    UI.modal('Inviter un athlète', html`
      <div class="stack">
        <p>Envoie ce code à ton athlète. Il marche une seule fois, pendant 7 jours. Agoge ne l'affichera plus.</p>
        <p class="code">${shown}</p>
        <button type="button" class="btn btn-primary btn-block" data-act="coach:share" data-code="${code}">Envoyer le lien</button>
        <button type="button" class="btn btn-block" data-act="coach:copy" data-text="${shown}">Copier le code</button>
      </div>`, { onClose: () => App.refresh() });
  }

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      throw new Error("La copie n'a pas marché. Sélectionne le texte et copie-le.");
    }
    toast('Copié');
  }

  // ---------- CLÉ : ACTIVATION ET RÉCUPÉRATION ----------
  const passwordField = (label = 'Ton mot de passe Agoge') => html`
    <label class="field">${label}<input type="password" name="password" required autocomplete="current-password"></label>`;

  // Exécute `then` tout de suite si la clé est là, sinon après l'activation
  async function withKey(then) {
    const { state } = await ChatKeys.status();
    if (state === 'ready') return then();
    if (state !== 'none') {
      UI.closeAllModals();
      if (location.hash !== '#/coach') App.navigate('coach');
      return toast("Retrouve d'abord ta clé de discussion", 'error');
    }
    return activate(then);
  }

  let afterActivation = null;
  let replacing = false;
  function activate(then, replace = false) {
    afterActivation = then;
    replacing = replace;
    UI.modal(replace ? 'Repartir de zéro' : 'Activer la discussion', html`
      <form class="stack" data-submit="keys:prepare">
        <p class="muted">Tes messages seront chiffrés par une clé que ton mot de passe protège. Agoge ne pourra pas les lire.</p>
        ${passwordField()}
        <button type="submit" class="btn btn-primary btn-block">Continuer</button>
      </form>`);
  }

  let prepared = null;
  function showCode(result, commit, intro) {
    prepared = { ...result, commit };
    pendingCode = result.code;
    UI.modal('Ton code de secours', html`
      <form class="stack" data-submit="keys:confirm">
        <p>${intro}</p>
        <p class="code code-long">${result.code}</p>
        <div class="field-row">
          <button type="button" class="btn" data-act="keys:copy-code">${icon('clipboard')} Copier</button>
          <button type="button" class="btn" data-act="keys:save-code">${icon('download')} Enregistrer</button>
        </div>
        <p class="note">${icon('warning')} <span>Sans ton mot de passe, un appareil qui a encore la clé ou ce code, tes anciens messages sont perdus pour toujours. <b>Agoge ne peut ni les récupérer, ni te redonner ce code.</b></span></p>
        <p class="hint">Un iPhone peut effacer la clé après 7 jours sans ouvrir le site dans Safari. Installer Agoge sur l'écran d'accueil rend cela moins probable, sans le garantir.</p>
        <label class="check"><input type="checkbox" name="saved" required> J'ai enregistré mon code</label>
        <button type="submit" class="btn btn-primary btn-block">Terminer</button>
      </form>`, { onClose: () => { pendingCode = ''; prepared = null; } });
  }

  function newCode() {
    UI.modal('Nouveau code de secours', html`
      <form class="stack" data-submit="keys:prepare-code">
        <p class="muted">Le nouveau code remplacera l'ancien, qui ne marchera plus.</p>
        ${passwordField()}
        <button type="submit" class="btn btn-primary btn-block">Continuer</button>
      </form>`);
  }

  const unlockForm = (label) => html`
    <form class="stack" data-submit="keys:unlock">${passwordField()}
      <button type="submit" class="btn btn-primary btn-block">${label}</button></form>`;

  const recoveryPanel = (state) => (state === 'locked' ? html`
    <section class="panel">
      <div class="panel-head"><h2>Ouvrir mes messages</h2></div>
      <p class="muted">Cet appareil n'a pas encore ta clé de discussion. Tape ton mot de passe pour l'ouvrir.</p>
      ${unlockForm('Ouvrir')}
      <details><summary>Ça ne marche pas</summary>${recoveryForms()}</details>
    </section>` : html`
    <section class="panel">
      <div class="panel-head"><h2>Retrouver mes messages</h2></div>
      <p>Ton mot de passe a été réinitialisé, et cet appareil n'a pas ta clé de discussion. Ouvrir Agoge et s'y connecter sur un téléphone ou un ordinateur déjà utilisé pour la discussion peut aussi rétablir tes messages.</p>
      ${recoveryForms()}
    </section>`);

  const recoveryForms = () => html`
    <form class="stack" data-submit="keys:recover-code">
      <h3>Avec mon code de secours</h3>
      <label class="field">Code de secours<input type="text" name="code" required maxlength="60" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-…"></label>
      ${passwordField('Ton mot de passe actuel')}
      <button type="submit" class="btn btn-primary btn-block">Retrouver mes messages</button>
    </form>
    <details><summary>Avec mon ancien mot de passe</summary>
      <form class="stack" data-submit="keys:recover-old">
        <label class="field">Ancien mot de passe<input type="password" name="old" required autocomplete="off"></label>
        ${passwordField('Ton mot de passe actuel')}
        <button type="submit" class="btn btn-block">Retrouver mes messages</button>
      </form>
    </details>
    <details><summary>Je n'ai plus rien de tout ça</summary>
      <p class="muted">Tu peux repartir avec une nouvelle clé. Tes anciens messages deviendront illisibles pour toi.</p>
      <button type="button" class="btn btn-danger" data-act="keys:restart">Repartir de zéro</button>
    </details>`;

  // ---------- DISCUSSION : CHARGER ----------
  // `target` : la discussion demandée, qui n'est peut-être plus celle affichée quand la réponse arrive
  async function fetchMessages(options, target) {
    const page = await API.coach.messages(target.id, options);
    // Les clés sont vérifiées à chaque fois, avant de pouvoir servir à un envoi
    const unknownKeys = await ChatKeys.unknownPeerKeys(target.id, page.peer.keys.map((k) => k.public_key));
    Object.assign(target, { role: page.role, peer: page.peer, unknownKeys });
    const removed = new Set(page.withdrawn);
    for (const message of target.messages.values()) if (removed.has(message.id)) message.content = { kind: 'withdrawn' };
    for (const row of page.messages) {
      if (!target.messages.has(row.id)) target.messages.set(row.id, { ...row, body: null, mine: row.sender_id === API.accountId(), content: await read(row, target) });
    }
    return page;
  }

  // La clé partagée avec une des clés de l'autre personne, calculée une fois
  async function sharedKey(peerKeyId, target) {
    const peerKey = target.peer.keys.find((k) => k.id === peerKeyId);
    if (!peerKey) throw new Error('Clé inconnue');
    if (!target.shared.has(peerKey.public_key)) {
      target.shared.set(peerKey.public_key, ChatCrypto.linkKey(ChatKeys.ready().privateKey, peerKey.public_key, target.id));
    }
    return target.shared.get(peerKey.public_key);
  }

  const peerKeyOf = (row) => (row.sender_id === API.accountId() ? row.recipient_key_id : row.sender_key_id);

  async function read(row, target) {
    if (row.withdrawn) return { kind: 'withdrawn' };
    const ownKey = row.sender_id === API.accountId() ? row.sender_key_id : row.recipient_key_id;
    if (ownKey !== ChatKeys.ready().id) return { kind: 'lost' };
    try {
      const content = await ChatCrypto.decrypt(await sharedKey(peerKeyOf(row), target), target.id, row.sender_id, row);
      return content && typeof content.kind === 'string' ? content : { kind: 'broken' };
    } catch (e) {
      return { kind: 'broken' };
    }
  }

  const newChat = (id) => ({ id: Number(id), messages: new Map(), shared: new Map(), more: false, unknownKeys: [], sessions: [], goals: null });
  const sorted = () => [...chat.messages.values()].sort((a, b) => a.id - b.id);
  const lastId = (target) => Math.max(0, ...target.messages.keys());

  // Ce que l'athlète a déjà ajouté, pour proposer « Ajouter » ou « Mettre à jour »
  async function loadAdded(target) {
    if (target.role !== 'athlete') return;
    const [sessions, { goals }] = await Promise.all([API.sessions.list(), API.coach.goals()]);
    target.sessions = sessions.filter((s) => s.coach_link_id === target.id && Number(s.is_template));
    target.goals = goals;
  }

  function open(id) {
    const load = async () => {
      if (!window.isSecureContext) throw new Error("L'espace coach demande que le site soit ouvert en https.");
      const status = await ChatKeys.status();
      if (status.state !== 'ready') return { status };
      const loaded = newChat(id);
      loaded.more = (await fetchMessages({}, loaded)).more;
      await loadAdded(loaded);
      return { status, loaded };
    };
    const show = (loaded) => {
      closeChat();
      chat = loaded;
      return drawChat();
    };
    return UI.view(`chat-${id}`, load, ({ status, loaded }) => (loaded ? show(loaded) : html`
      <header class="page-head"><div class="page-title">
        <a class="icon-btn" href="#/coach" aria-label="Retour">${icon('arrowLeft')}</a><h1>Discussion</h1></div></header>
      ${status.state === 'none' ? html`<section class="panel"><p>Active la discussion pour continuer.</p>
        <button type="button" class="btn btn-primary btn-block" data-act="keys:activate">Activer</button></section>` : recoveryPanel(status.state)}`));
  }

  // ---------- DISCUSSION : AFFICHER ----------
  const time = (seconds) => new Date(seconds * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

  const drawChat = () => html`
    <header class="workout-head">
      <a class="icon-btn" href="#/coach" aria-label="Retour">${icon('arrowLeft')}</a>
      <div><h1>${chat.peer.name}</h1><p>${chat.role === 'coach' ? 'Ton athlète' : 'Ton coach'}</p></div>
      <button type="button" class="icon-btn" data-act="chat:security" aria-label="Sécurité de la discussion">${icon('lock')}</button>
    </header>
    <div id="chat" class="chat" data-mount="chat:mount" data-link="${chat.id}">
      <p class="chat-info">${icon('lock')} Messages chiffrés : Agoge ne peut pas les lire, mais voit qui parle à qui, et quand. <button type="button" class="link" data-act="chat:limits">En savoir plus</button></p>
      <ol class="messages" aria-live="polite"></ol>
    </div>
    <div class="chat-dock">
    <div class="chat-warning"></div>
    <form class="composer" data-submit="chat:text">
      <button type="button" class="icon-btn" data-act="chat:menu" aria-label="Envoyer autre chose">${icon('plus')}</button>
      <textarea name="text" rows="1" maxlength="4000" placeholder="Message" aria-label="Message"></textarea>
      <button type="submit" class="icon-btn composer-send" aria-label="Envoyer">${icon('send')}</button>
    </form>
    </div>`;

  function drawMessages(scroll) {
    const box = document.getElementById('chat');
    if (!box) return;
    const nearBottom = window.innerHeight + window.scrollY > document.documentElement.scrollHeight - 160;
    const list = sorted();
    const latest = {};
    for (const { content } of list) if (content.kind === 'workout') latest[content.ref] = Math.max(latest[content.ref] || 0, Number(content.version) || 0);
    const lastDiet = Math.max(0, ...list.filter((m) => m.content.kind === 'diet').map((m) => m.id));
    let day = '';
    UI.setHtml(box.querySelector('.messages'), html`
      ${chat.more ? html`<li class="chat-more"><button type="button" class="btn btn-small" data-act="chat:older">Messages plus anciens</button></li>` : ''}
      ${list.length ? '' : html`<li class="chat-day">Écris le premier message, ou touche + pour envoyer autre chose.</li>`}
      ${list.map((m) => {
        const date = UI.iso(new Date(m.created_at * 1000));
        const heading = date === day ? '' : html`<li class="chat-day">${UI.relativeDay(date)}</li>`;
        day = date;
        return html`${heading}
          <li class="message ${m.mine ? 'is-mine' : ''}">
            <div class="bubble">${card(m, latest, lastDiet)}</div>
            <p class="message-meta">${time(m.created_at)}
              ${m.mine && m.content.kind !== 'withdrawn' ? html` · <button type="button" data-act="chat:withdraw" data-id="${m.id}">Retirer</button>` : ''}</p>
          </li>`;
      })}`);
    UI.setHtml(document.querySelector('.chat-warning'), chat.unknownKeys.length ? html`
      <div class="note">${icon('warning')} <div>
        <p><b>La clé de ${chat.peer.name} a changé.</b> C'est normal si cette personne est repartie de zéro après un mot de passe oublié. Sinon, quelqu'un essaie peut-être de lire vos messages : demande-lui de vive voix, et comparez votre numéro de sécurité.</p>
        <div class="chips"><button type="button" class="chip" data-act="chat:security">Voir le numéro</button>
        <button type="button" class="chip" data-act="chat:trust">C'est bon, continuer</button></div></div></div>` : '');
    document.querySelectorAll('.composer textarea, .composer button').forEach((el) => { el.disabled = chat.unknownKeys.length > 0; });
    if (scroll || nearBottom) window.scrollTo(0, document.documentElement.scrollHeight);
  }

  // Un message mal formé s'affiche comme illisible, sans casser la page
  function card(message, latest, lastDiet) {
    const draw = Object.hasOwn(CARDS, message.content.kind) ? CARDS[message.content.kind] : CARDS.broken;
    try {
      return draw(message.content, message, latest, lastDiet);
    } catch (e) {
      return CARDS.broken();
    }
  }

  const title = (name, text) => html`<p class="bubble-title">${icon(name)} <b>${text}</b></p>`;
  const shortDate = (day) => UI.formatDate(String(day), { weekday: 'short', day: 'numeric', month: 'short' });

  const CARDS = {
    withdrawn: () => html`<p class="muted">Message retiré</p>`,
    lost: () => html`<p class="muted">Message écrit avec une ancienne clé, illisible pour toi</p>`,
    broken: () => html`<p class="muted">Message illisible</p>`,
    text: ({ text }) => html`<p class="bubble-text">${text}</p>`,
    ask: ({ text }) => html`${title('bowlFood', 'Demande de repas')}<p class="bubble-text">${text}</p>
      ${chat.role === 'coach' ? html`<button type="button" class="btn btn-small" data-act="chat:meal">Proposer un repas</button>` : ''}`,

    workout(content, message, latest) {
      const old = Number(content.version) < latest[content.ref];
      const added = chat.sessions.find((s) => s.coach_ref === content.ref);
      let action = '';
      if (old) action = html`<p class="muted">Remplacée par une version plus récente</p>`;
      else if (message.mine) action = chat.role === 'coach' ? html`<button type="button" class="btn btn-small" data-act="chat:edit-workout" data-id="${message.id}">${icon('edit')} Modifier</button>` : '';
      else if (!added) action = html`<button type="button" class="btn btn-small btn-primary" data-act="chat:add-workout" data-id="${message.id}">Ajouter</button>`;
      else if (added.coach_version < content.version) action = html`<button type="button" class="btn btn-small btn-primary" data-act="chat:add-workout" data-id="${message.id}">Mettre à jour</button>`;
      else action = html`<a class="btn btn-small" href="#/seances/${added.id}">${icon('check')} Ajoutée, ouvrir</a>`;
      return html`${title('dumbbell', content.name)}
        <ul class="bubble-rows">${content.exercises.map((ex) => html`<li><span>${ex.name}</span><span>${SessionsPage.describe(ex)}</span></li>`)}</ul>${action}`;
    },

    diet({ training, rest, note }, message, latest, lastDiet) {
      let action = '';
      if (!message.mine) {
        if (chat.goals && chat.goals.message_id === message.id) action = html`<p class="muted">${icon('check')} Objectifs en place</p><button type="button" class="link" data-act="coach:own-goals">Revenir aux miens</button>`;
        else if (message.id !== lastDiet) action = html`<p class="muted">Remplacés par des objectifs plus récents</p>`;
        else action = html`<button type="button" class="btn btn-small btn-primary" data-act="chat:add-diet" data-id="${message.id}">Ajouter</button>`;
      }
      return html`${title('bowlFood', 'Objectifs du jour')}
        <ul class="bubble-rows">
          <li><span>${rest ? "Jour d'entraînement" : 'Tous les jours'}</span><span>${goal(training)}</span></li>
          ${rest ? html`<li><span>Jour de repos</span><span>${goal(rest)}</span></li>` : ''}
        </ul>${note ? html`<p class="bubble-text">${note}</p>` : ''}${action}`;
    },

    meal: ({ name, items }, message) => html`${title('star', name)}
      <ul class="bubble-rows">${items.map((i) => html`<li><span>${i.food_name}</span><span>${num(i.quantity)} ${i.unit}</span></li>`)}</ul>
      <p class="muted">${goal(sum(items))}</p>
      ${message.mine ? '' : html`<button type="button" class="btn btn-small btn-primary" data-act="chat:add-meal" data-id="${message.id}">Ajouter</button>`}`,

    result: ({ name, date, exercises }) => html`${title('dumbbell', `${name}, ${shortDate(date)}`)}
      <ul class="bubble-rows">${exercises.map((ex) => {
        if (ex.cardio_seconds) return html`<li><span>${ex.name}</span><span>${ex.done_seconds > 0 ? SessionsPage.duration(ex.done_seconds) : 'Non fait'}</span></li>`;
        const done = ex.sets.filter(([reps]) => reps > 0);
        return html`<li><span>${ex.name}</span><span>${done.length ? done.map(([reps, weight]) => `${num(reps)}${weight > 0 ? ` × ${num(weight, 2)} kg` : ' reps'}`).join(', ') : 'Non fait'}</span></li>`;
      })}</ul>`,

    food: ({ date, entries, totals, goal: target }) => html`${title('bowlFood', `Repas du ${shortDate(date)}`)}
      <p>${goal(totals)}</p>${target ? html`<p class="muted">Objectif : ${goal(target)}</p>` : ''}
      <details><summary>${plural(entries.length, 'aliment')}</summary>
        <ul class="bubble-rows">${entries.map((e) => html`<li><span>${e.name}</span><span>${num(e.quantity)} ${e.unit}, ${num(e.calories)} kcal</span></li>`)}</ul></details>`,

    weight: ({ entries }) => html`${title('weightScale', 'Poids')}
      <ul class="bubble-rows">${entries.map((e) => html`<li><span>${shortDate(e.date)}</span><span>${num(e.weight, 1)} kg</span></li>`)}</ul>`,

    measures: ({ date, values }) => html`${title('ruler', `Mensurations du ${shortDate(date)}`)}
      <ul class="bubble-rows">${MEASURES.filter(([key]) => values[key] > 0).map(([key, label]) => html`<li><span>${label}</span><span>${num(values[key], 1)} cm</span></li>`)}</ul>`,

    photo: ({ date }, message) => html`${title('camera', date ? `Photo du ${shortDate(date)}` : 'Photo')}
      ${message.url ? html`<img class="chat-photo" src="${message.url}" alt="Photo reçue dans la discussion">`
        : html`<button type="button" class="btn btn-small" data-act="chat:photo" data-id="${message.id}">Afficher</button>`}`
  };

  const sum = (items) => Object.fromEntries(MACROS.map(([key]) => [key, items.reduce((total, i) => total + (Number(i[key]) || 0), 0)]));

  // ---------- DISCUSSION : SUIVRE ----------
  const POLL_MS = 5000;
  let timer = null;
  const isOpen = () => { const box = document.getElementById('chat'); return Boolean(box && chat && Number(box.dataset.link) === chat.id); };

  async function markRead() {
    const received = sorted().filter((m) => !m.mine);
    const last = received.length ? received[received.length - 1].id : 0;
    if (document.hidden || !last || last <= (chat.read || 0)) return;
    chat.read = last;
    await API.coach.read(chat.id, last).catch(() => {});
    refreshBadge();
  }

  async function poll() {
    if (!isOpen() || chat.polling) return;
    const current = chat;
    current.polling = true;
    const state = () => JSON.stringify([current.peer, current.unknownKeys, [...current.messages.values()].map((m) => m.content.kind === 'withdrawn')]);
    try {
      const before = state();
      let page;
      do { page = await fetchMessages({ after: lastId(current) }, current); } while (page.more && chat === current);
      if (chat !== current) return;
      if (before !== state()) drawMessages();
      await markRead();
    } catch (e) {
      if (e.status === 404 && chat === current && isOpen()) { // l'autre personne a coupé le lien
        toast('Ce lien a été coupé', 'error');
        App.navigate('coach');
      }
    } finally {
      current.polling = false;
    }
  }

  function startPolling() {
    clearInterval(timer);
    timer = setInterval(() => {
      if (!isOpen()) { closeChat(); return; }
      if (!document.hidden) poll();
    }, POLL_MS);
  }

  // Les messages déchiffrés ne restent pas en mémoire une fois la page quittée
  function closeChat() {
    clearInterval(timer);
    if (chat) for (const m of chat.messages.values()) if (m.url) URL.revokeObjectURL(m.url);
    chat = null;
  }

  // ---------- ENVOYER ----------
  // La discussion affichée, ou celle du coach pour un envoi depuis une autre page
  async function send(content, attachment = null, target = chat) {
    if (target.unknownKeys.length) throw new Error(`La clé de ${target.peer.name} a changé : ouvre la discussion pour vérifier`);
    const peerKey = target.peer.keys[target.peer.keys.length - 1];
    const sealed = await ChatCrypto.encrypt(await sharedKey(peerKey.id, target), target.id, API.accountId(), content, attachment);
    try {
      await API.coach.send(target.id, { ...sealed, sender_key_id: ChatKeys.ready().id, recipient_key_id: peerKey.id });
    } catch (e) {
      if (e.status === 409 && isOpen()) App.refresh();
      throw e;
    }
  }

  async function sendHere(content, attachment, message) {
    await send(content, attachment);
    UI.closeAllModals();
    if (message) toast(message);
    await poll();
    drawMessages(true);
  }

  const resultOf = (session) => ({
    kind: 'result', name: session.name, date: session.date,
    exercises: session.exercises.map((ex) => ({ name: ex.name, sets: ex.sets.map((s) => [s.reps || 0, s.weight || 0]),
      ...(ex.cardio_seconds ? { cardio_seconds: ex.cardio_seconds, done_seconds: ex.done_seconds } : {})
    }))
  });

  async function sendResult(id, button) {
    const status = await ChatKeys.status();
    const { coach } = await API.coach.overview(UI.today());
    if (!coach) throw new Error("Tu n'as pas de coach");
    if (status.state !== 'ready') return App.navigate('coach');
    const session = await API.sessions.get(id);
    const target = newChat(coach.id);
    // Seulement les clés de l'autre personne : aucun message n'a un numéro aussi grand
    await fetchMessages({ after: 2147483647 }, target);
    if (target.unknownKeys.length) return App.navigate(`coach/chat/${coach.id}`);
    await send(resultOf(session), null, target);
    button.disabled = true;
    UI.setHtml(button, html`${icon('check')} Envoyé à ${coach.name}`);
    return toast('Résultat envoyé');
  }

  const choice = (act, name, text) => html`<button type="button" class="btn btn-block btn-choice" data-act="${act}">${icon(name)} ${text}</button>`;
  const openMenu = () => UI.modal('Envoyer', html`
    <div class="stack stack-tight">
      ${chat.role === 'coach' ? html`
        ${choice('chat:workout', 'dumbbell', 'Une séance')}
        ${choice('chat:diet', 'sliders', 'Des objectifs de calories et macros')}
        ${choice('chat:meal', 'bowlFood', 'Un repas')}` : html`
        ${choice('chat:result', 'dumbbell', 'Une séance terminée')}
        ${choice('chat:food', 'bowlFood', "Une journée d'alimentation")}
        ${choice('chat:weight', 'weightScale', 'Mon poids')}
        ${choice('chat:measures', 'ruler', 'Mes mensurations')}
        ${choice('chat:ask', 'star', 'Demander des repas')}`}
      ${choice('chat:pick-photo', 'camera', 'Une photo')}
    </div>`);

  // Photo redessinée : le lieu de la prise de vue ne part pas avec elle
  async function sendPhoto(file, date) {
    const canvas = await UI.redraw(file, 1600);
    let blob = null;
    for (const quality of [0.85, 0.7, 0.5, 0.3]) {
      blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
      if (blob.size < 950000) break;
    }
    if (blob.size >= 950000) throw new Error('Cette photo est trop lourde');
    await sendHere({ kind: 'photo', date: date || null }, await blob.arrayBuffer(), 'Photo envoyée');
  }

  // ---------- SÉANCES, DIÈTE ET REPAS DU COACH ----------
  const newRef = () => crypto.randomUUID();

  // Jamais deux fois le même numéro, même si une version envoyée entre-temps a été retirée : l'heure, en secondes
  const nextVersion = (version) => Math.max(version + 1, Math.floor(Date.now() / 1000));

  const composeWorkout = (previous) => SessionsPage.compose({
    title: previous && previous.ref ? 'Modifier la séance' : 'Séance pour ton athlète', action: 'Envoyer', program: previous,
    onSave: (program) => sendHere({
      kind: 'workout', ref: previous && previous.ref ? previous.ref : newRef(), version: previous && previous.ref ? nextVersion(previous.version) : 1,
      name: program.name.trim(), exercises: program.exercises
    }, null, 'Séance envoyée')
  });

  async function chooseWorkout() {
    const programs = (await API.sessions.list()).filter((s) => Number(s.is_template) && !s.coach_link_id);
    if (!programs.length) return composeWorkout(null);
    return UI.modal('Quelle séance ?', html`
      <button type="button" class="btn btn-primary btn-block" data-act="chat:new-workout">${icon('plus')} Nouvelle séance</button>
      <h3>Partir d'un de mes programmes</h3>
      <ul class="rows">${programs.map((p) => html`<li><button type="button" class="row" data-act="chat:from-program" data-id="${p.id}">
        <span class="row-main"><span class="row-title">${p.name}</span><span class="row-sub">${SessionsPage.summary(p)}</span></span>${icon('arrowRight')}</button></li>`)}</ul>`);
  }

  function composeDiet() {
    const last = sorted().filter((m) => m.mine && m.content.kind === 'diet').map((m) => m.content).pop() || {};
    const fields = (prefix, values) => html`
      <div class="field-grid">${MACROS.map(([key, label]) => html`<label class="field">${label}
        <input type="number" name="${prefix}_${key}" min="${key === 'calories' ? 1 : 0}" max="20000" step="any" inputmode="decimal" required value="${values && values[key]}"></label>`)}</div>`;
    const dialog = UI.modal('Objectifs du jour', html`
      <form class="stack" data-submit="chat:save-diet">
        <h3>${last.rest ? "Jours d'entraînement" : 'Tous les jours'}</h3>
        ${fields('training', last.training)}
        <label class="check"><input type="checkbox" name="has_rest" ${last.rest ? html`checked` : ''}> Autres chiffres les jours de repos</label>
        <fieldset class="rest-goals" ${last.rest ? '' : html`hidden disabled`}>${fields('rest', last.rest)}</fieldset>
        <p class="hint" aria-live="polite" data-hint></p>
        <label class="field">Mot pour ton athlète <span class="hint">facultatif</span><textarea name="note" rows="2" maxlength="1000">${last.note}</textarea></label>
        <button type="submit" class="btn btn-primary btn-block">Envoyer</button>
      </form>`);
    const form = dialog.querySelector('form');
    form.addEventListener('input', () => {
      const rest = form.querySelector('.rest-goals');
      rest.hidden = rest.disabled = !form.elements.has_rest.checked;
      form.querySelector('h3').textContent = rest.hidden ? 'Tous les jours' : "Jours d'entraînement";
      const value = (key) => parse(form.elements[`training_${key}`].value) || 0;
      const computed = value('proteins') * 4 + value('carbs') * 4 + value('fats') * 9;
      form.querySelector('[data-hint]').textContent = computed ? `Ces protéines, glucides et lipides font ${num(computed)} kcal.` : '';
    });
  }

  const draftHtml = () => (draft.items.length ? html`
    <ul class="ingredients">${draft.items.map((i, index) => html`
      <li><span>${i.food_name}</span><span>${num(i.quantity)} ${i.unit}</span><span>${num(i.calories)} kcal</span>
        <button type="button" class="icon-btn" data-act="chat:drop-food" data-index="${index}" aria-label="Retirer ${i.food_name}">${icon('close')}</button></li>`)}</ul>
    <div class="nutrition-preview">${FoodPicker.previewHtml(sum(draft.items))}</div>`
    : html`<p class="muted">Ajoute les aliments un par un, ou un de tes repas favoris.</p>`);
  const redrawDraft = () => {
    while (UI.topModal() !== draft.dialog) UI.closeModal();
    UI.setHtml(draft.dialog.querySelector('.draft'), draftHtml());
  };

  function composeMeal() {
    draft = { items: [] };
    draft.dialog = UI.modal('Repas pour ton athlète', html`
      <form class="stack" data-submit="chat:save-meal">
        <label class="field">Nom<input type="text" name="name" required maxlength="255" placeholder="Bowl poulet riz"></label>
        <div class="draft">${draftHtml()}</div>
        <button type="button" class="btn btn-block" data-act="chat:add-food">${icon('plus')} Ajouter un aliment</button>
        <button type="submit" class="btn btn-primary btn-block">Envoyer</button>
      </form>`);
  }

  async function pickFood() {
    const [recipes, meals] = await Promise.all([API.nutrition.recipes().catch(() => []), API.meals.list().catch(() => [])]);
    FoodPicker.open({
      title: 'Ajouter un aliment', action: 'Ajouter au repas', recipes, meals,
      onPick: (food, grams) => {
        draft.items.push({ food_name: food.name, quantity: grams, unit: food.liquid ? 'ml' : 'g', source: food.source, source_ref: food.ref || null, image_url: food.image || null, ...FoodPicker.scale(food, grams) });
        redrawDraft();
      },
      onMeal: (meal) => { draft.items.push(...meal.items.map(({ meal_id, ...item }) => item)); redrawDraft(); },
      onRecipe: (r) => {
        draft.items.push({ food_name: r.name, quantity: r.serving_size_g || 100, unit: 'g', source: 'recipe', source_ref: null, image_url: null, calories: r.calories, proteins: r.proteins, carbs: r.carbs, fats: r.fats });
        redrawDraft();
      }
    });
  }

  const COMPOSE = { workout: chooseWorkout, diet: composeDiet, meal: composeMeal };

  // ---------- CE QUE L'ATHLÈTE AJOUTE ----------
  const contentOf = (id) => chat.messages.get(Number(id)).content;

  async function addWorkout(id) {
    const { ref, version, name, exercises } = contentOf(id);
    const current = chat;
    await loadAdded(current);
    const added = current.sessions.find((s) => s.coach_ref === ref);
    const started = added && (await API.sessions.get(added.id)).exercises.some((ex) => Number(ex.done) || ex.sets.some((s) => Number(s.done) || s.reps > 0));
    if (started && !(await UI.confirm('Mettre à jour la séance ?', 'Tu as une séance en cours avec ce programme : les séries que tu y as notées seront effacées.', 'Mettre à jour', false))) return;
    await API.coach.addWorkout({ ref, version, name, exercises });
    await loadAdded(current);
    drawMessages();
    toast(added ? 'Séance mise à jour' : 'Séance ajoutée');
  }

  function addMeal(id) {
    const { name, items } = contentOf(id);
    UI.modal(name, html`
      <div class="nutrition-preview">${FoodPicker.previewHtml(sum(items))}</div>
      <form class="stack" data-submit="chat:journal-meal">
        <input type="hidden" name="id" value="${id}">
        <div class="field-row">
          <label class="field">Jour<input type="date" name="date" required value="${UI.today()}"></label>
          <label class="field">Repas<select name="meal_type">${FoodPicker.MEALS.map(([key, label]) => html`<option value="${key}" ${key === FoodPicker.currentMeal() ? html`selected` : ''}>${label}</option>`)}</select></label>
        </div>
        <button type="submit" class="btn btn-primary btn-block">Ajouter au journal</button>
        <button type="button" class="btn btn-block" data-act="chat:keep-meal" data-id="${id}">${icon('star')} Garder dans mes repas favoris</button>
      </form>`);
  }
  // Rien d'autre que les champs attendus : le message vient d'un autre appareil
  const cleanItems = (items) => items.map((i) => Object.fromEntries(['food_name', 'quantity', 'unit', 'source', 'source_ref', 'image_url', 'calories', 'proteins', 'carbs', 'fats'].map((key) => [key, i[key] ?? null])));

  // ---------- MESSAGES À LIRE ----------
  let badgeTimer = null;
  let linkCount = null;  // null : pas encore connu
  let invited = false;   // un code envoyé peut être accepté à tout moment
  let unread = 0;

  async function refreshBadge() {
    const account = API.accountId();
    const state = await API.coach.unread().catch(() => null);
    if (!state || account !== API.accountId()) return;
    const changed = linkCount !== null && (state.links !== linkCount || state.count !== unread);
    linkCount = state.links;
    unread = state.count;
    const badge = document.getElementById('chat-badge');
    badge.hidden = !unread;
    UI.setHtml(badge, html`${unread > 99 ? '99+' : unread}<span class="visually-hidden"> à lire</span>`);
    // La page se met à jour, sauf si un code ou un mot de passe est en train d'être tapé
    const typing = [...document.querySelectorAll('#view input')].some((input) => input.value);
    if (changed && location.hash === '#/coach' && !typing) App.refresh();
  }

  // Sans lien ni code envoyé, un seul appel à l'ouverture d'Agoge
  function watch() {
    clearInterval(badgeTimer);
    linkCount = null;
    refreshBadge();
    badgeTimer = setInterval(() => { if ((linkCount !== 0 || invited) && !document.hidden && API.getToken()) refreshBadge(); }, 60000);
  }

  const securityHtml = async () => {
    const own = ChatKeys.ready().publicKey;
    const number = await ChatCrypto.securityNumber(own, chat.peer.keys[chat.peer.keys.length - 1].public_key);
    return html`
      <div class="stack">
        <p>Compare ce numéro avec ${chat.peer.name}, de vive voix. S'il est le même sur vos deux appareils, personne ne s'est glissé entre vous.</p>
        <p class="code">${number}</p>
      </div>`;
  };

  on({
    'coach:invite': () => withKey(invite),
    'coach:check-code': ({ code }) => checkCode(code),
    'coach:accept': ({ code }) => withKey(async () => {
      const { id } = await API.coach.accept(code);
      UI.closeAllModals();
      toast('Vous êtes reliés');
      watch();
      return App.navigate(`coach/chat/${id}`);
    }),
    'coach:copy': ({ text }) => copy(text),
    'coach:share': async ({ code }) => {
      const url = invitationLink(code);
      if (!navigator.share) return copy(url);
      return navigator.share({ title: 'Agoge', text: 'Je te propose de te coacher sur Agoge :', url }).catch((e) => { if (e.name !== 'AbortError') throw e; });
    },
    'coach:drop-invite': async ({ id }) => { await API.coach.dropInvite(id); return App.refresh(); },
    'coach:cut': async ({ id, name }) => {
      if (!(await UI.confirm('Couper le lien ?', `La discussion avec ${name} sera effacée pour vous deux, avec tout ce qui y a été envoyé. Les séances déjà ajoutées restent, et les objectifs d'avant reviennent.`, 'Couper le lien'))) return;
      await API.coach.cut(id);
      UI.closeAllModals();
      toast('Lien coupé');
      App.navigate('coach');
    },
    'coach:own-goals': async () => {
      if (!(await UI.confirm('Revenir à tes objectifs ?', 'Les objectifs de ton coach ne seront plus utilisés. Tu pourras les ajouter à nouveau depuis la discussion.', 'Revenir aux miens', false))) return;
      await API.coach.dropGoals();
      UI.closeAllModals();
      toast('Tes objectifs sont de retour');
      App.refresh();
    },
    'coach:day': async ({ date, type }) => { await API.coach.setDay({ date, type }); return App.refresh(); },
    'coach:send-result': ({ id }, button) => sendResult(id, button),

    'keys:activate': () => activate(() => App.refresh()),
    'keys:prepare': async ({ password }) => {
      const result = await ChatKeys.prepare(password);
      const [then, replace] = [afterActivation, replacing];
      UI.closeModal();
      showCode(result, async () => { await result.commit(replace); UI.closeModal(); return then(); },
        'Garde ce code dans un endroit sûr. Il rouvre tes messages si tu oublies ton mot de passe.');
    },
    'keys:confirm': async () => {
      await prepared.commit();
    },
    'keys:copy-code': () => copy(pendingCode),
    'keys:save-code': () => UI.saveFile(new File([`Code de secours de la discussion Agoge\r\n\r\n${pendingCode}\r\n\r\nIl rouvre tes messages si tu oublies ton mot de passe. Agoge ne peut pas te le redonner.\r\n`], 'agoge-code-de-secours.txt', { type: 'text/plain' })),
    'keys:new-code': () => newCode(),
    'keys:prepare-code': async ({ password }) => {
      const result = await ChatKeys.prepareCode(password);
      UI.closeModal();
      showCode(result, async () => { await result.commit(); UI.closeModal(); toast('Nouveau code enregistré'); }, 'Ce code remplace le précédent dès que tu touches « Terminer ».');
    },
    'keys:unlock': async ({ password }) => {
      await API.coach.keys.check(password);
      const state = await ChatKeys.login(password);
      if (state !== 'ready') throw new Error("Ta clé ne s'ouvre pas avec ce mot de passe. Essaie avec ton code de secours.");
      return App.refresh();
    },
    'keys:recover-code': async ({ code, password }) => { await ChatKeys.recoverWithCode(code, password); toast('Tes messages sont de retour'); return App.refresh(); },
    'keys:recover-old': async ({ old, password }) => { await ChatKeys.recoverWithOldPassword(old, password); toast('Tes messages sont de retour'); return App.refresh(); },
    'keys:restart': async () => {
      if (!(await UI.confirm('Repartir de zéro ?', 'Tes anciens messages deviendront illisibles pour toi, pour toujours. L’autre personne pourra encore lire les siens.', 'Repartir de zéro'))) return;
      activate(() => App.refresh(), true);
    },

    'coach:quick': ({ id, what }) => {
      afterOpen = COMPOSE[what];
      App.navigate(`coach/chat/${id}`);
    },

    'chat:mount': () => {
      drawMessages(true);
      markRead();
      startPolling();
      setupComposer();
      const next = afterOpen;
      afterOpen = null;
      if (next && !chat.unknownKeys.length) next();
    },
    'chat:limits': () => UI.modal('Confidentialité', limitsHtml()),
    'chat:security': async () => UI.modal('Sécurité', html`${await securityHtml()}
      <div class="account-actions"><button type="button" class="btn btn-danger" data-act="coach:cut" data-id="${chat.id}" data-name="${chat.peer.name}">Couper le lien</button></div>`),
    'chat:trust': async () => {
      await ChatKeys.trustPeerKeys(chat.id, chat.peer.keys.map((k) => k.public_key));
      chat.unknownKeys = [];
      drawMessages();
    },
    'chat:older': async () => {
      const height = document.documentElement.scrollHeight;
      const current = chat;
      current.more = (await fetchMessages({ before: Math.min(...current.messages.keys()) }, current)).more;
      if (chat !== current) return;
      drawMessages();
      window.scrollBy(0, document.documentElement.scrollHeight - height);
    },
    'chat:text': async ({ text }, form) => {
      if (!text.trim()) return;
      // Vidé tout de suite : ce qui est tapé pendant l'envoi est le message suivant
      const area = form.elements.text;
      area.value = '';
      area.style.height = '';
      try {
        await sendHere({ kind: 'text', text: text.trim() });
      } catch (e) {
        area.value = area.value ? `${text}\n${area.value}` : text;
        area.dispatchEvent(new Event('input'));
        throw e;
      }
    },
    'chat:withdraw': async ({ id }) => {
      if (!(await UI.confirm('Retirer ce message ?', 'Son contenu sera effacé pour vous deux. Ce qui a déjà été vu ou ajouté à un compte ne peut pas être repris.', 'Retirer'))) return;
      await API.coach.withdraw(chat.id, id);
      await poll();
      drawMessages();
    },
    'chat:photo': async ({ id }) => {
      const current = chat;
      const message = current.messages.get(Number(id));
      const { attachment } = await API.coach.attachment(current.id, id);
      const data = await ChatCrypto.decryptAttachment(await sharedKey(peerKeyOf(message), current), current.id, message.sender_id, message.content.attachment, attachment)
        .catch(() => { throw new Error('Cette photo est illisible'); });
      if (chat !== current) return;
      message.url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
      drawMessages();
      const image = document.querySelector(`.chat-photo[src="${message.url}"]`);
      await image.decode();
      image.scrollIntoView({ block: 'center' });
    },
    'chat:menu': () => openMenu(),

    'chat:workout': () => chooseWorkout(),
    'chat:new-workout': () => composeWorkout(null),
    'chat:from-program': async ({ id }) => {
      const { name, exercises } = await API.sessions.get(id);
      composeWorkout({ name, exercises });
    },
    'chat:edit-workout': ({ id }) => composeWorkout(contentOf(id)),
    'chat:diet': () => composeDiet(),
    'chat:save-diet': (data) => {
      const values = (prefix) => Object.fromEntries(MACROS.map(([key]) => [key, parse(data[`${prefix}_${key}`]) || 0]));
      return sendHere({ kind: 'diet', training: values('training'), rest: data.has_rest ? values('rest') : null, note: data.note.trim() }, null, 'Objectifs envoyés');
    },
    'chat:meal': () => composeMeal(),
    'chat:add-food': () => pickFood(),
    'chat:drop-food': ({ index }) => { draft.items.splice(Number(index), 1); redrawDraft(); },
    'chat:save-meal': ({ name }) => {
      if (!draft.items.length) return toast('Ajoute au moins un aliment', 'error');
      if (draft.items.length > 50) return toast('50 aliments au plus par repas', 'error');
      return sendHere({ kind: 'meal', name: name.trim(), items: draft.items }, null, 'Repas envoyé');
    },

    'chat:add-workout': ({ id }) => addWorkout(id),
    'chat:add-diet': async ({ id }) => {
      const { training, rest } = contentOf(id);
      await API.coach.addGoals({ training, rest: rest || null, message: Number(id) });
      await loadAdded(chat);
      drawMessages();
      toast('Objectifs ajoutés. Les tiens sont gardés.');
    },
    'chat:add-meal': ({ id }) => addMeal(id),
    'chat:journal-meal': async ({ id, date, meal_type }) => {
      const { name, items } = contentOf(id);
      await API.meals.import({ name, items: cleanItems(items), date, meal_type });
      UI.closeAllModals();
      toast('Repas ajouté au journal');
    },
    'chat:keep-meal': async ({ id }) => {
      const { name, items } = contentOf(id);
      await API.meals.import({ name, items: cleanItems(items) });
      UI.closeAllModals();
      toast(`${name} gardé en favori`);
    },

    'chat:result': async () => {
      const done = (await API.sessions.list()).filter((s) => !Number(s.is_template)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id).slice(0, 30);
      UI.modal('Quelle séance ?', done.length ? html`
        <ul class="rows">${done.map((s) => html`<li><button type="button" class="row" data-act="chat:send-result" data-id="${s.id}">
          <span class="row-main"><span class="row-title">${s.name}</span><span class="row-sub">${shortDate(s.date)}</span></span>${icon('send')}</button></li>`)}</ul>`
        : html`<p class="muted">Tu n'as pas encore terminé de séance.</p>`);
    },
    'chat:send-result': async ({ id }) => sendHere(resultOf(await API.sessions.get(id)), null, 'Résultat envoyé'),
    'chat:food': () => UI.modal("Journée d'alimentation", html`
      <form class="stack" data-submit="chat:send-food">
        <label class="field">Jour à envoyer<input type="date" name="date" required value="${UI.today()}" max="${UI.today()}"></label>
        <button type="submit" class="btn btn-primary btn-block">Envoyer cette journée</button>
      </form>`),
    'chat:send-food': async ({ date }) => {
      const { entries, totals, goal: target } = await API.nutrition.entries(date);
      if (!entries.length) return toast('Ton journal est vide ce jour-là', 'error');
      const macros = (values) => Object.fromEntries(MACROS.map(([key]) => [key, Math.round(values[key] || 0)]));
      return sendHere({
        kind: 'food', date, totals: macros(totals), goal: target && target.calories > 0 ? macros(target) : null,
        entries: entries.slice().reverse().slice(0, 200).map((e) => ({ name: e.food_name, quantity: e.quantity, unit: e.unit, meal: e.meal_type, calories: Math.round(e.calories) }))
      }, null, 'Journée envoyée');
    },
    'chat:weight': async () => {
      const weights = await API.body.weight();
      const last = weights[weights.length - 1];
      UI.modal('Mon poids', last ? html`
        <div class="stack stack-tight">
          <button type="button" class="btn btn-block" data-act="chat:send-weight" data-days="0">Dernière pesée : ${num(last.weight, 1)} kg, ${shortDate(last.date)}</button>
          <button type="button" class="btn btn-block" data-act="chat:send-weight" data-days="30">Mes pesées des 30 derniers jours</button>
        </div>` : html`<p class="muted">Aucune pesée pour l'instant.</p>`);
    },
    'chat:send-weight': async ({ days }) => {
      const weights = await API.body.weight();
      const recent = Number(days) ? weights.filter((w) => w.date >= UI.addDays(UI.today(), -Number(days))) : [];
      const entries = (recent.length ? recent : weights.slice(-1)).slice(-60).map(({ date, weight }) => ({ date, weight }));
      return sendHere({ kind: 'weight', entries }, null, 'Poids envoyé');
    },
    'chat:measures': async () => {
      const all = (await API.body.measurements()).slice(-15).reverse();
      UI.modal('Mes mensurations', all.length ? html`
        <ul class="rows">${all.map((m) => html`<li><button type="button" class="row" data-act="chat:send-measures" data-id="${m.id}">
          <span class="row-main"><span class="row-title">${shortDate(m.date)}</span><span class="row-sub">${MEASURES.filter(([key]) => m[key] > 0).map(([key, label]) => `${label} ${num(m[key], 1)}`).join(', ')}</span></span>${icon('send')}</button></li>`)}</ul>`
        : html`<p class="muted">Aucune mensuration pour l'instant.</p>`);
    },
    'chat:send-measures': async ({ id }) => {
      const row = (await API.body.measurements()).find((m) => m.id === Number(id));
      return sendHere({ kind: 'measures', date: row.date, values: Object.fromEntries(MEASURES.map(([key]) => [key, row[key]])) }, null, 'Mensurations envoyées');
    },
    'chat:ask': () => UI.modal('Demander des repas', html`
      <form class="stack" data-submit="chat:send-ask">
        <label class="field">Ta demande<textarea name="text" rows="3" required maxlength="1000">Peux-tu me proposer des repas ?</textarea></label>
        <button type="submit" class="btn btn-primary btn-block">Envoyer</button>
      </form>`),
    'chat:send-ask': ({ text }) => sendHere({ kind: 'ask', text: text.trim() }, null, 'Demande envoyée'),
    'chat:pick-photo': async () => {
      const photos = chat.role === 'athlete' ? (await API.body.photos().catch(() => [])).filter((p) => p.url) : [];
      const dialog = UI.modal('Envoyer une photo', html`
        <form class="stack" data-submit="chat:send-photo">
          <label class="field">Depuis cet appareil<input type="file" name="photo" accept="image/*" required></label>
          <button type="submit" class="btn btn-primary btn-block">Envoyer</button>
        </form>
        ${photos.length ? html`<h3>Mes photos de progression</h3><p class="muted">Touche une photo pour l'envoyer.</p>
          <ul class="photos">${photos.map((p, i) => html`<li><button type="button" data-photo="${i}"><img src="${p.url}" alt="Photo du ${UI.formatDate(p.date)}" loading="lazy"><span>${UI.formatDate(p.date)}</span></button></li>`)}</ul>` : ''}`);
      dialog.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-photo]');
        if (!button) return;
        button.disabled = true;
        try {
          const { url, date } = photos[Number(button.dataset.photo)];
          await sendPhoto(new Blob([ChatCrypto.fromBase64(url.split(',')[1])]), date);
        } catch (e) {
          button.disabled = false;
          toast(e.message, 'error');
        }
      });
    },
    'chat:send-photo': ({ photo }) => sendPhoto(photo)
  });

  function setupComposer() {
    const area = document.querySelector('.composer textarea');
    area.addEventListener('input', () => {
      area.style.height = 'auto';
      area.style.height = `${Math.min(area.scrollHeight + 2, 160)}px`;
    });
    // Entrée envoie avec un clavier ; sur un téléphone, elle va à la ligne
    area.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !matchMedia('(hover: hover)').matches) return;
      event.preventDefault();
      area.form.requestSubmit();
    });
  }

  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  window.addEventListener('agoge:logout', () => {
    closeChat();
    clearInterval(badgeTimer);
    ChatKeys.lock();
    overview = null;
    draft = null;
    invited = false;
    unread = 0;
    document.getElementById('chat-badge').hidden = true;
  });

  return { render, open, watch };
})();

window.CoachPage = CoachPage;
