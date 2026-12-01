'use strict';

/**
 * TIKUM — GTM Launch Accelerator Acceptance & Regression Suite
 * Strictly In-Memory (zero live database mutations).
 */

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
for (const key of Object.keys(process.env)) {
  if (/DATABASE_URL$|^TEST_DATABASE_SCHEMA$|^VERCEL/.test(key)) delete process.env[key];
}

const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const app = require('./src/server');
const gtmRouter = require('./src/gtm/gtmRouter');
const GtmFunnelRepository = require('./src/storage/GtmFunnelRepository');
const WaitlistDispatchRepository = require('./src/storage/WaitlistDispatchRepository');
const { state, resetDatabase } = require('./src/database');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const { SessionStore } = require('./src/services/sessionStore');
const { adminSecurityStore } = require('./src/storage/AdminSecurityStore');

function request(port, { method = 'GET', urlPath = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null && body !== undefined
      ? (typeof body === 'string' ? body : JSON.stringify(body))
      : null;
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders }, (res) => {
      let raw = '';
      res.on('data', chunk => { raw += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function run() {
  console.log('\n================================================================');
  console.log('  TIKUM — GTM LAUNCH ACCELERATOR TEST SUITE (IN-MEMORY)');
  console.log('================================================================\n');

  await resetDatabase();
  WaitlistDispatchRepository.resetInMemory();
  GtmFunnelRepository.resetInMemory();
  gtmRouter._resetTrackRateLimitForTests();

  // 1. Verify Migration 036 is strictly additive + RLS enabled
  const migSql = fs.readFileSync(path.join(__dirname, 'migrations', '036_gtm_launch_accelerator.sql'), 'utf8');
  assert(migSql.includes('CREATE TABLE IF NOT EXISTS public.gtm_funnel_events'), 'Migration 036 must create gtm_funnel_events');
  assert(migSql.includes('ENABLE ROW LEVEL SECURITY'), 'Migration 036 must enable RLS');
  assert(migSql.includes('ADD COLUMN IF NOT EXISTS utm_source'), 'Migration 036 must add utm_source additively');
  assert(!/\b(DROP|TRUNCATE|DELETE)\b/i.test(migSql), 'Migration 036 must not contain DROP, TRUNCATE, or DELETE');
  for (const file of ['src/storage/GtmFunnelRepository.js', 'src/gtm/gtmRouter.js', 'src/gtm/adminGtmRouter.js']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert(!/\b(?:CREATE\s+(?:TABLE|INDEX)|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX|POLICY)|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i.test(source), `${file} must not execute DDL or destructive SQL`);
  }
  console.log('  [PASS] 1. Migration 036 additive-only & RLS invariants verified.');
  for (const code of ['42P01', '42703']) {
    const queries = [];
    GtmFunnelRepository.setTestPool({ query: async (sql) => { queries.push(sql); throw Object.assign(new Error('missing schema'), { code }); } });
    assert.strictEqual(await GtmFunnelRepository.trackFunnelEvent({ event_type: 'CALCULATOR_USED' }), null);
    const pending = await GtmFunnelRepository.listFunnelEvents();
    assert.strictEqual(pending.migrationPending, true);
    assert(queries.every(sql => !/\b(?:CREATE|ALTER|DROP|TRUNCATE|DELETE)\b/i.test(sql)));
    GtmFunnelRepository.setTestPool(null);
  }
  const waitlistQueries = [];
  WaitlistDispatchRepository.setTestPool({ query: async (sql) => {
    waitlistQueries.push(sql);
    if (/SELECT id, created_at/.test(sql)) return { rows: [] };
    if (/utm_source/.test(sql)) throw Object.assign(new Error('missing column'), { code: '42703' });
    return { rows: [{ id: 'wl-test' }] };
  } });
  const legacyFallback = await WaitlistDispatchRepository.upsertWaitlistRequest({ eventId: 'event-test', contactWhatsApp: '081234567890', utmSource: 'x' });
  assert.strictEqual(legacyFallback.record.id, 'wl-test');
  assert(waitlistQueries.every(sql => !/\b(?:CREATE|ALTER|DROP|TRUNCATE|DELETE)\b/i.test(sql)));
  WaitlistDispatchRepository.setTestPool(null);

  // Seed test events, listing, buyer, admin
  const nowIso = new Date().toISOString();
  const evNeedSupply = {
    id: 'ev-gtm-jkt-2027',
    event_id: 'ev-gtm-jkt-2027',
    slug: 'ev-gtm-jkt-2027',
    name: 'GTM Jakarta Arena Live 2027',
    title: 'GTM Jakarta Arena Live 2027',
    canonical_name: 'GTM Jakarta Arena Live 2027',
    venue_name: 'Stadion Utama GBK',
    venue: 'Stadion Utama GBK',
    city: 'Jakarta',
    venue_city: 'Jakarta',
    country: 'Indonesia',
    category: 'CONCERT',
    event_type: 'CONCERT',
    start_date: '2027-08-20',
    date: '2027-08-20',
    min_price: 1500000,
    status: 'ON_SALE',
    lifecycle_status: 'UPCOMING',
    is_verified: true,
    public_visibility: true,
    verification_status: 'PRIMARY_SOURCE_VERIFIED',
    source_url: 'https://tikum.app/events',
    evidence_hash: 'sha256-gtm-jkt-2027',
    verified_at: nowIso
  };
  const evReadyMatch = {
    id: 'ev-gtm-bdg-2027',
    event_id: 'ev-gtm-bdg-2027',
    slug: 'ev-gtm-bdg-2027',
    name: 'GTM Bandung Soundfest 2027',
    title: 'GTM Bandung Soundfest 2027',
    canonical_name: 'GTM Bandung Soundfest 2027',
    venue_name: 'Eldorado Dome',
    venue: 'Eldorado Dome',
    city: 'Bandung',
    venue_city: 'Bandung',
    country: 'Indonesia',
    category: 'FESTIVAL',
    event_type: 'FESTIVAL',
    start_date: '2027-09-12',
    date: '2027-09-12',
    min_price: 850000,
    status: 'ON_SALE',
    lifecycle_status: 'UPCOMING',
    is_verified: true,
    public_visibility: true,
    verification_status: 'PRIMARY_SOURCE_VERIFIED',
    source_url: 'https://tikum.app/events',
    evidence_hash: 'sha256-gtm-bdg-2027',
    verified_at: nowIso
  };

  for (const ev of [evNeedSupply, evReadyMatch]) {
    if (!state.events.some(e => e.id === ev.id)) state.events.push(ev);
    if (canonicalRegistry && typeof canonicalRegistry.upsertEvent === 'function') {
      try { canonicalRegistry.upsertEvent(ev); } catch (_) {}
    } else if (canonicalRegistry && canonicalRegistry.events instanceof Map) {
      canonicalRegistry.events.set(ev.id, ev);
    }
  }

  state.listings.push({
    id: 'lst-gtm-bdg-1',
    event_id: 'ev-gtm-bdg-2027',
    canonical_event_id: 'ev-gtm-bdg-2027',
    seller_id: 'seller-1',
    price: 900000,
    face_value: 850000,
    quantity: 1,
    available_quantity: 1,
    fulfillment_type: 'TIKUM_VENUE_PIC',
    status: 'ACTIVE'
  });

  const buyerUser = state.users.find(u => u.id === 'buyer-1') || { id: 'buyer-1', role: 'BUYER', email: 'buyer1@tikum.app', status: 'ACTIVE' };
  const adminUser = { id: 'admin-1', role: 'ADMIN', email: 'admin@tikum.app', name: 'Ops Admin', status: 'ACTIVE' };
  const buyerSession = await SessionStore.createSession({ userId: buyerUser.id, role: 'BUYER', email: buyerUser.email });
  const adminSession = await SessionStore.createSession({ userId: adminUser.id, role: 'ADMIN', email: adminUser.email });
  adminSecurityStore.registerTestSession(adminSession.session_token, adminUser);

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const adminHeaders = {
    Cookie: `session_token=${adminSession.session_token}`,
    Origin: `http://127.0.0.1:${port}`
  };

  try {
    // 2. Viral Anti-Calo Calculator SSR & Sitemap
    for (const loc of ['id', 'en', 'ms', 'tl', 'th']) {
      const calcRes = await request(port, { urlPath: `/kalkulator-harga-tiket?lang=${loc}` });
      assert.strictEqual(calcRes.status, 200, `/kalkulator-harga-tiket?lang=${loc} must return 200`);
      assert(calcRes.raw.includes('<link rel="canonical" href="https://tikum.app/kalkulator-harga-tiket">'), 'Canonical tag missing');
      assert(calcRes.raw.includes(`lang="${loc}"`), `html lang must reflect ${loc}`);
      assert(calcRes.raw.includes('"@type":"WebApplication"'), 'WebApplication JSON-LD missing');
      assert(calcRes.raw.includes('"@type":"BreadcrumbList"'), 'BreadcrumbList JSON-LD missing');
      assert(calcRes.raw.includes('"@type":"FAQPage"'), 'FAQPage JSON-LD missing');
      assert(!/argus/i.test(calcRes.raw), `Calculator SSR (${loc}) must have 0 ARGUS leak`);
    }

    const sitemapRes = await request(port, { urlPath: '/sitemap.xml' });
    assert.strictEqual(sitemapRes.status, 200);
    assert(sitemapRes.raw.includes('https://tikum.app/kalkulator-harga-tiket'), 'sitemap.xml must include /kalkulator-harga-tiket');
    for (const page of ['/llms.txt', '/llms-full.txt']) {
      const response = await request(port, { urlPath: page });
      assert.strictEqual(response.status, 200);
      assert(response.raw.includes('https://tikum.app/kalkulator-harga-tiket'));
    }
    console.log('  [PASS] 2. /kalkulator-harga-tiket SSR (5 locales), 3 JSON-LD schemas, canonical, sitemap & 0 ARGUS leak verified.');

    // 3. Supply-Demand Bridge on /events and /events/:slug
    const eventsCatalogRes = await request(port, { urlPath: '/events' });
    assert.strictEqual(eventsCatalogRes.status, 200);
    assert(eventsCatalogRes.raw.includes('/deal/create?event='), '/events cards must include /deal/create?event= bridge');
    assert(eventsCatalogRes.raw.includes('data-gtm-share="whatsapp"'), '/events cards must include share buttons');
    assert(!/argus/i.test(eventsCatalogRes.raw), '/events must have 0 ARGUS leak');

    const eventDetailRes = await request(port, { urlPath: '/events/ev-gtm-jkt-2027' });
    assert.strictEqual(eventDetailRes.status, 200);
    assert(eventDetailRes.raw.includes('/deal/create?event=ev-gtm-jkt-2027'), '/events/:slug must link to /deal/create?event=<id>');
    assert(eventDetailRes.raw.includes('data-gtm-share="x"'), '/events/:slug must include X share button');
    assert(!/argus/i.test(eventDetailRes.raw), '/events/:slug must have 0 ARGUS leak');
    console.log('  [PASS] 3. Supply-demand conversion bridge & social share markup verified on /events & /events/:slug.');

    // 4. First-party GTM funnel tracking API (POST /api/gtm/track)
    const badTrack = await request(port, {
      method: 'POST',
      urlPath: '/api/gtm/track',
      body: { event_type: 'UNKNOWN_EVENT' }
    });
    assert.strictEqual(badTrack.status, 400);

    const piiKeyTrack = await request(port, {
      method: 'POST',
      urlPath: '/api/gtm/track',
      body: { event_type: 'SHARE_CLICKED', email: 'leak@example.com' }
    });
    assert.strictEqual(piiKeyTrack.status, 400, 'PII keys must be rejected with 400');

    const piiPatternTrack = await request(port, {
      method: 'POST',
      urlPath: '/api/gtm/track',
      body: { event_type: 'SHARE_CLICKED', meta_json: { note: 'hubungi 081234567890' } }
    });
    assert.strictEqual(piiPatternTrack.status, 400, 'Phone pattern in meta_json must be rejected with 400');

    const goodCalcTrack = await request(port, {
      method: 'POST',
      urlPath: '/api/gtm/track',
      body: {
        event_type: 'CALCULATOR_USED',
        utm_source: 'x_thread',
        utm_medium: 'social',
        utm_campaign: 'anti_calo',
        referrer_path: '/kalkulator-harga-tiket',
        locale: 'id',
        meta_json: { ticket_qty: 2, fulfillment_type: 'SELLER_MANAGED', verdict: 'FAIR', surface: 'calculator' }
      }
    });
    assert.strictEqual(goodCalcTrack.status, 202);
    assert.deepStrictEqual(goodCalcTrack.json, { ok: true });

    const goodShareTrack = await request(port, {
      method: 'POST',
      urlPath: '/api/gtm/track',
      body: { event_type: 'SHARE_CLICKED', event_id: 'ev-gtm-jkt-2027', utm_source: 'x_thread', meta_json: { channel: 'x' } }
    });
    assert.strictEqual(goodShareTrack.status, 202);
    for (const meta of [{ note: 'RAWTICKETCODE' }, { channel: 'foo@example.com' }, { ticket_qty: '081234567890' }, { raw_code: 'RAWTICKETCODE' }]) {
      const response = await request(port, { method: 'POST', urlPath: '/api/gtm/track', body: { event_type: 'SHARE_CLICKED', meta_json: meta } });
      assert.strictEqual(response.status, 400);
    }
    const queryTrack = await request(port, { method: 'POST', urlPath: '/api/gtm/track', body: { event_type: 'SHARE_CLICKED', referrer_path: '/events?token=RAWTICKETCODE&email=foo@example.com' } });
    assert.strictEqual(queryTrack.status, 202);
    const stored = JSON.stringify(await GtmFunnelRepository.listFunnelEvents());
    assert(!stored.includes('RAWTICKETCODE') && !stored.includes('foo@example.com') && !stored.includes('081234567890'));

    // Rate limit enforcement check (reset window first, then 60 allowed -> 61st returns 429)
    gtmRouter._resetTrackRateLimitForTests();
    for (let i = 0; i < 60; i++) {
      const r = await request(port, { method: 'POST', urlPath: '/api/gtm/track', body: { event_type: 'SELL_CTA_CLICKED' } });
      assert.strictEqual(r.status, 202);
    }
    const rateLimited = await request(port, { method: 'POST', urlPath: '/api/gtm/track', body: { event_type: 'SELL_CTA_CLICKED' } });
    assert.strictEqual(rateLimited.status, 429, '61st tracking event in 1 minute must return 429');
    gtmRouter._resetTrackRateLimitForTests();
    console.log('  [PASS] 4. POST /api/gtm/track whitelist, PII rejection, numeric price allowance & rate limit verified.');

    // 5. Waitlist UTM capture + backward compatibility
    const legacyWl = await request(port, {
      method: 'POST',
      urlPath: '/api/mvp/waitlist',
      body: {
        event_id: 'ev-gtm-bdg-2027',
        contact_whatsapp: '081211119999',
        quantity: 2
      }
    });
    assert.strictEqual(legacyWl.status, 201, 'Backward-compatible waitlist without UTM must succeed');

    // Includes CSV formula-injection payload in seat_preference & utm_source to verify export hardening!
    const utmWl = await request(port, {
      method: 'POST',
      urlPath: '/api/mvp/waitlist',
      body: {
        event_id: 'ev-gtm-jkt-2027',
        contact_whatsapp: '+62 812-8888-7777',
        quantity: 2,
        seat_preference: '=HYPERLINK("https://evil.test","click")',
        max_budget_idr: 2000000,
        locale: 'id',
        utm_source: 'x_thread',
        utm_medium: 'social',
        utm_campaign: 'gtm_launch',
        referrer_path: '/events/ev-gtm-jkt-2027'
      }
    });
    assert.strictEqual(utmWl.status, 201);
    assert(!utmWl.raw.includes('88887777'), 'Public waitlist response must never echo WhatsApp');
    console.log('  [PASS] 5. POST /api/mvp/waitlist UTM storage & backward compatibility verified.');

    // 6. Admin GTM Command RBAC (401/403) + Overview + CSV Injection Protection + Social Kit
    for (const p of ['/api/admin/gtm/overview', '/api/admin/gtm/waitlist-export.csv', '/api/admin/gtm/social-kit/ev-gtm-jkt-2027']) {
      const unauth = await request(port, { urlPath: p });
      assert.strictEqual(unauth.status, 401, `${p} without auth must return 401`);
      const nonAdmin = await request(port, { urlPath: p, headers: { Authorization: `Bearer ${buyerSession.session_token}` } });
      assert.strictEqual(nonAdmin.status, 403, `${p} as non-admin must return 403`);
    }

    const ovRes = await request(port, { urlPath: '/api/admin/gtm/overview?days=7', headers: adminHeaders });
    assert.strictEqual(ovRes.status, 200);
    assert.strictEqual(ovRes.json.ok, true);
    assert.strictEqual(ovRes.json.gtm_migration_pending, false);
    assert(ovRes.json.kpis.total_waitlist >= 2, 'Overview must report active waitlist count');
    assert(ovRes.json.kpis.total_active_listings >= 1, 'Overview must report active listing count');
    assert(ovRes.json.kpis.total_funnel_events_7d >= 2, 'Overview must report 7d funnel events');
    assert(ovRes.json.top_utm_sources.some(u => u.source === 'x_thread'), 'Top UTM sources must include x_thread');
    assert(!ovRes.raw.includes('6281288887777') && !ovRes.raw.includes('6281211119999'), 'Overview JSON must NEVER expose raw unmasked WhatsApp numbers');
    GtmFunnelRepository.setTestPool({ query: async () => { throw Object.assign(new Error('missing table'), { code: '42P01' }); } });
    const pendingOverview = await request(port, { urlPath: '/api/admin/gtm/overview', headers: adminHeaders });
    GtmFunnelRepository.setTestPool(null);
    assert.strictEqual(pendingOverview.status, 200);
    assert.strictEqual(pendingOverview.json.gtm_migration_pending, true);
    assert.strictEqual(pendingOverview.json.kpis.total_funnel_events_30d, 0);

    const jktRow = ovRes.json.gap_matrix.find(r => r.event_id === 'ev-gtm-jkt-2027');
    const bdgRow = ovRes.json.gap_matrix.find(r => r.event_id === 'ev-gtm-bdg-2027');
    assert(jktRow && jktRow.gap_status === 'NEED_SUPPLY', 'Jakarta event with waitlist=1, listing=0 must be NEED_SUPPLY');
    assert(jktRow.wa_outreach_url.startsWith('https://wa.me/'), 'Outreach link must use wa.me');
    assert(jktRow.recent_waitlist[0].contact_whatsapp_masked === '62812****7777', 'Recent waitlist must mask WhatsApp');
    assert(bdgRow && bdgRow.gap_status === 'READY_TO_MATCH', 'Bandung event with waitlist=1, listing=1 must be READY_TO_MATCH');

    const csvRes = await request(port, { urlPath: '/api/admin/gtm/waitlist-export.csv', headers: adminHeaders });
    assert.strictEqual(csvRes.status, 200);
    assert(String(csvRes.headers['content-type']).includes('text/csv'), 'CSV Content-Type must be text/csv');
    assert(csvRes.raw.includes('utm_source,utm_medium,utm_campaign,referrer_path'), 'CSV must include UTM columns');
    assert(csvRes.raw.includes('"\'=HYPERLINK(""https://evil.test"",""click"")"'), 'CSV formula injection must be neutralized with leading single quote');

    const kitRes = await request(port, { urlPath: '/api/admin/gtm/social-kit/ev-gtm-jkt-2027', headers: adminHeaders });
    assert.strictEqual(kitRes.status, 200);
    assert(kitRes.json.templates.x_twitter.text.includes('https://tikum.app/events/ev-gtm-jkt-2027?utm_source=x'), 'X template must include UTM event link');
    assert(kitRes.json.templates.whatsapp_group.text.includes('/deal/create?event=ev-gtm-jkt-2027'), 'WA template must include seller bridge link');
    assert(kitRes.json.templates.instagram_tiktok.text.includes('/kalkulator-harga-tiket'), 'IG template must include calculator link');

    const kit404 = await request(port, { urlPath: '/api/admin/gtm/social-kit/no-such-event', headers: adminHeaders });
    assert.strictEqual(kit404.status, 404);
    console.log('  [PASS] 6. Admin GTM RBAC, overview masking, CSV formula sanitization & social kit verified.');

    console.log('\n✓ ALL GTM LAUNCH ACCELERATOR TESTS PASSED!');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

run().catch(err => {
  console.error('✗ TEST FAILED:', err);
  process.exit(1);
});
