/* ============================================
   AGOGE - Envoi d'e-mails
   Actif seulement si SMTP_URL, MAIL_FROM et APP_URL sont définis (voir .env.example).
   ============================================ */
const { getEnv } = require('./config');

const settings = () => ({
  smtp: getEnv('SMTP_URL'),
  from: getEnv('MAIL_FROM'),
  // Adresse publique du site : jamais déduite de la requête, qu'un attaquant peut falsifier
  appUrl: getEnv('APP_URL').replace(/\/+$/, '')
});

function isConfigured() {
  const { smtp, from, appUrl } = settings();
  return Boolean(smtp && from && appUrl);
}

let transport = null;
async function send({ to, subject, text }) {
  const { smtp, from } = settings();
  if (!transport) {
    const { createTransport } = await import('nodemailer');
    transport = createTransport(smtp);
  }
  return transport.sendMail({ from, to, subject, text });
}

const resetLink = (token) => `${settings().appUrl}/#/mot-de-passe/${token}`;

const sendPasswordReset = (user, token) => send({
  to: user.email,
  subject: 'Agoge : choisis un nouveau mot de passe',
  text: `Salut ${user.first_name || user.name},

Tu as demandé à changer ton mot de passe Agoge. Ouvre ce lien, valable une heure :

${resetLink(token)}

Si tu n'as rien demandé, ignore ce message : ton mot de passe ne change pas.
`
});

module.exports = { isConfigured, resetLink, sendPasswordReset };
