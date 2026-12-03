'use strict';
process.env.NODE_ENV = 'test';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const app = require('./src/server');
const policy = require('./src/discovery/CatalogHygienePolicy');

function parseTokens(value) {
  return String(value || '')
    .split(',')
    .map(part => part.trim().toLowerCase())
    .filter(Boolean);
}

function assertPrivateNoStore(headers, label) {
  const tokens = parseTokens(headers.get('cache-control'));
  assert(tokens.includes('private'), `${label}: expected private in Cache-Control, got "${headers.get('cache-control')}"`);
  assert(tokens.includes('no-store'), `${label}: expected no-store in Cache-Control, got "${headers.get('cache-control')}"`);
  assert(tokens.includes('max-age=0'), `${label}: expected max-age=0 in Cache-Control, got "${headers.get('cache-control')}"`);
}

function assertPublicEdgeCache(headers, label, { minSMaxAge = 120, maxSMaxAge = 3600 } = {}) {
  const cc = String(headers.get('cache-control') || '');
  const tokens = parseTokens(cc);
  assert(tokens.includes('public'), `${label}: expected public in Cache-Control, got "${cc}"`);
  assert(tokens.some(t => t.startsWith('stale-while-revalidate=')), `${label}: expected stale-while-revalidate in "${cc}"`);
  const match = cc.match(/s-maxage=(\d+)/i);
  assert(match, `${label}: expected s-maxage=<n> in "${cc}"`);
  const sMaxAge = Number(match[1]);
  assert(sMaxAge >= minSMaxAge && sMaxAge <= maxSMaxAge, `${label}: s-maxage=${sMaxAge} outside [${minSMaxAge}, ${maxSMaxAge}]`);
  const varyTokens = parseTokens(headers.get('vary'));
  assert(!varyTokens.includes('cookie'), `${label}: public edge response should not emit Vary: Cookie, got "${headers.get('vary')}"`);
}

function assertImmutableAsset(headers, label) {
  const tokens = parseTokens(headers.get('cache-control'));
  assert(tokens.includes('public'), `${label}: expected public in Cache-Control, got "${headers.get('cache-control')}"`);
  assert(tokens.includes('max-age=31536000'), `${label}: expected max-age=31536000 in "${headers.get('cache-control')}"`);
  assert(tokens.includes('immutable'), `${label}: expected immutable in "${headers.get('cache-control')}"`);
  const varyTokens = parseTokens(headers.get('vary'));
  assert(!varyTokens.includes('cookie'), `${label}: static asset should not Vary: Cookie`);
}

async function run() {
  // 1. Validate vercel.json edge cache rules & crons
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, 'vercel.json'), 'utf8'));
  assert(Array.isArray(vercel.headers) && vercel.headers.length >= 10, 'vercel.json must define edge Cache-Control rules');
  assert(vercel.crons.some(c => c.path === '/api/cron/archive-past-events' && c.schedule === '5 17 * * *'), 'vercel.json crons must be preserved');
  assert(vercel.headers.some(h => JSON.stringify(h).includes('max-age=31536000, immutable')), 'vercel.json must define immutable asset rule');
  assert(vercel.headers.some(h => JSON.stringify(h).includes('private, no-store, max-age=0')), 'vercel.json must define private no-store rules');

  // 2. Validate guardedRefreshFreshness throttling + terminal/merged anti-resurrection
  let calls = 0;
  const terminalMerged = {
    id: 'ev-guard-merged',
    status: 'DUPLICATE_MERGED',
    lifecycle_status: 'DUPLICATE_MERGED',
    archive_status: 'ARCHIVED',
    public_visibility: false,
    homepage_visibility: false,
    public_upcoming: false,
    resale_enabled: false,
    start_date: '2099-05-01',
    metadata: { merged_into: 'ev-survivor' }
  };
  const fakeRegistry = {
    events: new Map([[terminalMerged.id, terminalMerged]]),
    refreshFreshness() {
      calls++;
      // Simulate warm-instance resurrection bug attempt
      terminalMerged.status = 'ACTIVE';
      terminalMerged.lifecycle_status = 'UPCOMING';
      terminalMerged.public_visibility = true;
      terminalMerged.homepage_visibility = true;
      return { stale_count: 0, expired_count: 0, total_events: 1 };
    }
  };
  const stateEvents = [{ ...terminalMerged }];

  const first = policy.guardedRefreshFreshness(fakeRegistry, stateEvents, new Date('2026-12-01T00:00:00Z'), { ttlMs: 60_000 });
  assert.equal(first.throttled, false);
  assert.equal(calls, 1);
  assert.equal(terminalMerged.status, 'DUPLICATE_MERGED', 'preserveTerminalStates must prevent warm resurrection');
  assert.equal(terminalMerged.public_visibility, false);
  assert.equal(stateEvents[0].status, 'DUPLICATE_MERGED');

  const second = policy.guardedRefreshFreshness(fakeRegistry, stateEvents, new Date('2026-12-01T00:00:10Z'), { ttlMs: 60_000 });
  assert.equal(second.throttled, true, 'Repeated warm refresh within TTL must throttle CPU work');
  assert.equal(calls, 1);

  const simulated = policy.guardedRefreshFreshness(fakeRegistry, stateEvents, new Date('2026-12-01T00:00:10Z'), { ttlMs: 60_000, simulated: true });
  assert.equal(simulated.throttled, false, 'Simulated clock must bypass cooldown throttle');
  assert.equal(calls, 2);
  assert.equal(terminalMerged.status, 'DUPLICATE_MERGED');

  // 3. HTTP end-to-end header verification against Express app
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Static immutable assets
    for (const assetPath of [
      '/favicon.svg',
      '/css/tikum-tokens.css',
      '/js/i18n.js',
      '/fonts/plus-jakarta-sans-500.woff2',
      '/images/tikum%20horizonzal%20logo%20pinggir.svg'
    ]) {
      const res = await fetch(`${baseUrl}${assetPath}`, { redirect: 'manual' });
      assert.equal(res.status, 200, `${assetPath}: expected 200`);
      assertImmutableAsset(res.headers, `GET ${assetPath}`);
    }

    // Public SEO/GEO feeds & SSR pages (assert zero public 'argus')
    for (const [routePath, minSMaxAge] of [
      ['/', 120],
      ['/events', 60],
      ['/blog', 120],
      ['/robots.txt', 120],
      ['/sitemap.xml', 120],
      ['/llms.txt', 120],
      ['/llms-full.txt', 120],
      ['/blog/rss.xml', 120]
    ]) {
      const res = await fetch(`${baseUrl}${routePath}`, {
        headers: { Accept: routePath === '/' || routePath === '/blog' || routePath === '/events' ? 'text/html' : '*/*' },
        redirect: 'manual'
      });
      assert.equal(res.status, 200, `${routePath}: expected 200`);
      const text = await res.text();
      if (routePath === '/' || routePath === '/robots.txt' || routePath === '/sitemap.xml' || routePath === '/llms.txt' || routePath === '/llms-full.txt') {
        assert.doesNotMatch(text, /\bargus\b/i, `${routePath} must contain 0 occurrences of argus`);
      }
      if (routePath === '/events') {
        const cc = String(res.headers.get('cache-control') || '');
        assert(cc.includes('public') && cc.includes('s-maxage=') && cc.includes('stale-while-revalidate='), `/events expected edge cache headers, got "${cc}"`);
      } else {
        assertPublicEdgeCache(res.headers, `GET ${routePath}`, { minSMaxAge });
      }
    }

    // Public read APIs (s-maxage 120-3600)
    for (const apiPath of [
      '/api/events/archived',
      '/api/discovery/events/archived',
      '/api/discovery/hero-concerts',
      '/api/config/fee-policy',
      '/api/business-profile'
    ]) {
      const res = await fetch(`${baseUrl}${apiPath}`, { redirect: 'manual' });
      assert.equal(res.status, 200, `${apiPath}: expected 200`);
      assertPublicEdgeCache(res.headers, `GET ${apiPath}`, { minSMaxAge: 120, maxSMaxAge: 3600 });
    }

    // Sensitive / admin / cron / payments / gtm / waitlist / preview / session cookie / non-GET -> private, no-store, max-age=0
    const privateChecks = [
      ['/admin', { method: 'GET', headers: { Accept: 'application/json' } }],
      ['/admin/login', { method: 'GET' }],
      ['/api/admin/metrics', { method: 'GET' }],
      ['/api/cron/archive-past-events', { method: 'GET' }],
      ['/api/v1/payments/methods', { method: 'GET' }],
      ['/api/gtm/track', { method: 'POST', body: '{}' }],
      ['/api/mvp/waitlist', { method: 'GET' }],
      ['/api/mvp/waitlist', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
      ['/blog?preview=1', { method: 'GET', headers: { Accept: 'text/html' } }],
      ['/events?preview=1', { method: 'GET', headers: { Accept: 'text/html' } }],
      ['/', { method: 'GET', headers: { Accept: 'text/html', Cookie: 'session_token=test-session-token' } }],
      ['/api/events', { method: 'POST', body: '{}' }],
      ['/api/events/home-feed', { method: 'PUT', body: '{}' }]
    ];

    for (const [reqPath, init] of privateChecks) {
      const res = await fetch(`${baseUrl}${reqPath}`, { ...init, redirect: 'manual' });
      assertPrivateNoStore(res.headers, `${init.method} ${reqPath} (status ${res.status})`);
    }

    console.log('ALL VERCEL CPU & EDGE CACHING CHECKS PASSED');
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
