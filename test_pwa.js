const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const express = require('express');
const { isDismissed, COOLDOWN_MS } = require('./public/js/pwa-install');
const mountPwaRoutes = require('./src/ui/pwaRoutes');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const origin = 'https://tikum.app';
const sizes = [192, 512, 512, 180];
const icons = ['icon-192x192.png', 'icon-512x512.png', 'icon-maskable-512x512.png', 'apple-touch-icon.png'];
const allowlist = ['/offline', ...icons.slice(0, 2).map(name => `/icons/${name}`)];

test('manifest links to the branded icons and real storefront entry points', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'));
  assert.deepEqual([manifest.name, manifest.short_name, manifest.start_url, manifest.scope,
    manifest.display, manifest.orientation], ['Tikum', 'Tikum', '/?source=pwa', '/', 'standalone', 'portrait']);
  assert.deepEqual(manifest.icons, icons.slice(0, 3).map((name, i) => ({
    src: `/icons/${name}`, sizes: `${sizes[i]}x${sizes[i]}`, type: 'image/png', purpose: i === 2 ? 'maskable' : 'any',
  })));
  assert.deepEqual(manifest.shortcuts.map(shortcut => shortcut.url), ['/events', '/deal/create']);
  const home = read('public/index.html');
  assert.match(home, /rel="manifest" href="\/manifest\.webmanifest"/);
  assert.match(home, /rel="apple-touch-icon" sizes="180x180" href="\/icons\/apple-touch-icon\.png"/);
});

test('anonymous PWA files bypass DB/auth middleware and return correct headers and PNGs', async t => {
  const serverSource = read('src/server.js');
  assert.match(serverSource, /const app = express\(\);\s*require\('\.\/ui\/pwaRoutes'\)\(app\);/);
  const app = express();
  mountPwaRoutes(app);
  app.use((req, res) => res.redirect('/login'));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => server.close());
  const get = url => fetch(`http://127.0.0.1:${server.address().port}${url}`, {
    redirect: 'manual', headers: { Cookie: 'session=ignored', Authorization: 'Bearer invalid' },
  });
  const manifest = await get('/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /^application\/manifest\+json\b/);
  assert.equal((await manifest.json()).name, 'Tikum');
  const sw = await get('/sw.js');
  assert.equal(sw.status, 200);
  assert.match(sw.headers.get('content-type'), /^application\/javascript\b/);
  assert.equal(sw.headers.get('cache-control'), 'no-cache, no-store, must-revalidate');
  await sw.text();
  const offline = await get('/offline');
  assert.equal(offline.status, 200);
  assert.equal(offline.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.match(await offline.text(), /window\.location\.reload\(\)/);
  for (const [i, name] of icons.entries()) {
    const response = await get(`/icons/${name}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(png.toString('ascii', 12, 16), 'IHDR');
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [sizes[i], sizes[i]]);
    assert.equal(png[25], 2, 'icons have solid RGB backgrounds');
  }
  assert.equal((await get('/admin')).status, 302);
  assert.equal((await get('/icons/unknown.png')).status, 302);
});

function worker(fetch) {
  const listeners = {};
  const stored = new Map();
  const deleted = [];
  let claimed = false;
  vm.runInNewContext(read('public/sw.js'), {
    URL, Response, fetch,
    self: { location: { origin }, addEventListener: (name, callback) => { listeners[name] = callback; },
      clients: { claim: () => { claimed = true; } } },
    caches: { open: async name => {
      assert.equal(name, 'tikum-pwa-v1');
      return { put: (key, value) => stored.set(key, value), match: key => stored.get(key) };
    }, keys: async () => ['tikum-pwa-v1', 'tikum-pwa-v0', 'other-service'], delete: key => deleted.push(key) },
  });
  function dispatch(name, request) {
    let result;
    const capture = promise => { result = promise; };
    listeners[name]({ request, waitUntil: capture, respondWith: capture });
    return result;
  }
  return { dispatch, stored, deleted, claimed: () => claimed };
}

const responseFor = url => ({ status: 200, url, redirected: false,
  headers: new Headers({ 'content-type': url.endsWith('/offline') ? 'text/html; charset=utf-8' : 'image/png' }) });

test('worker precaches only validated anonymous resources and deletes only old Tikum caches', async () => {
  const w = worker(async (url, options) => {
    assert.deepEqual({ ...options }, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
    return responseFor(url);
  });
  await w.dispatch('install');
  assert.deepEqual([...w.stored.keys()], allowlist.map(route => origin + route));
  await w.dispatch('activate');
  assert.deepEqual(w.deleted, ['tikum-pwa-v0']);
  assert.ok(w.claimed());
});

test('worker refuses redirected, substituted, mislabeled or unsuccessful precache responses', async () => {
  for (const patch of [{ redirected: true }, { url: `${origin}/login` }, { status: 503 },
    { headers: new Headers({ 'content-type': 'application/json' }) }]) {
    const w = worker(async url => Object.assign(responseFor(url), url.endsWith('/offline') ? patch : {}));
    await assert.rejects(w.dispatch('install'), /precache rejected/);
    assert.equal(w.stored.size, 0);
  }
});

test('worker bypasses API/auth/admin and non-GET; navigations never write to cache', async () => {
  let network;
  let calls = 0;
  const w = worker(async (request, options) => {
    if (typeof request === 'string') return responseFor(request);
    calls++;
    assert.equal(options.cache, 'no-store');
    if (!network) throw new TypeError('Network unavailable');
    return network;
  });
  await w.dispatch('install');
  const request = (route, extra) => ({ url: new URL(route, origin).href, method: 'GET', mode: 'navigate', headers: new Headers(), ...extra });
  for (const route of ['/api/health?fresh=1', '/api/events', '/api', '/API/v1', '/%61pi%2fhealth',
    '//tikum.app//api/health', '/auth/login', '/admin/login', '/admin.html', '/app/seller', 'https://example.org/']) {
    assert.equal(w.dispatch('fetch', request(route)), undefined, route);
  }
  assert.equal(w.dispatch('fetch', request('/', { method: 'POST' })), undefined);
  assert.equal(w.dispatch('fetch', request('/api/health', { mode: 'cors' })), undefined);
  assert.equal(w.dispatch('fetch', request('/icons/icon-192x192.png', { mode: 'no-cors' })), undefined);
  assert.equal(w.dispatch('fetch', request('/', { headers: new Headers({ Authorization: 'Bearer sample' }) })), undefined);
  assert.equal(calls, 0);
  for (const status of [200, 302, 401, 503]) {
    network = new Response('dynamic', { status });
    assert.equal(await w.dispatch('fetch', request('/events?dynamic=1')), network);
  }
  network = undefined;
  assert.equal(await w.dispatch('fetch', request('/events')), w.stored.get(`${origin}/offline`));
  assert.deepEqual([...w.stored.keys()], allowlist.map(route => origin + route));
});

test('dismiss cooldown is exactly 14 days; invalid or future values do not block install', () => {
  const now = Date.UTC(2026, 11, 11);
  assert.equal(COOLDOWN_MS, 14 * 86_400_000);
  assert.equal(isDismissed(String(now - COOLDOWN_MS + 1), now), true);
  for (const value of [now - COOLDOWN_MS, now + 1, 'bad', '', null, undefined, Infinity]) {
    assert.equal(isDismissed(value, now), false);
  }
});