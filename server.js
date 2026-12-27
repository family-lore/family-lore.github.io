import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'fedosey.html'));
});

app.get('/fedosey.html', (_req, res) => {
  res.sendFile(path.join(__dirname, 'fedosey.html'));
});

app.get('/styles.css', (_req, res) => {
  res.type('text/css').sendFile(path.join(__dirname, 'styles.css'));
});

app.get('/app.js', (_req, res) => {
  res.type('application/javascript').sendFile(path.join(__dirname, 'app.js'));
});

app.get('/:name.json', (req, res, next) => {
  const safeName = req.params.name;
  if (!/^[a-zA-Z0-9_-]+$/.test(safeName)) return next();
  res.type('application/json').sendFile(path.join(__dirname, `${safeName}.json`), (err) => {
    if (err) next();
  });
});

app.get('/:name.html', (req, res, next) => {
  const safeName = req.params.name;
  if (!/^[a-zA-Z0-9_-]+$/.test(safeName)) return next();
  res.sendFile(path.join(__dirname, `${safeName}.html`), (err) => {
    if (err) next();
  });
});

app.use('/media', express.static(path.join(__dirname, 'media')));

app.get('/favicon.ico', (_req, res) => {
  res.status(204).end();
});

app.use((_req, res) => {
  res.status(404).sendFile(path.join(__dirname, 'fedosey.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Server running at http://${HOST}:${PORT}`);
});
