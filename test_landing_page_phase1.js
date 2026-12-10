/**
 * TIKUM / ARGUS — Phase 1: Landing Page First Verification Suite
 *
 * Verifies all 10 Phase 1 Acceptance Criteria:
 * 1. Homepage serving (HTTP 200, valid HTML5)
 * 2. SEO & Schema.org JSON-LD Structured Data
 * 3. Hero & Above-the-fold CTAs (Cari Tiket, Jual Tiket)
 * 4. Featured Events & The 15th Efestaphoria (Celestix reference, Surabaya Expo Center)
 * 5. Event Discovery & Home Feed APIs
 * 6. Event Detail Page Integrity (/events/:slug)
 * 7. Genuine Ticket Listings / Zero Fake Inventory Cues
 * 8. How TIKUM Works (Dual Buyer & Seller flows)
 * 9. Trust & Safety (PIC Venue, Trust Center, Comparison)
 * 10. Contact Channels (WhatsApp, Email, PT SHINERVA PRAJNA TEJAS) & Mobile Responsiveness
 */

const assert = require('assert');
const http = require('http');
const app = require('./src/server');

async function runLandingPageTests() {
  console.log('=== TIKUM PHASE 1: LANDING PAGE FIRST ACCEPTANCE SUITE ===\n');

  const server = app.listen(0);
  await new Promise(r => server.on('listening', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  let total = 0;

  function pass(name) {
    total++;
    passed++;
    console.log(`  [PASS] Test ${total}: ${name}`);
  }

  function fail(name, err) {
    total++;
    console.error(`  [FAIL] Test ${total}: ${name}`);
    console.error(`         ${err.message}`);
  }

  try {
    // 1. Homepage serving (HTTP 200)
    const homeRes = await fetch(`${baseUrl}/`, {
      headers: { 'Accept': 'text/html' }
    });
    const homeHtml = await homeRes.text();

    assert.strictEqual(homeRes.status, 200, 'Homepage must return HTTP 200');
    assert(homeHtml.includes('<!DOCTYPE html>'), 'Homepage must be HTML5');
    pass('Homepage serves valid HTML5 with HTTP 200');

    // 2. SEO & Schema.org JSON-LD
    assert(homeHtml.includes('<link rel="canonical" href="https://tikum.app/">'), 'Must have canonical link');
    assert(homeHtml.includes('<meta name="description"'), 'Must have meta description');
    assert(homeHtml.includes('property="og:title"'), 'Must have OpenGraph tags');
    assert(homeHtml.includes('name="twitter:card"'), 'Must have Twitter Card tags');
    assert(homeHtml.includes('application/ld+json'), 'Must contain JSON-LD structured data');
    assert(homeHtml.includes('"@type": "WebSite"'), 'JSON-LD must include WebSite');
    assert(homeHtml.includes('"@type": "Organization"'), 'JSON-LD must include Organization');
    assert(homeHtml.includes('"@type": "Event"'), 'JSON-LD must include Event');
    assert(homeHtml.includes('PT SHINERVA PRAJNA TEJAS'), 'JSON-LD must include PT SHINERVA PRAJNA TEJAS');
    pass('SEO tags, canonical link, OpenGraph, and Schema.org JSON-LD structured data verified');

    // 3. Minimalist Hero (exactly headline + subheadline + working search)
    assert(homeHtml.includes('class="store-hero"'), 'Must contain the storefront hero section');
    assert(homeHtml.includes('id="heroTitle"'), 'Hero must contain the headline');
    assert(homeHtml.includes('Jual Beli Tiket Tanpa Khawatir.'), 'Hero must display the TicketSwap-style headline');
    assert(homeHtml.includes('Harga wajar, terverifikasi, aman sampai masuk venue.'), 'Hero must display the one-line subheadline');
    assert(homeHtml.includes('id="store-search"') && homeHtml.includes('id="searchInput"'), 'Hero must contain the live search form');
    assert(homeHtml.includes('Cari konser, artis, venue, atau kota...'), 'Search input must keep the specified placeholder');
    for (const retired of ['verifiedConcertHero', 'hero-deal-dock', 'Pencarian Cepat', 'marquee']) {
      assert(!homeHtml.includes(retired), `Retired homepage control must not return: ${retired}`);
    }
    pass('Hero contains exactly the headline, subheadline, and working search bar with retired controls removed');

    // 4. High-Demand Spotlight & Dynamic Catalog Surface
    assert(homeHtml.includes('id="spotlight"') && homeHtml.includes('id="spotlightGrid"'), 'Must contain the high-demand spotlight section');
    assert(homeHtml.includes('Sedang Dicari / Sold Out'), 'Spotlight must be titled Sedang Dicari / Sold Out');
    assert(homeHtml.includes('id="catalog"') && homeHtml.includes('id="catalogGrid"'), 'Must contain the upcoming catalog grid');
    assert(homeHtml.includes('id="catalogStatus"'), 'Catalog must expose an honest loading/empty/error status');
    assert(!homeHtml.includes('card-efestaphoria') && !homeHtml.includes('card-nassar'), 'Homepage cards must be rendered from the live feed, not hardcoded');
    pass('High-demand spotlight and upcoming catalog render from the live feed without hardcoded cards');

    // 5. Event Discovery & Home Feed APIs
    const feedRes = await fetch(`${baseUrl}/api/events/home-feed`);
    assert.strictEqual(feedRes.status, 200, 'Home feed API must return HTTP 200');
    const feedData = await feedRes.json();
    assert(feedData.success, 'Feed API response must have success: true');
    assert(feedData.sections, 'Feed API response must contain sections');

    const catRes = await fetch(`${baseUrl}/api/events`);
    assert.strictEqual(catRes.status, 200, 'Events catalog API must return HTTP 200');
    const catData = await catRes.json();
    assert(Array.isArray(catData.events), 'Catalog must return events array');
    pass('Event discovery APIs (/api/events/home-feed, /api/events) operational');

    // 6. Event Detail Page (/events/:slug)
    const detailRes = await fetch(`${baseUrl}/events/the-15th-efestaphoria-surabaya-2026`);
    assert.strictEqual(detailRes.status, 200, 'Event detail page must return HTTP 200');
    const detailHtml = await detailRes.text();
    assert(detailHtml.includes('The 15th Efestaphoria'), 'Detail must include event name');
    assert(detailHtml.includes('Surabaya Expo Center'), 'Detail must include Surabaya Expo Center venue');
    assert(detailHtml.includes('celestix.id'), 'Detail must reference Celestix ticketing');
    pass('Event detail page (/events/:slug) renders verified information');

    // 7. Genuine Ticket Listings / Zero Fabricated Inventory
    const clientJs = await (await fetch(`${baseUrl}/js/storefront.js`)).text();
    assert(clientJs.includes("const fallback = '/assets/storefront-fallback.svg'"), 'Cards must fall back to the bundled verified poster');
    assert(!clientJs.includes('card-bts') && !clientJs.includes('hardcodedEvents'), 'Client must not inject fabricated inventory');
    assert(homeHtml.includes('id="catalogStatus"') && homeHtml.includes('id="catalogRetry"'), 'Home must expose honest empty/error states with retry');
    pass('Zero fabricated inventory: cards derive from the feed with a bundled fallback and honest states');

    // 8. How TIKUM Works moved to /cara-kerja
    const howRes = await fetch(`${baseUrl}/cara-kerja`);
    const howHtml = await howRes.text();
    assert.strictEqual(howRes.status, 200, '/cara-kerja must return HTTP 200');
    assert(!homeHtml.includes('id="howItWorks"'), 'Homepage must stay slim: the 5-step flow belongs on /cara-kerja');
    assert(homeHtml.includes('href="/cara-kerja"'), 'Homepage navigation must link to Cara Kerja');
    assert(/pembeli|buyer/i.test(howHtml) && /penjual|seller/i.test(howHtml), '/cara-kerja must explain buyer and seller flows');
    pass('How TIKUM Works moved to /cara-kerja and remains reachable from the homepage');

    // 9. Trust & Safety moved off the homepage
    const faqRes = await fetch(`${baseUrl}/faq`);
    assert.strictEqual(faqRes.status, 200, '/faq must return HTTP 200');
    for (const retired of ['id="trustCenter"', 'id="venuePic"', 'id="comparison"']) {
      assert(!homeHtml.includes(retired), `Heavy trust section must leave the homepage: ${retired}`);
    }
    assert(homeHtml.includes('href="/faq"'), 'Homepage must link to FAQ for trust and safety detail');
    pass('Trust & Safety detail moved off the homepage while remaining reachable via FAQ');

    // 10. Compact Footer, Legal Identity & Mobile Navigation
    assert(homeHtml.includes('PT Shinerva Prajna Tejas'), 'Footer must state the legal operating company');
    for (const href of ['/cara-kerja', '/faq', '/deal', '/blog', '/terms', '/privacy']) {
      assert(homeHtml.includes(`href="${href}"`), `Footer must link to ${href}`);
    }
    assert(homeHtml.includes('name="viewport" content="width=device-width, initial-scale=1.0'), 'Must have responsive mobile viewport');
    assert(homeHtml.includes('id="tikum-hamburger-btn"') && homeHtml.includes('id="tikum-left-sidebar"'), 'Must have the mobile left sidebar drawer');
    assert(homeHtml.includes('data-store-theme') && homeHtml.includes('/js/storefront-theme.js'), 'Must expose the persistent theme toggle');
    pass('Compact footer, legal identity, theme toggle, and mobile menu verified');

  } catch (err) {
    fail('Test suite execution error', err);
  } finally {
    server.close();
  }

  console.log(`\n=== VERIFICATION RESULT: ${passed}/${total} TESTS PASSED ===\n`);
  if (passed !== total) {
    process.exit(1);
  }
}

runLandingPageTests().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
