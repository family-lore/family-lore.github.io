import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

function isSafeSegment(seg) {
  return typeof seg === 'string' && /^[a-zA-Z0-9_-]+$/.test(seg);
}

function resolveInside(baseDir, ...parts) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, ...parts);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

app.get(['/', '/index.html'], (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/fedosey.html', (_req, res) => {
  res.redirect(302, '/fedosey/');
});

app.get('/styles.css', (_req, res) => {
  res.type('text/css').sendFile(path.join(__dirname, 'styles.css'));
});

app.get('/app.js', (_req, res) => {
  res.type('application/javascript').sendFile(path.join(__dirname, 'app.js'));
});

app.get('/hero-tree.js', (_req, res) => {
  res.type('application/javascript').sendFile(path.join(__dirname, 'hero-tree.js'));
});

app.use('/public', express.static(path.join(__dirname, 'public'), {
  dotfiles: 'ignore',
  setHeaders(res, filePath) {
    if (filePath.toLowerCase().endsWith('.md')) {
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    }
  }
}));

app.use('/media', express.static(path.join(__dirname, 'media'), {
  dotfiles: 'ignore'
}));

app.get('/:person', (req, res, next) => {
  const person = req.params.person;
  if (!isSafeSegment(person)) return next();
  const indexPath = resolveInside(__dirname, person, 'index.html');
  if (!indexPath || !fs.existsSync(indexPath)) return next();
  if (!req.path.endsWith('/')) {
    return res.redirect(302, `/${person}/`);
  }
  return res.sendFile(indexPath);
});

app.get('/:person/index.html', (req, res, next) => {
  const person = req.params.person;
  if (!isSafeSegment(person)) return next();
  const indexPath = resolveInside(__dirname, person, 'index.html');
  if (!indexPath || !fs.existsSync(indexPath)) return next();
  res.sendFile(indexPath);
});

app.get('/:section/:slug', (req, res, next) => {
  const { section, slug } = req.params;
  if (!isSafeSegment(section) || !isSafeSegment(slug)) return next();
  const indexPath = resolveInside(__dirname, section, slug, 'index.html');
  if (!indexPath || !fs.existsSync(indexPath)) return next();
  if (!req.path.endsWith('/')) {
    return res.redirect(302, `/${section}/${slug}/`);
  }
  return res.sendFile(indexPath);
});

app.get('/:section/:slug/index.html', (req, res, next) => {
  const { section, slug } = req.params;
  if (!isSafeSegment(section) || !isSafeSegment(slug)) return next();
  const indexPath = resolveInside(__dirname, section, slug, 'index.html');
  if (!indexPath || !fs.existsSync(indexPath)) return next();
  return res.sendFile(indexPath);
});

app.get('/:person/:name.json', (req, res, next) => {
  const { person, name } = req.params;
  if (!isSafeSegment(person) || !isSafeSegment(name)) return next();
  const jsonPath = resolveInside(__dirname, person, `${name}.json`);
  if (!jsonPath || !fs.existsSync(jsonPath)) return next();
  res.type('application/json').sendFile(jsonPath);
});

app.use('/:person/media', (req, res, next) => {
  const person = req.params.person;
  if (!isSafeSegment(person)) return next();
  const mediaDir = resolveInside(__dirname, person, 'media');
  if (!mediaDir) return next();
  express.static(mediaDir, { dotfiles: 'ignore' })(req, res, next);
});

const ROOT_ICON_FILES = {
  '/favicon.ico': 'image/x-icon',
  '/favicon.svg': 'image/svg+xml',
  '/favicon-16x16.png': 'image/png',
  '/favicon-32x32.png': 'image/png',
  '/apple-touch-icon.png': 'image/png',
  '/android-chrome-192x192.png': 'image/png',
  '/android-chrome-512x512.png': 'image/png',
  '/site.webmanifest': 'application/manifest+json; charset=utf-8'
};

Object.entries(ROOT_ICON_FILES).forEach(([route, mimeType]) => {
  app.get(route, (_req, res) => {
    const filePath = resolveInside(__dirname, route.slice(1));
    if (!filePath || !fs.existsSync(filePath)) {
      return res.status(404).end();
    }
    res.type(mimeType).sendFile(filePath);
  });
});

app.use((_req, res) => {
  res.status(404).type('text/plain; charset=utf-8').send('Not Found');
});

app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});

