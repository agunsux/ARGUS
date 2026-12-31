#!/usr/bin/env node
'use strict';

/**
 * Mandatory Verification Suite:
 * - Track 1: 4-tier Event Transfer Classification & dual listing endpoint HTTP guards
 * - Track 2: Hybrid Fee V3 (backend === frontend parity, V2 backward compat, unit economics)
 * - Track 3: Copy & compliance guard (0 Shinerva, 0 banned claims, UU PDP, zero seller KTP sharing)
 * - Zero-bloat guard (0 bytes in public/uploads)
 */

process.env.NODE_ENV = 'test';
process.env.TIKUM_FORCE_INMEMORY = 'true';
process.env.ARGUS_REAL_SOURCE_SEED = 'false';
process.env.ACTIVE_FEE_POLICY_VERSION = 'V3_HYBRID';
delete process.env.DATABASE_URL;
delete process.env.TARGET_DATABASE_URL;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const vm = require('node:vm');
const { execSync } = require('node:child_process');

const app = require('./src/server');
const { state, resetDatabase } = require('./src/database');
const { SessionStore } = require('./src/services/sessionStore');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const {
  TRANSFER_TIERS,
  classifyEventTransferTier
} = require('./src/discovery/EventTransferTierPolicy');
const {
  FEE_POLICY_V2,
  FEE_POLICY_V3,
  calculateDualTierFees,
  calculateHybridFeeV3
} = require('./src/pricing/DualTierFeePolicy');

function loadFrontendPricing() {
  const code = fs.readFileSync(path.join(__dirname, 'public', 'js', 'pricing.js'), 'utf8');
  const sandbox = { window: {}, console };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(code, sandbox, { filename: 'public/js/pricing.js' });
  return sandbox.window.TikumPricing;
}

async function runTests() {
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

  resetDatabase();
  const futureDate = new Date(Date.now() + 25 * 86400000).toISOString().slice(0, 10);

  // Seed verified seller
  const seller = {
    id: 'seller-v3-tier-test',
    name: 'Seller Trust Moat',
    email: 'seller-v3@tikum.local',
    phone: '081234567891',
    role: 'seller',
    status: 'ACTIVE',
    email_verified: true,
    kyc_status: 'VERIFIED',
    seller_onboarding_status: 'VERIFIED',
    metadata: {
      email_verified: true,
      full_name: 'Seller Trust Moat',
      whatsapp: '081234567891',
      city: 'Jakarta',
      address: 'Jakarta Selatan',
      payout_bank_name: 'BCA',
      payout_account_number: '****1234',
      identity_doc_ref: 'nik-hash-v3'
    }
  };
  state.users.push(seller);
  state.seller_profiles = state.seller_profiles || [];
  state.seller_profiles.push({
    user_id: seller.id,
    full_name: seller.name,
    phone: seller.phone,
    payout_bank: 'BCA',
    payout_account_masked: '****1234',
    nik_hash: 'nik-hash-v3',
    kyc_status: 'VERIFIED',
    active_listing_limit: 20
  });
  const session = await SessionStore.createSession({
    userId: seller.id,
    role: 'seller',
    userAgent: 'V3TierTest/1.0'
  });
  const sessionToken = session.session_token || session.token;

  const seedSpecs = [
    {
      id: 'ev-v3-green',
      slug: 'ev-v3-green-2027',
      canonical_name: 'Standup Hijau Jakarta 2027',
      city: 'Jakarta',
      venue_name: 'Balai Sarbini',
      transfer_policy: 'OFFICIAL_APP_TRANSFER',
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: true
    },
    {
      id: 'ev-v3-green-below',
      slug: 'ev-v3-green-below-2027',
      canonical_name: 'Konser Below Face Hijau 2027',
      city: 'Bandung',
      venue_name: 'Sabuga Bandung',
      transfer_policy: 'BELOW_FACE_VALUE_ONLY',
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: true
    },
    {
      id: 'ev-v3-yellow-jkt',
      slug: 'ev-v3-yellow-jkt-2027',
      canonical_name: 'Festival Kuning Loket Jakarta 2027',
      city: 'Jakarta',
      venue_name: 'Istora Senayan',
      transfer_policy: 'ALLOWED_WITH_POA',
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: true
    },
    {
      id: 'ev-v3-yellow-bali',
      slug: 'ev-v3-yellow-bali-2027',
      canonical_name: 'Festival Kuning Loket Bali 2027',
      city: 'Bali',
      venue_name: 'GWK Cultural Park',
      transfer_policy: 'ALLOWED_WITH_POA',
      pic_coverage_status: 'NOT_SUPPORTED',
      resale_listing_enabled: true
    },
    {
      id: 'ev-v3-red',
      slug: 'ev-v3-red-2027',
      canonical_name: 'Konser Merah ID Lock 2027',
      city: 'Jakarta',
      venue_name: 'GBK Stadium',
      transfer_policy: 'NON_TRANSFERABLE_ID_LOCK',
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: false
    },
    {
      id: 'ev-v3-unknown',
      slug: 'ev-v3-unknown-2027',
      canonical_name: 'Konser Tinjauan Aturan 2027',
      city: 'Jakarta',
      venue_name: 'ICE BSD Hall 5',
      transfer_policy: null,
      pic_coverage_status: 'ACTIVE_JAKARTA',
      resale_listing_enabled: true
    }
  ];

  for (const spec of seedSpecs) {
    const ev = canonicalRegistry.createEvent({
      id: spec.id,
      event_id: spec.id,
      slug: spec.slug,
      canonical_name: spec.canonical_name,
      start_date: futureDate,
      venue_name: spec.venue_name,
      city: spec.city,
      country: 'Indonesia',
      category: 'CONCERT',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      public_visibility: true,
      homepage_visibility: true,
      official_event_url: 'https://promoter.example/' + spec.slug,
      source_url: 'https://promoter.example/' + spec.slug,
      evidence_hash: 'hash-' + spec.id,
      verified_at: new Date().toISOString(),
      min_price: 1000000,
      currency: 'IDR',
      metadata: {
        transfer_policy: spec.transfer_policy,
        pic_coverage_status: spec.pic_coverage_status,
        resale_listing_enabled: spec.resale_listing_enabled
      }
    });
    ev.is_verified = true;
    ev.verification_status = 'PRIMARY_SOURCE_VERIFIED';
    ev.public_visibility = true;
    ev.homepage_visibility = true;
    ev.transfer_policy = spec.transfer_policy;
    ev.pic_coverage_status = spec.pic_coverage_status;
    ev.resale_listing_enabled = spec.resale_listing_enabled;
    ev.currency = 'IDR';
  }
  canonicalRegistry.syncToState(state.events);
  canonicalRegistry._hydratedFromRepo = true;

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  async function postListing(endpoint, body) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `session_token=${sessionToken}`
      },
      body: JSON.stringify(body)
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  }

  try {
    // ── 1. Policy Classification ──
    await check('Track 1 Policy: Deterministic 4-class mapping + PIC coverage check', () => {
      const green = classifyEventTransferTier({ transfer_policy: 'OFFICIAL_APP_TRANSFER', city: 'Jakarta' });
      assert.strictEqual(green.transfer_tier, TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER);
      assert.strictEqual(green.requires_redemption_pic, false);
      assert.ok(green.allowed_fulfillment_modes.includes('SELF_TRANSFER'));

      const greenBelow = classifyEventTransferTier({ transfer_policy: 'BELOW_FACE_VALUE_ONLY', city: 'Surabaya' });
      assert.strictEqual(greenBelow.transfer_tier, TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER);
      assert.deepStrictEqual(greenBelow.allowed_fulfillment_modes, ['SELF_TRANSFER']);

      const yellowJkt = classifyEventTransferTier({ transfer_policy: 'ALLOWED_WITH_POA', city: 'Jakarta' });
      assert.strictEqual(yellowJkt.transfer_tier, TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED);
      assert.strictEqual(yellowJkt.requires_redemption_pic, true);
      assert.deepStrictEqual(yellowJkt.allowed_fulfillment_modes, ['REDEMPTION_PIC_ASSIST']);
      assert.strictEqual(yellowJkt.pic_coverage_blocker, null);

      const yellowBali = classifyEventTransferTier({ transfer_policy: 'ALLOWED_WITH_POA', city: 'Bali' });
      assert.strictEqual(yellowBali.transfer_tier, TRANSFER_TIERS.YELLOW_REDEMPTION_PIC_REQUIRED);
      assert.strictEqual(yellowBali.pic_coverage_blocker, 'PIC_COVERAGE_REQUIRED');
      assert.deepStrictEqual(yellowBali.allowed_fulfillment_modes, []);

      const red = classifyEventTransferTier({ transfer_policy: 'NON_TRANSFERABLE_ID_LOCK', city: 'Jakarta' });
      assert.strictEqual(red.transfer_tier, TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED);
      assert.deepStrictEqual(red.allowed_fulfillment_modes, []);

      const unknown = classifyEventTransferTier({ transfer_policy: null, city: 'Jakarta' });
      assert.strictEqual(unknown.transfer_tier, TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD);
      assert.deepStrictEqual(unknown.allowed_fulfillment_modes, []);
    });

    // ── 2. API Projection ──
    await check('Track 1 API: /api/events and /api/mvp/events project transfer_tier fields', async () => {
      const mvpRes = await fetch(`${baseUrl}/api/mvp/events`).then(r => r.json());
      const byId = new Map((mvpRes.events || []).map(e => [e.id, e]));
      assert.strictEqual(byId.get('ev-v3-green').transfer_tier, TRANSFER_TIERS.GREEN_OFFICIAL_TRANSFER);
      assert.strictEqual(byId.get('ev-v3-yellow-jkt').requires_redemption_pic, true);
      assert.strictEqual(byId.get('ev-v3-red').transfer_tier, TRANSFER_TIERS.RED_NON_TRANSFERABLE_BLOCKED);
      assert.strictEqual(byId.get('ev-v3-unknown').transfer_tier, TRANSFER_TIERS.UNKNOWN_REVIEW_HOLD);
    });

    // ── 3. Dual Listing Endpoint HTTP Guards ──
    await check('Track 1 Guards: BOTH /api/mvp/listings and /api/mvp/seller/listing enforce 4-tier rules', async () => {
      const endpoints = ['/api/mvp/listings', '/api/mvp/seller/listing'];
      let counter = 0;

      for (const ep of endpoints) {
        // Red -> 422
        const red = await postListing(ep, {
          eventId: 'ev-v3-red', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
          quantity: 1, fulfillmentType: 'TIKUM_VENUE_PIC', bookingCode: `RED-${++counter}-ABC`
        });
        assert.strictEqual(red.status, 422, `${ep} Red expected 422, got ${red.status}`);
        assert.strictEqual(red.json.code, 'EVENT_NON_TRANSFERABLE_BLOCKED');

        // Unknown -> 422
        const unk = await postListing(ep, {
          eventId: 'ev-v3-unknown', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
          quantity: 1, fulfillmentType: 'SELLER_MANAGED', bookingCode: `UNK-${++counter}-ABC`
        });
        assert.strictEqual(unk.status, 422, `${ep} Unknown expected 422, got ${unk.status}`);
        assert.strictEqual(unk.json.code, 'EVENT_TRANSFER_POLICY_UNKNOWN');

        // Yellow-Loket + SELF_TRANSFER -> 422
        const yellowSelf = await postListing(ep, {
          eventId: 'ev-v3-yellow-jkt', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
          quantity: 1, fulfillmentType: 'SELF_TRANSFER', bookingCode: `YSELF-${++counter}-ABC`
        });
        assert.strictEqual(yellowSelf.status, 422, `${ep} Yellow+SELF expected 422, got ${yellowSelf.status}`);
        assert.strictEqual(yellowSelf.json.code, 'REDEMPTION_PIC_REQUIRED');

        // Yellow-Loket out of PIC area -> 422
        const yellowBali = await postListing(ep, {
          eventId: 'ev-v3-yellow-bali', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
          quantity: 1, fulfillmentType: 'REDEMPTION_PIC_ASSIST', bookingCode: `YBALI-${++counter}-ABC`
        });
        assert.strictEqual(yellowBali.status, 422, `${ep} Yellow Bali expected 422, got ${yellowBali.status}`);
        assert.strictEqual(yellowBali.json.code, 'PIC_COVERAGE_REQUIRED');

        // Yellow-Loket Jakarta + REDEMPTION_PIC_ASSIST -> 201 with V3_HYBRID fee
        const yellowOk = await postListing(ep, {
          eventId: 'ev-v3-yellow-jkt', seatInfo: 'VIP', faceValue: 3500000, price: 3500000,
          quantity: 1, fulfillmentType: 'REDEMPTION_PIC_ASSIST', bookingCode: `YOK-${++counter}-ABC`
        });
        assert.strictEqual(yellowOk.status, 201, `${ep} Yellow Jakarta expected 201, got ${yellowOk.status} (${JSON.stringify(yellowOk.json)})`);
        assert.strictEqual(yellowOk.json.listing.pricing.fee_policy_version, 'V3_HYBRID');
        assert.strictEqual(yellowOk.json.listing.pricing.seller_fee, 155000); // 3% (105k) + 50k PIC

        // Green + SELF_TRANSFER -> 201 with V3_HYBRID fee
        const greenOk = await postListing(ep, {
          eventId: 'ev-v3-green', seatInfo: 'Festival', faceValue: 1500000, price: 1500000,
          quantity: 1, fulfillmentType: 'SELF_TRANSFER', bookingCode: `GOK-${++counter}-ABC`
        });
        assert.strictEqual(greenOk.status, 201, `${ep} Green expected 201, got ${greenOk.status} (${JSON.stringify(greenOk.json)})`);
        assert.strictEqual(greenOk.json.listing.pricing.fee_policy_version, 'V3_HYBRID');
        assert.strictEqual(greenOk.json.listing.pricing.seller_fee, 52500); // 3.5% of 1.5M
      }
    });

    // ── 4. Hybrid Fee V3 Parity + Unit Economics + V2 Backward Compatibility ──
    await check('Track 2 Pricing: V3_HYBRID backend === frontend parity (300k, 1.5M, 3.5M, 8M) + V2 compat', () => {
      const fe = loadFrontendPricing();
      const matrix = [
        // [price, mode, expectedSideFee, expectedTotalFee, expectedPlatform, expectedPic]
        [300000, 'SELLER_MANAGED', 20000, 40000, 40000, 0],
        [300000, 'TIKUM_VENUE_PIC', 70000, 140000, 40000, 100000],
        [1500000, 'SELLER_MANAGED', 52500, 105000, 105000, 0],
        [1500000, 'TIKUM_VENUE_PIC', 95000, 190000, 90000, 100000],
        [3500000, 'SELLER_MANAGED', 122500, 245000, 245000, 0],
        [3500000, 'TIKUM_VENUE_PIC', 155000, 310000, 210000, 100000],
        [8000000, 'SELLER_MANAGED', 150000, 300000, 300000, 0],
        [8000000, 'TIKUM_VENUE_PIC', 200000, 400000, 300000, 100000]
      ];

      for (const [price, mode, expSide, expTotal, expPlat, expPic] of matrix) {
        const be = calculateHybridFeeV3({ ticketPrice: price, quantity: 1, fulfillmentType: mode });
        const fr = fe.calculateHybridFeeV3({ ticketPrice: price, quantity: 1, fulfillmentType: mode });
        assert.strictEqual(be.buyer_fee, expSide);
        assert.strictEqual(be.seller_fee, expSide);
        assert.strictEqual(be.total_fee, expTotal);
        assert.strictEqual(be.platform_fee_total, expPlat);
        assert.strictEqual(be.pic_fee_total, expPic);
        assert.strictEqual(be.buyer_total_amount, be.seller_net_payout + be.platform_revenue);
        assert.strictEqual(fr.buyer_fee, be.buyer_fee, `FE/BE mismatch buyer_fee @ ${price} ${mode}`);
        assert.strictEqual(fr.seller_fee, be.seller_fee, `FE/BE mismatch seller_fee @ ${price} ${mode}`);
        assert.strictEqual(fr.seller_net_payout, be.seller_net_payout, `FE/BE mismatch net @ ${price} ${mode}`);
        assert.strictEqual(fr.buyer_total_amount, be.buyer_total_amount, `FE/BE mismatch total @ ${price} ${mode}`);
      }

      // Backward compat with V2_DUAL_TIER
      const v2 = calculateDualTierFees({ ticketPrice: 3500000, quantity: 1, fulfillmentType: 'TIKUM_VENUE_PIC' });
      const v3 = calculateHybridFeeV3({ ticketPrice: 3500000, quantity: 1, fulfillmentType: 'TIKUM_VENUE_PIC' });
      assert.strictEqual(v2.platform_revenue, 630000); // 9% + 9% = 18%
      assert.strictEqual(v3.platform_revenue, 310000); // 3% + 3% + 100k = 8.9%
      assert.strictEqual(FEE_POLICY_V2.version, 'V2_DUAL_TIER');
      assert.strictEqual(FEE_POLICY_V3.version, 'V3_HYBRID');
    });

    await check('Track 2 Unit Economics: Positive contribution margin & PIC break-even <= 5 tickets/event', () => {
      const picCostPerEventHigh = 500000;
      const ticketsAt1_5M = calculateHybridFeeV3({ ticketPrice: 1500000, quantity: 1, fulfillmentType: 'TIKUM_VENUE_PIC' });
      const pgCost1_5M = 15000;
      const marginBeforePicFixed = ticketsAt1_5M.total_fee - pgCost1_5M;
      const breakEvenTickets = Math.ceil(picCostPerEventHigh / marginBeforePicFixed);
      assert.ok(marginBeforePicFixed > 100000, 'Expected positive unit contribution');
      assert.ok(breakEvenTickets <= 5, `Expected PIC break-even <= 5 tickets, got ${breakEvenTickets}`);

      // Loss sensitivity check (1 full refund vs net margin after Rp 100k PIC variable cost)
      const netPerPicTicket1_5M = ticketsAt1_5M.total_fee - pgCost1_5M - 100000;
      assert.strictEqual(netPerPicTicket1_5M, 75000);
      assert.strictEqual(1500000 / netPerPicTicket1_5M, 20);
    });

    await check('Track 2 Config Endpoint: GET /api/config/fee-policy exposes V3_HYBRID & V2_DUAL_TIER', async () => {
      const cfg = await fetch(`${baseUrl}/api/config/fee-policy`).then(r => r.json());
      assert.strictEqual(cfg.active_policy_version, 'V3_HYBRID');
      assert.strictEqual(cfg.v3_hybrid.version, 'V3_HYBRID');
      assert.strictEqual(cfg.v2_dual_tier.version, 'V2_DUAL_TIER');
    });

    // ── 4b. Zero Markup Cap (`max_markup_pct: 0`) & BELOW_FACE_VALUE_ONLY Strict Check ──
    await check('Track 1 Price Cap: max_markup_pct=0 allows == face_value and rejects face_value+1; default=30%; BELOW_FACE_VALUE_ONLY rejects == face_value', async () => {
      const { validateListingPrice } = require('./src/config/pricingConfig');

      // Direct pricingConfig checks
      const evZero = { id: 'ev-zero-cap', metadata: { max_markup_pct: 0 } };
      const zEq = validateListingPrice({ price: 1500000, faceValue: 1500000, event: evZero });
      assert.strictEqual(zEq.valid, true);
      assert.strictEqual(zEq.effectiveMarkupPct, 0);
      assert.strictEqual(zEq.maxAllowedPrice, 1500000);

      const zOver = validateListingPrice({ price: 1500001, faceValue: 1500000, event: evZero });
      assert.strictEqual(zOver.valid, false);
      assert.strictEqual(zOver.code, 'PRICE_EXCEEDS_MARKUP_CAP');
      assert.strictEqual(zOver.effectiveMarkupPct, 0);
      assert.strictEqual(zOver.maxAllowedPrice, 1500000);

      // Default global MAX_MARKUP_PCT (30%) when no override
      const evDefault = { id: 'ev-default-cap', metadata: {} };
      const dOk = validateListingPrice({ price: 1950000, faceValue: 1500000, event: evDefault });
      assert.strictEqual(dOk.valid, true);
      assert.strictEqual(dOk.effectiveMarkupPct, 30);
      const dOver = validateListingPrice({ price: 1950001, faceValue: 1500000, event: evDefault });
      assert.strictEqual(dOver.valid, false);
      assert.strictEqual(dOver.code, 'PRICE_EXCEEDS_MARKUP_CAP');

      // HTTP endpoint check for Yellow event with metadata.max_markup_pct = 0
      const zeroEv = canonicalRegistry.createEvent({
        id: 'ev-v3-yellow-zero-cap',
        event_id: 'ev-v3-yellow-zero-cap',
        slug: 'ev-v3-yellow-zero-cap-2027',
        canonical_name: 'Konser Kuning Zero Markup 2027',
        start_date: futureDate,
        venue_name: 'GBK Basket Hall',
        city: 'Jakarta',
        country: 'Indonesia',
        category: 'CONCERT',
        status: 'UPCOMING',
        lifecycle_status: 'UPCOMING',
        archive_status: 'ACTIVE',
        is_verified: true,
        verification_status: 'PRIMARY_SOURCE_VERIFIED',
        public_visibility: true,
        homepage_visibility: true,
        official_event_url: 'https://promoter.example/ev-v3-yellow-zero-cap-2027',
        source_url: 'https://promoter.example/ev-v3-yellow-zero-cap-2027',
        evidence_hash: 'hash-ev-v3-yellow-zero-cap',
        verified_at: new Date().toISOString(),
        min_price: 1500000,
        currency: 'IDR',
        metadata: {
          transfer_policy: 'REDEMPTION_PIC_REQUIRED',
          pic_coverage_status: 'ACTIVE_JAKARTA',
          resale_listing_enabled: true,
          max_markup_pct: 0
        }
      });
      zeroEv.is_verified = true;
      zeroEv.verification_status = 'PRIMARY_SOURCE_VERIFIED';
      zeroEv.public_visibility = true;
      zeroEv.homepage_visibility = true;
      zeroEv.transfer_policy = 'REDEMPTION_PIC_REQUIRED';
      zeroEv.pic_coverage_status = 'ACTIVE_JAKARTA';
      zeroEv.resale_listing_enabled = true;
      zeroEv.currency = 'IDR';
      zeroEv.metadata = {
        transfer_policy: 'REDEMPTION_PIC_REQUIRED',
        pic_coverage_status: 'ACTIVE_JAKARTA',
        resale_listing_enabled: true,
        max_markup_pct: 0
      };
      canonicalRegistry.syncToState(state.events);

      const zeroOverHttp = await postListing('/api/mvp/listings', {
        eventId: 'ev-v3-yellow-zero-cap', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500001,
        quantity: 1, fulfillmentType: 'REDEMPTION_PIC_ASSIST', bookingCode: 'ZOVER-1-ABC'
      });
      assert.strictEqual(zeroOverHttp.status, 400);
      assert.strictEqual(zeroOverHttp.json.code, 'PRICE_EXCEEDS_MARKUP_CAP');

      const zeroEqHttp = await postListing('/api/mvp/listings', {
        eventId: 'ev-v3-yellow-zero-cap', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
        quantity: 1, fulfillmentType: 'REDEMPTION_PIC_ASSIST', bookingCode: 'ZEQ-1-ABC'
      });
      assert.strictEqual(zeroEqHttp.status, 201, `Expected 201 for price===faceValue with max_markup_pct=0, got ${zeroEqHttp.status} (${JSON.stringify(zeroEqHttp.json)})`);

      // BELOW_FACE_VALUE_ONLY must still reject price === face_value
      const belowEqHttp = await postListing('/api/mvp/listings', {
        eventId: 'ev-v3-green-below', seatInfo: 'CAT 1', faceValue: 1500000, price: 1500000,
        quantity: 1, fulfillmentType: 'SELF_TRANSFER', bookingCode: 'BFEQ-1-ABC'
      });
      assert.strictEqual(belowEqHttp.status, 400, `Expected 400 for BELOW_FACE_VALUE_ONLY with price===faceValue, got ${belowEqHttp.status}`);
      assert.strictEqual(belowEqHttp.json.code, 'EVENT_RESALE_DISABLED');
    });

    // ── 5. Copy, Compliance & UU PDP Guard ──
    await check('Track 1/2/3 Copy Guard: 0 Shinerva, 0 banned claims, 0 seller KTP sharing on public routes & docs/ops/', async () => {
      const routesToScan = [
        '/events/ev-v3-yellow-jkt-2027',
        '/deal/create',
        '/cara-kerja',
        '/how-it-works',
        '/escrow',
        '/faq',
        '/surat-kuasa',
        '/fees',
        '/terms'
      ];
      for (const route of routesToScan) {
        const html = await fetch(`${baseUrl}${route}`).then(r => r.text());
        assert.ok(!/shinerva/i.test(html), `${route} must not contain 'Shinerva'`);
        assert.ok(!/100%\s*aman/i.test(html), `${route} must not claim '100% aman'`);
        assert.ok(!/dijamin\s*masuk/i.test(html), `${route} must not claim 'dijamin masuk'`);
        assert.ok(!/rekening\s*escrow\s*bank/i.test(html), `${route} must not claim 'rekening escrow bank'`);
        assert.ok(!/fotokopi\s+ktp\s+(penjual|pemberi kuasa)/i.test(html), `${route} must not instruct sharing seller KTP photocopy`);
      }

      const opsFiles = [
        'docs/ops/EVENT_CLASSIFICATION_MATRIX_2027Q1.md',
        'docs/ops/SOP_REDEMPTION_WINDOW_LOCK_PIC.md',
        'docs/ops/PERJANJIAN_PIC_ANTI_KONFLIK_KEPENTINGAN.md',
        'docs/ops/FOUNDER_KPI_AND_SECURE_MY_DEAL_SPEC.md'
      ];
      for (const f of opsFiles) {
        const content = fs.readFileSync(path.join(__dirname, f), 'utf8');
        assert.ok(content.length > 500, `${f} must be substantive`);
        assert.ok(/CV\s+Surya\s+Cipta\s+Mandiri/i.test(content), `${f} must name CV Surya Cipta Mandiri`);
        assert.ok(!/shinerva/i.test(content), `${f} must not contain 'Shinerva'`);
      }
    });

    // ── 6. Zero-Bloat & Guardrail Check ──
    await check('Guardrail Check: 0 bytes in public/uploads, protected files untouched', () => {
      const uploadsDir = path.join(__dirname, 'public', 'uploads');
      if (fs.existsSync(uploadsDir)) {
        const entries = fs.readdirSync(uploadsDir);
        assert.strictEqual(entries.length, 0, 'public/uploads must remain empty');
      }
      const changed = execSync('git diff --name-only', { encoding: 'utf8' });
      for (const protectedFile of [
        'package.json',
        'src/observability/readiness.js',
        'scripts/check_homepage_surface.js',
        '.github/workflows/tikum-automation.yml'
      ]) {
        assert.ok(!changed.split(/\r?\n/).includes(protectedFile), `${protectedFile} must not be modified`);
      }
    });
  } finally {
    server.close();
  }

  console.log(`\nTRANSFER TIERS & HYBRID FEE V3 SUITE: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

runTests().catch(err => {
  console.error('FATAL:', err);
  process.exit(1);
});
