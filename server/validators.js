const { body, param, query } = require('express-validator');

// Param validators
const idParam = (name = 'id') => param(name).isInt({ min: 1 }).toInt();
const optionalDateQuery = query('date').optional().isISO8601();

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
  body('name').trim().notEmpty().isLength({ max: 255 }),
  body('notes').optional().isString().isLength({ max: 2000 }),
  body('exercises').optional().isArray()
];

const sessionUpdate = [
  idParam('id'),
  body('name').optional().trim().isLength({ max: 255 }),
  body('notes').optional().isString().isLength({ max: 2000 }),
  body('exercises').optional().isArray()
];

const exerciseUpdate = [ param('exId').isInt({ min: 1 }).toInt(), body('done').optional().isBoolean(), body('default_weight').optional().isFloat({ min: 0, max: 10000 }) ];

const setUpdate = [ param('setId').isInt({ min: 1 }).toInt(), body('weight').optional().isFloat({ min: 0 }), body('reps').optional().isInt({ min: 0 }), body('done').optional().isBoolean(), body('target_reps').optional({ values: 'null' }).isString(), body('target_weight').optional().isFloat({ min: 0 }) ];

const libraryCreate = [ body('name').trim().notEmpty().isLength({ max: 255 }), body('muscle_group').optional().isString().isLength({ max: 100 }), body('category').optional().isString().isLength({ max: 100 }) ];

const recipeCreate = [
  body('name').trim().notEmpty().isLength({ max: 255 }),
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
