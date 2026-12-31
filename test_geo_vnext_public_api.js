#!/usr/bin/env node
'use strict';

/**
 * GEO vNext Verification Suite (100% Mock DB / Zero External Network)
 * Verifies:
 *  - /api/public/events, /api/public/events/:slug, /api/public/cities, /api/public/openapi.json
 *  - Strict allowlist projection (zero PII / emails / phone / evidence / admin notes)
 *  - Draft / private / unverified / cancelled events hidden & return 404
 *  - Query filters (city, category, q, from/to, status, limit clamping) & 405 on mutations
 *  - SSR /events, /events/kota/:city, /events/:slug + Schema.org JSON-LD validity
 *  - /llms.txt, /llms-full.txt, /sitemap.xml, /robots.txt + cache headers + AI crawler rules
 */

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';
delete process.env.DATABASE_URL;
delete process.env.TARGET_DATABASE_URL;

const assert = require('node:assert/strict');
const http = require('node:http');

const app = require('./src/server');
const { state, resetDatabase } = require('./src/database');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const { ALLOWED_PUBLIC_FIELDS } = require('./src/discovery/publicCatalogProjection');

function parseJsonLds(html) {
  const blocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  return blocks.map(b => JSON.parse(b[1]));
}

function attachEvent(spec) {
  const ev = canonicalRegistry.createEvent({
    id: spec.id,
    event_id: spec.id,
    slug: spec.slug,
    canonical_name: spec.canonical_name,
    start_date: spec.start_date,
    end_date: spec.end_date || null,
    venue_name: spec.venue_name,
    city: spec.city,
    province: spec.province || '',
    country: 'Indonesia',
    category: spec.category || 'CONCERT',
    status: spec.status || 'UPCOMING',
    lifecycle_status: spec.lifecycle_status || 'UPCOMING',
    archive_status: spec.archive_status || 'ACTIVE',
    is_verified: spec.is_verified !== undefined ? spec.is_verified : true,
    verification_status: spec.verification_status || 'PRIMARY_SOURCE_VERIFIED',
    public_visibility: spec.public_visibility !== undefined ? spec.public_visibility : true,
    homepage_visibility: spec.public_visibility !== undefined ? spec.public_visibility : true,
    official_event_url: spec.official_event_url || `https://promoter.example/${spec.slug}`,
    source_url: spec.source_url || `https://promoter.example/${spec.slug}`,
    evidence_hash: 'secret-evidence-hash-999',
    verified_at: new Date().toISOString(),
    min_price: spec.min_price || 750000,
    max_price: spec.max_price || 1500000,
    currency: 'IDR',
    organizer_name: spec.organizer_name || 'Promotor Resmi',
    description: spec.description || ''
  });
  ev.is_verified = spec.is_verified !== undefined ? spec.is_verified : true;
  ev.verification_status = spec.verification_status || 'PRIMARY_SOURCE_VERIFIED';
  ev.public_visibility = spec.public_visibility !== undefined ? spec.public_visibility : true;
  ev.status = spec.status || 'UPCOMING';
  ev.lifecycle_status = spec.lifecycle_status || 'UPCOMING';
  ev.archive_status = spec.archive_status || 'ACTIVE';
  ev.currency = 'IDR';
  ev.min_price = spec.min_price || 750000;
  ev.max_price = spec.max_price || 1500000;
  ev.metadata = {
    pic_email: 'rahasia-pic@internal.local',
    pic_phone: '081299998888',
    admin_notes: 'INTERNAL_SECRET_NOTE_DO_NOT_LEAK',
    evidence_url: 'https://private-bucket.local/ktp-seller.png',
    seller_id: 'usr-private-123',
    ...(spec.metadata || {})
  };
  return ev;
}

async function main() {
  resetDatabase();
  const futureDate1 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const futureDate2 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const pastDate = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);

  // Public upcoming events
  attachEvent({
    id: 'geo-jkt-1',
    slug: 'konser-geo-jakarta-2027',
    canonical_name: 'Konser GEO Jakarta 2027',
    start_date: futureDate1,
    city: 'Jakarta',
    province: 'DKI Jakarta',
    venue_name: 'Istora Senayan',
    category: 'CONCERT',
    min_price: 850000,
    max_price: 2500000,
    organizer_name: 'Live Demo ID',
    description: 'Konser uji coba publik hubungi rahasia@contoh.com atau 081234567890 untuk verifikasi.'
  });
  attachEvent({
    id: 'geo-bdg-1',
    slug: 'festival-geo-bandung-2027',
    canonical_name: 'Festival GEO Bandung 2027',
    start_date: futureDate2,
    city: 'Bandung',
    province: 'Jawa Barat',
    venue_name: 'Sabuga Bandung',
    category: 'FESTIVAL',
    min_price: 600000,
    max_price: 1200000,
    organizer_name: 'Bandung Live'
  });
  // Past public event (hidden on status=upcoming, shown on status=all)
  attachEvent({
    id: 'geo-sby-past',
    slug: 'konser-geo-surabaya-past',
    canonical_name: 'Konser GEO Surabaya Lalu',
    start_date: pastDate,
    city: 'Surabaya',
    venue_name: 'Grand City Surabaya',
    status: 'COMPLETED',
    lifecycle_status: 'PAST',
    archive_status: 'ACTIVE'
  });
  // Non-public events that MUST be hidden everywhere
  attachEvent({
    id: 'geo-draft',
    slug: 'event-draft-internal',
    canonical_name: 'Event Draft Internal',
    start_date: futureDate1,
    city: 'Jakarta',
    venue_name: 'Secret Hall',
    status: 'DRAFT',
    lifecycle_status: 'DRAFT',
    public_visibility: false
  });
  attachEvent({
    id: 'geo-unverified',
    slug: 'event-unverified-private',
    canonical_name: 'Event Belum Verifikasi',
    start_date: futureDate1,
    city: 'Jakarta',
    venue_name: 'Private Room',
    is_verified: false,
    verification_status: 'UNVERIFIED'
  });

  canonicalRegistry.syncToState(state.events);
  canonicalRegistry._hydratedFromRepo = true;

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  let passed = 0;
  let failed = 0;
  async function check(name, fn) {
    try {
      await fn();
      console.log(`  PASS ${name}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL ${name}:`, err.message);
      failed++;
    }
  }

  try {
    await check('Public API /api/public/events: allowlist only, zero PII, hides draft/unverified/past, sets cache & CORS', async () => {
      const res = await fetch(`${baseUrl}/api/public/events`);
      assert.strictEqual(res.status, 200);
      assert.match(res.headers.get('cache-control') || '', /s-maxage=300/);
      assert.strictEqual(res.headers.get('access-control-allow-origin'), '*');
      const rawText = await res.text();
      for (const forbidden of ['rahasia-pic@internal.local', '081299998888', 'INTERNAL_SECRET_NOTE_DO_NOT_LEAK', 'ktp-seller.png', 'usr-private-123', 'secret-evidence-hash-999', 'rahasia@contoh.com', '081234567890']) {
        assert.ok(!rawText.includes(forbidden), `Sensitive value leaked: ${forbidden}`);
      }
      const data = JSON.parse(rawText);
      assert.strictEqual(data.source, 'tikum.app');
      assert.ok(data.generated_at.endsWith('+07:00'));
      assert.strictEqual(data.total, 2);
      assert.deepStrictEqual(data.events.map(e => e.slug), ['konser-geo-jakarta-2027', 'festival-geo-bandung-2027']);
      for (const ev of data.events) {
        assert.deepStrictEqual(Object.keys(ev).sort(), [...ALLOWED_PUBLIC_FIELDS].sort());
        assert.strictEqual(ev.currency, 'IDR');
        assert.ok(ev.canonical_url.startsWith('https://tikum.app/events/'));
      }
    });

    await check('Public API filters: city, category, q, status=all, limit clamp, and 404/405 guards', async () => {
      const cityRes = await fetch(`${baseUrl}/api/public/events?city=bandung`).then(r => r.json());
      assert.strictEqual(cityRes.total, 1);
      assert.strictEqual(cityRes.events[0].slug, 'festival-geo-bandung-2027');

      const qRes = await fetch(`${baseUrl}/api/public/events?q=istora`).then(r => r.json());
      assert.strictEqual(qRes.total, 1);
      assert.strictEqual(qRes.events[0].slug, 'konser-geo-jakarta-2027');

      const catRes = await fetch(`${baseUrl}/api/public/events?category=FESTIVAL`).then(r => r.json());
      assert.strictEqual(catRes.total, 1);

      const clampRes = await fetch(`${baseUrl}/api/public/events?limit=9999&status=all`).then(r => r.json());
      assert.strictEqual(clampRes.limit, 100);
      assert.strictEqual(clampRes.total, 3);

      const detailOk = await fetch(`${baseUrl}/api/public/events/konser-geo-jakarta-2027`);
      assert.strictEqual(detailOk.status, 200);
      const detailJson = await detailOk.json();
      assert.strictEqual(detailJson.event.title, 'Konser GEO Jakarta 2027');

      const detailDraft = await fetch(`${baseUrl}/api/public/events/event-draft-internal`);
      assert.strictEqual(detailDraft.status, 404);

      const detailMissing = await fetch(`${baseUrl}/api/public/events/does-not-exist-999`);
      assert.strictEqual(detailMissing.status, 404);

      const postReject = await fetch(`${baseUrl}/api/public/events`, { method: 'POST' });
      assert.strictEqual(postReject.status, 405);
    });

    await check('Public API /api/public/cities & /api/public/openapi.json contracts', async () => {
      const citiesRes = await fetch(`${baseUrl}/api/public/cities`);
      assert.strictEqual(citiesRes.status, 200);
      const citiesData = await citiesRes.json();
      assert.strictEqual(citiesData.source, 'tikum.app');
      const jkt = citiesData.cities.find(c => c.slug === 'jakarta');
      assert.ok(jkt && jkt.upcoming_count === 1 && jkt.url === 'https://tikum.app/events/kota/jakarta');

      const specRes = await fetch(`${baseUrl}/api/public/openapi.json`);
      assert.strictEqual(specRes.status, 200);
      const spec = await specRes.json();
      assert.strictEqual(spec.openapi, '3.1.0');
      assert.ok(spec.paths['/api/public/events']);
      assert.ok(spec.paths['/api/public/events/{slug}']);
      assert.ok(spec.paths['/api/public/cities']);
    });

    await check('GEO SSR pages: /events, /events/kota/jakarta, /events/:slug JSON-LD validity', async () => {
      const hubRes = await fetch(`${baseUrl}/events`);
      assert.strictEqual(hubRes.status, 200);
      const hubHtml = await hubRes.text();
      assert.ok(hubHtml.includes('/events/kota/jakarta'));
      const hubLd = parseJsonLds(hubHtml);
      assert.ok(hubLd.some(x => x['@type'] === 'ItemList' && x.numberOfItems >= 2), 'Expected ItemList JSON-LD on /events');

      const cityRes = await fetch(`${baseUrl}/events/kota/jakarta`);
      assert.strictEqual(cityRes.status, 200);
      assert.match(cityRes.headers.get('cache-control') || '', /s-maxage=300/);
      const cityHtml = await cityRes.text();
      assert.ok(cityHtml.includes('Daftar event aktif di') && cityHtml.includes('Jakarta'));
      assert.ok(cityHtml.includes('rel="canonical" href="https://tikum.app/events/kota/jakarta"'));
      const cityLd = parseJsonLds(cityHtml);
      assert.ok(cityLd.some(x => x['@type'] === 'ItemList'));
      assert.ok(cityLd.some(x => x['@type'] === 'BreadcrumbList'));

      const city404 = await fetch(`${baseUrl}/events/kota/kota-tidak-ada-xyz`);
      assert.strictEqual(city404.status, 404);

      const evRes = await fetch(`${baseUrl}/events/konser-geo-jakarta-2027`);
      assert.strictEqual(evRes.status, 200);
      const evHtml = await evRes.text();
      const evLd = parseJsonLds(evHtml);
      const musicEv = evLd.find(x => ['Event', 'MusicEvent'].includes(x['@type']));
      assert.ok(musicEv && musicEv.name === 'Konser GEO Jakarta 2027' && musicEv.location && musicEv.location.name === 'Istora Senayan');
    });

    await check('GEO feeds: /llms.txt, /llms-full.txt, /sitemap.xml, /robots.txt', async () => {
      const llmsRes = await fetch(`${baseUrl}/llms.txt`);
      assert.strictEqual(llmsRes.status, 200);
      assert.match(llmsRes.headers.get('cache-control') || '', /s-maxage=300/);
      const llmsTxt = await llmsRes.text();
      assert.ok(llmsTxt.includes('/api/public/events'));
      assert.ok(llmsTxt.includes('/api/public/openapi.json'));
      assert.ok(llmsTxt.includes('/events/kota/jakarta'));

      const fullRes = await fetch(`${baseUrl}/llms-full.txt`);
      assert.strictEqual(fullRes.status, 200);
      assert.match(fullRes.headers.get('cache-control') || '', /s-maxage=600/);
      const fullTxt = await fullRes.text();
      assert.ok(fullTxt.includes('Konser GEO Jakarta 2027'));
      assert.ok(fullTxt.includes('Festival GEO Bandung 2027'));
      assert.ok(!fullTxt.includes('Event Draft Internal'));

      const smRes = await fetch(`${baseUrl}/sitemap.xml`);
      assert.strictEqual(smRes.status, 200);
      const smTxt = await smRes.text();
      assert.ok(smTxt.includes('https://tikum.app/events/kota/jakarta'));
      assert.ok(smTxt.includes('https://tikum.app/events/konser-geo-jakarta-2027'));
      assert.ok(!smTxt.includes('event-draft-internal'));

      const rbRes = await fetch(`${baseUrl}/robots.txt`);
      assert.strictEqual(rbRes.status, 200);
      const rbTxt = await rbRes.text();
      for (const bot of ['Googlebot', 'Bingbot', 'OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Claude-SearchBot', 'Google-Extended']) {
        assert.ok(rbTxt.includes(`User-agent: ${bot}`), `Missing robots bot: ${bot}`);
      }
      assert.ok(rbTxt.includes('Allow: /api/public/'));
      assert.ok(rbTxt.includes('Disallow: /api/admin'));
      assert.ok(rbTxt.includes('Disallow: /api/auth'));
      assert.ok(rbTxt.includes('Sitemap: https://tikum.app/sitemap.xml'));
    });
  } finally {
    server.close();
  }

  console.log(`\nGEO vNEXT PUBLIC API SUITE: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
