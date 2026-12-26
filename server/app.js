/* ============================================
   AGOGE - Application Express
   ============================================ */
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const path = require('path');
const fs = require('fs');
const { getEnv, isProduction } = require('./config');
const limits = require('./limits');

const authRoutes = require('./routes/auth');
const sessionRoutes = require('./routes/sessions');
const nutritionRoutes = require('./routes/nutrition');
const mealRoutes = require('./routes/meals');
const bodyRoutes = require('./routes/body');
const reminderRoutes = require('./routes/reminders');
const coachRoutes = require('./routes/coach');
const exportRoutes = require('./routes/export');

const app = express();

// Le site est derrière un seul proxy (Cloudflare Tunnel) : la dernière adresse qu'il ajoute
// à X-Forwarded-For est la vraie. Tout ce qu'un visiteur écrit lui-même dans cet en-tête est ignoré.
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: false, // Définie juste en dessous
  // Sinon le navigateur bloque les photos d'Open Food Facts
  crossOriginEmbedderPolicy: false,
  // En production, le navigateur refuse pendant un an d'ouvrir le site sans https
  hsts: isProduction ? { maxAge: 31536000, includeSubDomains: true } : false
}));

// Tout le code et les polices sont servis par Agoge ; seules les photos
// de produits viennent d'Open Food Facts.
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    // 'wasm-unsafe-eval' autorise seulement WebAssembly, pour lire les codes-barres
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob: https://*.openfoodfacts.org https://*.openfoodfacts.net",
    "connect-src 'self'",
    "media-src 'self' blob:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'"
  ].join('; '));
  // L'appareil photo sert à lire les codes-barres ; le reste n'est jamais utilisé
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
  next();
});

// Une visite en http est renvoyée vers https. L'adresse vient du réglage, jamais de la requête.
const appUrl = getEnv('APP_URL').replace(/\/+$/, '');
if (isProduction && appUrl.startsWith('https://')) {
  app.use((req, res, next) => (
    req.get('x-forwarded-proto') === 'http' ? res.redirect(308, appUrl + req.originalUrl) : next()
  ));
}

// Les autres sites ne peuvent pas lire l'API, sauf ceux de CORS_ORIGINS (séparés par des virgules)
const corsOrigins = getEnv('CORS_ORIGINS').split(',').map((origin) => origin.trim()).filter(Boolean);
app.use(cors({ origin: corsOrigins.length ? corsOrigins : false, optionsSuccessStatus: 200 }));

// Avant la lecture du corps : une requête refusée ne coûte presque rien
app.use('/api', limits.api, (req, res, next) => {
  // Données personnelles : ni Cloudflare ni le navigateur ne doivent en garder une copie
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// La plus grosse requête est la photo de profil, limitée à 1 Mo. Les photos de progression passent par multer.
app.use(express.json({ limit: '1500kb' }));

// Fichiers statiques
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders(res, filePath) {
    // Le service worker et le HTML doivent toujours être revérifiés, sinon une mise à jour reste invisible
    if (/(sw\.js|index\.html)$/.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
  }
}));

// Health check
app.get('/api/health', (req, res) => res.json({ status: 'ok' }));

// Routes API
app.use('/api/auth', authRoutes);
app.use('/api/sessions', sessionRoutes);
app.use('/api/nutrition', nutritionRoutes);
app.use('/api/meals', mealRoutes);
app.use('/api/body', bodyRoutes);
app.use('/api/reminders', reminderRoutes);
app.use('/api/coach', coachRoutes);
app.use('/api/export', exportRoutes);

// 404 pour l'API
app.use('/api', (req, res) => res.status(404).json({ error: 'Route not found' }));

// Fallback SPA
app.get('*', (req, res) => {
  const indexPath = path.join(__dirname, '..', 'public', 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).json({ error: 'Page not found' });
  }
});

// Le détail d'une erreur reste dans le journal du serveur, jamais dans la réponse
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Envoi trop lourd' });
  if (err.name === 'MulterError' || (err.status >= 400 && err.status < 500)) return res.status(400).json({ error: 'Demande invalide' });
  console.error(err.stack || err);
  return res.status(500).json({ error: 'Erreur serveur' });
});

module.exports = app;
