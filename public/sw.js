'use strict';

const CACHE_VERSION = 'tikum-pwa-v1';
const OFFLINE = '/offline';
const PRECACHE = [
  [OFFLINE, 'text/html'],
  ['/icons/icon-192x192.png', 'image/png'],
  ['/icons/icon-512x512.png', 'image/png'],
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const entries = await Promise.all(PRECACHE.map(async ([path, mime]) => {
      const url = new URL(path, self.location.origin).href;
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
      if (response.status !== 200 || response.url !== url || response.redirected ||
          response.headers.get('content-type')?.split(';')[0].trim() !== mime) {
        throw new Error(`Tikum precache rejected ${path}`);
      }
      return [url, response];
    }));
    const cache = await caches.open(CACHE_VERSION);
    await Promise.all(entries.map(([url, response]) => cache.put(url, response)));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('tikum-pwa-') && key !== CACHE_VERSION)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  let pathname;
  try {
    const decoded = decodeURIComponent(url.pathname).replaceAll('\\', '/').replace(/\/{2,}/g, '/');
    pathname = new URL(url.origin + decoded).pathname;
  }
  catch { return; }
  if (/^\/+((api|auth|admin|webhooks|app|login|login-auth)(\/|\.|$))/i.test(pathname) ||
      request.headers.has('Authorization')) return;

  // Never write runtime responses to Cache Storage. A server response (including
  // an HTTP error) is returned as-is; only a network rejection can use fallback.
  event.respondWith((async () => {
    try { return await fetch(request, { cache: 'no-store' }); }
    catch {
      const cache = await caches.open(CACHE_VERSION);
      return await cache.match(new URL(OFFLINE, self.location.origin).href) || Response.error();
    }
  })());
});