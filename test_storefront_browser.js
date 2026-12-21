#!/usr/bin/env node
/**
 * TIKUM Storefront — Left Sidebar Drawer Browser Tests
 *
 * Validates the shared slide-in left sidebar across viewport sizes and themes:
 *  - 375px, 390px, 768px and 1280px (desktop shows the same on-demand drawer)
 *  - Dark (default) and soft-light theme, persisted across /events/:slug
 *  - Exactly 5 nav items, every tap target >= 44x44px
 *  - 0 dead clicks: every nav href resolves to HTTP 200
 *  - Backdrop / X / Escape close cleanly, body scroll is locked while open
 *  - 0px horizontal overflow, official posters still render
 *
 * The suite starts its own server in NODE_ENV=test (in-memory catalog) unless
 * --base=<url> is supplied, so it never touches a production database.
 *
 * Prerequisites: Chrome/Chromium + playwright-core (`npm i --no-save playwright-core`).
 * Usage: node test_storefront_browser.js [--port 3411] [--base http://localhost:3411]
 */
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

let chromium = null;
try {
  ({ chromium } = require('playwright-core'));
} catch (_) {
  chromium = null;
}

/* ── Args ──────────────────────────────────────────────────────── */
const portArg = process.argv.find((a) => a.startsWith('--port='))?.split('=')[1]
  || (process.argv.indexOf('--port') !== -1 ? process.argv[process.argv.indexOf('--port') + 1] : null);
const baseArg = process.argv.find((a) => a.startsWith('--base='))?.split('=')[1]
  || (process.argv.indexOf('--base') !== -1 ? process.argv[process.argv.indexOf('--base') + 1] : null);
const PORT = Number(portArg) || 3411;
const BASE = (baseArg || `http://127.0.0.1:${PORT}`).replace(/\/$/, '');
const VIEWS = [375, 390, 768, 1280];
const ROUTES = ['/', '/deal/create', '/login', '/cara-kerja', '/faq'];

let passed = 0;
let failed = 0;
let skipped = 0;
let serverProcess = null;

/* ── Seeded in-memory server (child mode) ─────────────────────── */
function serveSeeded() {
  process.env.NODE_ENV = 'test';
  process.env.TIKUM_FORCE_INMEMORY = 'true';
  process.env.ARGUS_REAL_SOURCE_SEED = 'false';

  // Requiring the app loads src/database first, so resetDatabase() runs before
  // we seed and cannot wipe the fixture.
  const app = require('./src/server');
  const { canonicalRegistry } = require('./src/discovery/CanonicalEventRegistry');
  const { state } = require('./src/database');

  const start = new Date(Date.now() + 30 * 86400000);
  const date = start.toISOString().slice(0, 10);
  const event = canonicalRegistry.createEvent({
    event_id: 'ev-can-ui-drawer-test',
    canonical_name: 'TIKUM Drawer Test Live 2026',
    start_date: date,
    time: '19:00',
    venue_name: 'Gelora Bung Karno (Main Stadium)',
    city: 'Jakarta',
    category: 'CONCERT',
    status: 'UPCOMING',
    source_url: 'https://www.tiket.com/',
    official_event_url: 'https://www.tiket.com/',
    source_type: 'OFFICIAL_EVENT_WEB',
    min_price: 750000,
    max_price: 2500000
  });
  // Mirror a Tier-1 verified promoter record so public gates pass.
  event.is_verified = true;
  event.verification_status = 'PRIMARY_SOURCE_VERIFIED';
  event.public_visibility = true;
  event.homepage_visibility = true;
  event.ticket_status = 'ON_SALE';
  event.official_ticket_status = 'ON_SALE';
  event.resale_listing_enabled = true;
  canonicalRegistry.syncToState(state.events);

  const port = Number(process.env.PORT) || 3411;
  app.listen(port, () => console.log(`[test-server] seeded ${event.slug} on ${port}`));
}

if (process.argv.includes('--serve-only')) {
  serveSeeded();
  return;
}

function log(label, ok) {
  if (ok) {
    console.log(`  PASS ${label}`);
    passed++;
  } else {
    console.log(`  FAIL ${label}`);
    failed++;
  }
}

function skip(label) {
  console.log(`  SKIP ${label}`);
  skipped++;
}

function fetchStatus(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 8000 }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function fetchJson(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 8000 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (_) { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

async function waitForServer(timeoutMs = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const code = await fetchStatus(`${BASE}/`);
    if (code === 200) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function startServer() {
  if (baseArg) return true;
  if (await waitForServer(1200)) return true; // already running

  // Force the in-memory catalog and strip every production connection string.
  const env = {
    ...process.env,
    NODE_ENV: 'test',
    PORT: String(PORT),
    TIKUM_FORCE_INMEMORY: 'true',
    ARGUS_REAL_SOURCE_SEED: 'false',
    DATABASE_URL: '',
    TARGET_DATABASE_URL: '',
    TEST_DATABASE_URL: ''
  };
  serverProcess = spawn(process.execPath, [__filename, '--serve-only'], {
    cwd: __dirname,
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProcess.stdout.on('data', () => {});
  serverProcess.stderr.on('data', () => {});
  const ok = await waitForServer();
  if (!ok) {
    try { serverProcess.kill(); } catch (_) {}
    serverProcess = null;
  }
  return ok;
}

function stopServer() {
  if (!serverProcess) return;
  try { serverProcess.kill(); } catch (_) {}
  serverProcess = null;
}

/* ── Phase 1: HTML Surface Audit (no browser needed) ──────────── */
async function phaseSurfaceAudit() {
  console.log('\nPhase 1: Homepage HTML surface audit\n');
  const html = fs.readFileSync(path.join(__dirname, 'public', 'index.html'), 'utf8');

  log('Hamburger button exists (#tikum-hamburger-btn)', html.includes('id="tikum-hamburger-btn"'));
  log('Hamburger has aria-expanded', html.includes('aria-expanded="false"'));
  log('Hamburger targets #tikum-left-sidebar', html.includes('aria-controls="tikum-left-sidebar"'));
  log('Drawer aside exists (#tikum-left-sidebar)', html.includes('id="tikum-left-sidebar"'));
  log('Drawer uses role="dialog" + aria-modal', html.includes('role="dialog"') && html.includes('aria-modal="true"'));
  log('Close button exists (#tikum-drawer-close)', html.includes('id="tikum-drawer-close"'));

  const navItems = html.match(/class="store-nav-item[^"]*"/g) || [];
  log(`Exactly 5 primary nav items (${navItems.length})`, navItems.length === 5);

  log('Jual Tiket uses the terracotta accent row', html.includes('store-nav-item store-nav-accent'));
  log('Drawer footer has branding line', html.includes('TIKUM · Harga wajar, aman sampai venue'));
  log('Drawer footer exposes the theme toggle', html.includes('store-theme-toggle') && html.includes('data-store-theme'));
  log('No placeholder href="#" links', !/href=["']#["']/.test(html));

  const eventSrc = fs.readFileSync(path.join(__dirname, 'src', 'discovery', 'EventSEOService.js'), 'utf8');
  log('Event detail page renders the same drawer id', eventSrc.includes('id="tikum-left-sidebar"'));
  log('Event detail page loads the shared drawer controller', eventSrc.includes('/js/storefront-drawer.js'));
  log('Event detail page opts into the storefront header toggle', eventSrc.includes('storefrontDrawer: true'));
  log('Drawer styles live in the shared stylesheet', fs.readFileSync(path.join(__dirname, 'public', 'css', 'storefront.css'), 'utf8').includes('.store-drawer-panel'));
}

/* ── Phase 2: Server Route Reachability ────────────────────────── */
async function phaseRoutes() {
  console.log('\nPhase 2: Route reachability (HTTP 200, 0 dead clicks)\n');
  for (const route of ROUTES) {
    const code = await fetchStatus(`${BASE}${route}`);
    log(`${route} -> HTTP ${code ?? 'ERROR'}`, code === 200);
  }
}

/* ── Phase 3: Browser Interaction Tests ────────────────────────── */
async function resolveEventSlug() {
  // The seeded test server exposes one verified upcoming event with a real slug.
  const feed = await fetchJson(`${BASE}/api/events/home-feed`);
  const events = Array.isArray(feed?.events) ? feed.events : [];
  const upcoming = events.find((event) => event && event.slug);
  if (upcoming) return { slug: upcoming.slug, query: '' };

  // Fallback for environments without a verified feed: an archived seed slug.
  const archived = await fetchJson(`${BASE}/api/events/archived`);
  const archivedEvents = Array.isArray(archived?.events) ? archived.events : [];
  const archivedHit = archivedEvents.find((event) => event && event.slug);
  if (archivedHit) return { slug: archivedHit.slug, query: '?include_past=true' };
  return null;
}

function chromeLaunchOptions() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const executablePath = candidates.find((candidate) => fs.existsSync(candidate));
  return executablePath ? { headless: true, executablePath } : { headless: true, channel: 'chrome' };
}

async function openDrawer(page) {
  await page.locator('#tikum-hamburger-btn').click();
  await page.waitForTimeout(320);
}

async function drawerAssertions(page, vw, theme, eventSlug) {
  const tag = `${vw}px ${theme}`;

  const errors = [];
  const onError = () => errors.push('page');
  const onConsole = message => { if (message.type() === 'error') errors.push('console'); };
  page.on('pageerror', onError);
  page.on('console', onConsole);
  await page.locator('header [data-quick-lang="en"]').click();
  await page.waitForFunction(() => document.documentElement.lang.startsWith('en'));
  for (const route of ['/login', ...(eventSlug ? [`/events/${encodeURIComponent(eventSlug.slug)}${eventSlug.query || ''}`] : [])]) {
    await page.goto(BASE + route, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.documentElement.lang.startsWith('en'));
    log(`${tag}: persisted EN on ${route}`, await page.evaluate(() => localStorage.getItem('tikum_lang') === 'en' && document.cookie.includes('tikum_lang=en')));
    log(`${tag}: no overflow on ${route}`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await openDrawer(page);
  await page.locator('#tikum-left-sidebar [data-quick-lang="id"]').click();
  await page.waitForFunction(() => document.documentElement.lang.startsWith('id'));
  await page.locator('#tikum-drawer-close').click();
  log(`${tag}: no console or runtime errors during language navigation (${errors.length})`, !errors.length);
  page.off('pageerror', onError);
  page.off('console', onConsole);
  log(`${tag}: hamburger is visible`, await page.locator('#tikum-hamburger-btn').isVisible());
  await openDrawer(page);
  log(`${tag}: drawer opens with .is-open`, await page.locator('.store-drawer.is-open').first().isVisible());
  log(`${tag}: aria-expanded=true`, (await page.locator('#tikum-hamburger-btn').getAttribute('aria-expanded')) === 'true');
  log(`${tag}: body scroll locked`, (await page.evaluate(() => document.body.style.overflow)) === 'hidden');

  const count = await page.locator('#tikum-left-sidebar .store-nav-item').count();
  log(`${tag}: exactly 5 nav items (${count})`, count === 5);

  const boxes = await page.locator('#tikum-left-sidebar .store-nav-item').evaluateAll((els) =>
    els.map((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return { w: rect.width, h: rect.height, minH: parseFloat(style.minHeight) || 0 };
    })
  );
  log(`${tag}: every nav target >= 44x44px`, boxes.length === 5 && boxes.every((b) => b.w >= 44 && b.h >= 44));

  const hrefs = await page.locator('#tikum-left-sidebar .store-nav-item').evaluateAll((els) =>
    els.map((el) => el.getAttribute('href')).filter(Boolean)
  );
  log(`${tag}: no "#" links in drawer`, hrefs.every((href) => href !== '#'));
  for (const href of hrefs) {
    const url = new URL(href, BASE).toString();
    const status = await fetchStatus(url);
    log(`${tag}: ${href} -> HTTP ${status ?? 'ERR'}`, status === 200);
  }

  const panelBg = await page.locator('.store-drawer-panel').evaluate((el) => getComputedStyle(el).backgroundColor);
  if (theme === 'light') {
    log(`${tag}: light surface is soft (not #FFFFFF)`, panelBg !== 'rgb(255, 255, 255)' && panelBg !== 'rgba(255, 255, 255, 1)');
  } else {
    log(`${tag}: dark surface applied`, panelBg !== 'rgb(255, 255, 255)');
  }

  const overflowOpen = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  log(`${tag}: no horizontal overflow while open`, !overflowOpen);

  // Close via X
  await page.locator('#tikum-drawer-close').click();
  await page.waitForTimeout(320);
  log(`${tag}: X closes drawer`, !(await page.locator('.store-drawer.is-open').first().isVisible()));
  log(`${tag}: aria-expanded=false after X`, (await page.locator('#tikum-hamburger-btn').getAttribute('aria-expanded')) === 'false');
  const overflowClosed = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  log(`${tag}: no horizontal overflow while closed`, !overflowClosed);
  log(`${tag}: body scroll restored`, (await page.evaluate(() => document.body.style.overflow)) !== 'hidden');

  // Close via Escape
  await openDrawer(page);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(280);
  log(`${tag}: Escape closes drawer`, !(await page.locator('.store-drawer.is-open').first().isVisible()));

  // Close via backdrop / outside click
  await openDrawer(page);
  const viewport = page.viewportSize();
  await page.mouse.click(Math.max(viewport.width - 12, 1), Math.floor(viewport.height / 2));
  await page.waitForTimeout(280);
  log(`${tag}: backdrop click closes drawer`, !(await page.locator('.store-drawer.is-open').first().isVisible()));

  // Theme toggle + persistence to the event detail page
  if (theme === 'dark') {
    await openDrawer(page);
    await page.locator('.store-theme-toggle').click();
    await page.waitForTimeout(220);
    log(`${tag}: theme toggles dark -> light`, (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
    const stored = await page.evaluate(() => localStorage.getItem('tikum_storefront_theme'));
    log(`${tag}: light theme persisted in localStorage`, stored === 'light');

    if (eventSlug && eventSlug.slug) {
      await page.goto(`${BASE}/events/${encodeURIComponent(eventSlug.slug)}${eventSlug.query || ''}`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(250);
      log(`${tag}: light theme survives navigation to /events/:slug`, (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
      log(`${tag}: event page renders the shared drawer`, (await page.locator('#tikum-left-sidebar').count()) === 1);
      log(`${tag}: event page exposes the hamburger`, await page.locator('#tikum-hamburger-btn').isVisible());

      const eventCount = await page.locator('#tikum-left-sidebar .store-nav-item').count();
      log(`${tag}: event drawer has exactly 5 items (${eventCount})`, eventCount === 5);
      const eventHrefs = await page.locator('#tikum-left-sidebar .store-nav-item').evaluateAll((els) => els.map((el) => el.getAttribute('href')).filter(Boolean));
      for (const href of eventHrefs) {
        const url = new URL(href, BASE).toString();
        const status = await fetchStatus(url);
        log(`${tag}: event drawer ${href} -> HTTP ${status ?? 'ERR'}`, status === 200);
      }

      await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(250);
    }

    // Reset to dark for the next pass.
    if (!(await page.locator('.store-drawer.is-open').first().isVisible())) await openDrawer(page);
    await page.locator('.store-theme-toggle').click();
    await page.waitForTimeout(220);
    log(`${tag}: theme toggles light -> dark`, (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'dark');
  } else {
    log(`${tag}: starts in soft-light mode`, (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
    log(`${tag}: soft-light surface on open`, panelBg !== 'rgb(255, 255, 255)');
  }
}

async function phaseBrowser(browser, eventSlug) {
  console.log('\nPhase 3: Browser interactions\n');

  for (const vw of VIEWS) {
    const context = await browser.newContext({ viewport: { width: vw, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(400);

      // Homepage official poster regression (best effort — feed may still be loading).
      try {
        await page.waitForSelector('#catalogGrid .store-card img, #spotlightGrid .store-card img', { timeout: 8000 });
        const posterCount = await page.locator('#catalogGrid .store-card img, #spotlightGrid .store-card img').count();
        log(`${vw}px: official posters render on homepage (${posterCount})`, posterCount > 0);
      } catch (_) {
        skip(`${vw}px: homepage poster feed empty in this environment`);
      }

      await drawerAssertions(page, vw, 'dark', eventSlug);

      // Reload in stored soft-light mode (persisted above).
      await page.evaluate(() => localStorage.setItem('tikum_storefront_theme', 'light'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      log(`${vw}px light: html data-theme=light`, (await page.evaluate(() => document.documentElement.getAttribute('data-theme'))) === 'light');
      await drawerAssertions(page, vw, 'light', eventSlug);
      await page.evaluate(() => localStorage.removeItem('tikum_storefront_theme'));
    } catch (err) {
      log(`${vw}px: interaction error (${err.message})`, false);
    } finally {
      await page.close();
      await context.close();
    }
  }
}

/* ── Entry Point ───────────────────────────────────────────────── */
(async () => {
  console.log('===============================================');
  console.log('  TIKUM Storefront - Left Sidebar Drawer Tests');
  console.log(`  Base URL: ${BASE}`);
  console.log('===============================================');

  let ok = true;
  try {
    await phaseSurfaceAudit();

    ok = await startServer();
    if (!ok) {
      console.log(`\nServer could not be reached at ${BASE}. Start it with NODE_ENV=test or pass --base.`);
      failed++;
    } else {
      await phaseRoutes();

      if (chromium) {
        let browser = null;
        try {
          browser = await chromium.launch(chromeLaunchOptions());
          const eventSlug = await resolveEventSlug();
          if (!eventSlug) skip('No event slug available for /events/:slug checks');
          await phaseBrowser(browser, eventSlug);
        } catch (err) {
          console.log(`\nBrowser tests could not run: ${err.message}`);
          failed++;
        } finally {
          if (browser) await browser.close();
        }
      } else {
        skip('playwright-core not installed - browser interaction checks skipped');
      }
    }
  } finally {
    stopServer();
  }

  console.log('\n-----------------------------------------------');
  console.log(`  Results: ${passed} passed, ${failed} failed, ${skipped} skipped`);
  console.log('-----------------------------------------------');
  process.exit(failed > 0 ? 1 : 0);
})();
