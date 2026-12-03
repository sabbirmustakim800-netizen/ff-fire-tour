import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const distPath = path.join(__dirname, 'dist');
const indexFile = path.join(distPath, 'index.html');

/* Injected before the app module loads, so the SPA boots straight into admin. */
const ADMIN_BOOT = '<script>window.__FF_ADMIN_APP__=1</script>';

function adminHtml() {
  const html = fs.readFileSync(indexFile, 'utf8');
  return html.includes('</head>')
    ? html.replace('</head>', `    ${ADMIN_BOOT}\n  </head>`)
    : ADMIN_BOOT + html;
}

function makeApp({ admin = false } = {}) {
  const app = express();

  app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));

  app.use(express.static(distPath, { index: false, maxAge: '1h' }));

  // SPA fallback: Express 5 no longer accepts '*' as a route path
  app.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (admin) {
      try {
        return res.type('html').send(adminHtml());
      } catch {
        return res.status(503).type('text/plain').send('Admin build missing — run npm run build');
      }
    }
    return res.sendFile(indexFile);
  });

  return app;
}

const port = Number(process.env.PORT || 3000);
const adminPort = Number(process.env.ADMIN_PORT || 0);

makeApp().listen(port, '0.0.0.0', () => {
  console.log(`Server running on port ${port}`);
});

if (adminPort && adminPort !== port) {
  makeApp({ admin: true }).listen(adminPort, '0.0.0.0', () => {
    console.log(`Secret admin panel on port ${adminPort}`);
  });
}
