/* Limites de fréquence. Par défaut, elles comptent par adresse IP (par réseau en IPv6). */
const { rateLimit } = require('express-rate-limit');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const limiter = (windowMs, limit, error, options = {}) => rateLimit({
  windowMs, limit, message: { error }, standardHeaders: true, legacyHeaders: false, ...options
});

module.exports = {
  // Toute l'API ; une page en demande moins de dix
  api: limiter(MINUTE, 300, 'Trop de demandes, réessaie dans une minute'),

  // Connexion et mot de passe : seuls les échecs comptent
  auth: limiter(15 * MINUTE, 10, 'Trop de tentatives, réessaie plus tard', { skipSuccessfulRequests: true }),

  // Contre un pirate qui change d'adresse à chaque essai. Une seule adresse, bloquée après 40 échecs
  // par heure, ne suffit pas à empêcher le propriétaire du compte de se connecter.
  account: limiter(HOUR, 60, 'Trop de tentatives, réessaie plus tard', {
    skipSuccessfulRequests: true,
    keyGenerator: (req) => String(req.body.email).toLowerCase()
  }),

  // Robots qui créent des comptes en série. Les essais ratés sont déjà comptés par `auth`.
  register: limiter(HOUR, 10, 'Trop de comptes créés depuis cette connexion, réessaie dans une heure', { skipFailedRequests: true }),

  // Chaque demande de lien peut envoyer un e-mail : toutes comptent, même réussies
  reset: limiter(HOUR, 5, 'Trop de demandes, réessaie dans une heure'),

  // Codes d'invitation : seuls les essais ratés comptent, par compte. À placer après authMiddleware.
  code: limiter(HOUR, 15, 'Trop de codes essayés, réessaie dans une heure', { skipSuccessfulRequests: true, keyGenerator: (req) => `compte ${req.userId}` }),
  invite: limiter(HOUR, 30, "Trop d'invitations créées, réessaie dans une heure", { keyGenerator: (req) => `compte ${req.userId}` }),
  message: limiter(MINUTE, 40, 'Tu envoies trop de messages, attends une minute', { keyGenerator: (req) => `compte ${req.userId}` }),

  testPush: limiter(10 * MINUTE, 5, 'Attends quelques minutes avant un nouvel essai'),

  // Photos et exports : jusqu'à 100 Mo par réponse. À placer après authMiddleware.
  heavy: limiter(MINUTE, 20, 'Trop de demandes, réessaie dans une minute', { keyGenerator: (req) => `compte ${req.userId}` })
};
