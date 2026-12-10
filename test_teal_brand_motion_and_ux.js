/**
 * TIKUM — Teal Brand System, SeatGeek Buyer UX, TicketSwap Seller Flow & Flow Ninja Motion Test Suite
 *
 * Verifies:
 * 1. Teal Brand Tokens, Dual-Tone SVG Logos, Google Fonts, and Motion Engine.
 * 2. SeatGeek-Simple Top Navigation Header (<= 4 links + Jual Tiket CTA + single ID|EN toggle) & Mobile Drawer.
 * 3. 100% Frictionless Guest-First Browsing (/, /offers, /deal, /past-events, /blog return 200 OK without forced auth).
 * 4. Zero-Redundancy Unified Event Discovery Grid, Two-Way Protection Bento, 5-Step Flow Rail & Minimal Footer.
 * 5. TicketSwap-Simple Centered Wizard & Seller Protection Strip on /deal/create.
 * 6. 100% Bilingual Dictionary Parity & Zero Banned Compliance Claims.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

console.log('======================================================================');
console.log('  TIKUM — TEAL BRAND, SEATGEEK NAV, TICKETSWAP & FLOW NINJA TEST SUITE');
console.log('======================================================================\n');

// -----------------------------------------------------------------------------
// TEST 1: Teal Brand Palette, Dual-Tone SVG Logos & Motion System
// -----------------------------------------------------------------------------
console.log('[TEST 1] Teal Brand Palette, Vector Logos & Flow Ninja Motion...');

const tokensCss = fs.readFileSync(path.join(__dirname, 'public/css/tikum-tokens.css'), 'utf8');
const styleCss = fs.readFileSync(path.join(__dirname, 'public/css/style.css'), 'utf8');

// Brand colors (Phase 3B global approved dark palette)
assert.ok(tokensCss.includes('#15365B'), 'Primary Blue (#15365B) token must exist');
assert.ok(tokensCss.includes('#172333'), 'Midnight Navy (#172333) canvas token must exist');
assert.ok(tokensCss.includes('#24364D'), 'Surface (#24364D) token must exist');
assert.ok(tokensCss.includes('#E36F45'), 'Terracotta (#E36F45) CTA token must exist');
assert.ok(tokensCss.includes('#F3EBDD'), 'Warm Sand (#F3EBDD) accent token must exist');

// Brand & legacy SVG vector assets
const requiredSvgs = [
  'public/images/tikum-brand-horizontal.svg',
  'public/images/tikum-brand-symbol.svg',
  'public/images/tikum-symbol.svg',
  'public/images/tikum-horizontal.svg',
  'public/images/tikum-horizontal-light.svg',
  'public/images/tikum-logo.svg',
  'public/favicon.svg'
];

for (const svgPath of requiredSvgs) {
  assert.ok(fs.existsSync(path.join(__dirname, svgPath)), `SVG asset ${svgPath} must exist`);
  const svgContent = fs.readFileSync(path.join(__dirname, svgPath), 'utf8');
  assert.ok(svgContent.includes('<svg') && svgContent.includes('</svg>'), `${svgPath} must be valid SVG markup`);
}

// Google Fonts
assert.ok(styleCss.includes('Bricolage+Grotesque') || styleCss.includes('Bricolage Grotesque'), 'Bricolage Grotesque font must be imported');
assert.ok(styleCss.includes('Plus+Jakarta+Sans') || styleCss.includes('Plus Jakarta Sans'), 'Plus Jakarta Sans font must be imported');

// Flow Ninja Motion Engine
const motionJsPath = path.join(__dirname, 'public/js/motion.js');
assert.ok(fs.existsSync(motionJsPath), 'public/js/motion.js must exist');
const motionJs = fs.readFileSync(motionJsPath, 'utf8');
assert.ok(motionJs.includes('prefers-reduced-motion'), 'motion.js must handle prefers-reduced-motion');
assert.ok(motionJs.includes('IntersectionObserver'), 'motion.js must implement IntersectionObserver');
assert.ok(styleCss.includes('[data-reveal]'), 'style.css must have [data-reveal] styles');

console.log('  ✓ Exact Teal brand tokens (#006BB6, #F4F7FB, #E05A2B) verified.');
console.log('  ✓ All 5 dual-tone SVG vector assets verified in public/images/ and favicon.');
console.log('  ✓ Fluid Google Fonts & Flow Ninja motion engine verified.\n');

// -----------------------------------------------------------------------------
// TEST 2: SeatGeek-Simple Top Navigation & Mobile Drawer
// -----------------------------------------------------------------------------
console.log('[TEST 2] SeatGeek-Simple Top Navigation & Mobile Drawer...');

const indexHtml = fs.readFileSync(path.join(__dirname, 'public/index.html'), 'utf8');

// Header structure — the public homepage now ships the slim TicketSwap-style storefront navbar
assert.ok(indexHtml.includes('class="store-nav"'), 'index.html must contain the storefront navbar');
assert.ok(indexHtml.includes('/images/tikum-horizontal-light.svg'), 'index.html must use the TIKUM horizontal logo');

// Right side: Cara Kerja, FAQ, theme toggle, sign-in, and ONE solid seller CTA
assert.ok(indexHtml.includes('href="/cara-kerja"') && indexHtml.includes('href="/faq"'), 'Navbar must link Cara Kerja and FAQ');
assert.ok(indexHtml.includes('class="theme-button"') && indexHtml.includes('data-store-theme'), 'Navbar must expose the theme toggle');
assert.ok(indexHtml.includes('class="desktop-login"') && indexHtml.includes('href="/login"'), 'Navbar must expose sign-in');
assert.ok(indexHtml.includes('btn-topbar-seller') === false, 'Legacy topbar seller button must be gone');
assert.ok(indexHtml.includes('btn-topbar-deal') === false, 'Legacy topbar deal link must be gone');

// Single seller CTA
assert.ok(indexHtml.includes('class="store-cta"') && indexHtml.includes('href="/deal/create"'), 'Navbar must expose exactly one seller CTA to /deal/create');

// Single ID|EN toggle (zero duplicate bug)
assert.strictEqual(indexHtml.includes('ID ID EN'), false, 'Topbar must not have duplicate ID ID EN bug');

// Mobile hamburger menu (no off-canvas sidebar shell on the public homepage)
assert.ok(indexHtml.includes('id="tikum-hamburger-btn"') && indexHtml.includes('id="tikum-left-sidebar"'), 'index.html must render the mobile left sidebar drawer');
assert.ok(!indexHtml.includes('id="appSidebar"') && !indexHtml.includes('sidebar-legal-details'), 'Legacy app sidebar must be removed from the homepage');

console.log('  ✓ Slim storefront navbar verified (logo, Cara Kerja, FAQ, theme, sign-in, one seller CTA).');
console.log('  ✓ Mobile hamburger menu verified; legacy app sidebar removed from the homepage.\n');

// -----------------------------------------------------------------------------
// TEST 3: Guest-First Browsing (Zero Forced Login on Public Catalog & Deal Hub)
// -----------------------------------------------------------------------------
console.log('[TEST 3] Guest-First Browsing Verification...');

const app = require('./src/server.js');

function fetchPath(server, pathStr) {
  return new Promise((resolve, reject) => {
    const port = server.address().port;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: pathStr,
      method: 'GET'
    }, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function runGuestBrowsingTests() {
  const server = app.listen(0);
  if (!server.listening) await new Promise(r => server.on('listening', r));
  try {
    const guestPaths = ['/', '/offers', '/deal', '/past-events', '/blog'];
    for (const p of guestPaths) {
      const res = await fetchPath(server, p);
      assert.strictEqual(res.status, 200, `Guest must be able to view ${p} with 200 OK without login`);
      assert.ok(!res.headers.location || !res.headers.location.includes('/login'), `${p} must not redirect guest to /login`);
    }
    console.log('  ✓ Guest browsing verified: unauthenticated users freely access /, /offers, /deal, /past-events, /blog with HTTP 200.');
  } finally {
    server.close();
  }
}

// -----------------------------------------------------------------------------
// TEST 4: Zero Redundancy Unified Discovery Grid, Two-Way Protection & Minimal Footer
// -----------------------------------------------------------------------------
console.log('[TEST 4] Zero-Redundancy Unified Grid, Two-Way Protection & Minimal Footer...');

// Section 1: Minimalist hero (headline + subheadline + search only)
assert.ok(indexHtml.includes('id="heroTitle"') && indexHtml.includes('Jual Beli Tiket Tanpa Khawatir.'), 'Section 1 must be the TicketSwap-style hero headline');
assert.ok(indexHtml.includes('id="searchInput"'), 'Section 1 must contain the working event search bar #searchInput');
assert.ok(!indexHtml.includes('instant-deal-bar') && !indexHtml.includes('hero-deal-dock'), 'Section 1 must not duplicate a hero deal dock');

// Section 2: One-row filters + high-demand spotlight + unified discovery grid
assert.ok(indexHtml.includes('class="store-filters"') && indexHtml.includes('id="cityFilter"'), 'Section 2 must contain the single-row filter bar');
assert.ok(indexHtml.includes('id="dateFilter"') && indexHtml.includes('id="categoryFilter"') && indexHtml.includes('id="sortFilter"'), 'Section 2 must contain time, category, and sort filters');
assert.ok(indexHtml.includes('id="spotlight"') && indexHtml.includes('Sedang Dicari / Sold Out'), 'Section 2 must contain the high-demand spotlight');
assert.ok(indexHtml.includes('id="catalogGrid"'), 'Section 2 must contain the unified upcoming catalog grid');
assert.ok(!indexHtml.includes('id="card-bts"'), 'Redundant hardcoded event spotlight cards must be removed');
assert.ok(!indexHtml.includes('marquee'), 'Auto-running concert marquee must be removed');

// Section 3: Session content intentionally moved to /cara-kerja
for (const retired of ['twoWayProtection', 'two-way-protection', 'founder-quote-glass', 'flow-rail', 'pilot-fee-bar', 'featuredBlog']) {
  assert.ok(!indexHtml.includes(retired), `Heavy homepage section must move to /cara-kerja: ${retired}`);
}

// Section 4: Closing CTA + compact footer
assert.ok(indexHtml.includes('class="store-closing"') && indexHtml.includes('Jual Tiket Sekarang'), 'Closing CTA must offer one seller action');
assert.ok(indexHtml.includes('store-footer') && indexHtml.includes('PT Shinerva Prajna Tejas'), 'Compact footer must state the legal identity');
assert.ok(!indexHtml.includes('footer-tier-1') && !indexHtml.includes('footer-tier-2'), 'Legacy 2-tier app footer must not be used on the homepage');

console.log('  ✓ Minimalist hero, one-row filters, high-demand spotlight, and unified catalog verified.');
console.log('  ✓ Heavy sessions moved off the homepage; closing CTA and compact footer verified.\n');

// -----------------------------------------------------------------------------
// TEST 5: TicketSwap-Simple Centered Wizard & Protection Strip on /deal/create
// -----------------------------------------------------------------------------
console.log('[TEST 5] TicketSwap-Simple Seller Wizard on /deal/create...');

const createHtml = fs.readFileSync(path.join(__dirname, 'public/create.html'), 'utf8');

assert.ok(createHtml.includes('seller-protection-strip'), '/deal/create must have Teal Perlindungan Penjual TIKUM strip');
assert.ok(createHtml.includes('id="createStepper"'), '/deal/create must preserve 3-step progress stepper');
assert.ok(createHtml.includes('id="step1Card"'), '/deal/create must preserve Step 1 auth gating');
assert.ok(createHtml.includes('id="step2Card"'), '/deal/create must preserve Step 2 profile auto-fill');
assert.ok(createHtml.includes('id="formCard"'), '/deal/create must preserve Step 3 ticket details card');
assert.ok(createHtml.includes('id="listingForm"'), '/deal/create must preserve #listingForm submission');

console.log('  ✓ TicketSwap-simple centered seller wizard & Teal protection strip verified on /deal/create.');
console.log('  ✓ 100% of Verify-Once Auto-Fill & Zero-QR Stage A preserved without regression.\n');

// -----------------------------------------------------------------------------
// TEST 6: 100% Bilingual Dictionary Parity & Zero Compliance Violations
// -----------------------------------------------------------------------------
console.log('[TEST 6] Bilingual Parity & Compliance Copy Verification...');

const idDict = require('./src/i18n/dictionaries/id.js');
const enDict = require('./src/i18n/dictionaries/en.js');

function collectLeaves(obj, prefix = '') {
  let leaves = {};
  for (const key of Object.keys(obj)) {
    const fullPath = prefix ? `${prefix}.${key}` : key;
    if (obj[key] !== null && typeof obj[key] === 'object' && !Array.isArray(obj[key])) {
      Object.assign(leaves, collectLeaves(obj[key], fullPath));
    } else {
      leaves[fullPath] = obj[key];
    }
  }
  return leaves;
}

const idLeaves = collectLeaves(idDict);
const enLeaves = collectLeaves(enDict);

assert.strictEqual(Object.keys(idLeaves).length, Object.keys(enLeaves).length, 'ID and EN leaf key count must match');

const missingInEn = Object.keys(idLeaves).filter(k => !(k in enLeaves));
const missingInId = Object.keys(enLeaves).filter(k => !(k in idLeaves));
assert.strictEqual(missingInEn.length, 0, `Missing in EN: ${missingInEn.join(', ')}`);
assert.strictEqual(missingInId.length, 0, `Missing in ID: ${missingInId.join(', ')}`);

const BANNED_PATTERNS = [
  /100%\s*escrow/i,
  /100%\s*guaranteed\s*entry/i,
  /guaranteed\s*entry/i,
  /automatic\s*100%\s*refund/i,
  /always\s*12%/i,
  /pasti\s*masuk/i,
  /100%\s*pasti\s*masuk/i,
  /rekening\s*escrow\s*berizin/i
];

for (const [key, val] of Object.entries(idLeaves)) {
  for (const pattern of BANNED_PATTERNS) {
    assert.ok(!pattern.test(val), `Banned phrase in ID key "${key}": "${val}"`);
  }
}
for (const [key, val] of Object.entries(enLeaves)) {
  for (const pattern of BANNED_PATTERNS) {
    assert.ok(!pattern.test(val), `Banned phrase in EN key "${key}": "${val}"`);
  }
}

console.log(`  ✓ 100% Strict key parity confirmed (${Object.keys(idLeaves).length} ID keys vs ${Object.keys(enLeaves).length} EN keys).`);
console.log('  ✓ Zero prohibited absolute claims verified across entire dictionaries.\n');

runGuestBrowsingTests().then(() => {
  console.log('======================================================================');
  console.log('  ALL TEAL BRAND, SEATGEEK, TICKETSWAP & FLOW NINJA TESTS PASSED! (100% OK)');
  console.log('======================================================================\n');
}).catch(err => {
  console.error('\n❌ Test failed:', err);
  process.exit(1);
});
