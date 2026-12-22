/* ============================================
   AGOGE - Calculateur de calories (Mifflin-St Jeor)
   ============================================ */
const CalorieCalculator = (() => {
  const { html, num, parse } = UI;

  const ACTIVITY = [
    ['1.2', 'Sédentaire, peu ou pas de sport'],
    ['1.375', 'Léger, 1 à 3 séances par semaine'],
    ['1.55', 'Modéré, 3 à 5 séances par semaine'],
    ['1.725', 'Très actif, 6 à 7 séances par semaine'],
    ['1.9', 'Extrême, sport intense et travail physique']
  ];
  // Objectif : part des calories de maintien, protéines par kg de poids
  const GOALS = {
    maintien: { label: 'Maintien', ratio: 1, protein: 1.8 },
    prise_masse: { label: 'Prise de masse', ratio: 1.15, protein: 1.8 },
    force: { label: 'Force', ratio: 1.15, protein: 1.8 },
    seche: { label: 'Sèche', ratio: 0.8, protein: 2.2 }
  };

  function compute({ sex, weight, height, age, activity, goal }) {
    const target = GOALS[goal];
    const base = 10 * weight + 6.25 * height - 5 * age + (sex === 'female' ? -161 : 5);
    // Pas de déficit pendant la croissance, et jamais moins que ce que le corps dépense au repos
    const growing = age < 18 && target.ratio < 1;
    const wanted = base * Number(activity) * (growing ? 1 : target.ratio);
    const calories = Math.round(Math.max(wanted, base));
    const proteins = Math.round(target.protein * weight);
    const fats = Math.round((calories * 0.275) / 9);
    const carbs = Math.round((calories - proteins * 4 - fats * 9) / 4);
    const note = growing ? "Avant 18 ans, le calcul reste au maintien. Pour perdre du poids, vois d'abord un médecin."
      : wanted < base ? 'Limité à ce que ton corps dépense au repos.' : '';
    return { goals: { calories, proteins, carbs, fats, weight_kg: weight }, note };
  }

  function read(form) {
    const data = Object.fromEntries(new FormData(form));
    return { ...data, weight: parse(data.weight), height: parse(data.height), age: parse(data.age) };
  }

  const isComplete = ({ weight, height, age }) => weight >= 20 && height >= 100 && age >= 10;

  function resultHtml(result) {
    if (!result) return html`<p class="muted">Remplis le poids, la taille et l'âge pour voir le résultat.</p>`;
    const { calories, proteins, carbs, fats } = result.goals;
    if (carbs < 0) return html`<p class="form-error">Ces calories sont trop basses pour cette répartition.</p>`;
    return html`
      <p class="calc-total"><strong>${num(calories)}</strong> kcal par jour</p>
      <p class="muted">Protéines ${num(proteins)} g, glucides ${num(carbs)} g, lipides ${num(fats)} g</p>
      ${result.note ? html`<p class="muted">${result.note}</p>` : ''}`;
  }

  // onUse reçoit { calories, proteins, carbs, fats, weight_kg }
  async function open(onUse) {
    const profile = await API.profile().catch(() => ({}));
    const isFemale = ['female', 'F', 'femme'].includes(profile.sex);
    const goal = GOALS[profile.goal] ? profile.goal : 'maintien';
    const level = profile.activity || '1.55';
    const dialog = UI.modal('Calculer mes besoins', html`
      <form class="stack">
        <div class="field-row">
          <label class="field">Sexe
            <select name="sex">
              <option value="male">Homme</option>
              <option value="female" ${isFemale ? html`selected` : ''}>Femme</option>
            </select>
          </label>
          <label class="field">Âge<input type="number" name="age" min="10" max="120" inputmode="numeric" value="${profile.age}"></label>
        </div>
        <div class="field-row">
          <label class="field">Poids (kg)<input type="number" name="weight" min="20" max="400" step="any" inputmode="decimal" value="${profile.current_weight}"></label>
          <label class="field">Taille (cm)<input type="number" name="height" min="100" max="250" inputmode="numeric" value="${profile.height}"></label>
        </div>
        <label class="field">Activité
          <select name="activity">${ACTIVITY.map(([value, label]) => html`<option value="${value}" ${value === level ? html`selected` : ''}>${label}</option>`)}</select>
        </label>
        <label class="field">Objectif
          <select name="goal">${Object.entries(GOALS).map(([id, g]) => html`<option value="${id}" ${id === goal ? html`selected` : ''}>${g.label}</option>`)}</select>
        </label>
        <div class="calc-result" aria-live="polite"></div>
        <button type="submit" class="btn btn-primary btn-block">Utiliser ce résultat</button>
        <p class="hint">Estimation indicative, elle ne remplace pas l'avis d'un professionnel de santé.</p>
      </form>`);

    const form = dialog.querySelector('form');
    const update = () => {
      const values = read(form);
      const result = isComplete(values) ? compute(values) : null;
      UI.setHtml(dialog.querySelector('.calc-result'), resultHtml(result));
      form.querySelector('[type="submit"]').disabled = !result || result.goals.carbs < 0;
    };
    form.addEventListener('input', update);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const { sex, age, height, activity, goal: aim, ...values } = read(form);
      const { goals } = compute({ sex, age, height, activity, goal: aim, ...values });
      dialog.close();
      // Le profil garde ces réponses : le prochain calcul est déjà rempli
      API.updateProfile({ sex, age, height, activity, goal: aim }).catch((e) => console.warn('Profil non mis à jour :', e.message));
      onUse(goals);
    });
    update();
  }

  return { open, compute };
})();

window.CalorieCalculator = CalorieCalculator;
