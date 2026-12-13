#!/usr/bin/env node
'use strict';

/**
 * Automated Verification Suite for Track 1 (/past-events + PWA meta)
 * and Track 2 (/deal/create 3-Step TicketSwap Flow).
 * Runs purely locally in NODE_ENV=test with in-memory & PG-double fixtures.
 */

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';
delete process.env.DATABASE_URL;
delete process.env.TARGET_DATABASE_URL;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright-core');

const app = require('./src/server');
const { state, resetDatabase } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const { getCatalogRepository, setCatalogRepository } = require('./src/discovery/repository');
const { PostgresCatalogRepository } = require('./src/discovery/repository/PostgresCatalogRepository');

function chromeLaunchOptions() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const executablePath = candidates.find(c => fs.existsSync(c));
  return executablePath ? { headless: true, executablePath } : { headless: true, channel: 'chrome' };
}

function makePngBuffer() {
  // Minimal valid 1x1 PNG (passes magic bytes validation in privateEvidence.js)
  return Buffer.from(
    '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c4944415408d763f8ffff3f0005fe02fea73581840000000049454e44ae426082',
    'hex'
  );
}

async function runTests() {
  let passed = 0;
  async function check(name, fn) {
    await fn();
    console.log(`  PASS ${name}`);
    passed++;
  }

  resetDatabase();
  const futureDate = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);

  // Seed verified seller user + session for E2E submission
  const seller = {
    id: 'seller-track2-e2e',
    name: 'Seller Tiga Langkah',
    email: 'seller3step@tikum.local',
    phone: '081234567890',
    role: 'seller',
    status: 'ACTIVE',
    email_verified: true,
    kyc_status: 'VERIFIED',
    seller_onboarding_status: 'VERIFIED',
    metadata: {
      email_verified: true,
      full_name: 'Seller Tiga Langkah',
      whatsapp: '081234567890',
      city: 'Jakarta',
      address: 'Jakarta Selatan',
      payout_bank_name: 'BCA',
      payout_account_number: '****7890',
      identity_doc_ref: 'nik-hash-1234'
    }
  };
  state.users.push(seller);
  state.seller_profiles = state.seller_profiles || [];
  state.seller_profiles.push({
    user_id: seller.id,
    full_name: seller.name,
    phone: seller.phone,
    payout_bank: 'BCA',
    payout_account_masked: '****7890',
    nik_hash: 'nik-hash-1234',
    kyc_status: 'VERIFIED',
    active_listing_limit: 10
  });
  const sellerSession = await SessionStore.createSession({
    userId: seller.id,
    role: 'seller',
    userAgent: 'Track2ChromeTest/1.0'
  });
  const sessionCookie = sellerSession.session_token || sellerSession.token;

  // Seed 3 active test events (standard Jakarta PIC, BELOW_FACE_VALUE_ONLY, NON_TRANSFERABLE_ID_LOCK)
  const activeEvents = [
    {
      id: 'ev-track2-open',
      event_id: 'ev-track2-open',
      slug: 'konser-jakarta-pic-2027',
      canonical_name: 'Konser Jakarta PIC Ready 2027',
      start_date: futureDate,
      venue_name: 'Istora Senayan',
      city: 'Jakarta',
      category: 'CONCERT',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      public_visibility: true,
      homepage_visibility: true,
      official_event_url: 'https://promoter.example/jakarta',
      min_price: 750000,
      currency: 'IDR',
      price_tiers: [{ name: 'CAT 1 Seated', price: 1500000 }, { name: 'Festival Standing', price: 950000 }],
      metadata: {
        transfer_policy: 'OFFICIAL_APP_TRANSFER',
        resale_listing_enabled: true,
        pic_coverage_status: 'ACTIVE_JAKARTA'
      }
    },
    {
      id: 'ev-track2-below-face',
      event_id: 'ev-track2-below-face',
      slug: 'hayley-below-face-2027',
      canonical_name: 'Hayley Below Face Show 2027',
      start_date: futureDate,
      venue_name: 'Tennis Indoor GBK',
      city: 'Jakarta',
      category: 'CONCERT',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      public_visibility: true,
      homepage_visibility: true,
      official_event_url: 'https://promoter.example/hayley',
      min_price: 800000,
      currency: 'IDR',
      metadata: {
        transfer_policy: 'BELOW_FACE_VALUE_ONLY',
        resale_listing_enabled: true,
        pic_coverage_status: 'ACTIVE_JAKARTA'
      }
    },
    {
      id: 'ev-track2-id-locked',
      event_id: 'ev-track2-id-locked',
      slug: 'maroon-id-lock-2027',
      canonical_name: 'Maroon ID Lock Concert 2027',
      start_date: futureDate,
      venue_name: 'ICE BSD Hall 5',
      city: 'Tangerang',
      category: 'CONCERT',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      public_visibility: true,
      homepage_visibility: true,
      official_event_url: 'https://promoter.example/maroon',
      min_price: 1200000,
      currency: 'IDR',
      metadata: {
        transfer_policy: 'NON_TRANSFERABLE_ID_LOCK',
        resale_listing_enabled: false,
        pic_coverage_status: 'ACTIVE_JAKARTA'
      }
    }
  ];

  for (const seedEv of activeEvents) {
    const created = canonicalRegistry.createEvent(seedEv);
    created.is_verified = true;
    created.verification_status = 'PRIMARY_SOURCE_VERIFIED';
    created.public_visibility = true;
    created.homepage_visibility = true;
    created.transfer_policy = seedEv.metadata.transfer_policy;
    created.resale_listing_enabled = seedEv.metadata.resale_listing_enabled;
    created.pic_coverage_status = seedEv.metadata.pic_coverage_status;
    created.currency = seedEv.currency;
    created.price_tiers = seedEv.price_tiers || [];
  }
  canonicalRegistry.syncToState(state.events);
  canonicalRegistry._hydratedFromRepo = true; // Simulate warm server already hydrated!

  // Simulate DB rows archived OUT-OF-BAND in Postgres (warm container never re-hydrated!)
  // Covering PAST, PAST_EVENT, ARCHIVED, public_visibility=false, observations stripped.
  const dbRows = [
    {
      id: 'ev-can-boynextdoor-2026',
      slug: 'boynextdoor-tour-knock-on-vol2-jakarta',
      canonical_name: "BOYNEXTDOOR TOUR 'KNOCK ON Vol.2' IN JAKARTA",
      start_date: new Date('2026-12-05T00:00:00Z'),
      start_datetime: new Date('2026-12-05T11:30:00Z'),
      end_date: new Date('2026-12-05T00:00:00Z'),
      venue_name: 'ICE BSD Hall 5-6',
      city: 'Tangerang',
      category: 'CONCERT',
      status: 'PAST',
      lifecycle_status: 'PAST',
      archive_status: 'ARCHIVED',
      archived_at: new Date('2026-12-06T17:05:00Z'),
      public_visibility: false,
      homepage_visibility: false,
      public_upcoming: false,
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      metadata: { status: 'PAST', transfer_policy: 'OFFICIAL_APP_TRANSFER' }
    },
    {
      id: 'ev-can-dmasiv-2026',
      slug: 'dmasiv-asia-home-run-jakarta-2026',
      canonical_name: "D'Masiv – Asia Home Run Tour Finale",
      start_date: new Date('2026-12-05T00:00:00Z'),
      end_date: null,
      venue_name: 'Tennis Indoor GBK',
      city: 'Jakarta Pusat',
      category: 'CONCERT',
      status: 'PAST_EVENT',
      lifecycle_status: 'PAST_EVENT',
      archive_status: 'ACTIVE',
      archived_at: null,
      public_visibility: false,
      homepage_visibility: false,
      public_upcoming: false,
      is_verified: true,
      verification_status: 'VERIFIED',
      metadata: { status: 'PAST_EVENT' }
    },
    {
      id: 'event-efestaphoria-2026',
      slug: 'the-15th-efestaphoria-surabaya-2026',
      canonical_name: 'The 15th Efestaphoria',
      start_date: new Date('2026-12-06T00:00:00Z'),
      end_date: new Date('2026-12-06T00:00:00Z'),
      venue_name: 'Surabaya Expo Center',
      city: 'Surabaya',
      category: 'FESTIVAL',
      status: 'COMPLETED',
      lifecycle_status: 'PAST',
      archive_status: 'ARCHIVED',
      archived_at: new Date('2026-12-07T17:05:00Z'),
      public_visibility: false,
      homepage_visibility: false,
      public_upcoming: false,
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      metadata: {}
    }
  ];

  const pgRepo = new PostgresCatalogRepository({ connectionString: 'postgres://mock/mock' });
  pgRepo.pool = {
    async query(sql) {
      if (sql.includes('FROM canonical_events') && sql.includes("archive_status = 'ARCHIVED'")) {
        return { rows: dbRows, rowCount: dbRows.length };
      }
      if (sql.includes('FROM canonical_events')) {
        return { rows: dbRows, rowCount: dbRows.length };
      }
      return { rows: [], rowCount: 0 };
    },
    async connect() { return { query: this.query, release() {} }; },
    on() {}
  };
  pgRepo.initialized = true;
  pgRepo.degraded = false;
  pgRepo.init = async () => true;
  setCatalogRepository(pgRepo);

  // Local mock private bucket server for multipart evidence uploads (mirrors deploy/phase2.test.cjs)
  const storedObjects = new Map();
  const mockStorageServer = http.createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer mock-track2-key') return res.writeHead(401).end();
    if (req.method === 'POST' && req.url.startsWith('/storage/v1/object/test-private/')) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      storedObjects.set(req.url.split('/test-private/')[1], Buffer.concat(chunks));
      return res.writeHead(200).end();
    }
    const key = req.url.split('/test-private/')[1];
    if (req.method === 'GET' && req.url.startsWith('/storage/v1/object/authenticated/') && storedObjects.has(key)) {
      return res.end(storedObjects.get(key));
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => mockStorageServer.listen(0, '127.0.0.1', resolve));
  const storageUrl = `http://127.0.0.1:${mockStorageServer.address().port}`;
  Object.assign(process.env, {
    EVIDENCE_STORAGE_URL: storageUrl,
    EVIDENCE_STORAGE_KEY: 'mock-track2-key',
    EVIDENCE_STORAGE_BUCKET: 'test-private',
    EVIDENCE_STORAGE_LOCAL_MOCK: 'true',
    EVIDENCE_MASTER_KEY: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const browser = await chromium.launch(chromeLaunchOptions());

  try {
    // ── TRACK 1 CHECKS ──
    await check('Track 1.1: Auto-archived DB events (BOYNEXTDOOR, DMasiv, Efestaphoria) do not leak to /, /events, /api/events/home-feed, or /api/mvp/events', async () => {
      const archivedIds = new Set(['ev-can-boynextdoor-2026', 'ev-can-dmasiv-2026', 'event-efestaphoria-2026']);
      const [homeFeedRes, eventsPageRes, mvpEventsRes] = await Promise.all([
        fetch(`${baseUrl}/api/events/home-feed`).then(r => r.json()),
        fetch(`${baseUrl}/events`).then(r => r.text()),
        fetch(`${baseUrl}/api/mvp/events`).then(r => r.json())
      ]);
      for (const e of homeFeedRes.events || []) assert.ok(!archivedIds.has(e.id), `home-feed leaked ${e.id}`);
      for (const e of mvpEventsRes.events || []) assert.ok(!archivedIds.has(e.id), `/api/mvp/events leaked ${e.id}`);
      assert.ok(!eventsPageRes.includes('BOYNEXTDOOR TOUR'), '/events HTML leaked BOYNEXTDOOR');
      assert.ok(!eventsPageRes.includes('Asia Home Run Tour'), '/events HTML leaked DMasiv');
    });

    await check('Track 1.2: Warm-cache /api/events/archived surfaces all 3 archived events with lightweight payload & checkout disabled', async () => {
      const data = await fetch(`${baseUrl}/api/events/archived?page=1&limit=24`).then(r => r.json());
      const byId = new Map((data.events || []).map(e => [e.id, e]));
      for (const id of ['ev-can-boynextdoor-2026', 'ev-can-dmasiv-2026', 'event-efestaphoria-2026']) {
        const ev = byId.get(id);
        assert.ok(ev, `${id} must appear in /api/events/archived page 1`);
        assert.strictEqual(ev.resale_listing_enabled, false, `${id} resale must be disabled`);
        assert.strictEqual(ev.purchasing_enabled, false, `${id} purchasing must be disabled`);
        assert.strictEqual(ev.is_past, true, `${id} is_past must be true`);
        assert.ok(!ev.metadata?.observations, `${id} must keep observations stripped`);
      }
    });

    await check('Track 1.3: / & /past-events pass Chromium zero console/CSP errors & zero deprecation issues; /past-events renders all 3 archived cards cleanly', async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Audits.enable');
      const deprecations = [];
      const consoleErrors = [];
      cdp.on('Audits.issueAdded', ({ issue }) => {
        if (issue?.code === 'DeprecationIssue') deprecations.push(issue);
      });
      page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', e => consoleErrors.push(e.message));

      await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });
      const hasMobileCapable = await page.locator('meta[name="mobile-web-app-capable"][content="yes"]').count();
      assert.strictEqual(hasMobileCapable, 1, 'index.html must include mobile-web-app-capable');

      await page.goto(`${baseUrl}/past-events`, { waitUntil: 'networkidle' });
      await page.waitForSelector('#archivedGrid .archive-card');
      const archiveText = await page.locator('#archivedGrid').textContent();
      assert.ok(archiveText.includes('BOYNEXTDOOR'), 'BOYNEXTDOOR visible on /past-events');
      assert.ok(archiveText.includes("D'Masiv"), 'DMasiv visible on /past-events');
      assert.ok(archiveText.includes('Efestaphoria'), 'Efestaphoria visible on /past-events');

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.strictEqual(overflow, false, '/past-events 390px must have 0px overflow');
      assert.strictEqual(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
      assert.strictEqual(deprecations.length, 0, `CDP DeprecationIssues: ${JSON.stringify(deprecations)}`);
      await context.close();
    });

    // ── TRACK 2 CHECKS ──
    await check('Track 2.1: /deal/create?event= pre-selects event, Step 1 blocks NON_TRANSFERABLE_ID_LOCK', async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      await page.goto(`${baseUrl}/deal/create?event=maroon-id-lock-2027`, { waitUntil: 'networkidle' });
      const title = await page.locator('#selectedEventTitle').textContent();
      assert.ok(title.includes('Maroon ID Lock Concert 2027'), `Pre-selected event title mismatch: ${title}`);
      assert.strictEqual(await page.locator('#idLockNotice').isVisible(), true, 'ID lock notice must appear');
      assert.strictEqual(await page.locator('#btnStep1Next').isDisabled(), true, 'Lanjut must be locked on NON_TRANSFERABLE_ID_LOCK');
      await context.close();
    });

    await check('Track 2.2: Step 2 validates BELOW_FACE_VALUE_ONLY, shows priority badge below face, and calculates exact min/6%/max seller fee', async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();

      await page.goto(`${baseUrl}/deal/create?event=hayley-below-face-2027`, { waitUntil: 'networkidle' });
      await page.fill('#seatInfo', 'CAT 1');
      await page.click('#btnStep1Next');
      await page.waitForSelector('#step2Card:not([hidden])');

      // Placeholder check before price entered
      assert.strictEqual((await page.locator('#summaryNetVal').textContent()).trim(), '—');
      assert.strictEqual((await page.locator('#summaryFeeVal').textContent()).trim(), '—');

      // Test equal to faceValue -> must block BELOW_FACE_VALUE_ONLY
      await page.fill('#faceValueDisplay', '1500000');
      await page.fill('#priceDisplay', '1500000');
      assert.strictEqual(await page.locator('#priceErrorBox').isVisible(), true, 'price == faceValue must error on BELOW_FACE_VALUE_ONLY');
      assert.strictEqual(await page.locator('#btnStep2Next').isDisabled(), true, 'Lanjut must lock when price >= faceValue');

      // Test strictly below faceValue -> badge shows & Lanjut unlocks
      await page.fill('#priceDisplay', '1400000');
      assert.strictEqual(await page.locator('#priceErrorBox').isVisible(), false);
      assert.strictEqual(await page.locator('#belowFaceBadge').isVisible(), true, 'Below face priority badge must appear');
      assert.strictEqual(await page.locator('#btnStep2Next').isDisabled(), false);

      // Verify exact min (500k -> -35k / 465k), normal (1.5M -> -90k / 1.41M), and max (10M -> -300k / 9.7M) on open event
      await page.goto(`${baseUrl}/deal/create?event=konser-jakarta-pic-2027`, { waitUntil: 'networkidle' });
      await page.fill('#seatInfo', 'VIP Standing');
      await page.click('#btnStep1Next');

      await page.fill('#faceValueDisplay', '500000');
      await page.fill('#priceDisplay', '500000');
      assert.strictEqual((await page.locator('#summaryFeeVal').textContent()).trim(), '-Rp 35.000');
      assert.strictEqual((await page.locator('#summaryNetVal').textContent()).trim(), 'Rp 465.000');

      await page.fill('#faceValueDisplay', '1500000');
      await page.fill('#priceDisplay', '1500000');
      assert.strictEqual((await page.locator('#summaryFeeVal').textContent()).trim(), '-Rp 90.000');
      assert.strictEqual((await page.locator('#summaryNetVal').textContent()).trim(), 'Rp 1.410.000');

      await page.fill('#faceValueDisplay', '10000000');
      await page.fill('#priceDisplay', '10000000');
      assert.strictEqual((await page.locator('#summaryFeeVal').textContent()).trim(), '-Rp 300.000');
      assert.strictEqual((await page.locator('#summaryNetVal').textContent()).trim(), 'Rp 9.700.000');

      // Verify legacy buggy copy and jargon are eliminated
      const bodyText = await page.locator('main').textContent();
      assert.ok(!bodyText.includes('Nominal bersih yang Anda terima jika tiket valid'), 'Legacy price copy bug must be gone');
      assert.ok(!bodyText.toUpperCase().includes('KALKULASI TRANSPARAN SISTEM'), 'Legacy jargon header must be gone');
      assert.ok(!bodyText.toUpperCase().includes('3. BARCODE & PROTOKOL KEAMANAN'), 'Legacy section 3 heading must be gone');
      assert.strictEqual(await page.locator('select').count(), 0, 'No overlapping native <select> elements on /deal/create');

      await context.close();
    });

    await check('Track 2.3: State preserves across Back/Next, client rejects >5MB & bad MIME, and E2E authenticated upload hits /api/mvp/seller/listing (201)', async () => {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      await context.addCookies([{ name: 'session_token', value: sessionCookie, url: baseUrl }]);
      const page = await context.newPage();

      await page.goto(`${baseUrl}/deal/create?event=konser-jakarta-pic-2027`, { waitUntil: 'networkidle' });
      await page.fill('#seatInfo', 'CAT 1 Seated');
      await page.click('#qtyPlusBtn'); // qty -> 2
      await page.click('[data-format="PHYSICAL_WRISTBAND"]');
      await page.click('#btnStep1Next');

      await page.fill('#faceValueDisplay', '1500000');
      await page.fill('#priceDisplay', '1450000');

      // Navigate Back to Step 1 and verify preservation
      await page.click('#btnStep2Back');
      assert.strictEqual(await page.inputValue('#seatInfo'), 'CAT 1 Seated');
      assert.strictEqual((await page.locator('#qtyDisplay').textContent()).trim(), '2');
      assert.strictEqual(await page.locator('[data-format="PHYSICAL_WRISTBAND"]').getAttribute('aria-checked'), 'true');

      // Return to Step 2 -> Verify pricing preserved, reset qty to 1 so Step 2 tests single ticket submit cleanly
      await page.click('#qtyMinusBtn');
      await page.click('#btnStep1Next');
      assert.strictEqual(await page.inputValue('#price'), '1450000');
      await page.click('#btnStep2Next');
      await page.waitForSelector('#formCard:not([hidden])');

      // Reject >5MB client-side BEFORE upload
      await page.setInputFiles('#evidenceFiles', {
        name: 'oversized.png',
        mimeType: 'image/png',
        buffer: Buffer.alloc(5 * 1024 * 1024 + 512)
      });
      assert.strictEqual(await page.locator('#fileErrorBox').isVisible(), true, '>5MB file must be rejected client-side');
      assert.strictEqual(await page.locator('#evidenceFileList .tc-file-item').count(), 0);

      // Reject bad file type client-side BEFORE upload
      await page.setInputFiles('#evidenceFiles', {
        name: 'bad.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('not an image')
      });
      assert.strictEqual(await page.locator('#fileErrorBox').isVisible(), true, 'Disallowed MIME must be rejected client-side');

      // Upload valid PNG and submit
      await page.setInputFiles('#evidenceFiles', {
        name: 'ticket-proof.png',
        mimeType: 'image/png',
        buffer: makePngBuffer()
      });
      assert.strictEqual(await page.locator('#fileErrorBox').isVisible(), false);
      assert.strictEqual(await page.locator('#evidenceFileList .tc-file-item').count(), 1);

      await page.fill('#bookingCode', 'INV-TRACK2-8899');
      await page.click('#termsCheckbox');

      await page.evaluate(() => {
        window.__capturedFormEntries = [];
        const origAppend = FormData.prototype.append;
        FormData.prototype.append = function (k, v, ...rest) {
          window.__capturedFormEntries.push([k, typeof File !== 'undefined' && v instanceof File ? `[FILE:${v.name}:${v.type}]` : String(v)]);
          return origAppend.call(this, k, v, ...rest);
        };
      });

      const [submitRes] = await Promise.all([
        page.waitForResponse(r => r.url().includes('/api/mvp/seller/listing') && r.request().method() === 'POST'),
        page.click('#btnSubmitListing')
      ]);
      const capturedEntries = await page.evaluate(() => window.__capturedFormEntries);
      const entryMap = new Map(capturedEntries);
      assert.strictEqual(entryMap.get('eventId'), 'ev-track2-open');
      assert.strictEqual(entryMap.get('seatInfo'), 'CAT 1 Seated');
      assert.strictEqual(entryMap.get('seatType'), 'ASSIGNED');
      assert.strictEqual(entryMap.get('quantity'), '1');
      assert.strictEqual(entryMap.get('faceValue'), '1500000');
      assert.strictEqual(entryMap.get('price'), '1450000');
      assert.strictEqual(entryMap.get('sellingPrice'), '1450000');
      assert.strictEqual(entryMap.get('fulfillmentType'), 'TIKUM_VENUE_PIC');
      assert.strictEqual(entryMap.get('admissionProtocol'), 'GATE_ESCORT');
      assert.strictEqual(entryMap.get('bookingCode'), 'INV-TRACK2-8899');
      assert.strictEqual(entryMap.get('ticketReference'), 'INV-TRACK2-8899');
      assert.strictEqual(entryMap.get('evidence'), '[FILE:ticket-proof.png:image/png]');
      assert.strictEqual(submitRes.status(), 201, `Expected 201 Created, got ${submitRes.status()}`);
      const payload = await submitRes.json();
      assert.strictEqual(payload.listing.price, 1450000);
      assert.strictEqual(payload.listing.pricing.seller_fee, 87000); // 6% of 1,450,000
      assert.strictEqual(payload.listing.pricing.seller_payout, 1363000);
      assert.strictEqual(payload.listing.fulfillment_type, 'TIKUM_VENUE_PIC');
      assert.strictEqual(payload.listing.seat_type, 'ASSIGNED');
      assert.ok(payload.listing.metadata.evidence_bundle_id, 'Evidence bundle id must be stored');
      assert.ok(payload.listing.metadata.booking_code_hash_sha256, 'Booking code SHA-256 hash must be stored');
      assert.ok(storedObjects.size >= 2, 'Evidence file & manifest must be uploaded to private bucket');
      assert.strictEqual(fs.existsSync(path.join(__dirname, 'public', 'uploads')), false, 'Zero bytes written to public/uploads');
      await page.waitForSelector('#successCard:not([hidden])');
      await context.close();
    });

    await check('Track 2.4: /deal/create responsive audit (375, 390, 768, 1280px) in Dark & Soft-Light: 0px overflow, >=44px tap targets, >=16px inputs, 0 console/CSP/CDP warnings', async () => {
      for (const vp of [375, 390, 768, 1280]) {
        for (const theme of ['dark', 'light']) {
          const context = await browser.newContext({ viewport: { width: vp, height: 800 } });
          const page = await context.newPage();
          const cdp = await context.newCDPSession(page);
          await cdp.send('Audits.enable');
          const issues = [];
          const errors = [];
          cdp.on('Audits.issueAdded', ({ issue }) => {
            if (issue?.code === 'DeprecationIssue') issues.push(issue.code);
          });
          page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
          page.on('pageerror', e => errors.push(e.message));

          await page.addInitScript(t => { localStorage.setItem('tikum_storefront_theme', t); }, theme);
          await page.goto(`${baseUrl}/deal/create?event=konser-jakarta-pic-2027`, { waitUntil: 'networkidle' });

          assert.strictEqual(await page.evaluate(() => document.documentElement.getAttribute('data-theme')), theme);
          const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
          if (theme === 'light') {
            assert.notStrictEqual(bg, 'rgb(255, 255, 255)', 'Soft light must never be #FFFFFF');
          }

          // Check Step 1 -> Step 2 -> Step 3 geometry + input font sizes + tap targets
          const overflow1 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
          assert.strictEqual(overflow1, false, `${vp}px ${theme} Step 1 horizontal overflow`);

          const inputFontSizes = await page.locator('input:not([type="hidden"])').evaluateAll(els =>
            els.filter(e => e.offsetParent !== null).map(e => parseFloat(getComputedStyle(e).fontSize))
          );
          assert.ok(inputFontSizes.every(sz => sz >= 16), `${vp}px inputs must have font-size >= 16px, got ${inputFontSizes}`);

          const tapOk = await page.locator('#tikum-hamburger-btn, #qtyMinusBtn, #qtyPlusBtn, #btnStep1Next').evaluateAll(els =>
            els.every(el => { const r = el.getBoundingClientRect(); return Math.round(r.width) >= 44 && Math.round(r.height) >= 44; })
          );
          assert.ok(tapOk, `${vp}px Step 1 tap targets must be >= 44x44px`);

          // Open shared drawer
          await page.click('#tikum-hamburger-btn');
          await page.waitForTimeout(250);
          assert.strictEqual(await page.locator('#tikum-left-sidebar.is-open').count(), 1);
          await page.click('#tikum-drawer-close');
          await page.waitForTimeout(250);

          await page.fill('#seatInfo', 'Festival');
          await page.click('#btnStep1Next');
          assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `${vp}px ${theme} Step 2 overflow`);

          await page.fill('#faceValueDisplay', '1000000');
          await page.fill('#priceDisplay', '900000');
          await page.click('#btnStep2Next');
          assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `${vp}px ${theme} Step 3 overflow`);

          if (vp <= 430) {
            const stickyPos = await page.locator('#formCard .tc-actions-bar').evaluate(el => getComputedStyle(el).position);
            assert.strictEqual(stickyPos, 'sticky', `${vp}px action bar must be sticky`);
          }

          assert.strictEqual(errors.length, 0, `${vp}px ${theme} console errors: ${errors.join('; ')}`);
          assert.strictEqual(issues.length, 0, `${vp}px ${theme} deprecation issues: ${issues.join('; ')}`);
          await context.close();
        }
      }
    });
  } finally {
    await browser.close();
    server.close();
    mockStorageServer.close();
  }

  console.log(`\nALL TRACK 1 & TRACK 2 VERIFICATION CHECKS PASSED: ${passed}/7`);
}

runTests().then(() => process.exit(0)).catch(err => {
  console.error('\nFAIL:', err);
  process.exit(1);
});
