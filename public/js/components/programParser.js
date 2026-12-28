/* ============================================
   AGOGE - Lecture d'un programme écrit en texte libre
   Tout se passe dans l'appareil : le texte des notes n'est envoyé nulle part.

   Chaque ligne est fouillée motif par motif (repos, charge, séries, répétitions). Ce qui est
   reconnu est remplacé par des « ¦ » ; ce qui reste est le nom de l'exercice.
   ============================================ */
const ProgramParser = (() => {
  const MAX_EXERCISES = 40;
  const MAX_SETS = 30;
  const MAX_REPS_TEXT = 20;

  const plain = (text) => String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const singular = (text) => plain(text).replace(/s\b/g, '');

  // ---------- VOCABULAIRE ----------
  // Sert à trouver le muscle, et à distinguer un exercice sans chiffre d'une remarque. Le premier motif reconnu gagne.
  // « shared » : le muscle dépend des gens, celui du titre passe avant.
  const EXERCISES = [
    [/\b(leg curl|ischio|roumain|rdl|good morning|nordic|jambes? tendues?)/, 'Ischio-jambiers'],
    [/\b(hip thrust|fessier|glute|abduct|pont|kickback fess)/, 'Fessiers'],
    [/\badduct/, 'Fessiers', 'shared'],
    [/\b(mollets? (debout|assis|presse)|extensions? (des )?mollets?|calf|calves)/, 'Mollets'],
    [/\b(crunch|gainage|planche|plank|abdo|releves? (de )?(jambe|genou|buste)|russian|sit up|roue|leg raise|mountain climber)/, 'Abdominaux'],
    [/\b(poignets?|wrist|avant bras|farmer)/, 'Avant-bras'],
    [/\b(triceps|barre au front|skull|pushdown|kickback|dips? (banc|serre))/, 'Triceps'],
    [/\b(curl|biceps|pupitre|larry scott)/, 'Biceps'],
    [/\b(militaire|overhead|ohp|epaules?|shoulder|elevations?|laterale?s?|oiseau|face pull|arnold|shrug|haussement|menton|lateral raise)/, 'Épaules'],
    [/\b(developpe|bench|pompes?|push ups?|dips?|ecarte|(incline|decline)( \w+)? press|pec deck|butterfly|chest|fly|flyes|vis a vis|poulie vis)/, 'Pectoraux'],
    [/\b(tirage|rowing|row|tractions?|pull ups?|chin ups?|pulldown|pull over|pullover|souleve|deadlift|lombaires?|back extension|hyperextension)/, 'Dos'],
    [/\b(squat|presse|leg press|leg ext|fentes?|lunge|hack|bulgare|step up|sissy|front squat|chaise)/, 'Quadriceps'],
    [/\b(velo|rameur|tapis|course( a pied)?$|corde a sauter|elliptique|cardio|burpees?|marche|running|run|thruster|clean|snatch|arrache|epaule jete|kettlebell|swing|press)/, null]
  ];
  // Se fait à la durée : « Course 30 min », « Vélo 1h15 »
  const CARDIO = /\b(velo|rameur|tapis|course|courir|footing|jogging|corde a sauter|elliptique|cardio|marche|marcher|running|run|natation|nage|escaliers?|stairmaster|hiit|bike|treadmill|walk)\b/;
  const known = (name) => EXERCISES.find(([pattern]) => pattern.test(plain(name)));

  const ABBREVIATIONS = [
    [/^dc\b/i, 'Développé couché'], [/^di\b/i, 'Développé incliné'], [/^dm\b/i, 'Développé militaire'], [/^ohp\b/i, 'Développé militaire'],
    [/^sdt\b/i, 'Soulevé de terre'], [/^rdl\b/i, 'Soulevé de terre roumain'],
    [/^d[eé]v\b\.?/i, 'Développé'], [/^[eé]l[eé]v?\.? lat\b\.?/i, 'Élévations latérales']
  ];

  const MUSCLES = {
    pec: 'Pectoraux', pectoraux: 'Pectoraux', poitrine: 'Pectoraux', chest: 'Pectoraux',
    do: 'Dos', back: 'Dos', epaule: 'Épaules', deltoide: 'Épaules', shoulder: 'Épaules', bicep: 'Biceps', tricep: 'Triceps',
    quadricep: 'Quadriceps', quadri: 'Quadriceps', quad: 'Quadriceps', cuisse: 'Quadriceps', ischio: 'Ischio-jambiers', jambier: null,
    fessier: 'Fessiers', glute: 'Fessiers', mollet: 'Mollets', abdo: 'Abdominaux', abdominaux: 'Abdominaux', ab: 'Abdominaux', core: 'Abdominaux',
    bra: null, arm: null, jambe: null, leg: null, avant: null, trapeze: 'Dos', lombaire: 'Dos'
  };

  // Ce qui peut accompagner un muscle dans un titre : « Dos largeur », « Pecs / Triceps A », « Jambes lourd (lundi) »
  const TITLE_WORDS = /^([a-f]|et|and|day|jour|le|du|de|largeur|epaisseur|lourd|leger|force|volume|hypertrophie|lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche)$/;

  const DAYS = 'lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|monday|tuesday|wednesday|thursday|friday|saturday|sunday';
  // Un titre de séance
  const SESSION = new RegExp(`^(seance|session|jour|day|j ?\\d|entrainement|workout|training|routine|programme|${DAYS}|push|pull|legs|leg day|upper|lower|full ?body|half ?body|haut|bas|ppl)\\b`);
  // Un titre à l'intérieur d'une séance
  const SECTION = /^(echauffement|warm ?up|finisher|finition|cardio|etirements?|stretching|retour au calme|bloc|circuit|super ?set|bi ?set|tri ?set|exercices?|partie|force|accessoires?|isolation)\b[\w ]{0,12}$/;
  const WEEK = /^(semaine|week|phase|cycle|mois) ?\d+$/;
  const EQUIPMENT = /^(aux? |a la |avec )?(halteres?|barre|poulie|machine|smith|elastique|corde|kettlebell|assis|debout|allonge|incline|decline|prise|unilateral|guide|libre|multipower)/;

  // ---------- MOTIFS ----------
  const START = String.raw`(^|[^\p{L}\d])`;
  const N = String.raw`\d{1,3}(?:[.,]\d{1,2})?`;
  const KG = String.raw`(?:kgs?|kilos?|lbs?)(?!\p{L})`;
  const SERIES = String.raw`(?:s[ée]ries?|sets?|tours?)(?!\p{L})`;
  const REPS_WORD = String.raw`r[ée]p(?:s|[ée]tition(?:s)?|[ée]ts?)?(?!\p{L})\.?`;
  const SIDE = String.raw`(?:(?:par|\/|chaque|de chaque|each|per)\s*(?:jambe|bras|c[ôo]t[ée]|leg|arm|side)s?)`;
  // Un nombre de répétitions n'est suivi ni d'une charge, ni d'un « x »
  const COUNT = String.raw`\d{1,3}(?!\d|(?:[.,]\d{1,2})?\s*(?:kg|kilo|lbs?|%|°))`;
  const LIST = String.raw`${COUNT}(?:\s*(?:[-\/,+]|à)\s*${COUNT}(?!\s*x\s*\d))*`;
  const STEPS = String.raw`(?:pas(?=\s*(?:$|[,;.(])))`;
  const TIME = String.raw`(?:\d{1,3}\s*-\s*)?\d{1,3}\s*(?:(?:min|mn|')\s*\d{2}(?:\s*s(?:ec)?)?|secondes?|sec|s|"|''|minutes?|min|mn|'|m[èe]tres?|m)(?![\p{L}\d])`;
  const MAX = String.raw`(?:max(?:i|imum)?|amrap|(?:à l')?[ée]chec|failure)(?!\p{L})`;
  const REPS = `(?:${TIME}|${MAX}|${LIST})`;
  const DROP = String.raw`(?:d[ée]gressi(?:ve|f)s?|drop[ -]?sets?)(?!\p{L})`;
  const LAST = String.raw`(?:(?:la |en )?derni[èe]re?(?: s[ée]rie)?|last(?: set)?)`;
  const REST = String.raw`(?:\d{1,3}\s*(?:-|à)\s*)?\d{1,3}\s*(?:(?:minutes?|min|mn|m|'|:)\s*\d{2}(?!\d)(?:\s*(?:secondes?|sec|s|"))?|minutes?|min|mn|m|''|'|secondes?|sec|s|")(?![\p{L}\d])`;
  const REST_WORD = String.raw`(?:temps de repos|repos|r[ée]cup[ée]ration|r[ée]cup|rest|pause|r)(?!\p{L})`;

  const toNumber = (text) => parseFloat(String(text).replace(',', '.'));
  const toKg = (value, unit) => {
    const weight = toNumber(value);
    return /^lb/i.test(unit || '') ? Math.round(weight * 0.4536 * 2) / 2 : weight;
  };

  // "1min30", "1'30", "90s", "2 min", "90", "60-90s" (la plus longue) → secondes
  function toSeconds(text) {
    const value = text.toLowerCase().replace(/^\s*\d+\s*(?:-|à)\s*(?=\d)/, '').replace(/''/g, '"');
    const [, first, unit = '', rest] = /(\d+)\s*(minutes?|min|mn|m|'|:|s|")?[a-z]*\s*(\d{2})?/.exec(value);
    if (/^(m|'|:)/.test(unit)) return Number(first) * 60 + Number(rest || 0);
    return unit || Number(first) >= 10 ? Number(first) : Number(first) * 60;
  }

  // "8-10" → une fourchette ; "12,10,8" ou "12/10/8/6" → une valeur par série
  function readReps(text) {
    const value = text.trim().toLowerCase();
    if (new RegExp(`^${MAX}$`, 'iu').test(value)) return { reps: ['max'] };
    if (value === 'dégressive') return { reps: [value] };
    if (new RegExp(`^${TIME}$`, 'iu').test(value)) {
      return { reps: [value.replace(/\s+/g, '').replace(/(\d)(secondes?|sec|s|"|'')$/, '$1 s').replace(/(minutes?|min|mn|')(?=\d|$)/, ' min ').replace(/m[eè]tres?$|m$/, ' m').trim()] };
    }
    const numbers = value.match(/\d+/g);
    if (/à/.test(value) && numbers.length === 2 && Number(numbers[1]) > 30) return { reps: [numbers[0]], weight: Number(numbers[1]) };
    if (/\+/.test(value)) return { reps: [value.replace(/\s+/g, '')] };
    if (numbers.length === 2 && !/,/.test(value)) return { reps: [numbers.join('-')], pair: numbers };
    return { reps: numbers };
  }

  // ---------- UNE LIGNE ----------
  const BULLET = /^\s*(?:[-*•·▪◦‣►▶➤>=–—#]+(?!\d)|\[[ xX✓]?\]|\(?\d{1,2}[.)](?=\s*\D)|\d{1,2}\/\s|\d{1,2}\s?-\s(?=\p{L})|\d{1,2}[.)]\s|[A-Ea-e]\d?[.)]\s|(?:exercice|exo|ex)\s*\d*\s*[:.)-]|s[ée]rie\s*(?:n°)?\s*\d+\s*[:.)-]?)\s*/iu;

  function normalize(line) {
    let text = line.slice(0, 300).replace(/\*\*|__/g, ' ').replace(/[\u00a0\u202f\t]/g, ' ').replace(/[×✕✖*]/g, 'x').replace(/[–—−]/g, '-').replace(/[’‘´`]/g, "'").replace(/[“”″]/g, '"')
      .replace(/′/g, "'").replace(/(?:->|→|=>|➡)/g, ' : ').replace(/[\p{Extended_Pictographic}\ufe0f\u20e3\u200d]/gu, ' ').replace(/(\d)\s*x\s*\(?\s*(?=\d|max)/gi, '$1x');
    if (/^\s*(\*(?!\*)|[•-])/.test(line)) text = text.replace(/^\s*[x-]\s*/, ' ');
    for (let before = ''; before !== text;) { before = text; text = text.replace(BULLET, ''); }
    return text.trim();
  }

  // Une heure ne se lit ainsi que pour le cardio : « Lundi 18h » est un horaire
  const hoursToMinutes = (text) => (CARDIO.test(plain(text))
    ? text.replace(/(?<![\d,.])(\d)\s*h(?:eures?)?\s*([0-5]\d)?(?![\p{L}\d])/giu, (match, hours, minutes) => `${hours * 60 + Number(minutes || 0)} min`)
    : text);

  // Une seule durée, en minutes : un minuteur de cardio. « Rameur 5x500 m » ou « 8x30 s » restent des séries.
  function cardioSeconds(name, sets) {
    if (sets.length !== 1 || sets[0].target_weight || !CARDIO.test(plain(name))) return null;
    if (!/^(\d+-)?\d+ min( \d\d( s)?)?$/.test(sets[0].target_reps || '')) return null;
    const seconds = toSeconds(sets[0].target_reps);
    return seconds >= 60 && seconds <= 36000 ? seconds : null;
  }

  // Groupes de séries, charges et repos trouvés dans la ligne, puis le nom qui reste
  function parseLine(line) {
    let text = hoursToMinutes(normalize(line));
    const groups = [];
    const weights = [];
    const ignored = [];
    let rest = null;

    const take = (source, use) => {
      text = text.replace(new RegExp(START + source, 'giu'), (match, lead, ...args) => {
        const at = args[args.findIndex((arg) => typeof arg === 'number')];
        return use(args, at) === false ? match : lead + '¦'.repeat(match.length - lead.length);
      });
    };
    const add = (at, count, reps, weight = null, side = '') => {
      const read = reps ? readReps(reps) : { reps: [] };
      let list = read.reps;
      // « 2x12/10 » : une valeur pour chacune des deux séries. « 3x8/10 » : une fourchette.
      if (read.pair && count === 2 && /\//.test(reps)) list = read.pair;
      const each = side && side.replace(/^\//, 'par ').replace(/\s+/g, ' ').trim();
      if (each) list = list.map((r) => `${r} ${each}`);
      groups.push({ at, side: each, count: Math.max(count || 0, list.length > 1 ? list.length : 0) || null, reps: list, weight: weight ?? read.weight ?? null });
    };

    // Ce qu'Agoge ne sait pas garder : signalé dans l'aperçu
    const note = ([value]) => { ignored.push(value.trim()); };
    // « pause 2 s en bas » est une consigne, pas un temps de repos
    const setRest = ([value]) => {
      const seconds = toSeconds(value);
      if (seconds >= 10) rest = seconds;
      else ignored.push(`pause ${value.trim()}`);
    };
    take(String.raw`(tempo\s*:?\s*[\dx](?:[\-\/. ]?[\dx])*)`, note);
    take(String.raw`((?:rpe|rir)\s*:?\s*\d{1,2}(?:[.,]5)?(?:\s*-\s*\d{1,2})?|\d\s*rir(?!\p{L}))`, note);
    take(String.raw`(?:à\s*)?(\d{1,3}\s*%(?:\s*(?:du |de la |de )?(?:1?\s*rm|max))?)`, note);

    take(String.raw`${REST_WORD}\s*(?:de|entre (?:les |chaque )?s[ée]ries?)?\s*[:=]?\s*(${REST}|\d{2,3}(?!\d|\s*kg))(?:\s*entre (?:les |chaque )?s[ée]ries?)?`, setRest);
    take(String.raw`(${REST})\s*(?:de\s*)?${REST_WORD}(?:\s*entre (?:les |chaque )?s[ée]ries?)?`, setRest);
    take(String.raw`(?:poids du corps|poids de corps|pdc|bodyweight|bw)(?!\p{L})`, () => {});

    // « dernière en dégressif », « + 1 dégressive »
    let lastDrop = false;
    take(`(?:${LAST}\\s*(?:en\\s*|:\\s*)?${DROP}|${DROP}\\s*(?:sur |à )?(?:la )?${LAST})`, () => { lastDrop = true; });
    take(`(\\d{1,2})\\s*(?:x|${SERIES})?\\s*(?:en\\s*)?${DROP}`, ([count], at) => add(at, Number(count), 'dégressive'));

    // 80kg x 8 x 3, puis 80kg x 8, 8, 7
    take(`(${N})\\s*(${KG})\\s*x\\s*(${COUNT})\\s*x\\s*(\\d{1,2})(?!\\d)`, ([weight, unit, reps, count], at) => add(at, Number(count), reps, toKg(weight, unit)));
    take(`(${N})\\s*(${KG})\\s*(?:x|pour|:)\\s*(${REPS})(?!\\s*x)(?:\\s*${REPS_WORD})?`, ([weight, unit, reps], at) => add(at, 1, reps, toKg(weight, unit)));
    // 4x10, 4x10x60, 4x8-10 à 60kg, et 60x10 quand le premier nombre est trop grand pour des séries
    take(`(${N})\\s*x\\s*(${REPS})(?:\\s*${REPS_WORD})?(?:\\s*(${SIDE}|${STEPS}))?(?:\\s*(x|@|à)\\s*\\+?(${N})(?!\\d|\\s*[x%])\\s*(${KG})?)?`, ([first, reps, side, link, weight, unit], at) => {
      const count = toNumber(first);
      if (count > 15 || !Number.isInteger(count)) return add(at, 1, reps, count, side);
      // « 10x60 » : 60 répétitions par série n'existent guère, c'est 10 répétitions à 60 kg
      if (count >= 5 && !weight && /^\d+$/.test(reps) && Number(reps) >= 40) return add(at, 1, first, Number(reps), side);
      if (link === '@' && !unit && toNumber(weight) <= 10) {
        ignored.push(`RPE ${weight}`);
        return add(at, count, reps, null, side);
      }
      return add(at, count, reps, weight ? toKg(weight, unit) : null, side);
    });
    // 10 reps x 4 séries, puis 4 séries de 10
    take(`(${REPS})\\s*${REPS_WORD}\\s*(?:x|sur|pour|-|,)?\\s*(\\d{1,2})\\s*${SERIES}`, ([reps, count], at) => add(at, Number(count), reps));
    take(`(\\d{1,2})\\s*${SERIES}\\s*(?:de|d'|of|x|:|à|-|,|\\()?\\s*(${REPS})?(?:\\s*${REPS_WORD})?(?:\\s*(${SIDE}|${STEPS}))?`, ([count, reps, side], at) => add(at, Number(count), reps, null, side));
    // 12-10-8-6
    take(`(${COUNT}(?:\\s*[-\\/,]\\s*${COUNT}){2,})(?!\\s*[-\\/,]\\s*\\d)(?:\\s*${REPS_WORD})?`, ([list], at) => {
      const values = list.split(/\D+/).filter(Boolean).map(Number);
      // « 12/10/8 60/70/80 » : la deuxième liste donne les charges
      if (groups.some((g) => g.weight === null && g.reps.length === values.length)) weights.push({ at, values });
      else add(at, 1, list);
    });
    // 10 x 60kg, 10 reps à 60kg, 12 @ 60. « 2x20kg » à côté de séries : deux haltères de 20 kg
    take(`(${COUNT}|\\d{1,3})\\s*(?:${REPS_WORD}\\s*)?(x|à|@|avec)\\s*(${N})(?!\\d)\\s*(${KG})?`, ([reps, link, weight, unit], at) => {
      if (!unit && link !== '@') return false;
      if (reps === '2' && link === 'x' && /¦/.test(text)) weights.push({ at, values: [toKg(weight, unit)] });
      else if (link === 'à' && (groups.length || Number(reps) > 30)) weights.push({ at, values: [toKg(reps, unit), toKg(weight, unit)] });
      else add(at, 1, reps, toKg(weight, unit));
      return true;
    });
    // 60kg, +10kg, 60/70/80kg
    take(`(?:(?:charge|poids|lest[ée]?|avec|à|@)\\s*:?\\s*)?\\+?\\s*(${N}(?:\\s*(?:[-\\/,;]|à)\\s*${N})*)\\s*(${KG})(?:\\s*(?:par|\\/)\\s*(?:bras|halt[èe]res?|c[ôo]t[ée]s?|main))?`,
      ([values, unit], at) => { weights.push({ at, values: values.split(/\s*(?:[-/;à]|,(?!\d{1,2}(?:\D|$))|,\s)\s*/).map((v) => toKg(v, unit)) }); });
    take(`(${REPS})\\s*${REPS_WORD}(?:\\s*(${SIDE}))?`, ([reps, side], at) => add(at, null, reps, null, side));
    take(`(${SIDE})`, ([side]) => {
      const group = groups[groups.length - 1];
      if (!group) return false;
      group.reps = group.reps.map((r) => `${r} ${side}`);
      return true;
    });
    // Une durée seule : le repos si les répétitions sont connues, sinon la durée de l'effort
    take(`(${TIME})`, ([value], at) => {
      if (groups.some((g) => g.reps.length) && !/m[èe]?t?r?e?s?$/i.test(value)) rest = rest ?? toSeconds(value);
      else add(at, null, value);
    });
    take(`(${MAX})`, (args, at) => add(at, null, 'max'));
    // « 4x10 80 » : un nombre seul après les séries est la charge
    if (groups.some((g) => g.weight === null) && !weights.length) {
      take(`(${N})(?=\\s*(?:$|¦))`, ([value], at) => { weights.push({ at, values: [toNumber(value)] }); });
    }

    mergeWeights(groups.sort((a, b) => a.at - b.at), weights);
    // « 2x6-8 + 1x10-12 par jambe » : la précision vaut pour toutes les séries
    const [side] = groups.map((g) => g.side).filter(Boolean);
    if (side) groups.filter((g) => !g.side && /\d$/.test(g.reps[0])).forEach((g) => { g.reps = g.reps.map((r) => `${r} ${side}`); });

    const pieces = text.split(/¦+/).map(clean).filter(Boolean);
    const words = pieces.filter((piece) => /\p{L}{2}/u.test(piece));
    const main = words.find((piece) => known(expand(piece))) || words[0] || '';
    let name = main;
    for (const piece of pieces) {
      if (piece === main) continue;
      if (EQUIPMENT.test(plain(piece))) name = `${name} ${piece}`;
      else ignored.push(piece);
    }
    return { name, groups: mergeCounts(groups), lastDrop, rest, weights: groups.length ? [] : weights.flatMap((w) => w.values), ignored: ignored.filter((piece) => /[\p{L}\d]{2}|\d/u.test(piece)) };
  }

  // Retire la ponctuation et les petits mots restés aux deux bouts
  function clean(piece) {
    let text = piece.replace(/\(\s*\)/g, ' ').replace(/^\s*\(([^()]*)\)\s*$/, '$1');
    if ((text.match(/\(/g) || []).length !== (text.match(/\)/g) || []).length) text = text.replace(/[()]/g, ' ');
    for (let before = ''; before !== text;) {
      before = text;
      text = text.trim().replace(/^[\s:;,.\-/|=+@°]+|[\s:;,.\-/|=+@]+$/g, '').replace(/^(?:à|de|x|puis|et|en)\s+|\s+(?:à|de|avec|x|en|pour|puis|et|par)$/iu, '');
    }
    return text.replace(/\s+/g, ' ');
  }

  // Une charge écrite à part va au groupe qui la précède, sinon au suivant, sinon à tous
  function mergeWeights(groups, weights) {
    const free = groups.filter((g) => g.weight === null);
    if (!free.length || !weights.length) return;
    if (free.length === 1) { free[0].weight = weights.flatMap((w) => w.values); return; }
    for (const { at, values } of weights) {
      const open = free.filter((g) => g.weight === null);
      const target = open.filter((g) => g.at < at).pop() || open[0];
      if (target) target.weight = values;
    }
    if (weights.length === 1) free.forEach((g) => { g.weight = weights[0].values; });
  }

  // « 3 séries, 12 reps » : deux morceaux du même groupe
  function mergeCounts(groups) {
    return groups.reduce((out, group) => {
      const last = out[out.length - 1];
      if (last && !last.reps.length && !group.count) Object.assign(last, { reps: group.reps, weight: last.weight ?? group.weight });
      else if (last && !last.count && last.reps.length && !group.reps.length) last.count = group.count;
      else out.push(group);
      return out;
    }, []);
  }

  function toSets(groups, lastDrop) {
    const sets = groups.flatMap(({ count, reps, weight }) => {
      const loads = [].concat(weight ?? 0);
      const total = Math.min(count || Math.max(1, reps.length), MAX_SETS);
      // Deux charges pour plus de deux séries : une fourchette, on part de la plus légère
      const perSet = loads.length > 2 || loads.length === total;
      return Array.from({ length: total }, (_, i) => ({
        target_reps: (reps[Math.min(i, reps.length - 1)] || '').slice(0, MAX_REPS_TEXT) || null,
        target_weight: perSet ? loads[Math.min(i, loads.length - 1)] : loads[0]
      }));
    }).slice(0, MAX_SETS);
    const last = sets[sets.length - 1];
    if (lastDrop) last.target_reps = [last.target_reps, 'dégressive'].filter(Boolean).join(' ').slice(0, MAX_REPS_TEXT);
    return sets;
  }

  // ---------- TABLEAUX (Excel, Sheets, Notion) ----------
  const COLUMNS = [['name', /exercice|exo|mouvement|exercise|nom/], ['sets', /serie|set|tour/], ['reps', /rep(?!os)/], ['weight', /charge|poids|kg|weight/], ['rest', /repos|recup|rest|pause/]];

  // Remet une ligne de tableau sous la forme « Squat 4x10 80kg repos 90 »
  function tableReader() {
    let columns = ['name', 'sets', 'reps', 'weight', 'rest'];
    return (line) => {
      if (!/\t|\|/.test(line)) return line;
      const cells = line.trim().replace(/^\||\|$/g, '').split(/\t|\|/).map((cell) => cell.trim());
      if (cells.every((cell) => /^:?-*:?$/.test(cell))) return '';
      const titles = cells.map((cell) => (COLUMNS.find(([, pattern]) => pattern.test(plain(cell))) || [])[0]);
      if (titles.includes('name') && titles.some((t) => t === 'sets' || t === 'reps')) { columns = titles; return ''; }
      const get = (column) => cells[columns.indexOf(column)] || '';
      if (!/^\d{1,2}$/.test(get('sets')) || !get('reps')) return cells.join(' ');
      const weight = get('weight');
      const pause = get('rest');
      return `${get('name')} ${get('sets')}x${get('reps')} ${/^[\d.,/-]+$/.test(weight) ? `${weight}kg` : weight} ${pause && /^\d/.test(pause) ? `repos ${pause}` : pause}`;
    };
  }

  // « DC 4x10, Dips 3x12 » : deux exercices sur la même ligne
  function splitLine(line) {
    const parts = line.split(/[,;]\s+|\s[+/]\s/);
    if (parts.length < 2) return [line];
    const starts = parts.map((part, i) => {
      const { name, groups } = parseLine(part);
      return Boolean(i && groups.length && known(expand(name)));
    });
    if (!starts.some(Boolean) || !parseLine(parts[0]).groups.length) return [line];
    return parts.reduce((out, part, i) => (starts[i] ? [...out, part] : [...out.slice(0, -1), out.length ? `${out[out.length - 1]}, ${part}` : part]), []);
  }

  const expand = (name) => ABBREVIATIONS.reduce((text, [pattern, full]) => text.replace(pattern, full), name);

  // ---------- TITRES ----------
  // Les muscles d'un titre comme « Pecs / Triceps », ou null si ce n'en est pas un
  function musclesOf(line) {
    const words = singular(line.replace(/\d+/g, ' ')).split(' ').filter((w) => w && !TITLE_WORDS.test(w));
    if (!words.length || !words.every((w) => w in MUSCLES)) return null;
    return [...new Set(words.map((w) => MUSCLES[w]))].filter(Boolean);
  }

  const capitalize = (text) => {
    const lower = text.length > 4 && text === text.toUpperCase() ? text.toLowerCase() : text;
    // « SÉANCE A » devient « Séance A »
    return lower.charAt(0).toUpperCase() + lower.slice(1).replace(/ [a-z]$/, (letter) => letter.toUpperCase());
  };

  function classify(line) {
    const text = normalize(line);
    const words = plain(text);
    if (!words) return { type: 'blank' };
    const title = clean(text);
    const scheme = /\d\s*x\s*\d/i.test(text);
    if (WEEK.test(words)) return { type: 'week', title };
    if (!scheme && SESSION.test(words) && !(known(text) && !/[:]/.test(text) && !new RegExp(`^(seance|jour|day|session|${DAYS})\\b`).test(words))) return { type: 'session', title };
    if (!scheme && musclesOf(text)) return { type: 'muscles', title, muscles: musclesOf(text) };
    const parsed = parseLine(line);
    if (!parsed.name) return { type: parsed.groups.length || parsed.weights.length || parsed.rest ? 'sets' : 'blank', parsed };
    if (parsed.groups.length || parsed.weights.length) return { type: 'exercise', parsed };
    if (SECTION.test(words)) return { type: 'section', title };
    if (/^\s*#/.test(line) || /:\s*$/.test(line)) return { type: 'text', title, parsed, strong: true };
    return { type: 'text', title, parsed };
  }

  // « – Pecs / Triceps » avec « Pecs » et « Triceps » dessous : marque les titres de séance et ceux qui sont
  // à l'intérieur d'une séance. Ne marque rien quand tous les titres se ressemblent.
  function markLevels(lines) {
    const sign = ({ line }) => (/^\s*(#+|\*\*|[-–—]|[*•·▪◦‣►▶➤>])/.exec(line) || ['', ''])[1].replace(/[–—]/, '-');
    const alone = (item) => item === lines[0] || lines[lines.indexOf(item) - 1].type === 'blank';
    const titles = lines.filter((l) => l.type === 'session' || l.type === 'muscles');
    if (!titles.length) return;

    // Un signe que seuls les titres portent, pas les exercices
    const main = sign(titles[0]);
    const signed = main ? lines.filter((l) => l.type !== 'blank' && sign(l) === main) : [];
    if (signed.length > 1 && signed.every((l) => titles.includes(l) || (l.type === 'text' && alone(l)))
      && titles.every((l) => l.type === 'muscles' || signed.includes(l))) {
      titles.forEach((l) => { l.level = 'section'; });
      signed.forEach((l) => { l.level = 'session'; });
      return;
    }
    // Des titres après une ligne vide, d'autres collés à ce qui précède
    const apart = titles.filter(alone);
    if (apart.length > 1 && apart.length < titles.length && titles.every((l) => l.type === 'muscles')) {
      titles.forEach((l) => { l.level = apart.includes(l) ? 'session' : 'section'; });
    }
  }

  // ---------- TOUT LE TEXTE ----------
  // library : exercices déjà connus d'Agoge, pour reprendre leur nom exact et leur muscle
  function parse(source, library = []) {
    const byName = new Map(library.map((ex) => [singular(ex.name), ex]));
    const read = tableReader();
    const lines = String(source).split(/\r?\n/).map(read).flatMap((line) => {
      // « Lundi : squat 4x8 » : le titre et le premier exercice sur la même ligne
      const [, title, content] = /^([^:]{2,40}):\s*(.+)$/.exec(normalize(line)) || [];
      const isTitle = title && ['session', 'muscles'].includes(classify(title).type);
      const first = isTitle && parseLine(splitLine(content)[0]);
      return first && first.name && first.groups.length ? [title, ...splitLine(content)] : splitLine(line);
    }).map((line) => ({ line, ...classify(line) }));

    const sessions = [];
    const ignored = [];
    markLevels(lines);
    const hasSessions = lines.some((l) => l.type === 'session' || (l.type === 'text' && l.level));
    let week = '';
    let muscle = null;
    let current = null;
    let exercise = null;

    const open = (title) => {
      current = { name: [week, capitalize(title)].filter(Boolean).join(', ').slice(0, 255), exercises: [], rest: null };
      sessions.push(current);
      exercise = null;
      muscle = null;
    };
    const addExercise = ({ name, groups, lastDrop, rest, weights, ignored: notes }) => {
      if (!current) open('Programme importé');
      const full = expand(name);
      const match = byName.get(singular(full));
      const [, own, shared] = known(full) || [];
      exercise = {
        name: (match ? match.name : capitalize(full)).slice(0, 255),
        muscle_group: (match && match.muscle_group) || (musclesOf(full) || [])[0] || (shared && muscle) || own || muscle || null,
        rest_seconds: rest, defaultRest: match && match.rest_seconds, groups: [...groups], lastDrop, weights
      };
      current.exercises.push(exercise);
      ignored.push(...notes.map((text) => `${exercise.name} : ${text}`));
    };

    lines.forEach((item, i) => {
      const { type, title, parsed, level } = item;
      if (type === 'blank') return;
      if (type === 'week') { week = capitalize(title); current = null; return; }
      if (type === 'session' || (type === 'text' && level)) { open(title); return; }
      if (type === 'section') { exercise = null; muscle = null; return; }
      if (type === 'muscles') {
        if (level ? level === 'session' : !hasSessions) open(title);
        exercise = null;
        muscle = item.muscles.length === 1 ? item.muscles[0] : null;
        return;
      }
      if (type === 'exercise') { addExercise(parsed); return; }
      if (type === 'sets') {
        if (exercise) {
          exercise.groups = mergeCounts([...exercise.groups, ...parsed.groups]);
          exercise.lastDrop = exercise.lastDrop || parsed.lastDrop;
          exercise.weights.push(...parsed.weights);
          exercise.rest_seconds = parsed.rest ?? exercise.rest_seconds;
        } else if (current && parsed.rest) current.rest = parsed.rest;
        else ignored.push(item.line.trim());
        return;
      }
      // Du texte sans chiffre : un exercice, un titre ou une remarque, selon ce qui suit
      const next = lines.slice(i + 1).find((l) => l.type !== 'blank');
      const alone = i === 0 || lines[i - 1].type === 'blank';
      if (next && next.type === 'sets' && !(next.parsed.rest && !next.parsed.groups.length)) addExercise(parsed);
      else if (!hasSessions && !known(expand(title)) && next && (item.strong || alone) && title.length <= 60) open(title);
      else if (known(expand(title)) && title.split(' ').length <= 7) addExercise(parsed);
      else ignored.push(title);
    });

    const result = sessions.filter((s) => s.exercises.length).map((s) => ({
      name: s.name,
      exercises: s.exercises.slice(0, MAX_EXERCISES).map((ex) => {
        const sets = ex.groups.length ? ex.groups : [{ count: 3, reps: [], weight: null }];
        if (ex.weights.length) sets.filter((g) => g.weight === null).forEach((g) => { g.weight = ex.weights; });
        const list = toSets(sets, ex.lastDrop);
        const cardio = cardioSeconds(ex.name, list);
        if (cardio) return { name: ex.name, muscle_group: 'Cardio', cardio_seconds: cardio, sets: [] };
        return { name: ex.name, muscle_group: ex.muscle_group, rest_seconds: Math.min(ex.rest_seconds || s.rest || ex.defaultRest || 90, 900), sets: list };
      })
    }));
    for (const s of sessions) ignored.push(...s.exercises.slice(MAX_EXERCISES).map((ex) => ex.name));
    return { sessions: result, ignored: [...new Set(ignored)].filter(Boolean) };
  }

  return { parse };
})();

window.ProgramParser = ProgramParser;
