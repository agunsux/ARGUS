const path = require('node:path');

const publicDir = path.resolve(__dirname, '../../public');

// These exact, anonymous resources need neither DB initialization nor session resolution.
module.exports = function mountPwaRoutes(app) {
  const files = {
    '/manifest.webmanifest': 'application/manifest+json',
    '/sw.js': 'application/javascript',
    '/offline': 'text/html',
    '/icons/icon-192x192.png': 'image/png',
    '/icons/icon-512x512.png': 'image/png',
    '/icons/icon-maskable-512x512.png': 'image/png',
    '/icons/apple-touch-icon.png': 'image/png',
    '/js/pwa-install.js': 'text/javascript',
    '/css/pwa-install.css': 'text/css',
  };
  for (const [url, type] of Object.entries(files)) {
    app.get(url, (req, res) => {
      res.type(type).set('X-Content-Type-Options', 'nosniff');
      if (url === '/sw.js') res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
      if (url === '/offline') res.set('X-Robots-Tag', 'noindex, nofollow');
      const file = url === '/offline' ? 'offline.html' : url.slice(1);
      res.sendFile(file, { root: publicDir });
    });
  }
};