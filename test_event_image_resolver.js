'use strict';

/**
 * Unit, Integration & Browser UI Test Suite for Multi-Source Event Image Resolver & Card Framing
 */

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.TARGET_DATABASE_URL;

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const zlib = require('node:zlib');
const express = require('express');
const { chromium } = (() => {
  try { return require('playwright-core'); } catch (_) { return require('playwright'); }
})();

const {
  isWatermarkedDomain,
  extractMetadataImageCandidates,
  parseImageDimensions,
  validateRemoteImage,
  isRelevantWikiResult,
  isProtectedFromOverwrite,
  resolveEventImage
} = require('./src/discovery/resolveEventImage');
const { needsImageResolution, runBackfill } = require('./scripts/backfill_event_images');
const { EventVisualProvenanceService } = require('./src/discovery/EventVisualProvenanceService');
const { posterOrigin, posterUrl } = require('./src/discovery/OfficialPosterPolicy');
const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
const discoveryRouter = require('./src/discovery/discoveryRouter');
const hygiene = require('./src/discovery/CatalogHygienePolicy');

const ROOT = __dirname;
let passed = 0;
let failed = 0;

function chromeLaunchOptions() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const executablePath = candidates.find(c => fs.existsSync(c));
  return executablePath ? { headless: true, executablePath } : { headless: true, channel: 'chrome' };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function makeValidPng(width, height) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const row = Buffer.alloc(1 + width * 3, 120);
  row[0] = 0;
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function makeFakePng(width, height, totalBytes = 5000) {
  const buf = Buffer.alloc(totalBytes, 1);
  buf[0] = 0x89; buf[1] = 0x50; buf[2] = 0x4e; buf[3] = 0x47;
  buf[4] = 0x0d; buf[5] = 0x0a; buf[6] = 0x1a; buf[7] = 0x0a;
  buf.writeUInt32BE(13, 8);
  buf.write('IHDR', 12);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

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

(async () => {
  await check('1. JSON-LD Event.image takes priority over og:image and twitter:image', () => {
    const html = `
      <html><head>
        <meta property="og:image" content="https://cdn.example.com/og.jpg">
        <meta name="twitter:image" content="/assets/tw.jpg">
        <script type="application/ld+json">
          {"@context":"https://schema.org","@type":"MusicEvent","name":"Show","image":["https://cdn.example.com/jsonld.jpg"]}
        </script>
      </head></html>`;
    const cands = extractMetadataImageCandidates(html, 'https://promo.example.com/show');
    assert.deepEqual(cands, [
      { url: 'https://cdn.example.com/jsonld.jpg', sourceType: 'official_jsonld' },
      { url: 'https://cdn.example.com/og.jpg', sourceType: 'official_og' },
      { url: 'https://promo.example.com/assets/tw.jpg', sourceType: 'official_og' }
    ]);
  });

  await check('2. Rejects favicon, logo, watermarked domains, width < 400px, tiny bytes, and extreme wordmark ratio', async () => {
    assert.equal(isWatermarkedDomain('https://media.gettyimages.com/id/123.jpg'), true);
    assert.equal(isWatermarkedDomain('https://www.shutterstock.com/photo.jpg'), true);
    assert.equal(isWatermarkedDomain('https://c8.alamy.com/comp/x.jpg'), true);
    assert.equal(isWatermarkedDomain('https://assets.loket.com/poster.jpg'), false);

    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const smallPng = makeFakePng(200, 200, 5000);
    const wideLogoPng = makeFakePng(6193, 444, 10000);
    const tinyPng = makeFakePng(800, 600, 512);
    const goodPng = makeFakePng(1200, 675, 10000);

    const makeMockFetch = (bodyBuf, ct = 'image/png') => async (url) => ({
      ok: true,
      status: 200,
      url,
      headers: new Headers({ 'content-type': ct }),
      arrayBuffer: async () => bodyBuf
    });

    assert.equal((await validateRemoteImage('https://cdn.example.com/favicon.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(goodPng) })).reason, 'REJECTED_LOGO_OR_SVG_PATH');
    assert.equal((await validateRemoteImage('https://cdn.example.com/183382-MotoGP_Horizontal_RGB_Black.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(goodPng) })).reason, 'REJECTED_LOGO_OR_SVG_PATH');
    assert.equal((await validateRemoteImage('https://media.gettyimages.com/pic.jpg', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(goodPng) })).reason, 'WATERMARKED_OR_BLOCKED_DOMAIN');
    assert.equal((await validateRemoteImage('https://cdn.example.com/small.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(smallPng) })).reason, 'IMAGE_WIDTH_BELOW_MIN');
    assert.equal((await validateRemoteImage('https://cdn.example.com/wide.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(wideLogoPng) })).reason, 'EXTREME_ASPECT_RATIO_LOGO_OR_BANNER');
    assert.equal((await validateRemoteImage('https://cdn.example.com/tiny-file.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(tinyPng) })).reason, 'IMAGE_TOO_SMALL_BYTES');
    assert.equal((await validateRemoteImage('https://private.example.com/pic.png', { lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }], fetchImpl: makeMockFetch(goodPng) })).reason, 'PRIVATE_IP_BLOCKED');

    const okRes = await validateRemoteImage('https://cdn.example.com/poster.png', { lookupImpl: publicLookup, fetchImpl: makeMockFetch(goodPng) });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.width, 1200);
    assert.equal(okRes.height, 675);
    assert.deepEqual(parseImageDimensions(goodPng, 'image/png'), { width: 1200, height: 675 });
  });

  await check('3. Anti-overwrite protects manual & already-verified events', async () => {
    const manualEv = {
      id: 'ev-manual',
      canonical_name: 'Manual Event',
      image_source_type: 'manual',
      image_status: 'manual',
      image_url: 'https://cdn.example.com/manual.jpg'
    };
    const verifiedEv = {
      id: 'ev-verified',
      canonical_name: 'Verified Event',
      image_status: 'verified',
      image_url: 'https://cdn.example.com/ok.jpg'
    };
    assert.equal(isProtectedFromOverwrite(manualEv), true);
    assert.equal(isProtectedFromOverwrite(verifiedEv), true);
    assert.equal(needsImageResolution(manualEv), false);
    assert.equal(needsImageResolution(verifiedEv), false);

    const res = await resolveEventImage(manualEv);
    assert.equal(res.action, 'SKIP_PROTECTED');

    const batch = await runBackfill([manualEv, verifiedEv]);
    assert.equal(batch.resolved_count, 0);
    assert.equal(batch.skipped_count, 2);
  });

  await check('4. Wikimedia matching blocks false positives (Blue color, Rosie Jones for Kumar) & accepts valid entities', () => {
    assert.equal(isRelevantWikiResult(
      { title: 'Blue', description: 'Primary color', extract: 'Blue is one of the three primary colours.' },
      { canonical_name: 'Blue 25th Anniversary Tour', category: 'CONCERT' }
    ), false);
    assert.equal(isRelevantWikiResult(
      { title: 'Blue (English group)', description: 'English pop boy band', extract: 'Blue are an English boy band formed in 2000.' },
      { canonical_name: 'Blue 25th Anniversary Tour', category: 'CONCERT' }
    ), true);
    assert.equal(isRelevantWikiResult(
      { title: 'Rosie Jones', description: 'British comedian', extract: 'Rosie Jones is a stand-up comedian.' },
      { canonical_name: 'Only Kumar Can - Live in Singapore', category: 'COMEDY' }
    ), false);
    assert.equal(isRelevantWikiResult(
      { title: 'Singapore Sevens', description: 'Annual rugby sevens tournament', extract: 'Part of the World Rugby Sevens Series.' },
      { canonical_name: 'HSBC SVNS Singapore 2027', category: 'SPORTS' }
    ), true);
    assert.equal(isRelevantWikiResult(
      { title: 'Tomorrow X Together', description: 'South Korean boy band', extract: 'TXT is a five-member K-pop group.' },
      { canonical_name: "TOMORROW X TOGETHER WORLD TOUR 'STEAL THE WIND'", category: 'CONCERT' }
    ), true);
    assert.equal(isRelevantWikiResult(
      { title: 'Thailand motorcycle Grand Prix', description: 'MotoGP race in Buriram', extract: 'Annual motorcycle racing event.' },
      { canonical_name: 'PT Grand Prix of Thailand 2027 (MotoGP Buriram)', category: 'SPORTS' }
    ), true);
  });

  await check('5. OfficialPosterPolicy & EventVisualProvenanceService support V2 resolver & Wikimedia attribution', () => {
    const wikiUrl = 'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d6/The_Script_in_Sydney_2025.jpg/1280px-The_Script_in_Sydney_2025.jpg';
    assert.equal(posterOrigin(posterUrl(wikiUrl), 'wikimedia', 'https://en.wikipedia.org/wiki/The_Script'), 'WIKIMEDIA');
    const resolved = EventVisualProvenanceService.resolveCatalogEventImageProvenance(
      { id: 'ev-script', is_verified: true },
      {
        image_verified_by: 'TIKUM_IMAGE_RESOLVER_V2',
        image_status: 'verified',
        image_checked_at: '2026-12-28T16:00:00Z',
        image_url: wikiUrl,
        image_source_type: 'wikimedia',
        image_source_url: 'https://en.wikipedia.org/wiki/The_Script',
        image_credit: 'Wikimedia / Wikipedia — The Script'
      }
    );
    assert.equal(resolved.image_verified, true);
    assert.equal(resolved.image_origin_type, 'WIKIMEDIA');
    assert.equal(resolved.image_url, wikiUrl);
    assert.equal(resolved.is_fallback_image, false);
    assert.match(resolved.image_credit, /Wikimedia/);
  });

  await check('6. Storefront UI renders category fallbacks, onError swap, referrerPolicy=no-referrer, and portrait blurred backdrop', async () => {
    for (const file of ['fallback-concert.svg', 'fallback-festival.svg', 'fallback-sports.svg', 'fallback-comedy.svg']) {
      assert.equal(fs.existsSync(path.join(ROOT, 'public/assets', file)), true, `Missing ${file}`);
    }

    const origEntries = Array.from(canonicalRegistry.events.entries());
    const origHydrated = canonicalRegistry._hydratedFromRepo;
    const todayWib = hygiene.getTodayWibIso(new Date());
    const futureDate = d => new Date(Date.parse(`${todayWib}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10);

    canonicalRegistry._hydratedFromRepo = true;
    canonicalRegistry.events.clear();
    const mk = (id, title, cat, meta = {}) => ({
      id, event_id: id, slug: id, canonical_name: title, title,
      category: cat, event_type: cat, start_date: futureDate(25), date: futureDate(25),
      venue_name: 'GBK', venue: 'GBK', city: 'Jakarta', country: 'Indonesia',
      min_price: 750000, max_price: 1500000, is_verified: true,
      verification_status: 'PRIMARY_SOURCE_VERIFIED',
      official_event_url: `https://www.loket.com/event/${id}`,
      status: 'UPCOMING', lifecycle_status: 'UPCOMING', archive_status: 'ACTIVE',
      public_visibility: true, homepage_visibility: true,
      metadata: meta
    });

    canonicalRegistry.events.set('ev-missing-sport', mk('ev-missing-sport', 'Championship Rugby Finals', 'SPORTS'));
    canonicalRegistry.events.set('ev-missing-comedy', { ...mk('ev-missing-comedy', 'Jakarta Standup Showcase', 'COMEDY'), start_date: futureDate(27), date: futureDate(27) });
    canonicalRegistry.events.set('ev-broken-fest', { ...mk('ev-broken-fest', 'Sunset Music Festival', 'FESTIVAL', {
      image_verified_by: 'TIKUM_IMAGE_RESOLVER_V2',
      image_status: 'verified',
      image_checked_at: '2026-12-28T16:00:00Z',
      image_url: 'https://assets.loket.com/nonexistent-404-poster.jpg',
      image_source_type: 'official_og',
      image_source_url: 'https://www.loket.com/event/ev-broken-fest'
    }), start_date: futureDate(29), date: futureDate(29) });
    canonicalRegistry.events.set('ev-portrait-concert', { ...mk('ev-portrait-concert', 'Portrait Poster Concert', 'CONCERT', {
      image_verified_by: 'TIKUM_IMAGE_RESOLVER_V2',
      image_status: 'verified',
      image_checked_at: '2026-12-28T16:00:00Z',
      image_url: 'https://assets.loket.com/portrait-poster-test.png',
      image_source_type: 'official_og',
      image_source_url: 'https://www.loket.com/event/ev-portrait-concert',
      image_width: 600,
      image_height: 900
    }), start_date: futureDate(31), date: futureDate(31) });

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
      browser = await chromium.launch(chromeLaunchOptions());
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.route('https://assets.loket.com/nonexistent-404-poster.jpg', route => route.fulfill({ status: 404, body: 'nope' }));
      await page.route('https://assets.loket.com/portrait-poster-test.png', route => route.fulfill({
        status: 200,
        contentType: 'image/png',
        body: makeValidPng(60, 90)
      }));
      await page.goto(baseUrl, { waitUntil: 'networkidle' });
      await page.waitForSelector('#catalogGrid .store-card', { timeout: 5000 });
      await page.waitForTimeout(400);

      const results = await page.evaluate(() => {
        const cards = [...document.querySelectorAll('#catalogGrid .store-card')];
        return cards.map(c => {
          const img = c.querySelector('img');
          const media = c.querySelector('.store-media');
          return {
            title: c.querySelector('h3')?.textContent,
            src: img?.getAttribute('src'),
            referrerPolicy: img?.referrerPolicy,
            isContain: media?.classList.contains('is-contain')
          };
        });
      });
      assert.equal(results.length, 4, `Expected 4 cards, got: ${JSON.stringify(results)}`);

      const sport = results.find(r => r.title === 'Championship Rugby Finals');
      const comedy = results.find(r => r.title === 'Jakarta Standup Showcase');
      const fest = results.find(r => r.title === 'Sunset Music Festival');
      const portrait = results.find(r => r.title === 'Portrait Poster Concert');

      assert.equal(sport.src, '/assets/fallback-sports.svg');
      assert.equal(comedy.src, '/assets/fallback-comedy.svg');
      assert.equal(fest.src, '/assets/fallback-festival.svg', 'Broken remote poster must swap to category fallback on error');
      assert.equal(portrait.isContain, true, 'Portrait poster must use .is-contain blurred backdrop');
      assert.equal(portrait.referrerPolicy, 'no-referrer');
      await ctx.close();
    } finally {
      if (browser) await browser.close();
      await new Promise(resolve => server.close(resolve));
      canonicalRegistry._hydratedFromRepo = origHydrated;
      canonicalRegistry.events.clear();
      for (const [k, v] of origEntries) canonicalRegistry.events.set(k, v);
    }
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
})();
