'use strict';

/**
 * Comprehensive Verification Suite:
 * - Track 1: DOKU + Public Website SLA 3x24 jam hari kerja & Dispute Flow Alignment + UTF-8 + zero shinerva leaks
 * - Track 3: Official Source Registry + scan_upcoming_events.js (H+7..H+120, >= Rp 300k, drift, SSRF, dry-run payload, 0 B uploads) + GitHub Actions YAML
 * - Track 4: Hero Deterministic Ranking + BELOW_MARKET_DEALS + Stand-Up/Olahraga Pills + Playwright 375/1280 Dark & Soft Light
 */

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.TARGET_DATABASE_URL;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { chromium } = (() => {
  try { return require('playwright-core'); } catch (_) { return require('playwright'); }
})();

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

const { PAYOUT_DISPUTE_SLA, DISPUTE_MATRIX } = require('./src/policy/DisputeRefundMatrix');
const {
  OFFICIAL_SCAN_MIN_PRICE_IDR,
  SUPPORTED_SCAN_CATEGORIES,
  OFFICIAL_SOURCES,
  isAllowedOfficialHost
} = require('./src/discovery/sources/officialSourceRegistry');
const { runUpcomingEventScan, mapScanCategory } = require('./scripts/scan_upcoming_events');
const { validateInput } = require('./scripts/import_verified_events');
const { HeroSelectionService } = require('./src/discovery/HeroSelectionService');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const discoveryRouter = require('./src/discovery/discoveryRouter');
const { state } = require('./src/database');
const hygiene = require('./src/discovery/CatalogHygienePolicy');

const ROOT = __dirname;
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
    if (err.stack) console.error(err.stack.split('\n').slice(1, 4).join('\n'));
  }
}

function getDirByteSize(dirPath) {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) total += getDirByteSize(full);
    else total += fs.statSync(full).size;
  }
  return total;
}

function hasMojibake(text) {
  return /\uFFFD|Ã[\u0080-\u00BF]|Â[\u0080-\u00BF]|à¸[\u0080-\u00BF]|à¹[\u0080-\u00BF]/.test(text);
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', c => { body += c; });
      res.on('end', () => {
        try { resolve({ status: res.statusCode, json: JSON.parse(body), text: body }); }
        catch (_) { resolve({ status: res.statusCode, json: null, text: body }); }
      });
    }).on('error', reject);
  });
}

(async () => {
  // ── TRACK 1: SLA Alignment, UTF-8, shinerva_hits === 0 ────────────────────
  await check('Track 1: DisputeRefundMatrix exports canonical PAYOUT_DISPUTE_SLA', () => {
    assert.equal(PAYOUT_DISPUTE_SLA.normal_payout_max_business_days, 3);
    assert.equal(PAYOUT_DISPUTE_SLA.option_b_post_event_window_hours, 48);
    assert.equal(PAYOUT_DISPUTE_SLA.evidence_collection_max_business_days, 5);
    assert.equal(PAYOUT_DISPUTE_SLA.investigation_min_business_days, 7);
    assert.equal(PAYOUT_DISPUTE_SLA.investigation_max_business_days, 14);
    assert.equal(PAYOUT_DISPUTE_SLA.post_rejection_payout_max_business_days, 3);
    assert.equal(PAYOUT_DISPUTE_SLA.decision_mode, 'HUMAN_MAKER_CHECKER');
    assert.equal(PAYOUT_DISPUTE_SLA.dispute_freezes_payout_beyond_normal_sla, true);
    assert.ok(DISPUTE_MATRIX.INSUFFICIENT_EVIDENCE);
  });

  await check('Track 1: DOKU dossiers and public pages align on 3x24, 5x24, 7-14 hari kerja & zero shinerva leaks', () => {
    const cvDoc = fs.readFileSync(path.join(ROOT, 'docs/compliance/DOKU_BUSINESS_REVIEW_CV_SURYA_CIPTA_MANDIRI.md'), 'utf8');
    const ptDoc = fs.readFileSync(path.join(ROOT, 'docs/compliance/DOKU_BUSINESS_REVIEW_PT_SHINERVA.md'), 'utf8');
    for (const [label, doc] of [['CV DOKU', cvDoc], ['PT DOKU', ptDoc]]) {
      assert.match(doc, /3[×x]24\s*jam\s*hari\s*kerja/i, `${label} missing 3x24 jam hari kerja`);
      assert.match(doc, /5[×x]24\s*jam\s*kerja/i, `${label} missing 5x24 jam kerja`);
      assert.match(doc, /7[–-]14\s*hari\s*kerja/i, `${label} missing 7-14 hari kerja`);
      assert.match(doc, /48\s*jam/i, `${label} missing 48 jam Opsi B window`);
      assert.match(doc, /DISPUTED/, `${label} missing DISPUTED status`);
      assert.match(doc, /Maker[–-]Checker/i, `${label} missing Maker-Checker`);
    }
    assert.match(ptDoc, /Fase 2/i, 'PT archive must preserve Fase 2 note');
    assert.match(cvDoc, /PRELAUNCH_LISTING_ONLY/i, 'CV dossier must declare PRELAUNCH_LISTING_ONLY');

    const publicFiles = [
      'public/index.html',
      'public/faq.html',
      'public/terms.html',
      'public/refund-policy.html',
      'src/trust/trustPagesLocales.js'
    ];
    let shinervaHits = 0;
    for (const rel of publicFiles) {
      const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      assert.equal(hasMojibake(content), false, `Mojibake detected in ${rel}`);
      if (/shinerva/i.test(content)) shinervaHits++;
      if (rel !== 'public/index.html') {
        assert.match(content, /3(?:×|x|&times;)24|72\s*(?:jam|business)/i, `${rel} missing 3x24 SLA`);
        assert.match(content, /5(?:×|x|&times;)24/i, `${rel} missing 5x24 evidence SLA`);
        assert.match(content, /7(?:–|-|&ndash;)14/i, `${rel} missing 7-14 business days investigation SLA`);
      }
      assert.doesNotMatch(content, /pencairan\s+instan\s+tanpa\s+syarat|instant\s+unconditional\s+payout/i, `${rel} must not promise instant payout`);
    }
    assert.equal(shinervaHits, 0, 'shinerva_hits must be 0 across all public pages');

    // All 7 i18n dictionaries valid UTF-8 & zero mojibake
    for (const code of ['id', 'en', 'ms', 'tl', 'th', 'vi', 'zh-Hans']) {
      const dictPath = path.join(ROOT, `src/i18n/dictionaries/${code}.js`);
      const raw = fs.readFileSync(dictPath, 'utf8');
      assert.equal(hasMojibake(raw), false, `Mojibake in dictionary ${code}.js`);
      assert.match(raw, /3[×x]24/, `Dictionary ${code}.js missing 3x24 SLA`);
      assert.match(raw, /5[×x]24/, `Dictionary ${code}.js missing 5x24 SLA`);
      assert.match(raw, /7[–-]14/, `Dictionary ${code}.js missing 7-14 SLA`);
    }
  });

  // ── TRACK 3: Registry, Scanner & Workflows ────────────────────────────────
  await check('Track 3: Official source registry includes Tier 1 ID & Tier 2 ID/SEA/Sports hosts', () => {
    assert.equal(OFFICIAL_SCAN_MIN_PRICE_IDR, 300000);
    assert.deepEqual(SUPPORTED_SCAN_CATEGORIES, ['CONCERT', 'FESTIVAL', 'STANDUP_COMEDY', 'SPORTS', 'MAJOR_LIVE_EVENT']);
    assert.ok(OFFICIAL_SOURCES.length >= 25);
    for (const host of [
      'loket.com', 'goersapp.com', 'tiket.com', 'tiptip.id', 'megatix.co.id',
      'kiostix.com', 'yesplis.com', 'artatix.co.id', 'pk-ent.com', 'temgmt.com',
      'livenation.asia', 'ravelentertainment.com', 'ismayalive.com', 'bosscreator.id',
      'rajawaliindonesia.com', 'imeindonesia.com', 'colorasialive.com',
      'akselerasientertainment.com', 'soundrhythm.id', 'comika.id',
      'majelislucuindonesia.com', 'pssi.org', 'iblindonesia.com', 'proliga.co.id',
      'pbsi.id', 'aegpresents.com', 'livenation.sg', 'ticketmaster.sg',
      'sistic.com.sg', 'golive-asia.com', 'axs.com'
    ]) {
      assert.equal(isAllowedOfficialHost(`https://www.${host}/event`), true, `Missing official host: ${host}`);
    }
    assert.equal(isAllowedOfficialHost('https://viagogo.com/event'), false, 'Illegal resale host must not be allowed');
    assert.equal(mapScanCategory('', 'Stand-Up Comedy Special Tour', 'https://comika.id/show'), 'STANDUP_COMEDY');
    assert.equal(mapScanCategory('', 'Indonesia Open Badminton PBSI', 'https://pbsi.id/event'), 'SPORTS');
  });

  await check('Track 3: scan_upcoming_events filters <H+7, <Rp300k, detects SOLD_OUT/venue drift, blocks SSRF, outputs importer dry-run payload, 0 B uploads', async () => {
    const now = new Date('2026-12-28T10:00:00+07:00');
    const mockLookup = async (hostname) => {
      if (hostname === 'internal.local.test') return [{ address: '127.0.0.1', family: 4 }];
      return [{ address: '93.184.216.34', family: 4 }];
    };

    const makeHtml = ({ title, date, venue, city, country = 'ID', price, availability = 'InStock', image = '', body = '' }) => `
      <!doctype html><html><head>
        <title>${title}</title>
        ${image ? `<meta property="og:image" content="${image}">` : ''}
        <script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'Event',
          name: title,
          startDate: date,
          location: { '@type': 'Place', name: venue, address: { '@type': 'PostalAddress', addressLocality: city, addressCountry: country } },
          offers: { '@type': 'Offer', price, priceCurrency: 'IDR', availability: `https://schema.org/${availability}` }
        })}</script>
      </head><body><p>${body}</p></body></html>`;

    const fixtures = new Map([
      ['https://www.loket.com/event/new-jakarta-concert-2027', makeHtml({
        title: 'New Jakarta Arena Concert 2027',
        date: '2027-02-14',
        venue: 'Indonesia Arena',
        city: 'Jakarta',
        price: 750000,
        availability: 'SoldOut',
        image: 'https://assets.loket.com/posters/new-jkt-2027.jpg',
        body: 'Official tickets SOLD OUT. Transfer via Loket X transfer app.'
      })],
      ['https://comika.id/event/standup-special-2027', makeHtml({
        title: 'Comika Stand-Up Special 2027',
        date: '2027-02-20',
        venue: 'Balai Kartini',
        city: 'Jakarta',
        price: 350000,
        body: 'Stand-up comedy show. Penukaran dapat diwakilkan dengan surat kuasa.'
      })],
      ['https://www.goersapp.com/events/too-soon-show', makeHtml({
        title: 'Too Soon Show',
        date: '2027-01-01',
        venue: 'GBK Basket Hall',
        city: 'Jakarta',
        price: 600000
      })],
      ['https://www.tiket.com/to-do/cheap-workshop', makeHtml({
        title: 'Cheap Workshop',
        date: '2027-02-10',
        venue: 'ICE BSD',
        city: 'Tangerang',
        price: 150000
      })],
      ['https://pk-ent.com/event/drift-concert-2027', makeHtml({
        title: 'Drift Concert 2027',
        date: '2027-03-01',
        venue: 'Indonesia Arena',
        city: 'Jakarta',
        price: 1200000,
        availability: 'SoldOut',
        body: 'SOLD OUT'
      })],
      ['https://www.loket.com/event/ssrf-poster-test', makeHtml({
        title: 'SSRF Poster Test Event',
        date: '2027-03-10',
        venue: 'Istora Senayan',
        city: 'Jakarta',
        price: 650000,
        image: 'http://127.0.0.1/secret.png',
        body: 'Official concert'
      })]
    ]);

    const mockFetch = async (url, init = {}) => {
      const target = String(url);
      if (init.method === 'HEAD') {
        if (target === 'https://assets.loket.com/posters/new-jkt-2027.jpg') {
          return { ok: true, status: 200, url: target, headers: new Headers({ 'content-type': 'image/jpeg' }), body: null };
        }
        return { ok: false, status: 404, url: target, headers: new Headers({ 'content-type': 'text/plain' }), body: null };
      }
      if (fixtures.has(target)) {
        const html = fixtures.get(target);
        return {
          ok: true,
          status: 200,
          url: target,
          headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
          text: async () => html,
          body: new ReadableStream({ start(c) { c.enqueue(Buffer.from(html)); c.close(); } })
        };
      }
      return { ok: false, status: 404, url: target, headers: new Headers({ 'content-type': 'text/plain' }), text: async () => '', body: null };
    };

    const liveEvents = [{
      id: 'drift-concert-2027',
      slug: 'drift-concert-2027',
      canonical_name: 'Drift Concert 2027',
      start_date: '2027-03-01',
      venue_name: 'Old Venue JIS',
      city: 'Jakarta',
      source_url: 'https://pk-ent.com/event/drift-concert-2027',
      ticket_status: 'AVAILABLE'
    }];

    const { report, markdown } = await runUpcomingEventScan({
      now,
      mode: 'weekly_radar',
      region: 'ALL',
      skipLiveCatalog: true,
      liveEvents,
      archivedEvents: [],
      fetchImpl: mockFetch,
      lookupImpl: mockLookup,
      candidateUrls: [
        'https://www.loket.com/event/new-jakarta-concert-2027',
        'https://comika.id/event/standup-special-2027',
        'https://www.goersapp.com/events/too-soon-show',
        'https://www.tiket.com/to-do/cheap-workshop',
        'https://pk-ent.com/event/drift-concert-2027',
        'https://www.loket.com/event/ssrf-poster-test',
        'http://127.0.0.1/admin',
        'https://internal.local.test/event'
      ]
    });

    assert.equal(report.writes_executed, 0);
    assert.equal(report.bytes_written_to_public_uploads, 0);
    assert.equal(getDirByteSize(path.join(ROOT, 'public/uploads')), 0, 'public/uploads must remain 0 B');
    assert.equal(report.SKIPPED_SUMMARY.skipped_too_soon_count, 1, 'Expected 1 skipped too soon (<H+7)');
    assert.equal(report.SKIPPED_SUMMARY.skipped_below_min_price_count, 1, 'Expected 1 skipped below Rp 300k');
    assert.ok(report.SKIPPED_SUMMARY.skipped_ssrf_rejected_count >= 2, 'Expected >=2 SSRF rejections');

    const newIds = report.NEW_CANDIDATES.map(c => c.canonical_name);
    assert.ok(newIds.includes('New Jakarta Arena Concert 2027'), 'Concert must be in NEW_CANDIDATES');
    assert.ok(newIds.includes('Comika Stand-Up Special 2027'), 'Rp350k Stand-Up Comedy must pass Rp300k scan gate');
    const ssrfPosterCand = report.NEW_CANDIDATES.find(c => c.canonical_name === 'SSRF Poster Test Event');
    assert.ok(ssrfPosterCand, 'Event with bad poster falls back to SVG rather than crashing');
    assert.equal(ssrfPosterCand.image_url, '/assets/storefront-fallback.svg');

    const drift = report.STATUS_OR_VENUE_DRIFT.find(d => d.matched_event_id === 'drift-concert-2027');
    assert.ok(drift, 'Drift event must be detected');
    assert.ok(drift.drift_reasons.includes('VENUE_CHANGED'));
    assert.ok(drift.drift_reasons.includes('TICKET_STATUS_SIGNAL_SOLD_OUT'));

    for (const c of report.NEW_CANDIDATES) {
      assert.equal(c.hero_approved, false);
      assert.equal(c.resale_listing_enabled, false);
    }

    // Validate dry-run importer payload shape compatibility for >=500k concert item
    const concertPayload = report.importer_dry_run_payload.filter(p => p.min_price >= 500000);
    assert.ok(concertPayload.length >= 1);
    const validated = validateInput(concertPayload, {
      now,
      trustedHosts: new Set(['www.loket.com', 'loket.com'])
    });
    assert.equal(validated.results.length, 0, `Importer validateInput rejected payload: ${JSON.stringify(validated.results)}`);
    assert.match(markdown, /NEW_CANDIDATES/);
    assert.match(markdown, /STATUS_OR_VENUE_DRIFT/);
  });

  await check('Track 3: GitHub Actions workflow schedules are clean, valid YAML, and non-overlapping', () => {
    const archiveWf = fs.readFileSync(path.join(ROOT, '.github/workflows/tikum-automation.yml'), 'utf8');
    const radarWf = fs.readFileSync(path.join(ROOT, '.github/workflows/tikum-event-radar.yml'), 'utf8');
    const biFxWf = fs.readFileSync(path.join(ROOT, '.github/workflows/tikum-bi-fx-check.yml'), 'utf8');

    assert.match(archiveWf, /cron:\s*'5 17 \* \* \*'/);
    assert.match(radarWf, /cron:\s*'0 2 \* \* 2,5'/);
    assert.match(radarWf, /cron:\s*'0 1 1 \* \*'/);
    assert.match(radarWf, /weekly_radar/);
    assert.match(radarWf, /monthly_audit/);
    assert.match(radarWf, /scripts\/scan_upcoming_events\.js/);
    assert.match(radarWf, /catalog-radar/);
    assert.doesNotMatch(radarWf, /archive-past-events/, 'Radar workflow must never call archive endpoint');
    assert.match(biFxWf, /cron:\s*'0 4 \* \* 1,4'/);
    assert.doesNotMatch(biFxWf, /archive-past-events/, 'BI FX workflow must never call archive endpoint');
    for (const [label, text] of [['radar', radarWf], ['biFx', biFxWf]]) {
      assert.equal(text.includes('\t'), false, `${label} workflow must not contain tabs`);
      assert.match(text, /^name:\s+/m, `${label} missing name:`);
      assert.match(text, /^jobs:\s*$/m, `${label} missing jobs:`);
    }
  });

  // ── TRACK 4: Hero Ranking, BELOW_MARKET_DEALS, Categories & Playwright ────
  await check('Track 4: HeroSelectionService.rankSpotlightEvents enforces deterministic ranking, max 6, H+7, and excludes ID-lock', () => {
    const now = new Date('2026-12-28T10:00:00+07:00');
    const base = {
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      public_visibility: true,
      min_price: 750000,
      official_event_url: 'https://www.loket.com/event/fixture',
      category: 'CONCERT',
      country: 'ID'
    };
    const pool = [
      { ...base, id: 'too-soon', slug: 'too-soon', start_date: '2027-01-01', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'OFFICIAL_APP_TRANSFER' } },
      { ...base, id: 'id-lock', slug: 'id-lock', start_date: '2027-02-01', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'NON_TRANSFERABLE_ID_LOCK' } },
      { ...base, id: 'regional-high', slug: 'regional-high', start_date: '2027-01-20', country: 'SG', metadata: { ticket_status: 'PARTIAL_SOLD_OUT_HIGH_DEMAND', pic_coverage_status: 'PARTNER_PENDING_SEA', transfer_policy: 'OFFICIAL_APP_TRANSFER' } },
      { ...base, id: 'regional-sold-late', slug: 'regional-sold-late', start_date: '2027-03-01', country: 'SG', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'PARTNER_PENDING_SEA', transfer_policy: 'OFFICIAL_APP_TRANSFER' } },
      { ...base, id: 'jkt-high', slug: 'jkt-high', start_date: '2027-02-15', metadata: { ticket_status: 'PARTIAL_SOLD_OUT_HIGH_DEMAND', pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'ALLOWED_WITH_POA' } },
      { ...base, id: 'jkt-sold-late', slug: 'jkt-sold-late', start_date: '2027-02-20', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'ALLOWED_WITH_POA' } },
      { ...base, id: 'jkt-sold-soon', slug: 'jkt-sold-soon', start_date: '2027-01-25', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'ALLOWED_WITH_POA' } },
      { ...base, id: 'regional-sold-soon', slug: 'regional-sold-soon', start_date: '2027-01-28', country: 'MY', metadata: { ticket_status: 'SOLD_OUT', pic_coverage_status: 'PARTNER_PENDING_SEA', transfer_policy: 'OFFICIAL_APP_TRANSFER' } },
      { ...base, id: 'extra-7th', slug: 'extra-7th', start_date: '2027-04-01', country: 'TH', metadata: { ticket_status: 'PARTIAL_SOLD_OUT_HIGH_DEMAND', pic_coverage_status: 'PARTNER_PENDING_SEA', transfer_policy: 'OFFICIAL_APP_TRANSFER' } }
    ];

    const ranked = HeroSelectionService.rankSpotlightEvents(pool, now, { limit: 6 });
    assert.equal(ranked.length, 6, 'Cap at max 6 heroes');
    assert.deepEqual(
      ranked.map(e => e.id),
      ['jkt-sold-soon', 'jkt-sold-late', 'jkt-high', 'regional-sold-soon', 'regional-sold-late', 'regional-high']
    );
  });

  await check('Track 4: /api/events/home-feed populates below_market_deals from real listings only and filters cleanly in Playwright (375/1280, Dark & Light)', async () => {
    const origEntries = Array.from(canonicalRegistry.events.entries());
    const origHydrated = canonicalRegistry._hydratedFromRepo;
    const origListings = [...(state.listings || [])];
    const now = new Date();
    const todayWib = hygiene.getTodayWibIso(now);
    const futureDate = (days) => new Date(Date.parse(`${todayWib}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);

    canonicalRegistry._hydratedFromRepo = true;
    canonicalRegistry.events.clear();
    if (!state.listings) state.listings = [];
    state.listings.length = 0;

    const mkEv = (id, title, cat, startDate, extra = {}) => ({
      id,
      event_id: id,
      slug: id,
      canonical_name: title,
      title,
      category: cat,
      event_type: cat,
      start_date: startDate,
      date: startDate,
      venue_name: 'Indonesia Arena',
      venue: 'Indonesia Arena',
      city: 'Jakarta',
      country: 'Indonesia',
      min_price: 800000,
      max_price: 2000000,
      is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      official_event_url: `https://www.loket.com/event/${id}`,
      status: 'UPCOMING',
      lifecycle_status: 'UPCOMING',
      archive_status: 'ACTIVE',
      public_visibility: true,
      homepage_visibility: true,
      metadata: {
        ticket_status: 'AVAILABLE',
        ticket_status_verified: true,
        pic_coverage_status: 'ACTIVE_JAKARTA',
        transfer_policy: 'ALLOWED_WITH_POA',
        resale_listing_enabled: false,
        ...(extra.metadata || {})
      },
      ...extra
    });

    canonicalRegistry.events.set('ev-concert-sold', mkEv('ev-concert-sold', 'Mega Concert Sold Out', 'CONCERT', futureDate(25), {
      metadata: { ticket_status: 'SOLD_OUT', ticket_status_verified: true, pic_coverage_status: 'ACTIVE_JAKARTA', transfer_policy: 'ALLOWED_WITH_POA', resale_listing_enabled: true }
    }));
    canonicalRegistry.events.set('ev-standup-1', mkEv('ev-standup-1', 'Jakarta Stand-Up Night', 'COMEDY', futureDate(30)));
    canonicalRegistry.events.set('ev-sports-1', mkEv('ev-sports-1', 'Indonesia Badminton Finals', 'SPORTS', futureDate(35)));

    const app = express();
    app.use(express.static(path.join(ROOT, 'public')));
    app.use(discoveryRouter);
    app.get('/api/v1/payments/active-config', (req, res) => res.json({ marketplace_mode: 'PRELAUNCH_LISTING_ONLY', is_payment_gateway_frozen: true }));

    const server = await new Promise(resolve => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
      // 1. Pre-launch: 0 active listings -> below_market_deals === []
      const feedEmpty = await httpGetJson(`${baseUrl}/api/events/home-feed`);
      assert.equal(feedEmpty.status, 200);
      assert.deepEqual(feedEmpty.json.sections.below_market_deals, []);
      assert.equal(feedEmpty.json.sections.spotlight_high_demand[0].id, 'ev-concert-sold');

      // 2. Playwright checks with empty deals (hidden cleanly) on 375px & 1280px, Dark & Light
      browser = await chromium.launch(chromeLaunchOptions());
      for (const [w, h, theme] of [[375, 812, 'dark'], [375, 812, 'light'], [1280, 800, 'dark'], [1280, 800, 'light']]) {
        const ctx = await browser.newContext({ viewport: { width: w, height: h } });
        const page = await ctx.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        await page.addInitScript(t => { localStorage.setItem('tikum_store_theme', t); }, theme);
        await page.goto(baseUrl, { waitUntil: 'networkidle' });
        await page.waitForSelector('#spotlightGrid .store-card');
        const checkState = await page.evaluate(() => ({
          overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
          dealsHidden: document.getElementById('deals').hidden,
          pillCount: document.querySelectorAll('[data-cat-pill]').length,
          spotlightText: document.getElementById('spotlightGrid').textContent
        }));
        assert.equal(checkState.overflowX, false, `Overflow at ${w}px (${theme})`);
        assert.equal(checkState.dealsHidden, true, `Deals must auto-hide when empty at ${w}px (${theme})`);
        assert.equal(checkState.pillCount, 5, 'Expected 5 category pills');
        assert.match(checkState.spotlightText, /Sold Out/i);
        assert.match(checkState.spotlightText, /PIC Venue/i);

        // Click Stand-Up Comedy & Olahraga pills
        await page.click('[data-cat-pill="comedy"]');
        const comedyText = await page.textContent('#catalogGrid');
        assert.match(comedyText, /Stand-Up Night/i);
        assert.equal(await page.inputValue('#categoryFilter'), 'comedy');

        await page.click('[data-cat-pill="sports"]');
        const sportsText = await page.textContent('#catalogGrid');
        assert.match(sportsText, /Badminton Finals/i);
        assert.equal(await page.inputValue('#categoryFilter'), 'sports');

        assert.equal(errors.length, 0, `Console/page errors at ${w}px (${theme}): ${errors.join(' | ')}`);
        await ctx.close();
      }

      // 3. Inject 1 verified listing below official face value -> deals appear cleanly
      state.listings.push({
        id: 'lst-deal-1',
        event_id: 'ev-concert-sold',
        status: 'ACTIVE',
        price: 600000,
        face_value: 800000,
        fulfillment_type: 'TIKUM_VENUE_PIC'
      });
      const feedWithDeal = await httpGetJson(`${baseUrl}/api/events/home-feed`);
      assert.equal(feedWithDeal.json.sections.below_market_deals.length, 1);
      assert.equal(feedWithDeal.json.sections.below_market_deals[0].discount_pct, 25);

      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('#dealsGrid .store-deal-card');
      const dealsVisible = await page.evaluate(() => !document.getElementById('deals').hidden);
      assert.equal(dealsVisible, true, 'Deals section must display when real discount listing exists');
      await ctx.close();
    } finally {
      if (browser) await browser.close();
      await new Promise(resolve => server.close(resolve));
      canonicalRegistry._hydratedFromRepo = origHydrated;
      canonicalRegistry.events.clear();
      for (const [k, v] of origEntries) canonicalRegistry.events.set(k, v);
      state.listings.length = 0;
      state.listings.push(...origListings);
    }
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
