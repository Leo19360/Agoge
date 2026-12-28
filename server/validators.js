const { body, param, query } = require('express-validator');

// Param validators
const idParam = (name = 'id') => param(name).isInt({ min: 1 }).toInt();
const optionalDateQuery = query('date').optional().isISO8601();

// Une liste d'adresses est refusée : les validateurs l'examineraient élément par élément
const email = body('email').isString().bail().isEmail().isLength({ max: 255 }).normalizeEmail();

// Champs facultatifs du profil, à l'inscription comme à la modification
const profileFields = [
  body('first_name').optional({ values: 'null' }).isString().isLength({ max: 255 }),
  body('birth_date').optional({ values: 'falsy' }).isString().bail().isISO8601().isLength({ max: 10 }),
  body('goal').optional({ values: 'null' }).isString().isLength({ max: 50 }),
  body('theme').optional({ values: 'null' }).isString().isLength({ max: 20 })
];

// Un programme : assez pour toute séance réelle, trop peu pour remplir le disque
const MAX_EXERCISES = 40;
const MAX_SETS = 30;
const optional = { values: 'null' };
const exerciseList = [
  body('exercises').optional().isArray({ max: MAX_EXERCISES }),
  body('exercises.*').isObject(),
  body('exercises.*.name').optional(optional).isString().isLength({ max: 255 }),
  body('exercises.*.muscle_group').optional(optional).isString().isLength({ max: 100 }),
  body('exercises.*.rest_seconds').optional(optional).isFloat({ min: 0, max: 3600 }),
  body('exercises.*.nb_sets').optional(optional).isInt({ min: 0, max: MAX_SETS }),
  body('exercises.*.cardio_seconds').optional(optional).isInt({ min: 60, max: 36000 }).toInt(),
  body('exercises.*.sets').optional(optional).isArray({ max: MAX_SETS }),
  body('exercises.*.sets.*').isObject(),
  body('exercises.*.sets.*.target_reps').optional(optional).isLength({ max: 20 }).not().isArray().not().isObject(),
  body('exercises.*.sets.*.target_weight').optional(optional).isFloat({ min: 0, max: 10000 })
];

// Body validators
const weightBody = [ body('weight').isFloat({ min: 1, max: 500 }), body('date').optional().isISO8601() ];

const measurementBody = [
  body('date').optional().isISO8601(),
  body('waist').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('chest').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('arms').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('thighs').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('hips').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('shoulders').optional({ values: 'null' }).isFloat({ min: 0, max: 500 }),
  body('notes').optional({ values: 'null' }).isString().isLength({ max: 1000 })
];

const sessionCreate = [
  body('name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('notes').optional().isString().isLength({ max: 2000 }),
  ...exerciseList
];

const sessionUpdate = [
  idParam('id'),
  body('name').optional().isString().trim().isLength({ max: 255 }),
  body('notes').optional().isString().isLength({ max: 2000 }),
  ...exerciseList
];

const exerciseUpdate = [ param('exId').isInt({ min: 1 }).toInt(), body('done').optional().isBoolean(), body('default_weight').optional().isFloat({ min: 0, max: 10000 }), body('done_seconds').optional().isInt({ min: 0, max: 36000 }).toInt() ];

const setUpdate = [ param('setId').isInt({ min: 1 }).toInt(), body(['weight', 'target_weight']).optional().isFloat({ min: 0, max: 10000 }), body('reps').optional().isInt({ min: 0, max: 10000 }), body('done').optional().isBoolean(), body('target_reps').optional({ values: 'null' }).isString().isLength({ max: 20 }) ];

const libraryCreate = [
  body('name').isString().trim().notEmpty().isLength({ max: 255 }),
  body(['muscle_group', 'category']).optional(optional).isString().isLength({ max: 100 }),
  body('description').optional(optional).isString().isLength({ max: 2000 }),
  body('rest_seconds').optional(optional).isFloat({ min: 0, max: 3600 })
];

const recipeCreate = [
  body('name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('description').optional().isString().isLength({ max: 2000 }),
  body('ingredients').isArray({ min: 1, max: 50 }),
  body('ingredients.*.name').isString().trim().notEmpty().isLength({ max: 255 }),
  body('ingredients.*.grams').isFloat({ gt: 0, max: 10000 }),
  body(['calories_per_100g', 'protein_g_100g', 'carbs_g_100g', 'fat_g_100g'].map((key) => `ingredients.*.${key}`))
    .optional({ values: 'null' }).isFloat({ min: 0, max: 1000 })
];

const FIELD_LABELS = {
  email: 'Email', password: 'Mot de passe', name: 'Nom', age: 'Âge', height: 'Taille',
  weight: 'Poids', quantity: 'Quantité', food_name: "Nom de l'aliment", date: 'Date',
  calories: 'Calories', proteins: 'Protéines', carbs: 'Glucides', fats: 'Lipides',
  first_name: 'Prénom', birth_date: 'Date de naissance', goal: 'Objectif', exercises: 'Exercices', sets: 'Séries',
  ingredients: 'Ingrédients', amount_ml: "Quantité d'eau", goal_ml: "Objectif d'eau"
};

// Message lisible pour l'interface à partir des erreurs d'express-validator
function firstError(errors) {
  const field = String((errors.array()[0] || {}).path || '').split(/[.[]/)[0];
  return FIELD_LABELS[field] ? `${FIELD_LABELS[field]} : valeur invalide` : 'Données invalides';
}

// Repas de la journée
const MEAL_TYPES = ['petit_dejeuner', 'dejeuner', 'collation', 'diner'];

module.exports = {
  MEAL_TYPES,
  email,
  profileFields,
  firstError,
  idParam,
  optionalDateQuery,
  weightBody,
  measurementBody,
  sessionCreate,
  sessionUpdate,
  exerciseUpdate,
  setUpdate,
  libraryCreate,
  recipeCreate
};
