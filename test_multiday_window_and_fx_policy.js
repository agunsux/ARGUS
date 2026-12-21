'use strict';
/**
 * Track 1 Verification Suite — Multi-Day show_dates, Read-Only H+0..H+6 Window,
 * ISO-2 / BI FX Policy, Honest price_status, and DUPLICATE_MERGED Archive Filtering.
 *
 * Strictly OFFLINE (zero DB / network calls).
 */

process.env.NODE_ENV = 'test';
process.env.MIN_EVENT_LEAD_DAYS = '7';
process.env.MARKETPLACE_MODE = 'PRELAUNCH_LISTING_ONLY';
delete process.env.DATABASE_URL;
delete process.env.TEST_DATABASE_URL;
delete process.env.TIKUM_BI_FX_JSON;

const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const hygiene = require('./src/discovery/CatalogHygienePolicy');
const {
  CuratedCatalogPolicy,
  normalizeCurrencyFromCountry,
  resolveEventCurrency
} = require('./src/discovery/CuratedCatalogPolicy');
const { InMemoryCatalogRepository } = require('./src/discovery/repository/InMemoryCatalogRepository');
const { PostgresCatalogRepository } = require('./src/discovery/repository/PostgresCatalogRepository');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const { state } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');
const discoveryRouter = require('./src/discovery/discoveryRouter');
const mvpRouter = require('./src/api/mvpRouter');

let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL ${name}: ${err.message}`);
  }
}

function makeServer() {
  const app = express();
  app.use(express.json());
  app.use(discoveryRouter);
  app.use('/api/mvp', mvpRouter);
  return app;
}

async function reqJson(server, method, path, { headers = {}, body = null } = {}) {
  const addr = server.address();
  const payload = body !== null ? JSON.stringify(body) : null;
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port: addr.port,
      path,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers
      }
    }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, text: data });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

(async () => {
  const btsEvent = {
    id: 'bts-test-multiday-2026',
    event_id: 'bts-test-multiday-2026',
    slug: 'bts-test-multiday-2026',
    canonical_name: 'BTS WORLD TOUR ARIRANG IN JAKARTA (TEST)',
    title: 'BTS WORLD TOUR ARIRANG IN JAKARTA (TEST)',
    category: 'CONCERT',
    start_date: '2026-12-26',
    end_date: '2026-12-29',
    start_datetime: '2026-12-26T12:00:00.000Z',
    end_datetime: '2026-12-29T16:00:00.000Z',
    venue_name: 'GBK Main Stadium',
    city: 'Jakarta',
    country: 'Indonesia',
    min_price: 1350000,
    max_price: 4500000,
    is_verified: true,
    verification_status: 'PRIMARY_SOURCE_VERIFIED',
    lifecycle_status: 'UPCOMING',
    archive_status: 'ACTIVE',
    status: 'UPCOMING',
    public_visibility: true,
    homepage_visibility: true,
    source_url: 'https://btsworldtourofficial.com/',
    evidence_hash: 'a'.repeat(64),
    verified_at: '2026-12-01T00:00:00Z',
    metadata: {
      show_dates: ['2026-12-26', '2026-12-27', '2026-12-29'],
      transfer_policy: 'ALLOWED_WITH_POA',
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: false
    }
  };

  const dupMergedRow = {
    id: 'dup-maroon-test',
    event_id: 'dup-maroon-test',
    slug: 'dup-maroon-test',
    canonical_name: 'Maroon 5 Duplicate Legacy',
    category: 'CONCERT',
    start_date: '2027-02-05',
    end_date: '2027-02-05',
    venue_name: 'JIS',
    city: 'Jakarta',
    country: 'Indonesia',
    is_verified: true,
    verification_status: 'VERIFIED',
    lifecycle_status: 'UPCOMING', // mimics un-migrated prod row!
    archive_status: 'ARCHIVED',
    public_visibility: false,
    homepage_visibility: false,
    merged_into: 'ev-can-30949569',
    metadata: { merged_into: 'ev-can-30949569' }
  };

  // 1. Multi-day show_dates window evaluation
  await check('BTS multi-day on 2026-12-21 WIB exposes eligible_show_dates=["2026-12-29"] only', () => {
    const today = '2026-12-21';
    assert.deepEqual(hygiene.getEligibleShowDates(btsEvent, today), ['2026-12-29']);
    assert.equal(hygiene.isInEventWindow(btsEvent, today), true);
    assert.equal(hygiene.isReadOnlyWindowEvent(btsEvent, today), false);
    assert.equal(hygiene.isArchivedOrPastRecord(btsEvent, today), false);
  });

  await check('No fabricated show_dates from start_date..end_date range', () => {
    const rangeOnly = { start_date: '2026-12-26', end_date: '2026-12-29', lifecycle_status: 'UPCOMING', archive_status: 'ACTIVE' };
    assert.deepEqual(hygiene.normalizeShowDates(rangeOnly), []);
    assert.deepEqual(hygiene.getEligibleShowDates(rangeOnly, '2026-12-21'), []);
    assert.equal(hygiene.isInEventWindow(rangeOnly, '2026-12-21'), false);
    assert.equal(hygiene.isReadOnlyWindowEvent(rangeOnly, '2026-12-21'), true);
  });

  await check('BTS on 2026-12-23 WIB leaves active window, stays read-only (NOT PAST), archived on 2026-12-30', async () => {
    assert.equal(hygiene.isInEventWindow(btsEvent, '2026-12-23'), false);
    assert.equal(hygiene.isReadOnlyWindowEvent(btsEvent, '2026-12-23'), true);
    assert.equal(hygiene.isArchivedOrPastRecord(btsEvent, '2026-12-23'), false);

    const repo = new InMemoryCatalogRepository();
    await repo.init();
    await repo.upsertCanonicalEvent(btsEvent);
    const dry29 = await repo.archivePastEvents({ todayWib: '2026-12-29', dryRun: true });
    assert.equal(dry29.candidateCount, 0);
    const dry30 = await repo.archivePastEvents({ todayWib: '2026-12-30', dryRun: true });
    assert.deepEqual(dry30.candidateIds, [btsEvent.id]);
  });

  // 2. ISO-2 normalization + VND BI FX + honest price_status
  await check('ISO-2 country codes normalize cleanly (SG/PH/MY/TH/VN/ID) without falling back to IDR', () => {
    assert.equal(normalizeCurrencyFromCountry('SG'), 'SGD');
    assert.equal(normalizeCurrencyFromCountry('Singapore'), 'SGD');
    assert.equal(normalizeCurrencyFromCountry('PH'), 'PHP');
    assert.equal(normalizeCurrencyFromCountry('Philippines'), 'PHP');
    assert.equal(normalizeCurrencyFromCountry('MY'), 'MYR');
    assert.equal(normalizeCurrencyFromCountry('TH'), 'THB');
    assert.equal(normalizeCurrencyFromCountry('VN'), 'VND');
    assert.equal(normalizeCurrencyFromCountry('Vietnam'), 'VND');
    assert.equal(normalizeCurrencyFromCountry('ID'), 'IDR');
    assert.equal(resolveEventCurrency({ country: 'SG', min_price: 540180 }), 'SGD');
    assert.equal(resolveEventCurrency({ country: 'PH', min_price: 1023358 }), 'PHP');
    assert.equal(resolveEventCurrency({ country: 'Thailand', original_currency: 'IDR', min_price: 6775060 }), 'IDR');
  });

  await check('Without TIKUM_BI_FX_JSON, SG/PH/VN fail closed with BI_FX_REQUIRED; with FX including VND they qualify correctly', () => {
    delete process.env.TIKUM_BI_FX_JSON;
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 500000, country: 'SG' }).reason, 'BI_FX_REQUIRED');
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 500000, country: 'PH' }).reason, 'BI_FX_REQUIRED');
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 1200000, country: 'Vietnam' }).reason, 'BI_FX_REQUIRED');

    process.env.TIKUM_BI_FX_JSON = JSON.stringify({
      date: hygiene.getTodayWibIso(),
      rates: {
        SGD: { buy: 14074.34, sell: 14217.98, unit: 1 },
        MYR: { buy: 4377.72, sell: 4425.93, unit: 1 },
        THB: { buy: 537.82, sell: 543.54, unit: 1 },
        PHP: { buy: 285.86, sell: 288.95, unit: 1 },
        VND: { buy: 0.70, sell: 0.71, unit: 1 }
      }
    });
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 128, country: 'SG' }).qualified, true);
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 20, country: 'SG' }).qualified, false);
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 500000, country: 'VN' }).qualified, true);
    assert.equal(CuratedCatalogPolicy.evaluateOfficialPriceQualification({ min_price: 300000, country: 'VN' }).qualified, false);
    delete process.env.TIKUM_BI_FX_JSON;
  });

  await check('PostgresCatalogRepository.mapRowToEvent keeps price_status=UNKNOWN honest (no false QUALIFIED)', () => {
    const pgRepo = new PostgresCatalogRepository({ pool: null });
    const mapped = pgRepo.mapRowToEvent({
      id: 'ev-can-30949569',
      slug: 'maroon-5-asia-2027-in-jakarta',
      canonical_name: 'Maroon 5 Asia 2027 in Jakarta',
      category: 'CONCERT',
      country: 'Indonesia',
      start_date: '2027-02-05',
      end_date: '2027-02-05',
      min_price: '1450000.00',
      max_price: null,
      lowest_official_price: null,
      price_status: 'UNKNOWN',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      public_visibility: true,
      homepage_visibility: true,
      metadata: {}
    });
    assert.equal(mapped.price_status, 'UNKNOWN');
    assert.equal(mapped.meets_price_threshold, true);
    assert.equal(mapped.price_threshold_status, 'QUALIFIED');
  });

  await check('PostgresCatalogRepository.mapRowToEvent respects ISO-2 SG without BI FX and prevents double conversion', () => {
    delete process.env.TIKUM_BI_FX_JSON;
    const pgRepo = new PostgresCatalogRepository({ pool: null });
    // Untagged ISO-2 SG row still fails closed with BI_FX_REQUIRED
    const untagged = pgRepo.mapRowToEvent({
      id: 'hsbc-svns-sg-untagged',
      slug: 'hsbc-svns-sg-untagged',
      canonical_name: 'HSBC SVNS Singapore 2027',
      category: 'SPORTS',
      country: 'SG',
      start_date: '2027-01-30',
      min_price: '540180.00',
      max_price: '17058324.00',
      price_status: 'UNKNOWN',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      public_visibility: true,
      homepage_visibility: true,
      metadata: { show_dates: ['2027-01-30', '2027-01-31'] }
    });
    assert.equal(untagged.price_status, 'UNKNOWN');
    assert.equal(untagged.meets_price_threshold, false);
    assert.equal(untagged.price_qualification_reason, 'BI_FX_REQUIRED');
    assert.deepEqual(untagged.show_dates, ['2027-01-30', '2027-01-31']);

    // Audited Release provenance review row (min_price already IDR) stays QUALIFIED in Kondisi A (no FX)
    const hsbcAudited = pgRepo.mapRowToEvent({
      id: 'hsbc-svns-singapore-2027-01-30',
      slug: 'hsbc-svns-singapore-2027-01-30',
      canonical_name: 'HSBC SVNS Singapore 2027',
      category: 'SPORTS',
      country: 'SG',
      start_date: '2027-01-30',
      min_price: '540180.00',
      max_price: '17058324.00',
      price_status: 'UNKNOWN',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      public_visibility: true,
      homepage_visibility: true,
      metadata: { provenance: { reviewer: 'Release provenance review' } }
    });
    assert.equal(hsbcAudited.price_status, 'UNKNOWN');
    assert.equal(hsbcAudited.meets_price_threshold, true);
    assert.equal(hsbcAudited.min_face_value_idr, 540180);

    // SEA row with original_currency + original_min_price evaluates native price (NO double conversion!)
    process.env.TIKUM_BI_FX_JSON = JSON.stringify({
      date: hygiene.getTodayWibIso(),
      rates: {
        SGD: { buy: 14074.34, sell: 14217.98, unit: 1 },
        VND: { buy: 0.70, sell: 0.71, unit: 1 }
      }
    });
    const m5Sg = pgRepo.mapRowToEvent({
      id: 'ev-can-maroon5-sg-2027',
      slug: 'maroon-5-asia-2027-singapore',
      canonical_name: 'Maroon 5 Asia 2027 in Singapore',
      category: 'CONCERT',
      country: 'Singapore',
      start_date: '2027-02-12',
      min_price: '1536000.00',
      price_status: 'UNKNOWN',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      public_visibility: true,
      homepage_visibility: true,
      metadata: { original_currency: 'SGD', original_min_price: 128 }
    });
    const m5Eval = CuratedCatalogPolicy.evaluateOfficialPriceQualification(m5Sg);
    assert.equal(m5Eval.qualified, true);
    assert.equal(m5Eval.lowest_official_price, 128);
    assert.equal(Math.round(CuratedCatalogPolicy.getComparablePriceIdr(m5Eval.lowest_official_price, 'SGD')), 1810708);
    delete process.env.TIKUM_BI_FX_JSON;
  });

  // 3. DUPLICATE_MERGED filtering in InMemory & Postgres SQL
  await check('DUPLICATE_MERGED / merged_into excluded from InMemory getArchivedEvents and PG SQL', async () => {
    assert.equal(hygiene.isDuplicateMergedRecord(dupMergedRow), true);
    assert.equal(hygiene.isArchivedOrPastRecord(dupMergedRow, '2026-12-21'), false);

    const memRepo = new InMemoryCatalogRepository();
    await memRepo.init();
    await memRepo.upsertCanonicalEvent(dupMergedRow);
    const memArch = await memRepo.getArchivedEvents(new Date('2026-12-21T00:00:00Z'));
    assert.equal(memArch.some(e => e.id === dupMergedRow.id), false);

    let capturedSql = '';
    const mockPool = {
      query: async (sql) => {
        capturedSql = String(sql);
        return { rows: [] };
      }
    };
    const pgRepo = new PostgresCatalogRepository({ pool: mockPool });
    pgRepo.degraded = false;
    pgRepo.pool = mockPool;
    await pgRepo.getArchivedEvents(new Date('2026-12-21T00:00:00Z'));
    assert.match(capturedSql, /DUPLICATE_MERGED/i);
    assert.match(capturedSql, /merged_into/i);
  });

  // 4. HTTP E2E: /api/events, /api/events/archived, and both listing creation aliases
  const sellerId = 'seller-multiday-test';
  const sessionToken = 'tok-multiday-test-12345';
  state.users.push({
    id: sellerId,
    name: 'Seller Test',
    email: 'seller-md@test.local',
    email_verified: true,
    phone: '081234567890',
    role: 'SELLER',
    status: 'ACTIVE',
    metadata: {
      full_name: 'Seller Test',
      whatsapp: '081234567890',
      address: 'Jakarta',
      payout_bank_name: 'BCA',
      payout_account_number: '1234567890',
      identity_doc_ref: 'doc-ref-1',
      email_verified: true
    }
  });
  state.seller_profiles.push({
    user_id: sellerId,
    kyc_status: 'VERIFIED',
    payout_bank: 'BCA',
    payout_account_masked: '****7890',
    nik_hash: 'nik-hash-test',
    active_listing_limit: 20
  });
  SessionStore.createSession = SessionStore.createSession;
  const origFind = SessionStore.findSession;
  const origFindAsync = SessionStore.findSessionAsync;
  SessionStore.findSession = (tok) => tok === sessionToken ? { user_id: sellerId, role: 'SELLER' } : origFind(tok);
  SessionStore.findSessionAsync = async (tok) => tok === sessionToken ? { user_id: sellerId, role: 'SELLER' } : origFindAsync(tok);

  const origRegistryGetAll = canonicalRegistry.getAllEvents.bind(canonicalRegistry);
  const origRegistryGetById = canonicalRegistry.getEventById.bind(canonicalRegistry);
  canonicalRegistry.getAllEvents = () => [btsEvent, dupMergedRow];
  canonicalRegistry.getEventById = (id) => [btsEvent, dupMergedRow].find(e => e.id === id) || origRegistryGetById(id);
  state.events.push(btsEvent);

  const server = makeServer().listen(0);
  try {
    await check('HTTP /api/events on 2026-12-21 returns BTS with eligible_show_dates=["2026-12-29"] and resale still false', async () => {
      process.env.SIMULATE_NOW = '2026-12-21T05:00:00Z';
      const res = await reqJson(server, 'GET', '/api/events?now=2026-12-21T05:00:00Z');
      assert.equal(res.status, 200);
      const found = res.json.events.find(e => e.id === btsEvent.id);
      assert(found, 'BTS should be returned on 2026-12-21');
      assert.deepEqual(found.eligible_show_dates, ['2026-12-29']);
      assert.equal(found.resale_listing_enabled, false);
      assert.equal(found.hero_page, false);
    });

    await check('HTTP /api/events on 2026-12-23 hides BTS in active feed, exposes read-only in include_past (NOT PAST)', async () => {
      process.env.SIMULATE_NOW = '2026-12-23T05:00:00Z';
      const activeRes = await reqJson(server, 'GET', '/api/events?now=2026-12-23T05:00:00Z');
      assert.equal(activeRes.json.events.some(e => e.id === btsEvent.id), false);

      const allRes = await reqJson(server, 'GET', '/api/events?include_past=true&now=2026-12-23T05:00:00Z');
      const found = allRes.json.events.find(e => e.id === btsEvent.id);
      assert(found, 'BTS should be discoverable read-only in include_past=true on 2026-12-23');
      assert.equal(found.is_past, false);
      assert.equal(found.lifecycle_status, 'UPCOMING');
      assert.equal(found.read_only_window, true);
      assert.equal(found.listing_window_status, 'CLOSED_READ_ONLY');
      assert.equal(found.listing_window_label, 'Jendela listing ditutup');
      assert.equal(found.resale_listing_enabled, false);
    });

    await check('HTTP /api/events/archived excludes DUPLICATE_MERGED / merged_into row', async () => {
      const archRes = await reqJson(server, 'GET', '/api/events/archived?now=2026-12-21T05:00:00Z');
      assert.equal(archRes.status, 200);
      assert.equal(archRes.json.events.some(e => e.id === dupMergedRow.id), false);
    });

    await check('HTTP /api/events/home-feed returns 200 with BTS eligible_show_dates (no ReferenceError)', async () => {
      process.env.SIMULATE_NOW = '2026-12-21T05:00:00Z';
      const hfRes = await reqJson(server, 'GET', '/api/events/home-feed?now=2026-12-21T05:00:00Z');
      assert.equal(hfRes.status, 200);
      const list = Array.isArray(hfRes.json.events) ? hfRes.json.events : [];
      const found = list.find(e => e.id === btsEvent.id);
      assert(found, 'BTS should appear in home-feed on 2026-12-21');
      assert.deepEqual(found.eligible_show_dates, ['2026-12-29']);
      assert.equal(found.resale_listing_enabled, false);
    });

    await check('Both listing endpoints reject 2026-12-26, 2026-12-27, and 2026-12-28 with HTTP 400 on 2026-12-21', async () => {
      process.env.SIMULATE_NOW = '2026-12-21T05:00:00Z';
      const endpoints = ['/api/mvp/listings', '/api/mvp/seller/listing'];
      const badDates = ['2026-12-26', '2026-12-27', '2026-12-28'];
      for (const ep of endpoints) {
        for (const show_date of badDates) {
          const res = await reqJson(server, 'POST', ep, {
            headers: { Authorization: `Bearer ${sessionToken}` },
            body: {
              eventId: btsEvent.id,
              show_date,
              seatInfo: 'CAT 1, Row A, Seat 1',
              faceValue: 2500000,
              price: 2500000,
              quantity: 1,
              fulfillmentType: 'SELLER_MANAGED'
            }
          });
          assert.equal(res.status, 400, `${ep} should reject ${show_date} with 400, got ${res.status}: ${JSON.stringify(res.json)}`);
          assert.match(String(res.json.code), /LISTING_WINDOW_CLOSED|INVALID_SHOW_DATE/);
        }
      }
    });
  } finally {
    delete process.env.SIMULATE_NOW;
    canonicalRegistry.getAllEvents = origRegistryGetAll;
    canonicalRegistry.getEventById = origRegistryGetById;
    SessionStore.findSession = origFind;
    SessionStore.findSessionAsync = origFindAsync;
    server.close();
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
